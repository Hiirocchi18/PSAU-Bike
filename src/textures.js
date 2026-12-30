import * as THREE from "three";

/**
 * Texture library for PSAU-Bike.
 * Real photoscanned PBR sets (Poly Haven CC0): diffuse + OpenGL normal + ARM
 * (R = ambient occlusion, G = roughness, B = metalness) as used by three.js
 * MeshStandardMaterial (aoMap / roughnessMap / metalnessMap share one texture).
 */

const FILES = [
  "ground_grass",
  "water",
  "ground_lawn",
  "ground_dirt",
  "road_concrete",
  "road_asphalt",
  "road_gravel",
  "track_rubber",
  "court_paving",
  "plaza_floor",
  "plaza_paint",
  "wall_plaster",
  "wall_concrete",
  "wall_brick",
  "wall_white",
  "roof_metal",
  "roof_tile",
  "roof_grey",
  "bark",
  "foliage",
  "window_glass",
];

const BASE = "/textures/";

export class TextureLibrary {
  constructor() {
    this.loader = new THREE.TextureLoader();
    this.sets = new Map();
    this.pending = 0;
    this.loaded = 0;
    this.onReady = null;
  }

  _load(url, srgb) {
    const tex = this.loader.load(url);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    this.pending += 1;
    tex.addEventListener?.("load", () => {
      this.loaded += 1;
      if (this.loaded >= this.pending && this.onReady) this.onReady();
    });
    return tex;
  }

  /** Returns the PBR channel set for a texture name (cached). */
  get(name) {
    if (this.sets.has(name)) return this.sets.get(name);
    if (!FILES.includes(name)) return null;
    const set = {
      map: this._load(BASE + name + "_diff.jpg", true),
      normalMap: this._load(BASE + name + "_nor.jpg", false),
      armMap: this._load(BASE + name + "_arm.jpg", false),
    };
    this.sets.set(name, set);
    return set;
  }

  /**
   * Build a MeshStandardMaterial from a texture set.
   * @param {string} name texture set name
   * @param {object} opts  { color, roughness, metalness, vertexColors, side, normalScale, roughnessScale, aoIntensity, envIntensity }
   */
  material(name, opts = {}) {
    const set = this.get(name);
    const mat = new THREE.MeshStandardMaterial({
      color: opts.color !== undefined ? opts.color : 0xffffff,
      roughness: opts.roughness !== undefined ? opts.roughness : 1.0,
      metalness: opts.metalness !== undefined ? opts.metalness : 0.0,
      vertexColors: !!opts.vertexColors,
      side: opts.side !== undefined ? opts.side : THREE.FrontSide,
    });
    if (set) {
      mat.map = set.map;
      mat.normalMap = set.normalMap;
      const ns = opts.normalScale !== undefined ? opts.normalScale : 1.0;
      mat.normalScale = new THREE.Vector2(ns, ns);
      // ARM packing: same image feeds AO (R), roughness (G), metalness (B)
      mat.aoMap = set.armMap;
      mat.aoMapIntensity = opts.aoIntensity !== undefined ? opts.aoIntensity : 1.0;
      mat.roughnessMap = set.armMap;
      mat.metalnessMap = set.armMap;
      if (opts.roughnessScale !== undefined) {
        mat.roughness = opts.roughnessScale;
      }
      if (opts.metalnessScale !== undefined) {
        mat.metalness = opts.metalnessScale;
      }
      if (opts.emissive !== undefined) {
        mat.emissive = new THREE.Color(opts.emissive);
      }
      mat.userData.textureSet = name;
    }
    return mat;
  }
}

/** Rescales a geometry's UVs in place (for world-space tiling). */
export function scaleUV(geometry, su, sv) {
  const uv = geometry.attributes.uv;
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  uv.needsUpdate = true;
}
