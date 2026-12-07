# Noise REP Band & Luna Band SDK — Bluetooth (BLE) API, Protocol & Developer Kit

**Open-source developer kit for the Noise REP Band and Luna Band (Model R1).** Connect to the band directly over Bluetooth Low Energy from your own **iOS, Android, React Native, Flutter, Web or Python** app and read steps, heart rate, SpO2, sleep stages, HRV / RRI, stress, body battery, skin temperature and live workout data — **without NoiseFit and without the Noise / Luna cloud**.

**[Live demo: Web Bluetooth band reader](https://noiserep-os.vercel.app)** · [Protocol spec](./developer/docs/PROTOCOL_SPEC.md) · [Swift SDK](./developer/sdk/ios-swift/) · [TypeScript SDK](./developer/sdk/typescript/) · [Python client](./developer/sdk/python/noiserep_client.py) · [Protobuf schemas](./developer/proto/)

![Platforms](https://img.shields.io/badge/platforms-iOS%20%7C%20Android%20%7C%20Web%20%7C%20React%20Native%20%7C%20Python-0071e3) ![BLE](https://img.shields.io/badge/Bluetooth-BLE%20GATT%20%2B%20Protobuf-34c759) ![Firmware](https://img.shields.io/badge/firmware-1.4.4%20%2F%201.4.5-555)

<p align="center">
  <img src="developer/NoiseRep%20photos/noiserep-band-black.png" alt="Noise REP Band (Luna Band, Model R1) smart fitness band — black" width="260">
  <img src="developer/NoiseRep%20photos/noiserep-band-orange.png" alt="Noise REP Band smart fitness band — orange" width="260">
</p>

What is inside, in one line each:

- **Complete BLE protocol** — GATT service `16186f00-…-00807f9b34fb`, characteristics `6f01`–`6f05`, chunked framing, every command ID, byte-level metric layouts.
- **Drop-in SDKs** — Swift Package (CoreBluetooth), TypeScript (Web Bluetooth + `react-native-ble-plx`), single-file Python (`bleak`).
- **18 recovered `.proto` files** (`SEWear` Protobuf 2) for Kotlin, Flutter/Dart, Rust, Go, C++.
- **Real hardware captures** — binary fixtures and sanitized NoiseFit logs so you can test without a band.
- **[Sample export](./developer/docs/SAMPLE_EXPORT.md)** — real decoded output with units, timestamps and exact field definitions (incl. which HRV statistic each value is).
- **Web Bluetooth testing app** — [`testing-app/`](./testing-app/), runs in Chrome / Edge, shows a Simple view for anyone and a Technical view for developers.

Both bands share the **exact same hardware (`Model R1`) and BLE protocol (`SEWear`)**, so everything here works for the Noise REP Band and the Luna Band alike.

> Unofficial community project. Not affiliated with or endorsed by Noise. Product names are used only to describe compatibility. Licensed under [MIT](./LICENSE).

---

## Agent-First Setup: Let Your AI Agent Build the Integration

This repo is designed to be handed to an AI coding agent (Claude Code, Codex, Cursor, Copilot, Gemini, ChatGPT). The agent follows **[`AGENTS.md`](./AGENTS.md)**. That playbook tells it which SDK to use for your stack, how to check its work against real band captures, and which commands it must never send (some of them delete data on the band).

**What you do:**

1. Open **your own app project** in your agent (or start a new empty folder).
2. Paste the prompt below and fill in the two lines in brackets.
3. Answer the agent's questions. When it's done, it gives you a short hardware checklist: close NoiseFit, connect, sync, compare steps with the band screen.

**Paste this into your agent's chat:**

```text
Integrate the Noise REP / Luna Band (BLE) into my app using this kit:
https://github.com/vinitgirdhar/NoiseRepOS

Before you write any code, read AGENTS.md in that repo and follow it step by step
(if you can't clone, read https://raw.githubusercontent.com/vinitgirdhar/NoiseRepOS/main/AGENTS.md).

My stack: [e.g. React Native + Expo / iOS SwiftUI / Android Kotlin / Flutter / Web / Python]
What I need: [e.g. sync steps, heart rate and sleep into my database; live HR during workouts; HRV to Health Connect]

Rules: run the kit's offline tests first, stay read-only (companion mode) unless I say I'm
replacing NoiseFit, and prove your decoder against the fixtures before asking me to test on a real band.
```

Agents that read project files on their own, like Claude Code (`CLAUDE.md`) and Codex or Cursor (`AGENTS.md`), pick up the playbook automatically when this repo is open.

---

## Hardware & Protocol at a Glance

| Property | Verified Value | Status |
|---|---|---|
| **Supported Bands / Family** | **Noise REP Band** & **Luna Band** — identical hardware & protocol (`Noise_REP_<4-HEX-MAC>` / `Luna*` / `LUNA*`, `Model R1`, firmware `1.4.4`, NoiseFit `LUNA_BAND`) | `[HW-VERIFIED]` + `[APK-CONFIRMED]` |
| **GATT Service UUID** | `16186f00-0000-1000-8000-00807f9b34fb` *(vendor base `807f`, **not** SIG `805f`)* | `[HW-VERIFIED]` |
| **GATT Characteristics** | `6f01` (replies + live/RRI pushes + app ACKs), `6f02` (commands + band ACKs), `6f03` (post-workout binary `0x88`/`0x89`), `6f04` (OTA), `6f05` (aux) | `[HW-VERIFIED]` (`6f01–6f03`) + `[LOG-OBSERVED]` |
| **Pairing / Security** | Zero OS bonding / zero iOS PIN popup (cleartext GATT). App bind auth (`16..19`) is optional on fw `1.4.4` | `[HW-VERIFIED]` |
| **Radio Concurrency** | **One active BLE central at a time.** Users must force-close NoiseFit (or the official Luna companion app) before your app connects | `[HW-VERIFIED]` |
| **Wire Codec** | Chunked LE framing (`<= 242 B` payload) + Protobuf 2 `SEWear` (`developer/proto/*.proto`) | `[HW-VERIFIED]` |
| **Supported Data** | Steps/Distance/Calories (`0`), 30s HR + RHR (`2`), SpO2 (`4`), Skin Temp (`8`), Standing (`11`), Movement (`14`), GoMore Sleep & Stages (`15`), Naps (`16`), Health Score (`17`), Resp Rate (`19`), Auto Workouts (`20`), Body Battery (`21`), Stress (`22`), Band Battery (`23`), Sleep HRV (`27`), Passive Live (`164`/`165`), Multi-Workout Fast PPG (`355`→`363`+`6f03`), 1 Hz RRI (`4097`) | `[HW-VERIFIED]` + `[LOG-OBSERVED]` |

---

## Choose Your Developer Integration Option

Pick the integration path that fits your stack:

| Option | Target Apps / Teams | Location | Runtime Deps | What You Get |
|---|---|---|---|---|
| **1. Native iOS SDK (`Swift` / `CoreBluetooth`)** | Native iPhone apps (e.g., **Bevel**, **Tempo**, HealthKit apps) | **[`developer/sdk/ios-swift/`](./developer/sdk/ios-swift/)** | Zero (system `Foundation` + `CoreBluetooth`) | Swift Package with UUID state restoration, chunk queue, `syncHistory()`, `setLiveEnabled()`, `startWorkout()`/`pauseWorkout()`/`resumeWorkout()`/`stopWorkout()`, `363` live HR stream, and `6f03` decoders |
| **2. TypeScript / React Native / Web SDK** | **React Native (`react-native-ble-plx`)**, Expo, Electron, Web BLE, Node | **[`developer/sdk/typescript/`](./developer/sdk/typescript/)** | Zero | Transport + Protobuf codec + `NoiseRepClient` + adapters (`WebBluetoothAdapter`, `ReactNativeBlePlxAdapter`) + TRIMP Strain / Malik RMSSD HRV / Sleep / Recovery analytics |
| **3. Build Your Own Native Stack** | **Kotlin / Android**, **Flutter / Dart**, **C++**, **Rust**, **Go** | **[`developer/docs/`](./developer/docs/)** + **[`developer/proto/`](./developer/proto/)** | None | Step-by-step copyable pseudocode ([`ALGORITHMS.md`](./developer/docs/ALGORITHMS.md)), byte-level wire spec ([`PROTOCOL_SPEC.md`](./developer/docs/PROTOCOL_SPEC.md)), platform BLE gotchas ([`BLE_STRATEGY.md`](./developer/docs/BLE_STRATEGY.md)), safety rules, and 18 `.proto` files |
| **4. Python CLI & Validation Client** | Prototyping, desktop tools, CI hardware verification | **[`developer/sdk/python/noiserep_client.py`](./developer/sdk/python/noiserep_client.py)** | `bleak` (for live BLE) | Single-file reference CLI supporting `sync`, `live`, and `workout --sport ...` plus offline decoders |
| **5. Developer BLE Testing App (PWA)** | Direct BLE connection, protocol step inspector & band data viewer (website, web app, Android Chrome) | **[`testing-app/`](./testing-app/)** | None | Connects directly to Noise REP & Luna Band over Web Bluetooth, visualizes all synced/live band metrics, and shows a technical protocol summary + frame export |

---

## Repository Structure

```text
NoiseRepOS/
├── README.md                    ← You are here: Complete Developer Integration Guide
├── AGENTS.md                    ← Step-by-step playbook for AI coding agents (CLAUDE.md imports it)
├── developer/
│   ├── docs/
│   │   ├── BLE_STRATEGY.md      ← iOS CoreBluetooth, Android MTU, Windows WinRT, Multi-Workout PPG strategy
│   │   ├── ALGORITHMS.md        ← Language-agnostic framing, 64-bit protobuf codec, sync FSM, RRI & analytics math
│   │   ├── PROTOCOL_SPEC.md     ← Command IDs (0..4109), metric layouts, live 164/165, workouts 355/363/6f03, 4097 RRI
│   │   ├── DATA_AND_SAFETY.md   ← Safe companion sync vs destructive 115/121/123, 255 HR bug fix, RTC/timezone
│   │   └── INTEGRATION_GUIDE.md ← Stack-specific setup & troubleshooting
│   ├── sdk/
│   │   ├── ios-swift/           ← Swift Package (`NoiseRepBLE`)
│   │   ├── typescript/          ← ESM/TS SDK + React Native & Web adapters + analytics
│   │   └── python/              ← `noiserep_client.py`
│   ├── proto/                   ← 18 .proto files recovered from NoiseFit APK (`Wear.proto`, `Fitness.proto`, `Sporting.proto`, ...)
│   ├── official app logs/       ← Sanitized NoiseFit iOS BLE captures (incl. Walking workout + firmware logs)
│   └── tests/                   ← Cross-language SDK tests & workout/history `.bin` fixtures
├── testing-app/                 ← Developer BLE Testing Web App / PWA (Simple + Technical band data viewer)
└── tests/
    ├── *.test.mjs               ← Sample app unit & integration suite (`npm test`)
    └── fixtures/
        ├── *.bin                ← Real captured index/HR/daily/body-battery/RRI binary payloads
        └── workout/             ← Sanitized Outdoor Walk + Indoor Run workout fixtures (`WORKOUT.md`, raw BLE, `.bin`, JSON)
```

---

## How an App (e.g., Bevel or Tempo) Connects Directly to Noise REP & Luna Band

### 1. Discover & Connect Without Relying on MAC Addresses
- **iOS (`CoreBluetooth`) hides MAC addresses.** Scan with `scanForPeripherals(withServices: nil)` (the band does not include `16186f00` in every advertising packet) and match peripheral names starting with **`Noise_REP_`** or **`Luna`** / **`LUNA`**.
- Persist the peripheral UUID locally and call `retrievePeripherals(withIdentifiers: [uuid])` on reconnect (and pass `CBCentralManagerOptionRestoreIdentifierKey` + `UIBackgroundModes = ["bluetooth-central"]` for background wakes on iPhone).
- **Android:** Request ATT MTU **`247`** right after connecting (`gatt.requestMtu(247)`), otherwise writes stay capped at 20 bytes and fail.
- **Ignore standard Heart Rate Service (`0x180D`).** Discover service **`16186f00-0000-1000-8000-00807f9b34fb`** and **sequentially** enable Notify (`0x2902` CCCD) on:
  1. `16186f01-0000-1000-8000-00807f9b34fb` (replies, `165`/`363` live pushes, `4097` files)
  2. `16186f02-0000-1000-8000-00807f9b34fb` (command writes + transfer ACKs)
  3. `16186f03-0000-1000-8000-00807f9b34fb` (post-workout `0x88`/`0x89` detail blocks)

> **CRITICAL:** Force-close **NoiseFit** (or the official Luna companion app) before connecting — the Noise REP / Luna Band refuses connections when the official app holds a background handle (1-central firmware limit).

### 2. Chunked Transport & 64-Bit Protobuf Framing
Unchunked writes are ignored. Every GATT operation (`Write` or `ACK`) must go through a **single serialized FIFO write queue**:
1. Send Start Frame `[0x00, 0x00, 0x00, 0x00, nLo, nHi]` to `6f02` (`n = ceil(len / chunkSize)`, max `242 B` payload at MTU `247`).
2. Wait for band `ACK_START` (`00 00 01 01`) notification on `6f02`.
3. Send chunks `[seqLo, seqHi, ...slice]` (`1`-based).
4. For **incoming** transfers on `6f01`/`6f02`/`6f03`: reply `00 00 01 01` on `00 00 00 00 ...`, collect chunks by `seq` (can arrive out of order!), sort `1..n`, reply `00 00 01 00` back to the **same characteristic UUID**, and decode as `SEWear` Protobuf 2 (**always use 64-bit integers** — Unix timestamps exceed signed 32-bit JS shifts!).

See [`developer/docs/ALGORITHMS.md`](./developer/docs/ALGORITHMS.md) for copy-ready framing and wire-walking code.

### 3. Reading Health, Sleep, Recovery & HRV Data (Bevel-Style Integration)

To populate daily Readiness, Recovery, Sleep Stages, Strain, resting HR, and vitals:

1. **Before Syncing History:** If passive live mode (`164`) was active, send `164 STOP` (`08 a4 01 62 02 18 01`), wait `1500 ms`, and drain buffered `165` packets (`6f01` is shared!).
2. **Pull Index (`112`):** `08 70 4a 03 e8 01 03` → returns `(date, metricId)` entries buffered on the band.
3. **Pull Metrics (`113`):** Always include `15` (GoMore Sleep & Stages), `16` (Naps), and `20` (Auto Workouts) even if `112` omits them:
   - **`2` Heart Rate (30s):** 2,880 `uint8` samples + resting HR (`f6`). **Bug fix vs NoiseFit:** map `0xFF` (`255`) → `0` *before* taking daily `max`/`min`/`avg`!
   - **`15` GoMore Sleep:** `entry/exit` epochs, score (`f9`), efficiency (`f8`), `deep/light/rem/awake/latency` in **seconds** (divide by `60`), plus sleep stage timeline (`f14 -> f1`).
   - **`27` Sleep HRV** (`30s`), **`4` SpO2**, **`8` Skin Temp** (`u16 BE * 0.01 °C`), **`19` Resp Rate**, **`21` Body Battery**, **`22` Stress**, **`0` Daily Activity** (`24 × u16 BE` steps/dist/kcal/active kcal), **`14` Movement Level** (`active_min = 5 * count(val in 1..3)`).
4. **Pull 1 Hz RRI Files (`123` + `117` → `4097`):** Band streams `*_RRI_Data.bin.txt` in ~7.2 KB chunks (`~172.8 KB` for 24h `uint16 LE` 1-second slots). Filename `YYYY-M-D-HHMM_...` stamps the **END** of the window (`start = end - slots * 1000 ms`).

#### Quickstart (iOS Swift for Recovery & Sleep Apps)
```swift
import NoiseRepBLE

let manager = NoiseRepManager(restoreIdentifier: "com.yourapp.noiserep")
manager.connect()

// Safe read-only full sync (pulls sleep, 30s HR, SpO2, HRV/RRI, daily activity without deleting band data)
let sync = try await manager.syncHistory()
```

### 4. Live Tracking & Multi-Workout Sensor Mode (Tempo-Style Integration)

Noise REP & Luna Band support two live sensor modes:

- **Passive Live Telemetry (`164 START` → `165 SEBasicData`):**
  Write `08 a4 01 62 02 18 00` to stream steps, calories, HR, SpO2, stress, and battery whenever values change, and keep the link alive every `10 s` with `420` (`08 a4 03`) or `164 START`.
- **Active Multi-Workout High-Rate Mode (`355` → `363` + `6f03`):**
  Sending **`355` (`SET_RING_SPORT_STATUS`)** with a sport type from `SEInfoWearSportType` (`developer/proto/Sporting.proto`) switches firmware PPG from **`cfg0` → `cfg3`** for continuous fast optical HR sampling and pushes **`363` (`RING_WEAR_SPORT_DATA`)** every **2 seconds** on `6f01` (`heart_rate`, `calories`, `steps`, `distance_m`, `sport_timestamp`, `hr_zone_1..5`).
  - Supported workout lifecycle actions (`sport_status`): `1 = START`, `2 = PAUSE` (freezes duration & pauses `363`), `3 = RESUME`, `4 = END` (switches **`cfg3 → cfg0`**).
  - Read-only status query without changing state: **`356` (`GET_RING_SPORT_STATUS`)** (`08 e4 02`).
  - Post-workout summary & 1 Hz trace (`6f03`): **`117`** returns packed 7-byte IDs (`0x88` points, `0x89` summary report with CRC32); **`119`** streams them on `16186f03`.

#### Quickstart (iOS Swift — Multi-Workout Live Tracking)
```swift
manager.onWorkoutSample = { sample in
    print("Live HR: \(sample.heartRate) bpm | Steps: \(sample.steps ?? 0) | Kcal: \(sample.calories)")
}

// Start any workout mode from NoiseRepSportType (outsideWalk=2 [wire-verified], outsideRun=1, indoorRun=3, strengthTraining=25, hiit=64, yoga=35, ...)
_ = try await manager.startWorkout(sportType: .strengthTraining)
_ = try await manager.pauseWorkout(sportType: .strengthTraining)
_ = try await manager.resumeWorkout(sportType: .strengthTraining)
let finished = try await manager.stopWorkout(sportType: .strengthTraining, fetchDetails: true) // confirm: false by default
```

#### Quickstart (TypeScript / React Native / Web)
```ts
import { NoiseRepClient, SPORT_TYPES, ReactNativeBlePlxAdapter } from './developer/sdk/typescript/src/index.ts';

const client = new NoiseRepClient(adapter, {
  onLive: (live) => console.log('Passive HR:', live.heartRate),
  onWorkout: (wo) => console.log('Workout HR:', wo.heart_rate, 'Steps:', wo.steps),
});

await client.connect();
await client.startWorkout(SPORT_TYPES.OUTSIDE_RUN);
// ...
const { status, details } = await client.stopWorkout(SPORT_TYPES.OUTSIDE_RUN, undefined, { fetchDetails: true });
```

---

## Critical Safety Rules Before Shipping (`DATA_AND_SAFETY.md`)

1. **Coexistence vs Replacement (`115` & `121`):**
   - **Companion / Multi-App Reader (Recommended, e.g. Tempo/Bevel alongside NoiseFit):** **NEVER send `115` (`CONFIRM_FITNESS_TYPE_ID`) or `121` (`CONFIRM_FITNESS_SPORT_ID_LIST`)** and avoid `123` on unfamiliar firmware. Sending `115` deletes daily/sleep records from band flash; sending `121` clears queued workout records.
   - **Full Companion Replacement:** Persist and verify decoded records locally first, then optionally confirm.
2. **Never auto-send state-mutating commands** (`23`/`28` unbind, `24` restart, `26` shutdown, `144` OTA, `6f04` writes, `355` unless user-initiated). Read [`developer/docs/DATA_AND_SAFETY.md`](./developer/docs/DATA_AND_SAFETY.md) before writing production BLE code.
3. **Band RTC Reset Check:** Unpaired/reset bands default their clock to `2002-03-01` until a companion app sends `48` (`SET_SYSTEM_TIME`) or NoiseFit connects.

---

## Verify Offline Against Real Hardware Captures

You do not need a physical band to validate your parser or BLE state machine — real hardware fixtures for daily metrics, HR, body battery, 25-chunk RRI (`174 KB`), and a complete Outdoor Walk workout with pauses/resumes + `6f03` summary are checked in under [`tests/fixtures/`](./tests/fixtures/) and [`developer/tests/fixtures/`](./developer/tests/fixtures/):

```bash
# TypeScript / SDK + Multi-Workout byte-parity & state-machine tests (Node 22+)
node --test developer/tests/run_tests.mjs

# Python reference codec & fixture parity tests (Python 3.10+)
python developer/tests/verify_python.py

# TypeScript offline analytics example (Strain, HRV RMSSD, Resting HR, Recovery)
node developer/sdk/typescript/examples/quickstart.mjs

# Developer BLE Testing App & protocol tests (`testing-app/` modules)
npm test
```

See **[`developer/docs/`](./developer/docs/)**, **[`tests/fixtures/workout/WORKOUT.md`](./tests/fixtures/workout/WORKOUT.md)**, and **[`developer/official app logs/`](./developer/official%20app%20logs/)** for full packet-level details.

---

## FAQ

### Does the Noise REP Band have an API or SDK?
Noise does not publish one. This repository documents the band's Bluetooth protocol end to end and ships working SDKs for Swift, TypeScript / React Native / Web and Python, verified against real hardware.

### How do I connect a Noise REP Band or Luna Band to my own app?
Scan for devices named `Noise_REP_*`, `Luna*` or `LUNA*`, connect to GATT service `16186f00-0000-1000-8000-00807f9b34fb`, enable notifications on `6f01`, `6f02` and `6f03`, then send chunked `SEWear` protobuf commands. Step-by-step: [How an app connects](#how-an-app-eg-bevel-or-tempo-connects-directly-to-noise-rep--luna-band) and [`BLE_STRATEGY.md`](./developer/docs/BLE_STRATEGY.md).

### Can I export Noise band data without the NoiseFit app?
Yes. Open the [web band reader](https://noiserep-os.vercel.app) in Chrome or Edge, press **Connect Band**, then **Export JSON** from the menu. The sync is read-only and never deletes records from the band.

### Which data can I read from the band?
Steps, distance, calories, 30-second heart rate, resting HR, SpO2, skin temperature, GoMore sleep stages and naps, sleep HRV, 1 Hz RR intervals, respiratory rate, stress, body battery, health score, auto-detected workouts, live telemetry and high-rate workout heart rate. See the [protocol spec](./developer/docs/PROTOCOL_SPEC.md).

### Does it work on iPhone?
Yes. Native apps use the [Swift SDK](./developer/sdk/ios-swift/) (CoreBluetooth, no pairing PIN). The web app needs a Web Bluetooth browser on iOS such as Bluefy, or Safari with a Web Bluetooth extension.

### Why can't my app connect while NoiseFit is open?
The band accepts one Bluetooth central at a time. Force-close NoiseFit (or the Luna app) first.

### Is it safe for the band?
The SDKs are read-only by default. They never send `115` / `121` confirm commands, which would delete records from band memory. See [`DATA_AND_SAFETY.md`](./developer/docs/DATA_AND_SAFETY.md).

---

**Keywords:** Noise REP Band API, Noise REP Band SDK, Luna Band API, Noise smart band Bluetooth protocol, NoiseFit alternative, Noise band reverse engineering, Noise band BLE GATT UUID, Noise band data export, Noise band Web Bluetooth, Noise band React Native, Noise band Flutter, Noise band Python, HRV RRI export, Model R1 SEWear protobuf.
