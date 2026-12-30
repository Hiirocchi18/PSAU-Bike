import * as THREE from "three";
import earcut from "earcut";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { TextureLibrary } from "./textures.js";

/**
 * PSAU Magalang 3D Campus World & Bicycle Rig Builder
 * Projects real OpenStreetMap + Google Maps verified footprints (830 buildings,
 * 97 road/trail polylines, 54 ponds/courts/track/orchards, 14 Vanguard Bike-Share
 * docks) onto a continuous western-foothill terrain rising toward Mount Arayat (1,026 m).
 */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function distToSegmentSq(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz || 1e-6;
  const t = clamp(((px - ax) * vx + (pz - az) * vz) / lenSq, 0, 1);
  const dx = px - (ax + vx * t);
  const dz = pz - (az + vz * t);
  return dx * dx + dz * dz;
}

function pointInPoly(px, pz, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1];
    const xj = ring[j][0], zj = ring[j][1];
    const intersect = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Continuous terrain heightfield:
 * - Magalang town approach on the west (`x = -900`) sits ~34m ASL (`local y = -2.2m`)
 * - Academic Core (`x = 0, z = 0`) sits ~38.5m ASL (`local y = 0.0m`)
 * - Rises gently eastward up the western apron of Mt. Arayat (`x = +700` -> `local y = +22m`)
 * - Beyond `x > +950`, sweeps dramatically into Mt. Arayat's 1,026m volcanic cone & western crater amphitheatre!
 */
export function campusElevationAt(x, z) {
  // Base foothill gradient (west to east)
  let y = x * 0.0145;
  if (x > 250) {
    const e = (x - 250) / 700;
    y += e * e * 14.5;
  }
  // Keep Academic Oval athletic field flat & rideable around (445, 125)
  const dOval = Math.hypot((x - 442) / 135, (z - 135) / 120);
  if (dOval < 1.35) {
    const flatY = 442 * 0.0145 + ((442 - 250) / 700) ** 2 * 14.5;
    const blend = clamp(1 - dOval / 1.35, 0, 1);
    y = y * (1 - blend * 0.82) + flatY * (blend * 0.82);
  }
  // Subtle natural rolling micro-undulation outside central plaza
  y += Math.sin(x * 0.0065) * Math.cos(z * 0.0075) * 0.55;

  // Mount Arayat (Bundok Arayat) monumental volcanic peak centered at (3650, 820)
  const dxA = x - 3550;
  const dzA = z - 680;
  const rA = Math.hypot(dxA, dzA);
  if (rA < 2650) {
    const u = 1 - rA / 2650;
    let cone = 890 * Math.pow(u, 2.15);
    // Ridges & eroded volcanic gullies
    const theta = Math.atan2(dzA, dxA);
    cone *= 1 + 0.08 * Math.sin(theta * 5 + 0.7) + 0.05 * Math.cos(theta * 9 - 1.2);
    // Western collapsed summit amphitheatre + twin North/South peaks!
    const northPeak = 135 * Math.exp(-((dxA + 120) ** 2 + (dzA + 260) ** 2) / 115000);
    const southPeak = 105 * Math.exp(-((dxA - 90) ** 2 + (dzA - 280) ** 2) / 125000);
    const westernBreach = -155 * Math.exp(-((dxA + 340) ** 2 + (dzA - 20) ** 2) / 95000);
    y += Math.max(0, cone + northPeak + southPeak + westernBreach);
  }
  return y;
}

export class PsauCampusWorld {
  constructor(scene, data) {
    this.scene = scene;
    this.data = data;
    this.colliders = []; // Spatial grid or AABB + polygon colliders
    this.grid = new Map();
    this.CELL = 40;
    this.roadSpatial = new Map();
    this.pondPolys = [];
    this.areaPolys = [];
    this.dockMeshes = [];
    this.lampLights = [];
    this.lampBulbsMat = null;
    this.skyColors = {};
    this.npcs = [];
    this.tex = new TextureLibrary();

    this._buildSkyAndLighting();
    this._buildTerrainAndMountArayat();
    this._buildAreasAndPonds();
    this._buildRoadNetwork();
    this._buildBuildings();
    this._buildMainGateArch();
    this._buildVanguardDocks();
    this._buildTropicalVegetation();
    this._buildCampusLife();
  }

  _gridKey(gx, gz) {
    return `${gx},${gz}`;
  }

  _insertCollider(col) {
    this.colliders.push(col);
    const x0 = Math.floor(col.minX / this.CELL);
    const x1 = Math.floor(col.maxX / this.CELL);
    const z0 = Math.floor(col.minZ / this.CELL);
    const z1 = Math.floor(col.maxZ / this.CELL);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const k = this._gridKey(gx, gz);
        let arr = this.grid.get(k);
        if (!arr) {
          arr = [];
          this.grid.set(k, arr);
        }
        arr.push(col);
      }
    }
  }

  elevationAt(x, z) {
    return campusElevationAt(x, z);
  }

  surfaceAt(x, z) {
    const gx = Math.floor(x / this.CELL);
    const gz = Math.floor(z / this.CELL);
    let bestRoad = null;
    let bestDistSq = Infinity;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const segs = this.roadSpatial.get(this._gridKey(gx + dx, gz + dz));
        if (!segs) continue;
        for (const s of segs) {
          const dSq = distToSegmentSq(x, z, s.ax, s.az, s.bx, s.bz);
          const halfW = s.width * 0.58;
          if (dSq <= halfW * halfW && dSq < bestDistSq) {
            bestDistSq = dSq;
            bestRoad = s;
          }
        }
      }
    }

    if (bestRoad) {
      return {
        surface: bestRoad.surface,
        roadName: bestRoad.name || "Campus Walkway",
        zone: this._nearestZone(x, z),
      };
    }

    for (const a of this.areaPolys) {
      if (x >= a.minX && x <= a.maxX && z >= a.minZ && z <= a.maxZ && pointInPoly(x, z, a.pts)) {
        return {
          surface: a.surface === "water" ? "dirt" : a.surface,
          roadName: a.name || (a.kind === "running_track" ? "PSAU Academic Oval" : a.kind === "orchard" ? "Aglibut Tamarind Orchard" : "Campus Grounds"),
          zone: this._nearestZone(x, z),
        };
      }
    }

    return {
      surface: "grass",
      roadName: "PSAU Green Grounds",
      zone: this._nearestZone(x, z),
    };
  }

  _nearestZone(x, z) {
    let best = this.data.stations[0];
    let bestD = Infinity;
    for (const st of this.data.stations) {
      const d = (st.x - x) ** 2 + (st.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = st;
      }
    }
    return best ? best.zone : "Magalang, Pampanga";
  }

  nearestStation(x, z, maxDist = 18) {
    let best = null;
    let bestD = maxDist * maxDist;
    for (const st of this.data.stations) {
      const d = (st.x - x) ** 2 + (st.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = st;
      }
    }
    return best;
  }

  resolveCollisions(bikeState, radius = 0.52) {
    const gx = Math.floor(bikeState.x / this.CELL);
    const gz = Math.floor(bikeState.z / this.CELL);
    let hitInfo = null;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.grid.get(this._gridKey(gx + dx, gz + dz));
        if (!list) continue;
        for (const c of list) {
          if (
            bikeState.x + radius < c.minX ||
            bikeState.x - radius > c.maxX ||
            bikeState.z + radius < c.minZ ||
            bikeState.z - radius > c.maxZ
          ) {
            continue;
          }
          // Check distance to polygon edges or point inside polygon
          const inside = pointInPoly(bikeState.x, bikeState.z, c.pts);
          let minEdgeSq = Infinity;
          let pushX = 0;
          let pushZ = 0;

          for (let i = 0; i < c.pts.length; i++) {
            const [ax, az] = c.pts[i];
            const [bx, bz] = c.pts[(i + 1) % c.pts.length];
            const vx = bx - ax;
            const vz = bz - az;
            const lenSq = vx * vx + vz * vz || 1e-6;
            const t = clamp(((bikeState.x - ax) * vx + (bikeState.z - az) * vz) / lenSq, 0, 1);
            const cx = ax + vx * t;
            const cz = az + vz * t;
            const ex = bikeState.x - cx;
            const ez = bikeState.z - cz;
            const dSq = ex * ex + ez * ez;
            if (dSq < minEdgeSq) {
              minEdgeSq = dSq;
              const d = Math.sqrt(dSq) || 0.001;
              if (inside) {
                pushX = -ex / d;
                pushZ = -ez / d;
              } else {
                pushX = ex / d;
                pushZ = ez / d;
              }
            }
          }

          const dist = Math.sqrt(minEdgeSq);
          if (inside || dist < radius) {
            const pen = inside ? dist + radius : radius - dist;
            bikeState.x += pushX * pen;
            bikeState.z += pushZ * pen;
            const fwdX = Math.sin(bikeState.yaw);
            const fwdZ = -Math.cos(bikeState.yaw);
            const dot = Math.max(0.15, -(fwdX * pushX + fwdZ * pushZ));
            hitInfo = { dot, name: c.name };
          }
        }
      }
    }
    return hitInfo;
  }

  _buildSkyAndLighting() {
    this.ambientLight = new THREE.HemisphereLight(0xdff0ff, 0x4d6342, 0.85);
    this.scene.add(this.ambientLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 2.1);
    this.sunLight.position.set(240, 310, -140);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 1100;
    const d = 220;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Sky dome shader transitioning dynamically with Time of Day
    const skyGeo = new THREE.SphereGeometry(7200, 32, 20);
    this.skyUniforms = {
      topColor: { value: new THREE.Color(0x3a7bd5) },
      horizonColor: { value: new THREE.Color(0xd7e9dc) },
      sunDir: { value: new THREE.Vector3(0.6, 0.5, -0.3).normalize() },
      sunGlowColor: { value: new THREE.Color(0xffe0a3) },
    };
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 sunDir;
        uniform vec3 sunGlowColor;
        varying vec3 vWorldPos;
        void main() {
          vec3 d = normalize(vWorldPos);
          float h = clamp(d.y * 1.35 + 0.06, 0.0, 1.0);
          vec3 col = mix(horizonColor, topColor, pow(h, 0.62));
          float sunAmt = max(dot(d, normalize(sunDir)), 0.0);
          col += sunGlowColor * (pow(sunAmt, 14.0) * 0.36 + pow(sunAmt, 240.0) * 1.15);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyDome);

    // Photoscanned sky HDR (Poly Haven, CC0) drives image-based lighting & reflections.
    new RGBELoader().load("/textures/sky_kiara_3_morning_1k.hdr", (hdr) => {
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      this.scene.environment = hdr;
      this.scene.environmentIntensity = 0.8;
    });

    this.scene.fog = new THREE.FogExp2(0xcbdcce, 0.00028);
    this.lampBulbsMat = new THREE.MeshBasicMaterial({ color: 0xffdca0 });
    this.setTimeOfDay(7.5);
  }

  setTimeOfDay(hour) {
    this.hour = hour;
    // Sun rises in the East (+X, behind Mount Arayat!) at ~05:45 and sets in the West (-X) at ~18:15
    const dayPhase = ((hour - 6) / 12) * Math.PI; // 0 at 6am, PI/2 at noon, PI at 6pm
    const sunElev = Math.sin(dayPhase);
    const sunEast = Math.cos(dayPhase); // +1 at 6am (East over Mt. Arayat!), -1 at 6pm (West)
    const sunVec = new THREE.Vector3(sunEast * 0.92, Math.max(-0.25, sunElev * 0.95), -0.22).normalize();
    this.skyUniforms.sunDir.value.copy(sunVec);

    let topCol, horCol, glowCol, sunInt, ambInt, fogCol;
    if (hour >= 5.3 && hour < 7.6) {
      // Golden Kapampangan Sunrise behind Mt. Arayat!
      const t = (hour - 5.3) / 2.3;
      topCol = new THREE.Color(0x284b7e).lerp(new THREE.Color(0x3f82c8), t);
      horCol = new THREE.Color(0xf4a868).lerp(new THREE.Color(0xe5ebd6), t);
      glowCol = new THREE.Color(0xffb45c);
      sunInt = 1.1 + t * 1.1;
      ambInt = 0.58 + t * 0.3;
      fogCol = horCol.clone();
    } else if (hour >= 7.6 && hour < 16.3) {
      // Bright Tropical Luzon Day
      topCol = new THREE.Color(0x2e73be);
      horCol = new THREE.Color(0xd7e7db);
      glowCol = new THREE.Color(0xfff1c9);
      sunInt = 2.25;
      ambInt = 0.92;
      fogCol = new THREE.Color(0xcfdFD4);
    } else if (hour >= 16.3 && hour < 18.8) {
      // Warm Magalang Sunset
      const t = (hour - 16.3) / 2.5;
      topCol = new THREE.Color(0x2e73be).lerp(new THREE.Color(0x1b2444), t);
      horCol = new THREE.Color(0xf2b574).lerp(new THREE.Color(0x88424c), t);
      glowCol = new THREE.Color(0xff8e42);
      sunInt = 1.8 * (1 - t * 0.78);
      ambInt = 0.78 * (1 - t * 0.52);
      fogCol = horCol.clone();
    } else {
      // Starry Campus Night with Streetlamps
      topCol = new THREE.Color(0x09111e);
      horCol = new THREE.Color(0x15232b);
      glowCol = new THREE.Color(0x22384e);
      sunInt = 0.16;
      ambInt = 0.32;
      fogCol = new THREE.Color(0x101c20);
    }

    this.skyUniforms.topColor.value.copy(topCol);
    this.skyUniforms.horizonColor.value.copy(horCol);
    this.skyUniforms.sunGlowColor.value.copy(glowCol);
    this.sunLight.intensity = sunInt;
    this.sunLight.color.copy(glowCol).lerp(new THREE.Color(0xffffff), 0.55);
    this.ambientLight.intensity = ambInt;
    if (this.scene.environment) this.scene.environmentIntensity = 0.42 + Math.min(1, sunInt / 2.25) * 0.55;
    this.scene.fog.color.copy(fogCol);

    const nightOn = hour < 6.0 || hour > 17.8;
    if (this.lampBulbsMat) {
      this.lampBulbsMat.color.setHex(nightOn ? 0xffd27d : 0xc8cfc9);
    }
    for (const l of this.lampLights) {
      l.visible = nightOn;
    }
  }

  updateSunShadowTarget(x, z) {
    const sunDir = this.skyUniforms.sunDir.value;
    const y = this.elevationAt(x, z);
    this.sunLight.target.position.set(x, y, z);
    this.sunLight.position.set(
      x + sunDir.x * 260,
      y + Math.max(70, sunDir.y * 280),
      z + sunDir.z * 260
    );
  }

  _buildTerrainAndMountArayat() {
    // High-resolution terrain covering both the 500-ha PSAU campus AND Mount Arayat (1,026m)
    const width = 7600;
    const depth = 5200;
    const segX = 190;
    const segZ = 130;
    const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
    geo.rotateX(-Math.PI / 2);
    // Shift center eastward so [-1500 .. +6100] includes Magalang west & full Mt. Arayat east
    geo.translate(2200, 0, 100);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    // Vertex tints are multiplied by the grass texture, so keep them bright.
    const cMeadow = new THREE.Color(0xdfe9c8);
    const cLawn = new THREE.Color(0xe8f0cc);
    const cForest = new THREE.Color(0x9bb894);
    const cPeak = new THREE.Color(0x8fa88a);

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const vy = campusElevationAt(vx, vz);
      pos.setY(i, vy);

      const col = new THREE.Color();
      if (vy > 90) {
        const t = clamp((vy - 90) / 680, 0, 1);
        col.copy(cForest).lerp(cPeak, t);
      } else if (vx > -500 && vx < 780 && vz > -450 && vz < 480) {
        const n = 0.5 + 0.5 * Math.sin(vx * 0.025) * Math.cos(vz * 0.025);
        col.copy(cMeadow).lerp(cLawn, n * 0.7);
      } else {
        col.copy(cMeadow).lerp(cForest, 0.35);
      }
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }

    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    // World-space UVs for the grass / dirt terrain material.
    const tUv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      tUv[i * 2] = pos.getX(i) / 8;
      tUv[i * 2 + 1] = pos.getZ(i) / 8;
    }
    geo.setAttribute("uv", new THREE.BufferAttribute(tUv, 2));
    geo.computeVertexNormals();

    const terrainTex = this.tex.material("ground_grass", {
      vertexColors: true,
      roughness: 1.0,
      normalScale: 1.15,
      color: 0xffffff,
    });
    // Second detail layer: dirt shows on steep parts of the Arayat cone & campus paths.
    const dirtSet = this.tex.get("ground_dirt");
    terrainTex.userData.dirt = dirtSet;
    const terrainMesh = new THREE.Mesh(geo, terrainTex);
    terrainMesh.receiveShadow = true;
    this.scene.add(terrainMesh);

    // Real aerial ground: Google satellite tiles (z18) baked & aligned to psauCampusData world XY.
    const A = 1150;
    const aGeo = new THREE.PlaneGeometry(A * 2, A * 2, 120, 120);
    aGeo.rotateX(-Math.PI / 2);
    const aPos = aGeo.attributes.position;
    for (let i = 0; i < aPos.count; i++) {
      aPos.setY(i, campusElevationAt(aPos.getX(i), aPos.getZ(i)) + 0.075);
    }
    aGeo.computeVertexNormals();
    const aerialTex = new THREE.TextureLoader().load("/textures/ground_campus_aerial.webp");
    aerialTex.colorSpace = THREE.SRGBColorSpace;
    aerialTex.anisotropy = 8;
    aerialTex.wrapS = THREE.ClampToEdgeWrapping;
    aerialTex.wrapT = THREE.ClampToEdgeWrapping;
    aerialTex.minFilter = THREE.LinearMipmapLinearFilter;
    aerialTex.generateMipmaps = true;
    const aerialMat = new THREE.MeshStandardMaterial({
      map: aerialTex,
      transparent: true,
      alphaTest: 0.02,
      roughness: 0.96,
      metalness: 0.0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const aerialMesh = new THREE.Mesh(aGeo, aerialMat);
    aerialMesh.receiveShadow = true;
    aerialMesh.renderOrder = 1;
    this.scene.add(aerialMesh);
  }

  _extrudeFlatPolygon(pts, yOffset, material, receiveShadow = true, uvTile = 6) {
    if (pts.length < 3) return null;
    const flat = [];
    for (const [x, z] of pts) flat.push(x, z);
    const indices = earcut(flat);
    if (!indices.length) return null;

    const positions = new Float32Array(pts.length * 3);
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i];
      positions[i * 3] = x;
      positions[i * 3 + 1] = this.elevationAt(x, z) + yOffset;
      positions[i * 3 + 2] = z;
    }
    const uvs = new Float32Array(pts.length * 2);
    for (let i = 0; i < pts.length; i++) {
      uvs[i * 2] = pts[i][0] / uvTile;
      uvs[i * 2 + 1] = pts[i][1] / uvTile;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = receiveShadow;
    return mesh;
  }

  _buildAreasAndPonds() {
    const tex = this.tex;
    const mats = {
      water: tex.material("water", { roughness: 0.12, metalness: 0.08, normalScale: 1.4 }),
      running_track: tex.material("track_rubber", { roughness: 0.95, normalScale: 1.1 }),
      court: tex.material("court_paving", { roughness: 0.92, normalScale: 1.0 }),
      orchard: tex.material("ground_lawn", { roughness: 1.0, normalScale: 1.0 }),
      farmland: tex.material("ground_dirt", { roughness: 1.0, normalScale: 1.1 }),
      parking: tex.material("plaza_floor", { roughness: 0.95, normalScale: 1.0 }),
    };

    const group = new THREE.Group();
    for (const a of this.data.areas) {
      if (a.pts.length < 3 || a.kind === "stream") continue;
      const ring =
        a.pts[0][0] === a.pts[a.pts.length - 1][0] && a.pts[0][1] === a.pts[a.pts.length - 1][1]
          ? a.pts.slice(0, -1)
          : a.pts;
      if (ring.length < 3) continue;

      const mat = mats[a.kind] || mats.farmland;
      const yOff = a.kind === "running_track" ? 0.14 : a.kind === "court" ? 0.15 : a.kind === "water" ? 0.11 : 0.10;
      const uvTile = a.kind === "water" ? 14 : a.kind === "running_track" || a.kind === "court" ? 5 : 6;
      const mesh = this._extrudeFlatPolygon(ring, yOff, mat, true, uvTile);
      if (mesh) group.add(mesh);

      const xs = ring.map((p) => p[0]);
      const zs = ring.map((p) => p[1]);
      const polyRec = {
        ...a,
        pts: ring,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minZ: Math.min(...zs),
        maxZ: Math.max(...zs),
      };
      this.areaPolys.push(polyRec);

      // Keep bikes from riding straight across deep aquaculture ponds
      if (a.kind === "water") {
        this._insertCollider({
          name: a.name || "Aquaculture Pond",
          pts: ring,
          minX: polyRec.minX,
          maxX: polyRec.maxX,
          minZ: polyRec.minZ,
          maxZ: polyRec.maxZ,
        });
      }
    }

    // Complete the 400m PSAU Academic Oval loop & inner green football pitch + PSAU Grandstand!
    const ovalCenter = { x: 436, z: 122, yaw: 0.37 };
    const ovalPts = [];
    const innerPts = [];
    for (let i = 0; i < 48; i++) {
      const ang = (i / 48) * Math.PI * 2;
      const lx = Math.cos(ang) * 76;
      const lz = Math.sin(ang) * 46;
      const c = Math.cos(ovalCenter.yaw);
      const s = Math.sin(ovalCenter.yaw);
      ovalPts.push([ovalCenter.x + lx * c - lz * s, ovalCenter.z + lx * s + lz * c]);
      innerPts.push([ovalCenter.x + lx * 0.81 * c - lz * 0.78 * s, ovalCenter.z + lx * 0.81 * s + lz * 0.78 * c]);
    }
    const ovalMesh = this._extrudeFlatPolygon(ovalPts, 0.14, mats.running_track, true, 5);
    const pitchMat = tex.material("ground_lawn", { roughness: 1.0, normalScale: 0.9, color: 0xdff0c8 });
    const pitchMesh = this._extrudeFlatPolygon(innerPts, 0.15, pitchMat, true, 5);
    if (ovalMesh) group.add(ovalMesh);
    if (pitchMesh) group.add(pitchMesh);

    this.areaPolys.unshift({
      name: "PSAU Academic Oval Track",
      kind: "running_track",
      surface: "track",
      pts: ovalPts,
      minX: Math.min(...ovalPts.map((p) => p[0])),
      maxX: Math.max(...ovalPts.map((p) => p[0])),
      minZ: Math.min(...ovalPts.map((p) => p[1])),
      maxZ: Math.max(...ovalPts.map((p) => p[1])),
    });

    // Build tiered PSAU Grandstand beside the Academic Oval facing Mt. Arayat
    const gsGroup = new THREE.Group();
    const gy = this.elevationAt(392, 86);
    gsGroup.position.set(392, gy, 86);
    gsGroup.rotation.y = -ovalCenter.yaw;
    const tierMat = this.tex.material("wall_concrete", { roughness: 0.95, normalScale: 0.9, color: 0xe6dfd0 });
    const canopyMat = this.tex.material("roof_metal", { roughness: 0.6, metalness: 0.3, normalScale: 0.8, color: 0x2a7a52 });
    for (let t = 0; t < 5; t++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(54, 0.9, 2.2), tierMat);
      step.position.set(0, 0.45 + t * 0.85, -t * 1.9);
      step.castShadow = true;
      step.receiveShadow = true;
      gsGroup.add(step);
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(56, 0.55, 13), canopyMat);
    roof.position.set(0, 7.6, -4.0);
    roof.rotation.x = 0.12;
    roof.castShadow = true;
    gsGroup.add(roof);
    for (const px of [-25, -8, 8, 25]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 7.5, 8), tierMat);
      col.position.set(px, 3.75, -7.8);
      col.castShadow = true;
      gsGroup.add(col);
    }
    group.add(gsGroup);

    this.scene.add(group);
  }

  _buildRoadNetwork() {
    const tex = this.tex;
    const roadMats = {
      concrete: tex.material("road_concrete", { roughness: 0.95, normalScale: 1.1 }),
      asphalt: tex.material("road_asphalt", { roughness: 0.9, normalScale: 1.0 }),
      gravel: tex.material("road_gravel", { roughness: 1.0, normalScale: 1.2 }),
      dirt: tex.material("ground_dirt", { roughness: 1.0, normalScale: 1.1 }),
      bikeLane: tex.material("plaza_paint", { roughness: 0.9, normalScale: 0.8, color: 0x2c8a55 }),
    };

    // Merge ribbon geometry per surface material for fast draw calls
    const buckets = {
      concrete: { pos: [], idx: [], uv: [] },
      asphalt: { pos: [], idx: [], uv: [] },
      gravel: { pos: [], idx: [], uv: [] },
      dirt: { pos: [], idx: [], uv: [] },
      bikeLane: { pos: [], idx: [], uv: [] },
    };

    const addRibbon = (pts, width, yLift, bucket) => {
      if (pts.length < 2) return;
      // Subdivide long segments so roads hug terrain smoothly
      const dense = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, z0] = pts[i];
        const [x1, z1] = pts[i + 1];
        const dist = Math.hypot(x1 - x0, z1 - z0);
        const steps = Math.max(1, Math.ceil(dist / 12));
        for (let s = 1; s <= steps; s++) {
          dense.push([x0 + ((x1 - x0) * s) / steps, z0 + ((z1 - z0) * s) / steps]);
        }
      }

      const baseVert = bucket.pos.length / 3;
      const half = width * 0.5;
      let along = 0;
      for (let i = 0; i < dense.length; i++) {
        if (i > 0) {
          along += Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]);
        }
        const [x, z] = dense[i];
        const [px, pz] = dense[Math.max(0, i - 1)];
        const [nx, nz] = dense[Math.min(dense.length - 1, i + 1)];
        let tx = nx - px;
        let tz = nz - pz;
        const len = Math.hypot(tx, tz) || 1;
        tx /= len;
        tz /= len;
        const rx = -tz;
        const rz = tx;

        const lx = x - rx * half;
        const lz = z - rz * half;
        const rrx = x + rx * half;
        const rrz = z + rz * half;

        bucket.pos.push(lx, this.elevationAt(lx, lz) + yLift, lz);
        bucket.pos.push(rrx, this.elevationAt(rrx, rrz) + yLift, rrz);
        const vTile = along / 3.2;
        bucket.uv.push(0, vTile, width / 3.2, vTile);

        if (i < dense.length - 1) {
          const v0 = baseVert + i * 2;
          bucket.idx.push(v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2);
        }
      }
    };

    for (const r of this.data.roads) {
      const surf = r.surface in buckets ? r.surface : "concrete";
      addRibbon(r.pts, r.width, 0.09, buckets[surf]);

      // Add painted green PSAU Vanguard bike lane stripe along Mango Avenue & main PAC Road!
      if (r.name === "Mango Avenue" || r.name === "Magalang-PAC Road") {
        const offsetPts = r.pts.map(([x, z], idx) => {
          const [nx, nz] = r.pts[Math.min(r.pts.length - 1, idx + 1)];
          const [px, pz] = r.pts[Math.max(0, idx - 1)];
          let tx = nx - px, tz = nz - pz;
          const l = Math.hypot(tx, tz) || 1;
          return [x + (-tz / l) * (r.width * 0.34), z + (tx / l) * (r.width * 0.34)];
        });
        addRibbon(offsetPts, 1.45, 0.115, buckets.bikeLane);
      }

      // Index segments for surfaceAt() & streetlamp placement
      for (let i = 0; i < r.pts.length - 1; i++) {
        const [ax, az] = r.pts[i];
        const [bx, bz] = r.pts[i + 1];
        const seg = { ax, az, bx, bz, width: r.width, surface: surf, name: r.name };
        const x0 = Math.floor(Math.min(ax, bx) / this.CELL);
        const x1 = Math.floor(Math.max(ax, bx) / this.CELL);
        const z0 = Math.floor(Math.min(az, bz) / this.CELL);
        const z1 = Math.floor(Math.max(az, bz) / this.CELL);
        for (let gx = x0; gx <= x1; gx++) {
          for (let gz = z0; gz <= z1; gz++) {
            const k = this._gridKey(gx, gz);
            let arr = this.roadSpatial.get(k);
            if (!arr) {
              arr = [];
              this.roadSpatial.set(k, arr);
            }
            arr.push(seg);
          }
        }
      }
    }

    for (const [key, b] of Object.entries(buckets)) {
      if (!b.pos.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
      geo.setIndex(b.idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, roadMats[key]);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
  }

  _buildBuildings() {
    // Batch all 830 real OSM buildings into a single vertex-colored wall mesh + roof mesh!
    const wallPos = [];
    const wallNorm = [];
    const wallCol = [];
    const wallUv = [];
    const winPos = [];
    const winNorm = [];
    const winUv = [];
    const roofPos = [];
    const roofCol = [];
    const roofUv = [];
    const roofIdx = [];
    const WALL_TILE = 4.0; // metres per wall texture repeat
    const ROOF_TILE = 6.0; // metres per roof texture repeat

    const cWall = new THREE.Color();
    const cTrim = new THREE.Color(0x1b5c39);
    const cWin = new THREE.Color(0x283e38);
    const cRoof = new THREE.Color();

    for (const b of this.data.buildings) {
      const ring = b.pts;
      if (ring.length < 3) continue;

      // Ensure consistent winding for outward normals
      let signedArea = 0;
      for (let i = 0; i < ring.length; i++) {
        const [x1, z1] = ring[i];
        const [x2, z2] = ring[(i + 1) % ring.length];
        signedArea += x1 * z2 - x2 * z1;
      }
      const pts = signedArea < 0 ? [...ring].reverse() : ring;

      const baseElev = this.elevationAt(b.cx, b.cz) - 0.35;
      const topY = baseElev + b.height;
      cWall.set(b.wall);
      cRoof.set(b.roof);

      // Extrude walls + tropical green fascia band at top
      const fasciaH = Math.min(0.85, b.height * 0.14);
      for (let i = 0; i < pts.length; i++) {
        const [x0, z0] = pts[i];
        const [x1, z1] = pts[(i + 1) % pts.length];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz) || 1;
        const nx = dz / len;
        const nz = -dx / len;

        // Main wall quad
        const midY = topY - fasciaH;
        const pushQuad = (ax, az, bx, bz, y0, y1, col, u0, u1) => {
          const v0 = y0 / WALL_TILE;
          const v1 = y1 / WALL_TILE;
          wallPos.push(
            ax, y0, az,
            bx, y0, bz,
            bx, y1, bz,
            ax, y0, az,
            bx, y1, bz,
            ax, y1, az
          );
          wallUv.push(
            u0, v0,  u1, v0,  u1, v1,
            u0, v0,  u1, v1,  u0, v1
          );
          for (let k = 0; k < 6; k++) {
            wallNorm.push(nx, 0, nz);
            wallCol.push(col.r, col.g, col.b);
          }
        };

        const u0 = 0;
        const u1 = len / WALL_TILE;
        pushQuad(x0, z0, x1, z1, baseElev, midY, cWall, u0, u1);
        pushQuad(x0, z0, x1, z1, midY, topY, b.landmark ? cTrim : cWall.clone().multiplyScalar(0.9), u0, u1);

        // Procedural recessed window bands on major campus buildings
        if (b.height >= 7.2 && len >= 5.5) {
          const floors = Math.max(2, Math.round(b.height / 3.8));
          const cols = Math.min(8, Math.max(1, Math.floor(len / 3.6)));
          const ox = nx * 0.04;
          const oz = nz * 0.04;
          for (let fl = 0; fl < floors; fl++) {
            const wy0 = baseElev + 1.3 + fl * 3.4;
            const wy1 = wy0 + 1.45;
            if (wy1 >= midY - 0.3) continue;
            for (let cl = 0; cl < cols; cl++) {
              const t0 = (cl + 0.22) / cols;
              const t1 = (cl + 0.78) / cols;
              const wax = x0 + dx * t0 + ox;
              const waz = z0 + dz * t0 + oz;
              const wbx = x0 + dx * t1 + ox;
              const wbz = z0 + dz * t1 + oz;
              winPos.push(
                wax, wy0, waz,
                wbx, wy0, wbz,
                wbx, wy1, wbz,
                wax, wy0, waz,
                wbx, wy1, wbz,
                wax, wy1, waz
              );
              winUv.push(
                0, 0,  1, 0,  1, 1,
                0, 0,  1, 1,  0, 1
              );
              for (let k = 0; k < 6; k++) {
                winNorm.push(nx, 0, nz);
              }
            }
          }
        }
      }

      // Triangulate roof cap (with pitched ridge overhang look via slightly darker edge or flat cap)
      const flat = [];
      for (const [x, z] of pts) flat.push(x, z);
      const tris = earcut(flat);
      const rBase = roofPos.length / 3;
      for (const [x, z] of pts) {
        roofPos.push(x, topY + 0.05, z);
        roofCol.push(cRoof.r, cRoof.g, cRoof.b);
        roofUv.push(x / ROOF_TILE, z / ROOF_TILE);
      }
      for (let t = 0; t < tris.length; t += 3) {
        // Flip winding so roof normal points +Y
        roofIdx.push(rBase + tris[t], rBase + tris[t + 2], rBase + tris[t + 1]);
      }

      // Register building collision footprint
      const xs = pts.map((p) => p[0]);
      const zs = pts.map((p) => p[1]);
      this._insertCollider({
        name: b.name || "Campus Building",
        pts,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minZ: Math.min(...zs),
        maxZ: Math.max(...zs),
      });

      // Floating architectural crest sign above the 15 named PSAU landmark buildings
      if (b.landmark && b.code) {
        this._addLandmarkBadge(b.cx, topY + 3.4, b.cz, b.code, b.name);
      }
    }

    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute("position", new THREE.Float32BufferAttribute(wallPos, 3));
    wallGeo.setAttribute("normal", new THREE.Float32BufferAttribute(wallNorm, 3));
    wallGeo.setAttribute("color", new THREE.Float32BufferAttribute(wallCol, 3));
    wallGeo.setAttribute("uv", new THREE.Float32BufferAttribute(wallUv, 2));
    const wallMesh = new THREE.Mesh(
      wallGeo,
      this.tex.material("wall_concrete", {
        vertexColors: true,
        roughness: 0.95,
        normalScale: 1.0,
        color: 0xffffff,
      })
    );
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    this.scene.add(wallMesh);

    // Glossy window glass (framed panes, reflective) on the taller campus buildings.
    if (winPos.length) {
      const winGeo = new THREE.BufferGeometry();
      winGeo.setAttribute("position", new THREE.Float32BufferAttribute(winPos, 3));
      winGeo.setAttribute("normal", new THREE.Float32BufferAttribute(winNorm, 3));
      winGeo.setAttribute("uv", new THREE.Float32BufferAttribute(winUv, 2));
      const winMesh = new THREE.Mesh(
        winGeo,
        this.tex.material("window_glass", {
          roughness: 1.0,
          metalness: 1.0,
          normalScale: 0.7,
          color: 0xffffff,
        })
      );
      winMesh.receiveShadow = false;
      this.scene.add(winMesh);
    }

    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute("position", new THREE.Float32BufferAttribute(roofPos, 3));
    roofGeo.setAttribute("color", new THREE.Float32BufferAttribute(roofCol, 3));
    roofGeo.setAttribute("uv", new THREE.Float32BufferAttribute(roofUv, 2));
    roofGeo.setIndex(roofIdx);
    roofGeo.computeVertexNormals();
    const roofMesh = new THREE.Mesh(
      roofGeo,
      this.tex.material("roof_metal", {
        vertexColors: true,
        roughness: 0.8,
        normalScale: 0.9,
        side: THREE.DoubleSide,
      })
    );
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    this.scene.add(roofMesh);
  }

  _addLandmarkBadge(x, y, z, code, fullName) {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "rgba(13, 33, 21, 0.88)";
    ctx.beginPath();
    ctx.roundRect(8, 12, 496, 104, 24);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#eab338";
    ctx.stroke();

    ctx.fillStyle = "#eab338";
    ctx.font = "700 30px Figtree, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(code, 256, 54);

    ctx.fillStyle = "#f5efe0";
    ctx.font = "500 20px Figtree, sans-serif";
    const shortTitle = fullName.length > 36 ? fullName.slice(0, 35) + "…" : fullName;
    ctx.fillText(shortTitle, 256, 90);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })
    );
    sprite.position.set(x, y, z);
    sprite.scale.set(15, 3.75, 1);
    this.scene.add(sprite);
  }

  _buildMainGateArch() {
    // Iconic PSAU Main Welcome Arch & PAC Rotonda Monument at the Magalang-PAC Entrance
    const gx = -352;
    const gz = -53;
    const gy = this.elevationAt(gx, gz);
    const arch = new THREE.Group();
    arch.position.set(gx, gy, gz);
    arch.rotation.y = 1.39;

    const greenMat = this.tex.material("plaza_paint", { roughness: 0.85, normalScale: 0.9, color: 0x2c7a4c });
    const goldMat = this.tex.material("roof_metal", { roughness: 0.55, metalness: 0.35, normalScale: 0.6, color: 0xe3aa2b });
    const creamMat = this.tex.material("wall_white", { roughness: 0.9, normalScale: 0.8, color: 0xf3ecda });

    for (const side of [-6.2, 6.2]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.7, 7.2, 1.7), greenMat);
      pillar.position.set(side, 3.6, 0);
      pillar.castShadow = true;
      arch.add(pillar);

      const base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.2, 2.2), creamMat);
      base.position.set(side, 0.6, 0);
      arch.add(base);
    }

    const beam = new THREE.Mesh(new THREE.BoxGeometry(15.6, 1.7, 1.9), greenMat);
    beam.position.set(0, 7.4, 0);
    beam.castShadow = true;
    arch.add(beam);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.34, 2.1), goldMat);
    trim.position.set(0, 8.35, 0);
    arch.add(trim);

    this._addLandmarkBadge(gx, gy + 11.2, gz, "WELCOME TO PSAU", "Pampanga State Agricultural University · Est. 1885");
    this.scene.add(arch);

    // PAC Rotonda center landscaped island & obelisk
    const rx = -292;
    const rz = -62;
    const ry = this.elevationAt(rx, rz);
    const rotonda = new THREE.Group();
    rotonda.position.set(rx, ry, rz);
    const curb = new THREE.Mesh(new THREE.CylinderGeometry(16, 16.5, 0.45, 32), creamMat);
    curb.position.y = 0.22;
    rotonda.add(curb);
    const lawn = new THREE.Mesh(
      new THREE.CylinderGeometry(15.2, 15.2, 0.52, 32),
      this.tex.material("ground_lawn", { roughness: 1.0, normalScale: 0.9, color: 0xdfe9c8 })
    );
    lawn.position.y = 0.26;
    rotonda.add(lawn);
    const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 1.15, 8.5, 6), goldMat);
    obelisk.position.y = 4.5;
    obelisk.castShadow = true;
    rotonda.add(obelisk);
    this.scene.add(rotonda);
  }

  _buildVanguardDocks() {
    const dockBaseMat = this.tex.material("roof_grey", { roughness: 0.9, normalScale: 0.8, color: 0x3a4a3f });
    const dockGreenMat = this.tex.material("plaza_paint", { roughness: 0.7, normalScale: 0.7, color: 0x1a683e });
    const dockGoldMat = this.tex.material("roof_metal", { roughness: 0.45, metalness: 0.4, normalScale: 0.5, color: 0xeab338 });
    const wheelMat = this.tex.material("roof_grey", { roughness: 0.95, normalScale: 1.0, color: 0x24282a });

    for (const st of this.data.stations) {
      const y = this.elevationAt(st.x, st.z);
      const g = new THREE.Group();
      g.position.set(st.x, y, st.z);
      g.rotation.y = -st.yaw;

      // Dock platform slab
      const slab = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.16, 2.2), dockBaseMat);
      slab.position.y = 0.08;
      slab.receiveShadow = true;
      g.add(slab);

      // Solar Kiosk totem
      const kiosk = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.35, 0.38), dockGreenMat);
      kiosk.position.set(-3.2, 1.25, 0);
      kiosk.castShadow = true;
      g.add(kiosk);

      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(0.38, 0.56),
        new THREE.MeshBasicMaterial({ color: 0x9ef0c0 })
      );
      screen.position.set(-3.2, 1.5, 0.2);
      g.add(screen);

      // 5 Parked Vanguard Bicycles in the rack
      for (let i = 0; i < 5; i++) {
        const bx = -1.9 + i * 1.15;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.78, 0.25), dockGoldMat);
        post.position.set(bx, 0.45, -0.55);
        g.add(post);

        if (i !== 2) {
          const parkedBike = new THREE.Group();
          parkedBike.position.set(bx, 0.42, 0.1);
          const w1 = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.035, 8, 16), wheelMat);
          w1.rotation.y = Math.PI / 2;
          w1.position.z = -0.48;
          const w2 = w1.clone();
          w2.position.z = 0.48;
          const frame = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.42, 0.88), dockGreenMat);
          frame.position.y = 0.22;
          parkedBike.add(w1, w2, frame);
          g.add(parkedBike);
        }
      }

      // Clickable beacon ring for Aerial Overlook picking
      const beacon = new THREE.Mesh(
        new THREE.CylinderGeometry(3.8, 3.8, 1.5, 20),
        new THREE.MeshBasicMaterial({ color: 0xeab338, transparent: true, opacity: 0.0, depthWrite: false })
      );
      beacon.position.y = 1.0;
      beacon.userData.station = st;
      g.add(beacon);
      this.dockMeshes.push(beacon);

      // Floating Golden Dock Pin visible clearly from Aerial Overlook
      const pin = new THREE.Mesh(
        new THREE.OctahedronGeometry(1.15, 0),
        new THREE.MeshStandardMaterial({
          color: 0xf4be3b,
          emissive: 0x6b4c08,
          roughness: 0.3,
          metalness: 0.2,
        })
      );
      pin.position.set(0, 4.6, 0);
      pin.userData.station = st;
      pin.userData.isPin = true;
      g.add(pin);
      this.dockMeshes.push(pin);

      this.scene.add(g);
    }
  }

  _buildTropicalVegetation() {
    // Instanced Mango Trees (broad lush crowns), Royal Palms, and Eastern Bambusetum Bamboo Groves!
    const mangoSpots = [];
    const palmSpots = [];
    const bambooSpots = [];

    // Deterministic seeded PRNG
    let seed = 90210;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Line Mango Avenue, PAC Road, and Academic Core roads with signature mango trees & palms
    for (const r of this.data.roads) {
      const isMain = r.name === "Mango Avenue" || r.name === "Magalang-PAC Road" || r.name === "PAC-Ayala Road";
      const spacing = isMain ? 16 : 26;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const [ax, az] = r.pts[i];
        const [bx, bz] = r.pts[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 10) continue;
        const tx = (bx - ax) / len;
        const tz = (bz - az) / len;
        const nx = -tz;
        const nz = tx;
        const steps = Math.floor(len / spacing);
        for (let s = 0; s <= steps; s++) {
          const t = (s + 0.4) / Math.max(1, steps + 1);
          for (const side of [-1, 1]) {
            const px = ax + (bx - ax) * t + nx * (r.width * 0.5 + 3.4) * side;
            const pz = az + (bz - az) * t + nz * (r.width * 0.5 + 3.4) * side;
            if (r.name === "Magalang-PAC Road" && s % 2 === 0) {
              palmSpots.push([px, pz, 0.9 + rand() * 0.35]);
            } else {
              mangoSpots.push([px, pz, 0.85 + rand() * 0.55]);
            }
          }
        }
      }
    }

    // Populate Aglibut Sweet Tamarind / Crop Orchards & green parks
    for (let i = 0; i < 380; i++) {
      const x = -480 + rand() * 1120;
      const z = -420 + rand() * 900;
      const surf = this.surfaceAt(x, z);
      if (surf.surface === "grass" || surf.surface === "dirt") {
        mangoSpots.push([x, z, 0.75 + rand() * 0.65]);
      }
    }

    // Populate Eastern CFA Forestry & Mt. Arayat Bambusetum (`x = 520..880, z = -120..260`)
    for (let i = 0; i < 320; i++) {
      const x = 510 + rand() * 380;
      const z = -140 + rand() * 420;
      bambooSpots.push([x, z, 0.85 + rand() * 0.55]);
    }

    // 1. Instanced Mango & Tamarind Trees
    const trunkGeo = new THREE.CylinderGeometry(0.24, 0.38, 3.6, 7);
    trunkGeo.translate(0, 1.8, 0);
    const crownGeo = new THREE.DodecahedronGeometry(3.5, 1);
    crownGeo.scale(1.22, 0.84, 1.22);
    crownGeo.translate(0, 5.2, 0);

    const trunkMat = this.tex.material("bark", { roughness: 1.0, normalScale: 1.2, color: 0xb9a58e });
    // Crown uses foliage texture; per-instance tint (setColorAt) multiplies it.
    const crownMat = this.tex.material("foliage", { roughness: 0.95, normalScale: 0.8, color: 0xffffff });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, mangoSpots.length);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, mangoSpots.length);
    trunks.castShadow = true;
    crowns.castShadow = true;
    crowns.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    mangoSpots.forEach(([x, z, sc], idx) => {
      const y = this.elevationAt(x, z);
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(sc, sc * (0.9 + rand() * 0.25), sc);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);
      crowns.setMatrixAt(idx, dummy.matrix);
      tint.setHSL(0.29 + (rand() - 0.5) * 0.06, 0.42, 0.50 + rand() * 0.16);
      crowns.setColorAt(idx, tint);
    });
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    this.scene.add(trunks, crowns);

    // 2. Instanced Royal Palms
    if (palmSpots.length) {
      const pTrunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 7.5, 7);
      pTrunkGeo.translate(0, 3.75, 0);
      const pCrownGeo = new THREE.ConeGeometry(2.6, 2.2, 7);
      pCrownGeo.translate(0, 7.8, 0);
      const pTrunks = new THREE.InstancedMesh(
        pTrunkGeo,
        this.tex.material("bark", { roughness: 1.0, normalScale: 1.1, color: 0xc9c0ae }),
        palmSpots.length
      );
      const pCrowns = new THREE.InstancedMesh(
        pCrownGeo,
        this.tex.material("foliage", { roughness: 0.95, normalScale: 0.8, color: 0xa8c890 }),
        palmSpots.length
      );
      pTrunks.castShadow = true;
      pCrowns.castShadow = true;
      palmSpots.forEach(([x, z, sc], idx) => {
        dummy.position.set(x, this.elevationAt(x, z), z);
        dummy.rotation.set((rand() - 0.5) * 0.06, rand() * Math.PI * 2, (rand() - 0.5) * 0.06);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        pTrunks.setMatrixAt(idx, dummy.matrix);
        pCrowns.setMatrixAt(idx, dummy.matrix);
      });
      this.scene.add(pTrunks, pCrowns);
    }

    // 3. Instanced Bambusetum Bamboo Clumps
    if (bambooSpots.length) {
      const culmGeo = new THREE.CylinderGeometry(0.11, 0.14, 9.5, 6);
      culmGeo.translate(0, 4.75, 0);
      const leafGeo = new THREE.SphereGeometry(2.1, 7, 6);
      leafGeo.scale(1.1, 1.5, 1.1);
      leafGeo.translate(0, 8.6, 0);
      const culms = new THREE.InstancedMesh(
        culmGeo,
        this.tex.material("plaza_paint", { roughness: 0.9, normalScale: 0.7, color: 0xb8d08a }),
        bambooSpots.length
      );
      const bLeaves = new THREE.InstancedMesh(
        leafGeo,
        this.tex.material("foliage", { roughness: 0.95, normalScale: 0.8, color: 0x9fc27e }),
        bambooSpots.length
      );
      bambooSpots.forEach(([x, z, sc], idx) => {
        dummy.position.set(x, this.elevationAt(x, z), z);
        dummy.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        culms.setMatrixAt(idx, dummy.matrix);
        bLeaves.setMatrixAt(idx, dummy.matrix);
      });
      this.scene.add(culms, bLeaves);
    }

    // 4. Campus Solar Streetlamps along Mango Avenue & Rotonda
    const poleMat = this.tex.material("roof_grey", { roughness: 0.8, metalness: 0.4, color: 0x46514a });
    const lampCoords = [
      [-325, -48], [-275, -35], [-225, -24], [-175, -10], [-125, 8],
      [-75, 22], [-25, 42], [25, 62], [85, 86], [155, 118],
      [235, 152], [325, 188], [395, 145], [52, -35], [80, -95],
    ];
    lampCoords.forEach(([lx, lz], idx) => {
      const ly = this.elevationAt(lx, lz);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 5.4, 6), poleMat);
      pole.position.set(lx, ly + 2.7, lz);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), this.lampBulbsMat);
      bulb.position.set(lx, ly + 5.5, lz);
      this.scene.add(pole, bulb);

      if (idx % 2 === 0) {
        const pt = new THREE.PointLight(0xffcf7c, 18, 28, 1.8);
        pt.position.set(lx, ly + 5.2, lz);
        pt.visible = false;
        this.scene.add(pt);
        this.lampLights.push(pt);
      }
    });
  }

  _buildCampusLife() {
    // Animated PSAU students & fellow Vanguard cyclists strolling/riding along campus roads
    const paths = this.data.roads.filter((r) => r.pts.length >= 3 && (r.width >= 5.2));
    if (!paths.length) return;

    const shirtColors = [0x1c6b41, 0xeab338, 0xf4efe2, 0x2a5a78, 0x245538];
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x262c30, roughness: 0.85 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc58c64, roughness: 0.8 });

    for (let i = 0; i < 36; i++) {
      const road = paths[i % paths.length];
      const g = new THREE.Group();
      const torso = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.62, 0.24),
        this.tex.material("plaza_paint", { roughness: 0.92, normalScale: 0.5, color: shirtColors[i % shirtColors.length] })
      );
      torso.position.y = 1.12;
      torso.castShadow = true;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 8), skinMat);
      head.position.y = 1.58;
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.76, 0.16), pantsMat);
      legL.position.set(-0.11, 0.4, 0);
      const legR = legL.clone();
      legR.position.x = 0.11;
      g.add(torso, head, legL, legR);
      this.scene.add(g);

      this.npcs.push({
        group: g,
        legL,
        legR,
        pts: road.pts,
        segIdx: i % (road.pts.length - 1),
        t: (i * 0.27) % 1,
        dir: i % 2 === 0 ? 1 : -1,
        speed: 1.25 + (i % 4) * 0.22,
        sideOffset: (i % 2 === 0 ? 1 : -1) * (road.width * 0.44),
        phase: i * 1.3,
      });
    }
  }

  updateAnimations(dt, elapsed) {
    // Rotate floating dock beacons gently
    for (const m of this.dockMeshes) {
      if (m.userData.isPin) {
        m.rotation.y = elapsed * 1.4;
        m.position.y = 4.5 + Math.sin(elapsed * 2.2 + m.parent.position.x) * 0.28;
      }
    }

    // Walk students along PSAU avenues
    for (const n of this.npcs) {
      const a = n.pts[n.segIdx];
      const b = n.pts[n.segIdx + 1];
      if (!a || !b) continue;
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      n.t += (n.dir * n.speed * dt) / segLen;
      if (n.t > 1) {
        if (n.segIdx + 2 < n.pts.length) {
          n.segIdx++;
          n.t = 0;
        } else {
          n.dir = -1;
          n.t = 1;
        }
      } else if (n.t < 0) {
        if (n.segIdx > 0) {
          n.segIdx--;
          n.t = 1;
        } else {
          n.dir = 1;
          n.t = 0;
        }
      }
      const tx = (b[0] - a[0]) / segLen;
      const tz = (b[1] - a[1]) / segLen;
      const px = a[0] + (b[0] - a[0]) * n.t - tz * n.sideOffset;
      const pz = a[1] + (b[1] - a[1]) * n.t + tx * n.sideOffset;
      n.group.position.set(px, this.elevationAt(px, pz), pz);
      n.group.rotation.y = Math.atan2(tx * n.dir, tz * n.dir);
      const swing = Math.sin(elapsed * 5.8 + n.phase) * 0.38;
      n.legL.rotation.x = swing;
      n.legR.rotation.x = -swing;
    }
  }
}

/**
 * Builds the 3D PSAU Vanguard Bicycle + Animated Rider Rig + Stem Digital Speedometer LCD
 * Supports both `bars` (First-Person over the handlebars, matching bikenyc's iconic view)
 * and `chase` (Third-Person full rider + leaning bicycle view).
 */
export class VanguardBikeRig {
  constructor(scene) {
    this.root = new THREE.Group();
    scene.add(this.root);

    this.leanGroup = new THREE.Group();
    this.root.add(this.leanGroup);

    const greenFrameMat = new THREE.MeshStandardMaterial({
      color: 0x16653b,
      roughness: 0.32,
      metalness: 0.35,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xe6ae2c,
      roughness: 0.28,
      metalness: 0.65,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xd8deda,
      roughness: 0.22,
      metalness: 0.8,
    });
    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x1e2120,
      roughness: 0.88,
    });
    const basketMat = new THREE.MeshStandardMaterial({
      color: 0xb68446,
      roughness: 0.82,
    });
    const gloveMat = new THREE.MeshStandardMaterial({
      color: 0x222625,
      roughness: 0.78,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xc68b63,
      roughness: 0.75,
    });

    // Rear wheel (`z = +0.54`, forward is `-Z`)
    this.rearWheel = this._createWheel(rubberMat, chromeMat, goldMat);
    this.rearWheel.position.set(0, 0.34, 0.54);
    this.leanGroup.add(this.rearWheel);

    // Frame tubes
    const addTube = (p1, p2, r, mat) => {
      const v1 = new THREE.Vector3(...p1);
      const v2 = new THREE.Vector3(...p2);
      const len = v1.distanceTo(v2);
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), mat);
      mesh.position.copy(v1).add(v2).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v2.clone().sub(v1).normalize());
      mesh.castShadow = true;
      return mesh;
    };

    this.frameGroup = new THREE.Group();
    this.frameGroup.add(
      addTube([0, 0.32, 0.08], [0, 0.76, 0.22], 0.024, greenFrameMat),   // Seat tube
      addTube([0, 0.32, 0.08], [0, 0.78, -0.44], 0.028, greenFrameMat),  // Down tube
      addTube([0, 0.72, 0.2], [0, 0.82, -0.43], 0.022, greenFrameMat),   // Top tube
      addTube([-0.05, 0.34, 0.54], [0, 0.32, 0.08], 0.016, greenFrameMat),
      addTube([0.05, 0.34, 0.54], [0, 0.32, 0.08], 0.016, greenFrameMat),
      addTube([-0.05, 0.34, 0.54], [0, 0.7, 0.2], 0.014, greenFrameMat),
      addTube([0.05, 0.34, 0.54], [0, 0.7, 0.2], 0.014, greenFrameMat),
      addTube([0, 0.68, -0.41], [0, 0.88, -0.45], 0.028, goldMat)        // Head tube
    );

    // Saddle
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.055, 0.26), rubberMat);
    saddle.position.set(0, 0.84, 0.24);
    this.frameGroup.add(saddle);

    // Crankset & Pedals
    this.crankPivot = new THREE.Group();
    this.crankPivot.position.set(0, 0.32, 0.08);
    const chainring = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.015, 18), goldMat);
    chainring.rotation.z = Math.PI / 2;
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.17, 0.03), chromeMat);
    armL.position.set(-0.08, 0.085, 0);
    const armR = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.17, 0.03), chromeMat);
    armR.position.set(0.08, -0.085, 0);
    this.pedalL = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.022, 0.07), rubberMat);
    this.pedalL.position.set(-0.12, 0.17, 0);
    this.pedalR = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.022, 0.07), rubberMat);
    this.pedalR.position.set(0.12, -0.17, 0);
    this.crankPivot.add(chainring, armL, armR, this.pedalL, this.pedalR);
    this.frameGroup.add(this.crankPivot);
    this.leanGroup.add(this.frameGroup);

    // Steerable Front Fork, Front Wheel, Woven Basket, Brass Bell, Stem LCD & First-Person Hands!
    this.steerPivot = new THREE.Group();
    this.steerPivot.position.set(0, 0.88, -0.45);
    this.leanGroup.add(this.steerPivot);

    this.frontWheel = this._createWheel(rubberMat, chromeMat, goldMat);
    this.frontWheel.position.set(0, -0.54, -0.09);
    this.steerPivot.add(this.frontWheel);

    // Fork blades
    this.steerPivot.add(
      addTube([-0.06, -0.54, -0.09], [-0.04, -0.12, -0.02], 0.016, greenFrameMat),
      addTube([0.06, -0.54, -0.09], [0.04, -0.12, -0.02], 0.016, greenFrameMat),
      addTube([0, -0.02, 0], [0, 0.14, -0.03], 0.02, goldMat) // Stem
    );

    // Swept Emerald Handlebar + Grips + Brass Bell
    const barCenter = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.62, 12), greenFrameMat);
    barCenter.rotation.z = Math.PI / 2;
    barCenter.position.set(0, 0.15, -0.04);
    this.steerPivot.add(barCenter);

    for (const s of [-1, 1]) {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.13, 12), rubberMat);
      grip.rotation.z = Math.PI / 2;
      grip.position.set(s * 0.27, 0.15, -0.02);
      const clampRing = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.02, 12), goldMat);
      clampRing.rotation.z = Math.PI / 2;
      clampRing.position.set(s * 0.205, 0.15, -0.03);
      this.steerPivot.add(grip, clampRing);
    }

    // Polished Brass Bicycle Bell on left handlebar
    this.bellDome = new THREE.Mesh(new THREE.SphereGeometry(0.034, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), goldMat);
    this.bellDome.position.set(-0.15, 0.175, -0.04);
    this.steerPivot.add(this.bellDome);

    // Woven Rattan Front Basket
    const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.23, 14, 1, false), basketMat);
    basket.scale.set(1.15, 1, 0.85);
    basket.position.set(0, -0.01, -0.19);
    basket.castShadow = true;
    this.steerPivot.add(basket);

    // Backlit Stem Digital Speedometer LCD (just like bikenyc!)
    this.lcdCanvas = document.createElement("canvas");
    this.lcdCanvas.width = 160;
    this.lcdCanvas.height = 112;
    this.lcdCtx = this.lcdCanvas.getContext("2d");
    this.lcdTex = new THREE.CanvasTexture(this.lcdCanvas);
    this.lcdTex.colorSpace = THREE.SRGBColorSpace;
    this._lastLcdSpeed = -1;
    this._drawLcd(0);

    const lcdBody = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.024, 0.095), rubberMat);
    lcdBody.position.set(0, 0.168, -0.045);
    lcdBody.rotation.x = 0.42;
    const lcdFace = new THREE.Mesh(
      new THREE.PlaneGeometry(0.062, 0.076),
      new THREE.MeshBasicMaterial({ map: this.lcdTex })
    );
    lcdFace.rotation.x = -Math.PI / 2 + 0.42;
    lcdFace.position.set(0, 0.181, -0.043);
    this.steerPivot.add(lcdBody, lcdFace);

    // First-Person Gloved Hands & Forearms on the Grips
    this.fpHands = new THREE.Group();
    for (const s of [-1, 1]) {
      const glove = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.048, 0.09), gloveMat);
      glove.position.set(s * 0.27, 0.158, 0.0);
      const forearm = addTube([s * 0.27, 0.155, 0.03], [s * 0.36, 0.28, 0.38], 0.034, skinMat);
      this.fpHands.add(glove, forearm);
    }
    this.steerPivot.add(this.fpHands);

    // Third-Person PSAU Cyclist Body (visible in `chase` view, hidden in `bars` view)
    this.tpRider = new THREE.Group();
    const jerseyMat = new THREE.MeshStandardMaterial({ color: 0x1a683e, roughness: 0.72 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xeab338, roughness: 0.65 });
    const shortsMat = new THREE.MeshStandardMaterial({ color: 0x1f2428, roughness: 0.85 });

    this.tpTorso = new THREE.Group();
    this.tpTorso.position.set(0, 0.96, 0.18);
    this.tpTorso.rotation.x = -0.52;
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.52, 0.22), jerseyMat);
    chest.position.y = 0.24;
    chest.castShadow = true;
    const sash = new THREE.Mesh(new THREE.BoxGeometry(0.37, 0.09, 0.23), stripeMat);
    sash.position.y = 0.26;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), skinMat);
    head.position.set(0, 0.62, -0.04);
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.138, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      stripeMat
    );
    helmet.position.set(0, 0.64, -0.04);
    this.tpTorso.add(chest, sash, head, helmet);
    this.tpRider.add(this.tpTorso);

    this.tpLegL = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.045, 0.62, 8), shortsMat);
    this.tpLegR = this.tpLegL.clone();
    this.tpLegL.castShadow = true;
    this.tpLegR.castShadow = true;
    this.tpRider.add(this.tpLegL, this.tpLegR);
    this.leanGroup.add(this.tpRider);
  }

  _createWheel(rubberMat, chromeMat, goldMat) {
    const g = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.032, 10, 24), rubberMat);
    tire.rotation.y = Math.PI / 2;
    tire.castShadow = true;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.012, 8, 24), goldMat);
    rim.rotation.y = Math.PI / 2;
    g.add(tire, rim);

    for (let i = 0; i < 6; i++) {
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.56, 4), chromeMat);
      spoke.rotation.x = (i / 6) * Math.PI;
      g.add(spoke);
    }
    return g;
  }

  _drawLcd(speedKmh) {
    const rounded = Math.round(speedKmh);
    if (rounded === this._lastLcdSpeed) return;
    this._lastLcdSpeed = rounded;

    const ctx = this.lcdCtx;
    ctx.fillStyle = "#c8dcc7";
    ctx.fillRect(0, 0, 160, 112);
    ctx.strokeStyle = "#263d2d";
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 152, 104);

    ctx.fillStyle = "#122619";
    ctx.font = "700 54px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(String(rounded), 80, 62);

    ctx.font = "600 17px Figtree, sans-serif";
    ctx.fillText("km/h · PSAU", 80, 92);
    this.lcdTex.needsUpdate = true;
  }

  update(bike, viewMode, riderState) {
    this.root.visible = riderState === "riding" || riderState === "mounting";
    if (!this.root.visible) return;

    this.root.position.set(bike.x, bike.y + bike.give * 0.45, bike.z);
    this.root.rotation.set(0, -bike.yaw, 0, "YXZ");
    this.leanGroup.rotation.set(bike.pitch, 0, -bike.lean, "ZXY");

    this.steerPivot.rotation.y = -bike.bars;
    this.frontWheel.rotation.x = -bike.wheelFront;
    this.rearWheel.rotation.x = -bike.wheelRear;
    this.crankPivot.rotation.x = -bike.crank;
    this.pedalL.rotation.x = bike.crank;
    this.pedalR.rotation.x = bike.crank;

    this._drawLcd(Math.abs(bike.speed) * 3.6);

    const isFirstPerson = viewMode === "bars";
    this.fpHands.visible = isFirstPerson;
    this.tpRider.visible = !isFirstPerson;

    if (!isFirstPerson) {
      const standLift = bike.standing * 0.14;
      this.tpTorso.position.y = 0.94 + standLift + Math.sin(bike.crank * 2) * 0.02 * bike.effort;
      const cL = bike.crank;
      const cR = bike.crank + Math.PI;
      this.tpLegL.position.set(-0.11, 0.58 + Math.cos(cL) * 0.11 + standLift * 0.5, 0.12 - Math.sin(cL) * 0.11);
      this.tpLegL.rotation.x = -0.25 + Math.sin(cL) * 0.35;
      this.tpLegR.position.set(0.11, 0.58 + Math.cos(cR) * 0.11 + standLift * 0.5, 0.12 - Math.sin(cR) * 0.11);
      this.tpLegR.rotation.x = -0.25 + Math.sin(cR) * 0.35;
    }
  }
}
