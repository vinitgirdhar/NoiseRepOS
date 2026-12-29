import CoreBluetooth
import Foundation

/// Thread-safe Actor implementing Noise REP chunk framing, Start/End/NACK ACK handshake,
/// out-of-order incoming chunk reassembly, and async `send`/`recv` semantics.
public actor NoiseRepTransport {
    public typealias WriteHandler = @Sendable (_ charUUID: CBUUID, _ bytes: Data) async throws -> Void
    public typealias LogHandler = @Sendable (String) -> Void
    /// Show `warning` to the person wearing the band and return `true` only if they agreed.
    public typealias EraseConfirmation = @Sendable (_ warning: String, _ command: NoiseRepCommandID) async -> Bool

    private struct StreamBuffer {
        let expectedChunks: Int
        var parts: [Int: Data] = [:]
    }

    private let writer: WriteHandler
    private let log: LogHandler
    private let allowed: Set<NoiseRepCommandID>
    private let confirmErase: EraseConfirmation?
    private var acceptedRecordErase: Set<NoiseRepCommandID> = []
    private var streams: [CBUUID: StreamBuffer] = [:]
    private var messageQueue: [Data] = []
    private var waiters: [(id: UUID, cont: CheckedContinuation<Data, Error>)] = []
    private var activeAck: (id: UUID, cont: CheckedContinuation<Void, Error>)?
    private var activeResendChunks: [Data] = []
    private var sendBusy = false
    private var sendWaiters: [CheckedContinuation<Void, Never>] = []

    public var idleHandler: (@Sendable (Data) -> Void)?
    public var actHandler: (@Sendable (Data) -> Void)?
    public var onFrame: (@Sendable (_ dir: String, _ bytes: Data) -> Void)?

    /// `allowCommands`: ids to permit on top of `NoiseRepCommandID.safe`. Erase ids also need `confirmErase`.
    public init(
        writer: @escaping WriteHandler,
        allowCommands: Set<NoiseRepCommandID> = [],
        confirmErase: EraseConfirmation? = nil,
        log: @escaping LogHandler = { _ in }
    ) {
        self.writer = writer
        self.log = log
        self.allowed = NoiseRepCommandID.safe.union(allowCommands)
        self.confirmErase = confirmErase
    }

    /// Throws for ids that are not unlocked, and for erase ids whose warning the user did not accept.
    public func authorize(_ id: NoiseRepCommandID) async throws {
        guard allowed.contains(id) else { throw NoiseRepError.unsafeCommand(Int(id.rawValue)) }
        guard NoiseRepCommandID.erase.contains(id), !acceptedRecordErase.contains(id) else { return }
        guard let confirmErase, await confirmErase(NoiseRepCommandID.eraseWarning, id) else {
            throw NoiseRepError.eraseNotConfirmed(Int(id.rawValue))
        }
        // 115 / 121 go out once per saved record, so one answer covers them until the next connection.
        if id != .fitnessDataReceptionStatus { acceptedRecordErase.insert(id) }
    }

    public func setIdleHandler(_ handler: (@Sendable (Data) -> Void)?) {
        idleHandler = handler
    }

    public func setActHandler(_ handler: (@Sendable (Data) -> Void)?) {
        actHandler = handler
    }

    public func setFrameHook(_ hook: (@Sendable (_ dir: String, _ bytes: Data) -> Void)?) {
        onFrame = hook
    }

    /// Feed raw `characteristic.value` notifications from 6f01 / 6f02 / 6f03 here.
    public func handleNotify(charUUID: CBUUID, data rawData: Data) {
        let data = Data(rawData)
        log("<- [\(charUUID.uuidString.prefix(8))] \(ProtoWire.hex(data))")
        guard data.count >= 3 else { return }

        let seq = Int(data[0]) | (Int(data[1]) << 8)
        if seq == 0 {
            let kind = data[2]
            if kind == 0 {
                let n = data.count >= 6 ? (Int(data[4]) | (Int(data[5]) << 8)) : 0
                streams[charUUID] = StreamBuffer(expectedChunks: n)
                Task { try? await writer(charUUID, NoiseRepProtocol.ackStart) }
            } else if kind == 1, data.count >= 4 {
                let status = data[3]
                if status == 1, let ack = activeAck {
                    activeAck = nil
                    ack.cont.resume()
                } else if status == 2, let ack = activeAck {
                    activeAck = nil
                    ack.cont.resume(throwing: NoiseRepError.bandNack)
                } else if status == 5, data.count >= 6 {
                    let reqSeq = Int(data[4]) | (Int(data[5]) << 8)
                    if reqSeq >= 1 && reqSeq <= activeResendChunks.count {
                        let resendFrame = activeResendChunks[reqSeq - 1]
                        Task { try? await writer(NoiseRepUUIDs.writeChar, resendFrame) }
                    }
                }
            }
            return
        }

        guard var stream = streams[charUUID] else { return }
        stream.parts[seq] = Data(data[2...])
        if stream.expectedChunks > 0 && stream.parts.count >= stream.expectedChunks {
            streams.removeValue(forKey: charUUID)
            let orderedKeys = stream.parts.keys.sorted()
            var full = Data()
            for key in orderedKeys {
                if let piece = stream.parts[key] { full.append(piece) }
            }
            Task { try? await writer(charUUID, NoiseRepProtocol.ackEnd) }
            onFrame?("rx", full)

            if charUUID == NoiseRepUUIDs.actChar, let actHandler {
                actHandler(full)
                return
            }

            if !waiters.isEmpty {
                let waiter = waiters.removeFirst()
                waiter.cont.resume(returning: full)
            } else if let idleHandler {
                idleHandler(full)
            } else {
                messageQueue.append(full)
            }
        } else {
            streams[charUUID] = stream
        }
    }

    public func send(_ payload: Data, maxChunkPayload: Int = NoiseRepProtocol.defaultChunkPayloadBytes) async throws {
        let rawId = ProtoWire.optionalIntField(payload, 1) ?? -1
        guard ProtoWire.fieldAll(payload, 1).count == 1,
              let id = UInt32(exactly: rawId).flatMap(NoiseRepCommandID.init(rawValue:))
        else { throw NoiseRepError.unsafeCommand(rawId) }
        try await authorize(id)
        while sendBusy {
            await withCheckedContinuation { cont in sendWaiters.append(cont) }
        }
        sendBusy = true
        defer {
            sendBusy = false
            activeResendChunks = []
            if !sendWaiters.isEmpty {
                sendWaiters.removeFirst().resume()
            }
        }

        let chunkSize = max(18, min(NoiseRepProtocol.defaultChunkPayloadBytes, maxChunkPayload))
        let count = max(1, Int(ceil(Double(payload.count) / Double(chunkSize))))
        var frames: [Data] = []
        frames.reserveCapacity(count)

        for i in 0..<count {
            let start = i * chunkSize
            let end = min(payload.count, start + chunkSize)
            let seq = i + 1
            var frame = Data([UInt8(seq & 0xFF), UInt8(seq >> 8)])
            frame.append(payload[start..<end])
            frames.append(frame)
        }
        activeResendChunks = frames

        log("-> \(ProtoWire.hex(payload))")
        onFrame?("tx", payload)

        let header = Data([0x00, 0x00, 0x00, 0x00, UInt8(count & 0xFF), UInt8(count >> 8)])
        let ackId = UUID()
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            activeAck = (id: ackId, cont: cont)
            Task {
                do {
                    try await writer(NoiseRepUUIDs.writeChar, header)
                    try await Task.sleep(nanoseconds: UInt64(NoiseRepProtocol.writeTimeoutSeconds * 1_000_000_000))
                    if let pending = await clearAckIfPending(id: ackId) {
                        pending.resume(throwing: NoiseRepError.timeout("start ack"))
                    }
                } catch {
                    if let pending = await clearAckIfPending(id: ackId) {
                        pending.resume(throwing: error)
                    }
                }
            }
        }

        for frame in frames {
            try await writer(NoiseRepUUIDs.writeChar, frame)
        }
    }

    private func clearAckIfPending(id: UUID) -> CheckedContinuation<Void, Error>? {
        guard let pending = activeAck, pending.id == id else { return nil }
        activeAck = nil
        return pending.cont
    }

    public func recv(timeoutSeconds: TimeInterval = NoiseRepProtocol.recvTimeoutSeconds) async throws -> Data {
        if !messageQueue.isEmpty {
            return messageQueue.removeFirst()
        }
        let token = UUID()
        return try await withCheckedThrowingContinuation { cont in
            waiters.append((id: token, cont: cont))
            Task {
                try? await Task.sleep(nanoseconds: UInt64(max(0.01, timeoutSeconds) * 1_000_000_000))
                await cancelWaiter(id: token)
            }
        }
    }

    private func cancelWaiter(id: UUID) {
        guard let idx = waiters.firstIndex(where: { $0.id == id }) else { return }
        let expired = waiters.remove(at: idx)
        expired.cont.resume(throwing: NoiseRepError.timeout("reply"))
    }

    @discardableResult
    public func drainQueued() -> [Data] {
        let items = messageQueue
        messageQueue.removeAll()
        return items
    }

    public func resetStreams() {
        streams.removeAll()
        messageQueue.removeAll()
        acceptedRecordErase.removeAll()
        if let ack = activeAck {
            activeAck = nil
            ack.cont.resume(throwing: NoiseRepError.notConnected)
        }
        while !waiters.isEmpty {
            waiters.removeFirst().cont.resume(throwing: NoiseRepError.notConnected)
        }
    }
}
