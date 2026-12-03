# Noise REP Band — Workout Mode Capture Fixtures (`R1`, fw `1.4.4`)

Sanitized BLE & firmware workout captures recorded from the official **NoiseFit iOS (`V2.4.9`)** app paired with a **Noise REP Band (`Model R1`, firmware `1.4.4`)**.  
All identifying information (band BLE MAC address, `Noise_REP_<4-hex>` suffix, hex-encoded MAC bytes, serial number, account metadata, and live GPS coordinates) has been removed/redacted.

---

## Session 1 — Outdoor Walk (`startsport_type = 2`, Complete Raw `6f01` / `6f02` / `6f03` Capture)

- **Workout Type:** Outdoor Walk (`SESportType_OUTSIDE_MOVE = 2` in `Sporting.proto` `SEInfoWearSportType`)
- **Start Time:** `2026-12-03 20:59:48 +05:30` (band `startsport_curtime = 1796311789`, `2026-12-03T15:29:49Z`)
- **Pause 1 → Resume 1:** `21:05:09` (`1796312109`) → `21:08:51` (`1796312331`) (`3m 42s` paused; active duration held at `321 s`)
- **Pause 2 → Stop & Save:** `21:10:26` (`1796312426`) → `21:10:30` (`1796312430`) (`sportEndTime = 1796312432`, `21:10:32 +05:30`)
- **Band Summary Metrics (from decoded `6f03` `0x89` report + NoiseFit SDK `<ZHDMultiSports>` / `<ZHDExerciseOutdoor>` output in `Walking ZHD logs`):**
  - **Active Duration:** `416 s` (`6m 56s`; `321 s` before pause + `95 s` after resume; wall clock `10m 43s`)
  - **Average HR:** `112 bpm` (`363` non-zero stream mean `113.5 bpm` over `206` packets)
  - **Max HR / Min HR:** `128 bpm` / `101 bpm`
  - **Total Steps:** `719` (`363` live ended at `715`)
  - **Burn Calories:** `36 kcal` (`363` live ended at `35 kcal`)
  - **Distance:** `271 m`
  - **Average Cadence / Max Cadence:** `103 spm` / `109 spm`
  - **HR Zones (on R1 `1.4.4`):** Warm-Up `318 s` (maps to `hr_zone_5` in `363`), Fat-Burning `95 s` (maps to `hr_zone_4` in `363`), Recovery Time `292`, Training Load `4`, Average Pace `1535`

### Exact `SetRingSportStatus (355)` Control Bytes (`Write02` TX → `Read01` RX)

All writes go to `16186f02` wrapped with `[01, 00, <SEWear protobuf>]` after `[00, 00, 00, 00, 01, 00]` Start Frame + `00 00 01 01` Start ACK.

| Transition | Epoch (s) | Wire TX (`Write02`, with `01 00` seq) | Wire RX (`Read01`, with `01 00` seq) | Decoded Band Reply State | Fixture Files |
|---|---:|---|---|---|---|
| **START** (`status=1`) | `1796311788` | `010008e3024216521408001000180020012800300238ec95c6d8064000` | `010008e3024216521408001001180020012800300238ed95c6d8064000` | `is_sport_ing=true, is_sport_no_sync=false, startsport_type=2, curtime=1796311789, duration=0` | `355_cmd_start.bin`, `355_reply_start.bin` |
| **PAUSE 1** (`status=2`) | `1796312109` | `010008e3024216521408001000180020022800300238ad98c6d8064000` | `010008e3024217521508001001180020022800300238ed95c6d80640c102` | `is_sport_ing=true, curtime=1796311789, duration=321` | `355_cmd_pause.bin`, `355_reply_pause.bin` |
| **RESUME 1** (`status=3`) | `1796312331` | `010008e30242165214080010001800200328003002388b9ac6d8064000` | `010008e3024217521508001001180020032800300238ed95c6d80640c102` | `is_sport_ing=true, curtime=1796311789, duration=321` | `355_cmd_resume.bin`, `355_reply_resume.bin` |
| **PAUSE 2** (`status=2`) | `1796312426` | `010008e3024216521408001000180020022800300238ea9ac6d8064000` | `010008e3024217521508001001180020022800300238ed95c6d80640a003` | `is_sport_ing=true, curtime=1796311789, duration=416` | — |
| **STOP** (`status=4`) | `1796312430` | `010008e3024216521408001000180020042800300238ee9ac6d8064000` | `010008e3024217521508011000180020042800300238ed95c6d80640a003` | `is_sport_no_sync=true, is_sport_ing=false, curtime=1796311789, duration=416` | `355_cmd_stop.bin`, `355_reply_stop.bin` |

> **`SEWear` payload schema (`355`):** `f1 = 355`, `f8` (`SESporting`) → `f10` (`SERingSportStatusData`): `{ f1: is_sport_no_sync, f2: is_sport_ing, f3: sport_end_status (0..4), f4: sport_status (1=START, 2=PAUSE, 3=RESUME, 4=END), f5: sport_start_status (0..4), f6: startsport_type, f7: startsport_curtime, f8: startsport_duration }`.  
> Note: On START, NoiseFit only sends `SetRingSportStatus (355)` to put the band into workout mode (`YYT1 cfg0 → cfg3` high-frequency PPG). **Optional** `PhoneSportData (98)` GPS updates are also sent during outdoor workouts (`Read01` ACK `01000862a00600` = `id: 98, error_code: 0`); they are not required for indoor/sensor-only workouts.

### Live Stream During Workout (`RingWearSportData:363`)

While active (not paused), the band pushes **`SEWear.id == 363`** on `16186f01` every **2 seconds** (`208` packets across `416 s`).  
Envelope: `SEWear { f1: 363, f8: { f5: SEWearSportData { f1: heart_rate, f2: calories, f3: steps, f4: distance, f5: sport_timestamp, f6: sport_level, f7..f11: hr_zone_1..hr_zone_5 } } }`.

- `363_sample_start.bin`: `20:59:52` — `hr=105, kcal=0, steps=2, dist=1m, ts=1796311794, hr_zone_5=2s`
- `363_sample_mid.bin`: `21:03:16` — `hr=112, kcal=17, steps=349, dist=244m, ts=1796311998, hr_zone_4=26s, hr_zone_5=180s`
- `363_sample_end.bin`: `21:10:25` — `hr=128, kcal=35, steps=715, dist=271m, ts=1796312427, hr_zone_4=94s, hr_zone_5=318s`
- `walking_363_samples.json`: All `208` decoded live packets in JSON.

### Post-Workout Summary Sync (`117` → `119` → `16186f03` → `121`)

Immediately after `355 STOP`:
1. App sends **`117` (`08 75`)**. Band replies with **`117_sport_ids_reply.bin`** containing two 7-byte IDs inside `f9.f3`:
   - `ed8a116b160488`: `ts=1796311789` (`ed8a116b` LE), `tz=22` (`+05:30`), `ver=4`, `flags=0x88` (**1-Hz point trace**)
   - `ed8a116b160489`: `ts=1796311789`, `tz=22`, `ver=4`, `flags=0x89` (**workout summary report**)
2. App sends **`119` (`119_request_sport_ids.bin`)** with the requested 7-byte IDs in `f9.f3`.
3. Band streams non-protobuf binary records over **`16186f03`**, each with `[u16 LE totalBlocks = 1][u16 LE blockIdx = 1]<record><CRC32 LE>` after `6f03` chunk reassembly:
   - **`6f03_walk_points_0x88.bin`** (`1282 B` reassembled; `CRC32` verified `0x7b199e17`): `1264 B` segmented 1-Hz point array (`[u32 LE count=321][u32 LE ts=1796311789] + 321×3B`, followed by Pause split `[u32 LE count=95][u32 LE ts=1796312333] + 95×3B`, totaling `416` active points; byte `[2]` of each 3-byte tuple = 1-Hz HR bpm).
   - **`6f03_walk_report_0x89.bin`** (`125 B` reassembled; `CRC32` verified `0x58a33668`): fixed-offset binary summary matching `<ZHDExerciseOutdoor>` (`duration=416s`, `distance=271m`, `kcal=36`, `steps=719`, `avgHR=112`, `maxHR=128`, `minHR=101`, `fatBurn=95s`, `warmUp=318s`, `avgCadence=103`).
4. NoiseFit sends **`121` (`CONFIRM_FITNESS_SPORT_ID_LIST`)** to clear those IDs from the band's queue. **Read-only / companion apps (such as Tempo) must NOT send `121`** (or `115`) so NoiseFit still syncs normally!

---

## Session 2 — Additional Multi-Workout Firmware Evidence (Indoor Run & Other Modes)

While a second raw `Write02` BLE capture for **Indoor Run** (`2026-12-03 21:26:22` → `21:35:18`) was lost when `ZHDLogs` hit its ~2 MB ring-buffer rotation at `21:35:59` (`[LOG_ROTATED] reason=over_threshold dropped_synced_bytes=2153519`), both band firmware logs (`Luna_2026-12-3_V144.txt` and `firmware_logs-20541DBC-...`) confirm how other workout types use the exact same `cmd: 355` path:

- **Indoor Run (`2026-12-03 21:26:22` → `21:35:18`, `Luna_2026-12-3_V144.txt`):**
  - `21:26:22`: `cmd: 355,1` → `sport start 1` → `stfitness tp 247` → `YYT1 cfg0 → cfg3`
  - `21:35:14`: `cmd: 355,1` → `sport pause 2`
  - `21:35:18`: `cmd: 355,1` → `endfitness Stepnum:1025,kcal:44.000000,avgCadence:115` → `sport stop 0` → `117 → 119 → 121`
- **Additional `cmd: 355` Sessions (`developer/official app logs/firmware_logs-20541DBC-...`):**
  - `11-03 16:44:26` → `17:34:53`: `cmd: 355,1` → `stfitness tp 25` (`Stepnum:928,kcal:309,avgCadence:18`)
  - `11-11 12:42:06`: `cmd: 355,1` → `stfitness tp 247`
  - `11-22 17:37:40`: `cmd: 355,1` → `stfitness tp 248`
  - `11-28 17:03:08`: `cmd: 355,1` → `stfitness tp 246`

On the BLE wire, **`startsport_type`** in `SERingSportStatusData` comes from **`SEInfoWearSportType`** (`developer/proto/Sporting.proto`, lines `124–309`):
- Observed on wire: `2` = `SESportType_OUTSIDE_MOVE` (Outdoor Walk, confirmed in Session 1).
- Standard workout IDs defined in `SEInfoWearSportType` for multi-workout tracking: `1` (`OUTSIDE_RUN`), `2` (`OUTSIDE_MOVE` / Outdoor Walk), `3` (`INDOOR_RUN`) *(note: `66` = `INDOOR_RUNNING` and `206..215` `*_Ring` aliases also exist in `Sporting.proto`)*, `6` (`OUTSIDE_CYCLE`), `7` (`INDOOR_CYCLE`), `8` (`FREE_SPORT`), `13` (`OUTSIDE_HIKING`), `23` (`CORE_TRAINING`), `24` (`MIXED_AEROBIC`), `25` (`STRENGTH_TRAINING`), `26` (`STRETCHING`), `28` (`PILATES`), `34` (`ELLIPTICAL`), `35` (`YOGA`), `64` (`HIIT`), `84` (`CROSSFIT`), `121` (`ROWING_MACHINE_L`), `122` (`ROPE_SKIPPING_L`), `135` (`INDOOR_WALKING`), `151` (`Treadmill`).
