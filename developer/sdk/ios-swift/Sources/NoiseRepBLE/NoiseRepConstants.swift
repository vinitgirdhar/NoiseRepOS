import CoreBluetooth
import Foundation

public enum NoiseRepUUIDs {
    public static let bandNamePrefix = "Noise_REP_"
    public static let bandNamePrefixes = ["Noise_REP_", "Luna", "LUNA"]

    /// Vendor GATT service (note base 00807f, not Bluetooth SIG 00805f).
    public static let service = CBUUID(string: "16186f00-0000-1000-8000-00807f9b34fb")
    /// Band -> app replies, live SEBasicData pushes, and type-4097 file chunks (Notify + App ACK write).
    public static let readChar = CBUUID(string: "16186f01-0000-1000-8000-00807f9b34fb")
    /// App -> band packetized commands (Write) + Band ACK notifications (Notify).
    public static let writeChar = CBUUID(string: "16186f02-0000-1000-8000-00807f9b34fb")
    /// Sport / activity detail notifications + App ACK write.
    public static let actChar = CBUUID(string: "16186f03-0000-1000-8000-00807f9b34fb")
    /// Large file upload (OTA / watch faces / AGPS).
    public static let largeFileChar = CBUUID(string: "16186f04-0000-1000-8000-00807f9b34fb")
    /// Auxiliary vendor write characteristic.
    public static let auxChar = CBUUID(string: "16186f05-0000-1000-8000-00807f9b34fb")

    /// Advertising service data UUID (0xFE78) carrying deviceType & firmware version.
    public static let advertisingServiceData = CBUUID(string: "0000fe78-0000-1000-8000-00807f9b34fb")

    public static let notifyCharacteristics: [CBUUID] = [readChar, writeChar, actChar]
}

public enum NoiseRepProtocol {
    public static let ackStart = Data([0x00, 0x00, 0x01, 0x01])
    public static let ackEnd = Data([0x00, 0x00, 0x01, 0x00])

    public static let defaultChunkPayloadBytes = 242
    public static let pollIntervalSeconds: TimeInterval = 10.0
    public static let writeTimeoutSeconds: TimeInterval = 6.0
    public static let replyTimeoutSeconds: TimeInterval = 6.0
    public static let recvTimeoutSeconds: TimeInterval = 10.0
    public static let liveDrainPauseSeconds: TimeInterval = 1.5
    public static let fileIdleTimeoutSeconds: TimeInterval = 12.0
    public static let fileTotalCapSeconds: TimeInterval = 180.0
    public static let maxSilentPolls = 3
    public static let reconnectBaseSeconds: TimeInterval = 1.0
    public static let reconnectMaxSeconds: TimeInterval = 30.0
}

public enum NoiseRepCommandID: UInt32, Sendable {
    case mtuRequestChange = 0
    case inquiryBindingStatus = 16
    case bindingCheck = 17
    case bindingResult = 18
    case verifyUserNumber = 19
    case getDeviceInfo = 32
    case getDeviceBatteryStatus = 33
    case setSystemTime = 48
    case setUserProfile = 68
    case phoneSportData = 98
    case wearSportData = 99
    case getFitnessTypeIdList = 112
    case requestFitnessTypeId = 113
    case confirmFitnessTypeId = 115
    case getFitnessSportIdList = 117
    case requestFitnessSportIdList = 119
    case confirmFitnessSportIdList = 121
    /// Makes the band delete synced data (NoiseFit: `ringExecutesDeleteDailyData`). Never part of a sync.
    case fitnessDataReceptionStatus = 123
    /// NoiseFit's "find band". Schema only: never seen in a capture of this band.
    case findWear = 161
    case phoneSendBasicDataReport = 164
    case reportBasicData = 165
    case getVibrationIntensity = 232
    case setVibrationIntensity = 233
    case setRingSportStatus = 355
    case getRingSportStatus = 356
    case ringWearSportData = 363
    case getRingWearStatus = 420
    case getVibrationIntensityTime = 727
    /// Schema only: NoiseFit never sends it and its unit is unknown, so it needs `allowCommands`.
    case setVibrationIntensityTime = 728
    case fileInfoUpdate = 4097
}

extension NoiseRepCommandID {
    /// The only ids the transport sends without opt-in: reads, the live stream (164), workout
    /// control (355) and buzz (161 / 233). Everything else is refused, because 115 / 121 / 123
    /// erase records and 48 changes the clock.
    public static let safe: Set<NoiseRepCommandID> = [
        .getDeviceInfo, .getDeviceBatteryStatus, .getFitnessTypeIdList, .requestFitnessTypeId,
        .getFitnessSportIdList, .requestFitnessSportIdList, .phoneSendBasicDataReport,
        .setRingSportStatus, .getRingSportStatus, .getRingWearStatus,
        .getVibrationIntensity, .setVibrationIntensity, .getVibrationIntensityTime, .findWear
    ]

    /// Ids that delete data stored on the band. Even when unlocked through `allowCommands` they are
    /// sent only after `confirmErase` returns `true`.
    public static let erase: Set<NoiseRepCommandID> = [
        .confirmFitnessTypeId, .confirmFitnessSportIdList, .fitnessDataReceptionStatus
    ]

    /// Shown to the person wearing the band before any `erase` command is sent.
    public static let eraseWarning =
        "All data on this band will be permanently deleted: sleep, steps, heart rate and workouts. This cannot be undone."
}

/// Buzz strength as stored on the band (NoiseFit's Level 1 / 2 / 3 / Off).
public enum NoiseRepVibrationLevel: Int, Sendable, CaseIterable {
    case light = 0
    case medium = 1
    case hard = 2
    case off = 3
}

public enum NoiseRepSportStatus: UInt32, Sendable {
    case none = 0
    case start = 1
    case pause = 2
    case resume = 3
    case end = 4
}

/// Multi-workout `startsport_type` identifiers from `Sporting.proto` (`SEInfoWearSportType`).
public enum NoiseRepSportType: UInt32, Sendable {
    case none = 0
    case outsideRun = 1
    /// Outdoor Walk (wire-verified `startsport_type = 2` in NoiseFit V2.4.9 capture).
    case outsideWalk = 2
    case indoorRun = 3
    case climb = 4
    case crossCountry = 5
    case outsideCycle = 6
    case indoorCycle = 7
    case freeSport = 8
    case basketball = 9
    case football = 10
    case tableTennis = 11
    case badminton = 12
    case outsideHiking = 13
    case indoorSwimming = 21
    case openWater = 22
    case coreTraining = 23
    case mixedAerobic = 24
    case strengthTraining = 25
    case stretching = 26
    case climbingMachine = 27
    case pilates = 28
    case flexibilityTraining = 29
    case indoorFitness = 30
    case stepper = 31
    case gymnastics = 33
    case elliptical = 34
    case yoga = 35
    case cricket = 39
    case dance = 52
    case boxing = 56
    case hiit = 64
    case indoorRunning = 66
    case crossfit = 84
    case aerobics = 85
    case functionalTraining = 94
    case tennis = 105
    case rowingMachine = 121
    case ropeSkipping = 122
    case indoorWalking = 135
    case treadmill = 151
    case indoorRunningRing = 206
    case outdoorRunningRing = 207
    case outdoorWalkingRing = 208
    case indoorCyclingRing = 209
    case outdoorCyclingRing = 210
    case badmintonRing = 211
    case tennisRing = 212
    case soccerRing = 213
    case cricketRing = 214
    case yogaRing = 215
}

public enum NoiseRepMetricMeta {
    public static let fallbackIds = [2, 4, 8, 14, 18, 19, 17, 0, 21, 22, 23, 26, 27, 25, 11, 12]
    public static let extraRecordIds = [15, 16, 20]

    public static let names: [Int: String] = [
        0: "Daily activity",
        2: "Heart rate (bpm)",
        4: "SpO2 (%)",
        8: "Skin temp (°C)",
        11: "Standing hours",
        12: "Activity minutes",
        14: "Movement level",
        15: "Sleep",
        16: "Naps",
        17: "Health score",
        18: "Activity indicator",
        19: "Respiratory rate (brpm)",
        20: "Auto workouts",
        21: "Body battery",
        22: "Stress",
        23: "Band battery (%)",
        25: "Post-workout HR",
        26: "Sleep RRI",
        27: "Sleep HRV (ms)"
    ]

    /// metricId -> (bodyField, bytesPerSample, scale)
    public static let arrayLayouts: [Int: (field: Int, width: Int, scale: Double)] = [
        2: (3, 1, 1.0),
        4: (3, 1, 1.0),
        8: (3, 2, 0.01),
        11: (3, 1, 1.0),
        12: (3, 1, 1.0),
        14: (2, 1, 1.0),
        18: (2, 1, 1.0),
        19: (2, 1, 1.0),
        21: (3, 1, 1.0),
        22: (3, 1, 1.0),
        23: (3, 1, 1.0),
        27: (2, 1, 1.0)
    ]

    public static let sleepStages: [Int: String] = [0: "awake", 1: "light", 2: "deep", 3: "rem"]
    public static let workoutKinds: [Int: String] = [0: "activity", 1: "walk", 2: "run"]
    public static let workoutLevels: [Int: String] = [0: "low", 1: "medium", 2: "high"]
    public static let workoutStreamLevels: [Int: String] = [0: "inactive", 1: "low", 2: "medium", 3: "high"]
    public static let sportStartErrors: [Int: String] = [0: "none", 1: "low_power", 2: "unwear", 3: "charging", 4: "sporting"]
    public static let sportEndReasons: [Int: String] = [0: "none", 1: "low_power", 2: "timeout", 3: "memover", 4: "charge"]
}

public struct NoiseRepAdvertisingMeta: Sendable {
    public let deviceType: UInt16
    public let isDfuMode: Bool
    public let firmwareVersion: String?

    public static func parse(serviceData data: Data) -> NoiseRepAdvertisingMeta? {
        guard data.count >= 8 else { return nil }
        let base = Data(data)
        let deviceType = UInt16(base[6]) | (UInt16(base[7]) << 8)
        let isDfu = (deviceType == 50_000 && base.count == 8)
        let fw: String? = base.count >= 11 ? "\(base[8]).\(base[9]).\(base[10])" : nil
        return NoiseRepAdvertisingMeta(deviceType: deviceType, isDfuMode: isDfu, firmwareVersion: fw)
    }
}
