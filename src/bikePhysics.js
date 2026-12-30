/**
 * Two-Wheel Bicycle Rigid-Body, Lean, Suspension & Trick Physics Engine
 * Clean-room adaptation of the `bikenyc.netlify.app` (`tY` / `HJ` / `YJ`) physics model
 * tuned for Pampanga State Agricultural University's roads, oval track, and foothill trails.
 */

const GRAVITY = 9.81;

export const SURFACE_PROFILES = {
  concrete: { label: "Concrete Road", drag: 0.03, grip: 0.96, rough: 0.0016, pitch: 1.5 },
  asphalt: { label: "Asphalt Bike Lane", drag: 0.0, grip: 1.0, rough: 0.0011, pitch: 0.85 },
  track: { label: "Academic Oval Track", drag: 0.02, grip: 0.99, rough: 0.0009, pitch: 1.1 },
  court: { label: "Sports Court Cement", drag: 0.04, grip: 0.95, rough: 0.0014, pitch: 1.3 },
  gravel: { label: "Foothill Gravel Trail", drag: 0.52, grip: 0.74, rough: 0.0044, pitch: 0.18 },
  dirt: { label: "Orchard Earth Path", drag: 0.38, grip: 0.78, rough: 0.004, pitch: 0.4 },
  grass: { label: "Campus Meadow", drag: 0.76, grip: 0.74, rough: 0.0048, pitch: 0.45 },
};

const PHYS = {
  top: 10.6,          // ~38.1 km/h governed cruise speed
  most: 13.4,         // ~48.2 km/h downhill cap
  shove: 2.75,        // peak low-speed acceleration (m/s^2)
  power: 15.2,        // power curve numerator
  standing: 0.42,     // +42% torque when standing on pedals (Shift)
  governor: 0.45,
  pushTau: 0.15,
  easeTau: 0.09,
  hub: 0.16,
  air: 0.0045,
  brake: 6.0,
  leverTau: 0.1,
  backSpeed: 1.15,
  backAfter: 0.28,
  uphill: 0.34,
  downhill: 0.85,
  hillPenalty: 1.25,
  wheelRadius: 0.34,
  wheelbase: 1.08,
  sideGrip: 5.6,
  maxSpin: 1.95,
  leanFreq: 15.5,
  leanDamp: 0.88,
  maxLean: 0.54,      // ~31 deg
  counterSteer: 0.085,
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function dampFactor(tau, dt) {
  return 1 - Math.exp(-dt / Math.max(0.001, tau));
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class VanguardBikePhysics {
  constructor(worldQuery) {
    this.world = worldQuery; // { elevationAt(x,z), surfaceAt(x,z), resolveCollisions(pos, radius) }
    this.x = -290;
    this.y = 0;
    this.z = -38;
    this.yaw = 1.35;
    this.pitch = 0;
    this.speed = 0;
    this.accel = 0;
    this.yawRate = 0;
    this.steer = 0;
    this.bars = 0;
    this.lean = 0;
    this.leaning = 0;
    this.effort = 0;
    this.standing = 0;
    this.braking = 0;
    this.skid = 0;
    this.wheelie = 0;
    this.wheelieVel = 0;
    this.crank = 1.1;
    this.wheelFront = 0;
    this.wheelRear = 0;
    this.slope = 0;
    this.give = 0;
    this.giving = 0;
    this.airY = 0;
    this.velY = 0;
    this.airborne = false;
    this.hopCooldown = 0;
    this.standstill = 0;
    this.odometerM = Number(localStorage.getItem("psau.metres") || 0);
    this._saveTick = 0;
    this.surfaceKey = "concrete";
    this.surface = SURFACE_PROFILES.concrete;
    this.knockSeed = 1337;
    this.rolled = 0;
    this.knockAt = 0;
    this.age = 0;
  }

  place(x, z, yaw = this.yaw) {
    this.x = x;
    this.z = z;
    this.yaw = wrapAngle(yaw);
    this.y = this.world.elevationAt(x, z);
    this.speed = 0;
    this.accel = 0;
    this.yawRate = 0;
    this.steer = 0;
    this.bars = 0;
    this.lean = 0;
    this.leaning = 0;
    this.effort = 0;
    this.standing = 0;
    this.braking = 0;
    this.skid = 0;
    this.wheelie = 0;
    this.wheelieVel = 0;
    this.airY = 0;
    this.velY = 0;
    this.airborne = false;
    this.give = 0;
    this.giving = 0;
  }

  step(dt, input, onBump) {
    if (dt <= 0) return;
    this.age += dt;
    const prevSpeed = this.speed;

    // Sample surface & terrain gradient along heading
    const fwdX = Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const halfWB = PHYS.wheelbase * 0.5;
    const rearY = this.world.elevationAt(this.x - fwdX * halfWB, this.z - fwdZ * halfWB);
    const frontY = this.world.elevationAt(this.x + fwdX * halfWB, this.z + fwdZ * halfWB);
    const groundY = (rearY + frontY) * 0.5;
    const rawSlope = (frontY - rearY) / PHYS.wheelbase;
    this.slope += (rawSlope - this.slope) * dampFactor(0.18, dt);

    const surfInfo = this.world.surfaceAt(this.x, this.z);
    this.surfaceKey = surfInfo.surface;
    this.surface = SURFACE_PROFILES[this.surfaceKey] || SURFACE_PROFILES.concrete;

    // Bunny Hop (Space)
    if (this.hopCooldown > 0) this.hopCooldown -= dt;
    if (input.hop && !this.airborne && this.hopCooldown <= 0) {
      this.velY = 3.45 + Math.min(0.8, Math.abs(this.speed) * 0.08);
      this.airborne = true;
      this.giving -= 0.45;
      this.hopCooldown = 0.45;
    }

    if (this.airborne) {
      this.velY -= GRAVITY * dt;
      this.airY += this.velY * dt;
      if (this.airY <= 0) {
        const impact = Math.abs(this.velY);
        this.airY = 0;
        this.velY = 0;
        this.airborne = false;
        this.giving -= clamp(impact * 0.14, 0.1, 0.85);
        if (onBump && impact > 1.8) onBump(impact * 0.4);
      }
    }

    // Wheelie / Stoppie pitch stunt (Key X)
    const targetWheelie =
      input.lift && !this.airborne
        ? input.brake > 0.2 && this.speed > 1.5
          ? -0.26 // stoppie nose-manual
          : 0.34  // wheelie / track-stand lift
        : 0;
    this.wheelieVel += ((targetWheelie - this.wheelie) * 55 - this.wheelieVel * 11) * dt;
    this.wheelie = clamp(this.wheelie + this.wheelieVel * dt, -0.32, 0.42);

    // Skid (Key C)
    const wantSkid = input.skid && !this.airborne && Math.abs(this.speed) > 2.2 ? 1 : 0;
    this.skid += (wantSkid - this.skid) * dampFactor(0.08, dt);

    // Longitudinal drive, braking, hill gravity & surface drag
    const absV = Math.abs(this.speed);
    const dirSign = this.speed < 0 ? -1 : 1;
    const goCmd = input.brake > 0.08 ? 0 : input.go;
    const overTop = goCmd > 0 && this.speed > PHYS.top * (input.stand ? 1.14 : 1.0);

    this.effort +=
      ((overTop ? 0 : goCmd) - this.effort) *
      dampFactor(goCmd > this.effort ? PHYS.pushTau : PHYS.easeTau, dt);

    this.standing +=
      ((input.stand && goCmd > 0 && !overTop ? 1 : 0) - this.standing) *
      dampFactor(0.2, dt);

    this.standstill =
      absV < 0.15 && input.brake > 0.3
        ? this.standstill + dt
        : input.brake > 0.3 && this.speed < 0
        ? this.standstill
        : 0;

    const reversing = this.standstill > PHYS.backAfter && !input.stand && !input.hop && !input.lift;
    this.braking += ((reversing ? 0 : input.brake) - this.braking) * dampFactor(PHYS.leverTau, dt);

    if (!this.airborne) {
      const grip = this.surface.grip * (1 - 0.32 * this.skid);
      const dragForce =
        (PHYS.hub + this.surface.drag) * Math.min(1, absV / 0.35) +
        PHYS.air * absV * absV +
        this.skid * 3.1;

      let driveAccel =
        -GRAVITY *
        Math.sin(clamp(this.slope, -0.3, 0.3)) *
        (this.slope * dirSign > 0 ? PHYS.uphill : PHYS.downhill);

      if (this.effort > 0.01 && !reversing) {
        const standMult = (0.4 + 0.6 * this.effort) * (1 + PHYS.standing * this.standing);
        const topNow =
          PHYS.top *
          (input.stand ? 1.14 : 1.0) *
          (0.3 + 0.7 * this.effort) *
          (1 - PHYS.hillPenalty * clamp(this.slope - 0.025, 0, 0.25));
        const torque = Math.min(PHYS.shove, PHYS.power / Math.max(absV, 1)) * standMult;
        const gov = Math.max(0, (topNow - this.speed) / PHYS.governor + dragForce - driveAccel);
        // Dual-pedal stroke cadence pulse below 10 m/s
        const strokeOsc = 1 - 0.18 * (1 - smoothstep(5, 10, absV)) * Math.cos(2 * this.crank);
        driveAccel += Math.min(torque, gov) * Math.min(1, this.effort * 4) * strokeOsc;
      }

      let decel = dragForce;
      if (this.braking > 0.01) {
        decel += this.braking * PHYS.brake * Math.min(1, grip + 0.12);
      }
      if (this.speed > PHYS.most) {
        decel += 3.2 * (this.speed - PHYS.most);
      }
      if (absV < 0.45 && this.effort < 0.05 && !reversing && this.braking < 0.05) {
        decel += 0.65;
      }

      if (reversing) {
        this.speed += (-PHYS.backSpeed - this.speed) * dampFactor(0.24, dt);
      } else if (this.speed < 0) {
        this.speed = Math.min(0, this.speed + (2.0 + this.effort * 3.0) * dt);
      } else {
        this.speed += driveAccel * dt;
        this.speed = Math.max(0, this.speed - decel * dt);
      }
    } else {
      this.speed -= this.speed * 0.025 * dt;
    }

    // Steering, Countersteer & Speed-Dependent Lean (`turn()`)
    const steerRate = 9.5 * dt;
    this.steer += clamp(input.steer - this.steer, -steerRate, steerRate);

    const latGrip = PHYS.sideGrip * this.surface.grip * (1 + 0.28 * this.skid);
    const leanBlend = smoothstep(1.3, 4.4, absV);
    const maxTurnRate = Math.min(latGrip / Math.max(absV, 0.45), PHYS.maxSpin * smoothstep(0, 1.5, absV));
    let desiredYawRate = this.steer * maxTurnRate * (this.speed < -0.02 ? -1 : 1);

    if (absV < 1.2 && this.effort > 0.05) {
      desiredYawRate += this.steer * 1.15 * this.effort * (1 - smoothstep(0.2, 1.2, absV));
    }
    // Natural micro-weave when cruising straight
    if (!this.airborne && absV > 1.8) {
      desiredYawRate +=
        0.045 *
        smoothstep(1.8, 4.5, absV) *
        (1 - Math.min(1, 3 * Math.abs(this.steer))) *
        (Math.sin(1.7 * this.age) + 0.6 * Math.sin(2.9 * this.age + 1.1)) /
        absV;
    }

    const targetLean = !this.airborne
      ? clamp(Math.atan((absV * desiredYawRate) / GRAVITY), -PHYS.maxLean, PHYS.maxLean)
      : this.lean * 0.45;
    const wf = PHYS.leanFreq;
    this.leaning +=
      ((targetLean - this.lean) * wf * wf - 2 * PHYS.leanDamp * wf * this.leaning) * dt;
    this.lean += this.leaning * dt;

    const leanYawRate =
      absV > 0.5 ? (Math.tan(this.lean) * GRAVITY) / absV * (this.speed < -0.02 ? -1 : 1) : desiredYawRate;

    if (this.airborne) {
      this.yawRate *= 1 - dampFactor(0.5, dt);
    } else {
      this.yawRate = desiredYawRate + (leanYawRate - desiredYawRate) * leanBlend * 0.52;
    }

    // Integrate position & heading
    const prevX = this.x;
    const prevZ = this.z;
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt);
    const nx = Math.sin(this.yaw);
    const nz = -Math.cos(this.yaw);
    this.x += nx * this.speed * dt;
    this.z += nz * this.speed * dt;

    // Campus bounds & building/pond collision response
    this.x = clamp(this.x, -910, 910);
    this.z = clamp(this.z, -590, 640);
    const hit = this.world.resolveCollisions(this, 0.52);
    if (hit) {
      const impactV = Math.abs(this.speed) * hit.dot;
      if (impactV > 1.0 && onBump) onBump(impactV);
      if (hit.dot > 0.7) {
        this.speed = Math.abs(this.speed) > 1.4 ? -Math.sign(this.speed) * Math.min(0.6, Math.abs(this.speed) * 0.12) : 0;
      } else {
        this.speed *= Math.max(0.35, 1 - 0.55 * hit.dot);
      }
    }

    // Wheel & Crank Rotation
    const moved = Math.hypot(this.x - prevX, this.z - prevZ) * (this.speed < 0 ? -1 : 1);
    if (moved > 0) {
      this.odometerM += moved;
      this._saveTick += moved;
      if (this._saveTick > 25) {
        this._saveTick = 0;
        try {
          localStorage.setItem("psau.metres", String(Math.round(this.odometerM)));
        } catch {}
      }
    }

    this.wheelFront += moved / PHYS.wheelRadius;
    this.wheelRear += (moved * (1 - this.skid)) / PHYS.wheelRadius;

    if (this.effort > 0.03 && !this.airborne) {
      this.crank += (clamp(absV, 1.5, 6.4) * dt / PHYS.wheelRadius) * 0.44 * (0.55 + 0.65 * this.effort);
    } else if (absV > 0.8) {
      // Level pedals horizontally while coasting (just like bikenyc level())
      const levelCrank = Math.ceil(this.crank / Math.PI - 0.15) * Math.PI;
      this.crank += (levelCrank - this.crank) * dampFactor(0.22, dt);
    }

    // Handlebar angle with countersteer & cadence sway
    const curv = absV > 0.6 ? this.yawRate / (this.speed || 1) : this.steer * 0.55;
    const pedalSway = Math.sin(this.crank) * this.effort * 0.032 * (1 - smoothstep(0.6, 4.2, absV));
    const targetBars = clamp(
      Math.atan(PHYS.wheelbase * curv) - PHYS.counterSteer * this.leaning * leanBlend + pedalSway,
      -0.75,
      0.75
    );
    this.bars += clamp((targetBars - this.bars) * dampFactor(0.035, dt), -4.2 * dt, 4.2 * dt);

    // Deterministic LCG surface roughness & spring-damper frame `give`
    if (!this.airborne) {
      this.rolled += absV * dt;
      if (this.rolled > this.knockAt) {
        this.knockSeed = (Math.imul(this.knockSeed, 1103515245) + 12345) | 0;
        const r01 = ((this.knockSeed >>> 8) & 1023) / 1023;
        this.knockAt = this.rolled + this.surface.pitch * (0.75 + 0.5 * r01);
        this.giving +=
          this.surface.rough *
          (this.knockSeed & 262144 ? 1 : -1) *
          (10 + 16 * r01) *
          Math.min(1, absV / 3.5);
      }
    }
    this.giving += (-this.give * 440 - this.giving * 26) * dt;
    this.give = clamp(this.give + this.giving * dt, -0.11, 0.08);

    this.y = groundY + this.airY;
    this.pitch = Math.atan(this.slope) + this.wheelie + (this.airborne ? clamp(this.velY * 0.06, -0.25, 0.28) : 0);
    this.accel += ((this.speed - prevSpeed) / dt - this.accel) * dampFactor(0.1, dt);
  }
}
