import { NOTIFY_CHAR_UUIDS, SERVICE_UUID } from '../constants.ts';
import type { BleTransportAdapter, DisconnectHandler, NotifyHandler } from '../transport.ts';

/**
 * Minimal duck-typed interface matching `react-native-ble-plx` `Device` + `Subscription`
 * so this file compiles with zero dependency on React Native until dropped into an Expo/RN project.
 */
export interface BlePlxSubscription {
  remove(): void;
}

export interface BlePlxCharacteristic {
  value: string | null; // Base64
}

export interface BlePlxDevice {
  id: string;
  name: string | null;
  mtu: number;
  isConnected(): Promise<boolean>;
  connect(options?: { requestMTU?: number }): Promise<BlePlxDevice>;
  discoverAllServicesAndCharacteristics(): Promise<BlePlxDevice>;
  requestMTU(mtu: number): Promise<BlePlxDevice>;
  cancelConnection(): Promise<BlePlxDevice>;
  onDisconnected(listener: (error: unknown, device: BlePlxDevice) => void): BlePlxSubscription;
  writeCharacteristicWithoutResponseForService(
    serviceUUID: string,
    characteristicUUID: string,
    valueBase64: string,
  ): Promise<BlePlxCharacteristic>;
  writeCharacteristicWithResponseForService(
    serviceUUID: string,
    characteristicUUID: string,
    valueBase64: string,
  ): Promise<BlePlxCharacteristic>;
  monitorCharacteristicForService(
    serviceUUID: string,
    characteristicUUID: string,
    listener: (error: unknown, characteristic: BlePlxCharacteristic | null) => void,
  ): BlePlxSubscription;
}

// Declared here so the SDK builds without Node typings; absent on plain Hermes.
declare const Buffer: { from(data: Uint8Array | string, encoding?: string): Uint8Array & { toString(encoding: string): string } } | undefined;

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Drop-in React Native (`react-native-ble-plx`) adapter.
 * Requests ATT MTU 247 on Android so 244-byte protocol chunks transfer without truncation.
 */
export class ReactNativeBlePlxAdapter implements BleTransportAdapter {
  private device: BlePlxDevice;
  private subs: BlePlxSubscription[] = [];
  private connectedFlag = false;
  private mtu = 247;

  constructor(device: BlePlxDevice) {
    this.device = device;
  }

  get deviceName(): string | null {
    return this.device.name;
  }

  get deviceId(): string {
    return this.device.id;
  }

  isConnected(): boolean {
    return this.connectedFlag;
  }

  getMaxWriteBytes(): number {
    return Math.max(20, this.mtu - 3);
  }

  async connect(onNotify: NotifyHandler, onDisconnect: DisconnectHandler): Promise<void> {
    this.cleanupSubscriptions();

    await this.device.connect({ requestMTU: 247 });
    try {
      const updated = await this.device.requestMTU(247);
      if (updated.mtu >= 23) this.mtu = updated.mtu;
    } catch {
      this.mtu = this.device.mtu >= 23 ? this.device.mtu : 23;
    }

    await this.device.discoverAllServicesAndCharacteristics();
    this.connectedFlag = true;

    this.subs.push(
      this.device.onDisconnected(() => {
        this.connectedFlag = false;
        this.cleanupSubscriptions();
        onDisconnect();
      }),
    );

    for (const uuid of NOTIFY_CHAR_UUIDS) {
      this.subs.push(
        this.device.monitorCharacteristicForService(SERVICE_UUID, uuid, (error, char) => {
          if (error || !char?.value) return;
          onNotify(uuid, base64ToBytes(char.value));
        }),
      );
    }
  }

  async disconnect(): Promise<void> {
    this.connectedFlag = false;
    this.cleanupSubscriptions();
    await this.device.cancelConnection().catch(() => {});
  }

  async writeCharacteristic(charUuid: string, bytes: Uint8Array): Promise<void> {
    const b64 = bytesToBase64(bytes);
    try {
      await this.device.writeCharacteristicWithoutResponseForService(SERVICE_UUID, charUuid, b64);
    } catch {
      await this.device.writeCharacteristicWithResponseForService(SERVICE_UUID, charUuid, b64);
    }
  }

  private cleanupSubscriptions(): void {
    for (const s of this.subs) {
      try {
        s.remove();
      } catch {
        // Ignore teardown race
      }
    }
    this.subs = [];
  }
}
