import { NOTIFY_CHAR_UUIDS, SERVICE_UUID, WEB_BLE_NAME_PREFIXES } from '../constants.ts';
import type { BleTransportAdapter, DisconnectHandler, NotifyHandler } from '../transport.ts';

interface WebBtCharacteristic {
  uuid: string;
  value?: DataView | null;
  properties?: { notify?: boolean; writeWithoutResponse?: boolean };
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
  writeValueWithResponse?(value: BufferSource): Promise<void>;
  writeValue?(value: BufferSource): Promise<void>;
  startNotifications(): Promise<void>;
  addEventListener(type: string, listener: (e: Event) => void): void;
}

interface WebBtDevice {
  id?: string;
  name?: string | null;
  gatt?: {
    connected: boolean;
    connect(): Promise<{ getPrimaryService(uuid: string): Promise<{ getCharacteristic(uuid: string): Promise<WebBtCharacteristic> }> }>;
    disconnect(): void;
  };
  addEventListener(type: string, listener: () => void): void;
}

const toBytes = (view: DataView): Uint8Array =>
  new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));

/**
 * Web Bluetooth adapter supporting Chrome/Edge desktop, Android Chrome, and iOS Safari BEACIO extension.
 * Automatically falls back from `namePrefix: 'Noise'` to `acceptAllDevices: true` if needed,
 * and falls back from `writeValueWithoutResponse` -> `writeValueWithResponse` -> `writeValue` for minimal polyfills.
 */
export class WebBluetoothAdapter implements BleTransportAdapter {
  private device: WebBtDevice | null = null;
  private chars: Record<string, WebBtCharacteristic> = {};
  private disconnectListenerBound = false;
  private readonly log: (msg: string) => void;

  constructor(log: (msg: string) => void = () => {}) {
    this.log = log;
  }

  get deviceName(): string | null {
    return this.device?.name ?? null;
  }

  get deviceId(): string | null {
    return this.device?.id ?? null;
  }

  isConnected(): boolean {
    return Boolean(this.device?.gatt?.connected);
  }

  async connect(onNotify: NotifyHandler, onDisconnect: DisconnectHandler): Promise<void> {
    const navBt = (globalThis as { navigator?: { bluetooth?: { requestDevice(opts: unknown): Promise<WebBtDevice> } } })
      .navigator?.bluetooth;
    if (!navBt) {
      throw new Error('navigator.bluetooth unavailable (requires HTTPS/localhost or Safari BEACIO extension)');
    }

    if (!this.device) {
      try {
        this.device = await navBt.requestDevice({
          filters: WEB_BLE_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
          optionalServices: [SERVICE_UUID],
        });
      } catch (err) {
        const errName = err instanceof Error ? err.name : '';
        if (errName !== 'TypeError' && errName !== 'NotSupportedError') throw err;
        this.log('name filter unsupported; falling back to all devices picker');
        this.device = await navBt.requestDevice({
          acceptAllDevices: true,
          optionalServices: [SERVICE_UUID],
        });
      }
    }

    if (!this.disconnectListenerBound) {
      this.disconnectListenerBound = true;
      this.device.addEventListener('gattserverdisconnected', () => {
        this.chars = {};
        onDisconnect();
      });
    }

    if (!this.device.gatt) throw new Error('selected Bluetooth device lacks GATT');
    const server = await this.device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE_UUID);

    this.chars = {};
    for (const uuid of NOTIFY_CHAR_UUIDS) {
      const char = await service.getCharacteristic(uuid);
      this.chars[uuid] = char;
      if (char.properties?.notify !== false) {
        char.addEventListener('characteristicvaluechanged', (ev: Event) => {
          const target = ev.target as WebBtCharacteristic | null;
          const view = target?.value ?? char.value;
          if (view) onNotify(uuid, toBytes(view));
        });
        try {
          await char.startNotifications();
        } catch (err) {
          this.log(`notify ${uuid.slice(4, 8)}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }

  async disconnect(): Promise<void> {
    this.device?.gatt?.disconnect();
    this.chars = {};
  }

  async writeCharacteristic(charUuid: string, bytes: Uint8Array): Promise<void> {
    const char = this.chars[charUuid];
    if (!char) throw new Error(`characteristic ${charUuid} not ready`);

    const bufferCopy = new Uint8Array(bytes).buffer;
    if (char.properties?.writeWithoutResponse && char.writeValueWithoutResponse) {
      await char.writeValueWithoutResponse(bufferCopy);
    } else if (char.writeValueWithResponse) {
      await char.writeValueWithResponse(bufferCopy);
    } else if (char.writeValue) {
      await char.writeValue(bufferCopy);
    } else {
      throw new Error(`characteristic ${charUuid} has no write method`);
    }
  }
}
