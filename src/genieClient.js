import { GoogleGenAI } from "@google/genai";

/**
 * Genie 4 (`models/genie-4`) Interactive World Client
 * Implements the `genie-4-live-world` specification:
 * - Backend ephemeral token minting (`POST /api/genie-session` -> `auth_tokens/...`)
 * - WebRTC (`{ transport: "webrtc" }` + `session.transport.setVideoElement(videoEl)`)
 *   with automatic downscaled <42 KB 16:9 JPEG `reference_image` (staying strictly
 *   under the 65,536-byte SCTP RTCDataChannel cap)
 * - WebSocket fallback (`{ transport: "websocket" }`) rendering `step.delta` JPEG
 *   frames onto `<canvas>` and 48 kHz 16-bit stereo PCM chunks via Web Audio API
 * - Non-repeating `user_action` (`key_down` / `key_up`) controls + `blur` release
 * - Mid-session `session.send(text)` world steering
 * - Explicit `await session.complete()` teardown to stop server-side billing immediately
 */

const KEY_MAP = {
  KeyW: "key_w",
  KeyA: "key_a",
  KeyS: "key_s",
  KeyD: "key_d",
  ArrowUp: "arrow_up",
  ArrowDown: "arrow_down",
  ArrowLeft: "arrow_left",
  ArrowRight: "arrow_right",
  KeyE: "key_e",
  Space: "space",
};

/**
 * Captures a Three.js `<canvas>` into a 16:9 JPEG strictly under `42 KB` raw bytes
 * (`< 56 KB` base64) so `world_setup` JSON stays under WebRTC's 64 KB DataChannel limit.
 */
export function captureViewportForGenie(sourceCanvas) {
  const targetSizes = [
    [960, 540],
    [640, 360],
    [512, 288],
  ];
  const qualities = [0.72, 0.58, 0.45, 0.34];
  const scratch = document.createElement("canvas");
  const ctx = scratch.getContext("2d");

  for (const [w, h] of targetSizes) {
    scratch.width = w;
    scratch.height = h;
    // Center-crop source to 16:9
    const srcAspect = sourceCanvas.width / Math.max(1, sourceCanvas.height);
    const dstAspect = 16 / 9;
    let sx = 0,
      sy = 0,
      sw = sourceCanvas.width,
      sh = sourceCanvas.height;
    if (srcAspect > dstAspect) {
      sw = Math.round(sh * dstAspect);
      sx = Math.round((sourceCanvas.width - sw) * 0.5);
    } else {
      sh = Math.round(sw / dstAspect);
      sy = Math.round((sourceCanvas.height - sh) * 0.5);
    }
    ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, w, h);

    for (const q of qualities) {
      const dataUrl = scratch.toDataURL("image/jpeg", q);
      const base64 = dataUrl.split(",")[1] || "";
      const rawBytes = Math.ceil((base64.length * 3) / 4);
      if (rawBytes < 40_500 && base64.length < 54_000) {
        return { dataUrl, base64, mimeType: "image/jpeg", rawBytes, width: w, height: h };
      }
    }
  }

  const fallbackUrl = scratch.toDataURL("image/jpeg", 0.28);
  const base64 = fallbackUrl.split(",")[1] || "";
  return {
    dataUrl: fallbackUrl,
    base64,
    mimeType: "image/jpeg",
    rawBytes: Math.ceil((base64.length * 3) / 4),
    width: scratch.width,
    height: scratch.height,
  };
}

export class GenieWorldController {
  constructor({ videoEl, wsCanvasEl, onStatus, onEnded }) {
    this.videoEl = videoEl;
    this.wsCanvasEl = wsCanvasEl;
    this.onStatus = onStatus;
    this.onEnded = onEnded;
    this.session = null;
    this.eventLoop = null;
    this.heldKeys = new Set();
    this.active = false;
    this.pcmCtx = null;
    this.nextAudioTime = 0;
    this._bindHandlers();
  }

  _bindHandlers() {
    this._onKeyDown = (e) => {
      if (!this.active || !this.session || e.repeat) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const input = KEY_MAP[e.code];
      if (!input || this.heldKeys.has(input)) return;
      e.preventDefault();
      this.heldKeys.add(input);
      void this.session
        .send({
          event_type: "user_action",
          action: "key_down",
          input,
        })
        .catch((err) => console.warn("Genie key_down error:", err));
    };

    this._onKeyUp = (e) => {
      if (!this.active || !this.session) return;
      const input = KEY_MAP[e.code];
      if (!input || !this.heldKeys.delete(input)) return;
      e.preventDefault();
      void this.session
        .send({
          event_type: "user_action",
          action: "key_up",
          input,
        })
        .catch((err) => console.warn("Genie key_up error:", err));
    };

    this._releaseAllKeys = () => {
      if (!this.session) {
        this.heldKeys.clear();
        return;
      }
      for (const input of this.heldKeys) {
        void this.session
          .send({
            event_type: "user_action",
            action: "key_up",
            input,
          })
          .catch(() => {});
      }
      this.heldKeys.clear();
    };
  }

  async checkServerConfigured() {
    try {
      const resp = await fetch("/api/genie-status");
      if (!resp.ok) return { configured: false };
      return await resp.json();
    } catch {
      return { configured: false };
    }
  }

  async start({ promptText, referenceImageBase64 = null, transport = "webrtc" }) {
    if (this.active) {
      await this.stop();
    }

    this.onStatus("Requesting ephemeral Genie 4 auth_token from /api/genie-session…");
    const resp = await fetch("/api/genie-session", { method: "POST" });
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(
        payload.error ||
          `Genie 4 session creation failed (HTTP ${resp.status}). Ensure GEMINI_API_KEY (paid tier) is set.`
      );
    }

    const { interactionId, authToken } = payload;

    // Authenticate browser client strictly with interaction-scoped ephemeral token
    const clientAi = new GoogleGenAI({
      apiKey: authToken,
      apiVersion: "v1beta",
    });

    this.onStatus(`Connecting to models/genie-4 (${transport.toUpperCase()})…`);
    const session = await clientAi.interactions.connect(
      interactionId,
      { transport, api_version: "v1beta" },
      { timeout_ms: 30_000 }
    );

    this.session = session;
    this.active = true;

    if (transport === "webrtc") {
      this.wsCanvasEl.hidden = true;
      this.videoEl.hidden = false;
      session.transport.setVideoElement(this.videoEl);
    } else {
      this.videoEl.hidden = true;
      this.wsCanvasEl.hidden = false;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        this.pcmCtx = new AC({ sampleRate: 48_000 });
        this.nextAudioTime = this.pcmCtx.currentTime;
      }
    }

    // Single active receive() loop (never wrap in outer while True)
    const wsCtx = this.wsCanvasEl.getContext("2d");
    this.eventLoop = (async () => {
      try {
        for await (const event of session.receive()) {
          if (event.event_type === "step.delta" && transport === "websocket") {
            const delta = event.delta;
            if (delta?.type === "video" && delta.data) {
              const img = new Image();
              img.onload = () => {
                wsCtx.drawImage(img, 0, 0, this.wsCanvasEl.width, this.wsCanvasEl.height);
              };
              img.src = `data:image/jpeg;base64,${delta.data}`;
            } else if (delta?.type === "audio" && delta.data && this.pcmCtx) {
              this._playPcm48kStereo(delta.data);
            }
          } else if (event.event_type === "error") {
            console.error("Genie 4 stream error:", event.error);
            this.onStatus(`Genie 4 error: ${JSON.stringify(event.error)}`);
          } else if (
            event.event_type === "interaction.completed" ||
            event.event_type === "interaction.canceled"
          ) {
            break;
          }
        }
      } catch (err) {
        if (this.active) {
          this.onStatus(`Genie 4 stream closed: ${err.message || err}`);
        }
      } finally {
        const wasActive = this.active;
        this.active = false;
        this._detachListeners();
        if (wasActive && this.onEnded) this.onEnded();
      }
    })();

    // Mandatory initial world_setup event (reference_image placed at top-level sibling of world_prompt, no "type" field)
    const setupEvent = {
      event_type: "world_setup",
      world_prompt: { text: promptText },
    };
    if (referenceImageBase64) {
      setupEvent.reference_image = {
        mime_type: "image/jpeg",
        data: referenceImageBase64,
      };
    }

    this.onStatus("Initializing PSAU interactive world (world_setup)… Use WASD / Arrow keys to move!");
    await session.send(setupEvent);

    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("blur", this._releaseAllKeys);
  }

  _playPcm48kStereo(base64Data) {
    if (!this.pcmCtx) return;
    const bin = atob(base64Data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const samples = new Int16Array(bytes.buffer);
    const frames = Math.floor(samples.length / 2);
    if (frames <= 0) return;

    const audioBuf = this.pcmCtx.createBuffer(2, frames, 48_000);
    const left = audioBuf.getChannelData(0);
    const right = audioBuf.getChannelData(1);
    for (let i = 0; i < frames; i++) {
      left[i] = samples[i * 2] / 32768;
      right[i] = samples[i * 2 + 1] / 32768;
    }
    const src = this.pcmCtx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(this.pcmCtx.destination);
    const startAt = Math.max(this.pcmCtx.currentTime, this.nextAudioTime);
    src.start(startAt);
    this.nextAudioTime = startAt + audioBuf.duration;
  }

  async steer(text) {
    if (!this.active || !this.session || !text.trim()) return;
    await this.session.send(text.trim());
    this.onStatus(`Steered world: "${text.trim()}"`);
  }

  _detachListeners() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("blur", this._releaseAllKeys);
  }

  async stop() {
    this._detachListeners();
    this._releaseAllKeys();
    const s = this.session;
    this.session = null;
    this.active = false;

    if (s) {
      try {
        // Ends server-side generation and stops video token billing immediately
        await s.complete();
      } catch (err) {
        console.warn("Genie session.complete() warning:", err);
      }
    }
    if (this.eventLoop) {
      await this.eventLoop.catch(() => {});
      this.eventLoop = null;
    }
    if (this.pcmCtx) {
      await this.pcmCtx.close().catch(() => {});
      this.pcmCtx = null;
    }
    this.onStatus("Genie 4 interaction completed (server billing stopped cleanly).");
  }
}
