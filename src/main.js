import * as THREE from "three";
import campusData from "./data/psauCampusData.json";
import { PsauCampusWorld, VanguardBikeRig } from "./campusWorld.js";
import { VanguardBikePhysics, SURFACE_PROFILES } from "./bikePhysics.js";
import { CampusSoundEngine } from "./soundEngine.js";
import { GenieWorldController, captureViewportForGenie } from "./genieClient.js";

/**
 * PSAU-Bike Main Application Orchestrator
 * Inspired by `bikenyc.netlify.app` (analyzed with REA & Craft Anything) and
 * built around Pampanga State Agricultural University, Magalang, Pampanga.
 */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function formatHour(h) {
  const hrs = Math.floor(h) % 24;
  const mins = Math.round((h - Math.floor(h)) * 60) % 60;
  const suffix = hrs >= 12 ? "PM" : "AM";
  const h12 = hrs % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${String(mins).padStart(2, "0")} ${suffix}`;
}

function skyDescription(h) {
  if (h < 5.3) return "Pre-dawn quiet over Barangay San Agustin";
  if (h < 7.6) return "Golden sunrise climbing behind Mount Arayat's peak";
  if (h < 11.5) return "Crisp morning light through Mango Avenue's canopy";
  if (h < 15.5) return "Bright Central Luzon midday sun";
  if (h < 18.5) return "Warm Kapampangan golden hour across the Academic Oval";
  return "Starry Magalang evening with solar campus lamps lit";
}

// 1. Progressive Cover Canvas Street-Drawing Animation (`#cover-canvas`)
function runCoverStreetAnimation() {
  const canvas = document.getElementById("cover-canvas");
  if (!canvas) return () => {};
  const ctx = canvas.getContext("2d");
  const resize = () => {
    canvas.width = window.innerWidth * Math.min(2, window.devicePixelRatio || 1);
    canvas.height = window.innerHeight * Math.min(2, window.devicePixelRatio || 1);
  };
  resize();

  let progress = 0;
  let raf = 0;
  const draw = () => {
    progress = Math.min(1, progress + 0.045);
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const scale = Math.min(w / 1550, h / 1050);
    const cx = w * 0.48;
    const cy = h * 0.52;
    const project = (x, z) => [cx + x * scale, cy + z * scale];

    // Draw aquaculture ponds softly
    ctx.fillStyle = "rgba(44, 108, 97, 0.35)";
    for (const a of campusData.areas) {
      if (a.kind !== "water" || a.pts.length < 3) continue;
      ctx.beginPath();
      a.pts.forEach(([x, z], idx) => {
        const [px, py] = project(x, z);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
    }

    // Progressively draw real PSAU campus roads
    const maxRoads = Math.ceil(campusData.roads.length * progress);
    ctx.strokeStyle = "rgba(242, 236, 219, 0.58)";
    ctx.lineCap = "round";
    for (let i = 0; i < maxRoads; i++) {
      const r = campusData.roads[i];
      ctx.lineWidth = Math.max(1.2, r.width * scale * 0.38);
      ctx.beginPath();
      r.pts.forEach(([x, z], idx) => {
        const [px, py] = project(x, z);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    // Draw golden Vanguard dock dots
    ctx.fillStyle = "#eab338";
    for (const st of campusData.stations) {
      const [px, py] = project(st.x, st.z);
      ctx.beginPath();
      ctx.arc(px, py, 4 * (window.devicePixelRatio || 1), 0, Math.PI * 2);
      ctx.fill();
    }

    if (progress < 1) {
      raf = requestAnimationFrame(draw);
    }
  };
  raf = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(raf);
}

const stopCoverAnim = runCoverStreetAnimation();

// 2. Parse URL Query Flags (honoring bikenyc's URL flags: ?tod=, ?ride=1, ?q=, ?hud=0)
const params = new URLSearchParams(window.location.search);
const initialHour = params.has("tod") ? clamp(Number(params.get("tod")) || 7.5, 0, 23.75) : 7.5;
const startRidingImmediately = params.get("ride") === "1";
const initialStationId = params.get("dock") || "library-mango-ave";

const isTouchDevice =
  matchMedia("(pointer: coarse)").matches || "ontouchstart" in window || navigator.maxTouchPoints > 0;

// 3. Initialize Three.js WebGLRenderer (`preserveDrawingBuffer: true` for Photo Mode & Genie 4 reference capture)
const viewCanvas = document.getElementById("view");
const renderer = new THREE.WebGLRenderer({
  canvas: viewCanvas,
  antialias: !isTouchDevice,
  powerPreference: "high-performance",
  preserveDrawingBuffer: true,
});

const savedQuality = params.get("q") || localStorage.getItem("psau.quality") || (isTouchDevice ? "standard" : "high");
const qualityRatio = savedQuality === "low" ? 1.0 : savedQuality === "film" ? 2.0 : 1.5;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, qualityRatio));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = savedQuality !== "low";
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 11000);
scene.add(camera);

// Build PSAU Campus World, Bike Physics, 3D Vanguard Rig & Web Audio Engine
const world = new PsauCampusWorld(scene, campusData);
world.setTimeOfDay(initialHour);

const bike = new VanguardBikePhysics(world);
const bikeRig = new VanguardBikeRig(scene);
const sound = new CampusSoundEngine();

// Application State Machine (`above` | `mounting` | `riding` | `photo`)
const appState = {
  mode: "above",       // 'above' (Aerial Overlook) | 'mounting' (Swoop transition) | 'riding'
  view: localStorage.getItem("psau.view") || "bars", // 'bars' | 'chase'
  bareHud: params.get("hud") === "0",
  paused: false,
  photoOpen: false,
  genieOpen: false,
  quality: savedQuality,
  activeStation: campusData.stations.find((s) => s.id === initialStationId) || campusData.stations[3],
  discoveredFinds: new Set(JSON.parse(localStorage.getItem("psau.finds") || "[]")),
  usedDocks: new Set(JSON.parse(localStorage.getItem("psau.docks") || "[]")),
  // Aerial Overlook camera controls
  overlook: {
    x: 45,
    z: 25,
    dist: 560,
    yaw: -0.62,         // Angled Northeast so Mango Avenue & Mt. Arayat frame together!
    pitch: 0.72,
  },
  // Swoop transition interpolation
  swoop: {
    t: 0,
    duration: 1.35,
    fromPos: new THREE.Vector3(),
    fromQuat: new THREE.Quaternion(),
  },
  // Free-look camera offset while riding or in Photo Mode
  lookYaw: 0,
  lookPitch: 0,
  glanceBack: false,
  photoZoom: 54,
};

// Place bike at initial dock
bike.place(appState.activeStation.x, appState.activeStation.z, appState.activeStation.yaw);

// 4. Input Controller (Keyboard + Gamepad + Mouse Drag/Wheel + Touch)
const keysHeld = {
  left: false,
  right: false,
  go: false,
  brake: false,
  stand: false,
  hop: false,
  skid: false,
  lift: false,
};

const touchHeld = { left: false, right: false, go: false, brake: false, hop: false };

const MOVE_KEYS = {
  KeyW: "go",
  ArrowUp: "go",
  KeyS: "brake",
  ArrowDown: "brake",
  KeyA: "left",
  ArrowLeft: "left",
  KeyD: "right",
  ArrowRight: "right",
  ShiftLeft: "stand",
  ShiftRight: "stand",
  Space: "hop",
  KeyC: "skid",
  KeyX: "lift",
};

function clearHeldInputs() {
  for (const k of Object.keys(keysHeld)) keysHeld[k] = false;
  for (const k of Object.keys(touchHeld)) touchHeld[k] = false;
  appState.glanceBack = false;
}

// UI Elements
const uiEl = document.getElementById("ui");
const coverEl = document.getElementById("cover");
const overlookBar = document.getElementById("overlook-bar");
const dockPicker = document.getElementById("dock-picker");
const dockChipsEl = document.getElementById("dock-chips");
const hudHere = document.getElementById("hud-here");
const hudStreet = document.getElementById("hud-street");
const hudZone = document.getElementById("hud-zone");
const hudSurface = document.getElementById("hud-surface");
const hudCorner = document.getElementById("hud-corner");
const hudHints = document.getElementById("hud-hints");
const hudPace = document.getElementById("hud-pace");
const hudSpeed = document.getElementById("hud-speed");
const hudOdo = document.getElementById("hud-odo");
const hudClock = document.getElementById("hud-clock");
const hudToast = document.getElementById("hud-toast");
const toastTitle = document.getElementById("toast-title");
const toastLine = document.getElementById("toast-line");
const hudPrompt = document.getElementById("hud-prompt");
const promptText = document.getElementById("prompt-text");
const touchControlsEl = document.getElementById("touch-controls");
const minimapCanvas = document.getElementById("minimap-canvas");
const minimapCtx = minimapCanvas.getContext("2d");
const photoOverlay = document.getElementById("photo-overlay");
const photoCaption = document.getElementById("photo-caption");
const pauseModal = document.getElementById("pause-modal");
const pauseContent = document.getElementById("pause-content");
const navFindsCount = document.getElementById("nav-finds-count");
const genieModal = document.getElementById("genie-modal");

if (appState.bareHud) uiEl.classList.add("bare");

// Toast Queue
let toastTimeout = 0;
function showToast(title, line = "", durationMs = 4400) {
  toastTitle.textContent = title;
  toastLine.textContent = line;
  hudToast.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => {
    hudToast.hidden = true;
  }, durationMs);
}

function syncHudVisibility() {
  const inOverlook = appState.mode === "above";
  const inRide = appState.mode === "riding" || appState.mode === "mounting";

  overlookBar.hidden = !inOverlook || appState.photoOpen;
  dockPicker.hidden = !inOverlook || appState.photoOpen;

  hudHere.hidden = !inRide || appState.photoOpen;
  hudCorner.hidden = !inRide || appState.photoOpen;
  hudHints.hidden = !inRide || appState.photoOpen || isTouchDevice;
  hudPace.hidden = !inRide || appState.photoOpen;
  touchControlsEl.hidden = !inRide || appState.photoOpen || !isTouchDevice;

  const viewBtn = document.getElementById("btn-view-toggle");
  viewBtn.innerHTML = `${appState.view === "bars" ? "Handlebars" : "From behind"} <kbd>V</kbd>`;
  navFindsCount.textContent = `${appState.discoveredFinds.size} / ${campusData.finds.length}`;
}

// Populate 14 Vanguard Dock Chips in Overlook Drawer
function buildDockChips() {
  dockChipsEl.replaceChildren();
  for (const st of campusData.stations) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dock-chip";
    btn.id = `dock-chip-${st.id}`;
    btn.innerHTML = `<strong>${st.name}</strong><small>${st.zone} · ${st.docks} docks</small>`;
    btn.addEventListener("click", () => dropIntoStation(st));
    dockChipsEl.appendChild(btn);
  }
}
buildDockChips();

// Drop from Aerial Overlook onto a PSAU Vanguard Bicycle Dock
function dropIntoStation(station) {
  sound.ensureContext();
  appState.activeStation = station;
  appState.usedDocks.add(station.id);
  try {
    localStorage.setItem("psau.docks", JSON.stringify([...appState.usedDocks]));
  } catch {}

  bike.place(station.x, station.z, station.yaw);
  appState.lookYaw = 0;
  appState.lookPitch = 0;

  appState.swoop.fromPos.copy(camera.position);
  appState.swoop.fromQuat.copy(camera.quaternion);
  appState.swoop.t = 0;
  appState.mode = "mounting";
  syncHudVisibility();
  showToast(station.name, station.desc, 4800);
}

function openAerialMap() {
  clearHeldInputs();
  appState.mode = "above";
  appState.overlook.x = clamp(bike.x, -450, 550);
  appState.overlook.z = clamp(bike.z, -350, 350);
  appState.overlook.dist = 460;
  syncHudVisibility();
}

function toggleCameraView() {
  appState.view = appState.view === "bars" ? "chase" : "bars";
  try {
    localStorage.setItem("psau.view", appState.view);
  } catch {}
  syncHudVisibility();
}

// 5. Photo Mode (`P`)
function openPhotoMode() {
  if (appState.photoOpen) return;
  clearHeldInputs();
  appState.photoOpen = true;
  appState.paused = true;
  appState.photoZoom = camera.fov;
  const surf = world.surfaceAt(bike.x, bike.z);
  photoCaption.textContent = `${surf.roadName} · ${surf.zone}, PSAU Magalang`;
  photoOverlay.hidden = false;
  syncHudVisibility();
}

function closePhotoMode() {
  if (!appState.photoOpen) return;
  appState.photoOpen = false;
  appState.paused = false;
  camera.fov = appState.view === "bars" ? 64 : 58;
  camera.updateProjectionMatrix();
  photoOverlay.hidden = true;
  appState.lookYaw = 0;
  appState.lookPitch = 0;
  syncHudVisibility();
}

function savePhotoPng() {
  renderer.render(scene, camera);
  const url = viewCanvas.toDataURL("image/png");
  const a = document.createElement("a");
  a.href = url;
  a.download = `psau-bike-${Date.now()}.png`;
  a.click();
  showToast("Photo Saved", "Captured high-resolution PNG of Pampanga State Agricultural University.");
}

// 6. Pause / Settings / Finds / Controls / Credits Sheet (`Esc`)
let currentPauseTab = "settings";

function openPauseMenu(tab = "settings") {
  clearHeldInputs();
  appState.paused = true;
  currentPauseTab = tab;
  pauseModal.hidden = false;
  renderPauseTab(tab);
}

function closePauseMenu() {
  pauseModal.hidden = true;
  if (!appState.photoOpen && !appState.genieOpen) {
    appState.paused = false;
  }
}

function renderPauseTab(tab) {
  currentPauseTab = tab;
  for (const btn of pauseModal.querySelectorAll(".nav-item[data-tab]")) {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  }
  pauseContent.replaceChildren();

  if (tab === "settings") {
    pauseContent.innerHTML = `
      <h2>Settings &amp; Kapampangan Sky</h2>
      <p class="lead">Adjust time of day over Mount Arayat, camera perspective, sound synthesis, and rendering tier.</p>

      <div class="setting-row">
        <div class="setting-row-head">
          <label for="slider-tod">Time of Day</label>
          <output id="out-tod">${formatHour(world.hour)}</output>
        </div>
        <input id="slider-tod" type="range" min="0" max="23.75" step="0.25" value="${world.hour}" />
        <small id="desc-tod" style="color: var(--paper-200)">${skyDescription(world.hour)}</small>
      </div>

      <div class="setting-row">
        <div class="setting-row-head"><span>Camera Perspective</span></div>
        <div class="picks-group">
          <button type="button" class="pick-btn ${appState.view === "bars" ? "selected" : ""}" data-view="bars">Handlebars (First-Person LCD)</button>
          <button type="button" class="pick-btn ${appState.view === "chase" ? "selected" : ""}" data-view="chase">From Behind (Third-Person)</button>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-row-head"><span>Campus Audio &amp; Bike Foley</span></div>
        <div class="picks-group">
          <button type="button" class="pick-btn ${!sound.muted ? "selected" : ""}" data-mute="0">On (Pawls, Wind, Bell, Birds)</button>
          <button type="button" class="pick-btn ${sound.muted ? "selected" : ""}" data-mute="1">Muted</button>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-row-head"><span>Graphics Quality Tier</span></div>
        <div class="picks-group">
          ${["low", "standard", "high", "film"]
            .map(
              (q) =>
                `<button type="button" class="pick-btn ${appState.quality === q ? "selected" : ""}" data-q="${q}">${q[0].toUpperCase() + q.slice(1)}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-row-head"><span>Street &amp; Minimap HUD</span></div>
        <div class="picks-group">
          <button type="button" class="pick-btn ${!appState.bareHud ? "selected" : ""}" data-bare="0">Shown</button>
          <button type="button" class="pick-btn ${appState.bareHud ? "selected" : ""}" data-bare="1">Clean Cinema (H)</button>
        </div>
      </div>
    `;

    const slider = pauseContent.querySelector("#slider-tod");
    const outTod = pauseContent.querySelector("#out-tod");
    const descTod = pauseContent.querySelector("#desc-tod");
    slider.addEventListener("input", () => {
      const v = Number(slider.value);
      world.setTimeOfDay(v);
      outTod.textContent = formatHour(v);
      descTod.textContent = skyDescription(v);
    });

    pauseContent.querySelectorAll("[data-view]").forEach((b) =>
      b.addEventListener("click", () => {
        appState.view = b.dataset.view;
        localStorage.setItem("psau.view", appState.view);
        syncHudVisibility();
        renderPauseTab("settings");
      })
    );
    pauseContent.querySelectorAll("[data-mute]").forEach((b) =>
      b.addEventListener("click", () => {
        sound.ensureContext();
        sound.setMuted(b.dataset.mute === "1");
        renderPauseTab("settings");
      })
    );
    pauseContent.querySelectorAll("[data-q]").forEach((b) =>
      b.addEventListener("click", () => {
        appState.quality = b.dataset.q;
        localStorage.setItem("psau.quality", appState.quality);
        const ratio = appState.quality === "low" ? 1.0 : appState.quality === "film" ? 2.0 : 1.5;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ratio));
        renderer.shadowMap.enabled = appState.quality !== "low";
        renderPauseTab("settings");
      })
    );
    pauseContent.querySelectorAll("[data-bare]").forEach((b) =>
      b.addEventListener("click", () => {
        appState.bareHud = b.dataset.bare === "1";
        uiEl.classList.toggle("bare", appState.bareHud);
        renderPauseTab("settings");
      })
    );
  } else if (tab === "finds") {
    const itemsHtml = campusData.finds
      .map((f) => {
        const unlocked = appState.discoveredFinds.has(f.id);
        return `
          <div class="find-item ${unlocked ? "unlocked" : ""}">
            <strong>${unlocked ? "✓ " + f.title : "Locked Campus Find"}</strong>
            <span>${unlocked ? f.line : "Ride across PSAU's 500-hectare grounds, orchards, ponds, and foothills to discover this heritage spot."}</span>
          </div>
        `;
      })
      .join("");

    pauseContent.innerHTML = `
      <h2>PSAU Campus Finds &amp; Progress</h2>
      <p class="lead">${appState.discoveredFinds.size} of ${campusData.finds.length} heritage landmarks discovered · ${appState.usedDocks.size} of ${campusData.stations.length} Vanguard docks visited · ${(bike.odometerM / 1000).toFixed(2)} km ridden.</p>
      <div class="finds-grid">${itemsHtml}</div>
    `;
  } else if (tab === "controls") {
    pauseContent.innerHTML = `
      <h2>Bicycle &amp; World Controls</h2>
      <p class="lead">Supports keyboard + mouse drag, Xbox / PlayStation gamepads, and mobile touch controls.</p>
      <dl class="controls-dl">
        <dt><kbd>W</kbd> / <kbd>↑</kbd></dt><dd>Pedal forward (with dual-stroke crank cadence)</dd>
        <dt><kbd>A</kbd> <kbd>D</kbd> / <kbd>←</kbd> <kbd>→</kbd></dt><dd>Steer &amp; lean into turns (with realistic countersteer)</dd>
        <dt><kbd>S</kbd> / <kbd>↓</kbd></dt><dd>Brake (hold at standstill to back up)</dd>
        <dt><kbd>Shift</kbd></dt><dd>Stand on the pedals (+42% uphill &amp; sprint torque)</dd>
        <dt><kbd>Space</kbd></dt><dd>Bunny hop over curbs and orchard levees</dd>
        <dt><kbd>C</kbd></dt><dd>Rear-wheel skid</dd>
        <dt><kbd>X</kbd></dt><dd>Wheelie (or <kbd>X</kbd> + <kbd>S</kbd> for front-wheel stoppie)</dd>
        <dt><kbd>B</kbd></dt><dd>Ring polished brass handlebar bell</dd>
        <dt><kbd>V</kbd></dt><dd>Toggle camera: First-Person Handlebars LCD vs. From Behind</dd>
        <dt><kbd>Mouse Drag</kbd> / <kbd>Q</kbd></dt><dd>Look around freely or hold <kbd>Q</kbd> to glance behind</dd>
        <dt><kbd>E</kbd> / <kbd>R</kbd></dt><dd>Switch Vanguard bike dock (<kbd>E</kbd>) or recover to nearest road (<kbd>R</kbd>)</dd>
        <dt><kbd>M</kbd></dt><dd>Fly up to the Aerial PSAU Campus Map</dd>
        <dt><kbd>G</kbd></dt><dd>Launch <strong>Genie 4 (models/genie-4)</strong> Live Interactive World at current spot</dd>
        <dt><kbd>P</kbd> / <kbd>H</kbd></dt><dd>Photo Mode (<kbd>P</kbd>) · Hide all HUD (<kbd>H</kbd>)</dd>
      </dl>
    `;
  } else if (tab === "credits") {
    pauseContent.innerHTML = `
      <h2>Geospatial Data, Architecture &amp; Credits</h2>
      <p class="lead">Inspired by <code>bikenyc.netlify.app</code> — reverse-engineered with <strong>REA</strong> (<code>morluto/rea</code>) and rebuilt via <strong>Craft Anything</strong>'s Study → Build → Check → Ready clean-room methodology.</p>
      <div class="setting-row">
        <strong>Pampanga State Agricultural University (PSAU)</strong>
        <span style="font-size:13px; color:var(--paper-200)">Main Campus: PAC, Brgy. San Agustin &amp; Ayala, Magalang, Pampanga 2011, Philippines (15°13′08″N 120°41′43″E · Google Maps Plus Code <code>6M9V+RJ2</code>). Founded in 1885 as <em>Estación Pecuaria / La Granja Modelo de Luzon</em> at the western slope of Mount Arayat.</span>
      </div>
      <div class="setting-row">
        <strong>Map &amp; Building Footprints</strong>
        <span style="font-size:13px; color:var(--paper-200)">© OpenStreetMap contributors (ODbL 1.0) — 830 real building polygons, 97 campus road &amp; orchard trail polylines, 14 CASTech aquaculture ponds, and sports pitches projected into metric space and cross-referenced with Google Maps campus landmarks.</span>
      </div>
      <div class="setting-row">
        <strong>Genie 4 Live Interactive World</strong>
        <span style="font-size:13px; color:var(--paper-200)">Powered by <code>@google/genai</code> (<code>v1beta</code>) and <code>models/genie-4</code> over WebRTC / WebSocket using backend-minted ephemeral interaction tokens (<code>interactions.authTokens.create</code>).</span>
      </div>
    `;
  }
}

// 7. Genie 4 (`models/genie-4`) Live Interactive World Portal (`G`)
const genieVideoEl = document.getElementById("genie-video");
const genieWsCanvasEl = document.getElementById("genie-ws-canvas");
const genieRefPreview = document.getElementById("genie-ref-preview");
const genieStatusMsg = document.getElementById("genie-status-msg");
const geniePromptInput = document.getElementById("genie-prompt-input");
const genieLandmarkTitle = document.getElementById("genie-landmark-title");
const genieTimerEl = document.getElementById("genie-timer");
const btnGenieStart = document.getElementById("btn-genie-start");
const btnGenieStop = document.getElementById("btn-genie-stop");
const btnGenieSteer = document.getElementById("btn-genie-steer");
const genieSteerInput = document.getElementById("genie-steer-input");
const genieUseRef = document.getElementById("genie-use-ref");
const genieTransportSelect = document.getElementById("genie-transport-select");

let latestCapturedFrame = null;
let genieCountdownInterval = 0;
let genieRemainingSec = 120;

const genieController = new GenieWorldController({
  videoEl: genieVideoEl,
  wsCanvasEl: genieWsCanvasEl,
  onStatus: (msg) => {
    genieStatusMsg.textContent = msg;
  },
  onEnded: () => {
    clearInterval(genieCountdownInterval);
    genieTimerEl.hidden = true;
    btnGenieStart.disabled = false;
    btnGenieStop.disabled = true;
    btnGenieSteer.disabled = true;
    genieSteerInput.disabled = true;
  },
});

async function openGenieModal() {
  clearHeldInputs();
  closePauseMenu();
  renderer.render(scene, camera);
  latestCapturedFrame = captureViewportForGenie(viewCanvas);

  genieRefPreview.src = latestCapturedFrame.dataUrl;
  genieRefPreview.hidden = false;

  const nearestSt = world.nearestStation(bike.x, bike.z, 9999) || appState.activeStation;
  genieLandmarkTitle.textContent = `Genie 4 Live World · ${nearestSt.name}`;
  geniePromptInput.value = nearestSt.geniePrompt;

  appState.genieOpen = true;
  appState.paused = true;
  genieModal.hidden = false;

  const status = await genieController.checkServerConfigured();
  if (!status.configured) {
    genieStatusMsg.textContent =
      `Captured 16:9 PSAU frame (${(latestCapturedFrame.rawBytes / 1024).toFixed(1)} KB < 42 KB WebRTC cap). ` +
      `Set GEMINI_API_KEY (paid Gemini API tier) in your server environment to stream live 24 fps 720p models/genie-4 video + 48 kHz audio.`;
  } else {
    genieStatusMsg.textContent =
      `Server GEMINI_API_KEY ready! Captured 16:9 PSAU viewport (${(latestCapturedFrame.rawBytes / 1024).toFixed(1)} KB). Press "Start Live World" to launch models/genie-4.`;
  }
}

async function closeGenieModal() {
  clearInterval(genieCountdownInterval);
  if (genieController.active) {
    await genieController.stop();
  }
  genieTimerEl.hidden = true;
  genieModal.hidden = true;
  appState.genieOpen = false;
  appState.paused = false;
}

btnGenieStart.addEventListener("click", async () => {
  btnGenieStart.disabled = true;
  try {
    await genieController.start({
      promptText: geniePromptInput.value.trim(),
      referenceImageBase64: genieUseRef.checked ? latestCapturedFrame?.base64 : null,
      transport: genieTransportSelect.value,
    });
    genieRefPreview.hidden = true;
    btnGenieStop.disabled = false;
    btnGenieSteer.disabled = false;
    genieSteerInput.disabled = false;

    genieRemainingSec = 120;
    genieTimerEl.hidden = false;
    genieTimerEl.textContent = "02:00";
    clearInterval(genieCountdownInterval);
    genieCountdownInterval = window.setInterval(() => {
      genieRemainingSec = Math.max(0, genieRemainingSec - 1);
      const m = String(Math.floor(genieRemainingSec / 60)).padStart(2, "0");
      const s = String(genieRemainingSec % 60).padStart(2, "0");
      genieTimerEl.textContent = `${m}:${s}`;
      if (genieRemainingSec <= 0) {
        clearInterval(genieCountdownInterval);
        void genieController.stop();
      }
    }, 1000);
  } catch (err) {
    btnGenieStart.disabled = false;
    genieRefPreview.hidden = false;
    genieStatusMsg.textContent = err.message || String(err);
  }
});

btnGenieStop.addEventListener("click", async () => {
  clearInterval(genieCountdownInterval);
  await genieController.stop();
  genieRefPreview.hidden = false;
  genieTimerEl.hidden = true;
  btnGenieStart.disabled = false;
  btnGenieStop.disabled = true;
  btnGenieSteer.disabled = true;
  genieSteerInput.disabled = true;
});

btnGenieSteer.addEventListener("click", () => {
  if (genieSteerInput.value.trim()) {
    void genieController.steer(genieSteerInput.value);
    genieSteerInput.value = "";
  }
});

genieSteerInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && genieSteerInput.value.trim()) {
    e.preventDefault();
    void genieController.steer(genieSteerInput.value);
    genieSteerInput.value = "";
  }
});

document.querySelectorAll(".preset-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    const text = chip.dataset.steer;
    if (genieController.active) {
      void genieController.steer(text);
    } else {
      geniePromptInput.value = `${geniePromptInput.value.trim()} ${text}`;
    }
  });
});

document.getElementById("btn-genie-close").addEventListener("click", () => void closeGenieModal());
document.getElementById("btn-genie-open").addEventListener("click", () => void openGenieModal());
document.getElementById("btn-overlook-genie").addEventListener("click", () => void openGenieModal());

// 8. Wire HUD & Pause Buttons
document.getElementById("btn-quick-drop").addEventListener("click", () => {
  dropIntoStation(campusData.stations[3]); // University Library & Mango Avenue
});
document.getElementById("btn-minimap").addEventListener("click", openAerialMap);
document.getElementById("btn-view-toggle").addEventListener("click", toggleCameraView);
document.getElementById("btn-bell").addEventListener("click", () => sound.ringBell());
document.getElementById("btn-pause").addEventListener("click", () => openPauseMenu("settings"));
document.getElementById("btn-photo-save").addEventListener("click", savePhotoPng);
document.getElementById("btn-photo-close").addEventListener("click", closePhotoMode);

pauseModal.querySelectorAll(".nav-item[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const t = btn.dataset.tab;
    if (t === "ride") closePauseMenu();
    else if (t === "map") {
      closePauseMenu();
      openAerialMap();
    } else if (t === "photo") {
      closePauseMenu();
      openPhotoMode();
    } else if (t === "genie") {
      void openGenieModal();
    } else {
      renderPauseTab(t);
    }
  });
});

pauseModal.addEventListener("click", (e) => {
  if (e.target === pauseModal) closePauseMenu();
});

// Wire Mobile Touch Buttons
function bindTouchHold(id, key) {
  const el = document.getElementById(id);
  if (!el) return;
  const set = (val) => (e) => {
    e.preventDefault();
    sound.ensureContext();
    touchHeld[key] = val;
  };
  el.addEventListener("pointerdown", set(true));
  el.addEventListener("pointerup", set(false));
  el.addEventListener("pointercancel", set(false));
  el.addEventListener("pointerleave", set(false));
}
bindTouchHold("touch-left-btn", "left");
bindTouchHold("touch-right-btn", "right");
bindTouchHold("touch-go-btn", "go");
bindTouchHold("touch-brake-btn", "brake");
bindTouchHold("touch-hop-btn", "hop");

// 9. Keyboard & Mouse Interactions (Overlook Panning/Picking + Riding Controls)
window.addEventListener("keydown", (e) => {
  if (appState.genieOpen) {
    if (e.code === "Escape") {
      e.preventDefault();
      void closeGenieModal();
    }
    return;
  }

  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

  if (appState.photoOpen) {
    if (e.code === "Enter") {
      e.preventDefault();
      savePhotoPng();
    } else if (e.code === "Escape" || e.code === "KeyP") {
      e.preventDefault();
      closePhotoMode();
    }
    return;
  }

  if (!pauseModal.hidden) {
    if (e.code === "Escape") {
      e.preventDefault();
      closePauseMenu();
    }
    return;
  }

  if (e.code in MOVE_KEYS) {
    sound.ensureContext();
    keysHeld[MOVE_KEYS[e.code]] = true;
    if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
    return;
  }

  if (e.repeat) return;

  switch (e.code) {
    case "KeyB":
      sound.ringBell();
      break;
    case "KeyV":
      if (appState.mode === "riding") toggleCameraView();
      break;
    case "KeyM":
      if (appState.mode === "riding") openAerialMap();
      else dropIntoStation(appState.activeStation);
      break;
    case "KeyG":
      void openGenieModal();
      break;
    case "KeyP":
      if (appState.mode === "riding") openPhotoMode();
      break;
    case "KeyH":
      appState.bareHud = !appState.bareHud;
      uiEl.classList.toggle("bare", appState.bareHud);
      break;
    case "KeyQ":
      appState.glanceBack = true;
      break;
    case "KeyR":
      if (appState.mode === "riding") {
        const st = world.nearestStation(bike.x, bike.z, 9999) || appState.activeStation;
        bike.place(st.x, st.z, st.yaw);
        showToast("Recovered to Campus Dock", st.name);
      }
      break;
    case "KeyE":
    case "Enter":
      if (appState.mode === "above") {
        dropIntoStation(appState.activeStation);
      } else if (appState.mode === "riding") {
        const near = world.nearestStation(bike.x, bike.z, 15);
        if (near) openAerialMap();
      }
      break;
    case "Escape":
      openPauseMenu("settings");
      break;
  }
});

window.addEventListener("keyup", (e) => {
  if (e.code in MOVE_KEYS) {
    keysHeld[MOVE_KEYS[e.code]] = false;
  } else if (e.code === "KeyQ") {
    appState.glanceBack = false;
  }
});

window.addEventListener("blur", clearHeldInputs);

// Pointer Dragging & Raycast Picking on `#view`
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
let dragState = null;

viewCanvas.addEventListener("pointerdown", (e) => {
  sound.ensureContext();
  dragState = {
    startX: e.clientX,
    startY: e.clientY,
    lastX: e.clientX,
    lastY: e.clientY,
    moved: false,
    button: e.button,
  };
});

window.addEventListener("pointermove", (e) => {
  if (!dragState) return;
  const dx = e.clientX - dragState.lastX;
  const dy = e.clientY - dragState.lastY;
  dragState.lastX = e.clientX;
  dragState.lastY = e.clientY;

  if (Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) > 5) {
    dragState.moved = true;
  }

  if (appState.mode === "above" && !appState.photoOpen) {
    if (e.buttons === 2 || e.shiftKey) {
      appState.overlook.yaw -= dx * 0.005;
      appState.overlook.pitch = clamp(appState.overlook.pitch + dy * 0.004, 0.32, 1.32);
    } else {
      const panScale = appState.overlook.dist * 0.0014;
      const c = Math.cos(appState.overlook.yaw);
      const s = Math.sin(appState.overlook.yaw);
      appState.overlook.x = clamp(appState.overlook.x - (dx * c + dy * s) * panScale, -750, 820);
      appState.overlook.z = clamp(appState.overlook.z - (-dx * s + dy * c) * panScale, -520, 560);
    }
  } else if (appState.mode === "riding" || appState.photoOpen) {
    appState.lookYaw = clamp(appState.lookYaw - dx * 0.0042, -2.4, 2.4);
    appState.lookPitch = clamp(appState.lookPitch - dy * 0.0034, -0.75, 0.85);
  }
});

window.addEventListener("pointerup", (e) => {
  if (!dragState) return;
  const wasClick = !dragState.moved && e.target === viewCanvas;
  dragState = null;

  if (wasClick && appState.mode === "above" && !appState.paused) {
    pointerNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointerNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);

    // 1. Did the user click directly on a Vanguard Bike-Share Dock beacon?
    const dockHits = raycaster.intersectObjects(world.dockMeshes, false);
    if (dockHits.length && dockHits[0].object.userData.station) {
      dropIntoStation(dockHits[0].object.userData.station);
      return;
    }

    // 2. Otherwise intersect ground plane and snap to nearest road or dock!
    const groundHits = raycaster.intersectObjects(scene.children, true);
    const hit = groundHits.find((h) => h.point && Math.abs(h.point.x) < 900 && Math.abs(h.point.z) < 620);
    if (hit) {
      const nearSt = world.nearestStation(hit.point.x, hit.point.z, 55);
      if (nearSt) {
        dropIntoStation(nearSt);
      } else {
        // Land right where they clicked on the PSAU campus!
        const customSpot = {
          id: "custom-drop",
          name: world.surfaceAt(hit.point.x, hit.point.z).roadName,
          zone: world.surfaceAt(hit.point.x, hit.point.z).zone,
          x: hit.point.x,
          z: hit.point.z,
          yaw: 1.35,
          desc: "Dropped directly onto Pampanga State Agricultural University grounds.",
          geniePrompt: appState.activeStation.geniePrompt,
        };
        dropIntoStation(customSpot);
      }
    }
  } else if (!appState.photoOpen) {
    // Gently spring free-look back toward forward riding direction when released
  }
});

viewCanvas.addEventListener("contextmenu", (e) => e.preventDefault());

viewCanvas.addEventListener(
  "wheel",
  (e) => {
    if (appState.mode === "above" && !appState.paused) {
      e.preventDefault();
      appState.overlook.dist = clamp(appState.overlook.dist * (1 + e.deltaY * 0.001), 130, 1150);
    } else if (appState.photoOpen) {
      e.preventDefault();
      appState.photoZoom = clamp(appState.photoZoom + e.deltaY * 0.03, 24, 85);
      camera.fov = appState.photoZoom;
      camera.updateProjectionMatrix();
    }
  },
  { passive: false }
);

// 10. Poll Gamepad + Merge Keyboard/Touch Controls
function sampleRideControls() {
  let steer = (keysHeld.right || touchHeld.right ? 1 : 0) - (keysHeld.left || touchHeld.left ? 1 : 0);
  let go = keysHeld.go || touchHeld.go ? 1 : 0;
  let brake = keysHeld.brake || touchHeld.brake ? 1 : 0;
  let stand = keysHeld.stand;
  let hop = keysHeld.hop || touchHeld.hop;
  let skid = keysHeld.skid;
  let lift = keysHeld.lift;

  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const gp of pads) {
    if (!gp || !gp.connected) continue;
    const ax0 = Math.abs(gp.axes[0] || 0) > 0.14 ? gp.axes[0] : 0;
    steer = clamp(steer + ax0, -1, 1);
    go = Math.max(go, gp.buttons[7]?.value || 0);
    brake = Math.max(brake, gp.buttons[6]?.value || 0);
    stand = stand || Boolean(gp.buttons[5]?.pressed);
    hop = hop || Boolean(gp.buttons[0]?.pressed);
    skid = skid || Boolean(gp.buttons[4]?.pressed);
    lift = lift || Boolean(gp.buttons[2]?.pressed);
  }

  return { steer, go, brake, stand, hop, skid, lift };
}

// 11. Render 2D Live Minimap (`#minimap-canvas`)
function drawMinimap() {
  const ctx = minimapCtx;
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  ctx.fillStyle = "#14291c";
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w / 2, h / 2);
  // Rotate minimap with rider heading (up = forward)
  ctx.rotate(bike.yaw);
  const scale = 0.24; // 1m = 0.24px (~280m radius view)
  ctx.translate(-bike.x * scale, -bike.z * scale);

  // Ponds
  ctx.fillStyle = "#2d7c70";
  for (const a of campusData.areas) {
    if (a.kind !== "water" || a.pts.length < 3) continue;
    ctx.beginPath();
    a.pts.forEach(([x, z], idx) => {
      if (idx === 0) ctx.moveTo(x * scale, z * scale);
      else ctx.lineTo(x * scale, z * scale);
    });
    ctx.closePath();
    ctx.fill();
  }

  // Academic Oval
  ctx.strokeStyle = "#c95b40";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.ellipse(436 * scale, 122 * scale, 76 * scale, 46 * scale, 0.37, 0, Math.PI * 2);
  ctx.stroke();

  // Roads
  ctx.strokeStyle = "#c8cfc6";
  ctx.lineCap = "round";
  for (const r of campusData.roads) {
    ctx.lineWidth = Math.max(1.2, r.width * scale * 0.65);
    ctx.beginPath();
    r.pts.forEach(([x, z], idx) => {
      if (idx === 0) ctx.moveTo(x * scale, z * scale);
      else ctx.lineTo(x * scale, z * scale);
    });
    ctx.stroke();
  }

  // Vanguard Bike Docks
  ctx.fillStyle = "#eab338";
  for (const st of campusData.stations) {
    ctx.beginPath();
    ctx.arc(st.x * scale, st.z * scale, 2.8, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // Center Rider Chevron
  ctx.fillStyle = "#eab338";
  ctx.beginPath();
  ctx.moveTo(w / 2, h / 2 - 7);
  ctx.lineTo(w / 2 - 5.5, h / 2 + 6);
  ctx.lineTo(w / 2, h / 2 + 3);
  ctx.lineTo(w / 2 + 5.5, h / 2 + 6);
  ctx.closePath();
  ctx.fill();
}

// 12. Camera Pose Computation (Overlook, Swoop, First-Person Handlebars LCD, Chase)
const camTargetPos = new THREE.Vector3();
const camTargetQuat = new THREE.Quaternion();
const camEuler = new THREE.Euler(0, 0, 0, "YXZ");

function computeRideCameraPose(outPos, outQuat) {
  const yawOffset = appState.glanceBack ? Math.PI : appState.lookYaw;

  if (appState.view === "bars") {
    // First-Person Rider Eye right above saddle looking over the green-and-gold handlebars & stem LCD!
    const standUp = bike.standing * 0.14;
    const localEye = new THREE.Vector3(
      -Math.sin(bike.lean) * 0.42,
      1.48 + standUp + bike.give * 0.5,
      0.14
    );
    localEye.applyAxisAngle(new THREE.Vector3(0, 1, 0), -bike.yaw);
    outPos.set(bike.x + localEye.x, bike.y + localEye.y, bike.z + localEye.z);

    camEuler.set(
      -0.11 + bike.pitch * 0.65 + appState.lookPitch,
      -bike.yaw + yawOffset,
      -bike.lean * 0.58,
      "YXZ"
    );
    outQuat.setFromEuler(camEuler);
  } else {
    // Third-Person Chase Camera
    const dist = 3.6 + Math.min(1.1, Math.abs(bike.speed) * 0.08);
    const totalYaw = bike.yaw - yawOffset;
    const cx = bike.x - Math.sin(totalYaw) * dist;
    const cz = bike.z + Math.cos(totalYaw) * dist;
    const groundAtCam = world.elevationAt(cx, cz);
    const cy = Math.max(groundAtCam + 0.8, bike.y + 1.85 - appState.lookPitch * 1.6);
    outPos.set(cx, cy, cz);

    const lookAtPt = new THREE.Vector3(
      bike.x + Math.sin(bike.yaw) * 2.4,
      bike.y + 1.15,
      bike.z - Math.cos(bike.yaw) * 2.4
    );
    const m = new THREE.Matrix4().lookAt(outPos, lookAtPt, new THREE.Vector3(0, 1, 0));
    outQuat.setFromRotationMatrix(m);
  }
}

// 13. Check Campus Heritage "Finds" Discovery
let lastRoadShown = "";
function checkDiscoveriesAndHud() {
  const surf = world.surfaceAt(bike.x, bike.z);
  const elevAsl = Math.round(campusData.origin.elevationBaseM + bike.y);
  const surfProfile = SURFACE_PROFILES[surf.surface] || SURFACE_PROFILES.concrete;

  hudStreet.textContent = surf.roadName;
  hudZone.textContent = surf.zone;
  hudSurface.textContent = `${surfProfile.label} · Elev ${elevAsl} m`;

  hudSpeed.textContent = String(Math.round(Math.abs(bike.speed) * 3.6));
  hudOdo.textContent = `${(bike.odometerM / 1000).toFixed(2)} km`;
  hudClock.textContent = formatHour(world.hour);

  if (surf.roadName && surf.roadName !== lastRoadShown && surf.roadName !== "PSAU Green Grounds") {
    lastRoadShown = surf.roadName;
  }

  // Check proximity to Vanguard Bike-Share Docks
  const nearDock = world.nearestStation(bike.x, bike.z, 13);
  if (nearDock && Math.abs(bike.speed) < 3.5) {
    hudPrompt.hidden = false;
    promptText.innerHTML = `Near <strong>${nearDock.name}</strong> · Press <kbd>E</kbd> for Campus Map or <kbd>G</kbd> for Genie 4 World`;
  } else {
    hudPrompt.hidden = true;
  }

  // Check proximity to 8 Campus Heritage "Finds"
  for (const f of campusData.finds) {
    if (appState.discoveredFinds.has(f.id)) continue;
    const d = Math.hypot(bike.x - f.x, bike.z - f.z);
    if (d <= f.radius) {
      appState.discoveredFinds.add(f.id);
      try {
        localStorage.setItem("psau.finds", JSON.stringify([...appState.discoveredFinds]));
      } catch {}
      navFindsCount.textContent = `${appState.discoveredFinds.size} / ${campusData.finds.length}`;
      sound.ringBell();
      showToast(`Campus Find (${appState.discoveredFinds.size}/${campusData.finds.length}): ${f.title}`, f.line, 6000);
    }
  }
}

// 14. Resize Handler
window.addEventListener("resize", () => {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
});

// 15. Main Fixed-Timestep Simulation & Frame Loop
let lastTime = performance.now();
let accumulator = 0;
const FIXED_DT = 1 / 60;
let hudTick = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;
  const elapsed = now / 1000;

  if (!appState.paused) {
    world.updateAnimations(rawDt, elapsed);

    if (appState.mode === "above") {
      // Smooth Aerial Campus Overlook framing PSAU & Mount Arayat
      const { x, z, dist, yaw, pitch } = appState.overlook;
      const targetY = world.elevationAt(x, z);
      const horiz = Math.cos(pitch) * dist;
      const camX = x - Math.sin(yaw) * horiz;
      const camZ = z + Math.cos(yaw) * horiz;
      const camY = targetY + Math.sin(pitch) * dist;

      camera.position.lerp(new THREE.Vector3(camX, camY, camZ), 1 - Math.exp(-rawDt * 8));
      camera.lookAt(x, targetY + 4, z);
      if (camera.fov !== 50) {
        camera.fov = 50;
        camera.updateProjectionMatrix();
      }
      world.updateSunShadowTarget(x, z);
      bikeRig.update(bike, appState.view, "above");
    } else if (appState.mode === "mounting") {
      // Smooth swoop from aerial overlook down onto the Vanguard Bicycle!
      appState.swoop.t = Math.min(1, appState.swoop.t + rawDt / appState.swoop.duration);
      const s = appState.swoop.t;
      const ease = s < 0.5 ? 4 * s * s * s : 1 - Math.pow(-2 * s + 2, 3) / 2;

      bikeRig.update(bike, appState.view, "mounting");
      computeRideCameraPose(camTargetPos, camTargetQuat);

      camera.position.lerpVectors(appState.swoop.fromPos, camTargetPos, ease);
      camera.quaternion.slerpQuaternions(appState.swoop.fromQuat, camTargetQuat, ease);

      const targetFov = appState.view === "bars" ? 64 : 58;
      camera.fov = 50 + (targetFov - 50) * ease;
      camera.updateProjectionMatrix();
      world.updateSunShadowTarget(bike.x, bike.z);

      if (appState.swoop.t >= 1) {
        appState.mode = "riding";
        syncHudVisibility();
      }
    } else if (appState.mode === "riding") {
      const controls = sampleRideControls();
      accumulator += rawDt;
      while (accumulator >= FIXED_DT) {
        bike.step(FIXED_DT, controls, (imp) => sound.playBump(imp));
        accumulator -= FIXED_DT;
      }

      // Gently center free-look when moving and not dragging mouse
      if (!dragState && Math.abs(bike.speed) > 0.8) {
        appState.lookYaw *= Math.exp(-rawDt * 2.8);
        appState.lookPitch *= Math.exp(-rawDt * 2.8);
      }

      bikeRig.update(bike, appState.view, "riding");
      computeRideCameraPose(camTargetPos, camTargetQuat);

      const targetFov = (appState.view === "bars" ? 64 : 58) + Math.min(7, Math.abs(bike.speed) * 0.45);
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-rawDt * 6));
        camera.updateProjectionMatrix();
      }

      camera.position.copy(camTargetPos);
      camera.quaternion.copy(camTargetQuat);
      world.updateSunShadowTarget(bike.x, bike.z);

      hudTick += rawDt;
      if (hudTick >= 0.08) {
        hudTick = 0;
        checkDiscoveriesAndHud();
        drawMinimap();
      }
    }

    sound.update(bike, appState.mode, world.hour);
  } else if (appState.photoOpen) {
    // Allow orbiting camera around the cyclist while paused in Photo Mode!
    const dist = 3.4;
    const yaw = bike.yaw - appState.lookYaw;
    const pitch = clamp(0.25 - appState.lookPitch, -0.1, 1.25);
    const cx = bike.x - Math.sin(yaw) * Math.cos(pitch) * dist;
    const cz = bike.z + Math.cos(yaw) * Math.cos(pitch) * dist;
    const cy = Math.max(world.elevationAt(cx, cz) + 0.35, bike.y + 1.0 + Math.sin(pitch) * dist);
    camera.position.set(cx, cy, cz);
    camera.lookAt(bike.x, bike.y + 0.95, bike.z);
    bikeRig.update(bike, "chase", "riding");
  }

  renderer.render(scene, camera);
}

// Boot handoff from `#cover` -> `#view` + `#ui`
window.setTimeout(() => {
  // Position initial overlook camera cleanly before revealing
  const { x, z, dist, yaw, pitch } = appState.overlook;
  const ty = world.elevationAt(x, z);
  camera.position.set(
    x - Math.sin(yaw) * Math.cos(pitch) * dist,
    ty + Math.sin(pitch) * dist,
    z + Math.cos(yaw) * Math.cos(pitch) * dist
  );
  camera.lookAt(x, ty + 4, z);
  renderer.render(scene, camera);

  uiEl.classList.remove("under");
  syncHudVisibility();
  coverEl.classList.add("gone");
  window.setTimeout(() => {
    stopCoverAnim();
    coverEl.remove();
  }, 520);

  if (startRidingImmediately) {
    dropIntoStation(appState.activeStation);
  }
}, 650);

// Expose debug handle (matching bikenyc's `window.__fw`)
window.__psauBike = { world, bike, bikeRig, appState, campusData };

requestAnimationFrame(animate);
