# NoiseRep Sample App (Reference Web BLE PWA)

This folder contains the **reference zero-dependency Web Bluetooth PWA sample application** demonstrating direct communication with the **Noise REP Band (`Model R1`, firmware `1.4.4`)** in a browser without any cloud backend.

> **Looking to integrate Noise REP into your own app (iOS / Bevel / Tempo / React Native / Android / Python)?**  
> Start at the root **[Integration Guide (`../README.md`)](../README.md)** and the **[Developer Kit (`../developer/`)](../developer/README.md)**.

## Running Locally

Serve the `sample-app/` directory over any static HTTP server (HTTPS is required outside `localhost` for Web Bluetooth):

```bash
npx serve sample-app -l 4317
# OR
python -m http.server 4317 -d sample-app
```

Then open `http://localhost:4317` in Chrome/Edge (or Bluefy / BEACIO on iOS). Force-stop the official NoiseFit app first so the band accepts a BLE central connection.

## Developer Diagnostics Built Into the Sample App

Open **Settings (Gear Icon)** inside the app to access:
- **Band:** Connect / Disconnect, **Sync history** (strictly read-only, never sends `115` confirm), **Start live** (`164/165`), and **Probe band settings** (`READ_ONLY_PROBES`).
- **Data & Capture:** **Export JSON**, **Export capture** (raw hex frames), **Band pushes**, **Raw records**, **Files from band** (`4097` RRI), and **BLE log**.

## Files

- `index.html`, `style.css`, `sw.js`, `manifest.webmanifest`, `icon.svg` — PWA shell
- `app.js`, `ui.js`, `screens.js`, `calendar.js`, `progress-view.js`, `raw.js`, `store.js` — UI, navigation & local persistence
- `noise.js`, `link.js` — Web Bluetooth GATT framing, chunk reassembly, `SEWear` protobuf codec & keep-alive manager
- `vitals.js`, `scores.js` — Sleep staging, Malik RMSSD HRV, resting HR, Edwards TRIMP strain, and readiness math
- [`HARDWARE.md`](./HARDWARE.md) — Original hardware capture notes *(see [`../developer/docs/`](../developer/docs/) for the full up-to-date protocol & multi-workout specification)*

## Running Tests

From the repository root:

```bash
npm test
```
