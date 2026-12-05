# Noise REP Band — BLE Communication Strategy (iPhone / iOS & Cross-Platform)

This document explains the **exact strategy the Noise REP Band uses to communicate with an iPhone (iOS `CoreBluetooth`)** as well as any other phone or host app building against this protocol.

Claims are tagged with their evidence level:
- **`[HW-VERIFIED]`**: Verified directly against a physical Noise REP (`Model R1`, firmware `1.4.4`).
- **`[APK-CONFIRMED]`**: Observed in decompiled `NoiseFit.apk` (`com.zhapp.ble` ZH SDK v2.5.1, Apricot protocol).

---

## 1. How the Noise REP Band Communicates With an iPhone (iOS Strategy)

When an iPhone (via native **CoreBluetooth**) communicates with the Noise REP Band, here is the exact lifecycle from radio discovery to background persistence:

### Step 1: Discovery Without Relying on MAC Addresses
- **iPhone Privacy Rule:** Apple's `CoreBluetooth` **hides the hardware BLE MAC address** and assigns each paired/discovered accessory an app-local `CBPeripheral.identifier` (`UUID`).
- **How to identify the band on iPhone:**
  1. Scan with `centralManager.scanForPeripherals(withServices: nil)` (because the band does not always put `16186f00` in every primary advertising PDU `[HW-VERIFIED]`).
  2. Filter `advertisementData[CBAdvertisementDataLocalNameKey]` (or `peripheral.name`) for prefixes **`"Noise_REP_"`**, **`"Luna"`**, or **`"LUNA"`** (both Noise REP Band and Luna Band share identical hardware & BLE protocol; on Noise REP the last 4 characters match the last 4 hex characters of the real MAC, e.g. `Noise_REP_A1B2`).
  3. Optionally inspect `advertisementData[CBAdvertisementDataServiceDataKey][CBUUID(string: "0000fe78-0000-1000-8000-00807f9b34fb")]`: bytes `[6..7]` (u16 LE `50000` = DFU mode) and `[8..10]` = firmware `vA.B.C` `[APK-CONFIRMED]`.
  4. Persist `peripheral.identifier.uuidString` locally. On subsequent launches/reconnects, call **`centralManager.retrievePeripherals(withIdentifiers: [savedUUID])`** first so CoreBluetooth connects directly without needing the band's name advertisement `[APK-CONFIRMED]`.
  5. Once `GET_DEVICE_INFO` (`32`) replies, read `field 4 -> 1 -> field 3` for the actual ASCII MAC address if your app needs to log or match it with NoiseFit.

### Step 2: Single-Central Rule & iPhone Contention
- **One Phone Connection at a Time `[HW-VERIFIED]`:** The band's ARM Cordio BLE stack accepts only **one active GATT central** at any moment.
- If the official **NoiseFit iOS app** is open or holding a background CoreBluetooth restore handle on that iPhone (or another nearby phone), the band **stops connectable advertising** or refuses new centrals.
- **iOS Rule:** Users must force-close NoiseFit from the iOS App Switcher (or turn Bluetooth off on the competing phone) before your iOS app connects.

### Step 3: GATT Discovery & Sequential Notify Subscription on iPhone
Base UUID suffix is **`0000-1000-8000-00807f9b34fb`** (`0x807F`, **not** the standard Bluetooth SIG `0x805F`!).
- Discover the single vendor service: `16186f00-0000-1000-8000-00807f9b34fb`.
- **Ignore standard Heart Rate Service `0x180D` `[HW-VERIFIED]`:** The band may advertise `0x180D` / Cordio Device Information placeholders, but `0x2A37` never streams HR.
- Discover and sequentially subscribe (`peripheral.setNotifyValue(true, for:)`, waiting for `didUpdateNotificationStateFor` before enabling the next):
  1. **`16186f01-...`** — Band → iPhone responses, `SEBasicData` live pushes, `4097` RRI file transfers (Notify + App writes ACKs back here).
  2. **`16186f02-...`** — iPhone → Band chunked commands (Write) + Band ACK notifications `00 00 01 01/00/02` (Notify).
  3. **`16186f03-...`** — Activity / workout detail notify channel (`SportParsing`, `[APK-CONFIRMED]`).

### Step 4: ATT MTU & Write Type on iPhone CoreBluetooth
- **No `requestMtu` API on iOS:** Unlike Android, CoreBluetooth automatically negotiates ATT MTU upon connection (typically `185–512` bytes on modern iPhones).
- Query `let attMax = peripheral.maximumWriteValueLength(for: .withoutResponse)` and clamp chunk payload size to `min(242, max(18, attMax - 2))` (the band's Apricot default chunk payload is **242 bytes** inside a **244-byte** GATT write).
- Check `char.properties.contains(.writeWithoutResponse)` vs `.write` (`writeWithResponse`): standard iPhone CoreBluetooth uses `.withoutResponse` for `6f02` and ACK writes; minimal browser polyfills (like Safari Web Bluetooth BEACIO) fall back to `.withResponse`.
- Always route every write through a **serial FIFO queue** so `ACK_START` (`00 00 01 01`), `ACK_END` (`00 00 01 00`), and command chunks never overlap on the peripheral.

### Step 5: Security & Authentication Model (`[HW-VERIFIED]`)
- **Zero OS Pairing / Zero Bonding Prompt:** The band operates in unencrypted cleartext GATT (`encrypted = false`). iOS will **not** pop up a "Bluetooth Pairing Request" PIN dialog when connecting over CoreBluetooth.
- **No App Auth Required for Reads:** Although `NoiseFit` runs `16` (`INQUIRY_BINDING_STATUS`) -> `17`/`18` (`BINDING_CHECK`/`RESULT` random token) -> `19` (`VERIFY_USER_NUMBER`), the R1 firmware accepts `32`, `112`, `113`, `164`, and `420` immediately on a fresh unauthenticated connection `[HW-VERIFIED]`.

### Step 6: Keep-Alive, Live Stream & Background Restoration on iPhone
- **Foreground Keep-Alive:** Re-sending `420` (`GET_RING_WEAR_STATUS`) or `164 START` every **10 seconds** keeps the link alive indefinitely with zero drops `[HW-VERIFIED]`. If 3 consecutive 10 s windows produce zero notifications (`30 s`), cancel connection and trigger exponential backoff reconnect (`1s -> 30s`).
- **Native iOS Background Strategy vs Safari Web Bluetooth:**
  - **Native App (`CoreBluetooth`):** Enable `UIBackgroundModes = ["bluetooth-central"]` and pass **`CBCentralManagerOptionRestoreIdentifierKey`** when instantiating `CBCentralManager`. iOS keeps your BLE link alive in the background and wakes your app in `centralManager(_:willRestoreState:)` if memory-evicted when the band sends notifications or reconnects.
  - **iOS Web Browser / PWA (`Web Bluetooth` / BEACIO):** iOS Safari **immediately suspends JavaScript execution and timers when backgrounded or screen-locked** `[HW-VERIFIED]`. Use native `CoreBluetooth` (`sdk/ios-swift/`) for background iPhone wear tracking.

---

## 2. GATT Layout Summary (`807f` Vendor Base)

| Characteristic UUID | Direction & Role | Subscribe Notify? | Status |
|---|---|---|---|
| `16186f01-0000-1000-8000-00807f9b34fb` | **Command Reply / Events (Notify)** + App writes incoming-transfer ACKs back here | **YES (Mandatory)** | `[HW-VERIFIED]` |
| `16186f02-0000-1000-8000-00807f9b34fb` | **Command Write** + Band sends transfer ACKs (`00 00 01 01/00/02`) as notifications here | **YES (Mandatory)** | `[HW-VERIFIED]` |
| `16186f03-0000-1000-8000-00807f9b34fb` | **Activity / Workout Detail Notify** + App ACKs back here if chunked | **YES (Mandatory)** | `[LOG-OBSERVED]` |
| `16186f04-0000-1000-8000-00807f9b34fb` | **Large File Upload (OTA / AGPS)** Write + piece-ACK Notify | Only during OTA | `[APK-CONFIRMED]` |
| `16186f05-0000-1000-8000-00807f9b34fb` | Vendor auxiliary Write | No | `[APK-CONFIRMED]` |

---

## 3. Connection Lifecycle: Two App Strategies

```mermaid
stateDiagram-v2
    [*] --> ScanOrRestore: CoreBluetooth restore UUID / scan "Noise_REP_*"
    ScanOrRestore --> ConnectGATT: Found peripheral
    ConnectGATT --> DiscoverService: Connected (iOS auto-MTU; Android requestMtu 247)
    DiscoverService --> EnableCCCD: Sequentially notify 6f01, 6f02, 6f03
    EnableCCCD --> OptionalCompanionInit: Link Ready
    note right of OptionalCompanionInit
        Full Companion App Only:
        16/17/18/19 Bind token (optional on R1 fw 1.4.4!)
        48 SET_SYSTEM_TIME (fixes 2002-03-01 RTC!)
        68 SET_USER_PROFILE (sets age/height/weight/goals)
    end note
    OptionalCompanionInit --> IdleLiveLoop: Ready
    IdleLiveLoop --> IdleLiveLoop: Every 10s -> 420 (Keep-Alive) or 164 START (Live)
    IdleLiveLoop --> ExclusiveSync: Trigger History Sync
    ExclusiveSync --> StopLive: 164 STOP + wait 1.5s & drain
    StopLive --> SyncSequence: 32 -> 112 -> 113 loop -> (opt 115) -> 123 -> 117 -> 4097 files
    SyncSequence --> IdleLiveLoop: Resume 164 if live enabled
```

### Strategy A — Direct Zero-Auth Read-Only Sync (Safest) `[HW-VERIFIED]`
- Skips commands `16..19` completely and never sends `115` (`CONFIRM_FITNESS_TYPE_ID`).
- Keeps every historical record and sleep block intact on the band so users running NoiseFit won't lose data.

### Strategy B — Full Primary Companion App (`NoiseFit`-Equivalent) `[APK-CONFIRMED]`
- Runs `16 -> 17/18/19` bind token setup (optional on R1 `1.4.4`), sends `48 SET_SYSTEM_TIME` so uninitialized `2002-03-01` clocks sync to local phone time, updates `68 SET_USER_PROFILE` for firmware GoMore baselines, and only sends `115 CONFIRM` **after** persisting each decoded record locally.

---

## 4. Exclusive Locking Between Live Mode & History Sync (`[HW-VERIFIED]`)

Live `165` pushes arrive asynchronously on the exact same `16186f01` characteristic used for historical replies:
1. Pause the 10 s keep-alive/poll timer.
2. If live streaming is active, send `164 STOP` (`08 a4 01 62 02 18 01`).
3. Wait **1500 ms** while draining and discarding any in-flight `165` notifications until the channel is quiet.
4. Execute the sequential historical sync (`32` -> `112` -> `113` loop -> `123` -> `117` -> `4097` file loop).
5. Restore the idle handler and re-send `164 START` if live mode was active.

---

## 5. Multi-Workout Live Sensor Mode Strategy (`355` + `363`) (`[LOG-OBSERVED]`)

If your app tracks live workouts (run, walk, strength, cycling, yoga, etc.) using the band as a real-time HR/cadence sensor:
1. **Why workout mode (`355`) matters vs `164` passive live:** Starting `164 START` keeps the band in low-power normal PPG config (`cfg0`) with slower/intermittent updates. Sending **`355` (`SET_RING_SPORT_STATUS`, `SPORT_STATUS_START = 1`, `startsport_type = <SEInfoWearSportType>`)** switches the band PPG driver **`cfg0 → cfg3`** for continuous high-frequency optical HR tracking and streams **`363` (`RING_WEAR_SPORT_DATA`)** every **2 seconds** over `16186f01` (`hr`, `kcal`, `steps`, `distance`, `hr_zones`, `sport_timestamp`).
2. **Lifecycle Controls:** Send `355` with `sport_status = 2` (`PAUSE`) to freeze active workout duration and quiet `363`, `3` (`RESUME`) to continue, and `4` (`END`) to switch **`cfg3 → cfg0`** cleanly.
3. **Passive/Sidecar Rule (e.g., Tempo alongside NoiseFit):** Only send **`355` START/PAUSE/RESUME/END** (and optionally **`117` → `119` → `6f03`** to fetch the summary report). **Never send `121` (`CONFIRM_FITNESS_SPORT_ID_LIST`) or `115`** unless your app replaces NoiseFit completely!

---

## 6. Platform Notes for Developers Implementing Their Own Stack

If a developer is building their own client from `docs/ALGORITHMS.md`:
- **Android (`BluetoothGatt`):** Android defaults ATT MTU to `23` (20-byte writes!) unless you call `gatt.requestMtu(247)` after `STATE_CONNECTED`. Every `writeDescriptor` (CCCD) and `writeCharacteristic` **MUST** be strictly serialized via `onDescriptorWrite` / `onCharacteristicWrite` callbacks, and background persistence on Android 14+ requires a `connectedDevice` Foreground Service.
- **Windows (`WinRT` / `Bleak`):** General/cached GATT enumeration can hang on WinRT + Cordio firmware. Force fresh service discovery restricted to `16186f00-0000-1000-8000-00807f9b34fb` (`use_cached_services=False`) and wait with exponential backoff (`3s -> 30s`) after timeouts because WinRT queues cancelled connections.
