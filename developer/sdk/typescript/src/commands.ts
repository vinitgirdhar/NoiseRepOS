import { CMD, SPORT_STATUS, VIBRATION_LEVELS, type SportStatusCode, type SportTypeId, type VibrationLevel } from './constants.ts';
import { encode, encodeFloat32, zigzagEncode32 } from './protobuf.ts';

export interface BandDateInput {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

export interface AdvertisingMeta {
  deviceType: number;
  isDfu: boolean;
  firmwareVersion: string | null;
}

/** Parse vendor service data advertised under UUID 0000fe78-0000-1000-8000-00807f9b34fb. */
export function parseAdvertisingServiceData(data: Uint8Array): AdvertisingMeta | null {
  if (data.length < 8) return null;
  const deviceType = data[6] | (data[7] << 8);
  const isDfu = deviceType === 50_000 && data.length === 8;
  const firmwareVersion = data.length >= 11 ? `${data[8]}.${data[9]}.${data[10]}` : null;
  return { deviceType, isDfu, firmwareVersion };
}

export function todayMidnightInput(now = new Date()): BandDateInput {
  return {
    y: now.getFullYear(),
    mo: now.getMonth() + 1,
    d: now.getDate(),
    h: 0,
    mi: 0,
    s: 0,
  };
}

/** Read-only and standard sync commands (byte-exact with real NoiseFit captures). */
export const cmd = {
  deviceInfo: (): Uint8Array => encode([[1, CMD.GET_DEVICE_INFO]]),

  /** Request buffer index of available (day, metric) records (`trans_mode = 3` foreground). */
  dataIndex: (transMode = 3): Uint8Array =>
    encode([
      [1, CMD.GET_FITNESS_TYPE_ID_LIST],
      [9, encode([[29, transMode]])],
    ]),

  /**
   * Build `113` (`REQUEST_FITNESS_TYPE_ID`) or `115` (`CONFIRM_FITNESS_TYPE_ID`).
   * CAUTION: Sending `type = 115` marks the record delivered and allows the band to DELETE it.
   */
  series: (type: number, date: BandDateInput, metricId: number): Uint8Array => {
    const encodedDate = encode([
      [1, date.y],
      [2, date.mo],
      [3, date.d],
      [4, date.h],
      [5, date.mi],
      [6, date.s],
    ]);
    return encode([
      [1, type],
      [9, encode([[1, encode([[1, encodedDate], [2, metricId]])]])],
    ]);
  },

  ctl117: (): Uint8Array => encode([[1, CMD.GET_FITNESS_SPORT_ID_LIST]]),

  /** Non-destructively request detailed 6f03 records for packed 7-byte `sport_ids` from `117`. */
  requestSportIds: (sportIds: Uint8Array): Uint8Array =>
    encode([
      [1, CMD.REQUEST_FITNESS_SPORT_ID_LIST],
      [9, encode([[3, sportIds]])],
    ]),

  liveStart: (): Uint8Array =>
    encode([
      [1, CMD.PHONE_SEND_BASIC_DATA_REPORT],
      [12, encode([[3, 0]])],
    ]),

  liveStop: (): Uint8Array =>
    encode([
      [1, CMD.PHONE_SEND_BASIC_DATA_REPORT],
      [12, encode([[3, 1]])],
    ]),

  /** Read-only query of active/un-synced workout status (`356 GET_RING_SPORT_STATUS`). */
  ringSportStatus: (): Uint8Array => encode([[1, CMD.GET_RING_SPORT_STATUS]]),

  wearQuery: (): Uint8Array => encode([[1, CMD.GET_RING_WEAR_STATUS]]),

  getVibration: (): Uint8Array => encode([[1, CMD.GET_VIBRATION_INTENSITY]]),
  getVibrationTime: (): Uint8Array => encode([[1, CMD.GET_VIBRATION_INTENSITY_TIME]]),

  readProbe: (id: number): Uint8Array => encode([[1, id]]),
};

/**
 * Companion-app write & binding commands (optional for Noise REP R1 firmware 1.4.4,
 * recovered from NoiseFit APK `Wear.proto` / `SystemTime.proto` / `BindAccount.proto`).
 * Do NOT invoke automatically inside read-only tools. The transport refuses these ids unless they
 * are listed in `allowCommands`.
 */
export const companionCmd = {
  inquiryBindingStatus: (): Uint8Array => encode([[1, CMD.INQUIRY_BINDING_STATUS]]),

  bindingCheck: (): Uint8Array => encode([[1, CMD.BINDING_CHECK]]),

  sendBindToken: (token: string, phoneType: 'android' | 'ios' = 'ios'): Uint8Array => {
    const tokenBytes = new TextEncoder().encode(token);
    const bindResult = encode([
      [1, 0], // SUCCESS
      [2, tokenBytes],
      [3, phoneType === 'ios' ? 1 : 0],
    ]);
    return encode([
      [1, CMD.BINDING_RESULT],
      [3, encode([[3, bindResult]])],
    ]);
  },

  verifyBindToken: (token: string): Uint8Array =>
    encode([
      [1, CMD.VERIFY_USER_NUMBER],
      [3, encode([[6, new TextEncoder().encode(token)]])],
    ]),

  /**
   * Synchronize band RTC clock (fixes default `2002-03-01` date on freshly reset bands).
   * `offsetSeconds` uses signed ZigZag varint per `SESystemTime.SETimeSet`.
   */
  setSystemTime: (epochSeconds: number, offsetSeconds: number, is12Hour = false): Uint8Array => {
    const timeSet = encode([
      [1, Math.floor(epochSeconds)],
      [2, zigzagEncode32(Math.trunc(offsetSeconds))],
      [3, is12Hour ? 1 : 0],
    ]);
    return encode([
      [1, CMD.SET_SYSTEM_TIME],
      [5, encode([[1, timeSet]])],
    ]);
  },

  /** Update on-band user physiology (feeds GoMore sleep/activity/calorie firmware math). */
  setUserProfile: (opts: {
    heightCm: number;
    weightKg: number;
    age: number;
    sex: 'neutral' | 'male' | 'female';
    goalSteps?: number;
    goalCalories?: number;
  }): Uint8Array => {
    const parts: Uint8Array[] = [
      encode([
        [1, Math.round(opts.heightCm)],
      ]),
      encodeFloat32(2, opts.weightKg),
      encode([
        [4, Math.round(opts.age)],
        [5, opts.sex === 'male' ? 1 : opts.sex === 'female' ? 2 : 0],
      ]),
    ];
    if (opts.goalCalories != null) parts.push(encode([[7, Math.round(opts.goalCalories)]]));
    if (opts.goalSteps != null) parts.push(encode([[8, Math.round(opts.goalSteps)]]));
    const merged = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
    let off = 0;
    for (const p of parts) {
      merged.set(p, off);
      off += p.length;
    }
    return encode([
      [1, CMD.SET_USER_PROFILE],
      [6, encode([[5, merged]])],
    ]);
  },

  /** Set buzz strength (`233`). The band answers with one short buzz at that strength. */
  setVibration: (level: VibrationLevel): Uint8Array => {
    if (!Object.hasOwn(VIBRATION_LEVELS, level)) throw new RangeError(`unknown vibration level: ${level}`);
    return encode([
      [1, CMD.SET_VIBRATION_INTENSITY],
      [15, encode([[9, VIBRATION_LEVELS[level]]])],
    ]);
  },

  /** Set buzz duration (`728`, unit unknown, untested on this band). */
  setVibrationTime: (value: number): Uint8Array =>
    encode([
      [1, CMD.SET_VIBRATION_INTENSITY_TIME],
      [15, encode([[37, value]])],
    ]),

  findBand: (): Uint8Array => encode([[1, CMD.FIND_WEAR]]),

  /** Destructively confirm delivery of one historical `(date, metricId)` record. */
  confirmFitnessRecord: (date: BandDateInput, metricId: number): Uint8Array =>
    cmd.series(CMD.CONFIRM_FITNESS_TYPE_ID, date, metricId),

  /**
   * Start, pause, resume, or stop a workout on the band (`355 SET_RING_SPORT_STATUS`).
   * Triggers high-frequency PPG mode (`cfg0 -> cfg3`) and `363` live stream when started.
   */
  workoutControl: (opts: {
    status: SportStatusCode;
    sportType: SportTypeId;
    timestampSec?: number;
  }): Uint8Array => {
    const ts = Math.floor(opts.timestampSec ?? Date.now() / 1000);
    const param = encode([
      [1, 0],
      [2, 0],
      [3, 0],
      [4, opts.status],
      [5, 0],
      [6, opts.sportType],
      [7, ts],
      [8, 0],
    ]);
    return encode([
      [1, CMD.SET_RING_SPORT_STATUS],
      [8, encode([[10, param]])],
    ]);
  },

  startWorkout: (sportType: SportTypeId, timestampSec?: number): Uint8Array =>
    companionCmd.workoutControl({ status: SPORT_STATUS.START, sportType, timestampSec }),

  pauseWorkout: (sportType: SportTypeId, timestampSec?: number): Uint8Array =>
    companionCmd.workoutControl({ status: SPORT_STATUS.PAUSE, sportType, timestampSec }),

  resumeWorkout: (sportType: SportTypeId, timestampSec?: number): Uint8Array =>
    companionCmd.workoutControl({ status: SPORT_STATUS.RESUME, sportType, timestampSec }),

  stopWorkout: (sportType: SportTypeId, timestampSec?: number): Uint8Array =>
    companionCmd.workoutControl({ status: SPORT_STATUS.END, sportType, timestampSec }),

  /**
   * Destructively confirm delivery of synced workout `sport_ids` (`121`).
   * CAUTION: Band clears these workouts once confirmed — omit if coexisting with NoiseFit.
   */
  confirmSportIds: (sportIds: Uint8Array): Uint8Array =>
    encode([
      [1, CMD.CONFIRM_FITNESS_SPORT_ID_LIST],
      [9, encode([[3, sportIds]])],
    ]),
};
