# Integration Guide (iPhone / iOS, TypeScript / Web, Python & Custom Implementations)

Follow the guide matching your stack. If you are building your own native transport in another language (such as Android/Kotlin, Flutter/Dart, or C++), use [`ALGORITHMS.md`](./ALGORITHMS.md) + [`PROTOCOL_SPEC.md`](./PROTOCOL_SPEC.md) + [`BLE_STRATEGY.md`](./BLE_STRATEGY.md) to implement the protocol cleanly from scratch.

---

## 1. iOS / iPhone App Integration (Swift / CoreBluetooth)

Location: [`developer/sdk/ios-swift/`](../sdk/ios-swift/)

### Step 1: Add Package & iOS Info.plist Permissions
1. Add [`sdk/ios-swift`](../sdk/ios-swift/) as a local Swift Package (`Package.swift`) in Xcode (**File → Add Package Dependencies → Add Local...**), OR drag `Sources/NoiseRepBLE/*.swift` directly into your app target.
2. Add Bluetooth + Background Central keys to `Info.plist`:
   ```xml
   <key>NSBluetoothAlwaysUsageDescription</key>
   <string>Connects to your Noise REP fitness band to sync heart rate, sleep, and activity data.</string>
   <key>UIBackgroundModes</key>
   <array>
     <string>bluetooth-central</string>
   </array>
   ```

### Step 2: Connect, Stream Live & Sync History on iPhone
```swift
import NoiseRepBLE

@MainActor
final class BandViewModel: ObservableObject {
    private let manager = NoiseRepManager(
        restoreIdentifier: "com.yourcompany.app.noiserep"
    )

    func start() async {
        // 1. Live telemetry updates
        manager.onLiveSample = { sample in
            print("HR: \(sample.heartRate ?? 0) bpm | Steps: \(sample.steps ?? 0) | Batt: \(sample.battery ?? 0)%")
        }

        // 2. Restore saved peripheral UUID first, or scan for Noise_REP_*
        manager.connect()

        // 3. Optional: Sync iPhone RTC clock if band clock was reset (2002-03-01)
        // Changes the band, so create the manager with allowCommands: [.setSystemTime] first.
        // try? await manager.syncClockNow()

        // 4. Turn on live push (164 START -> 165 reports)
        try? await manager.setLiveEnabled(true)

        // 5. Optional: Multi-workout high-rate sensor mode (355 START -> 363 stream every ~2s)
        manager.onWorkoutSample = { wo in
            print("Workout HR: \(wo.heartRate) bpm | Steps: \(wo.steps ?? 0) | Kcal: \(wo.calories)")
        }
        // try? await manager.startWorkout(sportType: NoiseRepSportType.strengthTraining)
        // ... later: try? await manager.pauseWorkout(sportType: .strengthTraining)
        // ... later: try? await manager.resumeWorkout(sportType: .strengthTraining)
        // ... finish: try? await manager.stopWorkout(sportType: .strengthTraining)

        // 6. Trigger read-only full history sync (stops live safely, drains 1.5s, syncs, resumes live)
        do {
            let result = try await manager.syncHistory()
            print("Synced \(result.records.count) records, files: \(result.files.count)")
        } catch {
            print("Sync error: \(error)")
        }
    }
}
```

### How `NoiseRepManager` Communicates With Your iPhone
- **No Bonding Dialog:** Connects in cleartext LE without prompting an iOS PIN popup.
- **UUID Restoration:** Saves `peripheral.identifier` in `UserDefaults` and passes `CBCentralManagerOptionRestoreIdentifierKey` so iOS wakes your app cleanly when the band reconnects or sends background data.
- **MTU-Aware Chunking:** Uses `peripheral.maximumWriteValueLength(for: .withoutResponse)` capped at `242` bytes payload per frame.
- **Single-Flight Serial Queue:** Queues all outgoing command chunks and incoming transfer ACKs (`00 00 01 01` / `00 00 01 00`) sequentially back on `6f01` / `6f02` / `6f03`.

---

## 2. TypeScript / React Native / Web App Integration

Location: [`developer/sdk/typescript/`](../sdk/typescript/)

### Web Bluetooth (Chrome / Edge Desktop, Android Chrome, iPhone Safari BEACIO)
```ts
import { NoiseRepClient, SPORT_TYPES, WebBluetoothAdapter } from '@noiserep/ble-sdk'; // install: ../sdk/README.md

const adapter = new WebBluetoothAdapter();
const client = new NoiseRepClient(adapter, {
  onStatus: (status) => console.log('Band state:', status),
  onLive: (live) => console.log('Live HR:', live.heartRate, 'Battery:', live.battery),
  onWorkout: (sample) => console.log('Workout HR:', sample.heart_rate, 'Steps:', sample.steps, 'Kcal:', sample.calories),
  onLog: (line) => console.debug(line),
});

await client.connect();        // Prompts Noise_REP_* picker
await client.setLive(true);    // Streams SEBasicData live pushes + 10s keep-alive
// Or run multi-workout high-rate PPG mode (355 START/PAUSE/RESUME/STOP -> 363 stream):
await client.startWorkout(SPORT_TYPES.OUTSIDE_RUN);
// await client.pauseWorkout(SPORT_TYPES.OUTSIDE_RUN);
// await client.resumeWorkout(SPORT_TYPES.OUTSIDE_RUN);
const endStatus = await client.stopWorkout(SPORT_TYPES.OUTSIDE_RUN);
await client.buzz('medium');    // One buzz: light | medium | hard (also saved as the band's strength)
const data = await client.sync(); // Safely pauses live, drains, syncs records + RRI files, resumes live
```

### Custom BLE Adapter (`react-native-ble-plx` / Expo)
Implement the 4-method `BleTransportAdapter` interface (`src/transport.ts`, with a complete reference template in `src/adapters/react-native-ble-plx.ts`). All chunk framing, ACK handling, protobuf encoding/decoding, live state arbitration, and HRV/Sleep/Strain analytics run automatically on top of your transport.

---

## 3. Building Your Own Native Integration (Android / Flutter / C++)

If you are implementing your own BLE transport in another language or framework:
1. Read **[BLE_STRATEGY.md](./BLE_STRATEGY.md)** for discovery (`Noise_REP_*`, `0xFE78`), ATT MTU (`requestMtu(247)` on Android), sequential `0x2902` CCCD enablement on `6f01`–`6f03`, and single-flight GATT write serialization.
2. Read **[ALGORITHMS.md](./ALGORITHMS.md)** for copy-ready pseudocode covering:
   - Chunk TX/RX framing & out-of-order reassembly
   - 64-bit safe Protobuf wire encoder/decoder + series body lookup
   - Live vs History mutual exclusion + `117`/`4097` file transfer loop
   - RRI 1 Hz slot decoding (`start = end - slots * 1000`) & physiological RMSSD/TRIMP/Recovery formulas
3. Cross-check your implementation against the real hardware capture `.bin` fixtures in `developer/tests/fixtures/`!

---

## 4. Python Validation & Desktop Debugging

Location: [`developer/sdk/python/noiserep_client.py`](../sdk/python/noiserep_client.py)

Requires Python 3.10+ and `bleak`:
```bash
pip install bleak
python developer/sdk/python/noiserep_client.py sync --out sync_out.json
python developer/sdk/python/noiserep_client.py live --duration 60
python developer/sdk/python/noiserep_client.py buzz --level hard
```

---

## 5. Troubleshooting Checklist

| Symptom | Root Cause | Fix |
|---|---|---|
| Band not found during scan | Band still connected to NoiseFit (single-central limit) | Force-stop NoiseFit app, or toggle BT off/on on the competing phone |
| Service `16186f00` not found | Used SIG base `00805f` instead of `00807f` | Use `16186f00-0000-1000-8000-00807f9b34fb` |
| Commands time out waiting for `ACK_START` | Missing notify on `6f02` or unchunked write | Enable Notify sequentially on `6f01`, `6f02`, `6f03`; send 6-byte Start Frame `[00 00 00 00 nLo nHi]` first |
| Writes truncated at 20 bytes (custom Android stack) | ATT MTU still at default `23` | Request ATT MTU `247` after connect and clamp payload to `min(242, mtu - 5)` |
| Record dates show `2002-03-01` | Freshly unpaired band hasn't had RTC synced | Send `48 SET_SYSTEM_TIME` once (if building a full companion app) |
| Metric `15` (Sleep) is empty | NoiseFit synced earlier and sent `115 CONFIRM` | Sync your app in the morning **before** opening NoiseFit (and avoid `115` in passive readers) |
