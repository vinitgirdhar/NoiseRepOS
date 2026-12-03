# Noise REP Band — Wire Protocol Specification (`SEWear`)

Exact byte-level specification for the **Noise REP Band (R1, fw `1.4.4`)** BLE protocol, covering chunk framing, ACK codes, protobuf wire rules, command envelopes, daily/continuous metric binary layouts, live telemetry, and pushed `4097` RRI files.

---

## 1. Chunked Transport Framing (`[HW-VERIFIED]`)

Every command (app → band) and reply/event (band → app) **MUST** use chunked framing. Unchunked single packets are ignored/rejected by firmware.
All multi-byte frame header integers are **little-endian**.

```text
Initiator                          Responder
   |--- Start Frame (6 bytes) -------->|  [00, 00, 00, 00, nLo, nHi]  (n = uint16 LE chunk count)
   |<-- Start ACK (4 or 6 bytes) ------|  [00, 00, 01, 01] (or 00 00 01 01 00 00)
   |--- Chunk 1 ---------------------->|  [01, 00, <up to maxChunk bytes>]  (1-based uint16 LE seq)
   |--- Chunk 2 ---------------------->|  [02, 00, <up to maxChunk bytes>]
   |    ...                            |
   |--- Chunk n ---------------------->|  [nLo, nHi, <remaining bytes>]
   |<-- End ACK (4 or 6 bytes) --------|  [00, 00, 01, 00]  (Band received all chunks cleanly)
```

### 1.1 Control Frame Types (`seq == 0`, i.e., `data[0] == 0 && data[1] == 0`)

| Bytes (`hex`) | Meaning | Action |
|---|---|---|
| `00 00 00 00 nLo nHi` | **Start of Transfer** (`n` chunks follow, `uint16 LE`) | Receiver initializes chunk map for `n` chunks and immediately replies **`00 00 01 01`** |
| `00 00 01 01` *(or `00 00 01 01 00 00`)* | **Start ACK** | Sender may begin transmitting chunks `1..n` |
| `00 00 01 00` *(or `00 00 01 00 00 00`)* | **End ACK** | Entire payload verified/received |
| `00 00 01 02` *(or `00 00 01 02 00 00`)* | **NACK** | Band rejected/busy; abort command and retry/back off |
| `00 00 01 03 00 00` | **Done Status** `[APK-CONFIRMED]` | Secondary completion ACK observed in ZH SDK |
| `00 00 01 05 sLo sHi` | **Resend Request** `[APK-CONFIRMED]` | Receiver requests retransmission of 1-based packet `s` (`uint16 LE`) |

### 1.2 Data Chunks (`seq >= 1`)
- Header: **2 bytes** `[seq & 0xFF, (seq >> 8) & 0xFF]` (1-based `uint16 LE`).
- Payload slice: up to **`242` bytes** when ATT MTU >= 247 (default ZH MTU = 244 bytes ATT value). Otherwise clamp to `effectiveAttWriteLimit - 2`.
- **Important `[HW-VERIFIED]`:** Incoming chunks from the band on `16186f01` can arrive **out of order** (e.g., chunk 2 before chunk 1). Key chunks in a map by `seq` and reassemble sorted `1..n` once `count == n`, then send `00 00 01 00` ACK back to the **notifying characteristic UUID**!

---

## 2. Protobuf Wire Encoding (`SEWear`) (`[HW-VERIFIED]` + `[APK-CONFIRMED]`)

Every reassembled message is a **Protobuf 2** `SEWear` message (`developer/proto/Wear.proto`):

```protobuf
message SEWear {
  required uint32 id = 1;       // SEFunctionId
  oneof payload {
    uint32 change_mtu = 2;
    SEBindAccount bind_account = 3;
    SEDevice device = 4;
    SESystemTime system_time = 5;
    SEUserSettings user_settings = 6;
    SEWatchFace watch_face = 7;
    SESporting sporting = 8;
    SEFitness fitness = 9;
    SEWeather weasether = 10;
    SELargeFile large_file = 11;
    SEMicroFunction micro_function = 12;
    SENotification notification = 13;
    SEMusic music = 14;
    SESettingMenu setting_menu = 15;
    SEFactory factory = 16;
    SEAleax aleax = 17;
    SEBLEConnectParameterConfig ble_connect_parmeter_config = 99;
    SEErrorCode error_code = 100; // 0=NO_ERROR, 1=NOT_SUPPORT, 2=DEPENDENCY_NOT_READY, 3=SET_FAILED, 4=PARAM_ERROR
  }
}
```

### Why Raw Field Walking Is Recommended (and 64-bit Varint Gotcha)
1. **Metric series `oneof` sub-field shifts by metric ID** (fields 4, 6, 8, 12, 14, 15, 18, 20, 21, 22, 23, 25, 26, 27, 30, 31, 32 inside `SEFitness` field 9). Locating the nested body containing `f1 = SEFitnessTypeId{f1: date, f2: metric}` handles all metrics uniformly and stays forward-compatible with firmware updates.
2. **JavaScript 32-bit Bitwise Overflow Trap `[HW-VERIFIED]`:** Unix timestamps (`~1.79e9`) and 64-bit fields overflow JS `<<` (signed 32-bit shift). In JS/TS, decode varints with multiplication (`result += (b & 0x7f) * mul; mul *= 128`) or `BigInt`. In Swift/Kotlin, use `UInt64` / `Long`.

---

## 3. Verified & APK-Confirmed Command Reference

All commands write to `16186f02` and receive replies on `16186f01` unless noted.

### 3.1 Core Data & Sync Commands (`[HW-VERIFIED]` byte-exact on R1)

| ID | Name | Request Hex / Structure | Reply Structure |
|---:|---|---|---|
| `32` | `GET_DEVICE_INFO` | `08 20` (`SEWear{id: 32}`) | `f4->f1`: `{f1: fw, f2: serial/equip, f3: mac, f4: model, f5: battery}` |
| `112` | `GET_FITNESS_TYPE_ID_LIST` | `08 70 4a 03 e8 01 03` (`f9.f29 = 3` foreground; `131` bg) | `f9->f2->repeated f1`: `{f1: SETime, f2: metric_id}` |
| `113` | `REQUEST_FITNESS_TYPE_ID` | `08 71 4a 13 0a 11 0a 0d 08 <Y> 10 <M> 18 <D> 20 <h> 28 <m> 30 <s> 10 <metric>` | `SEFitness{oneof body}` OR `f100: status` if empty |
| `115` | `CONFIRM_FITNESS_TYPE_ID` *(destructive!)* | Same payload as `113` with `id = 115` | `f100: 0` (**band may delete confirmed record!**) |
| `117` | `GET_FITNESS_SPORT_ID_LIST` | `08 75` | `f9->f3` sport IDs + triggers band to push **`4097` files** |
| `123` | `FITNESS_DATA_RECEPTION_STATUS` | `08 7b 4a 03 e0 01 01` (`f9.f28 = 1`) | Status `0` (also used with `117` to trigger pushed files; NoiseFit calls this before/as "clear sync data" `[APK-CONFIRMED]`) |
| `164` | `PHONE_SEND_BASIC_DATA_REPORT` | START: `08 a4 01 62 02 18 00` / STOP: `08 a4 01 62 02 18 01` | Immediate + continuous **`165`** `SEBasicData` pushes |
| `420` | `GET_RING_WEAR_STATUS` | `08 a4 03` (`SEWear{id: 420}`) | `f12.f12` (varint): `0` = off wrist / charging, non-zero = worn |
| `4097` | `FILE_INFO_UPDATE` *(band → app push)* | Unsolicited push after `123`/`117` | `f16->f1`: `{f1: name, f2: data bytes, f3: flag (0/1/2)}` |

### 3.2 Read-Only Device & Config Probes (`[HW-VERIFIED]` tested on R1 fw `1.4.4`)

| ID | Name | Hardware Answer on R1 (`1.4.4`) | Status Field Path |
|---:|---|---|---|
| `33` | `GET_DEVICE_BATTERY_STATUS` | Supported (`capacity`, `charge_status`) | `f4->f2` (`SEDeviceBatteryStatus`) |
| `72` | `GET_GOMORE_ALLDAY_SLEEP_CONFIG` | Supported (`switch=ON`) | `f6->f7` (`SEGoMoreAlldaySleep`) |
| `110` | `GET_AUTO_SPORT_DATA_LIST` | Supported (empty when none) | `f8->f9` (`SEAutoSportData.SEList`) |
| `214` | `GET_HEART_RATE_MONITOR` | Supported (`AUTO`) | `f15->f3` (`SEHeartRateMonitor`) |
| `232` | `GET_VIBRATION_INTENSITY` | Supported (`Level_3`) | `f15->f9` |
| `320` | `GET_GOMORE_AUTO_ACTIVE_SPORT_CONFIG` | Supported (`switch=ON`, `5 min`) | `f6->f8` (`SEGoMoreAutoActiveSport`) |
| `356` | `GET_RING_SPORT_STATUS` | Supported (`no workout running`) | `f8->f10` (`SERingSportStatusData`) |
| `752` | `GET_SPO2_MONITOR` | Supported (`off`, threshold `90`) | `f15->f50` (`SESpo2Monitor`) |
| `755` | `GET_HRV_MONITOR` | Supported (`off`, threshold `90`) | `f15->f51` (`SEHRVMonitor`) |
| `768` | `GET_DATA_MEASURE_FREQUENCY` | Supported (HR/BR/Temp/RRI/HRV/SpO2 all lvl 1) | `f15->f56` (`SEConfigMeasureFerquency`) |
| `774` | `GET_AUTO_DETECTION_CONFIG` | Supported (`walk/run/cycling/elliptical/rowing 5 min, ratio 80`) | `f15->f60` (`SE_AutoDetecatonParameter`) |
| `779` | `GET_SLEEP_STATE` | Supported (`is_sleep=false`) | `f15->f63` (`SE_SleepStateReport`) |
| `780` | `GET_SLEEP_CONFIG` | Supported (`20:00–08:00`, minNap `15`, maxGap `120`) | `f15->f64` (`SE_SleepConfig`) |
| `34, 70, 422, 498, 730` | Disconnect reason / Profile / Sleep status / Continuous SpO2 / Realtime HR | Replies **`f100 = 1 (NOT_SUPPORT)`** on R1 `1.4.4` | — |

### 3.3 Full Companion Write / Control Commands (`[APK-CONFIRMED]` — see `DATA_AND_SAFETY.md`!)

| ID | Name | Field Path | Notes |
|---:|---|---|---|
| `0` | `MTU_REQUEST_CHANGE` | `f2 = uint32 mtu` or `f99 = SEBLEConnectParameterConfig` | Default `244` |
| `16` | `INQUIRY_BINDING_STATUS` | Response `f3.f1` (bool) | Optional in direct mode; used by NoiseFit |
| `17` | `BINDING_CHECK` | Response `f3.f2` (`SEBindCheck`) | Optional first-pair device check |
| `18` | `BINDING_RESULT` | `f3.f3 = SEBindResult{f1:0(OK), f2:token, f3:phoneType}` | Optional bind token save |
| `19` | `VERIFY_USER_NUMBER` | `f3.f6 = token` → Reply `f3.f7` (`SEVerifyResult`) | Optional reconnect auth |
| `48` | `SET_SYSTEM_TIME` | `f5.f1 = SETimeSet{f1: epochSec, f2: offsetSecOrBlocks, f3: is12h}` | Sets band RTC clock (from default `2002-03-01`) |
| `68` | `SET_USER_PROFILE` | `f6.f5 = SEUserProfile{height, weight, birth, age, sex, goals...}` | Feeds GoMore firmware algorithms |
| `73` | `SET_GOMORE_AUTO_ACTIVE_SPORT_CONFIG` | `f6.f8` | Enable/disable auto-detected workouts |
| `753/756/763` | Alert monitors (SpO2/HRV/HR) | `f15.f50` / `f15.f51` / `f15.f53` | Band health alerts |
| `99 / 363` | `WEAR_SPORT_DATA` / `RING_WEAR_SPORT_DATA` | `f8.f5` (`SEWearSportData`) | Pushed live while workout active on band |
| `4109` | `PHONE_REQUEST_FILE_INFO_UPDATE` | `08 8d 20` | Requests named file (`4097` response) |

---

## 4. Metric Binary Layouts (Type `113` / `115` Replies)

Inside `SEWear.fitness` (`f9`), find the sub-message whose `f1` decodes as `SEFitnessTypeId{ f1: SETime, f2: metric_id }`.
Look up `cadenceSeconds = 86400 / samples.length` (the proto `*_frequency` field `f2` mixes seconds and minutes across metrics, so **always derive cadence from sample count**!).

### 4.1 Array Metrics Table (`big-endian`, all-ones `0xFF`/`0xFFFF` = No Reading → `0`)

| Metric ID | `SEFitnessFunctionType` | Body Field | Sample Width | Scale | Typical Samples/Day (`Cadence`) | Extra Body Fields | Status |
|---:|---|---|---:|---:|---|---|---|
| `2` | `CONTINUOUS_HEART_RATE_DATA` | `f3` | `1 B` (`u8`) | `1` | `2880` (`30s`) | `f4` max, `f5` min, `f6` resting HR | `[HW-VERIFIED]` |
| `4` | `CONTINUOUS_BLOOD_OXYGEN_DATA` | `f3` | `1 B` (`u8`) | `1` | `288` (`5m`) | `f4` max, `f5` min | `[HW-VERIFIED]` |
| `8` | `CONTINUOUS_TEMPERATURE_DATA` | `f3` | `2 B` (`u16 BE`) | `0.01` | `288` (`5m`) or `576` | Value / 100 = °C | `[HW-VERIFIED]` (scale inferred) |
| `11` | `EFFECTIVE_STANDING_DATA` | `f3` | `1 B` (`u8`) | `1` | `24` (`1h`) | `0` or `1` flag | `[HW-VERIFIED]` |
| `12` | `ACTIVITY_DURATION_DATA` | `f3` | `1 B` (`u8`) | `1` | `24` (`1h`) | Ignored by NoiseFit for REP | `[HW-VERIFIED]` |
| `14` | `GOMORE_ALG_ACTIVITY_INDICATORS_DATA` | `f2` | `1 B` (`u8`) | `1` | `288` (`5m`) | Active min = `5 * count(val in 1..3)` | `[HW-VERIFIED]` |
| `18` | `GOMORE_ALG_SEDENTARY_DATA` | `f2` | `1 B` (`u8`) | `1` | `288` (`5m`) | Activity codes (`0xff` = none) | `[HW-VERIFIED]` |
| `19` | `GOMORE_ALG_RESPIRATORYRATE_DATA` | `f2` | `1 B` (`u8`) | `1` | `288` (`5m`) | Breaths/min (`brpm`) | `[HW-VERIFIED]` |
| `21` | `GOMORE_ALG_BODYBATTERY_DATA` | `f3` | `1 B` (`u8`) | `1` | `96` (`15m`) | Stamina `0–100` | `[HW-VERIFIED]` |
| `22` | `GOMORE_ALG_STRESSDETECTION_DATA` | `f3` | `1 B` (`u8`) | `1` | `288` (`5m`) | Stress `0–100` | `[HW-VERIFIED]` |
| `23` | `RING_BATTERY_DATA` | `f3` | `1 B` (`u8`) | `1` | `24` (`1h`) | Hourly battery `%` | `[HW-VERIFIED]` |
| `27` | `Sleep_HRV_DATA` | `f2` | `1 B` (`u8`) | `1` | `2880` (`30s`) | NoiseFit's only HRV source for REP | `[APK-CONFIRMED]` |

### 4.2 Structured Metrics (`0`, `15`, `16`, `17`, `20`)

- **Metric `0` (`SEDailyData`) `[HW-VERIFIED]`:**
  - Hourly arrays (`24 × u16 BE`, 48 bytes each):
    - `f3`: steps per hour (total scalar fallback `f9`)
    - `f5`: distance in metres per hour (no scalar total; sum array)
    - `f7`: total calories kcal per hour (total scalar fallback `f10`)
    - `f15`: active/sport calories kcal per hour (total scalar fallback `f13`)
- **Metric `15` (`SERingSleepResultData` — GoMore Sleep) `[APK-CONFIRMED]` + schema tested:**
  - `f2` (`bool`): `exsit_sleep` (must be truthy, else no sleep)
  - `f3` (`u32`): `entry_time` (Unix epoch seconds)
  - `f4` (`u32`): `exit_time` (Unix epoch seconds)
  - `f5..f13`: `sleep_duration` (`f5`), `time_in_bed_time` (`f6`), `sleep_latency` (`f7`), `sleep_efficiency` (`f8`, `%`), `sleep_score` (`f9`), `awake_time` (`f10`), `light_sleep_time` (`f11`), `deep_sleep_time` (`f12`), `rapid_eye_movement_time` (`f13`) — **all durations in seconds** (divide by `60` for minutes!).
  - `f14 -> repeated f1`: `SESleepDistributionData` `{f1: start_timestamp (epoch s), f2: duration (s), f3: stage (0=awake, 1=light, 2=deep, 3=rem)}`.
  - *Note:* Always request metric `15`, `16`, `20` explicitly even when omitted from `112` data index `[HW-VERIFIED]`.
- **Metric `16` (`SERingSleepNapData`) `[APK-CONFIRMED]`:**
  - `f2 -> repeated f1`: `{f1: exsit_sleep_nap (bool), f2: asleepnap_time (s), f3: wakeupnap_time (s), f4: sleepnap_duration (s)}`.
- **Metric `17` (`SERingHealthScoreData`) `[HW-VERIFIED]`:**
  - `f2`: health score (`uint`), `f3`: sedentary duration in **seconds**.
- **Metric `20` (`SEAutoActiveSportData`) `[APK-CONFIRMED]`:**
  - `f2 -> repeated f1`: `{f1: type (0=activity, 1=walk, 2=run), f2: level (0=low, 1=med, 2=high), f3: start (epoch s), f4: duration (s), f5: steps, f6: kcal}`.

---

## 5. Live Telemetry (`164` / `165` → `SEBasicData`) (`[HW-VERIFIED]`)

Enable with `164` (`08 a4 01 62 02 18 00`). Reply comes with `SEWear.id == 165` -> `f12.f4` (`SEBasicData`):

| Field | Name | Notes |
|---:|---|---|
| `1` | `steps` | Daily total steps |
| `2` / `14` | `calories` / `today_oura_calorie_data` | Prefer `f14` if present, else `f2` |
| `15` | `today_sport_calorie_data` | Active calories |
| `3` | `distance` | Metres |
| `4` | `heart_rate` | Current BPM (`0` when charging / off-wrist) |
| `5` | `blood_oxygen` | SpO2 % (`0` = none) |
| `7` | `device_battery_status` | Sub-message `{f1: capacity (%), f2: charge_status (0=unknown, 1=charging, 2=not_charging, 3=full)}` |
| `8` | `effective_standing_hour` | Count |
| `9` | `sleep_duration` | Seconds/minutes reported by firmware |
| `12` | `activity_duration` | Daily activity duration |
| `13` | `pressure` | Live stress (`0–100`) |
| `16..20` | Hourly arrays | `u16 BE` arrays matching Metric `0` (`steps_data`, `distance_data`, `calorie_data`, `oura_calorie_hourly`, `sport_calorie_hourly`) |

---

## 6. Pushed Activity Files (`type = 4097` → `FILE_INFO_UPDATE`) (`[HW-VERIFIED]`)

After sending `123` + `117`, the band automatically pushes queued activity files (typically **~13–25 chunks of ~7,200 bytes** each) on `16186f01`:

1. **Envelope:** `f16 -> f1 -> { f1: name (ASCII string), f2: data (bytes), f3: flag (0=first, 1=middle, 2=last) }`.
2. **Assembly:** Group chunks by `name` (trailing `\0` stripped). Sort by flag rank (`0` < `1` < `2`) preserving arrival order for flag `1` middles. Verify completeness (`first.flag == 0 && last.flag == 2`).
3. **Timeout Guard:** Stop waiting after **12 seconds** of silence or a **180-second hard cap** (prevents an infinite loop if the band didn't hear a chunk ACK and keeps retransmitting).
4. **Decoding `*_RRI_Data.bin.txt`:**
   - Check optional 7-byte Xiaomi file header (`u32 LE ts` in `2000..2100`, `tz <= 96`, `ver <= 32`). **Observed Noise REP files have NO 7-byte header** (first 4 bytes are zero) — they start directly with samples!
   - Body is a dense array of **`uint16 LE` R-R interval slots at 1 slot per second** (`86400 * 2 = 172,800` bytes for ~24h).
   - `0x0000` and `0xFFFF` = no beat recorded (skip).
   - Valid beat values (`250–3000 ms`) on fw `1.4.4` are quantized in multiples of **64 ms** (`1/16 s`) and come in bursts (e.g. night/resting bursts with multi-hour gaps).
   - **Timestamp Formula `[HW-VERIFIED]`:** The filename **`YYYY-M-D-HHMM_RRI_Data.bin.txt`** stamps the **END** of the window in band local time (`start_ms = nameEndMs - totalSlots * 1000`).

---

## 7. Secondary Channels (`[APK-CONFIRMED]`)

- **Sport Detail Notify (`16186f03`):** Carries non-protobuf binary workout telemetry (`SportParsing`) during/after manually triggered workouts (`Packet 1` header: `[seq][totalBlocks u16][blockIdx u16]`). Still subscribe CCCD and ACK chunked transfers if received.
- **Large File / OTA Upload (`16186f04`):** Streams `[00][type][16x00][len u32 LE] + payload + CRC32` in `<= 4000/MTU` packet pieces. **Never write to `6f04` unless implementing verified OTA.**
