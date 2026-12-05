# Noise REP Band & Luna Band — Developer Integration Kit

Everything an external developer needs to understand **how the Noise REP Band and Luna Band communicate with an iPhone (iOS `CoreBluetooth`), Android, Web, and external apps** (both bands share identical hardware `Model R1` and the `SEWear` BLE protocol), along with complete protocol specs, language-agnostic algorithms, recovered protobuf schemas, iOS Swift & TypeScript reference SDKs, and real hardware capture test fixtures — **without depending on the NoiseFit app or Noise/Luna cloud**.

---

## Verified Protocol Snapshot

| Property | Value | Status |
|---|---|---|
| **Device Identity** | **Noise REP Band** & **Luna Band** — `Noise_REP_<4-HEX-MAC>` / `Luna*` (`Model: R1`, NoiseFit `LUNA_BAND`) | `[HW-VERIFIED]` (fw `1.4.4`) + `[APK-CONFIRMED]` |
| **BLE Transport Family** | Xiaomi-wear-style chunked protobuf (`ZH SDK Apricot`, `SEWear`) | `[HW-VERIFIED]` + `[APK-CONFIRMED]` |
| **GATT Service UUID** | `16186f00-0000-1000-8000-00807f9b34fb` *(note `807f`, not SIG `805f`)* | `[HW-VERIFIED]` |
| **Characteristics** | `6f01` (cmd reply notify), `6f02` (cmd write + band ACK notify), `6f03` (activity/sport `0x88`/`0x89` detail notify), `6f04` (large file/OTA), `6f05` (aux write) | `[HW-VERIFIED]` (`6f01–6f03`) + `[LOG-OBSERVED]` (`6f03` workout detail) + `[APK-CONFIRMED]` (`6f04–6f05`) |
| **Security / Pairing** | No SMP bonding / no iOS PIN popup, no app-layer encryption. Cleartext GATT. Optional app bind token (`16–19`) exists in NoiseFit, but hardware accepts zero-auth commands immediately | `[HW-VERIFIED]` |
| **Central Limit** | **One active BLE central at a time.** Force-stop NoiseFit first | `[HW-VERIFIED]` |
| **Supported Metrics & Modes** | Steps/Distance/Calories (`0`), 30s HR + Resting HR (`2`), SpO2 (`4`), Skin Temp (`8`), Standing (`11`), Movement (`14`), GoMore Sleep & Stages (`15`), Naps (`16`), Health Score (`17`), Resp Rate (`19`), Auto Workouts (`20`), Body Battery (`21`), Stress (`22`), Band Battery (`23`), Sleep HRV (`27`), Live Stream (`164`/`165`), Multi-Workout Mode (`355` Start/Pause/Resume/Stop → `363` 2 s stream + `6f03` `0x88`/`0x89` summary), Pushed 1 Hz RRI Files (`4097`) | `[HW-VERIFIED]` + `[LOG-OBSERVED]` |

---

## Folder Structure

```text
developer/
├── README.md                              ← You are here
├── docs/
│   ├── BLE_STRATEGY.md                    ← How the band connects & talks to iPhone (iOS CoreBluetooth) & external apps
│   ├── ALGORITHMS.md                      ← Language-agnostic algorithms (framing, protobuf codec, sync FSM, RRI, HRV/Strain/Recovery)
│   ├── PROTOCOL_SPEC.md                   ← Byte-level framing, ACKs, SEWear commands, metrics 0..27, RRI 4097 files
│   ├── DATA_AND_SAFETY.md                 ← Read-only vs destructive confirm (115), GoMore firmware vs app math, RTC/timezone
│   └── INTEGRATION_GUIDE.md               ← Copy-paste quickstarts for iOS Swift, TypeScript/RN/Web, Python, and custom builders
├── proto/                                 ← 18 .proto schemas recovered from NoiseFit APK (Wear.proto, Fitness.proto, ...)
├── sdk/
│   ├── ios-swift/                         ← Zero-dep Swift Package (CoreBluetooth CBCentralManager + decoder + state restoration)
│   ├── typescript/                        ← Zero-dep TypeScript/ESM SDK (Web Bluetooth + RN adapter interface + Analytics)
│   └── python/                            ← Single-file Python Bleak validation client + decoder
└── tests/                                 ← Self-contained verification suite & real hardware capture fixtures (.bin)
```

---

## Architecture Overview

```mermaid
flowchart TB
    Band["Noise REP Band (R1, fw 1.4.4)\nService 16186f00-0000-1000-8000-00807f9b34fb"]
    subgraph Transport ["1. Chunked GATT Transport Layer"]
        T1["ATT Write -> 6f02 (Start frame + 1..N chunks <= 242B)\nNotify <- 6f01 / 6f02 / 6f03 (Reassembly + ACK 00 00 01 01/00)"]
    end
    subgraph Wire ["2. SEWear Protobuf Wire Layer"]
        W1["64-bit safe varint codec\nSEWear { id=1, <oneof payload>, error_code=100 }"]
    end
    subgraph Choreography ["3. Phone Communication Strategy"]
        C1["Connect & Subscribe (6f01, 6f02, 6f03)\n10s Keep-Alive (420) / Live Stream (164->165)\nExclusive Pause+Drain -> Sync (32 -> 112 -> 113 loop -> 123 -> 117 -> 4097 files)"]
    end
    subgraph Targets ["4. SDKs & Developer Integration"]
        IOS["iOS CoreBluetooth SDK\n(sdk/ios-swift)"]
        TS["TS / Web BT / RN SDK\n(sdk/typescript)"]
        PY["Python Bleak Reference\n(sdk/python)"]
        ALG["Build Your Own Client\n(docs/ALGORITHMS.md)"]
    end

    Band <--> Transport
    Transport <--> Wire
    Wire <--> Choreography
    Choreography --> IOS & TS & PY & ALG
```

---

## Quick Verification

You can run the self-contained verification suite against real captured Noise REP hardware frames (`tests/fixtures/*.bin`) using **Node.js 22+** and **Python 3.10+**:

```bash
cd developer
node --test tests/run_tests.mjs
python tests/verify_python.py
```

Everything in `developer/` has **zero third-party runtime dependencies** and includes real hardware `.bin` captures so any developer can validate their own implementation offline before touching a physical band.
