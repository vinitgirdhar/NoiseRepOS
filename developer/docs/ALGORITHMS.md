# Noise REP Band — Core Algorithms Specification (Language-Agnostic)

This document specifies **every algorithm and formula** needed to implement Noise REP Band BLE communication and health analytics in any language (Kotlin/Android, Dart/Flutter, C++, Rust, Go, etc.) without copying platform-specific SDK code.

All algorithms below are verified against real `Noise_REP` hardware captures (`developer/tests/fixtures/*.bin`).

---

## 1. Chunked BLE Framing & Reassembly Algorithm

The band **rejects unchunked GATT writes**. Every command (App -> Band) and reply/push (Band -> App) uses little-endian 16-bit sequence headers.

### 1.1 Determine Chunk Size Dynamically
```text
ATT_WRITE_CAP = platformMaxWriteLengthWithoutResponse()   // e.g. MTU - 3
CHUNK_PAYLOAD = min(242, max(18, ATT_WRITE_CAP - 2))       // Default vendor payload = 242 B (244 B frame)
```
*(Critical on Android: default ATT MTU is `23` unless you call `requestMtu(247)`, which yields `244` ATT write bytes -> `242` payload bytes).*

### 1.2 Send Algorithm (App -> Band on Characteristic `16186f02`)
Acquire a **command mutex** (`sendLock`) so only one multi-packet transfer executes at a time:
```text
function SEND_PAYLOAD(payload: bytes):
    n = max(1, ceil(len(payload) / CHUNK_PAYLOAD))
    frames = []
    for i in 0 .. n-1:
        seq = i + 1                                  // 1-based sequence number
        slice = payload[i * CHUNK_PAYLOAD : (i+1) * CHUNK_PAYLOAD]
        frames[i] = [seq & 0xFF, (seq >> 8) & 0xFF] + slice

    startHeader = [0x00, 0x00, 0x00, 0x00, n & 0xFF, (n >> 8) & 0xFF]
    clearStartAckSignal()
    SERIAL_GATT_WRITE(char=16186f02, data=startHeader)

    status = AWAIT_CONTROL_ACK(timeout = 6000 ms)    // Wait for notify with seq=0, kind=1
    if status == 0x02 (NACK): throw TransferRejected
    // If band sends status == 0x05 with u16 LE s: re-transmit frames[s - 1]

    for frame in frames:
        SERIAL_GATT_WRITE(char=16186f02, data=frame)
```

### 1.3 Receive & Reassembly Algorithm (Band -> App on `16186f01` / `16186f02` / `16186f03`)
Band chunks may arrive **out of order** (e.g., `seq = 2` before `seq = 1`). Maintain one buffer map `streams[charUuid]`:
```text
function ON_GATT_NOTIFY(charUuid, data):
    if len(data) < 3: return
    seq = data[0] | (data[1] << 8)

    if seq == 0:
        kind = data[2]
        if kind == 0x00:                             // Band starts an incoming transfer
            expectedN = (len(data) >= 6) ? (data[4] | (data[5] << 8)) : 0
            streams[charUuid] = { n: expectedN, parts: emptyMap() }
            async SERIAL_GATT_WRITE(char=charUuid, data=[0x00, 0x00, 0x01, 0x01]) // ACK_START
        else if kind == 0x01 and len(data) >= 4:     // ACK for our outgoing transfer
            st = data[3]
            if st == 0x01: signalStartAckOk()
            if st == 0x02: signalStartNack()
            if st == 0x05 and len(data) >= 6:
                resendSeq = data[4] | (data[5] << 8)
                async resendFrame(resendSeq)
        return

    stream = streams.get(charUuid)
    if stream == null: return
    stream.parts[seq] = data[2:]                     // Strip 2-byte seq header

    if stream.n > 0 and len(stream.parts) >= stream.n:
        streams.remove(charUuid)
        payload = concat(stream.parts[k] for k sorted ascending 1..n)
        async SERIAL_GATT_WRITE(char=charUuid, data=[0x00, 0x00, 0x01, 0x00])     // ACK_END
        DISPATCH_MESSAGE(payload)
```
- **`16186f03` Binary Record Framing:** When `charUuid == 16186f03`, strip `[totalBlocks u16 LE, blockIdx u16 LE]` (`bytes[0..3]`) from the reassembled payload and route to the workout binary record decoder (`decodeSportDetail6f03`) instead of Protobuf `SEWear`.
**Invariant:** Every BLE operation (CCCD descriptor writes, command chunks, `ACK_START`, `ACK_END`) **MUST** pass through one serialized FIFO GATT write queue (`SERIAL_GATT_WRITE`). Concurrent GATT operations will be dropped by OS BLE stacks (especially Android).

---

## 2. Protobuf 2 Wire Codec Algorithm (No Schema Compiler Needed)

Messages use standard Protobuf 2 wire format (`tag = (field_number << 3) | wire_type`):
- `wire_type = 0` → unsigned base-128 **Varint** (**MUST use 64-bit arithmetic**; epoch timestamps exceed 32-bit signed integers!).
- `wire_type = 2` → Length-delimited (`varint length` followed by raw bytes / UTF-8 string / nested message).
- `wire_type = 5` → 4-byte little-endian fixed (`float32` / `fixed32`).
- `wire_type = 1` → 8-byte little-endian fixed (`double` / `fixed64`).

### ZigZag Encoding (for signed `sint32` timezone offsets in `SET_SYSTEM_TIME = 48`):
```text
zigzagEncode32(n):
    return (n << 1) ^ (n >> 31)   // unsigned 32-bit
    // In arbitrary-precision math: n >= 0 ? n * 2 : (-n * 2) - 1
```

### Series Body Lookup Rule
In `SEWear` type `113`/`115` replies, the nested sub-field number inside `field 9` (`SEFitness`) varies per metric ID (`4, 6, 8, 12, 14, 15, 18, 20, 21, 22, 23, 25, 26, 27, 30, 31, 32`). Iterate over all `wire_type == 2` children of `field 9`, check child field `1` (`SEFitnessTypeId`), and select the first child containing `{ f1: SETime bytes, f2: metric_id }`.

---

## 3. Keep-Alive, Live Stream & Exclusive Sync State Machine

1. **Maintain Link:** Every `10 seconds`, if no exclusive operation is active:
   - If live mode ON → send `164 START` (`08 a4 01 62 02 18 00`).
   - Else → send `420 GET_RING_WEAR_STATUS` (`08 a4 03`).
   - Count silent 10 s poll windows (`silentPolls`). If `silentPolls >= 3` (`30 s` total silence), tear down GATT and reconnect with exponential backoff (`1s, 2s, 4s ... max 30s`).
2. **Exclusive Historical Sync Choreography:**
   ```text
   function SYNC_HISTORY():
       LOCK_EXCLUSIVE()
       if liveEnabled:
           SEND_PAYLOAD(164 STOP)                     // 08 a4 01 62 02 18 01
       SLEEP(1500 ms) and DISCARD buffered 165 packets

       SEND_AND_WAIT(32 GET_DEVICE_INFO, replyType=32)
       index = SEND_AND_WAIT(112 GET_FITNESS_TYPE_ID_LIST, replyType=112)

       if index is empty:
           todo = [(todayMidnight, m) for m in [2,4,8,14,18,19,17,0,21,22,23,26,27,25,11,12]]
       else:
           todo = index.records
       // Sleep (15), Naps (16), Auto Workouts (20) are often omitted from index 112:
       for uniqueDay in todo:
           append missing (uniqueDay, m) for m in [15, 16, 20]

       for (day, metricId) in todo:
           reply = SEND_AND_WAIT(113 REQUEST_FITNESS_TYPE_ID(day, metricId), match type=113)
           if reply decoded fitness record:
               PERSIST_LOCALLY(reply)
               // ONLY if replacing NoiseFit completely and local commit succeeded:
               // SEND_AND_WAIT(115 CONFIRM_FITNESS_TYPE_ID(day, metricId))  <-- DESTRUCTIVE!

       SEND_AND_WAIT(123, replyType=123)              // Triggers pushed files (see safety doc)
       SEND_AND_WAIT(117, replyType=117)              // Workout IDs + triggers 4097 file stream

       deadline = now + 180_000 ms
       while now < deadline:
           pkt = RECV(timeout = min(12_000 ms, deadline - now))
           if timeout: break                          // Quiet -> all files finished
           if pkt.type == 4097: collectFileChunk(pkt)

       assembleAndDecodeFiles(collectedChunks)
       if liveEnabled: SEND_PAYLOAD(164 START)
       UNLOCK_EXCLUSIVE()
   ```

---

## 4. Metric Decoding Algorithms

### 4.1 Daily Activity (`metric = 0`, `SEDailyData`)
Hourly arrays are **big-endian `uint16`** (up to 24 elements = 48 bytes):
- `steps`: body `f3` array; scalar total = `f9` (if integer present, else sum(`f3`))
- `distance_m`: body `f5` array; total = sum(`f5`)
- `calories` (total): body `f7` array; scalar total = `f10` (else sum(`f7`))
- `active_calories` (sport): body `f15` array; scalar total = `f13` (else sum(`f15`))

### 4.2 Continuous Sample Arrays (`metrics 2, 4, 8, 11, 12, 14, 18, 19, 21, 22, 23, 27`)
- Extract byte slice from body field specified in `ARRAY_LAYOUT` (`big-endian` `u8` or `u16`).
- All-ones sentinel (`0xFF` for `u8`, `0xFFFF` for `u16`) **MUST** map to `0` (`no reading`). **Exclude `0` (and `255`) from averages/mins/maxes.**
- **Cadence calculation (critical):** `interval_s = 86400 / len(samples)` (e.g., `2880` samples = `30 s`, `288` = `300 s`, `96` = `900 s`, `24` = `3600 s`). Never trust body `f2` directly for units.
- **Active Minutes (from metric `14`):** `active_minutes_total = 5 * count(val in {1, 2, 3})`. (Or per-hour by slicing every `12` five-minute slots).
- **Band Resting HR (`metric = 2`):** Read optional scalar `body.f6` if `> 0`.

### 4.3 GoMore Sleep (`metric = 15`), Naps (`16`), Health Score (`17`), Auto Workouts (`20`)
- **`metric = 15`**: Requires `f2 != 0`, `f3 (entry epoch s) > 0`, `f4 (wake epoch s) > 0`. Divide `f5` (total), `f6` (in-bed), `f7` (latency), `f10` (awake), `f11` (light), `f12` (deep), `f13` (REM) by **`60`** (wire unit is **seconds**). Score = `f9`, efficiency = `f8`. Stages list `f14 -> repeated f1`: `{ f1: start epoch s, f3: stage (0=awake, 1=light, 2=deep, 3=rem) }`.

### 4.4 Live Multi-Workout Mode (`355` / `356` / `363` / `117`→`119`→`6f03`)
1. **Control State Machine (`355`):**
   - Encode `SEWear { f1: 355, f8: { f10: SERingSportStatusData { f1: 0, f2: 0, f3: 0, f4: status (1=START, 2=PAUSE, 3=RESUME, 4=END), f5: 0, f6: sportType, f7: epochSec, f8: 0 } } }`.
   - Read band reply `f8.f10`: verify `f5 == 0` (`SPORT_STARTSTATUS_NONE`; non-zero means rejected due to low battery, unwear, charging, or already sporting). `f2` (`is_sport_ing`) is `true` while active/paused, `false` after `END`, and `f8` holds accumulated active seconds.
2. **Real-Time Workout Stream (`363` on `16186f01`):**
   - Every ~`2 s` while active (silent while paused), decode `SEWear.id == 363` → `f8.f5`:
     `heart_rate (f1)`, `calories (f2)`, `steps (f3)`, `distance_m (f4)`, `timestamp (f5)`, `sport_level (f6)`, `hr_zone_1..5 (f7..f11)`.
3. **Post-Workout `6f03` Binary Summary & Point Trace (`117` → `119`):**
   - After `END`, send `117` (`08 75`) → split `f9.f3` into 7-byte IDs `[ts u32 LE][tz i8][ver u8][flags u8]`.
   - To read full workout summary without deleting NoiseFit's queue, send `119` with `f9.f3 = concatenated 7-byte IDs` (skip `121 CONFIRM` unless replacing NoiseFit!).
   - For each `16186f03` notification block (`bytes[4..]`), verify `IEEE_CRC32(rec[:-4]) == u32_LE(rec[-4:])`:
     - If `(id[6] & 0x0F) == 0x09` (report): read `start_ts (u32@13)`, `end_ts (u32@17)`, `duration_s (u32@21)`, `distance_m (u32@25)`, `kcal (u32@29)`, `steps (u32@43)`, `max_cadence (u16@47)`, `avg_hr (u8@49)`, `max_hr (u8@50)`, `min_hr (u8@51)`, `fat_burn_s (u32@92)`, `warm_up_s (u32@96)`, `avg_pace (u32@100)`, `avg_cadence (u32@108)`.
     - If `(id[6] & 0x0F) == 0x08` (points): iterate `[u32 LE cnt][u32 LE segStartTs]` starting at offset `10`, consuming `cnt × 3 B` per segment where byte `[2]` = 1 Hz HR bpm.

---

## 5. Pushed `4097` RRI File Assembly & Decoding Algorithm

1. **Group by `name`** (strip trailing `\0` and whitespace).
2. **Sort within group:** rank by `flag`: `0` (first) < `1` (middle, preserve arrival order) < `2` (last). Complete iff `parts[0].flag == 0 && parts[-1].flag == 2`.
3. **Optional 7-byte header guard:** If `len >= 7`, check `ts = u32_LE[0..4]`, `tz = u8[4]`, `ver = u8[5]`. Skip 8 bytes *only* if `946684800 <= ts <= 4102444800` and `tz <= 96` and `ver <= 32`. *(Observed Noise REP RRI files start with zeroes -> `offset = 0`).*
4. **Parse window end time from filename:** Match `^(\d{4})-(\d{1,2})-(\d{1,2})[-_](\d{2})(\d{2})`. This timestamp is the **END** of the buffer in local band wall-clock time:
   ```text
   totalSlots = (len(data) - offset) / 2
   startMs    = nameEndMs - (totalSlots * 1000)
   for i in 0 .. totalSlots - 1:
       rrMs = data[offset + 2*i] | (data[offset + 2*i + 1] << 8)   // uint16 little-endian
       if rrMs != 0x0000 and rrMs != 0xFFFF:
           emit [startMs + i * 1000, rrMs]
   ```

---

## 6. Derived Health Analytics Formulas (Optional App-Side Layer)

If implementing Readiness, Strain, or fallback HRV/Sleep when native metrics are unavailable:

### 6.1 HRV (RMSSD with Malik Ectopic Filter)
1. Collapse consecutive **identical** RR values (1-second slots repeat beats longer than `1000 ms`).
2. Keep only `300 <= rr <= 2000` ms within **±20% of local 5-beat median** (`[i-2..i+2]`). Rejected slots become `null` holes.
3. Group into 5-minute (`300 s`) windows; compute adjacent differences ONLY where **both** `clean[i-1]` and `clean[i]` are non-null:
   $$\text{RMSSD} = \sqrt{\text{mean}(\Delta \text{RR}^2)} \quad (\text{require } \ge 29 \text{ valid diffs})$$
4. Nightly HRV = median of valid 5-minute window RMSSDs in `[fell_asleep, woke_up]`.

### 6.2 Nightly Resting Heart Rate (RHR)
Prefer native `body.f6` from metric `2`. Fallback: bin valid sleep-window HR samples (`25 <= bpm < 255`) into 5-minute windows, require `>= 5` readings per bin, take the **minimum bin mean**.

### 6.3 Daily Strain (Tanaka HRmax + Edwards TRIMP)
1. $\text{HR}_{\max} = \max\left(\text{age} ? 208 - 0.7 \times \text{age} : 190,\; P_{99.5}(\text{last 30d HR if } n \ge 1000)\right)$.
2. Five intensity zones (`[50%, 60%, 70%, 80%, 90%]` of $\text{HR}_{\max}$); minutes in each zone weighted by `1..5`:
   $$\text{TRIMP} = \sum_{z=1}^{5} z \cdot \text{minutes}_z, \qquad \text{Strain (0–100)} = 100 \left(1 - e^{-\text{TRIMP}/150}\right)$$

### 6.4 Nightly Recovery (0–100 Z-Score Model)
Requires **at least 4 baseline nights** in the trailing 30 nights (return `null` while calibrating):
- $z_{\text{HRV}} = \frac{\text{HRV} - \mu_{\text{HRV}}}{\max(\sigma_{\text{HRV}}, 5)}$ (weight `0.50`)
- $z_{\text{RHR}} = -\frac{\text{RHR} - \mu_{\text{RHR}}}{\max(\sigma_{\text{RHR}}, 2)}$ (weight `0.25`, inverted: lower RHR is better)
- $z_{\text{Sleep}} = \frac{\text{sleepScore} - 75}{12}$ (weight `0.25`)
- Weighted average $\bar{z}$ over available components $\rightarrow$ $\text{Recovery} = 100 \cdot \Phi\!\left(\bar{z} + 0.25\right)$ where $\Phi(x) = \frac{1}{2}\left(1 + \text{erf}\left(\frac{x}{\sqrt{2}}\right)\right)$.
