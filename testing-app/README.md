# NoiseRep & Luna BLE Developer Testing App (Web Bluetooth PWA)

This folder contains the **zero-dependency Web Bluetooth developer testing app / PWA** for **Noise REP Band** and **Luna Band** (`Model R1`, firmware `1.4.4`) — both share identical hardware and the exact same BLE GATT / `SEWear` protocol.

It removes all consumer fitness-app UI and focuses solely on:
1. **Connecting directly via BLE** (`Noise_REP_*`, `Luna*`, `LUNA*`) as a website, installed PWA, or Android Chrome web app (and reconnecting automatically when permitted via `navigator.bluetooth.getDevices`).
2. **Showing the live BLE protocol pipeline** (`Discover` → `GATT` → `16186f00` → `6f01/6f02/6f03 Notify` → `Chunked SEWear Sync`) so developers can see exactly how the protocol connects to the band.
3. **Displaying all pulled band data in two formats** (`Simple` / `Combined` / `Technical`):
   - **Visual Format:** Human-readable cards, 24h step bar chart, 24h HR line chart, GoMore sleep stage hypnogram, SpO2 / Skin Temp / Stress / Body Battery / Resp Rate / Sleep HRV sparklines, auto workouts, and RRI files.
   - **Short Technical Format:** Concise protocol endpoint summary, per-command metric ledger, RRI file summary, short live TX/RX frame feed, plus JSON / raw hex capture exports.

> **Looking to integrate into your own native app (iOS / Android / React Native / Python)?**  
> Start at the root **[Integration Guide (`../README.md`)](../README.md)** and **[Developer Kit (`../developer/`)](../developer/README.md)**.

## Running Locally

Serve the `testing-app/` directory over any static HTTP server (HTTPS is required outside `localhost` for Web Bluetooth):

```bash
npx serve testing-app -l 4317
# OR
python -m http.server 4317 -d testing-app
```

Open `http://localhost:4317` in Chrome/Edge (Desktop or Android), or Bluefy / Safari + BEACIO on iOS. Force-stop **NoiseFit** (or the official Luna companion app) first so the band accepts a BLE central connection.

## Files

- `index.html`, `style.css`, `sw.js`, `manifest.webmanifest`, `icon.svg` — Standalone developer PWA shell
- `app.js` — Startup BLE auto-reconnect (`getDevices`), live stream + read-only sync orchestration, view switcher
- `noise.js`, `link.js` — Web Bluetooth GATT framing (`Noise_REP_*` + `Luna*`), chunk reassembly, `SEWear` protobuf codec & keep-alive manager
- `store.js`, `progress-view.js` — Local history storage, sentinel-safe stats, and multi-stage sync progress bar
- `ui.js` — Visual Format renderer (protocol pipeline, hardware strip, SVG charts, hypnogram, sparklines)
- `raw.js` — Short Technical Format renderer (protocol summary, compact command/metric ledger, short live frame trace)
- [`HARDWARE.md`](./HARDWARE.md) — Original hardware capture notes *(see [`../developer/docs/`](../developer/docs/) for the full up-to-date protocol & multi-workout specification)*

## Running Tests

From the repository root:

```bash
npm test
```
