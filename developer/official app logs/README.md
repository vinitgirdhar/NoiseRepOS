# Official NoiseFit App & Firmware Logs (Sanitized)

All band-identifying fields (device MAC address, `Noise_REP_<4-hex>` suffix, hex-encoded MAC bytes inside `GetDeviceInfo`, GPS coordinates in `PhoneSportData:98`, and log filenames) have been redacted to `aa:bb:cc:xx:xx:xx` / `Noise_REP_XXXX`.

## Files Included

| File | Contents |
|---|---|
| `Walking ZHD logs with pause and resume .txt` | **Complete Outdoor Walk (`startsport_type = 2`) BLE capture** (`20:59:43`–`21:10:55`): exact `Write02`/`Read01` frames for `355` START/PAUSE/RESUME/PAUSE/STOP, `208` `RingWearSportData:363` live frames, `117`/`119`/`121` sync, and `16186f03` `0x88` + `0x89` workout records (GPS & MAC redacted) |
| `Indoor running ZHD logs .txt` | Short `17 KB` post-rotation ZHD tail (`GetDeviceInfo:32`, `GetVibrationIntensity:232`, `SEBasicData:165`); companion firmware log `Luna_2026-12-3_V144.txt` confirmed Indoor Run `21:26:22`–`21:35:18` via `cmd: 355` (`stfitness tp 247`, `1025` steps, `44 kcal`, `115 spm`) before `ZHDLogs` rotated out `2.15 MB` at `21:35:59` |
| `ZHDLogs_REDACTED.txt` | Official ZH SDK (`V2.4.9`) iOS BLE log (`Write02` / `Read01` / `Write01` hex frames + decoded `SEWear` structs for `121 ConfirmFitnessSportIdList`, `164`/`165` live `SEBasicData`, `32 GetDeviceInfo`, `232 GetVibrationIntensity`) |
| `firmware_logs-20541DBC-3609-4B11-A2C7-FC27FCE50B97.txt` | Band firmware diagnostic log showing internal state transitions, PPG sensor config switching (`cfg0 <-> cfg3`), and multiple `cmd: 355` workout sessions (`tp 25`, `246`, `247`, `248`) |
| `rri_logs-3AB9B3A7-2714-4FA9-BE09-7179B5D44B8D.bin.txt` | Binary RRI log file (`28,800` bytes) |
| `app_log.txt` | Official app sync/foreground lifecycle log |

---

## Key Workout-Mode Findings (`Walking ZHD logs` + `firmware_logs`)

Inspecting `Walking ZHD logs` (`20:59:48`–`21:10:33`) and `firmware_logs` confirms the complete workout lifecycle on the Noise REP Band (also packaged into clean standalone binaries + `WORKOUT.md` in [`tests/fixtures/workout/`](../../tests/fixtures/workout/WORKOUT.md)):

1. **Start Workout:** NoiseFit sends **`cmd: 355`** (`SET_RING_SPORT_STATUS`, `f8.f10`, `sport_status=1`, `startsport_type=<SEInfoWearSportType>`, e.g. `2` for Outdoor Walk) → band logs `sport start 1`, `stfitness tp <internal>`, switches PPG sampling **`cfg0 → cfg3`** (`YYT1 cfg3 switch success`) for fast workout HR, and streams **`RingWearSportData:363`** every **2 seconds** on `16186f01` (`hr`, `kcal`, `steps`, `distance`, `timestamp`, `hr_zone_1..5`).
2. **Pause / Resume / Stop Workout:** NoiseFit sends **`cmd: 355`** (`2=PAUSE`, `3=RESUME`, `4=END`) → `PAUSE` stops `363` pushes and freezes `startsport_duration`; `END` logs `endfitness Stepnum:...,kcal:...,avgCadence:...`, `sport stop 0`, switches PPG **`cfg3 → cfg0`**, and replies with `is_sport_no_sync=true` and final `startsport_duration`.
3. **Post-Workout Sync:** Immediately after `STOP`, the app runs **`117`** (`GET_FITNESS_SPORT_ID_LIST`) → **`119`** (`REQUEST_FITNESS_SPORT_ID_LIST`) → **`16186f03`** binary `0x88` (1-Hz point trace) + `0x89` (summary report with trailing IEEE CRC32) → **`121`** (`CONFIRM_FITNESS_SPORT_ID_LIST`, destructive to band queue; omit `121` in read-only companions).
