/**
 * audio_visualizer.js
 * Real-time Web Audio API AnalyserNode + multi-band frequency analyzer (bass, mid, treble),
 * beat detector, legal/CORS-respecting fallback synthesizer for embedded/restricted streams
 * (YouTube / Spotify / non-CORS hosts), and 8 independently configurable visualizer configs.
 */
(function (global) {
  "use strict";

  const VISUALIZER_META = [
    {
      id: "circularSpectrum",
      name: "Circular Spectrum",
      desc: "Glowing audio rays around the Moon & planets",
    },
    {
      id: "cosmicPulse",
      name: "Cosmic Pulse",
      desc: "Planetary aura & limb glow pulsing to bass beats",
    },
    {
      id: "particleExplosion",
      name: "Particle Explosion",
      desc: "Radial luminous star bursts on strong beats",
    },
    {
      id: "soundWaves",
      name: "Sound Waves",
      desc: "Expanding circular shockwaves across deep space",
    },
    {
      id: "auroraFlow",
      name: "Aurora Flow",
      desc: "Flowing celestial aurora curtains reacting to mids & highs",
    },
    {
      id: "energyRings",
      name: "Energy Rings",
      desc: "Tilted 3D orbital rings expanding with rhythm",
    },
    {
      id: "galaxyVibration",
      name: "Galaxy Vibration",
      desc: "Harmonic spiral & nebula resonance synced to audio",
    },
    {
      id: "frequencyBars",
      name: "Frequency Bars",
      desc: "Ambient lower-horizon crystalline frequency spectrum",
    },
  ];

  function makeDefaultVizConfig() {
    const out = {};
    for (const item of VISUALIZER_META) {
      out[item.id] = {
        enabled: true,
        intensity: 1.0,
        speed: 1.0,
        glow: 1.0,
      };
    }
    return out;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  class AudioVisualizerEngine {
    constructor() {
      this.audioCtx = null;
      this.analyser = null;
      this.sourceNode = null;
      this.connectedAudioEl = null;
      this.fftRaw = new Uint8Array(128);
      this.bins = new Float32Array(48);

      this.corsSupported = false;
      this.analysisMode = "standby"; // 'live_fft' | 'fallback' | 'standby'
      this.analysisReason = "Paused";

      // Smoothed frequency bands (0..1)
      this.bass = 0;
      this.mid = 0;
      this.treble = 0;
      this.energy = 0;
      this.beat = false;
      this.beatPulse = 0;

      this._bassAvg = 0.08;
      this._lastBeatAt = 0;
      this._lastFallbackBeatAt = 0;
      this._lastSampleAt = 0;
    }

    static get VISUALIZER_META() {
      return VISUALIZER_META;
    }

    static get DEFAULT_VIZ_CONFIG() {
      return makeDefaultVizConfig();
    }

    /**
     * Checks whether a URL supports CORS cleanly before enabling crossOrigin="anonymous"
     * so non-CORS direct MP3s still play normally and switch cleanly to ambient fallback.
     */
    async prepareDirectAudioElement(audioEl, url) {
      if (!audioEl || !url) {
        this.corsSupported = false;
        return false;
      }

      // Same-origin, blob:, or data: always allow Web Audio AnalyserNode
      let isSameOrigin = false;
      try {
        if (url.startsWith("blob:") || url.startsWith("data:") || url.startsWith("/")) {
          isSameOrigin = true;
        } else {
          const parsed = new URL(url, global.location.href);
          isSameOrigin = parsed.origin === global.location.origin;
        }
      } catch (_) {
        isSameOrigin = false;
      }

      let allowCors = isSameOrigin;
      if (!allowCors) {
        try {
          const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
          const timer = ctrl ? setTimeout(() => ctrl.abort(), 1100) : null;
          const res = await fetch(url, {
            method: "HEAD",
            mode: "cors",
            signal: ctrl ? ctrl.signal : undefined,
          });
          if (timer) clearTimeout(timer);
          allowCors = Boolean(res && res.ok);
        } catch (_) {
          allowCors = false;
        }
      }

      this.corsSupported = allowCors;
      if (allowCors) {
        audioEl.crossOrigin = "anonymous";
        this._ensureGraphForAudio(audioEl);
      } else {
        // Leave audioEl without crossOrigin & unattached to MediaElementSource
        // so audio never gets muted/blocked by browser CORS policies.
        if (audioEl.hasAttribute("crossorigin")) {
          audioEl.removeAttribute("crossorigin");
        }
      }
      return allowCors;
    }

    _ensureGraphForAudio(audioEl) {
      const Ctx = global.AudioContext || global.webkitAudioContext;
      if (!Ctx || !audioEl) return false;
      try {
        if (!this.audioCtx) {
          this.audioCtx = new Ctx();
          this.analyser = this.audioCtx.createAnalyser();
          this.analyser.fftSize = 256;
          this.analyser.smoothingTimeConstant = 0.78;
          this.fftRaw = new Uint8Array(this.analyser.frequencyBinCount);
        }
        if (this.connectedAudioEl !== audioEl) {
          this.sourceNode = this.audioCtx.createMediaElementSource(audioEl);
          this.sourceNode.connect(this.analyser);
          this.analyser.connect(this.audioCtx.destination);
          this.connectedAudioEl = audioEl;
        }
        return true;
      } catch (_) {
        this.corsSupported = false;
        return false;
      }
    }

    resumeContext() {
      if (this.audioCtx && this.audioCtx.state === "suspended") {
        this.audioCtx.resume().catch(() => {});
      }
    }

    /**
     * Sample current frame's spectrum, Bass / Mid / Treble, and beat state.
     */
    sample(tNowSec, isPlaying, provider = "none") {
      const dt = this._lastSampleAt > 0 ? clamp(tNowSec - this._lastSampleAt, 0.001, 0.08) : 0.016;
      this._lastSampleAt = tNowSec;
      this.beat = false;

      if (!isPlaying) {
        this.analysisMode = "standby";
        this.analysisReason = "Paused — ambient idle glow";
        this.bass += (0.04 - this.bass) * Math.min(1, dt * 6);
        this.mid += (0.04 - this.mid) * Math.min(1, dt * 6);
        this.treble += (0.03 - this.treble) * Math.min(1, dt * 6);
        this.energy += (0.06 - this.energy) * Math.min(1, dt * 5);
        this.beatPulse = Math.max(0, this.beatPulse - dt * 3.0);
        for (let i = 0; i < this.bins.length; i++) {
          const idle = 0.035 + 0.025 * Math.sin(tNowSec * 1.4 + i * 0.32);
          this.bins[i] += (idle - this.bins[i]) * Math.min(1, dt * 6);
        }
        return this._snapshot(isPlaying);
      }

      // Check if live AnalyserNode stream is attached and outputting non-silent samples
      let usedLiveFft = false;
      if (
        provider === "direct" &&
        this.corsSupported &&
        this.analyser &&
        this.audioCtx &&
        this.audioCtx.state === "running"
      ) {
        this.analyser.getByteFrequencyData(this.fftRaw);
        let peak = 0;
        for (let i = 0; i < this.fftRaw.length; i++) {
          if (this.fftRaw[i] > peak) peak = this.fftRaw[i];
        }
        if (peak > 1) {
          usedLiveFft = true;
        }
      }

      if (usedLiveFft) {
        this.analysisMode = "live_fft";
        this.analysisReason = "Live Web Audio AnalyserNode (FFT)";

        // Compute Bass (bins 0..6), Mid (7..28), Treble (29..84)
        let bassAcc = 0;
        for (let i = 0; i <= 6; i++) bassAcc += this.fftRaw[i];
        const rawBass = clamp(bassAcc / (7 * 255), 0, 1);

        let midAcc = 0;
        for (let i = 7; i <= 28; i++) midAcc += this.fftRaw[i];
        const rawMid = clamp(midAcc / (22 * 255), 0, 1);

        let trebAcc = 0;
        for (let i = 29; i <= 84; i++) trebAcc += this.fftRaw[i];
        const rawTreble = clamp((trebAcc / (56 * 255)) * 1.35, 0, 1);

        this.bass += (rawBass - this.bass) * Math.min(1, dt * 18);
        this.mid += (rawMid - this.mid) * Math.min(1, dt * 15);
        this.treble += (rawTreble - this.treble) * Math.min(1, dt * 16);

        // Beat detection using moving bass baseline
        this._bassAvg += (rawBass - this._bassAvg) * Math.min(1, dt * 2.4);
        if (
          rawBass > Math.max(0.24, this._bassAvg * 1.32) &&
          tNowSec - this._lastBeatAt > 0.22
        ) {
          this.beat = true;
          this.beatPulse = 1.0;
          this._lastBeatAt = tNowSec;
        } else {
          this.beatPulse = Math.max(0, this.beatPulse - dt * 3.4);
        }

        // Resample 128 FFT bins smoothly to 48 spectrum bars
        for (let i = 0; i < this.bins.length; i++) {
          const srcIdx = Math.min(95, Math.floor((i / this.bins.length) * 86));
          const val = clamp(this.fftRaw[srcIdx] / 255, 0.02, 1);
          this.bins[i] += (val - this.bins[i]) * Math.min(1, dt * 22);
        }
      } else {
        // Honest restricted-source ambient reactive fallback (YouTube / Spotify / non-CORS)
        this.analysisMode = "fallback";
        if (provider === "youtube") {
          this.analysisReason = "YouTube IFrame restricts PCM access — Ambient Sync Fallback";
        } else if (provider === "spotify") {
          this.analysisReason = "Spotify Embed restricts PCM access — Ambient Sync Fallback";
        } else {
          this.analysisReason = "Stream CORS restricted — Ambient Sync Fallback";
        }

        // Musical 116 BPM procedural pulse envelope across Bass / Mid / Treble
        const beatPhase = (tNowSec * 1.933) % 1.0; // ~116 BPM
        const kickEnv = Math.pow(Math.max(0, 1 - beatPhase * 2.6), 2.1);
        const snarePhase = ((tNowSec * 1.933 + 0.5) % 1.0);
        const snareEnv = Math.pow(Math.max(0, 1 - snarePhase * 3.2), 2.4);

        const synBass = clamp(0.24 + kickEnv * 0.56 + 0.08 * Math.sin(tNowSec * 1.8), 0, 1);
        const synMid = clamp(0.26 + snareEnv * 0.36 + 0.14 * Math.sin(tNowSec * 3.1 + 1.1), 0, 1);
        const synTreble = clamp(0.20 + 0.22 * (0.5 + 0.5 * Math.sin(tNowSec * 6.4)) + snareEnv * 0.2, 0, 1);

        this.bass += (synBass - this.bass) * Math.min(1, dt * 14);
        this.mid += (synMid - this.mid) * Math.min(1, dt * 12);
        this.treble += (synTreble - this.treble) * Math.min(1, dt * 14);

        if (beatPhase < 0.14 && tNowSec - this._lastFallbackBeatAt > 0.42) {
          this.beat = true;
          this.beatPulse = 0.92;
          this._lastFallbackBeatAt = tNowSec;
        } else {
          this.beatPulse = Math.max(0, this.beatPulse - dt * 2.8);
        }

        for (let i = 0; i < this.bins.length; i++) {
          const frac = i / this.bins.length;
          const bandInfluence =
            frac < 0.25 ? synBass : frac < 0.65 ? synMid : synTreble;
          const wave =
            0.14 +
            bandInfluence *
              0.68 *
              (0.55 + 0.45 * Math.sin(tNowSec * (3.2 + (i % 5) * 0.7) + i * 0.44)) *
              (0.65 + 0.35 * Math.cos(tNowSec * 2.3 - i * 0.28));
          this.bins[i] += (clamp(wave, 0.04, 1) - this.bins[i]) * Math.min(1, dt * 14);
        }
      }

      this.energy = clamp(this.bass * 0.46 + this.mid * 0.34 + this.treble * 0.20, 0, 1);
      return this._snapshot(isPlaying);
    }

    _snapshot(isPlaying) {
      return {
        playing: Boolean(isPlaying),
        mode: this.analysisMode,
        reason: this.analysisReason,
        bass: this.bass,
        mid: this.mid,
        treble: this.treble,
        energy: this.energy,
        beat: this.beat,
        beatPulse: this.beatPulse,
        bins: this.bins,
      };
    }
  }

  global.AudioVisualizerEngine = AudioVisualizerEngine;
})(window);
