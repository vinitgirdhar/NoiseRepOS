# Noise REP band: initial hardware notes (superseded by `developer/docs/`)

> **Note:** These are the original hardware notes written for the reference [`testing-app/`](./).  
> For the complete, up-to-date protocol specification — including **multi-workout mode (`355` / `363` / `6f03`)**, recovered `.proto` schemas, and iOS/TypeScript/Python SDKs — see **[`../developer/docs/`](../developer/docs/)** and **[`../tests/fixtures/workout/`](../tests/fixtures/workout/)**.

Sources: your band (firmware 1.4.4, model R1), captures from 2026-12-01, and the
vendor protobuf schema recovered from the NoiseFit APK
([`developer/proto/Wear.proto`](../developer/proto/Wear.proto) and friends).
Replies below were decoded with that schema, so field names are the vendor's.

## Link

- GATT service `16186f00-0000-1000-8000-00807f9b34fb`; `…6f01` replies (notify),
  `…6f02` commands (write), `…6f03` activity data (notify).
- No pairing, no auth. One phone app at a time: force-stop NoiseFit first.
- Every message is chunked: start frame `00 00 00 00 <n u16>`, chunks `<idx u16> + bytes`,
  acks `00 00 01 01` (start) / `00 00 01 00` (end) / `00 00 01 02` (NACK).
- Messages are protobuf `SEWear { id = 1; <payload oneof> }`. Replies echo `id`;
  `error_code` (field 100) carries `NO_ERROR` / `NOT_SUPPORT`.
- Connection stays up indefinitely with a 10 s `GET_RING_WEAR_STATUS` (420) poll:
  3+ minutes, zero drops (2026-12-01). iPhone still suspends a backgrounded page.

## Live data

`PHONE_SEND_BASIC_DATA_REPORT` (164) with `basic_data_mode` START (`08 a4 01 62 02 18 00`)
makes the band send `REPORT_BASIC_DATA` (165 → `SEBasicData`) immediately and again
whenever a value changes (seen every ~0.5–10 s while walking). STOP = `… 18 01`.
Fields: steps, calories, distance, heart_rate, blood_oxygen, pressure (stress),
battery {capacity, charge_status}, sleep_duration, today_sport_calorie_data,
hourly arrays steps/distance/calorie/oura_calorie/sport_calorie (24 × u16 BE).
Live HR during a walk went 79 → 119 bpm in ~90 s.

## Band settings (probe, 2026-12-01)

| GET | Answer |
|---|---|
| 72 GoMore all-day sleep | **switch ON** |
| 780 sleep config | auto detection ON, long sleep window 20:00–08:00, min nap 15 min, max gap 120 min |
| 779 sleep state | not sleeping now |
| 320 GoMore auto workout | ON, active after 5 min |
| 774 auto detection | walk/run/cycling/elliptical/rowing start+end after 5 min, ratio threshold 80 |
| 214 heart rate monitor | AUTO |
| 768 measure frequency | HR, breathing, temp, RRI, HRV, SpO2 all level 1, awake and asleep |
| 752 / 755 SpO2 / HRV alerts | off (threshold 90) |
| 356 ring sport status | no workout running, none unsynced |
| 110 auto sport list | empty |
| 33 battery | 58 %, not charging |
| 420 wear | worn |
| 232 vibration | level 3 |
| 34, 70, 422, 498, 730 | NOT_SUPPORT on this band |

## History records

Data index (112) lists `(day, metric)` records the band still holds. A record stays
until someone sends `CONFIRM_FITNESS_TYPE_ID` (115); this app never does. **NoiseFit
confirms after its sync, and the band then deletes the record.**

Sleep tracking is on, yet no sleep record (metric 15) and `sleep_duration = 0` were
returned the morning NoiseFit had already synced. Most likely NoiseFit took and
confirmed last night's sleep. To verify: next morning, sync with this app **before**
opening NoiseFit.

## Pushed files

The band pushes `FILE_INFO_UPDATE` (4097) RRI files after a sync, ~13–25 chunks of
7200 bytes sharing one name (flag 0 first, 1 middle, 2 last). u16 LE R-R ms per
one-second slot, 0 / 0xFFFF = no beat; the name stamps the window's end. Beats come
in bursts with multi-hour gaps at night.

## Not yet observed

- Workout stream: `WEAR_SPORT_DATA` (99) / `RING_WEAR_SPORT_DATA` (363) expected
  while a workout runs on the band.
- Raw sensor streams exist in the schema (triaxial 4107/4108, heart-rate raw
  4099/4100, HR switch 4098); they are switches (writes) and are not used.

## Never send

Restart (24), shutdown (26), unbind (23/28), OTA (144), factory, any SET_*, confirm (115 / 121),
delete synced data (123). `Band.sendNow` in `noise.js` refuses everything outside `READ_ONLY`.
