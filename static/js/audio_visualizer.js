/**
 * audio_visualizer.js
 * Real-time Web Audio API AnalyserNode (fftSize=1024) + 64 logarithmic frequency bands
 * (subBass, bass, lowMid, vocals, mid, treble), real time-domain oscilloscope waveform,
 * spectral-flux beat detector, legal/CORS-respecting fallback for embedded streams
 * (YouTube / Spotify / non-CORS hosts), and visualizer style definitions.
 */
(function (global) {
  "use strict";

  const VIZ_STYLES = [
    { id: "bars", label: "Bars", desc: "Dynamic logarithmic frequency bars with gravity peak caps" },
    { id: "waves", label: "Waves", desc: "Fluid multi-layer real-time audio oscilloscope waves" },
    { id: "circular", label: "Circular", desc: "72-ray harmonic spectrum orbiting the album artwork" },
    { id: "particles", label: "Particles", desc: "Bass & beat-reactive luminous particle bursts" },
    { id: "neon", label: "Neon EQ", desc: "Segmented neon studio equalizer meters with peak hold" },
    { id: "galaxy", label: "Galaxy", desc: "Swirling cosmic spiral & stardust driven by vocals & bass" },
  ];

  const VISUALIZER_META = [
    {
      id: "circularSpectrum",
      name: "Circular Spectrum",
      desc: "Glowing audio rays around the Moon & album artwork",
    },
    {
      id: "cosmicPulse",
      name: "Cosmic Pulse",
      desc: "Planetary aura & limb glow pulsing to sub-bass beats",
    },
    {
      id: "particleExplosion",
      name: "Particle Explosion",
      desc: "Radial luminous star bursts triggered on kick transients",
    },
    {
      id: "soundWaves",
      name: "Sound Waves",
      desc: "Fluid audio-reactive waves & shockwaves across space",
    },
    {
      id: "auroraFlow",
      name: "Aurora Flow",
      desc: "Flowing celestial aurora curtains reacting to vocals & highs",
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
      this.sourceNodes = typeof WeakMap !== "undefined" ? new WeakMap() : null;
      this.connectedAudioEl = null;

      this.fftSize = 1024;
      this.fftRaw = new Uint8Array(512);
      this.timeRaw = new Float32Array(256);

      // 64 logarithmic spectral bars + floating peak caps + 128-point fluid waveform
      this.bins = new Float32Array(64);
      this.peaks = new Float32Array(64);
      this.waveform = new Float32Array(128);
      this._prevFlux = new Float32Array(32);
      this._bandRanges = null;
      this._bandSampleRate = 0;

      this.corsSupported = false;
      this.analysisMode = "standby"; // 'live_fft' | 'fallback' | 'standby'
      this.analysisReason = "Paused";

      // Smoothed musical frequency bands (0..1)
      this.subBass = 0;
      this.bass = 0;
      this.lowMid = 0;
      this.vocals = 0;
      this.mid = 0;
      this.treble = 0;
      this.energy = 0;
      this.centroid = 0.35;
      this.beat = false;
      this.beatPulse = 0;

      this._bassAvg = 0.08;
      this._fluxAvg = 0.04;
      this._lastBeatAt = 0;
      this._lastFallbackBeatAt = 0;
      this._lastSampleAt = 0;
      this._lastTrackPos = -1;
      this._simPhaseAcc = 0;
    }

    static get VISUALIZER_META() {
      return VISUALIZER_META;
    }

    static get VIZ_STYLES() {
      return VIZ_STYLES;
    }

    static get DEFAULT_VIZ_CONFIG() {
      return makeDefaultVizConfig();
    }

    static createStageState() {
      return {
        galaxyAngle: 0,
        particles: Array.from({ length: 96 }, (_, idx) => ({
          x: (idx * 0.6180339) % 1,
          y: 0.5 + (((idx * 0.37) % 1) - 0.5) * 0.5,
          vx: 0,
          vy: 0,
          size: 1.2 + (idx % 4) * 0.65,
          energy: 0.25 + (idx % 5) * 0.14,
          hueIdx: idx % 3,
          phase: idx * 0.42,
        })),
      };
    }

    /**
     * Shared 6-style stage visualizer renderer used identically by Music Studio showcase
     * and the main portrait page's cosmic horizon layer.
     */
    static drawStageStyle(ctx, x0, y0, vw, vh, styleId, audioFrame, tNow, dt, stageState, alpha = 1.0, opts = {}) {
      if (!ctx || alpha <= 0.01 || vw <= 0 || vh <= 0) return;
      const st = stageState || AudioVisualizerEngine.createStageState();
      const bins = (audioFrame && audioFrame.bins) || [];
      const peaks = (audioFrame && audioFrame.peaks) || bins;
      const waveform = (audioFrame && audioFrame.waveform) || null;
      const subBass = Number(audioFrame?.subBass ?? audioFrame?.bass ?? 0.08);
      const bass = Number(audioFrame?.bass ?? 0.08);
      const vocals = Number(audioFrame?.vocals ?? audioFrame?.mid ?? 0.08);
      const treble = Number(audioFrame?.treble ?? 0.06);
      const beatPulse = Number(audioFrame?.beatPulse ?? 0);
      const isPlaying = Boolean(audioFrame && audioFrame.playing);
      const ampScale = Number(opts.ampScale ?? 1.0);

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.translate(x0, y0);

      if (styleId === "bars") {
        const count = Math.min(opts.maxBars || 56, bins.length || 56);
        const gap = opts.barGap ?? 3;
        const barW = Math.max(2, (vw - gap * (count - 1)) / count);
        const maxH = (vh - 10) * ampScale;
        const grad = ctx.createLinearGradient(0, vh, 0, Math.max(0, vh - maxH));
        grad.addColorStop(0.0, "rgba(104, 142, 255, 0.36)");
        grad.addColorStop(0.42, "rgba(164, 126, 255, 0.85)");
        grad.addColorStop(0.82, "rgba(255, 214, 146, 0.94)");
        grad.addColorStop(1.0, "rgba(255, 255, 255, 0.99)");
        ctx.fillStyle = grad;
        for (let i = 0; i < count; i++) {
          const idx = opts.mirrorBars
            ? Math.floor((Math.abs(i - (count - 1) * 0.5) / Math.max(1, count * 0.5)) * Math.max(0, bins.length - 1))
            : Math.floor((i / count) * bins.length);
          const raw = Math.max(0.03, Math.min(1.0, bins[idx] || 0));
          const bandWeight = idx < 14 ? 1.0 + subBass * 0.25 : 1.0;
          const bh = Math.max(3, Math.min(vh - 6, raw * bandWeight * maxH * (isPlaying ? 1.0 : 0.42)));
          const x = i * (barW + gap);
          const y = vh - bh;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(x, y, barW, bh, 2);
          else ctx.rect(x, y, barW, bh);
          ctx.fill();

          const pk = Math.max(raw, Math.min(1.0, peaks[idx] || raw));
          const py = Math.max(2, vh - Math.min(vh - 6, pk * bandWeight * maxH * (isPlaying ? 1.0 : 0.42)) - 3);
          ctx.fillStyle = idx < 14 ? "rgba(255, 224, 152, 0.92)" : "rgba(220, 234, 255, 0.9)";
          ctx.fillRect(x, py, barW, 2);
          ctx.fillStyle = grad;
        }
      } else if (styleId === "waves") {
        const waveMult = (isPlaying ? 1.0 : 0.36) * ampScale;
        const layers = [
          { amp: 0.44 + bass * 0.48 + beatPulse * 0.14, freq: 1.0, spd: 2.1, col: "255, 206, 124", lw: 2.6, wScale: 1.0 },
          { amp: 0.34 + vocals * 0.42, freq: 1.8, spd: -3.2, col: "172, 136, 255", lw: 2.1, wScale: 0.82 },
          { amp: 0.20 + treble * 0.36, freq: 3.1, spd: 4.8, col: "110, 214, 255", lw: 1.5, wScale: 0.65 },
        ];
        ctx.globalCompositeOperation = "lighter";
        const pts = waveform && waveform.length ? waveform.length : 64;
        for (let l = 0; l < layers.length; l++) {
          const ly = layers[l];
          ctx.beginPath();
          const midY = vh * 0.56;
          for (let i = 0; i < pts; i++) {
            const frac = i / (pts - 1);
            const x = frac * vw;
            const env = Math.sin(frac * Math.PI);
            const pcm = waveform ? waveform[i] : 0;
            const harmonic = Math.sin(frac * Math.PI * 2 * ly.freq + tNow * ly.spd) * (0.14 + bass * 0.25);
            const y = midY + (pcm * ly.wScale * (0.65 + ly.amp) + harmonic) * (vh * 0.38) * env * waveMult;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = `rgba(${ly.col}, ${Math.min(0.95, 0.42 + ly.amp * 0.42)})`;
          ctx.lineWidth = ly.lw;
          ctx.stroke();
        }
      } else if (styleId === "circular") {
        const cx = vw * 0.5;
        const cy = vh * 0.92;
        const baseR = Math.min(vw * 0.24, vh * 0.72);
        const rays = 56;
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        for (let i = 0; i < rays; i++) {
          const frac = i / (rays - 1);
          const ang = -Math.PI + frac * Math.PI;
          const bIdx = Math.floor(Math.abs(frac - 0.5) * 2 * Math.max(0, bins.length - 1));
          const val = Math.max(0.05, bins[bIdx] || 0.05);
          const len = 4 + val * (vh * 0.48) * (0.85 + bass * 0.35) * (isPlaying ? 1.0 : 0.4) * ampScale;
          const x1 = cx + Math.cos(ang) * baseR * 0.44;
          const y1 = cy + Math.sin(ang) * baseR * 0.44;
          const x2 = cx + Math.cos(ang) * (baseR * 0.44 + len);
          const y2 = cy + Math.sin(ang) * (baseR * 0.44 + len);
          ctx.strokeStyle = i % 2 === 0 ? `rgba(182, 152, 255, ${0.42 + val * 0.54})` : `rgba(255, 214, 138, ${0.42 + val * 0.54})`;
          ctx.lineWidth = 2.3;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
      } else if (styleId === "particles") {
        ctx.globalCompositeOperation = "lighter";
        const cols = ["255, 212, 132", "178, 146, 255", "112, 218, 255"];
        for (let i = 0; i < st.particles.length; i++) {
          const p = st.particles[i];
          const band = i < 32 ? bass : i < 64 ? vocals : treble;
          if (audioFrame && audioFrame.beat && i % 3 === 0) {
            p.vy = -(0.35 + bass * 0.85 + Math.random() * 0.35);
            p.vx = (Math.random() - 0.5) * (0.28 + treble * 0.35);
          }
          p.x = (((p.x + p.vx * dt + Math.sin(tNow * 1.4 + p.phase) * 0.04 * dt) % 1) + 1) % 1;
          p.y += p.vy * dt - (0.04 + band * 0.14) * dt;
          p.vy *= Math.pow(0.24, dt);
          p.vx *= Math.pow(0.32, dt);
          if (p.y < -0.05) p.y = 1.04;
          if (p.y > 1.05) p.y = 0.0;
          const px = p.x * vw;
          const py = p.y * vh;
          const r = p.size * (0.9 + band * 1.9 + beatPulse * 0.7) * ampScale;
          const g = ctx.createRadialGradient(px, py, 0, px, py, r * 2.5);
          const col = cols[p.hueIdx];
          const pa = Math.min(0.95, (0.26 + band * 0.65) * (isPlaying ? 1.0 : 0.45));
          g.addColorStop(0, `rgba(255, 255, 255, ${pa})`);
          g.addColorStop(0.45, `rgba(${col}, ${pa * 0.6})`);
          g.addColorStop(1, `rgba(${col}, 0)`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(px, py, r * 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (styleId === "neon") {
        const colsCount = Math.min(48, Math.max(32, Math.floor(vw / 18)));
        const rowsCount = 8;
        const colGap = 4;
        const rowGap = 2.5;
        const cw = Math.max(4, (vw - colGap * (colsCount - 1)) / colsCount);
        const ch = (vh - 10 - rowGap * (rowsCount - 1)) / rowsCount;
        ctx.globalCompositeOperation = "lighter";
        for (let c = 0; c < colsCount; c++) {
          const bIdx = opts.mirrorBars
            ? Math.floor((Math.abs(c - (colsCount - 1) * 0.5) / Math.max(1, colsCount * 0.5)) * Math.max(0, bins.length - 1))
            : Math.floor((c / colsCount) * bins.length);
          const val = Math.min(1.0, Math.max(0.04, (bins[bIdx] || 0) * (isPlaying ? ampScale : 0.4)));
          const litRows = Math.max(1, Math.round(val * rowsCount));
          const x = c * (cw + colGap);
          for (let r = 0; r < litRows; r++) {
            const y = vh - (r + 1) * ch - r * rowGap - 3;
            const zoneRgb = r >= rowsCount - 2 ? "255, 132, 198" : r >= rowsCount - 5 ? "148, 228, 255" : "152, 128, 255";
            ctx.fillStyle = `rgba(${zoneRgb}, ${0.52 + (r / rowsCount) * 0.45})`;
            ctx.fillRect(x, y, cw, ch);
          }
          const pkRow = Math.min(rowsCount - 1, Math.floor((peaks[bIdx] || val) * rowsCount));
          const py = vh - (pkRow + 1) * ch - pkRow * rowGap - 3;
          ctx.fillStyle = "rgba(255, 245, 220, 0.95)";
          ctx.fillRect(x, py, cw, 2);
        }
      } else if (styleId === "galaxy") {
        st.galaxyAngle += dt * (0.55 + vocals * 1.4 + bass * 0.9);
        const cx = vw * 0.5;
        const cy = vh * 0.52;
        ctx.globalCompositeOperation = "lighter";
        const arms = 3;
        const knots = 28;
        for (let a = 0; a < arms; a++) {
          const armTheta = (a / arms) * Math.PI * 2 + st.galaxyAngle;
          for (let k = 1; k <= knots; k++) {
            const frac = k / knots;
            const bIdx = Math.floor(frac * Math.max(0, bins.length - 1));
            const val = (bins[bIdx] || 0.1) * (isPlaying ? ampScale : 0.45);
            const rad = frac * (vw * 0.44) * (0.85 + bass * 0.28 + beatPulse * 0.12);
            const ang = armTheta + frac * 4.1;
            const sx = cx + Math.cos(ang) * rad;
            const sy = cy + Math.sin(ang) * rad * 0.26;
            const kr = (1.6 + val * 5.0) * (1.2 - frac * 0.45);
            const col = frac < 0.35 ? "255, 214, 148" : a % 2 === 0 ? "166, 132, 255" : "96, 206, 255";
            const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, kr * 2.2);
            g.addColorStop(0, `rgba(255, 255, 255, ${0.42 + val * 0.5})`);
            g.addColorStop(0.5, `rgba(${col}, ${0.22 + val * 0.45})`);
            g.addColorStop(1, `rgba(${col}, 0)`);
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(sx, sy, kr * 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      ctx.restore();
    }

    _buildLogRanges(sampleRate, binCount) {
      const sr = sampleRate || 48000;
      if (this._bandRanges && this._bandSampleRate === sr && this._bandRanges.length === this.bins.length) {
        return this._bandRanges;
      }
      const nyquist = sr * 0.5;
      const minHz = 30;
      const maxHz = Math.min(16500, nyquist * 0.94);
      const count = this.bins.length;
      const ranges = new Array(count);
      const logMin = Math.log(minHz);
      const logMax = Math.log(maxHz);
      for (let i = 0; i < count; i++) {
        const fLo = Math.exp(logMin + (i / count) * (logMax - logMin));
        const fHi = Math.exp(logMin + ((i + 1) / count) * (logMax - logMin));
        const bLo = clamp(Math.floor((fLo / nyquist) * binCount), 1, binCount - 1);
        const bHi = clamp(Math.max(bLo + 1, Math.ceil((fHi / nyquist) * binCount)), bLo + 1, binCount);
        ranges[i] = [bLo, bHi];
      }
      this._bandRanges = ranges;
      this._bandSampleRate = sr;
      return ranges;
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
          const timer = ctrl ? setTimeout(() => ctrl.abort(), 950) : null;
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
        if (!url.startsWith("blob:") && !url.startsWith("data:")) {
          audioEl.crossOrigin = "anonymous";
        } else if (audioEl.hasAttribute("crossorigin")) {
          audioEl.removeAttribute("crossorigin");
        }
        this._ensureGraphForAudio(audioEl);
      } else {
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
          this.analyser.fftSize = this.fftSize;
          this.analyser.smoothingTimeConstant = 0.72;
          this.fftRaw = new Uint8Array(this.analyser.frequencyBinCount);
          this.timeRaw = new Float32Array(this.analyser.fftSize);
        }
        if (this.connectedAudioEl !== audioEl) {
          let node = this.sourceNodes ? this.sourceNodes.get(audioEl) : null;
          if (!node) {
            node = this.audioCtx.createMediaElementSource(audioEl);
            node.connect(this.analyser);
            if (this.sourceNodes) this.sourceNodes.set(audioEl, node);
          }
          if (!this._destConnected) {
            this.analyser.connect(this.audioCtx.destination);
            this._destConnected = true;
          }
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
     * Sample current frame's 64 log bins, waveform, Bass / Vocals / Mid / Treble, and flux beat state.
     */
    sample(tNowSec, isPlaying, provider = "none", playbackMeta = null) {
      const dt = this._lastSampleAt > 0 ? clamp(tNowSec - this._lastSampleAt, 0.001, 0.06) : 0.016;
      this._lastSampleAt = tNowSec;
      this.beat = false;

      const metaVol = playbackMeta && Number.isFinite(playbackMeta.volume) ? clamp(playbackMeta.volume, 0, 1) : 0.75;
      const metaMuted = Boolean(playbackMeta && playbackMeta.muted);
      const audibleGain = metaMuted ? 0 : clamp(0.18 + metaVol * 0.82, 0.08, 1.0);

      if (!isPlaying) {
        this.analysisMode = "standby";
        this.analysisReason = "Paused — ambient idle glow";
        const decay = Math.min(1, dt * 6);
        this.subBass += (0.03 - this.subBass) * decay;
        this.bass += (0.04 - this.bass) * decay;
        this.lowMid += (0.04 - this.lowMid) * decay;
        this.vocals += (0.03 - this.vocals) * decay;
        this.mid += (0.04 - this.mid) * decay;
        this.treble += (0.03 - this.treble) * decay;
        this.energy += (0.05 - this.energy) * decay;
        this.beatPulse = Math.max(0, this.beatPulse - dt * 3.2);
        for (let i = 0; i < this.bins.length; i++) {
          const idle = 0.03 + 0.02 * Math.sin(tNowSec * 1.35 + i * 0.28);
          this.bins[i] += (idle - this.bins[i]) * decay;
          this.peaks[i] = Math.max(this.bins[i], this.peaks[i] - dt * 0.35);
        }
        for (let i = 0; i < this.waveform.length; i++) {
          const wIdle = 0.025 * Math.sin(tNowSec * 1.4 + i * 0.14);
          this.waveform[i] += (wIdle - this.waveform[i]) * decay;
        }
        return this._snapshot(isPlaying);
      }

      // Check if live AnalyserNode stream is attached and outputting real non-silent PCM frames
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
          if (typeof this.analyser.getFloatTimeDomainData === "function") {
            if (this.timeRaw.length !== this.analyser.fftSize) {
              this.timeRaw = new Float32Array(this.analyser.fftSize);
            }
            this.analyser.getFloatTimeDomainData(this.timeRaw);
          }
        }
      }

      if (usedLiveFft) {
        this.analysisMode = "live_fft";
        this.analysisReason = "Live Web Audio AnalyserNode (1024-pt FFT + Waveform)";

        const ranges = this._buildLogRanges(this.audioCtx.sampleRate, this.fftRaw.length);
        const nBins = this.bins.length;
        let subAcc = 0;
        let bassAcc = 0;
        let lowMidAcc = 0;
        let vocalAcc = 0;
        let trebAcc = 0;
        let fluxSum = 0;
        let weightedSum = 0;
        let magTotal = 0.0001;

        for (let i = 0; i < nBins; i++) {
          const [bLo, bHi] = ranges[i];
          let sum = 0;
          let maxBin = 0;
          for (let k = bLo; k < bHi; k++) {
            const v = this.fftRaw[k] / 255.0;
            sum += v;
            if (v > maxBin) maxBin = v;
          }
          const avg = sum / Math.max(1, bHi - bLo);
          // Blend average + transient peak slightly for responsive musical dynamics
          const rawVal = clamp(avg * 0.65 + maxBin * 0.35, 0.015, 1.0);
          // Fast attack, smooth release
          const rate = rawVal > this.bins[i] ? Math.min(1, dt * 28) : Math.min(1, dt * 13);
          this.bins[i] += (rawVal - this.bins[i]) * rate;
          this.peaks[i] = Math.max(this.bins[i], this.peaks[i] - dt * 0.42);

          if (i < 5) subAcc += rawVal;
          if (i < 12) bassAcc += rawVal;
          else if (i < 24) lowMidAcc += rawVal;
          else if (i < 44) vocalAcc += rawVal;
          else trebAcc += rawVal;

          if (i < 28) {
            const diff = rawVal - this._prevFlux[i];
            if (diff > 0) fluxSum += diff * (i < 12 ? 1.45 : 0.9);
            this._prevFlux[i] = rawVal;
          }
          weightedSum += (i / nBins) * rawVal;
          magTotal += rawVal;
        }

        const rawSub = clamp(subAcc / 5, 0, 1);
        const rawBass = clamp(bassAcc / 12, 0, 1);
        const rawLowMid = clamp(lowMidAcc / 12, 0, 1);
        const rawVocals = clamp(vocalAcc / 20, 0, 1);
        const rawTreble = clamp((trebAcc / 20) * 1.38, 0, 1);

        const attackSnap = (cur, target) => cur + (target - cur) * Math.min(1, dt * (target > cur ? 24 : 11));
        this.subBass = attackSnap(this.subBass, rawSub);
        this.bass = attackSnap(this.bass, rawBass);
        this.lowMid = attackSnap(this.lowMid, rawLowMid);
        this.vocals = attackSnap(this.vocals, rawVocals);
        this.mid = attackSnap(this.mid, clamp(rawLowMid * 0.4 + rawVocals * 0.6, 0, 1));
        this.treble = attackSnap(this.treble, rawTreble);
        this.centroid += (clamp(weightedSum / magTotal, 0.08, 0.92) - this.centroid) * Math.min(1, dt * 9);

        // Downsample real PCM time-domain samples smoothly into 128 waveform points
        const wLen = this.waveform.length;
        const step = Math.max(1, Math.floor(this.timeRaw.length / wLen));
        for (let i = 0; i < wLen; i++) {
          const sampleVal = clamp(this.timeRaw[Math.min(this.timeRaw.length - 1, i * step)] * 1.45, -1, 1);
          this.waveform[i] += (sampleVal - this.waveform[i]) * Math.min(1, dt * 26);
        }

        // Spectral-flux + bass onset beat detection
        const normFlux = fluxSum / 14;
        this._fluxAvg += (normFlux - this._fluxAvg) * Math.min(1, dt * 3.0);
        this._bassAvg += (rawBass - this._bassAvg) * Math.min(1, dt * 2.5);
        const kickHit = rawBass > Math.max(0.22, this._bassAvg * 1.24) && normFlux > Math.max(0.035, this._fluxAvg * 1.35);
        if (kickHit && tNowSec - this._lastBeatAt > 0.19) {
          this.beat = true;
          this.beatPulse = 1.0;
          this._lastBeatAt = tNowSec;
        } else {
          this.beatPulse = Math.max(0, this.beatPulse - dt * 3.6);
        }
      } else {
        // Honest restricted-source ambient reactive mode (YouTube / Spotify / non-CORS hosts)
        // Tied cleanly to live playback active state, track position progression, and audible volume
        this.analysisMode = "fallback";
        if (provider === "youtube") {
          this.analysisReason = "YouTube IFrame restricts PCM — Playback & Volume Reactive Mode";
        } else if (provider === "spotify") {
          this.analysisReason = "Spotify Embed restricts PCM — Playback & Volume Reactive Mode";
        } else if (provider === "soundcloud") {
          this.analysisReason = "SoundCloud Embed restricts PCM — Playback & Volume Reactive Mode";
        } else {
          this.analysisReason = "Stream CORS restricted — Playback & Volume Reactive Mode";
        }

        const trackPos = playbackMeta && Number.isFinite(playbackMeta.currentTime) ? playbackMeta.currentTime : tNowSec;
        const advancing = Math.abs(trackPos - this._lastTrackPos) > 0.001 || provider === "spotify";
        this._lastTrackPos = trackPos;
        const drive = (advancing ? 1.0 : 0.45) * audibleGain;
        this._simPhaseAcc += dt * (advancing ? 1.0 : 0.25);
        const tp = this._simPhaseAcc;

        const beatPhase = (tp * 1.96) % 1.0;
        const kickEnv = Math.pow(Math.max(0, 1 - beatPhase * 2.8), 2.2);
        const snarePhase = (tp * 1.96 + 0.5) % 1.0;
        const snareEnv = Math.pow(Math.max(0, 1 - snarePhase * 3.1), 2.3);
        const vocalLfo = 0.5 + 0.5 * Math.sin(tp * 2.3 + Math.sin(tp * 0.9) * 1.1);

        const synBass = clamp((0.20 + kickEnv * 0.62 + 0.08 * Math.sin(tp * 1.7)) * drive, 0, 1);
        const synLowMid = clamp((0.22 + (kickEnv * 0.28 + snareEnv * 0.24) + 0.1 * Math.cos(tp * 2.6)) * drive, 0, 1);
        const synVocals = clamp((0.24 + vocalLfo * 0.42 + snareEnv * 0.22) * drive, 0, 1);
        const synTreble = clamp((0.16 + snareEnv * 0.34 + 0.2 * (0.5 + 0.5 * Math.sin(tp * 7.2))) * drive, 0, 1);

        this.subBass += (synBass * 0.95 - this.subBass) * Math.min(1, dt * 16);
        this.bass += (synBass - this.bass) * Math.min(1, dt * 16);
        this.lowMid += (synLowMid - this.lowMid) * Math.min(1, dt * 14);
        this.vocals += (synVocals - this.vocals) * Math.min(1, dt * 12);
        this.mid += ((synLowMid * 0.45 + synVocals * 0.55) - this.mid) * Math.min(1, dt * 13);
        this.treble += (synTreble - this.treble) * Math.min(1, dt * 15);
        this.centroid += (clamp(0.28 + synTreble * 0.35 - synBass * 0.14, 0.12, 0.85) - this.centroid) * Math.min(1, dt * 6);

        if (beatPhase < 0.14 && drive > 0.15 && tNowSec - this._lastFallbackBeatAt > 0.42) {
          this.beat = true;
          this.beatPulse = clamp(0.88 * drive, 0, 1);
          this._lastFallbackBeatAt = tNowSec;
        } else {
          this.beatPulse = Math.max(0, this.beatPulse - dt * 3.0);
        }

        for (let i = 0; i < this.bins.length; i++) {
          const frac = i / this.bins.length;
          const bandInfluence =
            frac < 0.18 ? synBass : frac < 0.38 ? synLowMid : frac < 0.70 ? synVocals : synTreble;
          const wave =
            (0.06 +
              bandInfluence *
                0.78 *
                (0.54 + 0.46 * Math.sin(tp * (3.1 + (i % 7) * 0.55) + i * 0.37)) *
                (0.68 + 0.32 * Math.cos(tp * 2.1 - i * 0.24))) *
            audibleGain;
          const tgt = clamp(wave, 0.02, 1);
          this.bins[i] += (tgt - this.bins[i]) * Math.min(1, dt * 16);
          this.peaks[i] = Math.max(this.bins[i], this.peaks[i] - dt * 0.38);
        }

        for (let i = 0; i < this.waveform.length; i++) {
          const p = (i / this.waveform.length) * Math.PI * 2;
          const wVal =
            (Math.sin(p * 2 + tp * 7.5) * this.bass * 0.55 +
              Math.sin(p * 5 - tp * 11.2) * this.vocals * 0.32 +
              Math.sin(p * 11 + tp * 17.4) * this.treble * 0.18) *
            audibleGain;
          this.waveform[i] += (clamp(wVal, -0.95, 0.95) - this.waveform[i]) * Math.min(1, dt * 18);
        }
      }

      this.energy = clamp(
        this.subBass * 0.24 + this.bass * 0.28 + this.vocals * 0.28 + this.treble * 0.20,
        0,
        1
      );
      return this._snapshot(isPlaying);
    }

    _snapshot(isPlaying) {
      return {
        playing: Boolean(isPlaying),
        mode: this.analysisMode,
        reason: this.analysisReason,
        subBass: this.subBass,
        bass: this.bass,
        lowMid: this.lowMid,
        vocals: this.vocals,
        mid: this.mid,
        treble: this.treble,
        energy: this.energy,
        centroid: this.centroid,
        beat: this.beat,
        beatPulse: this.beatPulse,
        bins: this.bins,
        peaks: this.peaks,
        waveform: this.waveform,
      };
    }
  }

  global.AudioVisualizerEngine = AudioVisualizerEngine;
})(window);
