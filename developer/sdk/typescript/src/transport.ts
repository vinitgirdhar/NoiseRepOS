import {
  ACK_END,
  ACK_START,
  ACT_CHAR_UUID,
  CMD,
  DEFAULT_CHUNK_PAYLOAD_BYTES,
  ERASE_COMMANDS,
  ERASE_WARNING,
  RECV_TIMEOUT_MS,
  RESEND_AFTER_MS,
  RESEND_TRIES,
  SAFE_COMMANDS,
  WRITE_CHAR_UUID,
  WRITE_TIMEOUT_MS,
} from './constants.ts';
import { fieldAll, hex } from './protobuf.ts';

export type NotifyHandler = (charUuid: string, data: Uint8Array) => void;
export type DisconnectHandler = () => void;

/**
 * Platform-agnostic BLE driver contract.
 * Implement this interface for Web Bluetooth, React Native (`react-native-ble-plx`),
 * Node (`noble`), or Electron.
 */
export interface BleTransportAdapter {
  connect(
    onNotify: NotifyHandler,
    onDisconnect: DisconnectHandler,
  ): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  writeCharacteristic(charUuid: string, bytes: Uint8Array): Promise<void>;
  /** Maximum usable ATT write payload in bytes (optional; defaults to 244). */
  getMaxWriteBytes?(): number;
  readonly deviceName?: string | null;
  readonly deviceId?: string | null;
}

interface IncomingStream {
  expectedChunks: number;
  parts: Map<number, Uint8Array>;
  timer?: ReturnType<typeof setTimeout>;
}

/** Thrown before any byte is written when a command could erase or change the band. */
export class UnsafeCommandError extends Error {
  constructor(id: number | string) {
    super(`command ${id} blocked: it can erase or change the band. Opt in with allowCommands: [${id}]`);
    this.name = 'UnsafeCommandError';
  }
}

/** Show `warning` to the person wearing the band and return `true` only if they agreed. */
export type ConfirmErase = (warning: string, commandId: number) => boolean | Promise<boolean>;

/** Thrown before any byte is written when nobody accepted the erase warning. */
export class EraseNotConfirmedError extends Error {
  constructor(id: number) {
    super(`command ${id} not sent: it deletes band data and the user did not accept the warning (confirmErase)`);
    this.name = 'EraseNotConfirmedError';
  }
}

const timeout = (ms: number, label: string): Promise<never> =>
  new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout: ${label}`)), ms));

/**
 * Implements Noise REP's chunked framing, Start/End/NACK ACK handshake,
 * single-flight GATT write serialization, and command-level mutex.
 */
export class NoiseRepTransport {
  private readonly adapter: BleTransportAdapter;
  private readonly log: (msg: string) => void;
  private readonly allowed: ReadonlySet<number>;
  private readonly confirmErase?: ConfirmErase;
  private acceptedRecordErase = new Set<number>();
  private writeQueue: Promise<unknown> = Promise.resolve();
  private sendQueue: Promise<unknown> = Promise.resolve();
  private streams = new Map<string, IncomingStream>();
  private queuedMessages: Uint8Array[] = [];
  private waiters: Array<(msg: Uint8Array) => void> = [];
  private ackResolver: ((status: number, resendSeq?: number) => void) | null = null;

  writeTimeoutMs = WRITE_TIMEOUT_MS;
  resendAfterMs = RESEND_AFTER_MS;
  /** When a packet of a multi-packet message last arrived (ms epoch, 0 = never). */
  lastPartAt = 0;
  idleListener: ((msg: Uint8Array) => void) | null = null;
  actListener: ((msg: Uint8Array) => void) | null = null;
  onFrame: ((dir: 'tx' | 'rx', bytes: Uint8Array) => void) | null = null;

  /** `allowCommands`: ids to permit on top of `SAFE_COMMANDS`. Erase ids also need `confirmErase`. */
  constructor(
    adapter: BleTransportAdapter,
    log: (msg: string) => void = () => {},
    allowCommands: Iterable<number> = [],
    confirmErase?: ConfirmErase,
  ) {
    this.adapter = adapter;
    this.log = log;
    this.allowed = new Set([...SAFE_COMMANDS, ...allowCommands]);
    this.confirmErase = confirmErase;
  }

  /** Rejects ids that are not unlocked, and erase ids whose warning the user did not accept. */
  async authorize(id: number): Promise<void> {
    if (!this.allowed.has(id)) throw new UnsafeCommandError(id);
    if (!ERASE_COMMANDS.has(id) || this.acceptedRecordErase.has(id)) return;
    if ((await this.confirmErase?.(ERASE_WARNING, id)) !== true) throw new EraseNotConfirmedError(id);
    // 115 / 121 go out once per saved record, so one answer covers them until the next connection.
    if (id === CMD.CONFIRM_FITNESS_TYPE_ID || id === CMD.CONFIRM_FITNESS_SPORT_ID_LIST) this.acceptedRecordErase.add(id);
  }

  /** Serialize every GATT write (ACKs + command chunks share one BLE link queue). */
  writeRaw(charUuid: string, bytes: Uint8Array): Promise<void> {
    const op = this.writeQueue.then(() =>
      Promise.race([
        this.adapter.writeCharacteristic(charUuid, bytes),
        timeout(this.writeTimeoutMs, 'BLE write'),
      ]),
    );
    this.writeQueue = op.catch(() => {});
    return op;
  }

  /** Feed raw BLE notifications from `6f01`, `6f02`, `6f03` here. */
  onNotify(charUuid: string, data: Uint8Array): void {
    this.log(`<- [${charUuid.slice(4, 8)}] ${hex(data)}`);
    if (data.length < 3) return;

    const seq = data[0] | (data[1] << 8);
    if (seq === 0) {
      const kind = data[2];
      if (kind === 0) {
        const expectedChunks = data.length >= 6 ? data[4] | (data[5] << 8) : 0;
        clearTimeout(this.streams.get(charUuid)?.timer);
        const stream: IncomingStream = { expectedChunks, parts: new Map() };
        this.streams.set(charUuid, stream);
        this.watchLoss(charUuid, stream);
        this.writeRaw(charUuid, ACK_START).catch((err) => this.log(`ack-start error: ${err}`));
      } else if (kind === 1 && data.length >= 4 && this.ackResolver) {
        const status = data[3];
        const resendSeq = status === 5 && data.length >= 6 ? data[4] | (data[5] << 8) : undefined;
        this.ackResolver(status, resendSeq);
      }
      return;
    }

    const stream = this.streams.get(charUuid);
    if (!stream) return;

    stream.parts.set(seq, data.slice(2));
    if (stream.expectedChunks > 1) this.lastPartAt = Date.now();
    this.watchLoss(charUuid, stream);
    if (stream.expectedChunks > 0 && stream.parts.size >= stream.expectedChunks) {
      clearTimeout(stream.timer);
      this.streams.delete(charUuid);
      const keys = [...stream.parts.keys()].sort((a, b) => a - b);
      const totalLength = keys.reduce((n, k) => n + (stream.parts.get(k)?.length ?? 0), 0);
      const full = new Uint8Array(totalLength);
      let offset = 0;
      for (const k of keys) {
        const part = stream.parts.get(k)!;
        full.set(part, offset);
        offset += part.length;
      }

      this.writeRaw(charUuid, ACK_END).catch((err) => this.log(`ack-end error: ${err}`));
      this.onFrame?.('rx', full);

      if (charUuid.toLowerCase() === ACT_CHAR_UUID && this.actListener) {
        this.actListener(full);
        return;
      }

      const waiter = this.waiters.shift();
      if (waiter) waiter(full);
      else if (this.idleListener) this.idleListener(full);
      else this.queuedMessages.push(full);
    }
  }

  /** The band waits for ever when one packet of a message is lost, so ask for it again (00 00 01 05 + packet number). */
  private watchLoss(charUuid: string, stream: IncomingStream, tries = 0): void {
    clearTimeout(stream.timer);
    if (!stream.expectedChunks || tries >= RESEND_TRIES) return;
    stream.timer = setTimeout(() => {
      let seq = 1;
      while (stream.parts.has(seq)) seq++;
      this.log(`packet ${seq} of ${stream.expectedChunks} missing, asking again`);
      this.writeRaw(charUuid, Uint8Array.of(0, 0, 1, 5, seq & 0xff, seq >> 8)).catch((err) => this.log(`resend error: ${err}`));
      this.watchLoss(charUuid, stream, tries + 1);
    }, this.resendAfterMs);
  }

  /** Send one serialized SEWear protobuf payload using chunked framing. */
  send(payload: Uint8Array, chunkSize?: number, timeoutMs = WRITE_TIMEOUT_MS): Promise<void> {
    const adapterCap = this.adapter.getMaxWriteBytes?.();
    const maxAllowed =
      adapterCap && adapterCap > 20
        ? Math.min(DEFAULT_CHUNK_PAYLOAD_BYTES, adapterCap - 2)
        : DEFAULT_CHUNK_PAYLOAD_BYTES;
    const effectiveSize = chunkSize ?? maxAllowed;

    const run = this.sendQueue.then(() => this.sendNow(payload, effectiveSize, timeoutMs));
    this.sendQueue = run.catch(() => {});
    return run;
  }

  private async sendNow(payload: Uint8Array, size: number, timeoutMs: number): Promise<void> {
    const ids = fieldAll(payload, 1);
    if (ids.length !== 1 || typeof ids[0] !== 'number') throw new UnsafeCommandError(ids.join('+') || '?');
    await this.authorize(ids[0]);

    const n = Math.max(1, Math.ceil(payload.length / size));
    let resolveStart!: () => void;
    let rejectStart!: (err: Error) => void;
    const started = new Promise<void>((res, rej) => {
      resolveStart = res;
      rejectStart = rej;
    });

    const frames: Uint8Array[] = [];
    for (let i = 0; i < n; i++) {
      const slice = payload.subarray(i * size, (i + 1) * size);
      const frame = new Uint8Array(2 + slice.length);
      frame[0] = (i + 1) & 0xff;
      frame[1] = (i + 1) >> 8;
      frame.set(slice, 2);
      frames.push(frame);
    }

    this.ackResolver = (status, resendSeq) => {
      if (status === 1) resolveStart();
      else if (status === 2) rejectStart(new Error('band NACKed transfer'));
      else if (status === 5 && resendSeq && resendSeq >= 1 && resendSeq <= frames.length) {
        this.writeRaw(WRITE_CHAR_UUID, frames[resendSeq - 1]).catch((e) =>
          this.log(`resend chunk ${resendSeq} error: ${e}`),
        );
      }
    };

    this.log(`-> ${hex(payload)}`);
    this.onFrame?.('tx', payload);

    try {
      await this.writeRaw(WRITE_CHAR_UUID, Uint8Array.of(0, 0, 0, 0, n & 0xff, n >> 8));
      await Promise.race([started, timeout(timeoutMs, 'start ack')]);
    } finally {
      this.ackResolver = null;
    }

    for (const frame of frames) {
      await this.writeRaw(WRITE_CHAR_UUID, frame);
    }
  }

  /** Receive next completely reassembled incoming message. */
  recv(timeoutMs = RECV_TIMEOUT_MS): Promise<Uint8Array> {
    const buffered = this.queuedMessages.shift();
    if (buffered) return Promise.resolve(buffered);

    return new Promise((resolve, reject) => {
      const done = (msg: Uint8Array): void => {
        clearTimeout(timer);
        resolve(msg);
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        reject(new Error('timeout: reply'));
      }, timeoutMs);
      this.waiters.push(done);
    });
  }

  /** Discard any stale buffered unsolicited frames (e.g. after stopping live stream). */
  drainQueued(): Uint8Array[] {
    const copy = [...this.queuedMessages];
    this.queuedMessages.length = 0;
    return copy;
  }

  resetStreams(): void {
    for (const stream of this.streams.values()) clearTimeout(stream.timer);
    this.streams.clear();
    this.queuedMessages.length = 0;
    this.acceptedRecordErase = new Set();
  }
}
