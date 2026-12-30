import { cmd, companionCmd, todayMidnightInput } from './commands.ts';
import {
  CMD,
  FALLBACK_METRIC_IDS,
  FILE_GAP_MS,
  FILE_IDLE_TIMEOUT_MS,
  FILE_TOTAL_CAP_MS,
  LIVE_DRAIN_PAUSE_MS,
  MAX_SILENT_POLLS,
  METRICS,
  POLL_INTERVAL_MS,
  READ_ONLY_PROBES,
  RECONNECT_BASE_MS,
  RECONNECT_MAX_MS,
  RECORD_EXTRA_METRICS,
  REPLY_TIMEOUT_MS,
  SPORT_STATUS,
  SPORT_TYPES,
  VIBRATION_LEVELS,
  type SportStatusCode,
  type SportTypeId,
  type VibrationLevel,
} from './constants.ts';
import {
  assembleFiles,
  decodePayload,
  decodeRri,
  decodeSportDetail6f03,
  parseBasicData,
  parseRingSportStatus,
  parseWearStatus,
  parseWorkoutStream,
  type DecodedPayload,
  type DeviceInfo,
  type FitnessRecord,
  type IndexEntry,
  type LiveSample,
  type LiveWorkoutSample,
  type RingSportStatusData,
  type RriDecoded,
  type SportDetail6f03,
  type SportIdEntry,
} from './decoder.ts';
import { field, hex, sub, tree, type ProtoTreeNode } from './protobuf.ts';
import { NoiseRepTransport, type BleTransportAdapter, type ConfirmErase } from './transport.ts';

export type SyncStage = 'device' | 'index' | 'records' | 'controls' | 'files' | 'done';

export interface SyncProgress {
  stage: SyncStage;
  done: number;
  total: number;
  startedAt: number;
  filesCapMs: number;
  metric?: string;
  day?: string;
  records?: number;
  chunks?: number;
  bytes?: number;
  file?: string;
  beats?: number;
}

export interface SyncedFileSummary {
  name: string;
  size: number;
  chunks: number;
  complete: boolean;
  rri: RriDecoded | null;
  hex?: string;
}

export interface SyncResult {
  device: DeviceInfo | null;
  index: IndexEntry[];
  records: FitnessRecord[];
  files: SyncedFileSummary[];
  other: Array<{ label: string; type: number; status: number | null; hex: string }>;
  unknown: Array<{ label: string; error: string; hex: string }>;
}

export interface CapturedFrame {
  t: number;
  dir: 'tx' | 'rx';
  type: number | null;
  hex: string;
}

export interface ProbeResult {
  id: number;
  name: string;
  replies: Array<{
    type?: number | null;
    tree?: ProtoTreeNode[] | null;
    hex?: string;
    error?: string;
  }>;
}

export interface WorkoutDetailsResult {
  sportIds: SportIdEntry[];
  details: SportDetail6f03[];
  rawBlocks: Uint8Array[];
}

export interface StopWorkoutResult {
  status: RingSportStatusData | null;
  details: WorkoutDetailsResult | null;
}

export interface NoiseRepClientOptions {
  log?: (msg: string) => void;
  onStatus?: (status: string) => void;
  onLive?: (sample: LiveSample) => void;
  onWorkout?: (sample: LiveWorkoutSample) => void;
  onWorkoutStatus?: (status: RingSportStatusData) => void;
  onWorkoutDetail?: (detail: SportDetail6f03) => void;
  onWearStatus?: (worn: boolean) => void;
  onMessage?: (msg: { t: number; type: number | null; tree: ProtoTreeNode[] | null; hex: string }) => void;
  maxCaptureFrames?: number;
  pollIntervalMs?: number;
  /**
   * Ids to permit on top of `SAFE_COMMANDS`, e.g. `[CMD.CONFIRM_FITNESS_TYPE_ID]` for an app that
   * replaces NoiseFit. Anything not listed is refused with `UnsafeCommandError`.
   */
  allowCommands?: Iterable<number>;
  /**
   * Required for `ERASE_COMMANDS`: show the warning in a dialog, return `true` only on a clear yes.
   */
  confirmErase?: ConfirmErase;
}

export interface SyncOptions {
  onProgress?: (label: string, info: SyncProgress) => void;
  fileWaitMs?: number;
  filesCapMs?: number;
  /**
   * Optional persistence hook. ONLY if provided and returning `true` will the client
   * send destructive `115 CONFIRM_FITNESS_TYPE_ID` after each record!
   * Also needs `allowCommands: [CMD.CONFIRM_FITNESS_TYPE_ID]` and `confirmErase` on the client.
   * Omit or return `false` for 100% non-destructive read-only sync.
   */
  persistRecordAndAllowConfirm?: (record: FitnessRecord) => Promise<boolean> | boolean;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const safeType = (b: Uint8Array): number | null => {
  try {
    const t = field(b, 1);
    return typeof t === 'number' ? t : null;
  } catch {
    return null;
  }
};

/**
 * High-level BLE client managing persistent connection, exponential auto-reconnect,
 * 10s keep-alive / live mode polling, exclusive locking before history sync,
 * and full non-destructive (or opt-in confirmed) history + RRI file synchronization.
 */
export class NoiseRepClient {
  private readonly adapter: BleTransportAdapter;
  readonly transport: NoiseRepTransport;
  private readonly log: (msg: string) => void;
  private readonly onStatus: (s: string) => void;
  private readonly onLive: (sample: LiveSample) => void;
  private readonly onWorkout: (sample: LiveWorkoutSample) => void;
  private readonly onWorkoutStatus: (status: RingSportStatusData) => void;
  private readonly onWorkoutDetail: (detail: SportDetail6f03) => void;
  private readonly onWearStatus: (worn: boolean) => void;
  private readonly onMessage: (m: { t: number; type: number | null; tree: ProtoTreeNode[] | null; hex: string }) => void;
  private readonly maxCaptureFrames: number;
  private readonly pollIntervalMs: number;

  private wantConnected = false;
  private connectedState = false;
  private busy = false;
  private liveEnabled = false;
  private activeWorkoutType: SportTypeId | null = null;
  private workoutControlQueue: Promise<unknown> = Promise.resolve();
  private actCollector: ((raw: Uint8Array) => void) | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;
  private silentPolls = 0;
  private sawTrafficSincePoll = false;

  readonly capture: CapturedFrame[] = [];

  constructor(adapter: BleTransportAdapter, options: NoiseRepClientOptions = {}) {
    this.adapter = adapter;
    this.log = options.log ?? (() => {});
    this.onStatus = options.onStatus ?? (() => {});
    this.onLive = options.onLive ?? (() => {});
    this.onWorkout = options.onWorkout ?? (() => {});
    this.onWorkoutStatus = options.onWorkoutStatus ?? (() => {});
    this.onWorkoutDetail = options.onWorkoutDetail ?? (() => {});
    this.onWearStatus = options.onWearStatus ?? (() => {});
    this.onMessage = options.onMessage ?? (() => {});
    this.maxCaptureFrames = options.maxCaptureFrames ?? 20_000;
    this.pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;

    this.transport = new NoiseRepTransport(adapter, this.log, options.allowCommands, options.confirmErase);
    this.transport.onFrame = (dir, bytes) => {
      if (this.capture.length >= this.maxCaptureFrames) this.capture.shift();
      this.capture.push({ t: Date.now(), dir, type: safeType(bytes), hex: hex(bytes) });
    };
  }

  get connected(): boolean {
    return this.connectedState && this.adapter.isConnected();
  }

  get live(): boolean {
    return this.liveEnabled;
  }

  get workoutType(): SportTypeId | null {
    return this.activeWorkoutType;
  }

  async connect(): Promise<void> {
    this.wantConnected = true;
    if (!this.connected) {
      await this.openConnection();
    }
  }

  async disconnect(): Promise<void> {
    this.wantConnected = false;
    this.stopPollTimer();
    try {
      if (this.liveEnabled && this.connected) {
        await this.transport.send(cmd.liveStop());
      }
    } catch {
      // Link may already be dropped
    }
    this.connectedState = false;
    await this.adapter.disconnect();
    this.onStatus('disconnected');
  }

  private async openConnection(): Promise<void> {
    this.transport.resetStreams();
    await this.adapter.connect(
      (uuid, bytes) => this.transport.onNotify(uuid, bytes),
      () => this.handleDisconnect(),
    );
    this.transport.idleListener = (msg) => this.handleIdleMessage(msg);
    this.transport.actListener = (raw) => this.handleActMessage(raw);
    this.connectedState = true;
    this.reconnectAttempt = 0;
    this.silentPolls = 0;
    this.sawTrafficSincePoll = false;
    this.onStatus('connected');
    this.startPollTimer();
    if (this.liveEnabled) {
      await this.transport.send(cmd.liveStart());
    }
  }

  private handleDisconnect(): void {
    this.connectedState = false;
    this.stopPollTimer();
    this.onStatus(this.wantConnected ? 'disconnected, reconnecting…' : 'disconnected');
    if (!this.wantConnected) return;

    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** this.reconnectAttempt++);
    setTimeout(async () => {
      if (!this.wantConnected || this.connectedState) return;
      try {
        this.onStatus('reconnecting…');
        await this.openConnection();
      } catch (err) {
        this.log(`reconnect error: ${err instanceof Error ? err.message : String(err)}`);
        this.handleDisconnect();
      }
    }, delay);
  }

  private handleIdleMessage(msg: Uint8Array): void {
    this.sawTrafficSincePoll = true;
    this.silentPolls = 0;

    const wear = parseWearStatus(msg);
    if (wear !== null) {
      this.onWearStatus(wear);
      return;
    }

    const sample = parseBasicData(msg);
    if (sample) {
      this.onLive(sample);
      return;
    }

    const workout = parseWorkoutStream(msg);
    if (workout) {
      this.onWorkout(workout);
      return;
    }

    const sportStatus = parseRingSportStatus(msg);
    if (sportStatus) {
      this.activeWorkoutType = sportStatus.is_sport_ing ? sportStatus.sport_type : null;
      this.onWorkoutStatus(sportStatus);
      return;
    }

    this.onMessage({
      t: Date.now(),
      type: safeType(msg),
      tree: tree(msg),
      hex: hex(msg),
    });
  }

  private handleActMessage(raw: Uint8Array): void {
    this.sawTrafficSincePoll = true;
    this.silentPolls = 0;
    this.actCollector?.(raw);
    const parsed = decodeSportDetail6f03(raw);
    if (parsed) this.onWorkoutDetail(parsed);
  }

  private startPollTimer(): void {
    this.stopPollTimer();
    this.pollTimer = setInterval(() => {
      if (this.busy || !this.connected) return;
      if (!this.sawTrafficSincePoll) {
        this.silentPolls += 1;
        if (this.silentPolls >= MAX_SILENT_POLLS) {
          this.log('band stopped responding to keep-alive polls; forcing reconnect');
          this.adapter.disconnect().catch(() => {});
          this.handleDisconnect();
          return;
        }
      }
      this.sawTrafficSincePoll = false;
      this.transport
        .send(
          this.liveEnabled
            ? cmd.liveStart()
            : this.activeWorkoutType !== null
              ? cmd.ringSportStatus()
              : cmd.wearQuery(),
        )
        .catch((err) => this.log(`poll error: ${err instanceof Error ? err.message : String(err)}`));
    }, this.pollIntervalMs);
  }

  private stopPollTimer(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  /** Run an exclusive foreground operation with polling paused & live stream drained. */
  async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.connected) throw new Error('not connected');
    if (this.busy) throw new Error('busy');
    this.busy = true;
    this.transport.idleListener = null;

    try {
      if (this.liveEnabled) await this.transport.send(cmd.liveStop());
      await sleep(LIVE_DRAIN_PAUSE_MS);
      this.transport.drainQueued();
      return await fn();
    } finally {
      this.sawTrafficSincePoll = true;
      this.silentPolls = 0;
      if (this.connected) {
        this.transport.idleListener = (msg) => this.handleIdleMessage(msg);
    this.transport.actListener = (raw) => this.handleActMessage(raw);
        for (const leftover of this.transport.drainQueued()) {
          this.handleIdleMessage(leftover);
        }
        if (this.liveEnabled) {
          this.transport
            .send(cmd.liveStart())
            .catch((err) => this.log(`resume live error: ${err instanceof Error ? err.message : String(err)}`));
        }
      }
      this.busy = false;
    }
  }

  async setLive(enabled: boolean): Promise<void> {
    this.liveEnabled = enabled;
    if (this.connected && !this.busy) {
      await this.transport.send(enabled ? cmd.liveStart() : cmd.liveStop());
    }
  }

  /** Send a control command without toggling `164` and route unrelated idle pushes safely. */
  private sendAndMatch(payload: Uint8Array, expectedType: number): Promise<Uint8Array | null> {
    const run = this.workoutControlQueue.then(async () => {
      if (!this.connected) throw new Error('not connected');
      if (this.busy) throw new Error('busy');
      await this.transport.send(payload);
      const deadline = Date.now() + REPLY_TIMEOUT_MS;
      while (Date.now() < deadline) {
        const msg = await this.transport.recv(Math.max(50, deadline - Date.now())).catch(() => null);
        if (!msg) return null;
        if (safeType(msg) === expectedType) return msg;
        this.handleIdleMessage(msg);
      }
      return null;
    });
    this.workoutControlQueue = run.catch(() => {});
    return run;
  }

  /** Send a command, require a reply, and turn a non-zero band status into an error. */
  private async request(payload: Uint8Array): Promise<Uint8Array> {
    const id = field(payload, 1) as number;
    const reply = await this.sendAndMatch(payload, id);
    if (!reply) throw new Error(`no reply to command ${id}`);
    const status = field(reply, 100, 0);
    if (status !== 0) throw new Error(`band refused command ${id} (status ${status})`);
    return reply;
  }

  private async readVibrationField(payload: Uint8Array, fieldNo: number): Promise<number | null> {
    const menu = sub(await this.request(payload), 15);
    const value = menu ? field(menu, fieldNo) : undefined;
    return typeof value === 'number' ? value : null;
  }

  /** Saved buzz strength: `light`, `medium`, `hard` or `off` (`232`). `null` if the band sends none. */
  async getVibration(): Promise<VibrationLevel | null> {
    const value = await this.readVibrationField(cmd.getVibration(), 9);
    const names = Object.keys(VIBRATION_LEVELS) as VibrationLevel[];
    return names.find((name) => VIBRATION_LEVELS[name] === value) ?? null;
  }

  /** Save buzz strength (`233`). The band confirms with one short buzz, except for `off`. */
  async setVibration(level: VibrationLevel): Promise<VibrationLevel> {
    await this.request(companionCmd.setVibration(level));
    return level;
  }

  /**
   * Buzz the band once. The protocol has no separate "buzz" command: the band buzzes when its
   * strength is set, so `buzz('hard')` also saves `hard`. Without a level the saved one is re-sent.
   */
  async buzz(level?: Exclude<VibrationLevel, 'off'>): Promise<VibrationLevel> {
    const target = level ?? (await this.getVibration());
    if (!target || target === 'off') throw new Error('vibration is off on the band; pass light, medium or hard');
    return this.setVibration(target);
  }

  /** "Find my band" (`161`). From the vendor schema; not yet confirmed on a real band. */
  async findBand(): Promise<void> {
    await this.request(companionCmd.findBand());
  }

  /** Raw buzz duration (`727`). Unit unknown; the band may answer "not supported". */
  getVibrationTime(): Promise<number | null> {
    return this.readVibrationField(cmd.getVibrationTime(), 37);
  }

  /** Set raw buzz duration (`728`). Needs `allowCommands: [CMD.SET_VIBRATION_INTENSITY_TIME]`. */
  async setVibrationTime(value: number): Promise<void> {
    await this.request(companionCmd.setVibrationTime(value));
  }

  /** Read-only query for active or unsynced workout state (`356 GET_RING_SPORT_STATUS`). */
  async getWorkoutStatus(): Promise<RingSportStatusData | null> {
    const reply = await this.sendAndMatch(cmd.ringSportStatus(), CMD.GET_RING_SPORT_STATUS);
    if (!reply) return null;
    const status = parseRingSportStatus(reply);
    if (status) {
      this.activeWorkoutType = status.is_sport_ing ? status.sport_type : null;
      this.onWorkoutStatus(status);
    }
    return status;
  }

  private async transitionWorkout(
    statusCode: SportStatusCode,
    sportType: SportTypeId,
    timestampSec?: number,
  ): Promise<RingSportStatusData | null> {
    const payload = companionCmd.workoutControl({
      status: statusCode,
      sportType,
      timestampSec,
    });
    const reply = await this.sendAndMatch(payload, CMD.SET_RING_SPORT_STATUS);
    if (!reply) return null;
    const decoded = parseRingSportStatus(reply);
    if (decoded) {
      this.activeWorkoutType = decoded.is_sport_ing ? decoded.sport_type : null;
      this.onWorkoutStatus(decoded);
    }
    return decoded;
  }

  /**
   * Start band workout mode (`355`, `SPORT_STATUS_START = 1`) for the chosen sport type.
   * Switches firmware PPG into high-rate workout tracking (`cfg0 -> cfg3`) and starts
   * `363` (`RING_WEAR_SPORT_DATA`) 2-second live updates.
   */
  async startWorkout(
    sportType: SportTypeId = SPORT_TYPES.OUTSIDE_MOVE,
    timestampSec?: number,
  ): Promise<RingSportStatusData | null> {
    const status = await this.transitionWorkout(SPORT_STATUS.START, sportType, timestampSec);
    if (status && status.start_status !== 0) {
      throw new Error(`workout rejected by band: ${status.start_error} (${status.start_status})`);
    }
    if (!status || status.is_sport_ing) {
      this.activeWorkoutType = sportType;
    }
    return status;
  }

  /** Pause the running workout (`355`, `SPORT_STATUS_PAUSE = 2`), freezing active duration. */
  pauseWorkout(
    sportType: SportTypeId = this.activeWorkoutType ?? SPORT_TYPES.OUTSIDE_MOVE,
    timestampSec?: number,
  ): Promise<RingSportStatusData | null> {
    return this.transitionWorkout(SPORT_STATUS.PAUSE, sportType, timestampSec);
  }

  /** Resume a paused workout (`355`, `SPORT_STATUS_RESUME = 3`). */
  resumeWorkout(
    sportType: SportTypeId = this.activeWorkoutType ?? SPORT_TYPES.OUTSIDE_MOVE,
    timestampSec?: number,
  ): Promise<RingSportStatusData | null> {
    return this.transitionWorkout(SPORT_STATUS.RESUME, sportType, timestampSec);
  }

  /**
   * Stop workout mode on the band (`355`, `SPORT_STATUS_END = 4`, switches PPG back `cfg3 -> cfg0`).
   * Optionally fetches recorded `0x88`/`0x89` summary blocks over `6f03` non-destructively.
   */
  async stopWorkout(
    sportType: SportTypeId = this.activeWorkoutType ?? SPORT_TYPES.OUTSIDE_MOVE,
    timestampSec?: number,
    options: { fetchDetails?: boolean; confirm?: boolean; waitMs?: number } = {},
  ): Promise<StopWorkoutResult> {
    if (options.fetchDetails && options.confirm) await this.transport.authorize(CMD.CONFIRM_FITNESS_SPORT_ID_LIST);
    const status = await this.transitionWorkout(SPORT_STATUS.END, sportType, timestampSec);
    this.activeWorkoutType = null;
    const details = options.fetchDetails
      ? await this.fetchWorkoutDetails({ confirm: options.confirm, waitMs: options.waitMs })
      : null;
    return { status, details };
  }

  /**
   * Fetch queued workout records (`117 -> 119 -> 6f03`).
   * Defaults to strictly non-destructive (`confirm: false`, never sends `121 CONFIRM`)
   * so the NoiseFit app will not lose queued workouts. `confirm: true` also needs
   * `allowCommands: [CMD.CONFIRM_FITNESS_SPORT_ID_LIST]` and `confirmErase` on the client.
   */
  async fetchWorkoutDetails(
    options: { confirm?: boolean; waitMs?: number } = {},
  ): Promise<WorkoutDetailsResult> {
    if (options.confirm) await this.transport.authorize(CMD.CONFIRM_FITNESS_SPORT_ID_LIST);
    const waitMs = options.waitMs ?? 3_000;
    return this.exclusive(async () => {
      const rawBlocks: Uint8Array[] = [];
      const details: SportDetail6f03[] = [];
      let lastActAt = Date.now();
      this.actCollector = (raw) => {
        lastActAt = Date.now();
        rawBlocks.push(raw);
        const parsed = decodeSportDetail6f03(raw);
        if (parsed) details.push(parsed);
      };

      try {
        await this.transport.send(cmd.ctl117());
        let sportIdsRaw: Uint8Array | null = null;
        let sportIds: SportIdEntry[] = [];
        const idDeadline = Date.now() + REPLY_TIMEOUT_MS;
        while (Date.now() < idDeadline) {
          const msg = await this.transport.recv(Math.max(50, idDeadline - Date.now())).catch(() => null);
          if (!msg) break;
          if (safeType(msg) === CMD.GET_FITNESS_SPORT_ID_LIST) {
            const dec = decodePayload(msg);
            if (dec.kind === 'sport_ids') {
              sportIdsRaw = dec.raw;
              sportIds = dec.entries;
            }
            break;
          }
        }

        if (sportIdsRaw && sportIdsRaw.length >= 7) {
          await this.transport.send(cmd.requestSportIds(sportIdsRaw));
          const hardEnd = Date.now() + Math.max(waitMs, 6_000);
          while (Date.now() < hardEnd) {
            await sleep(80);
            if (rawBlocks.length > 0 && Date.now() - lastActAt >= 600) break;
            if (rawBlocks.length === 0 && Date.now() - lastActAt >= waitMs) break;
          }
          if (options.confirm && rawBlocks.length > 0) {
            await this.transport.send(companionCmd.confirmSportIds(sportIdsRaw));
            await this.transport.recv(REPLY_TIMEOUT_MS).catch(() => null);
          }
        }
        return { sportIds, details, rawBlocks };
      } finally {
        this.actCollector = null;
      }
    });
  }

  /** Execute read-only diagnostics from `READ_ONLY_PROBES`. */
  probeReadOnly(onProgress: (label: string) => void = () => {}): Promise<ProbeResult[]> {
    return this.exclusive(async () => {
      const results: ProbeResult[] = [];
      for (const [id, name] of READ_ONLY_PROBES) {
        onProgress(`probe ${id} ${name}`);
        const replies: ProbeResult['replies'] = [];
        try {
          await this.transport.send(cmd.readProbe(id));
          const deadline = Date.now() + 2_000;
          while (Date.now() < deadline) {
            const raw = await this.transport.recv(deadline - Date.now()).catch(() => null);
            if (raw) replies.push({ type: safeType(raw), tree: tree(raw), hex: hex(raw) });
          }
        } catch (err) {
          replies.push({ error: err instanceof Error ? err.message : String(err) });
        }
        results.push({ id, name, replies });
      }
      return results;
    });
  }

  /** Synchronize historical metrics + pushed RRI files. Defaults to strictly read-only. */
  async sync(options: SyncOptions = {}): Promise<SyncResult> {
    if (options.persistRecordAndAllowConfirm) await this.transport.authorize(CMD.CONFIRM_FITNESS_TYPE_ID);
    const onProgress = options.onProgress ?? (() => {});
    const fileWaitMs = options.fileWaitMs ?? FILE_IDLE_TIMEOUT_MS;
    const filesCapMs = options.filesCapMs ?? FILE_TOTAL_CAP_MS;

    return this.exclusive(async () => {
      const startedAt = Date.now();
      let stepDone = 0;
      let stepTotal = 0;

      const report = (label: string, extra: Partial<SyncProgress> = {}): void => {
        onProgress(label, {
          stage: extra.stage ?? 'device',
          done: stepDone,
          total: stepTotal,
          startedAt,
          filesCapMs,
          ...extra,
        });
      };

      const out: SyncResult = { device: null, index: [], records: [], files: [], other: [], unknown: [] };
      let chunks: Array<{ name: string; flag: number; bytes: Uint8Array }> = [];

      const ingestDecoded = (decoded: DecodedPayload, raw: Uint8Array, label: string): void => {
        if (decoded.kind === 'device') {
          out.device = decoded;
        } else if (decoded.kind === 'index') {
          out.index = decoded.records;
        } else if (decoded.kind === 'fitness') {
          out.records.push(decoded);
        } else if (decoded.kind === 'file') {
          if (decoded.flag === 0) chunks = chunks.filter((c) => c.name !== decoded.name); // the band started this file over
          chunks.push({ name: decoded.name, flag: decoded.flag, bytes: decoded.bytes });
          const bytes = chunks.reduce((n, c) => n + c.bytes.length, 0);
          report(`files: ${chunks.length} chunks (${Math.round(bytes / 1024)} KB)`, {
            stage: 'files',
            chunks: chunks.length,
            bytes,
            file: decoded.name,
          });
        } else {
          out.other.push({
            label,
            type: decoded.type,
            status: decoded.kind === 'status' ? decoded.status : null,
            hex: hex(raw),
          });
        }
      };

      const ask = async (payload: Uint8Array, label: string): Promise<DecodedPayload | null> => {
        const expectedType = field(payload, 1);
        try {
          await this.transport.send(payload);
          const deadline = Date.now() + REPLY_TIMEOUT_MS;
          while (Date.now() < deadline) {
            const reply = await this.transport.recv(deadline - Date.now());
            let decoded: DecodedPayload;
            try {
              decoded = decodePayload(reply);
            } catch (err) {
              out.unknown.push({ label, error: String(err), hex: hex(reply) });
              continue;
            }
            ingestDecoded(decoded, reply, label);
            if (field(reply, 1) === expectedType) return decoded;
          }
        } catch (err) {
          this.log(`${label}: ${err instanceof Error ? err.message : String(err)}`);
        }
        return null;
      };

      report('device info', { stage: 'device' });
      await ask(cmd.deviceInfo(), 'device');

      report('data index', { stage: 'index' });
      await ask(cmd.dataIndex(), 'index');

      const fallbackDate = {
        ...todayMidnightInput(),
        iso: `${todayMidnightInput().y}-${String(todayMidnightInput().mo).padStart(2, '0')}-${String(todayMidnightInput().d).padStart(2, '0')}T00:00:00`,
      };
      const listed = out.index.length
        ? out.index
        : FALLBACK_METRIC_IDS.map((metric) => ({ metric, date: fallbackDate }));

      const uniqueDays = [...new Map(listed.map((r) => [r.date.iso, r.date])).values()];
      const extraRecords: IndexEntry[] = uniqueDays.flatMap((date) =>
        RECORD_EXTRA_METRICS.filter((m) => !listed.some((r) => r.metric === m && r.date.iso === date.iso)).map(
          (metric) => ({ metric, date }),
        ),
      );
      const todo = [...listed, ...extraRecords];

      for (const [idx, item] of todo.entries()) {
        stepDone = idx;
        stepTotal = todo.length;
        report(`${METRICS[item.metric] ?? item.metric} ${item.date.iso.slice(0, 10)} (${idx + 1}/${todo.length})`, {
          stage: 'records',
          metric: METRICS[item.metric] ?? `Channel ${item.metric}`,
          day: item.date.iso.slice(0, 10),
          records: out.records.length,
        });

        const reply = await ask(cmd.series(113, item.date, item.metric), `series-${item.metric}`);
        if (reply?.kind === 'fitness' && options.persistRecordAndAllowConfirm) {
          const allowConfirm = await options.persistRecordAndAllowConfirm(reply);
          if (allowConfirm) {
            await ask(companionCmd.confirmFitnessRecord(item.date, item.metric), `confirm-${item.metric}`);
          }
        }
      }

      stepDone = todo.length;
      stepTotal = todo.length;
      report('workout list / files', { stage: 'controls' });
      // 117 alone triggers the file push. Never add 123: it makes the band delete synced data.
      await ask(cmd.ctl117(), 'ctl117');

      // Only file data keeps this waiting: live readings or another app's traffic must not.
      const filesDeadline = Date.now() + filesCapMs;
      let lastFileAt = Date.now();
      let quietMs = fileWaitMs;
      for (;;) {
        const end = Math.min(filesDeadline, Math.max(lastFileAt, this.transport.lastPartAt) + quietMs);
        if (Date.now() >= end) break;
        const raw = await this.transport.recv(end - Date.now()).catch(() => null);
        if (!raw) continue; // time is up, unless packets of a slow chunk moved `end`
        try {
          const decoded = decodePayload(raw);
          ingestDecoded(decoded, raw, 'push');
          if (decoded.kind !== 'file') continue;
          lastFileAt = Date.now();
          quietMs = decoded.flag === 2 ? Math.min(FILE_GAP_MS, fileWaitMs) : fileWaitMs;
        } catch (err) {
          out.unknown.push({ label: 'push', error: String(err), hex: hex(raw) });
        }
      }

      if (!out.device) {
        await ask(cmd.deviceInfo(), 'device-retry');
      }

      out.files = assembleFiles(chunks).map((f) => {
        const rri = /rri/i.test(f.name) ? decodeRri(f.name, f.bytes) : null;
        return {
          name: f.name,
          size: f.bytes.length,
          chunks: f.chunks,
          complete: f.complete,
          rri,
          hex: rri ? undefined : hex(f.bytes),
        };
      });

      report('done', {
        stage: 'done',
        records: out.records.length,
        chunks: chunks.length,
        bytes: chunks.reduce((n, c) => n + c.bytes.length, 0),
        beats: out.files.reduce((n, f) => n + (f.rri?.beats.length ?? 0), 0),
      });

      return out;
    });
  }
}
