# Sample Export: What the Interface Actually Returns

This page shows real output, field by field, so you can compare it with other health data sources. The most important part is **HRV**, because "HRV in ms" can mean several different measurements.

## What this is (and is not)

- **It is a sensor interface.** It reads data from the band over Bluetooth. The testing app's **Export JSON** button downloads one object: the browser `localStorage` key `noiserep-history-v1`, built by [`testing-app/store.js`](../../testing-app/store.js).
- **It is not a replacement app.** You don't install it in place of NoiseFit or Luna, and it doesn't run alongside them. The band accepts only one BLE connection at a time. It has no account and no cloud.
- **It writes nothing to Apple Health or Health Connect.** The testing app and the SDKs only return the values below. If an app writes them to a health store, that app chooses the record type.

## How this sample was made

Every value below comes from running the testing app's own decoders (`testing-app/noise.js` + `store.js`) on the real band captures from 2026-10-28 in [`tests/fixtures/`](../../tests/fixtures/). Arrays are cut short and marked `// …`; everything else is unchanged. Epoch timestamps were converted with the browser time zone set to **UTC+05:30**. See "Timestamps" below for why that matters.

```jsonc
{
  "records": {
    "2|2026-10-28T00:00:00": {
      "kind": "fitness", "metric": 2, "name": "Heart rate (bpm)",
      "date": "2026-10-28T00:00:00",
      "interval_s": 30,
      "samples": [85, 77, 72, 72, 79, 84, 75, 75, 76, 75]   // … 2880 total, 363 are 0
    },
    "21|2026-10-28T00:00:00": {
      "kind": "fitness", "metric": 21, "name": "Body battery",
      "date": "2026-10-28T00:00:00", "interval_s": 900,
      "samples": [69, 69, 70, 71]                             // … 96 total
    },
    "0|2026-10-28T00:00:00": {
      "kind": "fitness", "metric": 0, "name": "Daily activity",
      "date": "2026-10-28T00:00:00",
      "channels": { "steps": [43, 27, 70, 6] },                // … 24 hourly values per channel
      "totals": { "steps": 5036, "distance_m": 3825, "calories": 2790, "active_calories": 948 }
    }
  },
  "files": {
    "2026-10-28-2116_RRI_Data.bin.txt": {
      "name": "2026-10-28-2116_RRI_Data.bin.txt",
      "size": 174804, "chunks": 25, "complete": true,
      "beats": 17643,
      "start": 1793114958000,   // 2026-10-27T20:59:18+05:30
      "end":   1793202360000    // 2026-10-28T21:16:00+05:30
    }
  },
  "beats": {
    "1793123775": 768,          // 2026-10-27T23:26:15+05:30
    "1793123776": 768,
    "1793123777": 896,
    "1793123778": 896,
    "1793123779": 768,
    "1793123780": 832           // … 17643 total
  }
}
```

## Field definitions

| Field | Example | Unit | Timestamp | Exact definition | Confidence |
|---|---|---|---|---|---|
| `records[k].date` | `2026-10-28T00:00:00` | – | Midnight in band local time, **no UTC offset** | Day the record covers. The key `k` is `"<metric>\|<date>"`. | HW-verified |
| `records["2\|…"].samples[i]` | `85` | bpm | `date + i × 30 s`, band local time | Heart rate computed by the band for each of the 2880 30-second slots in the day. `0` = no reading (`0xFF` on the wire). How the band averages within a slot, and whether the time marks the slot's start or middle, is **not documented**. | HW-verified layout |
| `records["2\|…"].resting_hr` | – | bpm | per day | Resting HR computed by the band. Present only if the band sends it; this capture didn't. | HW-verified field |
| `records["27\|…"].samples[i]` | *no capture* | labelled "ms" | `date + i × 30 s` | **Metric 27 `Sleep_HRV_DATA`**: 2880 × `u8` per day, the only HRV value NoiseFit reads. **Which statistic it is (RMSSD, SDNN or a vendor index) and what window it covers are unknown.** We have no hardware capture of it, so this sample shows no value. | APK-confirmed only |
| `files[name].start` / `.end` | `1793114958000` | Unix ms | see "Timestamps" | Time span covered by the pushed RRI file (`4097`). `end` comes from the file name. `start = end − slots × 1000`. | HW-verified |
| `beats[s]` | `768` | ms | key `s` = Unix **seconds** of a 1-second slot | **R-R interval reported for that 1-second slot**, decoded from the RRI file (`u16 LE`, 1 slot/s). Slots marked "no beat" (`0` / `0xFFFF`) are dropped. **Nothing else is filtered**: this file still has 435 values < 300 ms and 768 values > 2000 ms. | HW-verified layout |

### What `beats` is not

It is **not** a beat-to-beat RR series. There is one value per second, so a beat longer than 1 s repeats in the next slot, and a second containing two beats keeps only one of them. Values are mostly whole multiples of **64 ms** on firmware 1.4.4 (768, 832, 896…; 1492 of 17643 aren't). Overnight there are long gaps; this file has 9 gaps over 10 min, the first one from 23:33 to 03:38.

## HRV: the three values you might get

| Source | Where it lives | Statistic | Unit | Comparable to |
|---|---|---|---|---|
| Band metric 27 | `records["27\|…"].samples` | **Unknown** (vendor) | labelled ms | Not to anything yet. Don't map it to RMSSD or SDNN until it's verified. |
| Raw RR slots | `beats` | Not HRV: input data | ms | Raw input, not a finished HRV value |
| SDK estimate | `nightVitals(...).hrv` in [`analytics.ts`](../sdk/typescript/src/analytics.ts), **not** in the testing-app export | **RMSSD** | ms | Same statistic as Health Connect `HeartRateVariabilityRmssdRecord`. **Not** the same as Apple Health `HKQuantityTypeIdentifierHeartRateVariabilitySDNN` (SDNN). |

How the SDK estimate is computed (see [`ALGORITHMS.md` §6.1](./ALGORITHMS.md)):

1. Collapse repeated identical slot values.
2. Keep RR values in 300–2000 ms that are within ±20% of the local 5-beat median.
3. Compute RMSSD per 300 s window, requiring at least 29 valid differences.
4. The nightly value is the **median** of window RMSSDs between falling asleep and waking.

From this file, the first windows give 109.2, 111.2 (23:26, 23:31), then 126.1, 123.3, 144.1, 139.8 ms (from 03:36). These numbers are high for overnight RMSSD. The 64 ms quantization and 1 Hz slots very likely inflate them, so treat them as estimates.

> **Caveat in the SDK today:** if metric 27 is present, `nightVitals().hrv` returns `{ value: mean(metric 27), source: 'band sleep HRV' }` with **no `unit` field**. Only the RRI fallback is labelled `'ms RMSSD'`. Before storing the value, check `source`.

## Timestamps

- The band stores times in **its local time with no time zone**. The band's local time is the phone's time when the clock was last set.
- `records[*].date` is kept as a string without an offset.
- `files` / `beats` epochs are computed by reading the file name's local time **in the time zone of the browser that ran the sync**. If you sync the same file in a different time zone, every epoch shifts by the difference.
