/**
 * Procedural Web Audio Acoustic Engine for PSAU-Bike
 * Synthesizes freewheel pawls clicking when coasting, chain cadence under load,
 * surface-modulated tire roll, speed-proportional wind rush, multi-harmonic brass
 * bicycle bell, bump thuds, and gentle Mt. Arayat foothill birdsong/ambience.
 */

export class CampusSoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem("psau.silent") === "1";
    this.started = false;
    this.windGain = null;
    this.tireGain = null;
    this.tireFilter = null;
    this.ambGain = null;
    this.lastPawlAngle = 0;
    this.lastBirdAt = 0;
  }

  ensureContext() {
    if (this.started) {
      if (this.ctx?.state === "suspended" && !this.muted) {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.started = true;

    // Create shared pink/white noise buffer (2 seconds)
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.14;
    }
    this.noiseBuffer = buf;

    // Wind rush loop
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;
    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = "bandpass";
    windFilter.frequency.value = 420;
    windFilter.Q.value = 0.65;
    this.windFilter = windFilter;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(windFilter).connect(this.windGain).connect(this.ctx.destination);
    windSrc.start();

    // Tire rolling loop
    const tireSrc = this.ctx.createBufferSource();
    tireSrc.buffer = buf;
    tireSrc.loop = true;
    this.tireFilter = this.ctx.createBiquadFilter();
    this.tireFilter.type = "lowpass";
    this.tireFilter.frequency.value = 280;
    this.tireGain = this.ctx.createGain();
    this.tireGain.gain.value = 0;
    tireSrc.connect(this.tireFilter).connect(this.tireGain).connect(this.ctx.destination);
    tireSrc.start();

    // Soft Mt. Arayat breeze / leaf rustle bed
    const ambSrc = this.ctx.createBufferSource();
    ambSrc.buffer = buf;
    ambSrc.loop = true;
    const ambFilter = this.ctx.createBiquadFilter();
    ambFilter.type = "bandpass";
    ambFilter.frequency.value = 1150;
    ambFilter.Q.value = 1.4;
    this.ambGain = this.ctx.createGain();
    this.ambGain.gain.value = this.muted ? 0 : 0.018;
    ambSrc.connect(ambFilter).connect(this.ambGain).connect(this.ctx.destination);
    ambSrc.start();
  }

  setMuted(muted) {
    this.muted = muted;
    try {
      localStorage.setItem("psau.silent", muted ? "1" : "0");
    } catch {}
    if (!this.ctx) return;
    if (muted) {
      this.windGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      this.tireGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      this.ambGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    } else {
      this.ctx.resume().catch(() => {});
      this.ambGain.gain.setTargetAtTime(0.018, this.ctx.currentTime, 0.1);
    }
  }

  ringBell() {
    this.ensureContext();
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    // Double-strike classic brass bicycle bell ("ching-ring!")
    [0, 0.085].forEach((offset, idx) => {
      const partials = [2180, 3295, 4610, 6120];
      partials.forEach((freq, p) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq * (idx === 1 ? 1.012 : 1), now + offset);
        const amp = (0.095 / (p + 1)) * (idx === 1 ? 1.15 : 0.85);
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(amp, now + offset + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + (1.25 - p * 0.2));
        osc.connect(gain).connect(this.ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 1.3);
      });
    });
  }

  playBump(intensity = 1) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.11);
    gain.gain.setValueAtTime(Math.min(0.22, 0.05 * intensity), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  _playPawlTick(volume = 0.025) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(2900 + Math.random() * 400, now);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.011);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.013);
  }

  _playBirdChirp(hour) {
    if (!this.ctx || this.muted || hour < 5.2 || hour > 18.6) return;
    const now = this.ctx.currentTime;
    const base = 2400 + Math.random() * 1100;
    const notes = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < notes; i++) {
      const t0 = now + i * 0.11;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(base, t0);
      osc.frequency.exponentialRampToValueAtTime(base * (1.18 + Math.random() * 0.15), t0 + 0.065);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.016, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.085);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.09);
    }
  }

  update(bike, riderState, hour) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    if (riderState !== "riding") {
      this.windGain.gain.setTargetAtTime(0.006, now, 0.15);
      this.tireGain.gain.setTargetAtTime(0, now, 0.1);
      return;
    }

    const v = Math.abs(bike.speed);
    const windAmt = Math.min(0.14, (v / 13) ** 1.7 * 0.12);
    this.windFilter.frequency.setTargetAtTime(320 + v * 58, now, 0.08);
    this.windGain.gain.setTargetAtTime(windAmt, now, 0.08);

    // Surface-dependent tire noise + skid hiss
    const roughMult =
      bike.surfaceKey === "gravel" ? 2.1 : bike.surfaceKey === "dirt" || bike.surfaceKey === "grass" ? 1.55 : 0.8;
    const tireAmt = bike.airborne ? 0 : Math.min(0.16, (v / 12) * 0.042 * roughMult + bike.skid * 0.11);
    this.tireFilter.frequency.setTargetAtTime(
      bike.skid > 0.2 ? 1200 : bike.surfaceKey === "gravel" ? 680 : 310 + v * 28,
      now,
      0.06
    );
    this.tireGain.gain.setTargetAtTime(tireAmt, now, 0.06);

    // Freewheel ratchet pawl clicks when coasting (effort < 0.05 && speed > 1.0)
    if (!bike.airborne && bike.effort < 0.06 && v > 1.1) {
      const stepRad = 0.26; // ~24-tooth freehub ratchet
      if (Math.abs(bike.wheelRear - this.lastPawlAngle) >= stepRad) {
        this.lastPawlAngle = bike.wheelRear;
        this._playPawlTick(Math.min(0.018, 0.005 + v * 0.0011));
      }
    } else {
      this.lastPawlAngle = bike.wheelRear;
    }

    // Occasional tropical foothill birdsong
    if (now - this.lastBirdAt > 5.5 + Math.random() * 7) {
      this.lastBirdAt = now;
      this._playBirdChirp(hour);
    }
  }
}
