# Noise REP Band — Wire Protocol Specification (`SEWear`)

Exact byte-level specification for the **Noise REP Band (R1, fw `1.4.4`)** BLE protocol, covering chunk framing, ACK codes, protobuf wire rules, command envelopes, daily/continuous metric binary layouts, live telemetry, live multi-workout control & streaming (`355` / `363` / `6f03`), and pushed `4097` RRI files.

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
| `117` | `GET_FITNESS_SPORT_ID_LIST` | `08 75` | `f9->f3` packed 7-byte sport IDs + triggers band to push **`4097` files** |
| `119` | `REQUEST_FITNESS_SPORT_ID_LIST` | `08 77 4a <len> 1a <len> <7B ids...>` | Requests recorded workout point (`0x88`) & report (`0x89`) payloads over **`16186f03`** `[LOG-OBSERVED]` |
| `121` | `CONFIRM_FITNESS_SPORT_ID_LIST` *(destructive!)* | `08 79 4a <len> 1a <len> <7B ids...>` | Marks synced sport IDs delivered and clears them from band queue `[LOG-OBSERVED]` |
| `123` | `FITNESS_DATA_RECEPTION_STATUS` | `08 7b 4a 03 e0 01 01` (`f9.f28 = 1`) | **Destructive, never send from a reader.** NoiseFit sends it after `115` and calls it `ringExecutesDeleteDailyData` `[APK-CONFIRMED]`. Not needed for files: `117` alone triggers the push |
| `164` | `PHONE_SEND_BASIC_DATA_REPORT` | START: `08 a4 01 62 02 18 00` / STOP: `08 a4 01 62 02 18 01` | Immediate + continuous **`165`** `SEBasicData` pushes |
| `355` | `SET_RING_SPORT_STATUS` | `08 e3 02 42 <len> 52 <len> ...` (`f8.f10 SERingSportStatusData`) | Start / Pause / Resume / Stop workout mode on band (`cfg0 <-> cfg3`), replies `355` (`f8.f10`) & triggers `363` pushes `[LOG-OBSERVED]` |
| `420` | `GET_RING_WEAR_STATUS` | `08 a4 03` (`SEWear{id: 420}`) | `f12.f12` (varint): `0` = off wrist / charging, non-zero = worn |
| `4097` | `FILE_INFO_UPDATE` *(band → app push)* | Unsolicited push after `117` | `f16->f1`: `{f1: name, f2: data bytes, f3: flag (0/1/2)}` |

### 3.2 Read-Only Device & Config Probes (`[HW-VERIFIED]` tested on R1 fw `1.4.4`)

| ID | Name | Hardware Answer on R1 (`1.4.4`) | Status Field Path |
|---:|---|---|---|
| `33` | `GET_DEVICE_BATTERY_STATUS` | Supported (`capacity`, `charge_status`) | `f4->f2` (`SEDeviceBatteryStatus`) |
| `72` | `GET_GOMORE_ALLDAY_SLEEP_CONFIG` | Supported (`switch=ON`) | `f6->f7` (`SEGoMoreAlldaySleep`) |
| `110` | `GET_AUTO_SPORT_DATA_LIST` | Supported (empty when none) | `f8->f9` (`SEAutoSportData.SEList`) |
| `214` | `GET_HEART_RATE_MONITOR` | Supported (`AUTO`) | `f15->f3` (`SEHeartRateMonitor`) |
| `232` | `GET_VIBRATION_INTENSITY` | Supported (`Level_3`) | `f15->f9`: `0` light, `1` medium, `2` hard, `3` off |
| `233` | `SET_VIBRATION_INTENSITY` | Sent by NoiseFit, logged by the band `[FW-LOG]` | `08 e9 01 7a 02 48 <level>` (`f15->f9`). The band buzzes once: its `motor` counter rose in 9 of the 10 log windows that contain `233` |
| `161` | `FIND_WEAR` | Schema only, not yet tried on a band | `08 a1 01` |
| `727` / `728` | `GET` / `SET_VIBRATION_INTENSITY_TIME` | Schema only, NoiseFit never calls them | `f15->f37` (unit unknown) |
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
| `98` | `PHONE_SPORT_DATA` *(optional outdoor GPS)* | `f8.f4` (`SEPhoneSportData`) | Phone → Band GPS feed; band replies `08 62 a0 06 00` (`error_code = 0`) `[LOG-OBSERVED]` |
| `99 / 363` | `WEAR_SPORT_DATA` / `RING_WEAR_SPORT_DATA` | `f8.f5` (`SEWearSportData`) | Pushed every **~2 s** on `6f01` while workout active (`355`) `[LOG-OBSERVED]` |
| `4109` | `PHONE_REQUEST_FILE_INFO_UPDATE` | `08 8d 20` | Requests the band's own log. Reply: `4097` chunks named `Luna_YYYY-M-D_V144.txt`, plain text, holding the lines written since the last request. Each line is sent once, to whoever asks first. NoiseFit asks about every 16 minutes; one request returned 27 KB after a 4 to 10 hour gap `[LOG-OBSERVED]` |

### 3.4 Multi-Workout Live Tracking Protocol (`355` / `356` / `363` / `117`–`121` / `6f03`) `[LOG-OBSERVED]`

Verified byte-for-byte against official NoiseFit `V2.4.9` BLE captures (`tests/fixtures/workout/`):

1. **Workout Control (`355` `SET_RING_SPORT_STATUS`, `Write02` → `Read01`):**
   - Message path: `SEWear { id: 355 (f1), sporting (f8): { ring_Sport_Param_Data (f10): SERingSportStatusData } }` (`developer/proto/Sporting.proto`):
     - `f1` `is_sport_no_sync` (`bool`: `false` on requests; `true` on `STOP` reply once un-synced workout exists)
     - `f2` `is_sport_ing` (`bool`: `false` on requests; `true` on active/paused replies, `false` after `STOP`)
     - `f3` `sport_end_status` (`uint32`: `0=NONE, 1=LOW_POWER, 2=TIMEOUT, 3=MEMOVER, 4=CHARGE`)
     - `f4` `sport_status` (`uint32`: **`1=START, 2=PAUSE, 3=RESUME, 4=END`**)
     - `f5` `sport_start_status` (`uint32`: `0=NONE, 1=LOW_POWER, 2=UNWEAR, 3=CHARGING, 4=SPORTING`)
     - `f6` `startsport_type` (`uint32`: **`SEInfoWearSportType`** from `Sporting.proto`, e.g., `1=OUTSIDE_RUN`, `2=OUTSIDE_MOVE` *[Outdoor Walk, verified on wire]*, `3=INDOOR_RUN`, `6=OUTSIDE_CYCLE`, `7=INDOOR_CYCLE`, `8=FREE_SPORT`, `25=STRENGTH_TRAINING`, `35=YOGA`, `64=HIIT`, `84=CROSSFIT`, `121=ROWING_MACHINE_L`, `135=INDOOR_WALKING`)
     - `f7` `startsport_curtime` (`uint32`: Unix epoch seconds; reply echoes original session start epoch)
     - `f8` `startsport_duration` (`uint32`: `0` on requests; reply returns accumulated **active** seconds, frozen while paused)
   - Firmware action: On `START`, band logs `sport start 1`, `stfitness tp <fwCode>`, enables SAR wear, and switches PPG sensor config **`cfg0 -> cfg3`** for high-frequency workout tracking; on `STOP`, logs `endfitness Stepnum:...,kcal:...,avgCadence:...`, `sport stop 0`, and switches PPG back **`cfg3 -> cfg0`**.
2. **Real-Time Workout Stream (`363` `RING_WEAR_SPORT_DATA`, `6f01` Notify):**
   - Pushed unsolicited every **2 seconds** while running (paused during `SPORT_STATUS_PAUSE`).
   - Message path: `SEWear { id: 363, sporting (f8): { wear_sport_data (f5): SEWearSportData } }`:
     - `f1` `heart_rate` (`bpm`), `f2` `calories` (`kcal`), `f3` `steps`, `f4` `distance` (`m`), `f5` `sport_timestamp` (epoch s), `f6` `sport_level` (`0=INACTIVE..3=HIGH`), `f7..f11` `hr_zone_1..hr_zone_5` (zone seconds; on R1 `1.4.4`, Warm-Up seconds populate `f11` and Fat-Burning seconds populate `f10`).
3. **Workout Status Query (`356` `GET_RING_SPORT_STATUS`, read-only):**
   - Request: `08 e4 02`. Reply decodes the exact same `f8.f10` `SERingSportStatusData` struct without changing workout state `[HW-VERIFIED]`.

### 3.5 Alarms (`220` / `221`)

Read from 31 days of band log (fw `1.4.4`, 14 alarms) `[FW-LOG]`:

- **The band keeps the alarm itself.** After a restart it logs `Alarm manager initialized, max count: 5, current count: 1` before the phone sends any alarm.
- **It fires from the band's own clock**, in the first second of the set minute. No phone command came within 3 minutes before any of the 14. The phone was linked each time, so ringing with the phone away is expected but not tested.
- **It buzzes for about 33 seconds, then stops** (7 of 14, logged as `stopping:1`). 5 stopped early, after 7 to 30 seconds (`stopping:0`). 2 have no end line. Nothing rang twice, so there is no snooze.
- **Double-tap is unreliable on `1.4.4`.** The band never logs the tap by name, only `led_overlay_start` (its light coming on). The light came on during 7 alarms: 4 stopped early, 2 buzzed to the end, 1 has no end line.
- **Repeat days are bits, bit 0 = Monday.** `0x1f` rang Monday to Friday, `0x3f` rang Monday to Saturday.

| ID | Name | Field path |
|---:|---|---|
| `220` | `GET_CLOCK_LIST` | `f15->f5`: repeated `f1` alarm, `f2` = max alarms |
| `221` | `SET_CLOCK_LIST` | `f15->f5`, the whole list each time. Sent by NoiseFit `[FW-LOG]`, bytes not captured yet, so untested from this SDK |

Alarm: `f1` id, `f2` = `{f1: {f1 hour, f2 minute}, f2 repeat days, f3 on, f4 name, f5 label}`. Vibration strength is the band-wide setting (`232` / `233`).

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

After sending `117`, the band automatically pushes queued activity files (typically **~13–25 chunks of ~7,200 bytes** each) on `16186f01`:

1. **Envelope:** `f16 -> f1 -> { f1: name (ASCII string), f2: data (bytes), f3: flag (0=first, 1=middle, 2=last) }`.
2. **Assembly:** Group chunks by `name` (trailing `\0` stripped). Sort by flag rank (`0` < `1` < `2`) preserving arrival order for flag `1` middles. Verify completeness (`first.flag == 0 && last.flag == 2`).
3. **Timeout Guard:** Stop after **12 seconds** without file data, or a **180-second hard cap**. Count only `4097` data: a live reading (`165`) must not restart the 12 seconds.
4. **Lost Packet:** If a transfer goes quiet before all `n` packets arrive, send the Resend Request `00 00 01 05 sLo sHi` for the first missing packet, up to 5 times, 1.5 seconds apart. The request format is `[APK-CONFIRMED]`; a band has not been seen acting on it yet.
5. **Two Apps on One Band** `[LOG-OBSERVED]`**:** The phone gives both apps every packet, and both send ACK End. The band counts the second one for its next message, so that message starts and its packets never come. On a real band this lost 11 of 24 heartbeat chunks, the last one included. Count every start frame that is followed by another start with no packets between: a file with one is incomplete, even with flags `0` and `2` present. Once another app is seen (a skipped message, or a reply to a command you never sent), send ACK Start and ACK End only if the other app has not done so within about 400 ms.
6. **Decoding `*_RRI_Data.bin.txt`:**
   - Check optional 7-byte Xiaomi file header (`u32 LE ts` in `2000..2100`, `tz <= 96`, `ver <= 32`). **Observed Noise REP files have NO 7-byte header** (first 4 bytes are zero) — they start directly with samples!
   - Body is a dense array of **`uint16 LE` R-R interval slots at 1 slot per second** (`86400 * 2 = 172,800` bytes for ~24h).
   - `0x0000` and `0xFFFF` = no beat recorded (skip).
   - Valid beat values (`250–3000 ms`) on fw `1.4.4` are quantized in multiples of **64 ms** (`1/16 s`) and come in bursts (e.g. night/resting bursts with multi-hour gaps).
   - **Timestamp Formula `[HW-VERIFIED]`:** The filename **`YYYY-M-D-HHMM_RRI_Data.bin.txt`** stamps the **END** of the window in band local time (`start_ms = nameEndMs - totalSlots * 1000`).

---

## 7. Secondary Channels (`[LOG-OBSERVED]` + `[APK-CONFIRMED]`)

- **Sport Detail Notify (`16186f03`):** Streams binary recorded workout traces (`0x88`) and summary reports (`0x89`) after **`117` (`GET_FITNESS_SPORT_ID_LIST`) → `119` (`REQUEST_FITNESS_SPORT_ID_LIST`)** `[LOG-OBSERVED]`:
  - After normal `6f03` chunk reassembly (`[00 00 00 00 nLo nHi]` → chunks `[seq u16 LE]<bytes>` → `00 00 01 00` END ACK), bytes `[0..3]` of the reassembled block are `[totalBlocks u16 LE, blockIdx u16 LE]` (`01 00 01 00` for single-slice payloads), followed by the binary record ending in a **4-byte IEEE CRC32 (LE)** over `[4 .. end-4]`.
  - **Record ID Header (`7` bytes):** `[start_ts u32 LE][tz_quarter_hours i8][version u8][type_flags u8]` (`0x88` = 1-Hz point series, `0x89` = fixed-offset workout summary report).
  - **`0x88` Point Trace:** `[7B id][3B flags/validity (e.g. 00 ff 00)]` + repeated pause-delimited segments `{ [u32 LE count][u32 LE segStartTs] + count × 3B }` where byte `[2]` of each 3-byte tuple is **1-Hz heart rate (`bpm`)**.
  - **`0x89` Summary Report:** Fixed offsets verified against `tests/fixtures/workout/6f03_walk_report_0x89.bin` (after stripping `[totalBlocks u16, blockIdx u16]`): `start_ts` (`+13`, `u32`), `end_ts` (`+17`, `u32`), `duration_s` (`+21`, `u32`), `distance_m` (`+25`, `u32`), `calories` (`+29`, `u32`), `slowest_pace` (`+35`, `u32`), `steps` (`+43`, `u32`), `max_cadence` (`+47`, `u16`), `avg_hr` (`+49`, `u8`), `max_hr` (`+50`, `u8`), `min_hr` (`+51`, `u8`), `fat_burn_s` (`+92`, `u32`), `warm_up_s` (`+96`, `u32`), `avg_pace` (`+100`, `u32`), `avg_cadence` (`+108`, `u32`).
- **Large File / OTA Upload (`16186f04`):** Streams `[00][type][16x00][len u32 LE] + payload + CRC32` in `<= 4000/MTU` packet pieces. **Never write to `6f04` unless implementing verified OTA.**
