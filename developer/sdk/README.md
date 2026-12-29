# Noise REP SDK

Talk to a Noise REP / Luna band (Model R1) from your own app over Bluetooth LE.

This is a **Bluetooth SDK**: your code runs on a phone, browser or computer. It cannot run code on
the band itself; that needs the vendor's firmware source, toolchain and signing keys.

| Platform | Folder | Install |
|---|---|---|
| Web, React Native, Node (TypeScript) | [`typescript/`](./typescript) | `npm install https://noiserep-os.vercel.app/sdk/noiserep-ble-sdk-1.1.0.tgz` |
| Desktop (Python 3.10+) | [`python/`](./python) | `pip install "git+https://github.com/vinitgirdhar/NoiseRepOS#subdirectory=developer/sdk/python"` |
| iOS / macOS (Swift) | [`ios-swift/`](./ios-swift) | Xcode: File > Add Package Dependencies > Add Local, pick this folder |

## Quickstart

```ts
import { NoiseRepClient, WebBluetoothAdapter } from '@noiserep/ble-sdk';

const client = new NoiseRepClient(new WebBluetoothAdapter(), {
  onLive: (s) => console.log(s.heart_rate, s.steps, s.battery),
});
await client.connect();
await client.setLive(true);
const data = await client.sync(); // sleep, steps, HR, SpO2, HRV, naps, workouts, RRI files
await client.buzz('medium');
```

```bash
noiserep sync --out band.json
noiserep buzz --level hard
```

```swift
let band = NoiseRepManager()
band.connect()
let data = try await band.syncHistory()
try await band.buzz(.light)
```

## Buzz

| | TypeScript | Python | Swift | Tested on |
|---|---|---|---|---|
| Buzz once | `buzz('light' \| 'medium' \| 'hard')` | `buzz(transport, "hard")` | `buzz(.hard)` | Band log of the official app |
| Read strength | `getVibration()` | `get_vibration(transport)` | `getVibration()` | Real band |
| Save strength, or `off` | `setVibration(level)` | `request(transport, cmd_set_vibration(level))` | `setVibration(level)` | Band log of the official app |
| Find my band | `findBand()` | `find_band(transport)` | `findBand()` | Not yet |
| Duration | `getVibrationTime()` / `setVibrationTime(n)` | - | `getVibrationTime()` / `setVibrationTime(n)` | Not yet |

The band has one strength setting and buzzes when it is set, so `buzz('hard')` also saves `hard`.

## Safety

The band deletes data when it is told to. Every SDK refuses such commands before a byte is sent:

- `115`, `121`, `123` erase records. `48` changes the clock. `23` / `28` unbind. `144` starts a firmware update.
- An app that replaces NoiseFit can unlock single commands with `allowCommands`, after it has saved
  the data itself.
- Unlocking is not enough for the erase commands. Your app must also pass `confirmErase`: the SDK
  hands it a warning, you show it to the wearer, and only an explicit `true` lets the command out.
  Commands that clear the whole band ask every time. `115` / `121` ask once per connection.

```ts
const client = new NoiseRepClient(adapter, {
  allowCommands: [CMD.CONFIRM_FITNESS_TYPE_ID],
  confirmErase: (warning) => window.confirm(warning), // "All data on this band will be permanently deleted…"
});
```

  Python: `confirm_erase=`, Swift: `confirmErase:`.
- The band talks to one app at a time. Disconnect before opening NoiseFit.

Changed the TypeScript source? Run `npm install && npm run site` in `typescript/`: it rebuilds the package
and the browser bundle that the [SDK page](https://noiserep-os.vercel.app/sdk/) serves.

License: [MIT](../../LICENSE).

Protocol details: [`../docs/`](../docs). Tests: `node --test developer/tests/run_tests.mjs` and
`python developer/tests/verify_python.py`.
