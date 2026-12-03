import {
  ACK_END,
  ACK_START,
  ACT_CHAR_UUID,
  DEFAULT_CHUNK_PAYLOAD_BYTES,
  RECV_TIMEOUT_MS,
  WRITE_CHAR_UUID,
  WRITE_TIMEOUT_MS,
} from './constants.ts';
import { hex } from './protobuf.ts';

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
  private writeQueue: Promise<unknown> = Promise.resolve();
  private sendQueue: Promise<unknown> = Promise.resolve();
  private streams = new Map<string, IncomingStream>();
  private queuedMessages: Uint8Array[] = [];
  private waiters: Array<(msg: Uint8Array) => void> = [];
  private ackResolver: ((status: number, resendSeq?: number) => void) | null = null;

  writeTimeoutMs = WRITE_TIMEOUT_MS;
  idleListener: ((msg: Uint8Array) => void) | null = null;
  actListener: ((msg: Uint8Array) => void) | null = null;
  onFrame: ((dir: 'tx' | 'rx', bytes: Uint8Array) => void) | null = null;

  constructor(adapter: BleTransportAdapter, log: (msg: string) => void = () => {}) {
    this.adapter = adapter;
    this.log = log;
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
        this.streams.set(charUuid, { expectedChunks, parts: new Map() });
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
    if (stream.expectedChunks > 0 && stream.parts.size >= stream.expectedChunks) {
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
    this.streams.clear();
    this.queuedMessages.length = 0;
  }
}
