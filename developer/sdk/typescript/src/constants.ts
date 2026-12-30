// Protocol constants verified on Noise REP / Luna Band (R1, fw 1.4.4) and NoiseFit APK (Apricot / SEWear).

export const BAND_NAME_PREFIX = 'Noise_REP_';
export const BAND_NAME_PREFIXES = ['Noise_REP_', 'Luna', 'LUNA'] as const;
export const WEB_BLE_NAME_PREFIXES = ['Noise', 'Luna', 'LUNA'] as const;

/** Primary GATT service UUID (note vendor base 00807f, NOT Bluetooth SIG 00805f). */
export const SERVICE_UUID = '16186f00-0000-1000-8000-00807f9b34fb';

/** Band -> App command replies, SEBasicData live pushes, and 4097 files (Notify + App ACK write). */
export const READ_CHAR_UUID = '16186f01-0000-1000-8000-00807f9b34fb';

/** App -> Band packetized commands (Write) + Band ACK notifications (Notify). */
export const WRITE_CHAR_UUID = '16186f02-0000-1000-8000-00807f9b34fb';

/** Activity / recorded workout detail channel (Notify + App ACK write). */
export const ACT_CHAR_UUID = '16186f03-0000-1000-8000-00807f9b34fb';

/** Large file upload channel (OTA / watch faces / AGPS). Not used for health reads. */
export const LARGE_FILE_CHAR_UUID = '16186f04-0000-1000-8000-00807f9b34fb';

/** Auxiliary vendor write characteristic. */
export const AUX_CHAR_UUID = '16186f05-0000-1000-8000-00807f9b34fb';

/** Advertising service data UUID containing firmware version & DFU flag. */
export const ADV_SERVICE_DATA_UUID = '0000fe78-0000-1000-8000-00807f9b34fb';

export const NOTIFY_CHAR_UUIDS = [READ_CHAR_UUID, WRITE_CHAR_UUID, ACT_CHAR_UUID] as const;

export const ACK_START = Uint8Array.of(0x00, 0x00, 0x01, 0x01);
export const ACK_END = Uint8Array.of(0x00, 0x00, 0x01, 0x00);

export const DEFAULT_CHUNK_PAYLOAD_BYTES = 242;
export const POLL_INTERVAL_MS = 10_000;
export const WRITE_TIMEOUT_MS = 6_000;
export const REPLY_TIMEOUT_MS = 6_000;
export const RECV_TIMEOUT_MS = 10_000;
export const LIVE_DRAIN_PAUSE_MS = 1_500;
export const FILE_IDLE_TIMEOUT_MS = 12_000;
/** Wait after a file's last chunk, only to see if another file follows. */
export const FILE_GAP_MS = 5_000;
/** Silence inside an incoming message before a lost packet is asked for again. */
export const RESEND_AFTER_MS = 1_500;
export const RESEND_TRIES = 5;
export const FILE_TOTAL_CAP_MS = 180_000;
export const MAX_SILENT_POLLS = 3;
export const RECONNECT_BASE_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;

export const CMD = {
  MTU_REQUEST_CHANGE: 0,
  INQUIRY_BINDING_STATUS: 16,
  BINDING_CHECK: 17,
  BINDING_RESULT: 18,
  VERIFY_USER_NUMBER: 19,
  UNBIND_REQUEST: 23,
  DEVICE_RESTART: 24,
  DEVICE_SHUTDOWN: 26,
  UNBIND_REQUEST_CONFIRM: 28,
  GET_DEVICE_INFO: 32,
  GET_DEVICE_BATTERY_STATUS: 33,
  SET_SYSTEM_TIME: 48,
  SET_USER_PROFILE: 68,
  GET_GOMORE_ALLDAY_SLEEP_CONFIG: 72,
  SET_GOMORE_AUTO_ACTIVE_SPORT_CONFIG: 73,
  PHONE_SPORT_DATA: 98,
  WEAR_SPORT_DATA: 99,
  GET_AUTO_SPORT_DATA_LIST: 110,
  GET_FITNESS_TYPE_ID_LIST: 112,
  REQUEST_FITNESS_TYPE_ID: 113,
  CONFIRM_FITNESS_TYPE_ID: 115,
  GET_FITNESS_SPORT_ID_LIST: 117,
  REQUEST_FITNESS_SPORT_ID_LIST: 119,
  CONFIRM_FITNESS_SPORT_ID_LIST: 121,
  GET_FITNESS_NO_SLEEP_TYPE_ID_LIST: 122,
  /** Makes the band delete synced data (NoiseFit: `ringExecutesDeleteDailyData`). Never part of a sync. */
  FITNESS_DATA_RECEPTION_STATUS: 123,
  PREPARE_OTA: 144,
  /** NoiseFit's "find band". Schema only: never seen in a capture of this band. */
  FIND_WEAR: 161,
  PHONE_SEND_BASIC_DATA_REPORT: 164,
  REPORT_BASIC_DATA: 165,
  GET_HEART_RATE_MONITOR: 214,
  SET_HEART_RATE_MONITOR: 215,
  GET_VIBRATION_INTENSITY: 232,
  SET_VIBRATION_INTENSITY: 233,
  GET_SIMPLE_SETTING_SUMMARY: 250,
  GET_GOMORE_AUTO_ACTIVE_SPORT_CONFIG: 320,
  SET_RING_SPORT_STATUS: 355,
  GET_RING_SPORT_STATUS: 356,
  RING_WEAR_SPORT_DATA: 363,
  GET_RING_WEAR_STATUS: 420,
  GET_VIBRATION_INTENSITY_TIME: 727,
  /** Schema only: NoiseFit never sends it and its unit is unknown, so it needs `allowCommands`. */
  SET_VIBRATION_INTENSITY_TIME: 728,
  GET_SPO2_MONITOR: 752,
  SET_SPO2_MONITOR: 753,
  GET_HRV_MONITOR: 755,
  SET_HRV_MONITOR: 756,
  GET_HEART_RATE_REMINDER: 762,
  SET_HEART_RATE_REMINDER: 763,
  GET_DATA_MEASURE_FREQUENCY: 768,
  GET_AUTO_DETECTION_CONFIG: 774,
  GET_SLEEP_STATE: 779,
  GET_SLEEP_CONFIG: 780,
  FILE_INFO_UPDATE: 4097,
  PHONE_REQUEST_FILE_INFO_UPDATE: 4109,
} as const;

export const METRICS: Record<number, string> = {
  0: 'Daily activity',
  2: 'Heart rate (bpm)',
  4: 'SpO2 (%)',
  8: 'Skin temp (°C)',
  11: 'Standing hours',
  12: 'Activity minutes',
  14: 'Movement level',
  15: 'Sleep',
  16: 'Naps',
  17: 'Health score',
  18: 'Activity indicator',
  19: 'Respiratory rate (brpm)',
  20: 'Auto workouts',
  21: 'Body battery',
  22: 'Stress',
  23: 'Band battery (%)',
  25: 'Post-workout HR',
  26: 'Sleep RRI',
  27: 'Sleep HRV (ms)',
};

export const FALLBACK_METRIC_IDS = [2, 4, 8, 14, 18, 19, 17, 0, 21, 22, 23, 26, 27, 25, 11, 12] as const;
export const RECORD_EXTRA_METRICS = [15, 16, 20] as const;

/** id -> [body field number, bytes per sample, scale]; big-endian; all-ones = no reading */
export const ARRAY_LAYOUT: Record<number, readonly [field: number, width: number, scale: number]> = {
  2: [3, 1, 1],
  4: [3, 1, 1],
  8: [3, 2, 0.01],
  11: [3, 1, 1],
  12: [3, 1, 1],
  14: [2, 1, 1],
  18: [2, 1, 1],
  19: [2, 1, 1],
  21: [3, 1, 1],
  22: [3, 1, 1],
  23: [3, 1, 1],
  27: [2, 1, 1],
};

export const SLEEP_STAGE_MAP: Record<number, 'awake' | 'light' | 'deep' | 'rem'> = {
  0: 'awake',
  1: 'light',
  2: 'deep',
  3: 'rem',
};

export const WORKOUT_KIND_MAP: Record<number, 'activity' | 'walk' | 'run'> = {
  0: 'activity',
  1: 'walk',
  2: 'run',
};

export const WORKOUT_LEVEL_MAP: Record<number, 'low' | 'medium' | 'high'> = {
  0: 'low',
  1: 'medium',
  2: 'high',
};

/** `SERingSportStatusData` lifecycle transitions for cmd `355` (`SET_RING_SPORT_STATUS`). */
export const SPORT_STATUS = {
  NONE: 0,
  START: 1,
  PAUSE: 2,
  RESUME: 3,
  END: 4,
} as const;

export type SportStatusCode = (typeof SPORT_STATUS)[keyof typeof SPORT_STATUS];

export const SPORT_START_ERROR_MAP: Record<number, 'none' | 'low_power' | 'unwear' | 'charging' | 'sporting'> = {
  0: 'none',
  1: 'low_power',
  2: 'unwear',
  3: 'charging',
  4: 'sporting',
};

export const SPORT_END_REASON_MAP: Record<number, 'none' | 'low_power' | 'timeout' | 'memover' | 'charge'> = {
  0: 'none',
  1: 'low_power',
  2: 'timeout',
  3: 'memover',
  4: 'charge',
};

export const WORKOUT_STREAM_LEVEL_MAP: Record<number, 'inactive' | 'low' | 'medium' | 'high'> = {
  0: 'inactive',
  1: 'low',
  2: 'medium',
  3: 'high',
};

/**
 * Multi-workout `startsport_type` identifiers from `Sporting.proto` (`SEInfoWearSportType`).
 * `OUTSIDE_MOVE (2)` is wire-verified for Outdoor Walk in NoiseFit `V2.4.9` captures.
 */
export const SPORT_TYPES = {
  NONE: 0,
  OUTSIDE_RUN: 1,
  OUTSIDE_MOVE: 2,
  INDOOR_RUN: 3,
  CLIMB: 4,
  CROSS_COUNTRY: 5,
  OUTSIDE_CYCLE: 6,
  INDOOR_CYCLE: 7,
  FREE_SPORT: 8,
  BASKETBALL: 9,
  FOOTBALL: 10,
  TABLE_TENNIS: 11,
  BADMINTON: 12,
  OUTSIDE_HIKING: 13,
  INDOOR_SWIMMING: 21,
  OPEN_WATER: 22,
  CORE_TRAINING: 23,
  MIXED_AEROBIC: 24,
  STRENGTH_TRAINING: 25,
  STRETCHING: 26,
  CLIMBING_MACHINE: 27,
  PILATES: 28,
  FLEXIBILITY_TRAINING: 29,
  INDOOR_FITNESS: 30,
  STEPPER: 31,
  GYMNASTICS: 33,
  ELLIPTICAL: 34,
  YOGA: 35,
  CRICKET: 39,
  DANCE: 52,
  BOXING: 56,
  HIIT: 64,
  INDOOR_RUNNING: 66,
  CROSSFIT: 84,
  AEROBICS: 85,
  FUNCTIONAL_TRAINING: 94,
  TENNIS: 105,
  ROWING_MACHINE: 121,
  ROPE_SKIPPING: 122,
  INDOOR_WALKING: 135,
  TREADMILL: 151,
  INDOOR_RUNNING_RING: 206,
  OUTDOOR_RUNNING_RING: 207,
  OUTDOOR_WALKING_RING: 208,
  INDOOR_CYCLING_RING: 209,
  OUTDOOR_CYCLING_RING: 210,
  BADMINTON_RING: 211,
  TENNIS_RING: 212,
  SOCCER_RING: 213,
  CRICKET_RING: 214,
  YOGA_RING: 215,
} as const;

export type SportTypeId = (typeof SPORT_TYPES)[keyof typeof SPORT_TYPES] | (number & {});

/** Buzz strength as stored on the band (`SEVibrationIntensityMode`, NoiseFit's Level 1 / 2 / 3 / Off). */
export const VIBRATION_LEVELS = { light: 0, medium: 1, hard: 2, off: 3 } as const;
export type VibrationLevel = keyof typeof VIBRATION_LEVELS;

/** Strictly read-only diagnostic commands safe to run against any Noise REP band. */
export const READ_ONLY_PROBES: ReadonlyArray<readonly [id: number, label: string]> = [
  [33, 'battery status'],
  [34, 'last disconnect reason'],
  [70, 'user profile'],
  [72, 'GoMore all-day sleep config'],
  [320, 'GoMore auto workout config'],
  [780, 'sleep config'],
  [779, 'sleep state'],
  [422, 'sleep status'],
  [420, 'wear status'],
  [96, 'sport status'],
  [356, 'ring sport status'],
  [110, 'auto sport data list'],
  [122, 'fitness no-sleep type list'],
  [214, 'heart rate monitor'],
  [730, 'real-time HR settings'],
  [752, 'SpO2 monitor'],
  [755, 'HRV monitor'],
  [477, 'continuous body temperature'],
  [498, 'continuous SpO2 settings'],
  [768, 'data measure frequency'],
  [774, 'auto detection config'],
  [250, 'settings summary'],
  [232, 'vibration intensity'],
];

/**
 * The only command ids the transport sends without opt-in: reads, the live stream (164), workout
 * control (355) and buzz (161 / 233), each used only by its own method. Everything else is refused:
 * 115 / 121 / 123 erase records, 48 changes the clock, 23 / 28 unbind and 144 starts an OTA.
 */
export const SAFE_COMMANDS: ReadonlySet<number> = new Set([
  CMD.GET_DEVICE_INFO,
  CMD.GET_FITNESS_TYPE_ID_LIST,
  CMD.REQUEST_FITNESS_TYPE_ID,
  CMD.GET_FITNESS_SPORT_ID_LIST,
  CMD.REQUEST_FITNESS_SPORT_ID_LIST,
  CMD.PHONE_SEND_BASIC_DATA_REPORT,
  CMD.FIND_WEAR,
  CMD.SET_VIBRATION_INTENSITY,
  CMD.GET_VIBRATION_INTENSITY_TIME,
  CMD.SET_RING_SPORT_STATUS,
  CMD.GET_RING_SPORT_STATUS,
  CMD.GET_RING_WEAR_STATUS,
  ...READ_ONLY_PROBES.map(([id]) => id),
]);

/**
 * Ids that delete data stored on the band. `115` / `121` drop one record each, the rest clear it.
 * Even when unlocked through `allowCommands` they are sent only after `confirmErase` returns `true`.
 */
export const ERASE_COMMANDS: ReadonlySet<number> = new Set([
  CMD.UNBIND_REQUEST,
  CMD.UNBIND_REQUEST_CONFIRM,
  CMD.CONFIRM_FITNESS_TYPE_ID,
  CMD.CONFIRM_FITNESS_SPORT_ID_LIST,
  CMD.FITNESS_DATA_RECEPTION_STATUS,
]);

/** Shown to the person wearing the band before any `ERASE_COMMANDS` id is sent. */
export const ERASE_WARNING =
  'All data on this band will be permanently deleted: sleep, steps, heart rate and workouts. This cannot be undone.';
