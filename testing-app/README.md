# NoiseRepOS website and web app

The one page behind [noiserep-os.vercel.app](https://noiserep-os.vercel.app): landing page, web app and SDK, with no build step and no dependencies. It works with the **Noise REP Band**, and with the **Luna Band**, which uses the same BLE GATT / `SEWear` protocol but is not tested yet.

1. **Hero** — buttons to the web app and the SDK, and three pads that buzz a connected band (light, medium, hard).
2. **Web app (`#app`)** — connects over Web Bluetooth, syncs read-only, and keeps every synced day in this browser.
   - **Health:** one day drawn as stitches of heart rate with a clasp to slide through it, then steps, sleep stages, oxygen, HRV, stress, body battery, skin temperature, breathing and workouts. A labelled sample day shows until the first sync. **Export JSON** and **Clear saved data** are at the end.
   - **Band:** battery, model, connection steps, settings and the firmware check.
   - **Raw:** protocol summary, decoded records, live packets, and the raw capture download.
3. **SDK (`#sdk`)** — install commands and sample code. The old `/sdk/` address redirects here. **Download band log** below it saves one text file: alarm events, settings, the band's own log, every Bluetooth message and all synced days.

**Safety:** `Band.sendNow` in `noise.js` refuses every command outside its allowlist: reads, buzz (233) and the band log request (4109). The app cannot send delete (123), confirm (115, 121) or set-clock (48).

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

- `index.html`, `style.css` — The page, shared colours and type, and the landing sections
- `landing.js`, `weave.js` — Buzz pads, install tabs, erase demo, and the woven strap background
- `app.js`, `app.css` — The web app: its one Bluetooth link, read-only sync, saving, and views
- `day.js` — Turns one day into the stitch strip, the reading under the clasp, and the sample day
- `ui.js`, `raw.js`, `progress-view.js` — Renderers for the Health and Band views, the Raw view, and sync progress
- `noise.js`, `link.js` — Web Bluetooth framing, chunk reassembly, `SEWear` codec with the command allowlist, and the kept-alive link
- `store.js`, `audit.js` — Saved history with sentinel-safe stats, and the firmware check
- `sdk/` — The published SDK bundle and install file
- `sw.js`, `manifest.webmanifest`, `icon.svg` — Offline copy and home-screen install
- [`HARDWARE.md`](./HARDWARE.md) — Original hardware capture notes *(see [`../developer/docs/`](../developer/docs/) for the full up-to-date protocol & multi-workout specification)*

## Running Tests

From the repository root:

```bash
npm test
```
