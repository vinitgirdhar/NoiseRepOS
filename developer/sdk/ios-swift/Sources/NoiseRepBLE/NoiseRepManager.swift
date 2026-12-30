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
    private var activeWorkoutType: UInt32?
    private var isBusy = false
    private var retryCount = 0
    private var silentPolls = 0
    private var sawTraffic = false
    private var pollTimer: DispatchSourceTimer?
    private var actCollector: (@Sendable (Data) -> Void)?

    public var onStateChange: (@Sendable (ConnectionState) -> Void)?
    public var onLiveSample: (@Sendable (LiveSample) -> Void)?
    public var onWorkoutSample: (@Sendable (LiveWorkoutSample) -> Void)?
    public var onWorkoutStatus: (@Sendable (RingSportStatus) -> Void)?
    public var onWorkoutDetail: (@Sendable (SportDetail6f03) -> Void)?
    public var onWearStatus: (@Sendable (Bool) -> Void)?
    public var onLog: (@Sendable (String) -> Void)?

    /// `allowCommands`: ids to permit on top of `NoiseRepCommandID.safe`, e.g. `[.setSystemTime]`.
    /// Anything else is refused with `NoiseRepError.unsafeCommand` before a byte is written.
    /// `confirmErase` is required for `NoiseRepCommandID.erase`: show the warning in an alert and
    /// return `true` only if the user agreed.
    public init(
        restoreIdentifier: String? = "com.noiserep.ble.restore",
        allowCommands: Set<NoiseRepCommandID> = [],
        confirmErase: NoiseRepTransport.EraseConfirmation? = nil
    ) {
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
            allowCommands: allowCommands,
            confirmErase: confirmErase,
            log: { [weak self] msg in self?.onLog?(msg) }
        )
        Task {
            await self.transport.setIdleHandler { [weak self] msg in
                self?.handleIdleMessage(msg)
            }
            await self.transport.setActHandler { [weak self] raw in
                self?.handleActMessage(raw)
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
    /// Changes the band, so it needs `allowCommands: [.setSystemTime]`.
    public func syncClockNow(use12HourFormat: Bool = false) async throws {
        let now = Date()
        let epochSec = UInt64(now.timeIntervalSince1970)
        let tzOffsetSec = Int32(TimeZone.current.secondsFromGMT(for: now))
        try await transport.send(
            NoiseRepCommands.setSystemTime(epochSeconds: epochSec, offsetSeconds: tzOffsetSec, is12Hour: use12HourFormat),
            maxChunkPayload: maxChunkPayloadBytes()
        )
    }

    private func sendAndMatch(payload: Data, expectedType: Int) async throws -> Data? {
        guard peripheral?.state == .connected else { throw NoiseRepError.notConnected }
        guard !isBusy else { throw NoiseRepError.busy }
        let chunkSize = maxChunkPayloadBytes()
        try await transport.send(payload, maxChunkPayload: chunkSize)
        let deadline = Date().addingTimeInterval(NoiseRepProtocol.replyTimeoutSeconds)
        while Date() < deadline {
            let remaining = max(0.05, deadline.timeIntervalSinceNow)
            guard let msg = try? await transport.recv(timeoutSeconds: remaining) else { return nil }
            if ProtoWire.optionalIntField(msg, 1) == expectedType { return msg }
            handleIdleMessage(msg)
        }
        return nil
    }

    /// Send a command, require a reply, and turn a non-zero band status into an error.
    private func request(_ payload: Data) async throws -> Data {
        let id = ProtoWire.intField(payload, 1)
        guard let reply = try await sendAndMatch(payload: payload, expectedType: id) else {
            throw NoiseRepError.timeout("reply to command \(id)")
        }
        let status = ProtoWire.intField(reply, 100)
        guard status == 0 else { throw NoiseRepError.commandRefused(id: id, status: status) }
        return reply
    }

    /// Saved buzz strength (`232`).
    public func getVibration() async throws -> NoiseRepVibrationLevel? {
        let reply = try await request(NoiseRepCommands.readProbe(commandId: Int(NoiseRepCommandID.getVibrationIntensity.rawValue)))
        return ProtoWire.sub(reply, 15)
            .flatMap { ProtoWire.optionalIntField($0, 9) }
            .flatMap(NoiseRepVibrationLevel.init(rawValue:))
    }

    /// Save buzz strength (`233`). The band confirms with one short buzz, except for `.off`.
    public func setVibration(_ level: NoiseRepVibrationLevel) async throws {
        _ = try await request(NoiseRepCommands.setVibration(level))
    }

    /// Buzz the band once. The protocol has no separate "buzz" command: the band buzzes when its
    /// strength is set, so `buzz(.hard)` also saves `.hard`. Without a level the saved one is re-sent.
    @discardableResult
    public func buzz(_ level: NoiseRepVibrationLevel? = nil) async throws -> NoiseRepVibrationLevel {
        var target = level
        if target == nil { target = try await getVibration() }
        guard let target, target != .off else { throw NoiseRepError.vibrationOff }
        try await setVibration(target)
        return target
    }

    /// "Find my band" (`161`). From the vendor schema; not yet confirmed on a real band.
    public func findBand() async throws {
        _ = try await request(NoiseRepCommands.readProbe(commandId: Int(NoiseRepCommandID.findWear.rawValue)))
    }

    /// Raw buzz duration (`727`). Unit unknown; the band may answer "not supported".
    public func getVibrationTime() async throws -> Int? {
        let reply = try await request(NoiseRepCommands.readProbe(commandId: Int(NoiseRepCommandID.getVibrationIntensityTime.rawValue)))
        return ProtoWire.sub(reply, 15).flatMap { ProtoWire.optionalIntField($0, 37) }
    }

    /// Set raw buzz duration (`728`). Needs `allowCommands: [.setVibrationIntensityTime]`.
    public func setVibrationTime(_ value: Int) async throws {
        _ = try await request(NoiseRepCommands.setVibrationTime(value))
    }

    /// Read-only query of current on-band workout status (`356 GET_RING_SPORT_STATUS`).
    public func getWorkoutStatus() async throws -> RingSportStatus? {
        guard let msg = try await sendAndMatch(
            payload: NoiseRepCommands.ringSportStatus(),
            expectedType: Int(NoiseRepCommandID.getRingSportStatus.rawValue)
        ), let st = NoiseRepDecoder.parseRingSportStatus(msg) else { return nil }
        activeWorkoutType = st.isSportActive ? st.sportType : nil
        onWorkoutStatus?(st)
        return st
    }

    /// Start high-frequency workout sensor tracking (`355`, `cfg0 -> cfg3` + `363` live stream).
    public func startWorkout(sportType: NoiseRepSportType = .outsideWalk, timestampSec: UInt64? = nil) async throws -> RingSportStatus? {
        try await startWorkout(rawSportType: sportType.rawValue, timestampSec: timestampSec)
    }

    public func startWorkout(rawSportType: UInt32, timestampSec: UInt64? = nil) async throws -> RingSportStatus? {
        let msg = try await sendAndMatch(
            payload: NoiseRepCommands.workoutControl(
                status: .start,
                sportType: rawSportType,
                timestampSec: timestampSec ?? UInt64(Date().timeIntervalSince1970)
            ),
            expectedType: Int(NoiseRepCommandID.setRingSportStatus.rawValue)
        )
        guard let msg, let st = NoiseRepDecoder.parseRingSportStatus(msg) else { return nil }
        if st.startStatus != 0 {
            throw NoiseRepError.workoutRejected("\(st.startError) (\(st.startStatus))")
        }
        activeWorkoutType = st.isSportActive ? st.sportType : rawSportType
        onWorkoutStatus?(st)
        return st
    }

    /// Pause the running workout (`355`, freezes active duration & pauses `363`).
    public func pauseWorkout(sportType: NoiseRepSportType? = nil, timestampSec: UInt64? = nil) async throws -> RingSportStatus? {
        let rawType = sportType?.rawValue ?? activeWorkoutType ?? NoiseRepSportType.outsideWalk.rawValue
        guard let msg = try await sendAndMatch(
            payload: NoiseRepCommands.workoutControl(
                status: .pause,
                sportType: rawType,
                timestampSec: timestampSec ?? UInt64(Date().timeIntervalSince1970)
            ),
            expectedType: Int(NoiseRepCommandID.setRingSportStatus.rawValue)
        ), let st = NoiseRepDecoder.parseRingSportStatus(msg) else { return nil }
        onWorkoutStatus?(st)
        return st
    }

    /// Resume a paused workout (`355`).
    public func resumeWorkout(sportType: NoiseRepSportType? = nil, timestampSec: UInt64? = nil) async throws -> RingSportStatus? {
        let rawType = sportType?.rawValue ?? activeWorkoutType ?? NoiseRepSportType.outsideWalk.rawValue
        guard let msg = try await sendAndMatch(
            payload: NoiseRepCommands.workoutControl(
                status: .resume,
                sportType: rawType,
                timestampSec: timestampSec ?? UInt64(Date().timeIntervalSince1970)
            ),
            expectedType: Int(NoiseRepCommandID.setRingSportStatus.rawValue)
        ), let st = NoiseRepDecoder.parseRingSportStatus(msg) else { return nil }
        onWorkoutStatus?(st)
        return st
    }

    /// Stop workout mode on the band (`355`, switches PPG back `cfg3 -> cfg0`).
    /// Set `fetchDetails: true` to read queued `6f03` `0x88`/`0x89` summary blocks non-destructively.
    public func stopWorkout(
        sportType: NoiseRepSportType? = nil,
        timestampSec: UInt64? = nil,
        fetchDetails: Bool = false,
        confirm: Bool = false
    ) async throws -> StopWorkoutResult {
        if fetchDetails && confirm { try await transport.authorize(.confirmFitnessSportIdList) }
        let rawType = sportType?.rawValue ?? activeWorkoutType ?? NoiseRepSportType.outsideWalk.rawValue
        let msg = try await sendAndMatch(
            payload: NoiseRepCommands.workoutControl(
                status: .end,
                sportType: rawType,
                timestampSec: timestampSec ?? UInt64(Date().timeIntervalSince1970)
            ),
            expectedType: Int(NoiseRepCommandID.setRingSportStatus.rawValue)
        )
        activeWorkoutType = nil
        let st = msg.flatMap(NoiseRepDecoder.parseRingSportStatus)
        if let st { onWorkoutStatus?(st) }
        let details = fetchDetails ? try await fetchWorkoutDetails(confirm: confirm) : nil
        return StopWorkoutResult(status: st, details: details)
    }

    private final class WorkoutCollectorBox: @unchecked Sendable {
        private let lock = NSLock()
        private var lastActAt = Date()
        private var result = WorkoutHistoryResult()

        func append(_ raw: Data, parsed: SportDetail6f03?) {
            lock.lock()
            lastActAt = Date()
            result.rawBlocks.append(raw)
            if let parsed { result.details.append(parsed) }
            lock.unlock()
        }

        func setSportIds(_ entries: [SportIdEntry]) {
            lock.lock()
            result.sportIds = entries
            lock.unlock()
        }

        func status() -> (hasAny: Bool, quietFor: TimeInterval) {
            lock.lock()
            defer { lock.unlock() }
            return (!result.rawBlocks.isEmpty, Date().timeIntervalSince(lastActAt))
        }

        func snapshot() -> WorkoutHistoryResult {
            lock.lock()
            defer { lock.unlock() }
            return result
        }
    }

    /// Fetch queued workout records (`117 -> 119 -> 6f03`).
    /// Never sends `121` (`CONFIRM_FITNESS_SPORT_ID_LIST`) unless `confirm: true`, which also
    /// needs `allowCommands: [.confirmFitnessSportIdList]` and `confirmErase`.
    public func fetchWorkoutDetails(confirm: Bool = false, waitSeconds: TimeInterval = 3.0) async throws -> WorkoutHistoryResult {
        if confirm { try await transport.authorize(.confirmFitnessSportIdList) }
        guard peripheral?.state == .connected else { throw NoiseRepError.notConnected }
        guard !isBusy else { throw NoiseRepError.busy }
        isBusy = true
        let chunkSize = maxChunkPayloadBytes()
        await transport.setIdleHandler(nil)

        let box = WorkoutCollectorBox()
        actCollector = { raw in
            box.append(raw, parsed: NoiseRepDecoder.decodeSportDetail6f03(raw))
        }

        func finishBusy() async {
            actCollector = nil
            await transport.setIdleHandler { [weak self] msg in self?.handleIdleMessage(msg) }
            if isLiveEnabled, peripheral?.state == .connected {
                try? await transport.send(NoiseRepCommands.liveStart(), maxChunkPayload: chunkSize)
            }
            isBusy = false
        }

        do {
            if isLiveEnabled {
                try await transport.send(NoiseRepCommands.liveStop(), maxChunkPayload: chunkSize)
            }
            try await Task.sleep(nanoseconds: UInt64(NoiseRepProtocol.liveDrainPauseSeconds * 1_000_000_000))
            _ = await transport.drainQueued()

            try await transport.send(NoiseRepCommands.ctl117(), maxChunkPayload: chunkSize)
            var rawIds: Data?
            let idDeadline = Date().addingTimeInterval(NoiseRepProtocol.replyTimeoutSeconds)
            while Date() < idDeadline {
                guard let reply = try? await transport.recv(timeoutSeconds: max(0.05, idDeadline.timeIntervalSinceNow)) else { break }
                if ProtoWire.optionalIntField(reply, 1) == Int(NoiseRepCommandID.getFitnessSportIdList.rawValue),
                   case .sportIds(let raw, let entries) = try? NoiseRepDecoder.decodePayload(reply) {
                    rawIds = raw
                    box.setSportIds(entries)
                    break
                }
            }

            if let rawIds, rawIds.count >= 7 {
                try await transport.send(NoiseRepCommands.requestSportIds(rawIds), maxChunkPayload: chunkSize)
                let hardEnd = Date().addingTimeInterval(max(waitSeconds, 6.0))
                while Date() < hardEnd {
                    try? await Task.sleep(nanoseconds: 80_000_000)
                    let st = box.status()
                    if st.hasAny && st.quietFor >= 0.6 { break }
                    if !st.hasAny && st.quietFor >= waitSeconds { break }
                }
                if confirm && box.status().hasAny {
                    try await transport.send(NoiseRepCommands.confirmSportIds(rawIds), maxChunkPayload: chunkSize)
                    _ = try? await transport.recv(timeoutSeconds: NoiseRepProtocol.replyTimeoutSeconds)
                }
            }

            await finishBusy()
            return box.snapshot()
        } catch {
            await finishBusy()
            throw error
        }
    }

    /// Full read-only (default) or opt-in confirmed history sync.
    /// Pauses 10s poll timer, stops live push, drains 1.5s, syncs, and resumes live push.
    /// `persistAndAllowConfirm` also needs `allowCommands: [.confirmFitnessTypeId]` and `confirmErase`.
    public func syncHistory(
        onProgress: (@Sendable (SyncProgress) -> Void)? = nil,
        persistAndAllowConfirm: (@Sendable (FitnessRecord) async -> Bool)? = nil
    ) async throws -> SyncResult {
        if persistAndAllowConfirm != nil { try await transport.authorize(.confirmFitnessTypeId) }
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
            case .sportStatus, .workoutLive, .sportIds:
                break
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
        // 117 alone triggers the file push. Never add 123: it makes the band delete synced data.
        _ = await ask(NoiseRepCommands.ctl117(), label: "ctl117")

        let fileCapDeadline = Date().addingTimeInterval(NoiseRepProtocol.fileTotalCapSeconds)
        // Only file data keeps this waiting: live readings or another app's traffic must not.
        var quietDeadline = Date().addingTimeInterval(NoiseRepProtocol.fileIdleTimeoutSeconds)
        while true {
            let wait = min(quietDeadline, fileCapDeadline).timeIntervalSinceNow
            guard wait > 0, let raw = try? await transport.recv(timeoutSeconds: wait) else { break }
            guard let decoded = try? NoiseRepDecoder.decodePayload(raw) else { continue }
            ingest(decoded, label: "push")
            if case .file = decoded {
                quietDeadline = Date().addingTimeInterval(NoiseRepProtocol.fileIdleTimeoutSeconds)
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
        } else if let workout = NoiseRepDecoder.parseWorkoutStream(payload) {
            onWorkoutSample?(workout)
        } else if let st = NoiseRepDecoder.parseRingSportStatus(payload) {
            activeWorkoutType = st.isSportActive ? st.sportType : nil
            onWorkoutStatus?(st)
        }
    }

    private func handleActMessage(_ raw: Data) {
        sawTraffic = true
        silentPolls = 0
        actCollector?(raw)
        if let parsed = NoiseRepDecoder.decodeSportDetail6f03(raw) {
            onWorkoutDetail?(parsed)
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
            let cmd = self.isLiveEnabled
                ? NoiseRepCommands.liveStart()
                : (self.activeWorkoutType != nil ? NoiseRepCommands.ringSportStatus() : NoiseRepCommands.wearQuery())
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
        guard NoiseRepUUIDs.bandNamePrefixes.contains(where: { localName.hasPrefix($0) }) else { return }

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
