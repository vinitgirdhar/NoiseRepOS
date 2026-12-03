import CoreBluetooth
import Foundation

/// High-level iOS / macOS CoreBluetooth manager for the Noise REP Band.
/// Handles scanning by `Noise_REP_*`, UUID persistence for instant background reconnection,
/// CoreBluetooth State Restoration, serialized GATT writes/notify enabling, 10s keep-alive,
/// live SEBasicData streaming, and exclusive history + RRI file synchronization.
public final class NoiseRepManager: NSObject, @unchecked Sendable {
    public enum ConnectionState: String, Sendable {
        case disconnected, scanning, connecting, connected, reconnecting
    }

    private static let savedPeripheralKey = "com.noiserep.ble.lastPeripheralUUID"

    private let cbQueue = DispatchQueue(label: "com.noiserep.ble.central", qos: .userInitiated)
    private var central: CBCentralManager!
    private var peripheral: CBPeripheral?
    private var characteristics: [CBUUID: CBCharacteristic] = [:]
    private var pendingWrites: [(CBCharacteristic, Data, CheckedContinuation<Void, Error>)] = []
    private var activeWriteContinuation: CheckedContinuation<Void, Error>?
    private var notifySetupContinuation: CheckedContinuation<Void, Error>?
    private var pendingNotifyEnable: [CBCharacteristic] = []
    private var transport: NoiseRepTransport!

    private var wantConnected = false
    private var isLiveEnabled = false
    private var isBusy = false
    private var retryCount = 0
    private var silentPolls = 0
    private var sawTraffic = false
    private var pollTimer: DispatchSourceTimer?

    public var onStateChange: (@Sendable (ConnectionState) -> Void)?
    public var onLiveSample: (@Sendable (LiveSample) -> Void)?
    public var onWearStatus: (@Sendable (Bool) -> Void)?
    public var onLog: (@Sendable (String) -> Void)?

    public init(restoreIdentifier: String? = "com.noiserep.ble.restore") {
        super.init()
        var options: [String: Any] = [CBCentralManagerOptionShowPowerAlertKey: true]
        if let restoreIdentifier {
            options[CBCentralManagerOptionRestoreIdentifierKey] = restoreIdentifier
        }
        self.central = CBCentralManager(delegate: self, queue: cbQueue, options: options)
        self.transport = NoiseRepTransport(
            writer: { [weak self] uuid, bytes in
                guard let self else { throw NoiseRepError.notConnected }
                try await self.enqueueCharacteristicWrite(uuid: uuid, data: bytes)
            },
            log: { [weak self] msg in self?.onLog?(msg) }
        )
        Task {
            await self.transport.setIdleHandler { [weak self] msg in
                self?.handleIdleMessage(msg)
            }
        }
    }

    /// Connect to remembered band UUID first if known, otherwise scan for `Noise_REP_*`.
    public func connect(preferredPeripheralUUID: UUID? = nil) {
        cbQueue.async {
            self.wantConnected = true
            self.retryCount = 0
            self.attemptConnectOrScan(explicitUUID: preferredPeripheralUUID)
        }
    }

    public func disconnect() {
        cbQueue.async {
            self.wantConnected = false
            self.stopPollTimer()
            if let p = self.peripheral {
                self.central.cancelPeripheralConnection(p)
            }
            self.onStateChange?(.disconnected)
        }
    }

    public func setLiveEnabled(_ enabled: Bool) async throws {
        isLiveEnabled = enabled
        guard let p = peripheral, p.state == .connected, !isBusy else { return }
        let frame = enabled ? NoiseRepCommands.liveStart() : NoiseRepCommands.liveStop()
        try await transport.send(frame, maxChunkPayload: maxChunkPayloadBytes())
    }

    /// Optional clock sync (fixes 2002-03-01 RTC on freshly unpaired bands).
    public func syncClockNow(use12HourFormat: Bool = false) async throws {
        let now = Date()
        let epochSec = UInt64(now.timeIntervalSince1970)
        let tzOffsetSec = Int32(TimeZone.current.secondsFromGMT(for: now))
        try await transport.send(
            NoiseRepCommands.setSystemTime(epochSeconds: epochSec, offsetSeconds: tzOffsetSec, is12Hour: use12HourFormat),
            maxChunkPayload: maxChunkPayloadBytes()
        )
    }

    /// Full read-only (default) or opt-in confirmed history sync.
    /// Pauses 10s poll timer, stops live push, drains 1.5s, syncs, and resumes live push.
    public func syncHistory(
        onProgress: (@Sendable (SyncProgress) -> Void)? = nil,
        persistAndAllowConfirm: (@Sendable (FitnessRecord) async -> Bool)? = nil
    ) async throws -> SyncResult {
        guard peripheral?.state == .connected else { throw NoiseRepError.notConnected }
        guard !isBusy else { throw NoiseRepError.busy }
        isBusy = true

        let chunkSize = maxChunkPayloadBytes()
        await transport.setIdleHandler(nil)

        defer {
            Task {
                await transport.setIdleHandler { [weak self] msg in self?.handleIdleMessage(msg) }
                if isLiveEnabled, peripheral?.state == .connected {
                    try? await transport.send(NoiseRepCommands.liveStart(), maxChunkPayload: chunkSize)
                }
                isBusy = false
            }
        }

        if isLiveEnabled {
            try await transport.send(NoiseRepCommands.liveStop(), maxChunkPayload: chunkSize)
        }
        try await Task.sleep(nanoseconds: UInt64(NoiseRepProtocol.liveDrainPauseSeconds * 1_000_000_000))
        _ = await transport.drainQueued()

        var result = SyncResult()
        var fileChunks: [FileChunkReply] = []

        func ingest(_ decoded: DecodedPayload, label: String) {
            switch decoded {
            case .device(let info): result.device = info
            case .index(let entries): result.index = entries
            case .fitness(let rec): result.records.append(rec)
            case .file(let chunk):
                fileChunks.append(chunk)
                let totalBytes = fileChunks.reduce(0) { $0 + $1.bytes.count }
                onProgress?(SyncProgress(stage: .files, label: chunk.name, done: 0, total: 0, chunks: fileChunks.count, bytes: totalBytes))
            case .status(let type, _), .unknown(let type):
                result.unknown.append((label, type))
            }
        }

        func ask(_ payload: Data, label: String) async -> DecodedPayload? {
            let expectedType = ProtoWire.intField(payload, 1)
            do {
                try await transport.send(payload, maxChunkPayload: chunkSize)
                let deadline = Date().addingTimeInterval(NoiseRepProtocol.replyTimeoutSeconds)
                while Date() < deadline {
                    let remaining = deadline.timeIntervalSinceNow
                    let reply = try await transport.recv(timeoutSeconds: max(0.05, remaining))
                    if let decoded = try? NoiseRepDecoder.decodePayload(reply) {
                        ingest(decoded, label: label)
                        if ProtoWire.intField(reply, 1) == expectedType { return decoded }
                    }
                }
            } catch {
                onLog?("\(label): \(error.localizedDescription)")
            }
            return nil
        }

        onProgress?(SyncProgress(stage: .device, label: "Device info", done: 0, total: 0, chunks: 0, bytes: 0))
        _ = await ask(NoiseRepCommands.deviceInfo(), label: "device")

        onProgress?(SyncProgress(stage: .index, label: "Data index", done: 0, total: 0, chunks: 0, bytes: 0))
        _ = await ask(NoiseRepCommands.dataIndex(), label: "index")

        let todayComps = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        let fallbackDate = BandDate(year: todayComps.year ?? 2026, month: todayComps.month ?? 1, day: todayComps.day ?? 1)
        let listed = result.index.isEmpty
            ? NoiseRepMetricMeta.fallbackIds.map { IndexEntry(date: fallbackDate, metric: $0) }
            : result.index

        var seenDates: [String: BandDate] = [:]
        for item in listed { seenDates[item.date.iso] = item.date }
        let extra = seenDates.values.flatMap { date in
            NoiseRepMetricMeta.extraRecordIds
                .filter { mid in !listed.contains(where: { $0.metric == mid && $0.date.iso == date.iso }) }
                .map { IndexEntry(date: date, metric: $0) }
        }
        let allRecords = listed + extra

        for (i, item) in allRecords.enumerated() {
            let name = NoiseRepMetricMeta.names[item.metric] ?? "Channel \(item.metric)"
            onProgress?(SyncProgress(stage: .records, label: "\(name) \(item.date.iso.prefix(10))", done: i, total: allRecords.count, chunks: 0, bytes: 0))
            if case .fitness(let rec) = await ask(NoiseRepCommands.series(cmdType: 113, date: item.date, metricId: item.metric), label: "series-\(item.metric)") {
                if let persist = persistAndAllowConfirm, await persist(rec) {
                    _ = await ask(NoiseRepCommands.confirmFitnessRecord(date: item.date, metricId: item.metric), label: "confirm-\(item.metric)")
                }
            }
        }

        onProgress?(SyncProgress(stage: .controls, label: "Workout list / files", done: allRecords.count, total: allRecords.count, chunks: 0, bytes: 0))
        _ = await ask(NoiseRepCommands.ctl123(), label: "ctl123")
        _ = await ask(NoiseRepCommands.ctl117(), label: "ctl117")

        let fileCapDeadline = Date().addingTimeInterval(NoiseRepProtocol.fileTotalCapSeconds)
        while Date() < fileCapDeadline {
            let wait = min(NoiseRepProtocol.fileIdleTimeoutSeconds, max(0.05, fileCapDeadline.timeIntervalSinceNow))
            guard let raw = try? await transport.recv(timeoutSeconds: wait) else { break }
            if let decoded = try? NoiseRepDecoder.decodePayload(raw) {
                ingest(decoded, label: "push")
            }
        }

        result.files = NoiseRepDecoder.assembleFiles(fileChunks).map { f in
            let rri = f.name.localizedCaseInsensitiveContains("rri")
                ? NoiseRepDecoder.decodeRri(name: f.name, bytes: f.bytes)
                : nil
            return SyncedFileSummary(
                name: f.name,
                size: f.bytes.count,
                chunks: f.chunks,
                complete: f.complete,
                rri: rri,
                rawHex: rri == nil ? ProtoWire.hex(f.bytes) : nil
            )
        }

        onProgress?(SyncProgress(stage: .done, label: "Done", done: allRecords.count, total: allRecords.count, chunks: fileChunks.count, bytes: fileChunks.reduce(0) { $0 + $1.bytes.count }))
        return result
    }

    private func maxChunkPayloadBytes() -> Int {
        guard let p = peripheral else { return NoiseRepProtocol.defaultChunkPayloadBytes }
        let attCap = p.maximumWriteValueLength(for: .withoutResponse)
        return max(18, min(NoiseRepProtocol.defaultChunkPayloadBytes, attCap - 2))
    }

    private func handleIdleMessage(_ payload: Data) {
        sawTraffic = true
        silentPolls = 0
        if let worn = NoiseRepDecoder.parseWearStatus(payload) {
            onWearStatus?(worn)
        } else if let live = NoiseRepDecoder.parseBasicData(payload) {
            onLiveSample?(live)
        }
    }

    private func attemptConnectOrScan(explicitUUID: UUID?) {
        guard central.state == .poweredOn else { return }
        if let uuid = explicitUUID ?? UserDefaults.standard.string(forKey: Self.savedPeripheralKey).flatMap(UUID.init),
           let known = central.retrievePeripherals(withIdentifiers: [uuid]).first {
            peripheral = known
            known.delegate = self
            onStateChange?(.connecting)
            central.connect(known, options: nil)
            return
        }
        onStateChange?(.scanning)
        central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
    }

    private func enqueueCharacteristicWrite(uuid: CBUUID, data: Data) async throws {
        try await withCheckedThrowingContinuation { cont in
            cbQueue.async {
                guard let char = self.characteristics[uuid], let p = self.peripheral, p.state == .connected else {
                    cont.resume(throwing: NoiseRepError.characteristicMissing(uuid.uuidString))
                    return
                }
                self.pendingWrites.append((char, data, cont))
                self.pumpWriteQueue()
            }
        }
    }

    private func pumpWriteQueue() {
        guard activeWriteContinuation == nil, !pendingWrites.isEmpty, let p = peripheral, p.state == .connected else { return }
        let (char, data, cont) = pendingWrites.removeFirst()
        if char.properties.contains(.writeWithoutResponse) {
            p.writeValue(data, for: char, type: .withoutResponse)
            cont.resume()
            pumpWriteQueue()
        } else {
            activeWriteContinuation = cont
            p.writeValue(data, for: char, type: .withResponse)
        }
    }

    private func startPollTimer() {
        stopPollTimer()
        let timer = DispatchSource.makeTimerSource(queue: cbQueue)
        timer.schedule(deadline: .now() + NoiseRepProtocol.pollIntervalSeconds, repeating: NoiseRepProtocol.pollIntervalSeconds)
        timer.setEventHandler { [weak self] in
            guard let self, !self.isBusy, self.peripheral?.state == .connected else { return }
            if !self.sawTraffic {
                self.silentPolls += 1
                if self.silentPolls >= NoiseRepProtocol.maxSilentPolls, let p = self.peripheral {
                    self.central.cancelPeripheralConnection(p)
                    return
                }
            }
            self.sawTraffic = false
            let cmd = self.isLiveEnabled ? NoiseRepCommands.liveStart() : NoiseRepCommands.wearQuery()
            let maxBytes = self.maxChunkPayloadBytes()
            Task { try? await self.transport.send(cmd, maxChunkPayload: maxBytes) }
        }
        pollTimer = timer
        timer.resume()
    }

    private func stopPollTimer() {
        pollTimer?.cancel()
        pollTimer = nil
    }
}

extension NoiseRepManager: CBCentralManagerDelegate {
    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn && wantConnected {
            attemptConnectOrScan(explicitUUID: nil)
        } else if central.state != .poweredOn {
            stopPollTimer()
            onStateChange?(.disconnected)
        }
    }

    public func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        if let restored = (dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral])?.first {
            peripheral = restored
            restored.delegate = self
            wantConnected = true
        }
    }

    public func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        let localName = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? ""
        guard localName.hasPrefix(NoiseRepUUIDs.bandNamePrefix) else { return }

        central.stopScan()
        self.peripheral = peripheral
        peripheral.delegate = self
        UserDefaults.standard.set(peripheral.identifier.uuidString, forKey: Self.savedPeripheralKey)
        onStateChange?(.connecting)
        central.connect(peripheral, options: nil)
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        retryCount = 0
        silentPolls = 0
        sawTraffic = false
        characteristics.removeAll()
        peripheral.discoverServices([NoiseRepUUIDs.service])
    }

    public func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        stopPollTimer()
        Task { await transport.resetStreams() }
        if let active = activeWriteContinuation {
            activeWriteContinuation = nil
            active.resume(throwing: error ?? NoiseRepError.notConnected)
        }
        while !pendingWrites.isEmpty {
            pendingWrites.removeFirst().2.resume(throwing: error ?? NoiseRepError.notConnected)
        }
        guard wantConnected else {
            onStateChange?(.disconnected)
            return
        }
        onStateChange?(.reconnecting)
        let delay = min(NoiseRepProtocol.reconnectMaxSeconds, NoiseRepProtocol.reconnectBaseSeconds * pow(2.0, Double(retryCount)))
        retryCount += 1
        cbQueue.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, self.wantConnected, self.peripheral?.state != .connected else { return }
            self.attemptConnectOrScan(explicitUUID: nil)
        }
    }
}

extension NoiseRepManager: CBPeripheralDelegate {
    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard error == nil, let service = peripheral.services?.first(where: { $0.uuid == NoiseRepUUIDs.service }) else {
            onLog?("service discovery error: \(error?.localizedDescription ?? "missing 16186f00")")
            return
        }
        peripheral.discoverCharacteristics(NoiseRepUUIDs.notifyCharacteristics, for: service)
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard error == nil, let chars = service.characteristics else { return }
        pendingNotifyEnable.removeAll()
        for c in chars {
            characteristics[c.uuid] = c
            if c.properties.contains(.notify) {
                pendingNotifyEnable.append(c)
            }
        }
        if let first = pendingNotifyEnable.first {
            pendingNotifyEnable.removeFirst()
            peripheral.setNotifyValue(true, for: first)
        } else {
            finishLinkSetup()
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        if let error { onLog?("notify failed \(characteristic.uuid.uuidString): \(error.localizedDescription)") }
        if let next = pendingNotifyEnable.first {
            pendingNotifyEnable.removeFirst()
            peripheral.setNotifyValue(true, for: next)
        } else {
            finishLinkSetup()
        }
    }

    private func finishLinkSetup() {
        onStateChange?(.connected)
        startPollTimer()
        if isLiveEnabled {
            let chunkSize = maxChunkPayloadBytes()
            Task { try? await self.transport.send(NoiseRepCommands.liveStart(), maxChunkPayload: chunkSize) }
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        if let cont = activeWriteContinuation {
            activeWriteContinuation = nil
            if let error { cont.resume(throwing: error) } else { cont.resume() }
        }
        pumpWriteQueue()
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil, let value = characteristic.value else { return }
        let uuid = characteristic.uuid
        Task { await self.transport.handleNotify(charUUID: uuid, data: value) }
    }
}
