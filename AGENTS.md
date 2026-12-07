# AGENTS.md — Playbook for AI coding agents

You are an AI coding agent (Claude Code, Codex, Cursor, Copilot, Gemini, ChatGPT…) helping a developer connect their app to a **Noise REP Band or Luna Band** (identical hardware, `Model R1`, BLE protocol `SEWear`). This repo is the whole kit: protocol spec, SDKs, protobuf schemas and real hardware captures. Follow the steps in order. Do not skip the safety rules.

Repo: `https://github.com/vinitgirdhar/NoiseRepOS` (branch `main`). If you can't clone, read files via `https://raw.githubusercontent.com/vinitgirdhar/NoiseRepOS/main/<path>`.

## Where the truth is

Read only what your step needs. When docs disagree, trust this order:

1. [`developer/docs/DATA_AND_SAFETY.md`](developer/docs/DATA_AND_SAFETY.md): commands that delete band data. **Read before writing any BLE code.**
2. [`developer/docs/PROTOCOL_SPEC.md`](developer/docs/PROTOCOL_SPEC.md): bytes, UUIDs, command IDs, metric layouts.
3. [`developer/docs/ALGORITHMS.md`](developer/docs/ALGORITHMS.md): pseudocode for framing, protobuf, sync loop, RRI, HRV.
4. [`developer/docs/BLE_STRATEGY.md`](developer/docs/BLE_STRATEGY.md): platform BLE gotchas (MTU, CCCD order, iOS background).
5. [`developer/docs/SAMPLE_EXPORT.md`](developer/docs/SAMPLE_EXPORT.md): exact meaning, unit and timestamp of every decoded field.
6. [`developer/docs/INTEGRATION_GUIDE.md`](developer/docs/INTEGRATION_GUIDE.md): copy-paste quickstarts per stack.

Status tags in docs: `[HW-VERIFIED]` (tested on a real band) > `[LOG-OBSERVED]` (seen in official app logs) > `[APK-CONFIRMED]` (read from the official app's code, not tested). Tell the developer when a feature they want is only `[APK-CONFIRMED]`.

## Step 0: Find out what the developer is building

Infer from their project files first. Ask only what you can't infer:

- **Stack**: iOS Swift / React Native or Expo / Web / Node or Electron / Python / Android Kotlin / Flutter / other.
- **Mode**: *companion* (runs alongside NoiseFit or the Luna app; **default**) or *full replacement* (the user stops using NoiseFit).
- **Features**: history sync (steps, HR, sleep, SpO2, stress…), live HR stream, workout mode, raw RRI / HRV.
- **Destination**: their own DB/UI, Apple Health, Health Connect, a file export.

## Step 1: Check the kit works (offline, no band needed)

From the repo root (Node 22+, Python 3.10+):

```bash
node --test developer/tests/run_tests.mjs   # TS SDK + workout state machine: expect 9 pass
python3 developer/tests/verify_python.py      # expect "ALL CHECKS PASSED"
npm test                                      # testing-app decoders: expect 22 pass
```

If any of these fail, stop and report it. Don't build on a broken kit.

## Step 2: Choose the integration path

| Stack | Use | Copy into the developer's project |
|---|---|---|
| iOS Swift | Swift Package `NoiseRepBLE` | `developer/sdk/ios-swift/` as a local package, or `Sources/NoiseRepBLE/*.swift` |
| React Native / Expo | TS SDK + `react-native-ble-plx` adapter | `developer/sdk/typescript/src/` (incl. `adapters/react-native-ble-plx.ts`) |
| Web / PWA (Chrome, Edge) | TS SDK + `WebBluetoothAdapter` | `developer/sdk/typescript/src/` |
| Node / Electron / other TS | TS SDK + your own 4-method `BleTransportAdapter` (`src/transport.ts`) | `developer/sdk/typescript/src/` |
| Python / desktop / CI | `noiserep_client.py` (`pip install bleak`) | `developer/sdk/python/noiserep_client.py` |
| Android Kotlin, Flutter, Rust, Go, C++ | Port the protocol: `ALGORITHMS.md` + `PROTOCOL_SPEC.md` + `BLE_STRATEGY.md` + `developer/proto/*.proto` | Write the transport and codec yourself; test it against the fixtures (Step 4) |

The SDKs have no runtime dependencies and are not published to npm or SPM. Copy the files (keep a comment pointing back to this repo) or add the repo as a git submodule.

## Step 3: Integrate

- **Permissions.** iOS: `NSBluetoothAlwaysUsageDescription` + `UIBackgroundModes: bluetooth-central`. Android 12+: `BLUETOOTH_SCAN` + `BLUETOOTH_CONNECT` (on older versions, location permission for scanning). Web: HTTPS or `localhost`; the connect call must run from a user tap.
- **Discovery.** Filter by name prefix `Noise_REP_`, `Luna`, `LUNA`. Service `16186f00-0000-1000-8000-00807f9b34fb`. The base is **`807f`**, not the Bluetooth SIG `805f`.
- **History sync.** Call the SDK's sync. It is read-only by default. Store each record keyed by `(metric, date)`; the newer record wins.
- **Live / workout.** Run these only when the user taps a button. Sync pauses live mode and turns it back on afterwards; don't run sync and live mode at the same time yourself.
- **Health stores.** Map each field to Apple Health or Health Connect using `SAMPLE_EXPORT.md`. **HRV:** the RRI-based SDK estimate is RMSSD, so it fits Health Connect `HeartRateVariabilityRmssdRecord`. It is **not** SDNN, so it does not fit Apple Health `heartRateVariabilitySDNN`. Band metric 27 uses an unknown statistic: don't write it to either store as RMSSD or SDNN.

## Step 4: Prove the decoder works on real captures

Fixtures in `developer/tests/fixtures/` are fully reassembled protobuf payloads from a real band (2026-10-28). The developer's code (ported or copied) must reproduce these values:

| Fixture | Expected |
|---|---|
| `001_index.bin` | 16 index records; first is metric `2`, date `2026-10-28T00:00:00` |
| `016_series-113-0.bin` | hourly steps `[43,27,70,6,0,0,0,0,0,0,51,308,76,108,130,52,1218,2319,316,53,207,52,0,0]`, total `5036` |
| `002_series-113-2.bin` | heart rate: 2880 samples, 30 s interval, sum `184209` (with `0xFF` mapped to `0`) |
| `018_series-113-21.bin` | body battery: 96 samples, sum `7509` |
| `036_file.bin` | file name `2026-10-28-2116_RRI_Data.bin.txt`, 7200 bytes |
| `workout/` | see `tests/fixtures/workout/WORKOUT.md` for byte-exact `355`/`363`/`6f03` frames |

Add these checks as tests in the developer's own project and run them.

## Step 5: Hand the hardware test to the human

You can't press buttons on a band. Give the developer this checklist:

1. Force-close NoiseFit / the Luna app. **The band accepts only one BLE connection at a time.**
2. Keep the band close by and charged above 20%.
3. Open the app → Connect → pick the `Noise_REP_XXXX` or `Luna…` band. No PIN or bonding popup should appear.
4. Run a sync and check that today's step total matches the number on the band's screen.
5. If the dates show **2002-03-01**, the band's clock was reset. Send `48 SET_SYSTEM_TIME` once (only in replacement mode, or with the user's consent).

To check without writing any code, try the web testing app: <https://noiserep-os.vercel.app> (Chrome or Edge).

## Hard rules (never break these)

- **Never send `115` or `121`** in companion mode. They tell the band "delivered" and **the band deletes that data**. In replacement mode, send them only after the record is saved durably and verified (`reply.metric/date == requested`), using the SDK hook (`persistAndAllowConfirm` in Swift, `persistRecordAndAllowConfirm` in TS, `confirm: true` on workout fetch).
- **Never send automatically:** `23`/`28` unbind, `24` restart, `26` shutdown, `144` OTA, `4098–4108` factory, any write to `6f04`, any `SET_*`. These only run after an explicit user action.
- **`355` (workout start/pause/resume/stop) only on a user tap.** For read-only checks use `356`.
- **Don't add scan/probe loops** that send unknown command IDs to a user's band.
- **Never fake values.** `0`, `0xFF` and `0xFFFF` mean "no reading". Recovery and strain stay `null` until there are at least 4 baseline nights. Label app-side estimates (`source: 'estimate…'`) so they don't look like band data.
- **No cloud by default.** Band data is health data. Don't send it anywhere the developer didn't ask for.

## When you finish

Report to the developer: the path you chose, the files you copied or wrote, the Step 1 and Step 4 results with the actual output, which features are `[APK-CONFIRMED]` only, and the Step 5 checklist.
