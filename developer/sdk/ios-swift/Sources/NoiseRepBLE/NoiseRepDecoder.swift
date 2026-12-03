import Foundation

public enum NoiseRepCommands {
    public static func deviceInfo() -> Data {
        ProtoWire.encode([(1, .int(Int(NoiseRepCommandID.getDeviceInfo.rawValue)))])
    }

    public static func dataIndex(transMode: Int = 3) -> Data {
        ProtoWire.encode([
            (1, .int(Int(NoiseRepCommandID.getFitnessTypeIdList.rawValue))),
            (9, .bytes(ProtoWire.encode([(29, .int(transMode))])))
        ])
    }

    /// CAUTION: Setting `cmdType = 115` tells the band the record was delivered and may be deleted.
    public static func series(cmdType: Int = 113, date: BandDate, metricId: Int) -> Data {
        let d = ProtoWire.encode([
            (1, .int(date.year)),
            (2, .int(date.month)),
            (3, .int(date.day)),
            (4, .int(date.hour)),
            (5, .int(date.minute)),
            (6, .int(date.second))
        ])
        let entry = ProtoWire.encode([(1, .bytes(d)), (2, .int(metricId))])
        let query = ProtoWire.encode([(1, .bytes(entry))])
        return ProtoWire.encode([(1, .int(cmdType)), (9, .bytes(query))])
    }

    public static func ctl117() -> Data {
        ProtoWire.encode([(1, .int(Int(NoiseRepCommandID.getFitnessSportIdList.rawValue)))])
    }

    public static func ctl123() -> Data {
        ProtoWire.encode([
            (1, .int(Int(NoiseRepCommandID.fitnessDataReceptionStatus.rawValue))),
            (9, .bytes(ProtoWire.encode([(28, .int(1))])))
        ])
    }

    public static func liveStart() -> Data {
        ProtoWire.encode([
            (1, .int(Int(NoiseRepCommandID.phoneSendBasicDataReport.rawValue))),
            (12, .bytes(ProtoWire.encode([(3, .int(0))])))
        ])
    }

    public static func liveStop() -> Data {
        ProtoWire.encode([
            (1, .int(Int(NoiseRepCommandID.phoneSendBasicDataReport.rawValue))),
            (12, .bytes(ProtoWire.encode([(3, .int(1))])))
        ])
    }

    public static func wearQuery() -> Data {
        ProtoWire.encode([(1, .int(Int(NoiseRepCommandID.getRingWearStatus.rawValue)))])
    }

    public static func readProbe(commandId: Int) -> Data {
        ProtoWire.encode([(1, .int(commandId))])
    }

    /// Synchronize band RTC clock (fixes default 2002-03-01 clock on freshly unpaired bands).
    public static func setSystemTime(epochSeconds: UInt64, offsetSeconds: Int32, is12Hour: Bool = false) -> Data {
        let timeSet = ProtoWire.encode([
            (1, .varint(epochSeconds)),
            (2, .varint(ProtoWire.zigzagEncode32(offsetSeconds))),
            (3, .int(is12Hour ? 1 : 0))
        ])
        return ProtoWire.encode([
            (1, .int(Int(NoiseRepCommandID.setSystemTime.rawValue))),
            (5, .bytes(ProtoWire.encode([(1, .bytes(timeSet))])))
        ])
    }

    /// Destructively confirm delivery of one record (allows band flash cleanup).
    public static func confirmFitnessRecord(date: BandDate, metricId: Int) -> Data {
        series(cmdType: Int(NoiseRepCommandID.confirmFitnessTypeId.rawValue), date: date, metricId: metricId)
    }
}

public enum NoiseRepDecoder {
    private static let isoFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static func epochIso(_ sec: Int) -> String {
        isoFormatter.string(from: Date(timeIntervalSince1970: TimeInterval(sec)))
    }

    private static func ascii(_ data: Data?) -> String {
        guard let d = data else { return "" }
        return String(data: d, encoding: .utf8) ?? String(decoding: d, as: UTF8.self)
    }

    public static func decodeDate(_ data: Data) -> BandDate {
        BandDate(
            year: ProtoWire.intField(data, 1),
            month: ProtoWire.intField(data, 2),
            day: ProtoWire.intField(data, 3),
            hour: ProtoWire.intField(data, 4),
            minute: ProtoWire.intField(data, 5),
            second: ProtoWire.intField(data, 6)
        )
    }

    private static func u16be(_ data: Data?, maxItems: Int = Int.max) -> [Int]? {
        guard let raw = data else { return nil }
        let b = Data(raw)
        guard b.count >= 2 else { return nil }
        let count = min(b.count / 2, maxItems)
        var out: [Int] = []
        out.reserveCapacity(count)
        for i in 0..<count {
            out.append((Int(b[i * 2]) << 8) | Int(b[i * 2 + 1]))
        }
        return out
    }

    private static func decodeSamples(_ data: Data?, width: Int, scale: Double) -> [Double] {
        guard let raw = data else { return [] }
        let b = Data(raw)
        let blank = width == 1 ? 0xFF : 0xFFFF
        var out: [Double] = []
        var i = 0
        while i + width <= b.count {
            let v = width == 1 ? Int(b[i]) : ((Int(b[i]) << 8) | Int(b[i + 1]))
            if v == blank {
                out.append(0)
            } else if scale == 1.0 {
                out.append(Double(v))
            } else {
                out.append((Double(v) * scale * 100).rounded() / 100)
            }
            i += width
        }
        return out
    }

    private static func listItems(_ body: Data, field fno: Int) -> [Data] {
        guard let holder = ProtoWire.sub(body, fno) else { return [] }
        return ProtoWire.fieldAll(holder, 1).compactMap(\.dataValue)
    }

    private static func findSeriesBody(_ payload: Data) throws -> (metric: Int, date: BandDate, body: Data) {
        guard let container = ProtoWire.bytesField(payload, 9) else {
            throw ProtoWireError.truncatedField
        }
        for field in try ProtoWire.parse(container) {
            guard field.wireType == 2, let body = field.value.dataValue else { continue }
            guard let entry = ProtoWire.bytesField(body, 1),
                  let dateBuf = ProtoWire.bytesField(entry, 1),
                  let metric = ProtoWire.optionalIntField(entry, 2) else {
                continue
            }
            return (metric, decodeDate(dateBuf), body)
        }
        throw ProtoWireError.truncatedField
    }

    public static func decodeDaily(_ body: Data) -> (channels: [String: [Int]], totals: [String: Int]) {
        let chMap: [(String, Int, Int?)] = [
            ("steps", 3, 9),
            ("distance_m", 5, nil),
            ("calories", 7, 10),
            ("active_calories", 15, 13)
        ]
        var channels: [String: [Int]] = [:]
        var totals: [String: Int] = [:]

        for (name, arrField, scalarField) in chMap {
            guard let vals = u16be(ProtoWire.bytesField(body, arrField), maxItems: 24) else { continue }
            channels[name] = vals
            if let sf = scalarField, let scalar = ProtoWire.optionalIntField(body, sf) {
                totals[name] = scalar
            } else {
                totals[name] = vals.reduce(0, +)
            }
        }
        return (channels, totals)
    }

    private static func decodeSleep(_ body: Data) -> SleepRecord? {
        guard let exists = ProtoWire.optionalIntField(body, 2), exists != 0,
              let entry = ProtoWire.optionalIntField(body, 3), entry != 0,
              let wake = ProtoWire.optionalIntField(body, 4), wake != 0 else {
            return nil
        }

        let mins = { (fno: Int) -> Int? in
            ProtoWire.optionalIntField(body, fno).map { $0 / 60 }
        }
        let stages = listItems(body, field: 14).compactMap { item -> SleepStageEvent? in
            guard let ts = ProtoWire.optionalIntField(item, 1) else { return nil }
            let code = ProtoWire.intField(item, 3, default: 0)
            return SleepStageEvent(startIso: epochIso(ts), stage: NoiseRepMetricMeta.sleepStages[code] ?? "unknown")
        }

        return SleepRecord(
            bedtimeIso: epochIso(entry),
            wakeIso: epochIso(wake),
            totalMinutes: mins(5),
            deepMinutes: mins(12),
            lightMinutes: mins(11),
            remMinutes: mins(13),
            awakeMinutes: mins(10),
            score: ProtoWire.optionalIntField(body, 9),
            latencyMinutes: mins(7),
            efficiency: ProtoWire.optionalIntField(body, 8),
            inBedMinutes: mins(6),
            stages: stages
        )
    }

    public static func decodeFitness(_ payload: Data) throws -> FitnessRecord {
        let (metric, date, body) = try findSeriesBody(payload)
        var rec = FitnessRecord(
            metric: metric,
            name: NoiseRepMetricMeta.names[metric] ?? "Channel \(metric)",
            dateIso: date.iso
        )

        if metric == 15 {
            rec.sleep = decodeSleep(body)
            return rec
        }
        if metric == 16 {
            rec.naps = listItems(body, field: 2).compactMap { item in
                guard ProtoWire.intField(item, 1) != 0,
                      let start = ProtoWire.optionalIntField(item, 2),
                      let end = ProtoWire.optionalIntField(item, 3) else { return nil }
                return NapRecord(
                    startIso: epochIso(start),
                    endIso: epochIso(end),
                    totalMinutes: ProtoWire.optionalIntField(item, 4).map { $0 / 60 }
                )
            }
            return rec
        }
        if metric == 20 {
            rec.workouts = listItems(body, field: 2).compactMap { item in
                guard let start = ProtoWire.optionalIntField(item, 3) else { return nil }
                let kindCode = ProtoWire.intField(item, 1, default: 0)
                let levelCode = ProtoWire.optionalIntField(item, 2)
                return AutoWorkoutRecord(
                    startIso: epochIso(start),
                    kind: NoiseRepMetricMeta.workoutKinds[kindCode] ?? "activity",
                    durationSeconds: ProtoWire.optionalIntField(item, 4),
                    level: levelCode.flatMap { NoiseRepMetricMeta.workoutLevels[$0] },
                    steps: ProtoWire.optionalIntField(item, 5),
                    kcal: ProtoWire.optionalIntField(item, 6)
                )
            }
            return rec
        }
        if metric == 0 {
            let (channels, totals) = decodeDaily(body)
            rec.channels = channels
            rec.totals = totals
            return rec
        }
        if metric == 17 {
            rec.healthScore = ProtoWire.optionalIntField(body, 2)
            rec.sedentaryMinutes = ProtoWire.optionalIntField(body, 3).map { $0 / 60 }
            return rec
        }

        if let layout = NoiseRepMetricMeta.arrayLayouts[metric] {
            rec.samples = decodeSamples(ProtoWire.bytesField(body, layout.field), width: layout.width, scale: layout.scale)
        } else if let raw = ProtoWire.bytesField(body, 3) {
            rec.samples = raw.map { Double($0) }
        } else if let f2 = ProtoWire.bytesField(body, 2) {
            rec.rawHex = ProtoWire.hex(f2)
        }

        if !rec.samples.isEmpty, 86_400 % rec.samples.count == 0 {
            rec.intervalSeconds = 86_400 / rec.samples.count
        }
        if metric == 2, let rhr = ProtoWire.optionalIntField(body, 6), rhr > 0 {
            rec.restingHr = rhr
        }
        return rec
    }

    public static func decodePayload(_ payload: Data) throws -> DecodedPayload {
        let type = ProtoWire.intField(payload, 1, default: 0)
        if let status = ProtoWire.optionalIntField(payload, 100) {
            return .status(type: type, code: status)
        }
        switch type {
        case Int(NoiseRepCommandID.getDeviceInfo.rawValue):
            guard let di = ProtoWire.sub(payload, 4, 1) else { throw ProtoWireError.truncatedField }
            let bat = ProtoWire.sub(di, 5)
            return .device(DeviceInfo(
                firmware: ascii(ProtoWire.bytesField(di, 1)),
                serial: ascii(ProtoWire.bytesField(di, 2)),
                mac: ascii(ProtoWire.bytesField(di, 3)),
                model: ascii(ProtoWire.bytesField(di, 4)),
                battery: bat.flatMap { ProtoWire.optionalIntField($0, 1) }
            ))
        case Int(NoiseRepCommandID.getFitnessTypeIdList.rawValue):
            guard let c = ProtoWire.sub(payload, 9, 2) else { throw ProtoWireError.truncatedField }
            let records = ProtoWire.fieldAll(c, 1).compactMap(\.dataValue).compactMap { entry -> IndexEntry? in
                guard let d = ProtoWire.bytesField(entry, 1),
                      let metric = ProtoWire.optionalIntField(entry, 2) else { return nil }
                return IndexEntry(date: decodeDate(d), metric: metric)
            }
            return .index(records)
        case Int(NoiseRepCommandID.requestFitnessTypeId.rawValue),
             Int(NoiseRepCommandID.confirmFitnessTypeId.rawValue):
            return .fitness(try decodeFitness(payload))
        case Int(NoiseRepCommandID.fileInfoUpdate.rawValue):
            guard let f = ProtoWire.sub(payload, 16, 1) else { throw ProtoWireError.truncatedField }
            let name = ascii(ProtoWire.bytesField(f, 1))
                .trimmingCharacters(in: CharacterSet(charactersIn: "\0").union(.whitespacesAndNewlines))
            return .file(FileChunkReply(
                name: name,
                bytes: ProtoWire.bytesField(f, 2) ?? Data(),
                flag: ProtoWire.intField(f, 3, default: 0)
            ))
        default:
            return .unknown(type: type)
        }
    }

    public static func parseBasicData(_ payload: Data) -> LiveSample? {
        guard ProtoWire.optionalIntField(payload, 1) == Int(NoiseRepCommandID.reportBasicData.rawValue),
              let d = ProtoWire.sub(payload, 12, 4) else { return nil }
        let bat = ProtoWire.sub(d, 7)
        let hr = ProtoWire.optionalIntField(d, 4)
        let spo2 = ProtoWire.optionalIntField(d, 5)
        let stress = ProtoWire.optionalIntField(d, 13)
        return LiveSample(
            at: Date(),
            steps: ProtoWire.optionalIntField(d, 1),
            calories: ProtoWire.optionalIntField(d, 14) ?? ProtoWire.optionalIntField(d, 2),
            activeCalories: ProtoWire.optionalIntField(d, 15),
            distanceMeters: ProtoWire.optionalIntField(d, 3),
            heartRate: hr == 0 ? nil : hr,
            spo2: spo2 == 0 ? nil : spo2,
            stress: stress == 0 ? nil : stress,
            sleepDuration: ProtoWire.optionalIntField(d, 9),
            activityDuration: ProtoWire.optionalIntField(d, 12),
            standingHours: ProtoWire.optionalIntField(d, 8),
            battery: bat.flatMap { ProtoWire.optionalIntField($0, 1) },
            batteryStatus: bat.flatMap { ProtoWire.optionalIntField($0, 2) }
        )
    }

    public static func parseWearStatus(_ payload: Data) -> Bool? {
        guard ProtoWire.optionalIntField(payload, 1) == Int(NoiseRepCommandID.getRingWearStatus.rawValue),
              let mf = ProtoWire.sub(payload, 12),
              let val = ProtoWire.optionalIntField(mf, 12) else { return nil }
        return val != 0
    }

    public static func assembleFiles(_ chunks: [FileChunkReply]) -> [AssembledFile] {
        let rank: [Int: Int] = [0: 0, 1: 1, 2: 2]
        var order: [String] = []
        var groups: [String: [(Int, FileChunkReply)]] = [:]
        for (i, c) in chunks.enumerated() {
            let name = c.name.trimmingCharacters(in: CharacterSet(charactersIn: "\0").union(.whitespacesAndNewlines))
            if groups[name] == nil {
                order.append(name)
                groups[name] = []
            }
            groups[name]?.append((i, c))
        }
        return order.map { name in
            let sorted = (groups[name] ?? []).sorted { a, b in
                let ra = rank[a.1.flag] ?? 1
                let rb = rank[b.1.flag] ?? 1
                return ra != rb ? ra < rb : a.0 < b.0
            }
            var joined = Data()
            for item in sorted { joined.append(item.1.bytes) }
            let complete = (sorted.first?.1.flag == 0) && (sorted.last?.1.flag == 2)
            return AssembledFile(name: name, bytes: joined, chunks: sorted.count, complete: complete)
        }
    }

    /// Band file names stamp the END of the recording window in local time: YYYY-M-D-HHMM_...
    public static func parseNameTimeMs(_ name: String) -> Int64? {
        let pattern = #"^(\d{4})-(\d{1,2})-(\d{1,2})[-_](\d{2})(\d{2})"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)),
              match.numberOfRanges == 6 else { return nil }
        func num(_ idx: Int) -> Int? {
            guard let r = Range(match.range(at: idx), in: name) else { return nil }
            return Int(name[r])
        }
        guard let y = num(1), let mo = num(2), let d = num(3), let h = num(4), let mi = num(5) else { return nil }
        var comps = DateComponents()
        comps.calendar = Calendar.current
        comps.year = y
        comps.month = mo
        comps.day = d
        comps.hour = h
        comps.minute = mi
        comps.second = 0
        guard let date = comps.date else { return nil }
        return Int64((date.timeIntervalSince1970 * 1000.0).rounded())
    }

    public static func decodeRri(name: String, bytes: Data) -> RriFileResult? {
        guard let endMs = parseNameTimeMs(name) else { return nil }
        let raw = Data(bytes)
        let slots = raw.count / 2
        let startMs = endMs - Int64(slots) * 1000
        var beats: [RriBeat] = []
        beats.reserveCapacity(slots / 4)
        for i in 0..<slots {
            let rr = Int(raw[2 * i]) | (Int(raw[2 * i + 1]) << 8)
            if rr != 0 && rr != 0xFFFF {
                beats.append(RriBeat(timestampMs: startMs + Int64(i) * 1000, rrMs: rr))
            }
        }
        return RriFileResult(startMs: startMs, endMs: endMs, slots: slots, beats: beats)
    }
}
