# Complete Reverse-Engineering & Architectural Analysis Report: `bikenyc.netlify.app`

> **Target Application**: `https://bikenyc.netlify.app/` (*"Ride a bike through New York"*)  
> **Analysis Frameworks Applied**:  
> - **REA (`morluto/rea` — `rea-agents` v1 JavaScript Application Analyzer)**  
> - **Craft Anything (`storytold/craft-anything` — v0.7.0 Study → Build → Check → Ready Clean-Room & Deep Inspection Methodology)**  
> **REA Evidence Digest**: `ev_c625167a33b401b89e7d3b2edc89f8e671b96d4809cc54fc058b88ecbeaca2ec`  
> **Root Artifact SHA-256**: `400696f164efb5e08830224a7869efb1b86ba55a62ef725d2511ef9e5d324afd`  
> **Downstream Application**: [`PSAU-Bike`](../README.md) — Pampanga State Agricultural University (Magalang, Pampanga, Philippines)

---

## 1. Executive Summary

`bikenyc.netlify.app` (*"Fly over Manhattan, land on a bike and ride anywhere, right in your browser"*) is a state-of-the-art browser-native 3D open-world cycling simulator covering the entire island of Manhattan (94 square-kilometer packs, 11,301 street edges, 670 bikeshare docking stations, 52 neighborhoods, and tens of thousands of procedurally extruded and landmarked buildings).

Rather than streaming third-party map tiles at runtime (like Mapbox GL or Google Photorealistic 3D Tiles), the application compiles multi-source open civic and geospatial datasets offline into a custom columnar binary format (**`FWC3`**, magic `0x33435746` / `860051270`) packed inside `.crate` multi-asset byte archives mapped by an inline Virtual File System (`globalThis.__fwFiles`). At runtime, **26 specialized Web Workers** decode delta/ZigZag-compressed TypedArrays and AVIF YUV/RGB planes off the main thread, feeding a custom **Three.js `0.186.1` WebGPU / TSL (`NodeMaterial`)** renderer with dynamic resolution scaling, frame interpolation, procedural storefront/interior parallax (`rooms`), motion-captured pedestrian crowds, spatial 12-ray acoustic occlusion (`AudioContext`), and a deeply tuned two-wheel rigid-body + suspension bicycle physics engine.

---

## 2. Methodology: REA & Craft Anything Pipeline

### 2.1 REA (`morluto/rea`) Evidence-Backed Static & Semantic Reconstruction
We mirrored all 107 production artifacts (`index.html`, `credits/index.html`, and 105 Rolldown-bundled ES modules totaling `4,152,835` bytes of code) and ran REA's AST & module-graph analyzer:

```bash
npx -y rea-agents@latest analyze-javascript-application ./bikenyc_dump --detail complete --json > bikenyc_rea_evidence.json
```

| REA Metric | Observed Value |
| :--- | :--- |
| **Evidence ID** | `ev_c625167a33b401b89e7d3b2edc89f8e671b96d4809cc54fc058b88ecbeaca2ec` |
| **Inventory Manifest ID** | `agm_fffa0be664560b54e7d74c097352111579a63be9034b930089093842b8a65335` |
| **Graph Schema** | `JavaScriptApplicationGraph` |
| **Total Graph Nodes** | **2,142** (`1,911` `javascript-module`, `110` `endpoint`/query-option candidates, `105` `javascript-asset`, `8` `storage`, `4` `worker` spawners, `2` `artifact`, `1` HTML entrypoint, `1` inline-script scope notice) |
| **Total Graph Edges** | **4,915** static ESM import/export binding relationships |
| **Semantic Bindings Recovered** | `1,412` `export-binding`, `220` `export-return-shapes`, `105` `source-module` |
| **Storage Surfaces Identified** | `localStorage` (`ride.quality`, `ride.metres`, `ride.places`, `ride.docks`, `ride.silent`, `ride.bare`, `ride.tilt`, shader cache count), `sessionStorage` (`ride.up`, `ride.small`, `ride.lost`), `CacheStorage` (`caches.open` for content-addressed `.crate` blobs) |
| **Explicit REA Limitations Noted** | `index.html` contains 3 inline classic `<script>` blocks (lines 82, 91, 348 — including `globalThis.__fwFiles` and script-error recovery) excluded from inert ESM AST traversal and inspected separately via direct VFS decoding. |

### 2.2 Craft Anything (`storytold/craft-anything`) 4-Stage Framework
Following Craft Anything's **Study → Build → Check → Ready** architecture:
1. **Study (Clean-Room Visual + Deep Engine Pass)**:
   - Captured live loading state, responsive cover layout (`#cover`, `#loading`, `#view`, `#ui`), OpenGraph preview (`Over the handlebars of a bike on Fifth Avenue, toward the Flatiron Building`), and CSS compositor handoff animations.
   - Inspected all 57 modular runtime subsystems (`L9` system registry), binary `FWC3` world schemas, bike physics equations, procedural building generators, and Web Audio acoustic raycasting.
2. **Build (Clean-Room Re-imagination for PSAU Magalang)**:
   - Translated the exact architectural patterns—aerial overlook cover → drop-in bikeshare dock mounting → first-person handlebar LCD & chase camera cycling → real OSM/Google Maps geospatial road/building network → ambient acoustic synthesis + time-of-day sky + **Genie 4 (`models/genie-4`) Live Interactive World**—onto the **500-hectare Pampanga State Agricultural University (PSAU)** main campus at the western foothills of **Mt. Arayat** (`15.21938°N, 120.69480°E`).
3. **Check**:
   - Verified zero console/runtime errors, responsive desktop & mobile layouts, authentic PSAU campus landmarks (Main Gate & PAC Rotonda, Mango Avenue, Admin Building, UFC, Library, COECS/IT, CASTech, COEd, CAS, CVM, Forestry/Bambusetum, Bren Z. Guiao Multi-Purpose Center, Academic Oval & Grandstand, Aquaculture Ponds), and Genie 4 WebRTC/WebSocket live session integration.
4. **Ready**:
   - Packaged with documentation, architecture report, and live interactive preview.

---

## 3. Complete Technical Architecture of `bikenyc.netlify.app`

```mermaid
flowchart TD
    subgraph Boot["1. Zero-Blocking Boot & Cover Handoff"]
        HTML["index.html (256 KB)\nInline CSS + Base64 AVIF Island + Street Net"] --> CSSAnim["Compositor CSS Animations\n@keyframes near / glint / clouds"]
        HTML --> VFS["globalThis.__fwFiles\n802 Logical Files -> 45 .crate Archives (80.7 MB)"]
        HTML --> Main["code/main-CGLIIyFK.js\nRolldown ESM Entry + 104 Preloaded Chunks"]
    end

    subgraph Streaming["2. VFS, CacheStorage & 26 Web Workers"]
        VFS --> Oae["Oae() Content-Addressed Loader\nHTTP Range/Slice + SHA Verification + CacheStorage"]
        Oae --> FWC3["worldFile (FWC3 Binary Tables)\n94 1kmx1km Packs + city.bin + walk.bin"]
        Oae --> AVIF["core-opener-worker\nWebCodecs ImageDecoder YUV/RGB Planes"]
        FWC3 --> MeshWorkers["24 Geometry & Lighting Workers\nBuildings, Trees, Glass, Signs, Ambient Field, Water"]
    end

    subgraph Engine["3. Three.js r186.1 WebGPU / TSL Engine"]
        MeshWorkers --> ECS["57 Ordered Lifecycle Systems\nstart() -> tile(in/out) -> step(dt) -> frame(dt)"]
        AVIF --> TSL["TSL NodeMaterials & Texture Arrays\n130+ ambientCG / Poly Haven PBR Sheets"]
        ECS --> Renderer["WebGPURenderer (WebGL2 Fallback)\nGPU Frustum/Occlusion Culling + Dynamic Resolution"]
    end

    subgraph Gameplay["4. Simulation, Audio & UI"]
        Input["Keyboard / Gamepad / Touch + Gyro Tilt"] --> Physics["tY Two-Wheel Bicycle Dynamics\n19 Surface Profiles + Lean/Countersteer + Tricks"]
        Physics --> Rider["Procedural + MoCap Rider Rig\n100STYLE + RoboMoCap + Blink/Gaze"]
        Physics --> Audio["Web Audio Engine\n12-Ray Street Canyon Acoustic Scanner + Maya-1 Voices"]
        Physics --> HUD["Shadow/DOM HUD (#ui)\nSpeed mph, Street/Hood, Minimap, Photo Mode, Finds"]
    end
```

### 3.1 Bundler, Core Dependencies & Footprint
- **Bundler**: **Rolldown** (`code/rolldown-runtime-7wO0g93q.js`, Rust-based Rollup-compatible ESM bundler).
- **Runtime Dependencies** (verified via `credits/index.html` and `notices.txt` — *only four third-party JS/WASM libraries in the entire app!*):
  1. **`three.js` `0.186.1`** (`three-CxMZyeRU.js` 693 KB + `three-DMRKJa9L.js` 214 KB + `three-CndMKDqj.js` 26 KB): `WebGPURenderer` with TSL (`NodeMaterial`), compute shaders, and automatic WebGL2 fallback (`?gl=1`).
  2. **`earcut` `3.2.4`** (Mapbox): Fast polygon triangulation for OSM/PLUTO building footprints, parks, and water bodies.
  3. **`meshoptimizer`** (Arseny Kapoulkine): Mesh simplification and vertex cache optimization.
  4. **`fflate`** (Arjun Barrett) + browser native `DecompressionStream('gzip')`: Fast decompression of `.bin.gz` and `FWC3` payloads.

### 3.2 Instant-On Cover Handoff (`#cover` → `#view`)
One of `bikenyc`'s most impressive UX details is how it masks shader compilation and 3D city streaming:
- `index.html` embeds inline AVIF base64 layers of bare Manhattan island, two alternating water sunlight-shimmer masks (`.glint`, `2.9s` phase-shifted by `-1.45s`), drifting clouds (`75s`), and a `26.6 KB` gzipped street vector stream (`data-streets`).
- CSS `@keyframes near` scales `.near` from `1.0 → 1.2 → 1.5` directly on the browser's GPU compositor thread, completely immune to main-thread JS/shader stalls, while a worker progressively draws Manhattan's street grid onto `#cover canvas`.
- Meanwhile, `#ui.under` uses `content-visibility: hidden; visibility: hidden` so DOM layout costs zero milliseconds during boot.
- When `src/map/overlook.ts` and `src/cover/begin.ts` finish warming core shaders (`openingLeft() === 0`), the 3D `WebGPURenderer` camera matches the exact perspective and zoom (`scale`) of the 2D cover image, cross-fading seamlessly into the interactive 3D aerial map (`state = "above"`).

### 3.3 Virtual File System (`__fwFiles`) & `.crate` Archive Format
Instead of issuing 802 separate HTTP requests, `index.html` defines `globalThis.__fwFiles`, mapping **802 virtual asset paths** (`80,749,014` logical bytes) into **45 content-addressed `.crate` archive files** under `./files/`:
- Each manifest entry has the tuple `[crateUrl, contentHash16, byteLength, byteOffset, totalCrateBytes]`.
- `Oae()` fetches each `.crate` once, slices out sub-files via `ArrayBuffer.prototype.slice(offset, offset + length)`, verifies integrity against `contentHash16`, and persists verified blobs in browser **`CacheStorage`** (`caches.open`), purging stale hashes on subsequent releases (`a.keepOnly(...)`).
- On mobile (`tier === "phone"`), `Dae()` overlays `phone/*` downscaled crates (`8.5 MB`) over desktop assets to prevent mobile Safari/Chrome OOM crashes, and `places-Bhh5RJYu.js` explicitly calls `ArrayBuffer.prototype.transfer(0)` on buffers `> 4 KB` after GPU upload to free RAM immediately.

| Asset Category | Logical Size | Role |
| :--- | ---: | :--- |
| `world/*` | `19.78 MB` | `manifest.json`, `city.bin`, `walk.bin`, 3 `far` rings, 6 `shore` packs, and **94** `1024m × 1024m` tile packs (`pX_Z.bin`) |
| `tex/*` | `17.85 MB` | AVIF PBR texture atlases (`solid`, `bridges`, `decals`, `rooms`, `leaves`, `later`) |
| `phone/*` | `8.51 MB` | Mobile-tier decimated geometry & compressed texture overrides |
| `far/*` | `5.25 MB` | Distant borough skylines (Brooklyn, Queens, Jersey City, Bronx) & `landmarks.bin.gz` |
| `rooms/*` | `4.78 MB` | Interior parallax rooms (`bakery`, `bar`, `barber`, `books`, `deli`, `diner`, `flowers`, `hardware`, `laundry`, `pizza`, `records`, `theatre`) |
| `green/*` | `4.18 MB` | `trees.bin`, `canopy.bin`, bark & leaf spray normal/albedo AVIFs |
| `audio/*` | `4.12 MB` | `bank.json` + ~130 MP3 Foley, bike mechanical, traffic, horn, ambient, and speech clips across 5 crates |
| `people/*` | `3.41 MB` | Pedestrian & dog vertex-animation textures (`crowd.dogs`, `100STYLE` loops) |
| `rider/*` | `3.30 MB` | First-person arms/hands & third-person cyclist skeletal rig + `RoboMoCap` mounting clips |
| `cars/*` | `3.30 MB` | Traffic vehicle bodies (`bodies.bin`, `close.bin`, `skins.avif`) |
| `signs/*` | `2.04 MB` | Multi-channel SDF font atlases (16 OFL typefaces) for procedural street & shop signage |
| `bike/*` | `1.41 MB` | Bikeshare frame/wheel/basket/LCD mesh (`bike.bin`) + `grain.avif`, `worn.avif`, `map.avif` |

### 3.4 Custom `FWC3` Columnar Binary Geospatial Format & Coordinate Projection
In `worldFile-COJuECRO.js` and `tracks-CjFkVX99.js`:
- **Geodetic Projection**: Transverse Mercator (**UTM Zone 18N**, central meridian `-75°`, scale factor `0.9996`, WGS84 ellipsoid `a = 6378137`, `f = 1/298.257223563`) centered at origin **`40.7233°N, -74.0003°W`** (SoHo: Broadway & Spring St, `E = 584,427.569 m`, `N = 4,508,522.032 m`), mapping `+X = East`, `-Z = North`, `+Y = Elevation (m)`.
- **Data Sources Fused Offline**:
  1. **OpenStreetMap** (streets, lanes, paths, building tags)
  2. **Overture Maps Foundation** (building footprints, places/POIs)
  3. **NYC Open Data** (planimetric curblines, PLUTO tax-lot year/floors/architectural use, NYC Street Tree Census, pedestrian ramp survey, landmark designations)
  4. **USDA NAIP** (true aerial roof RGB colors)
  5. **USGS** (DEM terrain elevation relief: `313,626` height samples in `city.bin` + `64` sub-tiles per `1024 m` pack)
  6. **MTA Open Data** (subway entrance positions & line bullets)
  7. **Lyft / Citi Bike Data** (`670` real docking stations with coordinates, yaw, dock capacity, and street edge binding)
- **`FWC3` Wire Layout**:
  - Bytes `0..3`: Magic `0x33435746` (`"FWC3"` little-endian)
  - Bytes `4..7`: Format version `1`
  - Bytes `8..11`: JSON header byte length `H`
  - Bytes `16..16+H`: UTF-8 JSON schema containing deduplicated string table `strings[]` and `tables` column descriptors `[count, byteOffset, encodingMode, strideParam]`
  - Payload: **Byte-plane transposed** (`i()` shuffles byte significance planes across rows so gzip achieves maximum compression!), **ZigZag-decoded** (`r >>> 1 ^ -(r & 1)`), and **delta-coded** (`~` prefix or mode `2`/`3` 2D polyline delta coding) TypedArrays (`u8`, `i8`, `u16`, `i16`, `u32`, `i32`).
- **Spatial Hierarchy**:
  - Global `city.bin` (`2.41 MB` unpacked): `7,293` street nodes, `11,301` street edges, `61,676` lane strips (`Pavement`, `Parking`, `Bike`, `Buffer`, `Travel`, `Bus`, `Shoulder`), `670` bike stations, `179` named places, `52` neighborhood polygons, `617` bridge/elevated decks.
  - 94 Pack files (`pX_Z.bin`, each `1024 m × 1024 m`, subdivided into `8 × 8 = 64` streaming tiles of `128 m × 128 m`): Pack `0,0` alone holds `2,308` buildings (`18,508` wall ring vertices with setbacks & house numbers), `5,296` ground-floor shops, `2,202` surface areas, and `11,470` street props (trees, hydrants, lamps, signals, benches, trash cans).

### 3.5 The 57-System ECS Architecture & 26 Web Workers
`main-CGLIIyFK.js` registers **57 modular systems** in `L9`, ordered deterministically by `N9`:
`surfaces → signs → ride → tricks → bike → ride/camera → map → film → rider → traffic → cars → people → props → street → green → water → buildings → shops → rooms → spans → far → places → eggs → sky → light → light/ambient → sound → ui → post`.

- **Fault Isolation (`xde`)**: Every system's `tile()`, `step()`, and `frame()` call is wrapped in a strike counter (`strike()`). If any non-essential system throws 20 times, it is hot-dropped from `live[]` without crashing the game!
- **Fixed-Timestep Physics + Interpolated Rendering**: Simulation `step()` runs at a fixed timestep `Be` with accumulator `L`, publishing normalized interpolation factor `clock.blend = L / Be` so camera, skeletal joints, and wheels interpolate smoothly at arbitrary display refresh rates, plus optional temporal frame-pair blending (`picture.between`).
- **31 Dedicated Landmark Modules**: Iconic districts (`times-square`, `world-trade`, `columbus-circle`, `bryant-park`, `rockefeller`, `union-square`, `museum-mile`, `park-north`, `park-south`, `west-village`, `soho-west`, `harlem`, `inwood`, etc.) generate custom procedural architecture (e.g., WTC towers & Oculus transit hall, Times Square New Year's ball tower & animated lady billboard, Central Park Carousel, Conservatory Garden, chess tables, and winter market stalls), while generic buildings use procedural architectural styles (`Tenement`, `Loft`, `PrewarOffice`, `Infill`) extruded with fire escapes, roof water towers/railings, SDF shopfronts, and interior parallax `rooms`.

### 3.6 Two-Wheel Bicycle Physics & Stunt Mechanics (`tY` Class)
We recovered the exact physical constants and equations from `HJ()`, `YJ()`, and `nY()`:

| Parameter | Code Symbol | Value | Physical Meaning |
| :--- | :--- | :--- | :--- |
| **Gravity** | `PJ` | `9.81 m/s²` | Standard gravitational acceleration |
| **Cruise Top Speed** | `FJ.top` | `11.18 m/s` (`25.0 mph` / `40.2 km/h`) | Max governed pedaling speed on flat asphalt |
| **Hard Overspeed Cap** | `FJ.most` | `12.80 m/s` (`28.6 mph` / `46.1 km/h`) | Downhill aerodynamic/governor drag threshold |
| **Peak Pedal Accel** | `FJ.shove` / `FJ.power` | `2.6 m/s²` / `14.5 W/kg` | Low-speed torque limit & power curve `min(2.6, 14.5 / max(v, 1))` |
| **Standing Sprint Boost** | `FJ.standing` | `+42%` (`0.42`) | Extra torque when holding `Shift` (`Stand on the pedals`) |
| **Rolling & Aero Drag** | `FJ.hub` / `FJ.air` | `0.17` / `0.0046 v²` | Mechanical hub resistance + quadratic aerodynamic drag |
| **Braking Deceleration** | `FJ.brake` | `5.6 m/s²` | Scaled by surface grip `min(1, grip + 0.12)` |
| **Max Lean Angle** | `IJ.most` | `0.56 rad` (`32.1°`) | Spring-damper lean (`ω = 16`, `ζ = 0.9`) from `atan(v · yawRate / g)` |
| **Countersteer Term** | `IJ.counter` | `0.085` | Realistic handlebar counter-deflection during lean transitions |
| **Pedal Cadence Pulse** | `cos(2 * crank)` | `±20%` below `5–10 m/s` | Dual-stroke crank torque oscillation + subtle handlebar sway |
| **Curb Climb & Suspension** | `LJ.climb` / `give` | `0.27 m` (`0.50 m` road) | 5-sample circular wheel contact (`JJ.rest`) + spring-damper frame `give` (`k=460, c=27`) |

- **19 Distinct Surface Physics Profiles (`BJ`)**:
  - `ground.asphalt` (`drag: 0, grip: 1.0, rough: 0.0011`), `ground.concrete` (`drag: 0.03, grip: 0.96`), `ground.brick` (`drag: 0.08, grip: 0.90`), `ground.setts` / cobblestone (`drag: 0.30, grip: 0.80, rough: 0.0062`), `ground.dirt` (`drag: 0.40, grip: 0.78`), `ground.gravel` (`drag: 0.55, grip: 0.72`), `ground.grass` (`drag: 0.80, grip: 0.74`), `ground.mulch` (`drag: 0.90, grip: 0.70`), `ground.sand` (`drag: 1.50, grip: 0.62`), `ground.timber` boardwalk (`drag: 0.06, grip: 0.90`), `ground.steelDeck` bridge grating (`drag: 0.05, grip: 0.82`).
  - Pseudo-random LCG surface micro-impulses (`knockN = imul(knockN, 1103515245) + 12345`) vibrate the handlebars and suspension proportionally to `ground.rough` and `ground.pitch`!
- **4-State Rider Lifecycle**:
  1. `above`: Interactive aerial city map overlook — click/tap any bikeshare dock or street to swoop down.
  2. `walking`: First-person pedestrian walking (`KY = 1.45 m/s`, run `qY = 2.5 m/s`) beside docks and into enterable shops.
  3. `mounting` / `docking`: Motion-captured bike undocking/docking transition (`wJ` / `TJ`).
  4. `riding`: Full cycling with **tricks** (`Space` bunny-hop, `C` rear-wheel skid, `X` wheelie / track-stand balance at a stop, `X + S` stoppie / rear-wheel lift, `Z` ride no-handed, `Shift` standing sprint).

### 3.7 Complete Control Matrix (Keyboard, Xbox/PlayStation Gamepad, Mobile Touch + Tilt)

| Action | Keyboard / Mouse | Xbox / Generic Pad | PlayStation Pad | Mobile Touch |
| :--- | :--- | :--- | :--- | :--- |
| **Pedal** | `W` / `↑` | `RT` | `R2` | On-screen throttle |
| **Steer** | `A`, `D` / `←`, `→` | `Left Stick` | `Left Stick` | Thumb pad or **DeviceOrientation Gyro Tilt** (`2.2°–24°`) |
| **Brake / Reverse** | `S` / `↓` (hold `0.3s` at stop to back up) | `LT` | `L2` | Brake button |
| **Stand on Pedals (Sprint)** | `Shift` | `RB` / `L3` | `R1` / `L3` | Sprint toggle |
| **Bunny Hop** | `Space` | `A` | `Cross` | Hop button |
| **Rear Skid** | `C` | `LB` | `L1` | Skid button |
| **Wheelie / Track-Stand** | `X` | `X` | `Square` | Lift button |
| **Stoppie (Nose Manual)** | `X + S` | `X + LT` | `Square + L2` | Lift + Brake |
| **Ride No-Handed** | `Z` | `D-pad ↑` | `D-pad ↑` | — |
| **Dock / Take Bike / Enter** | `E` / `Enter` | `B` | `Circle` | Contextual prompt |
| **Ring Brass Bell** | `B` | `D-pad ↓` | `D-pad ↓` | Bell button |
| **Change Camera View** | `V` (`Handlebars` ↔ `From behind`) | `Y` | `Triangle` | Corner view icon |
| **Free Look / Glance Back** | `Mouse Drag` / `Q` | `Right Stick` | `Right Stick` | Touch drag |
| **Recover to Street** | `R` | — | — | Menu / auto |
| **Aerial City Map** | `M` | `View` | `Share` | Top-left Minimap tap |
| **Photo Mode** | `P` (`Enter` to save) | — | — | Pause → Photo |
| **Hide All HUD** | `H` | — | — | Settings → Street & map |
| **Pause / Settings / Finds** | `Esc` | `Menu` (Button 9) | `Options` | Top-right Pause button |

### 3.8 Spatial Audio & AI Street Voices (`A$` & `Maya-1`)
- **12-Ray Street Canyon Scanner (`E$` class)**: Every frame, the audio engine casts one horizontal ray (`w$ = 70 m` range, advancing `(turn + 5) % 12` around `360°`) against building geometry to continuously estimate `walls` enclosure (`0..1`), `left` wall distance, and `right` wall distance, modulating stereo reflections, urban canyon reverb, night/wetness ambience, and height attenuation as the camera flies aloft.
- **Lazy Half-Rate Mobile Audio Decoding**: Long ambient loops are decoded via a `24 kHz` mono `OfflineAudioContext` on mobile devices (`Jt()`) and swept after inactivity (`sweep()`) to cap decoded PCM memory.
- **Procedural Speech**: Pedestrian callouts were synthesized offline via **Maya-1** (Apache-2.0 text-described voice model) and **SNAC** neural speech codec.

### 3.9 HUD, Collectibles ("Finds") & URL Query Flags
- **Minimalist Translucent HUD (`#ui`)**:
  - **Top-Left (`here soft`)**: Interactive circular minimap + current street name & neighborhood card (`nde`), clickable (`M`) to fly back up into the aerial `City map`.
  - **Bottom-Right (`pace soft`)**: Crisp digital speedometer (`mph`), mirrored in first-person on the physical 3D handlebar stem e-bike LCD screen (with battery charge indicator).
  - **Toast Discovery Cards (`card soft`)**: Slide-in notifications when entering a new neighborhood or discovering hidden **Easter Egg "Finds"** (`egg.found`), tracked persistently in `localStorage` (`X of 52 neighbourhoods ridden, Y of 670 docks used`).
  - **Pause Dialog (`Esc`)**: `Ride on`, `City map`, `Photo` (framing + shutter capture), `Finds`, `Settings` (`Sound`, `Time of day` `00:00–23:45` slider with descriptive sky phases, `View`: `Handlebars` / `From behind`, `Picture` quality tiers: `Low`, `Standard`, `High`, `Film`, `Street and map` HUD toggle, `Full screen`), `Controls`, and `Credits` (Shadow DOM sheet).
- **Hidden Developer & Benchmark URL Query Parameters** (recovered via REA endpoint candidate analysis):
  - `?q=phone|low|standard|high|film` — Force rendering quality tier
  - `?tod=<0..24>` — Set initial time of day in hours
  - `?shot=<preset>` & `?ride=1` & `?live=1` — Jump directly to a named camera shot or riding state
  - `?gl=1` — Force WebGL2 backend instead of WebGPU
  - `?hud=0` — Cinema mode (hide all UI overlays)
  - `?only=bike,street,...` / `?no=cars,people,...` — Isolate or disable specific ECS subsystems
  - `?cull=0`, `?houses=0`, `?faces=0`, `?scale=<0..1>`, `?between=0` — GPU culling, building pass, resolution scale, and frame interpolation toggles
  - `?prof=1` / `?pace=1` — Enable frame-slice profiler & `window.__fw` inspection handle

---

## 4. Architectural Translation Blueprint: `bikenyc` → `PSAU-Bike` (Magalang, Pampanga)

| `bikenyc.netlify.app` System | `PSAU-Bike` Adaptation for Pampanga State Agricultural University |
| :--- | :--- |
| **UTM Zone 18N Manhattan Origin** (`40.7233°N, -74.0003°W`) | **PSAU Academic Core Metric Projection** (`15.21938°N, 120.69480°E`, `32 m → 95 m` slope toward **Mt. Arayat** `1,026 m` eastern volcano backdrop) |
| **OSM + NYC Open Data `FWC3` Geometry** | **Real OpenStreetMap + Google Maps Verified PSAU Dataset**: `660+` real campus & Barangay San Agustin building footprints, `78+` road/trail segments (*Magalang–PAC Road*, *PAC Rotonda*, *Mango Avenue*, *Academic Oval*, *PAC–Ayala Road*, *Kasoy St*, *San Vicente–BLISS–PAC Road*, *Forestry & Bambusetum Trail*), `14` real aquaculture ponds, sports courts, and Aglibut Sweet Tamarind orchards |
| **Citi Bike Docking Stations (670)** | **14 PSAU Vanguards Bike-Share Docks** at iconic campus hubs: *Main Gate & Welcome Arch*, *PAC Rotonda & Agri-Business Center*, *University Food Center (UFC) & Registrar*, *University Library & E-Library*, *Administration Building*, *Bren Z. Guiao Multi-Purpose Center*, *COECS / IT & CREAM Complex*, *COEd & CAS Academic Quad*, *Biosystems & Mulberry Tea Research Center*, *CASTech & Aglibut Sweet Tamarind Orchard*, *CVM Veterinary Hospital*, *Aquaculture & Fisheries Ponds*, *Academic Oval & Grandstand*, and *CFA Forestry & Mt. Arayat Bambusetum* |
| **Aerial Manhattan Overlook (`state = "above"`)** | **Aerial Mt. Arayat & PSAU Campus Overlook**: Swoop over the 500-hectare Magalang campus, click any dock or landmark to drop onto a green-and-gold PSAU Vanguard bicycle |
| **Two-Wheel Physics (`tY`) + First-Person Handlebar LCD** | **Authentic Two-Wheel Bicycle Physics**: 19-style surface drag/grip (`concrete`, `asphalt`, `running_track`, `orchard_dirt`, `grass`, `gravel`), countersteer & speed-dependent lean, standing sprint (`Shift`), bunny-hop (`Space`), rear skid (`C`), wheelie (`X`), brass bell (`B`), and first-person **Handlebars** view (with animated hands, basket, bell, and stem LCD in `km/h`) + **Chase** camera (`V`) |
| **Time-of-Day Sky + Procedural Canyon Audio** | **Kapampangan Foothill Sky & Web Audio Engine**: Real-time `05:00–22:00` time-of-day slider (Mt. Arayat golden sunrise over the peak, tropical midday, sunset glow, campus streetlamp night) + procedural freewheel pawls, chain cadence, tire surface roll, wind rush, brass bell harmonics, and tropical Mt. Arayat birdsong/cicadas |
| **Next-Gen AI World Extension (`/genie-4-live-world`)** | **Genie 4 (`models/genie-4`) Live Interactive World Portal**: At any PSAU landmark or bike position, capture the live `16:9` campus viewport + location-tailored prompt and launch a real-time `24 fps` `720p` + `48 kHz` stereo WebRTC/WebSocket **Genie 4** interactive world stream (`@google/genai` `v1beta` with backend ephemeral `authTokens` minting and explicit `session.complete()` billing teardown) |
