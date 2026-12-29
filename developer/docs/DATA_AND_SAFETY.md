# Data Semantics, Provenance & Safety Rules

Read this carefully before syncing or writing to a user's Noise REP Band.

---

## 1. Command Safety Rules (Data Loss Prevention)

### The Golden Rule: Commit Locally Before Confirming (`115`), or Never Send `115`
- Command **`112` (`GET_FITNESS_TYPE_ID_LIST`)** lists all `(day, metric)` records still buffered in the band's flash memory.
- Command **`113` (`REQUEST_FITNESS_TYPE_ID`)** reads a record **non-destructively**.
- Command **`115` (`CONFIRM_FITNESS_TYPE_ID`)** tells the band *"delivery succeeded, you may delete this record from flash."* `[HW-VERIFIED]`
  - **Consequence if you send `115`:** The band deletes/purges that day's record!
  - **Consequence if NoiseFit opens first:** NoiseFit sends `115` (and `123`, which NoiseFit calls `ringExecutesDeleteDailyData`) after every sync! If the user runs NoiseFit in the morning before your app syncs, **metric `15` (last night's sleep) will be gone from the band** (`sleep_duration = 0`) `[HW-VERIFIED]`.
- **Rule for third-party developers:**
  - If your app is a **companion / reader** running alongside NoiseFit: **NEVER send `115`, `121` or `123`.** `123` is tied to `ringExecutesDeleteDailyData` in the NoiseFit APK (`ZhUserActivityHandler.h()`). Earlier versions of this kit sent it before `117` and called that harmless; the band log for those sessions shows it was answering *busy*, so that was never proven. `117` alone triggers the `4097` file push, so no reader needs `123`.
  - The SDKs enforce this: every command outside `SAFE_COMMANDS` is refused before a byte is written, unless the app lists it in `allowCommands`. Erase commands (`23`, `28`, `115`, `121`, `123`) also need `confirmErase`, which must show the wearer a "data will be permanently deleted" warning and return `true`.
  - If your app **replaces NoiseFit completely**: persist every `113` response cleanly to durable storage (SQLite / Postgres / Realm), verify `reply.metric == requested.metric && reply.date == requested.date`, and only *then* send `115` if buffer management requires it.

### Never Send Unprompted State-Mutating Commands
Never include these commands in automated scans, background polls, or diagnostic probes:
- `24` (`DEVICE_RESTART`)
- `26` (`DEVICE_SHUTDOWN`)
- `23` / `28` (`UNBIND_REQUEST` / `CONFIRM`)
- `115` (`CONFIRM_FITNESS_TYPE_ID`) / `121` (`CONFIRM_FITNESS_SPORT_ID_LIST`) — both mark records synced and allow the band to purge them! Never send `121` in a companion app if the user also syncs with NoiseFit.
- `144` (`PREPARE_OTA`) / factory writes (`4098–4108`) / writes to `16186f04`
- `355` (`SET_RING_SPORT_STATUS`) — explicit user workout start/pause/resume/stop actions **only** (never auto-trigger in background probes; read-only queries must use `356` `GET_RING_SPORT_STATUS`)
- Any `SET_*` command (`49..781`) unless triggered intentionally by explicit user UI action

---

## 2. Timezone & Real-Time Clock (RTC) Behaviour

- A freshly reset/unpaired band boots with its internal RTC set around **`2002-03-01`** `[HW-VERIFIED]`.
- Until a phone sends **`48` (`SET_SYSTEM_TIME`)** (or the band was previously synced with NoiseFit), all `112`/`113` record dates and `4097` filenames reflect that stale internal clock!
- If your app acts as the **sole companion app**: send `SET_SYSTEM_TIME` (`48`) on initial connect so timestamps reflect local wall clock (`timestamp` = current Unix UTC seconds, `offset` = signed offset, `time_format` = 12h/24h boolean).
- File timestamps (`YYYY-M-D-HHMM_RRI_Data.bin.txt`) use **local band wall clock** and mark the **END** of the file window (`start = end - slots * 1000 ms`).

---

## 3. Data Provenance: On-Band GoMore Math vs App-Side Analytics

Reverse engineering of `NoiseFit.apk` (`com.zhapp.ble` + `DataConverter.java`) confirmed a clean split between what the band firmware calculates vs what an app should calculate:

| Metric | Source | What Firmware Sends | Notes for App Developers |
|---|---|---|---|
| **Heart Rate** | Band PPG FW (`Metric 2`) | `2880` × 1-byte BPM (`30s` cadence) + `resting_heart_rate_value` (`f6`) | **CRITICAL BUG FIX vs NoiseFit:** Firmware uses `255` (`0xFF`) for *"no reading"*. Convert `255 -> 0` *before* computing daily `max` / `min` / `avg` (NoiseFit accidentally takes `max` before filtering `255`!). |
| **HRV** | Band FW (`Metric 27`) or Pushed RRI (`4097`) | `Metric 27`: `2880` × `u8` (during sleep). `4097` file: 1 Hz `u16 LE` RR slots | **NoiseFit ignores RRI (`4097` / `Metric 26`)** and only reads `Metric 27` (`Sleep_HRV_DATA`)! Conversely, if you pull `4097` RRI files, note firmware `1.4.4` quantizes beats in `64 ms` steps with multi-hour night gaps, so compute local **RMSSD** over 5-min windows with Malik artifact filtering (300–2000 ms, within ±20% of 5-beat median, `>= 29` valid pairs) and label estimates clearly. |
| **Sleep & Stages** | Band GoMore (`Metric 15`) or App Estimate | Native `SERingSleepResultData` (`bed`, `wake`, `score`, `deep/light/rem/awake` s, `latency`, `efficiency`, `stages`) | Band `Metric 15` is authoritative `[HW-VERIFIED]` `[APK-CONFIRMED]`. When absent (e.g. if NoiseFit purged `15` after morning sync), the included `analytics` module can estimate sleep windows & stages from `30s` HR + `5m` Movement (`Metric 14`) + RRI, explicitly labeled `"estimate"`. |
| **Steps / Distance / Calories** | Band FW (`Metric 0` + `14`) | Hourly `24 × u16 BE` arrays (`steps`, `distance_m`, `total_cal`, `active_cal`) | Active minutes `[APK-CONFIRMED]` = `5 min × count(movement level ∈ {1, 2, 3})` over `Metric 14`. |
| **Recovery / Strain Scores** | App / Server Formula | Not stored on band | Never present raw on the band; NoiseFit computes them on cloud servers. Our included SDK computes transparent **Edwards TRIMP Strain (0–100)** and **30-night HRV/RHR/Sleep Z-Score Recovery (0–100)** requiring `>= 4` baseline nights (`null` until ready — never fake scores). |

---

## 4. Non-Zero Validity Sentinel Conventions

- In **Continuous byte arrays** (`2, 4, 8, 11, 12, 14, 18, 19, 21, 22, 23, 27`):
  - `0` and all-ones (`0xFF` for 1-byte, `0xFFFF` for 2-byte) both represent **"no reading / invalid slot"**. Map all-ones → `0`, and exclude `0` from averages and minimums!
- In **Live `SEBasicData` (`165`)**:
  - `heart_rate = 0` when charging or off-wrist → treat as `null` (`No reading`).
- In **Pushed RRI (`4097`)**:
  - `0x0000` and `0xFFFF` = no beat in that 1-second slot.
  - Consecutive identical RR values across adjacent 1-second slots occur because a beat longer than 1000 ms (e.g., `1088 ms` = `~55 bpm`) repeats in adjacent slots; deduplicate consecutive identical values before RMSSD calculation.
