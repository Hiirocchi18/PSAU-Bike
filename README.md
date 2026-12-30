# PSAU Bike 🚲

A 3D bike-riding web app of the whole **Pampanga State Agricultural University (PSAU), Magalang, Pampanga, Philippines** — inspired by [bikenyc.netlify.app](https://bikenyc.netlify.app). Fly over the ~500-hectare campus at the foothills of Mt. Arayat, drop onto a bike at any of 14 stations, ride the real road network, and step into a **Genie 4 Live Interactive World** generated from the spot where you are.

![PSAU Bike](public/psau-share-cover.jpg)

## Features
- Whole-campus map built from OpenStreetMap geometry (830 buildings/landmarks, 97 roads, 54 land-use areas).
- Aerial overlook → drop onto a bike (first-person with handlebars/LCD HUD, or chase view).
- Bike physics modeled on constants recovered from the bikenyc analysis (top speed ≈ 11 m/s, etc.).
- 14 stations with Genie prompts, plus 8 collectible finds.
- Procedural sound engine.
- Genie 4 Live World (`models/genie-4`) via WebRTC with server-minted ephemeral tokens.

## Quick start
```bash
npm install
npm run dev          # http://localhost:5173
```
Production: `npm run build && npm run server` (serves `dist/` and the Genie endpoints on port 8787).

## Genie 4 setup
Genie 4 needs a **paid-tier** Gemini API key, kept server-side only:
```bash
cp .env.example .env   # set GEMINI_API_KEY, then export it
GEMINI_API_KEY=... npm run server
```
The server exposes `/api/genie-status` and `/api/genie-session` (mints an ephemeral token). Sessions are capped at 120 s and are completed cleanly; the reference image is kept under 42 KB. Without a key, the UI shows a fallback message. **Note:** live Genie streaming has not been tested end-to-end (no key available during development).

## Controls
Use the on-screen help in the pause menu (`Esc`/`P`). `W` accelerates; `G` opens Genie; `Esc` pauses.

## Project structure
```
src/main.js            app, UI, input, cameras
src/campusWorld.js     3D campus built from OSM data
src/bikePhysics.js     bike model
src/soundEngine.js     audio
src/genieClient.js     Genie 4 WebRTC client
src/data/psauCampusData.json   compiled campus data
server/                Genie session/token server
docs/BIKENYC_ANALYSIS_REPORT.md  full bikenyc analysis
```

## bikenyc analysis
Produced with [REA](https://github.com/morluto/rea) (static JavaScript application analysis) and an asset/VFS decode of the site: Three.js WebGPU/TSL, ECS with 57 systems, 26 workers, custom `FWC3` binary format, and more. See [docs/BIKENYC_ANALYSIS_REPORT.md](docs/BIKENYC_ANALYSIS_REPORT.md). The bikenyc runtime could not be rendered in the sandbox (WebGPU), so findings are static.

## Data & credits
- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). Google Maps was used only as a location reference (no API data redistributed).
- Inspired by bikenyc; no bikenyc assets or code are included.
- Code: MIT (see [LICENSE](LICENSE)).
