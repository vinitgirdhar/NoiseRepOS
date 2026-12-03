# Official NoiseFit App & Firmware Logs (Sanitized)

All band-identifying fields (`d8:64:0d:30:3e:6d`, `Noise_REP_3E6D`, hex-encoded MAC bytes inside `GetDeviceInfo`, and log filenames) have been redacted to `aa:bb:cc:xx:xx:xx` / `Noise_REP_XXXX`.

## Files Included

| File | Contents |
|---|---|
| `ZHDLogs_REDACTED.txt` | Official ZH SDK (`V2.4.9`) iOS BLE log (`Write02` / `Read01` / `Write01` hex frames + decoded `SEWear` structs for `121 ConfirmFitnessSportIdList`, `164`/`165` live `SEBasicData`, `32 GetDeviceInfo`, `232 GetVibrationIntensity`) |
| `firmware_logs-20541DBC-3609-4B11-A2C7-FC27FCE50B97.txt` | Band firmware diagnostic log showing internal state transitions, PPG sensor config switching, and BLE command IDs |
| `rri_logs-3AB9B3A7-2714-4FA9-BE09-7179B5D44B8D.bin.txt` | Binary RRI log file (`28,800` bytes) |
| `app_log.txt` | Official app sync/foreground lifecycle log |

---

## Key Workout-Mode Findings From `firmware_logs`

Inspecting `firmware_logs` (lines `2362–2495`, session `16:44:26`–`17:34:53`) confirms how NoiseFit triggers fast workout HR sampling on the Noise REP Band:

1. **Start Workout:** NoiseFit sends **`cmd: 355`** (`SET_RING_SPORT_STATUS`, `Wear.proto`) → band logs `sport start 1`, `stfitness tp 25`, and switches PPG sampling from **`cfg0` → `cfg3`** (`YYT1 cfg3 switch success`) for high-frequency workout HR.
2. **Pause / Stop Workout:** NoiseFit sends **`cmd: 355`** → band logs `sport pause 2`, then on stop logs `endfitness Stepnum:928,kcal:309...`, `sport stop 0`, and switches PPG back **`cfg3 → cfg0`**.
3. **Post-Workout Sync:** Immediately after `sport stop 0`, the app runs **`117`** (`GET_FITNESS_SPORT_ID_LIST`) → **`119`** (`REQUEST_FITNESS_SPORT_ID_LIST`) → **`121`** (`CONFIRM_FITNESS_SPORT_ID_LIST`, raw bytes visible in `ZHDLogs_REDACTED.txt` line 17).

### What Is Still Needed for Full Workout Byte Parity
Because `ZHDLogs` rotated at `20:28:33` (after the `16:44`–`17:34` workout), the raw `Write02` hex bytes for **`355` start / pause / resume / stop** and any **`99` / `363` / `6f03`** live workout packets are not in `ZHDLogs_REDACTED.txt`. To capture them for `tests/fixtures/workout/`:
1. Start BLE packet logging / `ZHDLogs` capture right before starting a 3–5 min outdoor walk in NoiseFit.
2. Pause briefly, resume, then stop and save (plus optionally repeat for an indoor workout or run).
3. Record start/stop times + NoiseFit's summary numbers (duration, avg/max HR, steps, kcal) in `WORKOUT.md` (with MAC/serial redacted).
