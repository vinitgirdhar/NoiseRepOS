import Foundation

public struct BandDate: Sendable, Equatable {
    public let year: Int
    public let month: Int
    public let day: Int
    public let hour: Int
    public let minute: Int
    public let second: Int

    public init(year: Int, month: Int, day: Int, hour: Int = 0, minute: Int = 0, second: Int = 0) {
        self.year = year
        self.month = month
        self.day = day
        self.hour = hour
        self.minute = minute
        self.second = second
    }

    public var iso: String {
        String(format: "%04d-%02d-%02dT%02d:%02d:%02d", year, month, day, hour, minute, second)
    }
}

public struct DeviceInfo: Sendable {
    public let firmware: String
    public let serial: String
    public let mac: String
    public let model: String
    public let battery: Int?
}

public struct IndexEntry: Sendable {
    public let date: BandDate
    public let metric: Int
}

public struct SleepStageEvent: Sendable {
    public let startIso: String
    public let stage: String
}

public struct SleepRecord: Sendable {
    public let bedtimeIso: String
    public let wakeIso: String
    public let totalMinutes: Int?
    public let deepMinutes: Int?
    public let lightMinutes: Int?
    public let remMinutes: Int?
    public let awakeMinutes: Int?
    public let score: Int?
    public let latencyMinutes: Int?
    public let efficiency: Int?
    public let inBedMinutes: Int?
    public let stages: [SleepStageEvent]
}

public struct NapRecord: Sendable {
    public let startIso: String
    public let endIso: String
    public let totalMinutes: Int?
}

public struct AutoWorkoutRecord: Sendable {
    public let startIso: String
    public let kind: String
    public let durationSeconds: Int?
    public let level: String?
    public let steps: Int?
    public let kcal: Int?
}

public struct FitnessRecord: Sendable {
    public let metric: Int
    public let name: String
    public let dateIso: String
    public var channels: [String: [Int]] = [:]
    public var totals: [String: Int] = [:]
    public var sleep: SleepRecord?
    public var naps: [NapRecord]?
    public var workouts: [AutoWorkoutRecord]?
    public var healthScore: Int?
    public var sedentaryMinutes: Int?
    public var intervalSeconds: Int?
    public var samples: [Double] = []
    public var restingHr: Int?
    public var rawHex: String?
}

public struct FileChunkReply: Sendable {
    public let name: String
    public let bytes: Data
    public let flag: Int
}

public struct AssembledFile: Sendable {
    public let name: String
    public let bytes: Data
    public let chunks: Int
    public let complete: Bool
}

public struct RriBeat: Sendable, Equatable {
    public let timestampMs: Int64
    public let rrMs: Int
}

public struct RriFileResult: Sendable {
    public let startMs: Int64
    public let endMs: Int64
    public let slots: Int
    public let beats: [RriBeat]
}

public struct SyncedFileSummary: Sendable {
    public let name: String
    public let size: Int
    public let chunks: Int
    public let complete: Bool
    public let rri: RriFileResult?
    public let rawHex: String?
}

public struct LiveSample: Sendable {
    public let at: Date
    public let steps: Int?
    public let calories: Int?
    public let activeCalories: Int?
    public let distanceMeters: Int?
    public let heartRate: Int?
    public let spo2: Int?
    public let stress: Int?
    public let sleepDuration: Int?
    public let activityDuration: Int?
    public let standingHours: Int?
    public let battery: Int?
    public let batteryStatus: Int?
}

public enum DecodedPayload: Sendable {
    case status(type: Int, code: Int)
    case device(DeviceInfo)
    case index([IndexEntry])
    case fitness(FitnessRecord)
    case file(FileChunkReply)
    case unknown(type: Int)
}

public enum SyncStage: String, Sendable {
    case device, index, records, controls, files, done
}

public struct SyncProgress: Sendable {
    public let stage: SyncStage
    public let label: String
    public let done: Int
    public let total: Int
    public let chunks: Int
    public let bytes: Int
}

public struct SyncResult: Sendable {
    public var device: DeviceInfo?
    public var index: [IndexEntry] = []
    public var records: [FitnessRecord] = []
    public var files: [SyncedFileSummary] = []
    public var unknown: [(label: String, type: Int)] = []
}

public enum NoiseRepError: Error, LocalizedError {
    case notConnected
    case busy
    case timeout(String)
    case bandNack
    case bluetoothUnavailable(String)
    case characteristicMissing(String)

    public var errorDescription: String? {
        switch self {
        case .notConnected: return "Noise REP band is not connected"
        case .busy: return "Noise REP transport is busy with another operation"
        case .timeout(let what): return "Timed out waiting for \(what)"
        case .bandNack: return "Band rejected transfer with NACK (00 00 01 02)"
        case .bluetoothUnavailable(let msg): return "Bluetooth unavailable: \(msg)"
        case .characteristicMissing(let uuid): return "Missing GATT characteristic \(uuid)"
        }
    }
}
