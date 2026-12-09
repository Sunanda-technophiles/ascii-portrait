/**
 * AsciiPortraitAnimator
 * High-FPS HiDPI HTML5 Canvas engine optimized for ultra-dense (up to 400 cols)
 * true-color ASCII portraits via typed-array storage, static/progressive
 * offscreen caching, differential Cursor Magicka updates, and 1/4-res bloom.
 */
(function (global) {
  "use strict";

  const ARCANE_RUNES = ["ᚠ", "ᚢ", "ᚦ", "ᚨ", "ᚱ", "ᚲ", "ᚷ", "ᚹ", "✦", "✧", "⋆"];
  const STANDARD_SCRAMBLE = "087?+=*:-.";
  const LIVING_CYCLE_GLYPHS = ["7", "?", "+", "=", "*", "-"];
  const FALLING_GLYPHS = ["0", "8", "7", "?", "+", "=", ":", ".", "-"];
  const PARTICLE_GLYPHS = ["✦", "✧", "·", "*"];
  const GLITCH_GLYPHS = ["#", "%", "/", "\\", "|", "=", "+", "0", "1", "?", ":"];

  const STUDIO_EFFECT_DEFAULTS = {
    scanning_effect: { enabled: true, intensity: 1.0, speed: 1.0 },
    magical_particle_bloom: { enabled: true, intensity: 1.0, speed: 1.0 },
    aurora_flow: { enabled: false, intensity: 0.85, speed: 1.0 },
    energy_outline: { enabled: true, intensity: 0.90, speed: 1.0 },
    liquid_light: { enabled: false, intensity: 0.90, speed: 1.0 },
    stardust: { enabled: true, intensity: 1.0, speed: 1.0 },
    cinematic_light_rays: { enabled: false, intensity: 0.85, speed: 1.0 },
    orbital_magic: { enabled: false, intensity: 0.90, speed: 1.0 },
    digital_glitch: { enabled: false, intensity: 0.80, speed: 1.0 },
    floating_embers: { enabled: true, intensity: 1.0, speed: 1.0 },
    living_portrait: { enabled: false, intensity: 1.0, speed: 1.0 },
  };

  function cloneStudioEffects(raw, legacyCfg = {}) {
    const src = raw && typeof raw === "object" ? raw : {};
    const out = {};
    for (const [key, def] of Object.entries(STUDIO_EFFECT_DEFAULTS)) {
      const entry = src[key] && typeof src[key] === "object" ? src[key] : {};
      let enabled = def.enabled;
      if (typeof entry.enabled === "boolean") {
        enabled = entry.enabled;
      } else if (key === "scanning_effect" && typeof legacyCfg.scanline === "boolean") {
        enabled = legacyCfg.scanline;
      } else if ((key === "stardust" || key === "floating_embers" || key === "magical_particle_bloom") && typeof legacyCfg.particles === "boolean") {
        enabled = legacyCfg.particles;
      } else if (key === "living_portrait" && typeof legacyCfg.live_mode === "boolean") {
        enabled = legacyCfg.live_mode;
      }
      const rawInt = Number(entry.intensity);
      const rawSpd = Number(entry.speed);
      out[key] = {
        enabled,
        intensity: Number.isFinite(rawInt) ? Math.max(0, Math.min(2.0, rawInt)) : def.intensity,
        speed: Number.isFinite(rawSpd) ? Math.max(0.2, Math.min(3.0, rawSpd)) : def.speed,
      };
    }
    return out;
  }

  class AsciiPortraitAnimator {
    constructor(canvas, config = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: false });

      this.faceBuffer = document.createElement("canvas");
      this.faceCtx = this.faceBuffer.getContext("2d");

      // Offscreen resting portrait cache & progressive reveal cache.
      this.staticBuffer = document.createElement("canvas");
      this.staticCtx = this.staticBuffer.getContext("2d");
      this.settledBuffer = document.createElement("canvas");
      this.settledCtx = this.settledBuffer.getContext("2d");

      // 1/4-resolution offscreen buffer for hardware-accelerated true-color optical bloom.
      this.glowBuffer = document.createElement("canvas");
      this.glowCtx = this.glowBuffer.getContext("2d");

      // Offscreen pre-baked ambient purple-blue radial backdrop (re-rendered only on resize).
      this.ambientBuffer = document.createElement("canvas");
      this.ambientCtx = this.ambientBuffer.getContext("2d");

      // Offscreen sparkling firefly trail buffer for Phase 2 contour tracing.
      this.trailBuffer = document.createElement("canvas");
      this.trailCtx = this.trailBuffer.getContext("2d");

      this.config = Object.assign(
        {
          speed: 1.0,
          effect_intensity: 1.0,
          animation_mode: "firefly_contour",
          bloom_intensity: 0.85,
          scanline: true,
          particles: true,
          shimmer: true,
          cursor_magicka: true,
          live_mode: false,
          onRevealProgress: null,
        },
        config
      );
      this.config.studio_effects = cloneStudioEffects(config.studio_effects, this.config);
      if (this.config.live_mode) {
        this.config.studio_effects.living_portrait.enabled = true;
      }

      this.portrait = null;
      this.paletteSamples = [[235, 235, 235]];
      this.truePaletteSamples = [[235, 235, 235]];
      this.activeColorMode = "true_color";
      this.baseColorMode = "true_color";
      this.hasTrueColors = false;

      // Flat typed-array cell buffers for zero-GC traversal at 400 columns.
      this.cellCount = 0;
      this.cellChars = [];
      this.cellCol = new Uint16Array(0);
      this.cellRow = new Uint16Array(0);
      this.cellR = new Uint8Array(0);
      this.cellG = new Uint8Array(0);
      this.cellB = new Uint8Array(0);
      this.cellTrueR = new Uint8Array(0);
      this.cellTrueG = new Uint8Array(0);
      this.cellTrueB = new Uint8Array(0);
      this.cellLum = new Uint8Array(0);
      this.cellDelay = new Float32Array(0);
      this.cellSeed = new Float32Array(0);
      this.cellSettled = new Uint8Array(0);
      this.cellHairWeight = new Float32Array(0);
      this.hairIndices = [];
      this.cellEyeMask = new Uint8Array(0);
      this.eyes = [];
      this.eyePatches = [];
      this.rowRanges = [];

      this.blink = {
        amount: 0,
        phase: "idle",
        timer: 0.95,
        elapsed: 0,
        duration: 0.085,
        doubleRemaining: 0,
      };

      this.springPos = new Float32Array(0);
      this.springVel = new Float32Array(0);
      this.hasSpringMotion = false;
      this.allSettled = false;
      this.settledCount = 0;

      this._colorBatches = new Map();
      this._rgbStringCache = new Map();
      this._activeIndices = [];

      this.particles = [];
      this.fallingStreams = [];
      this.shimmerMap = new Map();
      this.contours = [];
      this.tracerFireflies = [];
      this.driftingFireflies = [];
      this.waveParticles = [];
      this.sparkPool = [];
      this._sparkCursor = 0;
      this.orbitalWisps = [];
      this.studioEmbers = [];
      this.glitchState = { timer: 0, burstEnd: 0, rows: [0, 0, 0], shifts: [0, 0, 0] };

      this._initFireflySprites();

      this.pointer = {
        x: -9999,
        y: -9999,
        nx: 0.5,
        ny: 0.5,
        active: false,
        strength: 0,
        depthX: 0,
        depthY: 0,
      };

      this.startTime = performance.now();
      this.lastFrameTime = this.startTime;
      this.revealElapsed = 0;
      this.revealDurationMs = 2400;
      this.rafId = null;

      this.layout = {
        width: 0,
        height: 0,
        dpr: 1,
        cellW: 8,
        cellH: 14,
        fontSize: 13,
        originX: 0,
        originY: 0,
        gridW: 0,
        gridH: 0,
        cols: 180,
        rows: 112,
      };

      this._onResize = this.resize.bind(this);
      this._onPointerMove = this._handlePointerMove.bind(this);
      this._onPointerLeave = this._handlePointerLeave.bind(this);

      window.addEventListener("resize", this._onResize);
      this.canvas.addEventListener("pointermove", this._onPointerMove);
      this.canvas.addEventListener("pointerleave", this._onPointerLeave);

      this.resize();
      this._initParticles();
      this._initFallingStreams();
      this._initFireflySystems();
      this._initStudioEffectPools();
      this._startLoop();
    }

    _handlePointerMove(e) {
      const rect = this.canvas.getBoundingClientRect();
      this.pointer.x = e.clientX - rect.left;
      this.pointer.y = e.clientY - rect.top;
      this.pointer.nx = this.layout.width > 0 ? this.pointer.x / this.layout.width : 0.5;
      this.pointer.ny = this.layout.height > 0 ? this.pointer.y / this.layout.height : 0.5;
      this.pointer.active = true;
    }

    _handlePointerLeave() {
      this.pointer.active = false;
    }

    updateConfig(partial) {
      const prevMode = this.config.animation_mode;
      const incoming = partial || {};
      Object.assign(this.config, incoming);
      if (incoming.studio_effects) {
        this.config.studio_effects = cloneStudioEffects(incoming.studio_effects, this.config);
      } else {
        if (typeof incoming.scanline === "boolean") {
          this.config.studio_effects.scanning_effect.enabled = incoming.scanline;
        }
        if (typeof incoming.live_mode === "boolean") {
          this.config.studio_effects.living_portrait.enabled = incoming.live_mode;
        }
      }
      if (incoming.animation_mode && incoming.animation_mode !== prevMode) {
        if (incoming.animation_mode !== "cursor_magicka") {
          this.replay();
        }
      }
    }

    setGlobalEffectIntensity(value) {
      const n = Number(value);
      this.config.effect_intensity = Number.isFinite(n) ? Math.max(0, Math.min(2.0, n)) : 1.0;
    }

    setStudioEffect(key, partial) {
      if (!this.config.studio_effects) {
        this.config.studio_effects = cloneStudioEffects(null, this.config);
      }
      const target = this.config.studio_effects[key];
      if (!target || !partial) return;
      if (typeof partial.enabled === "boolean") {
        target.enabled = partial.enabled;
        if (key === "scanning_effect") this.config.scanline = partial.enabled;
        if (key === "living_portrait") this.setLiveMode(partial.enabled);
      }
      if (partial.intensity !== undefined) {
        const val = Number(partial.intensity);
        if (Number.isFinite(val)) target.intensity = Math.max(0, Math.min(2.0, val));
      }
      if (partial.speed !== undefined) {
        const val = Number(partial.speed);
        if (Number.isFinite(val)) target.speed = Math.max(0.2, Math.min(3.0, val));
      }
    }

    setStudioEffects(effectsMap) {
      this.config.studio_effects = cloneStudioEffects(effectsMap, this.config);
      this.config.scanline = Boolean(this.config.studio_effects.scanning_effect.enabled);
      const wantLive = Boolean(this.config.studio_effects.living_portrait.enabled);
      if (wantLive !== Boolean(this.config.live_mode)) {
        this.setLiveMode(wantLive);
      }
    }

    _fx(key) {
      const fxMap = this.config.studio_effects;
      const e = fxMap && fxMap[key];
      const globalInt = Math.max(0, Math.min(2.0, Number(this.config.effect_intensity ?? 1.0)));
      if (!e || !e.enabled || globalInt <= 0.005) {
        return { enabled: false, intensity: 0, speed: 1.0 };
      }
      return {
        enabled: true,
        intensity: Math.max(0, Math.min(2.5, e.intensity * globalInt)),
        speed: Math.max(0.2, Math.min(3.0, e.speed)),
      };
    }

    setPortrait(portraitData, preserveProgress = false) {
      this.portrait = portraitData;
      this.contours =
        portraitData && Array.isArray(portraitData.contours) ? portraitData.contours : [];
      this.eyes =
        portraitData && Array.isArray(portraitData.eyes) ? portraitData.eyes : [];
      const cMode = (portraitData && portraitData.color_mode) || "true_color";
      this.activeColorMode = cMode;
      this.baseColorMode = cMode;
      this.hasTrueColors = cMode !== "monochrome";
      const samples =
        portraitData && Array.isArray(portraitData.palette_samples) && portraitData.palette_samples.length > 0
          ? portraitData.palette_samples
          : [[235, 235, 235]];
      this.paletteSamples = samples;
      if (this.hasTrueColors) {
        this.truePaletteSamples = samples;
      }

      this._buildCellList();
      this.resize();
      this._assignFireflyContours();
      if (!preserveProgress) {
        this.replay();
      } else {
        this.revealElapsed = 10000;
        this.allSettled = true;
        this.settledCount = this.cellCount;
        this.cellSettled.fill(1);
        this.settledCtx.setTransform(this.layout.dpr, 0, 0, this.layout.dpr, 0, 0);
        this.settledCtx.clearRect(0, 0, this.layout.width, this.layout.height);
        this.settledCtx.drawImage(this.staticBuffer, 0, 0, this.layout.width, this.layout.height);
        this.trailCtx.setTransform(this.layout.dpr, 0, 0, this.layout.dpr, 0, 0);
        this.trailCtx.clearRect(0, 0, this.layout.width, this.layout.height);
      }
    }

    /**
     * Toggle STILL / LIVE mode instantaneously without regenerating the portrait
     * or resetting the active reveal/animation state.
     */
    setLiveMode(enabled) {
      const next = Boolean(enabled);
      const wasLive = Boolean(this.config.live_mode);
      this.config.live_mode = next;
      if (this.config.studio_effects && this.config.studio_effects.living_portrait) {
        this.config.studio_effects.living_portrait.enabled = next;
      }
      if (next && !wasLive) {
        this.blink.phase = "idle";
        this.blink.amount = 0;
        this.blink.timer = 0.75;
        this.blink.doubleRemaining = 0;
      } else if (!next) {
        // Stop LIVE depth motion, blink, and transient shimmer immediately when returning to STILL.
        this.pointer.depthX = 0;
        this.pointer.depthY = 0;
        this.shimmerMap.clear();
        this.blink.amount = 0;
        this.blink.phase = "idle";
        this.blink.timer = 0.95;
        this.blink.doubleRemaining = 0;
      }
    }

    /**
     * Seamlessly toggle between Black & White ('monochrome') and Full Colour
     * without resetting reveal animation or incurring a server roundtrip when cached.
     * Returns true if switched instantaneously on the client, false if server fetch needed.
     */
    setColorMode(mode) {
      const target = mode || "true_color";
      if (!this.portrait || this.cellCount === 0) return false;

      if (target === "monochrome") {
        this.activeColorMode = "monochrome";
        for (let i = 0; i < this.cellCount; i++) {
          const v = this.cellLum[i];
          this.cellR[i] = v;
          this.cellG[i] = v;
          this.cellB[i] = v;
        }
        this.paletteSamples = [[235, 235, 235]];
        this._rebakeActiveCaches();
        return true;
      }

      if (this.hasTrueColors && target === this.baseColorMode) {
        this.activeColorMode = target;
        this.cellR.set(this.cellTrueR);
        this.cellG.set(this.cellTrueG);
        this.cellB.set(this.cellTrueB);
        this.paletteSamples = this.truePaletteSamples;
        this._rebakeActiveCaches();
        return true;
      }

      return false;
    }

    _rebakeActiveCaches() {
      this._bakeStaticPortrait();
      if (!this.allSettled) {
        const { width, height, dpr, cellW, cellH, fontSize, originX, originY } = this.layout;
        this.settledCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.settledCtx.clearRect(0, 0, width, height);
        this.settledCtx.font = `700 ${fontSize.toFixed(2)}px "DejaVu Sans Mono", "Courier New", monospace`;
        this.settledCtx.textAlign = "center";
        this.settledCtx.textBaseline = "middle";
        this._clearBatches();
        for (let i = 0; i < this.cellCount; i++) {
          if (!this.cellSettled[i]) continue;
          const px = originX + (this.cellCol[i] + 0.5) * cellW;
          const py = originY + (this.cellRow[i] + 0.5) * cellH;
          this._getBatch(this.cellR[i] >> 1, this.cellG[i] >> 1, this.cellB[i] >> 1).push(
            this.cellChars[i],
            px,
            py
          );
        }
        this._flushBatches(this.settledCtx);
      }
    }

    replay() {
      this.revealElapsed = 0;
      this.startTime = performance.now();
      this.shimmerMap.clear();
      this.allSettled = this.config.animation_mode === "instant";
      this.settledCount = this.allSettled ? this.cellCount : 0;
      this.cellSettled.fill(this.allSettled ? 1 : 0);
      this.settledCtx.setTransform(this.layout.dpr, 0, 0, this.layout.dpr, 0, 0);
      this.settledCtx.clearRect(0, 0, this.layout.width, this.layout.height);
      this.trailCtx.setTransform(this.layout.dpr, 0, 0, this.layout.dpr, 0, 0);
      this.trailCtx.clearRect(0, 0, this.layout.width, this.layout.height);
      for (const f of this.tracerFireflies) {
        f.hasPrev = false;
      }
      for (const s of this.sparkPool) {
        s.life = 0;
      }
    }

    destroy() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      window.removeEventListener("resize", this._onResize);
      this.canvas.removeEventListener("pointermove", this._onPointerMove);
      this.canvas.removeEventListener("pointerleave", this._onPointerLeave);
    }

    _buildCellList() {
      if (!this.portrait || !this.portrait.lines) {
        this.cellCount = 0;
        this.cellChars = [];
        this.rowRanges = [];
        return;
      }

      const { rows, columns, lines, intensities, colors, delays } = this.portrait;

      // Count active cells first for exact-sized TypedArray allocation.
      let count = 0;
      for (let y = 0; y < rows; y++) {
        const line = lines[y] || "";
        const rowInt = intensities[y] || [];
        const rowCol = (colors && colors[y]) || null;
        for (let x = 0; x < columns; x++) {
          const ch = line[x] || " ";
          if (ch === " ") continue;
          const lum = rowInt[x] ?? 0;
          const rgb = rowCol && rowCol[x] ? rowCol[x] : [lum, lum, lum];
          if ((rgb[0] | 0) <= 0 && (rgb[1] | 0) <= 0 && (rgb[2] | 0) <= 0) continue;
          count++;
        }
      }

      this.cellCount = count;
      this.cellChars = new Array(count);
      this.cellCol = new Uint16Array(count);
      this.cellRow = new Uint16Array(count);
      this.cellR = new Uint8Array(count);
      this.cellG = new Uint8Array(count);
      this.cellB = new Uint8Array(count);
      this.cellTrueR = new Uint8Array(count);
      this.cellTrueG = new Uint8Array(count);
      this.cellTrueB = new Uint8Array(count);
      this.cellLum = new Uint8Array(count);
      this.cellDelay = new Float32Array(count);
      this.cellSeed = new Float32Array(count);
      this.cellSettled = new Uint8Array(count);
      this.cellHairWeight = new Float32Array(count);
      this.cellEyeMask = new Uint8Array(count);
      this.hairIndices = [];
      this.rowRanges = new Array(rows);

      let idx = 0;
      for (let y = 0; y < rows; y++) {
        const rowStart = idx;
        const line = lines[y] || "";
        const rowInt = intensities[y] || [];
        const rowCol = (colors && colors[y]) || null;
        const rowDelay = (delays && delays[y]) || [];
        const ny = (y + 0.5) / Math.max(1, rows);

        for (let x = 0; x < columns; x++) {
          const ch = line[x] || " ";
          if (ch === " ") continue;
          const lum = rowInt[x] ?? 0;
          const rgb = rowCol && rowCol[x] ? rowCol[x] : [lum, lum, lum];
          const r = rgb[0] | 0;
          const g = rgb[1] | 0;
          const b = rgb[2] | 0;
          if (r <= 0 && g <= 0 && b <= 0) continue;

          this.cellChars[idx] = ch;
          this.cellCol[idx] = x;
          this.cellRow[idx] = y;
          this.cellR[idx] = r;
          this.cellG[idx] = g;
          this.cellB[idx] = b;
          this.cellTrueR[idx] = r;
          this.cellTrueG[idx] = g;
          this.cellTrueB[idx] = b;
          this.cellLum[idx] = lum;
          this.cellDelay[idx] = rowDelay[x] ?? 0;
          this.cellSeed[idx] = (((x * 374761393 + y * 668265263) >>> 0) % 1000) / 1000;

          // Compute subtle hair/crown/strand sway weight while protecting face core, shoulders, and side background.
          const nx = (x + 0.5) / Math.max(1, columns);
          const coreDist = Math.hypot((nx - 0.5) / 0.20, (ny - 0.43) / 0.21);
          let hw = 0;
          if (coreDist > 1.0 && ny < 0.68 && nx > 0.22 && nx < 0.78) {
            if (lum < 98 || ny < 0.26) {
              const distBlend = Math.min(1.0, (coreDist - 1.0) / 0.34);
              const toneBlend = ny < 0.26 ? 1.0 : Math.min(1.0, Math.max(0.15, (102 - lum) / 62));
              hw = distBlend * toneBlend;
            }
          }
          this.cellHairWeight[idx] = hw;
          if (hw > 0.12) {
            this.hairIndices.push(idx);
          }

          idx++;
        }
        this.rowRanges[y] = [rowStart, idx];
      }

      this.springPos = new Float32Array(count * 2);
      this.springVel = new Float32Array(count * 2);
      this.hasSpringMotion = false;
      this.allSettled = false;
      this.settledCount = 0;
    }

    _bakeStaticPortrait() {
      const { staticCtx, layout, cellCount } = this;
      const { width, height, dpr, cellW, cellH, fontSize, originX, originY } = layout;

      staticCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      staticCtx.clearRect(0, 0, width, height);
      if (!this.portrait || cellCount === 0) return;

      staticCtx.font = `700 ${fontSize.toFixed(2)}px "DejaVu Sans Mono", "Courier New", monospace`;
      staticCtx.textAlign = "center";
      staticCtx.textBaseline = "middle";

      this._clearBatches();
      for (let i = 0; i < cellCount; i++) {
        const px = originX + (this.cellCol[i] + 0.5) * cellW;
        const py = originY + (this.cellRow[i] + 0.5) * cellH;
        const batch = this._getBatch(this.cellR[i] >> 1, this.cellG[i] >> 1, this.cellB[i] >> 1);
        batch.push(this.cellChars[i], px, py);
      }
      this._flushBatches(staticCtx);

      if (this.allSettled) {
        this.settledCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.settledCtx.clearRect(0, 0, width, height);
        this.settledCtx.drawImage(this.staticBuffer, 0, 0, width, height);
      }
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width || window.innerWidth));
      const height = Math.max(240, Math.floor(rect.height || window.innerHeight));
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      const pw = Math.floor(width * dpr);
      const ph = Math.floor(height * dpr);

      this.canvas.width = pw;
      this.canvas.height = ph;
      this.faceBuffer.width = pw;
      this.faceBuffer.height = ph;
      this.staticBuffer.width = pw;
      this.staticBuffer.height = ph;
      this.settledBuffer.width = pw;
      this.settledBuffer.height = ph;

      this.glowBuffer.width = Math.max(100, Math.floor(width * 0.25));
      this.glowBuffer.height = Math.max(80, Math.floor(height * 0.25));

      this.ambientBuffer.width = pw;
      this.ambientBuffer.height = ph;
      this.trailBuffer.width = pw;
      this.trailBuffer.height = ph;

      this.layout.width = width;
      this.layout.height = height;
      this.layout.dpr = dpr;

      if (this.portrait) {
        const cols = this.portrait.columns || 180;
        const rows = this.portrait.rows || 112;
        const charAspect = 0.62;

        // Slightly enlarged portrait framing while keeping clean breathing room for the delicate frame.
        const frameMargin = Math.max(14, Math.min(26, Math.min(width, height) * 0.024));
        const maxGridW = Math.max(200, width - frameMargin * 2);
        const maxGridH = Math.max(180, height - frameMargin * 2);

        const cellWByWidth = maxGridW / cols;
        const cellWByHeight = (maxGridH / rows) * charAspect;
        const cellW = Math.max(1.6, Math.min(cellWByWidth, cellWByHeight));
        const cellH = cellW / charAspect;

        const gridW = cols * cellW;
        const gridH = rows * cellH;

        this.layout.cols = cols;
        this.layout.rows = rows;
        this.layout.cellW = cellW;
        this.layout.cellH = cellH;
        this.layout.fontSize = Math.max(3.2, cellH * 1.04);
        this.layout.gridW = gridW;
        this.layout.gridH = gridH;
        this.layout.originX = (width - gridW) * 0.5;
        this.layout.originY = (height - gridH) * 0.5;

        this._bakeAmbientBackdrop();
        this._bakeStaticPortrait();
        this._buildEyePatches();
        if (this.allSettled) {
          this.settledCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          this.settledCtx.clearRect(0, 0, width, height);
          this.settledCtx.drawImage(this.staticBuffer, 0, 0, width, height);
        } else {
          // Re-bake any cells already settled before resize.
          this.settledCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          this.settledCtx.clearRect(0, 0, width, height);
          this.settledCtx.font = `700 ${this.layout.fontSize.toFixed(2)}px "DejaVu Sans Mono", "Courier New", monospace`;
          this.settledCtx.textAlign = "center";
          this.settledCtx.textBaseline = "middle";
          this._clearBatches();
          for (let i = 0; i < this.cellCount; i++) {
            if (!this.cellSettled[i]) continue;
            const px = this.layout.originX + (this.cellCol[i] + 0.5) * cellW;
            const py = this.layout.originY + (this.cellRow[i] + 0.5) * cellH;
            this._getBatch(this.cellR[i] >> 1, this.cellG[i] >> 1, this.cellB[i] >> 1).push(
              this.cellChars[i],
              px,
              py
            );
          }
          this._flushBatches(this.settledCtx);
        }
      }
    }

    _initParticles() {
      const count = 84;
      this.particles = [];
      for (let i = 0; i < count; i++) {
        const layer = i % 3;
        const depthScale = layer === 0 ? 0.55 : layer === 1 ? 1.0 : 1.45;
        // Place most particles in flanking margins so empty black side areas feel alive.
        const onLeft = i % 2 === 0;
        const sideBand = onLeft ? Math.random() * 0.34 : 0.66 + Math.random() * 0.34;
        this.particles.push({
          layer,
          depthScale,
          nx: i % 5 === 0 ? Math.random() : sideBand,
          ny: Math.random(),
          vx: (Math.random() - 0.5) * 0.005 * depthScale,
          vy: (-0.006 - Math.random() * 0.013) * depthScale,
          swayAmp: (0.003 + Math.random() * 0.007) * depthScale,
          swayFreq: 0.6 + Math.random() * 1.2,
          alpha: (layer === 0 ? 0.16 : layer === 1 ? 0.26 : 0.36) * (0.65 + Math.random() * 0.35),
          size: layer === 0 ? 9 : layer === 1 ? 11 : 14,
          radius: layer === 0 ? 1.5 : layer === 1 ? 2.2 : 3.0,
          glyph: PARTICLE_GLYPHS[(i + layer) % PARTICLE_GLYPHS.length],
          phase: Math.random() * Math.PI * 2,
          sampleIdx: i,
          isOrb: i % 3 === 0,
        });
      }
    }

    _initFallingStreams() {
      const streamCount = 28;
      this.fallingStreams = [];
      for (let i = 0; i < streamCount; i++) {
        // Distribute streams evenly across left and right outer areas.
        const onLeft = i % 2 === 0;
        const frac = (Math.floor(i / 2) + 0.5) / (streamCount * 0.5);
        const nx = onLeft ? frac * 0.32 : 1.0 - frac * 0.32;
        const len = 5 + (i % 5);
        const glyphs = [];
        for (let k = 0; k < len; k++) {
          glyphs.push(FALLING_GLYPHS[(i * 7 + k * 3) % FALLING_GLYPHS.length]);
        }
        this.fallingStreams.push({
          nx,
          ny: Math.random(),
          speed: 0.018 + (i % 6) * 0.0045,
          fontSize: 10 + (i % 3) * 2,
          alpha: 0.045 + (i % 4) * 0.018,
          phase: i * 0.9,
          glyphs,
          hueShift: i % 3,
        });
      }
    }

    _bakeAmbientBackdrop() {
      const { ambientCtx, layout } = this;
      const { width, height, dpr, originX, originY, gridW, gridH } = layout;

      ambientCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ambientCtx.fillStyle = "#020205";
      ambientCtx.fillRect(0, 0, width, height);

      // Left-flank soft purple-violet ambient glow.
      const leftX = Math.max(width * 0.14, originX * 0.48);
      const leftY = height * 0.48;
      const leftR = Math.max(width, height) * 0.46;
      const leftGrad = ambientCtx.createRadialGradient(leftX, leftY, 0, leftX, leftY, leftR);
      leftGrad.addColorStop(0, "rgba(104, 72, 198, 0.15)");
      leftGrad.addColorStop(0.45, "rgba(56, 74, 168, 0.07)");
      leftGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ambientCtx.fillStyle = leftGrad;
      ambientCtx.fillRect(0, 0, width, height);

      // Right-flank deep sapphire-indigo ambient glow.
      const rightX = Math.min(width * 0.86, originX + gridW + (width - (originX + gridW)) * 0.52);
      const rightY = height * 0.54;
      const rightR = Math.max(width, height) * 0.46;
      const rightGrad = ambientCtx.createRadialGradient(rightX, rightY, 0, rightX, rightY, rightR);
      rightGrad.addColorStop(0, "rgba(58, 96, 204, 0.13)");
      rightGrad.addColorStop(0.45, "rgba(88, 56, 170, 0.06)");
      rightGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ambientCtx.fillStyle = rightGrad;
      ambientCtx.fillRect(0, 0, width, height);

      // Backstage atmospheric depth halo centered behind the portrait frame.
      const cx = originX + gridW * 0.5;
      const cy = originY + gridH * 0.5;
      const backR = Math.max(gridW, gridH) * 0.78;
      const backGrad = ambientCtx.createRadialGradient(cx, cy, Math.min(gridW, gridH) * 0.18, cx, cy, backR);
      backGrad.addColorStop(0, "rgba(86, 74, 176, 0.11)");
      backGrad.addColorStop(0.6, "rgba(32, 48, 112, 0.045)");
      backGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ambientCtx.fillStyle = backGrad;
      ambientCtx.fillRect(0, 0, width, height);

      // Cinematic outer radial vignette for refined dark framing.
      const vig = ambientCtx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.28,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.78
      );
      vig.addColorStop(0, "rgba(0, 0, 0, 0)");
      vig.addColorStop(1, "rgba(0, 0, 0, 0.62)");
      ambientCtx.fillStyle = vig;
      ambientCtx.fillRect(0, 0, width, height);
    }

    _initFireflySprites() {
      const makeSprite = (innerColor, midColor, outerColor) => {
        const c = document.createElement("canvas");
        c.width = 64;
        c.height = 64;
        const g = c.getContext("2d");
        const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        grad.addColorStop(0, innerColor);
        grad.addColorStop(0.22, midColor);
        grad.addColorStop(0.55, outerColor);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        g.fillStyle = grad;
        g.fillRect(0, 0, 64, 64);
        return c;
      };
      this.spriteGold = makeSprite(
        "rgba(255, 252, 232, 1.0)",
        "rgba(255, 214, 108, 0.85)",
        "rgba(255, 168, 48, 0.22)"
      );
      this.spriteWarm = makeSprite(
        "rgba(255, 255, 255, 1.0)",
        "rgba(255, 240, 205, 0.82)",
        "rgba(255, 218, 148, 0.20)"
      );
    }

    _initFireflySystems() {
      // 36 contour-tracing fireflies covering all extracted NMS portrait ridges.
      this.tracerFireflies = [];
      for (let i = 0; i < 36; i++) {
        this.tracerFireflies.push({
          pathIdx: 0,
          reverse: i % 2 === 1,
          stagger: (i % 6) * 0.055,
          hoverNx: 0.15 + Math.random() * 0.7,
          hoverNy: 0.12 + Math.random() * 0.76,
          flutterAmp: 3.5 + Math.random() * 4.5,
          flutterFreq: 2.4 + Math.random() * 2.2,
          phase: Math.random() * Math.PI * 2,
          size: 14 + (i % 4) * 2.5,
          isGold: i % 3 !== 2,
          prevX: 0,
          prevY: 0,
          hasPrev: false,
        });
      }

      // 140 pre-allocated sparkling trail motes (zero runtime allocation).
      this.sparkPool = [];
      for (let i = 0; i < 140; i++) {
        this.sparkPool.push({
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 1,
          size: 8,
          isGold: i % 2 === 0,
        });
      }

      // 140 luminous wave particles riding Phase 3's reveal wavefront.
      this.waveParticles = [];
      for (let i = 0; i < 140; i++) {
        this.waveParticles.push({
          angle: (i / 140) * Math.PI * 2 + (Math.random() - 0.5) * 0.08,
          radialJitter: (Math.random() - 0.5) * 0.08,
          size: 11 + (i % 5) * 2.5,
          phase: Math.random() * Math.PI * 2,
          isGold: i % 3 !== 1,
        });
      }

      // 24 serene drifting fireflies (first 14 active in STILL, all 24 active in LIVE).
      this.driftingFireflies = [];
      for (let i = 0; i < 24; i++) {
        this.driftingFireflies.push({
          nx: Math.random(),
          ny: Math.random(),
          vx: (Math.random() - 0.5) * 0.015,
          vy: (Math.random() - 0.5) * 0.013,
          swayAmp: 0.009 + Math.random() * 0.014,
          swayFreq: 0.6 + Math.random() * 1.0,
          blinkFreq: 1.1 + Math.random() * 1.5,
          phase: Math.random() * Math.PI * 2,
          size: 14 + (i % 4) * 3,
          isGold: i % 3 !== 2,
          liveOnly: i >= 14,
        });
      }
    }

    _assignFireflyContours() {
      const count = this.contours.length;
      for (let i = 0; i < this.tracerFireflies.length; i++) {
        this.tracerFireflies[i].pathIdx = count > 0 ? i % count : 0;
        this.tracerFireflies[i].hasPrev = false;
      }
    }

    _sampleContourPoint(path, u, reverse) {
      if (!path || path.length === 0) return [0.5, 0.45];
      if (path.length === 1) return path[0];
      const t = Math.max(0, Math.min(1, reverse ? 1 - u : u));
      const scaled = t * (path.length - 1);
      const idx = Math.min(path.length - 2, Math.floor(scaled));
      const frac = scaled - idx;
      const p0 = path[idx];
      const p1 = path[idx + 1];
      return [p0[0] + (p1[0] - p0[0]) * frac, p0[1] + (p1[1] - p0[1]) * frac];
    }

    _spawnTrailSpark(x, y, isGold) {
      const s = this.sparkPool[this._sparkCursor];
      this._sparkCursor = (this._sparkCursor + 1) % this.sparkPool.length;
      s.x = x + (Math.random() - 0.5) * 4;
      s.y = y + (Math.random() - 0.5) * 4;
      s.vx = (Math.random() - 0.5) * 14;
      s.vy = -4 - Math.random() * 14;
      s.maxLife = 0.55 + Math.random() * 0.55;
      s.life = s.maxLife;
      s.size = 7 + Math.random() * 7;
      s.isGold = isGold;
    }

    _startLoop() {
      const tick = (now) => {
        const dtMs = Math.min(60, Math.max(1, now - this.lastFrameTime));
        this.lastFrameTime = now;
        this._renderFrame(now, dtMs);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    _clearBatches() {
      for (const arr of this._colorBatches.values()) {
        arr.length = 0;
      }
    }

    _getBatch(qr, qg, qb) {
      // 7-bit per channel (128 steps = 2M colors) preserves original pixel RGB accuracy within +/-1.
      const key = (qr << 14) | (qg << 7) | qb;
      let batch = this._colorBatches.get(key);
      if (!batch) {
        batch = [];
        this._colorBatches.set(key, batch);
        this._rgbStringCache.set(
          key,
          `rgb(${Math.min(255, qr << 1)},${Math.min(255, qg << 1)},${Math.min(255, qb << 1)})`
        );
      }
      return batch;
    }

    _flushBatches(targetCtx) {
      for (const [key, list] of this._colorBatches.entries()) {
        if (list.length === 0) continue;
        targetCtx.fillStyle = this._rgbStringCache.get(key);
        for (let k = 0; k < list.length; k += 3) {
          targetCtx.fillText(list[k], list[k + 1], list[k + 2]);
        }
      }
    }

    _renderFrame(now, dtMs) {
      const { ctx, faceCtx, settledCtx, glowCtx, layout, config, pointer, cellCount } = this;
      const { width, height, dpr, cellW, cellH, fontSize, originX, originY, gridW, gridH, cols, rows } = layout;

      const speed = Math.max(0.2, Math.min(3.0, Number(config.speed) || 1.0));
      const dtSec = dtMs / 1000;
      this.revealElapsed += dtMs * speed;

      const mode = config.animation_mode || "firefly_contour";
      const isFireflyMode = mode === "firefly_contour";

      // Resolve all 11 Animation Studio modules independently.
      const fxScan = this._fx("scanning_effect");
      const fxBloom = this._fx("magical_particle_bloom");
      const fxAurora = this._fx("aurora_flow");
      const fxOutline = this._fx("energy_outline");
      const fxLiquid = this._fx("liquid_light");
      const fxStardust = this._fx("stardust");
      const fxRays = this._fx("cinematic_light_rays");
      const fxOrbital = this._fx("orbital_magic");
      const fxGlitch = this._fx("digital_glitch");
      const fxEmbers = this._fx("floating_embers");
      const fxLiving = this._fx("living_portrait");

      const isLive = fxLiving.enabled;
      const livingSpeed = speed * fxLiving.speed;
      const livingInt = fxLiving.intensity;
      const revealSec = this.revealElapsed / 1000;
      const tNow = now * 0.001;

      let globalProgress;
      let backdropAlpha = 1.0;

      if (isFireflyMode) {
        if (this.allSettled) {
          globalProgress = 1.4;
          backdropAlpha = 1.0;
        } else {
          // Phase 1 (0..1s): dark awakening; Phase 2 (0.85..3.25s): contour trace;
          // Phase 3 (3.05..5.35s): luminous wave character reveal.
          const waveRaw = Math.max(0, (revealSec - 3.05) / 2.25);
          globalProgress = Math.min(1.4, waveRaw);
          const tBg = Math.max(0, Math.min(1, (revealSec - 2.35) / 2.2));
          backdropAlpha = tBg * tBg * (3 - 2 * tBg);
        }
      } else {
        const totalRevealTime = mode === "instant" ? 1 : this.revealDurationMs;
        globalProgress = Math.min(1.4, this.revealElapsed / totalRevealTime);
        backdropAlpha = 1.0;
      }

      if (typeof config.onRevealProgress === "function") {
        config.onRevealProgress(backdropAlpha);
      }

      const targetStrength =
        pointer.active && (config.cursor_magicka || mode === "cursor_magicka") ? 1.0 : 0.0;
      pointer.strength += (targetStrength - pointer.strength) * Math.min(1, dtSec * 10);

      // Gentle 3D depth parallax & subtle movement in LIVE mode (no zoom; resets cleanly to 0 in STILL).
      const targetDepthX = isLive
        ? (pointer.active ? (pointer.nx - 0.5) * 26.0 : Math.sin(tNow * 0.58 * livingSpeed) * 12.0) * Math.min(1.5, livingInt)
        : 0.0;
      const targetDepthY = isLive
        ? (pointer.active ? (pointer.ny - 0.5) * 18.0 : Math.cos(tNow * 0.44 * livingSpeed) * 8.0) * Math.min(1.5, livingInt)
        : 0.0;
      pointer.depthX += (targetDepthX - pointer.depthX) * Math.min(1, dtSec * 5.0);
      pointer.depthY += (targetDepthY - pointer.depthY) * Math.min(1, dtSec * 5.0);
      const bgShiftX = -pointer.depthX * 0.72;
      const bgShiftY = -pointer.depthY * 0.72;
      const fgShiftX = pointer.depthX * 0.45;
      const fgShiftY = pointer.depthY * 0.45;
      const breathY = isLive ? -Math.sin(tNow * 1.15 * livingSpeed) * 2.0 * livingInt : 0.0;
      const headTilt = isLive ? Math.sin(tNow * 0.42 * livingSpeed) * 0.0038 * livingInt : 0.0;

      // Advance natural human eye-blink cycle when Living Portrait is active.
      this._updateBlinkState(dtSec, isLive && (this.allSettled || globalProgress >= 0.45), livingSpeed);

      // Start completely pitch black when backdropAlpha == 0; fade in ambient world smoothly.
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);

      if (backdropAlpha > 0.01 && this.ambientBuffer.width > 0 && this.portrait) {
        ctx.save();
        ctx.globalAlpha = backdropAlpha;
        ctx.drawImage(this.ambientBuffer, bgShiftX, bgShiftY, width, height);
        ctx.restore();
      }

      faceCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      faceCtx.clearRect(0, 0, width, height);

      if (!this.portrait || cellCount === 0) {
        return;
      }

      // Compute portrait frame geometry once per frame (fixed scale, gentle parallax shift in LIVE).
      const padX = Math.max(8, Math.min(16, cellW * 1.4));
      const padY = Math.max(8, Math.min(16, cellH * 1.1));
      const frameW = gridW + padX * 2;
      const frameH = gridH + padY * 2;
      const frameX = originX - padX + fgShiftX;
      const frameY = originY - padY + fgShiftY;

      // Render atmospheric studio layers behind the framed portrait.
      if (backdropAlpha > 0.02) {
        if (fxAurora.enabled) {
          ctx.save();
          ctx.globalAlpha = backdropAlpha;
          this._renderAuroraFlow(ctx, tNow, fxAurora, speed, width, height, frameX, frameY, frameW, frameH);
          ctx.restore();
        }
        if (fxRays.enabled) {
          ctx.save();
          ctx.globalAlpha = backdropAlpha;
          this._renderCinematicLightRays(ctx, tNow, fxRays, speed, width, height, frameX, frameY, frameW, frameH);
          ctx.restore();
        }

        ctx.save();
        ctx.globalAlpha = backdropAlpha;
        if (fxStardust.enabled) {
          this._renderFallingSideCode(
            ctx, now, dtSec, speed * fxStardust.speed, fxStardust.intensity, width, height, frameX, frameY, frameW, frameH
          );
        }
        if (fxStardust.enabled || fxBloom.enabled) {
          const richPart = mode === "stardust_embers" || isLive;
          for (let lyr = 0; lyr < 3; lyr++) {
            this._renderParticleLayer(
              ctx, now, dtSec, speed, width, height, frameX, frameY, frameW, frameH, lyr, richPart, fxStardust, fxBloom
            );
          }
        }
        ctx.restore();

        // Delicate glowing frame, soft depth shadow, and pure obsidian portrait backing.
        ctx.save();
        ctx.globalAlpha = backdropAlpha;
        this._renderPortraitFrame(ctx, now, speed, frameX, frameY, frameW, frameH, fxOutline);
        ctx.restore();
      }

      // 1. Update subtle shimmer map (clearly enhanced wave & sparkle density in LIVE mode).
      const shimmerMinLum = isLive ? 24 : 45;
      const shimmerMaxLum = isLive ? 242 : 215;
      if (config.shimmer && globalProgress >= 0.85) {
        const picks = isLive ? Math.max(2, Math.round(11 * Math.min(1.8, livingInt))) : 1;
        const prob = isLive ? 0.96 : 0.34 * speed;
        const blinkLock = isLive && this.blink.amount > 0.04;
        for (let p = 0; p < picks; p++) {
          if (Math.random() < prob) {
            const idx = Math.floor(Math.random() * cellCount);
            if (blinkLock && this.cellEyeMask[idx]) continue;
            const lum = this.cellLum[idx];
            if (lum > shimmerMinLum && lum < shimmerMaxLum) {
              if (isLive) {
                const cNorm = this.cellCol[idx] / Math.max(1, cols);
                const rNorm = this.cellRow[idx] / Math.max(1, rows);
                const waveBias = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(cNorm * 5.2 + rNorm * 3.4 - tNow * 2.6 * livingSpeed));
                if (Math.random() > waveBias) continue;
              }
              this.shimmerMap.set(idx, now + (isLive ? 400 : 260));
            }
          }
        }
        for (const [k, exp] of this.shimmerMap.entries()) {
          if (exp <= now) this.shimmerMap.delete(k);
        }
      } else if (this.shimmerMap.size > 0) {
        this.shimmerMap.clear();
      }

      const fontSpec = `700 ${fontSize.toFixed(2)}px "DejaVu Sans Mono", "Courier New", monospace`;
      faceCtx.font = fontSpec;
      faceCtx.textAlign = "center";
      faceCtx.textBaseline = "middle";

      const useRunes = mode === "arcane_rune";
      const scrambleSet = useRunes ? ARCANE_RUNES : STANDARD_SCRAMBLE;

      // 2. Progressive reveal vs instant cached steady-state copy.
      if (!this.allSettled && mode !== "instant") {
        let newlySettled = false;
        this._clearBatches();
        for (let i = 0; i < cellCount; i++) {
          if (this.cellSettled[i]) continue;
          const localT = (globalProgress - this.cellDelay[i]) / 0.26;
          if (localT >= 1.0) {
            this.cellSettled[i] = 1;
            this.settledCount++;
            newlySettled = true;
            const px = originX + (this.cellCol[i] + 0.5) * cellW;
            const py = originY + (this.cellRow[i] + 0.5) * cellH;
            this._getBatch(this.cellR[i] >> 1, this.cellG[i] >> 1, this.cellB[i] >> 1).push(
              this.cellChars[i],
              px,
              py
            );
          }
        }
        if (newlySettled) {
          settledCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          settledCtx.font = fontSpec;
          settledCtx.textAlign = "center";
          settledCtx.textBaseline = "middle";
          this._flushBatches(settledCtx);
        }
        if (this.settledCount >= cellCount) {
          this.allSettled = true;
        }

        faceCtx.drawImage(this.settledBuffer, 0, 0, width, height);

        // Draw only active frontier cells (0 < localT < 1.0).
        this._clearBatches();
        for (let i = 0; i < cellCount; i++) {
          if (this.cellSettled[i]) continue;
          const localT = (globalProgress - this.cellDelay[i]) / 0.26;
          if (localT <= 0) continue;

          let charToDraw = this.cellChars[i];
          const runeThreshold = useRunes ? 0.78 : 0.42;
          if (localT < runeThreshold) {
            const rate = useRunes ? 0.022 : 0.035;
            const sIdx = Math.floor((this.cellSeed[i] * 29 + now * rate) % scrambleSet.length);
            charToDraw = scrambleSet[sIdx];
          }
          const lumScale = localT + Math.sin(localT * Math.PI) * 0.28;
          let r = Math.min(255, Math.max(0, (this.cellR[i] * lumScale) | 0));
          let g = Math.min(255, Math.max(0, (this.cellG[i] * lumScale) | 0));
          let b = Math.min(255, Math.max(0, (this.cellB[i] * lumScale) | 0));
          if (isFireflyMode && localT < 0.72) {
            // Brief warm golden-white spark as the luminous particle wave reveals each glyph.
            const spark = (1.0 - localT / 0.72) * 0.65;
            r = Math.min(255, (r * (1 - spark) + 255 * spark) | 0);
            g = Math.min(255, (g * (1 - spark) + 226 * spark) | 0);
            b = Math.min(255, (b * (1 - spark) + 150 * spark) | 0);
          }
          if (r === 0 && g === 0 && b === 0) continue;

          const px = originX + (this.cellCol[i] + 0.5) * cellW;
          const py = originY + (this.cellRow[i] + 0.5) * cellH;
          this._getBatch(r >> 1, g >> 1, b >> 1).push(charToDraw, px, py);
        }
        this._flushBatches(faceCtx);
      } else {
        // 0.2ms single blit of full-resolution static portrait!
        faceCtx.drawImage(this.staticBuffer, 0, 0, width, height);
      }

      // 3. GPU-accelerated Radial Astral Pulse & breathing luminescence (source-atop glyphs only).
      const breath = 0.96 + 0.04 * Math.sin(now * 0.0016 * speed);
      if (mode === "radial_astral") {
        const cx = originX + gridW * 0.5;
        const cy = originY + gridH * 0.44;
        const maxR = Math.hypot(gridW * 0.5, gridH * 0.56);
        const phase = ((now * 0.00035 * speed) % 1.0);
        const ringR = phase * maxR * 1.15;
        const band = Math.max(28, maxR * 0.14);

        faceCtx.save();
        faceCtx.globalCompositeOperation = "source-atop";
        const pulseGrad = faceCtx.createRadialGradient(
          cx,
          cy,
          Math.max(0, ringR - band),
          cx,
          cy,
          ringR + band
        );
        pulseGrad.addColorStop(0, "rgba(255,255,255,0)");
        pulseGrad.addColorStop(0.5, "rgba(255,255,255,0.16)");
        pulseGrad.addColorStop(1, "rgba(255,255,255,0)");
        faceCtx.fillStyle = pulseGrad;
        faceCtx.fillRect(originX, originY, gridW, gridH);
        faceCtx.restore();
      }

      // 3b. LIVE Mode (Living Portrait): Coherent dual-harmonic hair flow + directional sheen.
      if (isLive && (this.allSettled || globalProgress >= 0.45) && this.hairIndices.length > 0) {
        const clearW = cellW * 0.96;
        const clearH = cellH * 0.96;
        const ampX = Math.max(2.6, cellW * 0.62) * livingInt;
        const ampY = Math.max(1.0, cellH * 0.26) * livingInt;
        this._clearBatches();
        for (let k = 0; k < this.hairIndices.length; k++) {
          const i = this.hairIndices[k];
          if (!this.allSettled && !this.cellSettled[i]) continue;
          const hw = this.cellHairWeight[i];
          const col = this.cellCol[i];
          const row = this.cellRow[i];
          const basePx = originX + (col + 0.5) * cellW;
          const basePy = originY + (row + 0.5) * cellH;
          const nx = col / Math.max(1, cols);
          const ny = row / Math.max(1, rows);

          const primaryGust = Math.sin(tNow * 1.75 * livingSpeed + ny * 6.2 + nx * 2.5);
          const strandCurl = Math.sin(tNow * 2.95 * livingSpeed + ny * 11.5 - nx * 4.2) * 0.32;
          const wave = primaryGust * 0.78 + strandCurl;
          const lift = Math.cos(tNow * 1.40 * livingSpeed + nx * 4.5 + ny * 2.0);
          const ox = wave * ampX * hw;
          const oy = lift * ampY * hw;
          const sheen = 1.0 + 0.36 * Math.min(1.5, livingInt) * hw * (0.5 + 0.5 * primaryGust);
          const crestLift = Math.round(26 * Math.min(1.5, livingInt) * hw * Math.max(0, primaryGust));

          faceCtx.clearRect(basePx - clearW * 0.5, basePy - clearH * 0.5, clearW, clearH);
          const r = Math.min(255, ((this.cellR[i] * sheen) | 0) + crestLift);
          const g = Math.min(255, ((this.cellG[i] * sheen) | 0) + crestLift);
          const b = Math.min(255, ((this.cellB[i] * sheen) | 0) + Math.round(crestLift * 1.15));
          this._getBatch(r >> 1, g >> 1, b >> 1).push(
            this.cellChars[i],
            basePx + ox,
            basePy + oy
          );
        }
        this._flushBatches(faceCtx);
      }

      // 3b2. LIVE Mode (Living Portrait): Natural anatomically curved portrait eye blinking.
      if (isLive && this.blink.amount > 0.01 && (this.allSettled || globalProgress >= 0.45)) {
        this._renderLiveEyeBlink(faceCtx, cellW, cellH, fontSpec);
      }

      // 3c. LIVE Mode (Living Portrait): Animated Facial Studio Lighting.
      if (isLive && (this.allSettled || globalProgress >= 0.45)) {
        const orbit = tNow * 0.72 * livingSpeed;
        const lBoost = Math.min(1.5, livingInt);
        const keyX = originX + gridW * (0.50 + 0.24 * Math.cos(orbit));
        const keyY = originY + gridH * (0.39 + 0.13 * Math.sin(orbit * 1.25));
        const keyR = Math.max(gridW, gridH) * 0.46;
        const fillX = originX + gridW * (0.50 - 0.26 * Math.cos(orbit));
        const fillY = originY + gridH * (0.48 - 0.10 * Math.sin(orbit * 1.25));

        faceCtx.save();
        faceCtx.globalCompositeOperation = "source-atop";

        const shadowGrad = faceCtx.createRadialGradient(fillX, fillY, 0, fillX, fillY, keyR * 0.95);
        shadowGrad.addColorStop(0, `rgba(2, 4, 18, ${Math.min(0.42, 0.30 * lBoost).toFixed(3)})`);
        shadowGrad.addColorStop(0.6, `rgba(2, 4, 18, ${Math.min(0.18, 0.12 * lBoost).toFixed(3)})`);
        shadowGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        faceCtx.fillStyle = shadowGrad;
        faceCtx.fillRect(originX, originY, gridW, gridH);

        const keyGrad = faceCtx.createRadialGradient(keyX, keyY, 0, keyX, keyY, keyR);
        keyGrad.addColorStop(0, `rgba(255, 248, 228, ${Math.min(0.48, 0.38 * lBoost).toFixed(3)})`);
        keyGrad.addColorStop(0.45, `rgba(255, 234, 198, ${Math.min(0.24, 0.16 * lBoost).toFixed(3)})`);
        keyGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        faceCtx.fillStyle = keyGrad;
        faceCtx.fillRect(originX, originY, gridW, gridH);

        const rimGrad = faceCtx.createRadialGradient(fillX, fillY - gridH * 0.12, 0, fillX, fillY, keyR * 0.65);
        rimGrad.addColorStop(0, `rgba(136, 168, 255, ${Math.min(0.28, 0.20 * lBoost).toFixed(3)})`);
        rimGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        faceCtx.fillStyle = rimGrad;
        faceCtx.fillRect(originX, originY, gridW, gridH);
        faceCtx.restore();

        // Subtle live specular iris catchlight glint when eyes are open.
        if (this.eyePatches.length > 0 && this.blink.amount < 0.22) {
          const glintAlpha = Math.min(0.26, 0.17 * lBoost) * (1.0 - this.blink.amount / 0.22) * (0.78 + 0.22 * Math.sin(tNow * 2.4 * livingSpeed));
          const keyDirX = Math.cos(orbit) * 0.22;
          const keyDirY = Math.sin(orbit * 1.25) * 0.12 - 0.18;
          faceCtx.save();
          faceCtx.globalCompositeOperation = "lighter";
          for (const patch of this.eyePatches) {
            const gx = patch.cxPx + keyDirX * patch.rxPx;
            const gy = patch.cyPx + keyDirY * patch.ryPx;
            const gr = Math.max(4, patch.rxPx * 0.34);
            const glint = faceCtx.createRadialGradient(gx, gy, 0, gx, gy, gr);
            glint.addColorStop(0, `rgba(255, 252, 244, ${glintAlpha.toFixed(3)})`);
            glint.addColorStop(1, "rgba(0, 0, 0, 0)");
            faceCtx.fillStyle = glint;
            faceCtx.beginPath();
            faceCtx.arc(gx, gy, gr, 0, Math.PI * 2);
            faceCtx.fill();
          }
          faceCtx.restore();
        }
      }

      // 3d. Studio Effect: Liquid Light iridescent caustics locked onto ASCII glyphs via source-atop.
      if (fxLiquid.enabled && (this.allSettled || globalProgress >= 0.45)) {
        this._renderLiquidLight(faceCtx, tNow, fxLiquid, speed, originX, originY, gridW, gridH);
      }

      // 4. Studio Effect: Scanning Effect row-only highlight sweep (draws ~10 rows only).
      const scanSpeed = speed * fxScan.speed;
      const scanCycle = ((now * 0.00013 * scanSpeed) % 1.35) - 0.15;
      const scanY = originY + scanCycle * gridH;
      const scanBandPx = Math.max(22, gridH * 0.065);
      if (fxScan.enabled && scanCycle >= -0.08 && scanCycle <= 1.08 && this.allSettled) {
        const startRow = Math.max(0, Math.floor((scanY - scanBandPx - originY) / cellH));
        const endRow = Math.min(rows - 1, Math.ceil((scanY + scanBandPx - originY) / cellH));
        const boostScale = 0.24 * Math.min(1.8, fxScan.intensity);
        this._clearBatches();
        for (let row = startRow; row <= endRow; row++) {
          const range = this.rowRanges[row];
          if (!range) continue;
          const py = originY + (row + 0.5) * cellH;
          const dy = Math.abs(py - scanY);
          if (dy >= scanBandPx) continue;
          const boost = 1.0 + (1 - dy / scanBandPx) * boostScale;
          for (let i = range[0]; i < range[1]; i++) {
            const px = originX + (this.cellCol[i] + 0.5) * cellW;
            const r = Math.min(255, (this.cellR[i] * boost) | 0);
            const g = Math.min(255, (this.cellG[i] * boost) | 0);
            const b = Math.min(255, (this.cellB[i] * boost) | 0);
            this._getBatch(r >> 1, g >> 1, b >> 1).push(this.cellChars[i], px, py);
          }
        }
        this._flushBatches(faceCtx);
      }

      // 5. Differential living-code shimmer cells (skip active eye slots while blinking).
      if (this.shimmerMap.size > 0 && this.allSettled) {
        const padW = cellW * 1.15;
        const padH = cellH * 1.15;
        const skipEyes = isLive && this.blink.amount > 0.04;
        this._clearBatches();
        for (const i of this.shimmerMap.keys()) {
          if (skipEyes && this.cellEyeMask[i]) continue;
          const px = originX + (this.cellCol[i] + 0.5) * cellW;
          const py = originY + (this.cellRow[i] + 0.5) * cellH;
          faceCtx.clearRect(px - padW * 0.5, py - padH * 0.5, padW, padH);

          let ch = this.cellChars[i];
          if (useRunes && this.cellLum[i] < 130) {
            ch = ARCANE_RUNES[Math.floor(this.cellSeed[i] * ARCANE_RUNES.length)];
          } else if (this.cellLum[i] < 155) {
            const cIdx = Math.floor((this.cellSeed[i] * 19 + now * 0.015) % LIVING_CYCLE_GLYPHS.length);
            ch = LIVING_CYCLE_GLYPHS[cIdx];
          }
          const shimmerMult = isLive ? 1.48 : 1.24;
          const shimmerLift = isLive ? 26 : 0;
          const r = Math.min(255, ((this.cellR[i] * shimmerMult) | 0) + shimmerLift);
          const g = Math.min(255, ((this.cellG[i] * shimmerMult) | 0) + shimmerLift);
          const b = Math.min(255, ((this.cellB[i] * shimmerMult) | 0) + shimmerLift);
          this._getBatch(r >> 1, g >> 1, b >> 1).push(ch, px, py);
        }
        this._flushBatches(faceCtx);
      }

      // 6. Differential Cursor Magicka / Lantern (only inspects cursor row band + active springs).
      const lanternActive = pointer.strength > 0.02;
      const isMagickaMode = mode === "cursor_magicka";
      const lanternRadius = Math.max(65, Math.min(gridW, gridH) * (isMagickaMode ? 0.22 : 0.16));
      const lanternRadiusSq = lanternRadius * lanternRadius;
      const runSpringStep = (lanternActive || this.hasSpringMotion) && this.allSettled;

      if (runSpringStep) {
        const springForce = isMagickaMode ? 15.0 : 10.5;
        const springStiffness = 28.0;
        const springDamping = 7.2;
        let anyMotion = false;

        const minRow = lanternActive ? Math.max(0, Math.floor((pointer.y - lanternRadius - originY) / cellH)) : 0;
        const maxRow = lanternActive ? Math.min(rows - 1, Math.ceil((pointer.y + lanternRadius - originY) / cellH)) : -1;
        const minCol = lanternActive ? Math.max(0, Math.floor((pointer.x - lanternRadius - originX) / cellW)) : 0;
        const maxCol = lanternActive ? Math.min(cols - 1, Math.ceil((pointer.x + lanternRadius - originX) / cellW)) : -1;

        this._activeIndices.length = 0;
        this._clearBatches();
        const clearW = cellW * 1.25;
        const clearH = cellH * 1.25;

        // If spring motion exists anywhere outside pointer bbox, scan rows; otherwise scan only pointer bbox!
        const scanStartRow = this.hasSpringMotion ? 0 : minRow;
        const scanEndRow = this.hasSpringMotion ? rows - 1 : maxRow;

        for (let row = scanStartRow; row <= scanEndRow; row++) {
          const range = this.rowRanges[row];
          if (!range) continue;
          const inRowBox = lanternActive && row >= minRow && row <= maxRow;

          for (let i = range[0]; i < range[1]; i++) {
            const ix = i * 2;
            const iy = ix + 1;
            const hasOffset =
              this.springPos[ix] !== 0 ||
              this.springPos[iy] !== 0 ||
              this.springVel[ix] !== 0 ||
              this.springVel[iy] !== 0;

            const col = this.cellCol[i];
            const inBox = inRowBox && col >= minCol && col <= maxCol;
            if (!inBox && !hasOffset) continue;

            const basePx = originX + (col + 0.5) * cellW;
            const basePy = originY + (row + 0.5) * cellH;
            let ox = this.springPos[ix];
            let oy = this.springPos[iy];
            let vx = this.springVel[ix];
            let vy = this.springVel[iy];
            let lumScale = 1.0;
            let ch = this.cellChars[i];

            if (inBox) {
              const dx = basePx - pointer.x;
              const dy = basePy - pointer.y;
              const dSq = dx * dx + dy * dy;
              if (dSq < lanternRadiusSq && dSq > 0.5) {
                const dist = Math.sqrt(dSq);
                const falloff = 1.0 - dist / lanternRadius;
                const smoothFalloff = falloff * falloff;
                const invDist = 1.0 / dist;

                const push = smoothFalloff * springForce * pointer.strength;
                vx += dx * invDist * push * dtSec * 12.0;
                vy += dy * invDist * push * dtSec * 12.0;
                lumScale += smoothFalloff * (isMagickaMode ? 0.62 : 0.44) * pointer.strength;

                if (useRunes && smoothFalloff > 0.62) {
                  const rIdx = Math.floor((this.cellSeed[i] * 17 + now * 0.018) % ARCANE_RUNES.length);
                  ch = ARCANE_RUNES[rIdx];
                }
              }
            }

            const ax = -springStiffness * ox - springDamping * vx;
            const ay = -springStiffness * oy - springDamping * vy;
            vx += ax * dtSec;
            vy += ay * dtSec;
            ox += vx * dtSec;
            oy += vy * dtSec;

            if (Math.abs(ox) > 0.04 || Math.abs(oy) > 0.04 || Math.abs(vx) > 0.04 || Math.abs(vy) > 0.04) {
              anyMotion = true;
            } else {
              ox = 0;
              oy = 0;
              vx = 0;
              vy = 0;
            }

            this.springPos[ix] = ox;
            this.springPos[iy] = oy;
            this.springVel[ix] = vx;
            this.springVel[iy] = vy;

            // Clear resting cell slot and queue moved/illuminated glyph.
            faceCtx.clearRect(basePx - clearW * 0.5, basePy - clearH * 0.5, clearW, clearH);
            const r = Math.min(255, (this.cellR[i] * lumScale) | 0);
            const g = Math.min(255, (this.cellG[i] * lumScale) | 0);
            const b = Math.min(255, (this.cellB[i] * lumScale) | 0);
            this._getBatch(r >> 1, g >> 1, b >> 1).push(ch, basePx + ox, basePy + oy);
          }
        }
        this._flushBatches(faceCtx);
        this.hasSpringMotion = anyMotion;
      }

      // 6b. Studio Effect: Digital Glitch slice-shifts & momentary cyber glyph fragmentation on faceCtx.
      if (fxGlitch.enabled && this.allSettled) {
        this._renderDigitalGlitch(faceCtx, now, dtSec, fxGlitch, speed, originX, originY, gridW, gridH, cellW, cellH, fontSpec);
      }

      // 7. Composite crisp foreground true-color ASCII characters with gentle breathing & micro-tilt (no zoom).
      const pivotX = width * 0.5 + fgShiftX;
      const pivotY = originY + gridH * 0.86 + fgShiftY;
      ctx.save();
      ctx.globalAlpha = breath;
      if (isLive) {
        ctx.translate(pivotX, pivotY + breathY);
        ctx.rotate(headTilt);
        ctx.drawImage(this.faceBuffer, -width * 0.5, -(originY + gridH * 0.86), width, height);
      } else {
        ctx.drawImage(this.faceBuffer, fgShiftX, fgShiftY, width, height);
      }
      ctx.restore();

      // 8. Hardware-accelerated 1/4-res Optical & Magical Particle Bloom pass.
      const bloomBonus = fxBloom.enabled ? 0.16 * fxBloom.intensity : 0;
      const bloomStrength = (Number(config.bloom_intensity) || 0) + (isLive ? 0.10 : 0) + bloomBonus;
      if (bloomStrength > 0.02) {
        const gw = this.glowBuffer.width;
        const gh = this.glowBuffer.height;
        glowCtx.clearRect(0, 0, gw, gh);
        glowCtx.drawImage(this.faceBuffer, 0, 0, gw, gh);

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = Math.min(0.88, 0.44 * bloomStrength);
        ctx.filter = "blur(8px)";
        if (isLive) {
          ctx.translate(pivotX, pivotY + breathY);
          ctx.rotate(headTilt);
          ctx.drawImage(this.glowBuffer, -width * 0.5, -(originY + gridH * 0.86), width, height);
        } else {
          ctx.drawImage(this.glowBuffer, fgShiftX, fgShiftY, width, height);
        }

        if (bloomStrength > 0.45) {
          ctx.globalAlpha = Math.min(0.45, 0.22 * bloomStrength);
          ctx.filter = "blur(20px)";
          if (isLive) {
            ctx.drawImage(this.glowBuffer, -width * 0.5, -(originY + gridH * 0.86), width, height);
          } else {
            ctx.drawImage(this.glowBuffer, fgShiftX, fgShiftY, width, height);
          }
        }
        ctx.restore();
      }

      // Studio Effect: Energy Outline pulsing along actual extracted Sobel contours.
      if (fxOutline.enabled && this.contours.length > 0 && backdropAlpha > 0.15) {
        this._renderEnergyOutline(ctx, tNow, fxOutline, speed, originX + fgShiftX, originY + fgShiftY, gridW, gridH, backdropAlpha);
      }

      // Studio Effect: Orbital Magic illuminated arcs & wisps orbiting silhouette perimeter.
      if (fxOrbital.enabled && backdropAlpha > 0.15) {
        this._renderOrbitalMagic(ctx, tNow, fxOrbital, speed, originX + fgShiftX, originY + fgShiftY, gridW, gridH, backdropAlpha);
      }

      // Studio Effect: Floating Embers (warm rising ember motes).
      if (fxEmbers.enabled && backdropAlpha > 0.15) {
        this._renderStudioEmbers(ctx, dtSec, tNow, fxEmbers, speed, width, height, originX, originY, gridW, gridH, backdropAlpha);
      }

      // LIVE Mode (Living Portrait): Additional outer foreground motes & cursor sparks.
      if (isLive && (fxStardust.enabled || fxBloom.enabled || fxEmbers.enabled) && backdropAlpha > 0.2) {
        this._renderLiveForegroundMotes(ctx, now, dtSec, livingSpeed, width, height, originX, originY, gridW, gridH);
      }

      // 9. Cursor Magicka lantern halo.
      if (lanternActive) {
        const sample = this.paletteSamples[Math.floor(this.paletteSamples.length * 0.5)] || [255, 240, 220];
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const halo = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, lanternRadius * 1.15);
        halo.addColorStop(0, `rgba(${sample[0]}, ${sample[1]}, ${sample[2]}, ${(0.22 * pointer.strength).toFixed(3)})`);
        halo.addColorStop(0.45, `rgba(${sample[0]}, ${sample[1]}, ${sample[2]}, ${(0.09 * pointer.strength).toFixed(3)})`);
        halo.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, lanternRadius * 1.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 10. Hairline cinematic scanline beam (Scanning Effect, clipped cleanly inside frame).
      if (fxScan.enabled && scanCycle >= 0 && scanCycle <= 1.02) {
        const hi = this.paletteSamples[0] || [255, 255, 255];
        const scanAlpha = Math.min(0.28, 0.08 * fxScan.intensity);
        const lineAlpha = Math.min(0.36, 0.13 * fxScan.intensity);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const grad = ctx.createLinearGradient(0, scanY - 18, 0, scanY + 18);
        grad.addColorStop(0, "rgba(0, 0, 0, 0)");
        grad.addColorStop(0.5, `rgba(${hi[0]}, ${hi[1]}, ${hi[2]}, ${scanAlpha.toFixed(3)})`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(originX + fgShiftX, scanY - 18, gridW, 36);

        ctx.strokeStyle = `rgba(${hi[0]}, ${hi[1]}, ${hi[2]}, ${lineAlpha.toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(originX + fgShiftX, scanY);
        ctx.lineTo(originX + fgShiftX + gridW, scanY);
        ctx.stroke();
        ctx.restore();
      }

      // 11. Firefly contour tracers, luminous wave particles, and Phase 4 drifting fireflies.
      if (isFireflyMode) {
        this._renderFireflyExperience(
          ctx, now, dtSec, speed, revealSec, globalProgress, width, height, originX, originY, gridW, gridH, fxEmbers, fxBloom
        );
      }
    }

    _renderFireflyExperience(
      ctx, now, dtSec, speed, revealSec, globalProgress, width, height, originX, originY, gridW, gridH, fxEmbers, fxBloom
    ) {
      const { trailCtx, trailBuffer, layout } = this;
      const { dpr } = layout;
      const tNow = now * 0.001;
      const isMono = this.activeColorMode === "monochrome";

      // Keep contour trails crisp during Phase 2 sketching; fade gracefully during Phase 3 reveal.
      const fadeAlpha = this.allSettled ? 0.065 : revealSec > 3.1 ? 0.038 : 0.005;
      trailCtx.save();
      trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      trailCtx.globalCompositeOperation = "destination-out";
      trailCtx.fillStyle = `rgba(0, 0, 0, ${fadeAlpha})`;
      trailCtx.fillRect(0, 0, width, height);
      trailCtx.restore();

      // Phase 1 & 2: Tracer fireflies glide organically along actual facial/hair/shoulder contours.
      if (!this.allSettled && revealSec < 4.2) {
        const tracerOpacity =
          revealSec < 0.7
            ? Math.max(0, revealSec / 0.7)
            : revealSec > 3.2
              ? Math.max(0, 1.0 - (revealSec - 3.2) / 1.0)
              : 1.0;

        if (tracerOpacity > 0.01) {
          trailCtx.save();
          trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          trailCtx.globalCompositeOperation = "lighter";
          trailCtx.lineCap = "round";

          ctx.save();
          ctx.globalCompositeOperation = "lighter";

          for (const f of this.tracerFireflies) {
            const path = this.contours[f.pathIdx];
            const startPt = this._sampleContourPoint(path, 0, f.reverse);
            const startPx = originX + startPt[0] * gridW;
            const startPy = originY + startPt[1] * gridH;

            let curX;
            let curY;
            const traceStart = 0.85 + f.stagger;
            const traceDuration = 2.15;

            if (revealSec < traceStart) {
              // Phase 1: gentle hover/converge from dark space toward contour start.
              const approach = Math.max(0, Math.min(1, revealSec / Math.max(0.1, traceStart)));
              const ease = approach * approach * (3 - 2 * approach);
              const hx = originX + f.hoverNx * gridW;
              const hy = originY + f.hoverNy * gridH;
              const flutterX = Math.sin(tNow * f.flutterFreq + f.phase) * f.flutterAmp * (1.2 - ease * 0.7);
              const flutterY = Math.cos(tNow * f.flutterFreq * 0.85 + f.phase) * f.flutterAmp * (1.2 - ease * 0.7);
              curX = hx + (startPx - hx) * ease + flutterX;
              curY = hy + (startPy - hy) * ease + flutterY;
            } else {
              // Phase 2: tight organic travel along actual NMS photo contours.
              const rawU = Math.max(0, Math.min(1, (revealSec - traceStart) / traceDuration));
              const u = rawU * rawU * (3 - 2 * rawU);
              const pt = this._sampleContourPoint(path, u, f.reverse);
              const fx = Math.sin(tNow * f.flutterFreq * 1.4 + f.phase) * (f.flutterAmp * 0.14);
              const fy = Math.cos(tNow * f.flutterFreq * 1.2 + f.phase) * (f.flutterAmp * 0.14);
              curX = originX + pt[0] * gridW + fx;
              curY = originY + pt[1] * gridH + fy;

              if (f.hasPrev && rawU < 1.0) {
                trailCtx.strokeStyle = f.isGold
                  ? `rgba(255, 214, 114, ${(0.46 * tracerOpacity).toFixed(3)})`
                  : `rgba(255, 246, 222, ${(0.40 * tracerOpacity).toFixed(3)})`;
                trailCtx.lineWidth = 2.1;
                trailCtx.beginPath();
                trailCtx.moveTo(f.prevX, f.prevY);
                trailCtx.lineTo(curX, curY);
                trailCtx.stroke();

                if (Math.random() < 0.36 * speed) {
                  this._spawnTrailSpark(curX, curY, f.isGold);
                }
              }
            }

            f.prevX = curX;
            f.prevY = curY;
            f.hasPrev = true;

            const wingPulse = 0.65 + 0.35 * Math.sin(tNow * 6.0 + f.phase);
            const drawSize = f.size * (0.85 + 0.25 * wingPulse);
            ctx.globalAlpha = tracerOpacity * wingPulse;
            const sprite = f.isGold ? this.spriteGold : this.spriteWarm;
            ctx.drawImage(sprite, curX - drawSize * 0.5, curY - drawSize * 0.5, drawSize, drawSize);
          }

          ctx.restore();
          trailCtx.restore();
        }
      }

      // Composite offscreen glowing contour trails onto main canvas.
      if (!this.allSettled || revealSec < 6.5) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.drawImage(trailBuffer, 0, 0, width, height);
        ctx.restore();
      }

      // Update & draw sparkling trail motes.
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const s of this.sparkPool) {
        if (s.life <= 0) continue;
        s.life -= dtSec * speed;
        if (s.life <= 0) continue;
        s.x += s.vx * dtSec * speed;
        s.y += s.vy * dtSec * speed;
        const alpha = Math.max(0, s.life / s.maxLife);
        ctx.globalAlpha = alpha * 0.85;
        const sprite = s.isGold ? this.spriteGold : this.spriteWarm;
        ctx.drawImage(sprite, s.x - s.size * 0.5, s.y - s.size * 0.5, s.size, s.size);
      }
      ctx.restore();

      // Phase 3: Expanding magical wave of luminous particles triggering character reveal.
      if (!this.allSettled && globalProgress > 0.01 && globalProgress < 1.18) {
        const cx = originX + gridW * 0.5;
        const cy = originY + gridH * 0.44;
        const maxR = Math.hypot(gridW * 0.52, gridH * 0.58);
        const waveR = Math.min(1.05, globalProgress) * maxR;
        const waveFade = globalProgress > 0.88 ? Math.max(0, 1.0 - (globalProgress - 0.88) / 0.30) : 1.0;

        if (waveFade > 0.01) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          for (const wp of this.waveParticles) {
            const r = waveR * (1.0 + wp.radialJitter) + Math.sin(tNow * 4 + wp.phase) * 8;
            const px = cx + Math.cos(wp.angle) * r;
            const py = cy + Math.sin(wp.angle) * r * 1.08;
            const shimmer = 0.55 + 0.45 * Math.sin(tNow * 7 + wp.phase);
            ctx.globalAlpha = waveFade * shimmer * 0.78;
            const sprite = !isMono && wp.isGold ? this.spriteGold : this.spriteWarm;
            ctx.drawImage(sprite, px - wp.size * 0.5, py - wp.size * 0.5, wp.size, wp.size);
          }
          ctx.restore();
        }
      }

      // Phase 4: Slowly drifting serene fireflies (controlled by Floating Embers / Magical Particle Bloom).
      const showPhase4 = (fxEmbers ? fxEmbers.enabled : true) || (fxBloom ? fxBloom.enabled : false);
      if (revealSec > 4.2 && showPhase4) {
        const driftFade = Math.min(1.0, (revealSec - 4.2) / 1.4);
        const emberMult = fxEmbers && fxEmbers.enabled ? fxEmbers.intensity : (fxBloom ? fxBloom.intensity * 0.7 : 1.0);
        const emberSpd = fxEmbers && fxEmbers.enabled ? fxEmbers.speed : (fxBloom ? fxBloom.speed : 1.0);
        const isLive = Boolean(this._fx("living_portrait").enabled);
        const fgDepthX = this.pointer.depthX * 1.25;
        const fgDepthY = this.pointer.depthY * 1.25;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (const df of this.driftingFireflies) {
          if (df.liveOnly && !isLive) continue;
          const liveMult = (isLive ? 1.45 : 1.0) * emberSpd;
          df.nx += (df.vx + Math.sin(tNow * df.swayFreq + df.phase) * df.swayAmp) * dtSec * speed * liveMult;
          df.ny += (df.vy + Math.cos(tNow * df.swayFreq * 0.8 + df.phase) * df.swayAmp) * dtSec * speed * liveMult;

          if (df.nx < -0.03) df.nx = 1.03;
          if (df.nx > 1.03) df.nx = -0.03;
          if (df.ny < -0.03) df.ny = 1.03;
          if (df.ny > 1.03) df.ny = -0.03;

          let px = df.nx * width + fgDepthX;
          let py = df.ny * height + fgDepthY;

          // LIVE mode: dynamic gentle repulsion/swirl around active cursor.
          if (isLive && this.pointer.strength > 0.05) {
            const dx = px - this.pointer.x;
            const dy = py - this.pointer.y;
            const dSq = dx * dx + dy * dy;
            if (dSq < 25600 && dSq > 4) {
              const dist = Math.sqrt(dSq);
              const push = (1.0 - dist / 160.0) * 24.0 * this.pointer.strength;
              px += (dx / dist) * push;
              py += (dy / dist) * push;
            }
          }

          const inCoreFace =
            px > originX + gridW * 0.24 &&
            px < originX + gridW * 0.76 &&
            py > originY + gridH * 0.16 &&
            py < originY + gridH * 0.76;

          const blink = 0.30 + 0.70 * Math.pow(0.5 + 0.5 * Math.sin(tNow * df.blinkFreq + df.phase), 1.6);
          ctx.globalAlpha = Math.min(1.0, driftFade * blink * emberMult * (inCoreFace ? 0.24 : isLive ? 0.88 : 0.72));
          const sprite = !isMono && df.isGold ? this.spriteGold : this.spriteWarm;
          const sz = df.size * (0.85 + 0.25 * blink);
          ctx.drawImage(sprite, px - sz * 0.5, py - sz * 0.5, sz, sz);
        }
        ctx.restore();
      }
    }

    _renderFallingSideCode(ctx, now, dtSec, speed, intensity, width, height, frameX, frameY, frameW, frameH) {
      if (this.fallingStreams.length === 0) return;
      const sidePad = frameX;
      // Only render side falling code when noticeable margin exists outside the portrait frame.
      if (sidePad < 24 && frameY < 24) return;

      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      const t = now * 0.001;
      for (const s of this.fallingStreams) {
        s.ny += s.speed * dtSec * speed;
        if (s.ny > 1.18) {
          s.ny = -0.18;
        }

        const px = s.nx * width;
        // Skip streams that would pass behind or touch the framed portrait interior.
        if (px >= frameX - 8 && px <= frameX + frameW + 8) continue;

        ctx.font = `500 ${s.fontSize}px "DejaVu Sans Mono", "Courier New", monospace`;
        const stepY = s.fontSize * 1.45;
        const headY = s.ny * height;
        const swayAlpha = (0.78 + 0.22 * Math.sin(t * 1.1 + s.phase)) * Math.min(1.8, intensity);

        for (let k = 0; k < s.glyphs.length; k++) {
          const gy = headY - k * stepY;
          if (gy < -20 || gy > height + 20) continue;
          const fade = (1.0 - k / s.glyphs.length) * s.alpha * swayAlpha;
          if (fade <= 0.006) continue;

          if (s.hueShift === 0) {
            ctx.fillStyle = `rgba(148, 134, 238, ${fade.toFixed(3)})`;
          } else if (s.hueShift === 1) {
            ctx.fillStyle = `rgba(110, 158, 240, ${fade.toFixed(3)})`;
          } else {
            ctx.fillStyle = `rgba(176, 162, 242, ${fade.toFixed(3)})`;
          }
          ctx.fillText(s.glyphs[k], px, gy);
        }
      }

      ctx.restore();
    }

    _renderPortraitFrame(ctx, now, speed, frameX, frameY, frameW, frameH, fxOutline) {
      const radius = 10;
      const pulseSpeed = fxOutline && fxOutline.enabled ? speed * fxOutline.speed : speed;
      const outlineStrength = fxOutline && fxOutline.enabled ? fxOutline.intensity : 0.35;
      const pulse = 0.85 + 0.15 * Math.sin(now * 0.0014 * pulseSpeed);

      ctx.save();
      // Soft multi-depth drop shadow lifting the portrait off the ambient side backdrop.
      ctx.shadowColor = "rgba(0, 0, 0, 0.90)";
      ctx.shadowBlur = 34;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = "#010103";
      this._roundRectPath(ctx, frameX, frameY, frameW, frameH, radius);
      ctx.fill();
      ctx.restore();

      // Delicate purple-blue glowing border hairline.
      ctx.save();
      const borderGrad = ctx.createLinearGradient(frameX, frameY, frameX + frameW, frameY + frameH);
      borderGrad.addColorStop(0, `rgba(166, 144, 248, ${(0.26 * pulse).toFixed(3)})`);
      borderGrad.addColorStop(0.5, `rgba(104, 158, 244, ${(0.20 * pulse).toFixed(3)})`);
      borderGrad.addColorStop(1, `rgba(166, 144, 248, ${(0.26 * pulse).toFixed(3)})`);

      ctx.shadowColor = `rgba(128, 114, 232, ${(0.26 * pulse * Math.min(1.6, outlineStrength)).toFixed(3)})`;
      ctx.shadowBlur = 14 * Math.min(1.8, 0.65 + 0.35 * outlineStrength);
      ctx.strokeStyle = borderGrad;
      ctx.lineWidth = 1;
      this._roundRectPath(ctx, frameX, frameY, frameW, frameH, radius);
      ctx.stroke();

      // Crisp minimalist corner ticks for editorial gallery depth.
      const tick = 12;
      ctx.shadowBlur = 0;
      ctx.strokeStyle = `rgba(206, 198, 255, ${(0.38 * pulse).toFixed(3)})`;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      // Top-left
      ctx.moveTo(frameX + tick, frameY);
      ctx.lineTo(frameX + radius * 0.4, frameY);
      ctx.moveTo(frameX, frameY + tick);
      ctx.lineTo(frameX, frameY + radius * 0.4);
      // Top-right
      ctx.moveTo(frameX + frameW - tick, frameY);
      ctx.lineTo(frameX + frameW - radius * 0.4, frameY);
      ctx.moveTo(frameX + frameW, frameY + tick);
      ctx.lineTo(frameX + frameW, frameY + radius * 0.4);
      // Bottom-left
      ctx.moveTo(frameX + tick, frameY + frameH);
      ctx.lineTo(frameX + radius * 0.4, frameY + frameH);
      ctx.moveTo(frameX, frameY + frameH - tick);
      ctx.lineTo(frameX, frameY + frameH - radius * 0.4);
      // Bottom-right
      ctx.moveTo(frameX + frameW - tick, frameY + frameH);
      ctx.lineTo(frameX + frameW - radius * 0.4, frameY + frameH);
      ctx.moveTo(frameX + frameW, frameY + frameH - tick);
      ctx.lineTo(frameX + frameW, frameY + frameH - radius * 0.4);
      ctx.stroke();
      ctx.restore();
    }

    _roundRectPath(ctx, x, y, w, h, r) {
      const cr = Math.min(r, w * 0.5, h * 0.5);
      ctx.beginPath();
      ctx.moveTo(x + cr, y);
      ctx.lineTo(x + w - cr, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + cr);
      ctx.lineTo(x + w, y + h - cr);
      ctx.quadraticCurveTo(x + w, y + h, x + w - cr, y + h);
      ctx.lineTo(x + cr, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - cr);
      ctx.lineTo(x, y + cr);
      ctx.quadraticCurveTo(x, y, x + cr, y);
      ctx.closePath();
    }

    _buildEyePatches() {
      this.eyePatches = [];
      if (this.cellEyeMask && this.cellEyeMask.length > 0) {
        this.cellEyeMask.fill(0);
      }
      if (!this.portrait || !Array.isArray(this.eyes) || this.eyes.length === 0) {
        return;
      }

      const { cellW, cellH, originX, originY, gridW, gridH, cols, rows } = this.layout;
      if (gridW <= 0 || gridH <= 0 || cols <= 0 || rows <= 0) return;

      // Map (row, col) -> cell index for fast shimmer exclusion during blinks.
      const lookup = new Map();
      for (let i = 0; i < this.cellCount; i++) {
        lookup.set(this.cellRow[i] * cols + this.cellCol[i], i);
      }

      for (const eye of this.eyes.slice(0, 2)) {
        const cxPx = originX + (eye.cx ?? 0.5) * gridW;
        const cyPx = originY + (eye.cy ?? 0.4) * gridH;
        const rxPx = Math.max(cellW * 3.4, (eye.rx ?? 0.048) * gridW);
        const ryPx = Math.max(cellH * 1.6, (eye.ry ?? 0.026) * gridH);
        const angle = Number(eye.angle) || 0;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);

        const padX = rxPx * 1.25;
        const padY = ryPx * 1.35 + Math.abs(sinA) * rxPx;
        const col0 = Math.max(0, Math.floor((cxPx - padX - originX) / cellW));
        const col1 = Math.min(cols - 1, Math.ceil((cxPx + padX - originX) / cellW));
        const row0 = Math.max(0, Math.floor((cyPx - padY - originY) / cellH));
        const row1 = Math.min(rows - 1, Math.ceil((cyPx + padY - originY) / cellH));

        const slots = [];
        for (let r = row0; r <= row1; r++) {
          const py = originY + (r + 0.5) * cellH;
          for (let c = col0; c <= col1; c++) {
            const px = originX + (c + 0.5) * cellW;
            const dx = px - cxPx;
            const dy = py - cyPx;
            const lx = dx * cosA + dy * sinA;
            const ly = -dx * sinA + dy * cosA;
            const u = lx / rxPx;
            const v = ly / ryPx;
            if (Math.abs(u) <= 1.06 && u * u + v * v <= 1.38) {
              const cellIdx = lookup.get(r * cols + c);
              if (cellIdx !== undefined && this.cellEyeMask && cellIdx < this.cellEyeMask.length) {
                this.cellEyeMask[cellIdx] = 1;
              }
              slots.push({ px, py, u, v });
            }
          }
        }

        this.eyePatches.push({
          cxPx,
          cyPx,
          rxPx,
          ryPx,
          lidColor: Array.isArray(eye.lidColor) ? eye.lidColor : [164, 134, 120],
          lashColor: Array.isArray(eye.lashColor) ? eye.lashColor : [26, 20, 18],
          slots,
        });
      }
    }

    _updateBlinkState(dtSec, active, speed) {
      const b = this.blink;
      if (!active || this.eyePatches.length === 0) {
        b.amount = 0;
        b.phase = "idle";
        return;
      }

      const pace = 0.78 + 0.22 * speed;
      if (b.phase === "idle") {
        b.amount = 0;
        b.timer -= dtSec * pace;
        if (b.timer <= 0) {
          b.phase = "closing";
          b.elapsed = 0;
          b.duration = 0.082;
        }
        return;
      }

      b.elapsed += dtSec * pace;
      const t = Math.min(1.0, b.elapsed / Math.max(0.01, b.duration));
      if (b.phase === "closing") {
        b.amount = t * t * (1.25 - 0.25 * t);
        if (t >= 1.0) {
          b.amount = 1.0;
          b.phase = "hold";
          b.elapsed = 0;
          b.duration = 0.036;
        }
      } else if (b.phase === "hold") {
        b.amount = 1.0;
        if (t >= 1.0) {
          b.phase = "opening";
          b.elapsed = 0;
          b.duration = 0.145;
        }
      } else if (b.phase === "opening") {
        const inv = 1.0 - t;
        b.amount = Math.pow(inv, 2.2);
        if (t >= 1.0) {
          b.amount = 0;
          b.phase = "idle";
          if (b.doubleRemaining > 0) {
            b.doubleRemaining--;
            b.timer = 0.18 + Math.random() * 0.08;
          } else {
            b.doubleRemaining = Math.random() < 0.22 ? 1 : 0;
            b.timer = 2.6 + Math.random() * 2.5;
          }
        }
      }
    }

    _renderLiveEyeBlink(faceCtx, cellW, cellH, fontSpec) {
      if (this.eyePatches.length === 0 || this.blink.amount <= 0.01) return;
      const b = this.blink.amount;
      const isMono = this.activeColorMode === "monochrome";
      const clearW = cellW * 1.06;
      const clearH = cellH * 1.06;
      const skinRamp = [".", ":", "-", "=", "+", "*", "o", "a", "#", "%", "@"];

      faceCtx.save();
      faceCtx.font = fontSpec;
      faceCtx.textAlign = "center";
      faceCtx.textBaseline = "middle";
      this._clearBatches();

      for (const patch of this.eyePatches) {
        const baseLid = patch.lidColor;
        const baseLash = patch.lashColor;
        const lidMono = Math.round(0.2126 * baseLid[0] + 0.7152 * baseLid[1] + 0.0722 * baseLid[2]);
        const lashMono = Math.round(0.2126 * baseLash[0] + 0.7152 * baseLash[1] + 0.0722 * baseLash[2]);

        for (let s = 0; s < patch.slots.length; s++) {
          const slot = patch.slots[s];
          const u = slot.u;
          const v = slot.v;
          const bound = Math.sqrt(Math.max(0, 1.0 - Math.min(1.0, u * u)));
          if (bound < 0.06) continue;

          const yTop = -bound;
          const yBot = bound;
          const yMeet = 0.26 * bound;
          const yUpperFront = yTop + (yMeet - yTop) * b;
          const yLowerFront = yBot - (yBot - yMeet) * b;

          const inUpperLid = v >= yTop - 0.14 && v <= yUpperFront;
          const inLowerLid = b > 0.35 && v <= yBot + 0.10 && v >= yLowerFront;
          if (!inUpperLid && !inLowerLid) continue;

          faceCtx.clearRect(slot.px - clearW * 0.5, slot.py - clearH * 0.5, clearW, clearH);

          const distToUpperLash = Math.abs(v - yUpperFront);
          const isUpperLash = b > 0.07 && distToUpperLash < 0.28 && v <= yUpperFront + 0.10;
          const isClosedSeam = b > 0.82 && Math.abs(v - yMeet) < 0.24;

          if (isUpperLash || isClosedSeam) {
            const lashCh = u < -0.45 ? "," : u > 0.45 ? "." : b > 0.75 ? "_" : "-";
            const lr = isMono ? lashMono : baseLash[0];
            const lg = isMono ? lashMono : baseLash[1];
            const lb = isMono ? lashMono : baseLash[2];
            this._getBatch(lr >> 1, lg >> 1, lb >> 1).push(lashCh, slot.px, slot.py);
          } else {
            // Smooth cylindrical shading across the closed eyelid dome matching photographic skin density.
            const dome = 0.86 + 0.20 * (1.0 - u * u) - 0.10 * Math.max(0, -v);
            const shade = inLowerLid ? dome * 0.92 : dome;
            const sr = Math.min(255, Math.max(0, ((isMono ? lidMono : baseLid[0]) * shade) | 0));
            const sg = Math.min(255, Math.max(0, ((isMono ? lidMono : baseLid[1]) * shade) | 0));
            const sb = Math.min(255, Math.max(0, ((isMono ? lidMono : baseLid[2]) * shade) | 0));
            const lumNorm = (0.2126 * sr + 0.7152 * sg + 0.0722 * sb) / 255;
            const gIdx = Math.min(
              skinRamp.length - 1,
              Math.max(0, Math.floor(lumNorm * skinRamp.length))
            );
            faceCtx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, 0.20)`;
            faceCtx.fillRect(slot.px - clearW * 0.5, slot.py - clearH * 0.5, clearW, clearH);
            this._getBatch(sr >> 1, sg >> 1, sb >> 1).push(skinRamp[gIdx], slot.px, slot.py);
          }
        }
      }

      this._flushBatches(faceCtx);
      faceCtx.restore();
    }

    _renderLiveForegroundMotes(ctx, now, dtSec, speed, width, height, originX, originY, gridW, gridH) {
      const tNow = now * 0.001;
      const isMono = this.activeColorMode === "monochrome";
      const fgDepthX = this.pointer.depthX * 1.25;
      const fgDepthY = this.pointer.depthY * 1.25;

      // Emit delicate cursor sparks when hovering in LIVE mode.
      if (this.pointer.strength > 0.1 && Math.random() < 0.55 * speed) {
        this._spawnTrailSpark(
          this.pointer.x + (Math.random() - 0.5) * 30,
          this.pointer.y + (Math.random() - 0.5) * 30,
          !isMono
        );
      }

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (const p of this.particles) {
        if (p.layer !== 2) continue;
        let px = p.nx * width + fgDepthX;
        let py = p.ny * height + fgDepthY;

        // Dynamic swirl/repulsion near active cursor.
        if (this.pointer.strength > 0.05) {
          const dx = px - this.pointer.x;
          const dy = py - this.pointer.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < 25600 && dSq > 4) {
            const dist = Math.sqrt(dSq);
            const push = (1.0 - dist / 160.0) * 22.0 * this.pointer.strength;
            px += (dx / dist) * push;
            py += (dy / dist) * push;
          }
        }

        // Keep central facial landmarks unobstructed while allowing outer margin shimmer.
        const inCoreFace =
          px > originX + gridW * 0.27 &&
          px < originX + gridW * 0.73 &&
          py > originY + gridH * 0.20 &&
          py < originY + gridH * 0.76;
        if (inCoreFace) continue;

        const pulse = 0.55 + 0.45 * Math.sin(tNow * 2.6 + p.phase);
        const alpha = Math.min(0.45, p.alpha * 0.85 * pulse);
        const rgb = isMono ? [230, 232, 240] : p.sampleIdx % 2 === 0 ? [255, 214, 118] : [138, 168, 255];

        if (p.isOrb) {
          const r = p.radius * 2.8;
          const g = ctx.createRadialGradient(px, py, 0, px, py, r);
          g.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`);
          g.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.font = `${p.size}px "DejaVu Sans Mono", "Courier New", monospace`;
          ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
          ctx.fillText(p.glyph, px, py);
        }
      }

      ctx.restore();
    }

    _renderParticleLayer(ctx, now, dtSec, speed, width, height, frameX, frameY, frameW, frameH, targetLayer, richMode, fxStardust, fxBloom) {
      const isMono = this.activeColorMode === "monochrome";
      const pointerOffsetX = (this.pointer.nx - 0.5) * 14;
      const pointerOffsetY = (this.pointer.ny - 0.5) * 10;
      const allowOrbs = !fxBloom || fxBloom.enabled;
      const allowStars = !fxStardust || fxStardust.enabled;
      if (!allowOrbs && !allowStars) return;

      const starSpd = fxStardust && fxStardust.enabled ? fxStardust.speed : 1.0;
      const orbSpd = fxBloom && fxBloom.enabled ? fxBloom.speed : 1.0;
      const starInt = fxStardust && fxStardust.enabled ? fxStardust.intensity : 1.0;
      const orbInt = fxBloom && fxBloom.enabled ? fxBloom.intensity : 1.0;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (const p of this.particles) {
        if (p.layer !== targetLayer) continue;
        if (p.isOrb && !allowOrbs) continue;
        if (!p.isOrb && !allowStars) continue;

        const mult = (richMode ? 1.3 : 1.0) * (p.isOrb ? orbSpd : starSpd);
        p.nx += (p.vx + Math.sin(now * 0.001 * p.swayFreq + p.phase) * p.swayAmp) * dtSec * speed * mult;
        p.ny += p.vy * dtSec * speed * mult;

        if (p.ny < -0.03) {
          p.ny = 1.03;
          p.nx = Math.random();
        }
        if (p.nx < -0.03) p.nx = 1.03;
        if (p.nx > 1.03) p.nx = -0.03;

        const px = p.nx * width - pointerOffsetX * p.depthScale * this.pointer.strength;
        const py = p.ny * height - pointerOffsetY * p.depthScale * this.pointer.strength;

        // Keep all ambient particles strictly behind/outside the framed portrait.
        if (px >= frameX && px <= frameX + frameW && py >= frameY && py <= frameY + frameH) {
          continue;
        }

        const pulse = 0.58 + 0.42 * Math.sin(now * 0.002 + p.phase);
        const modInt = p.isOrb ? orbInt : starInt;
        const alpha = Math.min(0.68, p.alpha * pulse * (richMode ? 1.2 : 1.0) * modInt);
        const rgb = isMono
          ? [210, 214, 224]
          : p.sampleIdx % 2 === 0
            ? [154, 134, 242]
            : [112, 162, 244];

        if (p.isOrb) {
          const r = p.radius * (0.9 + 0.25 * pulse) * (0.75 + 0.25 * Math.min(1.6, orbInt));
          const g = ctx.createRadialGradient(px, py, 0, px, py, r * 3.2);
          g.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`);
          g.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(px, py, r * 3.2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.font = `${p.size}px "DejaVu Sans Mono", "Courier New", monospace`;
          ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
          ctx.fillText(p.glyph, px, py);
        }
      }

      ctx.restore();
    }

    _initStudioEffectPools() {
      this.orbitalWisps = [];
      for (let i = 0; i < 14; i++) {
        this.orbitalWisps.push({
          angle: (i / 14) * Math.PI * 2,
          speed: (0.28 + (i % 5) * 0.09) * (i % 2 === 0 ? 1 : -0.82),
          radiusMul: 0.49 + (i % 4) * 0.045,
          arcSpan: 0.26 + (i % 3) * 0.14,
          phase: i * 0.8,
          hueIdx: i % 3,
          dotSize: 2.2 + (i % 3) * 1.1,
        });
      }

      this.studioEmbers = [];
      for (let i = 0; i < 28; i++) {
        this.studioEmbers.push({
          nx: Math.random(),
          ny: Math.random(),
          vy: -(0.022 + Math.random() * 0.042),
          vx: (Math.random() - 0.5) * 0.012,
          swayFreq: 1.1 + Math.random() * 1.8,
          swayAmp: 0.008 + Math.random() * 0.015,
          phase: Math.random() * Math.PI * 2,
          size: 5.5 + Math.random() * 7.5,
          alpha: 0.35 + Math.random() * 0.45,
        });
      }
    }

    _renderAuroraFlow(ctx, tNow, fx, globalSpeed, width, height, frameX, frameY, frameW, frameH) {
      const t = tNow * globalSpeed * fx.speed;
      const mult = Math.min(1.8, fx.intensity);
      const isMono = this.activeColorMode === "monochrome";

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      const bands = isMono
        ? [
            { yFrac: 0.28, amp: 52, freq: 2.2, spd: 0.34, c0: "rgba(210,218,236,", c1: "rgba(155,165,190," },
            { yFrac: 0.56, amp: 68, freq: 1.7, spd: -0.26, c0: "rgba(185,195,220,", c1: "rgba(130,140,168," },
            { yFrac: 0.78, amp: 44, freq: 2.6, spd: 0.22, c0: "rgba(220,224,238,", c1: "rgba(160,170,195," },
          ]
        : [
            { yFrac: 0.26, amp: 56, freq: 2.1, spd: 0.36, c0: "rgba(86,214,196,", c1: "rgba(96,120,248," },
            { yFrac: 0.54, amp: 70, freq: 1.7, spd: -0.28, c0: "rgba(148,96,245,", c1: "rgba(68,176,240," },
            { yFrac: 0.78, amp: 46, freq: 2.5, spd: 0.24, c0: "rgba(204,104,228,", c1: "rgba(84,124,236," },
          ];

      for (let i = 0; i < bands.length; i++) {
        const b = bands[i];
        const baseY = height * b.yFrac + Math.sin(t * b.spd + i) * 26;
        const grad = ctx.createLinearGradient(0, baseY - 120, width, baseY + 120);
        const a0 = (0.085 * mult).toFixed(3);
        const a1 = (0.055 * mult).toFixed(3);
        grad.addColorStop(0, `${b.c0}0)`);
        grad.addColorStop(0.28, `${b.c0}${a0})`);
        grad.addColorStop(0.72, `${b.c1}${a1})`);
        grad.addColorStop(1, `${b.c1}0)`);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(0, baseY);
        const steps = 10;
        for (let s = 0; s <= steps; s++) {
          const sx = (s / steps) * width;
          const sy = baseY + Math.sin(t * b.spd * 1.6 + (s / steps) * Math.PI * b.freq + i * 1.4) * b.amp;
          ctx.lineTo(sx, sy);
        }
        for (let s = steps; s >= 0; s--) {
          const sx = (s / steps) * width;
          const sy = baseY + 115 + Math.cos(t * b.spd * 1.3 + (s / steps) * Math.PI * b.freq + i) * (b.amp * 0.7);
          ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fill();
      }

      // Soften interior behind framed portrait so portrait contrast stays deep obsidian.
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
      this._roundRectPath(ctx, frameX, frameY, frameW, frameH, 10);
      ctx.fill();
      ctx.restore();
    }

    _renderCinematicLightRays(ctx, tNow, fx, globalSpeed, width, height, frameX, frameY, frameW, frameH) {
      const t = tNow * globalSpeed * fx.speed;
      const mult = Math.min(1.8, fx.intensity);
      const isMono = this.activeColorMode === "monochrome";
      const srcX = frameX + frameW * (0.28 + 0.14 * Math.sin(t * 0.28));
      const srcY = -height * 0.08;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const rayCount = 5;
      for (let i = 0; i < rayCount; i++) {
        const sway = Math.sin(t * (0.32 + i * 0.07) + i * 1.3) * 0.09;
        const angle = 1.18 + (i - 2) * 0.17 + sway;
        const len = Math.max(width, height) * 1.25;
        const spread = 0.055 + (i % 2) * 0.025;
        const endX1 = srcX + Math.cos(angle - spread) * len;
        const endY1 = srcY + Math.sin(angle - spread) * len;
        const endX2 = srcX + Math.cos(angle + spread) * len;
        const endY2 = srcY + Math.sin(angle + spread) * len;

        const grad = ctx.createLinearGradient(srcX, srcY, (endX1 + endX2) * 0.5, (endY1 + endY2) * 0.5);
        const peakAlpha = (0.055 + (i % 2) * 0.02) * mult;
        const col = isMono ? "232, 236, 246" : i % 2 === 0 ? "255, 224, 168" : "152, 178, 255";
        grad.addColorStop(0, `rgba(${col}, ${(peakAlpha * 1.2).toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(${col}, ${(peakAlpha * 0.42).toFixed(3)})`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(srcX, srcY);
        ctx.lineTo(endX1, endY1);
        ctx.lineTo(endX2, endY2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    _renderEnergyOutline(ctx, tNow, fx, globalSpeed, originX, originY, gridW, gridH, alphaGate) {
      if (!this.contours || this.contours.length === 0) return;
      const t = tNow * globalSpeed * fx.speed;
      const mult = Math.min(1.8, fx.intensity) * alphaGate;
      const isMono = this.activeColorMode === "monochrome";
      const count = Math.min(16, this.contours.length);

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      for (let i = 0; i < count; i++) {
        const path = this.contours[i];
        if (!path || path.length < 4) continue;
        const headU = (t * (0.24 + (i % 4) * 0.05) + i * 0.17) % 1.25;
        const span = 0.28;
        const u0 = Math.max(0, headU - span);
        const u1 = Math.min(1, headU);
        if (u1 <= u0 + 0.02) continue;

        const steps = 10;
        const alpha = Math.min(0.45, 0.22 * mult);
        ctx.strokeStyle = isMono
          ? `rgba(228, 234, 246, ${alpha.toFixed(3)})`
          : i % 2 === 0
            ? `rgba(128, 176, 255, ${alpha.toFixed(3)})`
            : `rgba(255, 206, 128, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.45;
        ctx.shadowColor = isMono ? "rgba(220,230,255,0.5)" : "rgba(138,168,255,0.55)";
        ctx.shadowBlur = 7;
        ctx.beginPath();
        for (let s = 0; s <= steps; s++) {
          const u = u0 + ((u1 - u0) * s) / steps;
          const pt = this._sampleContourPoint(path, u, i % 2 === 1);
          const px = originX + pt[0] * gridW;
          const py = originY + pt[1] * gridH;
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    _renderLiquidLight(faceCtx, tNow, fx, globalSpeed, originX, originY, gridW, gridH) {
      const t = tNow * globalSpeed * fx.speed;
      const mult = Math.min(1.6, fx.intensity);
      const isMono = this.activeColorMode === "monochrome";
      const rMain = Math.max(gridW, gridH) * 0.44;

      faceCtx.save();
      faceCtx.globalCompositeOperation = "source-atop";

      const lobes = isMono
        ? [
            { x: 0.5 + 0.30 * Math.sin(t * 0.85), y: 0.46 + 0.24 * Math.cos(t * 0.65), col: "245, 248, 255", a: 0.24 },
            { x: 0.5 - 0.28 * Math.cos(t * 0.72), y: 0.52 + 0.22 * Math.sin(t * 0.92), col: "180, 194, 224", a: 0.18 },
          ]
        : [
            { x: 0.5 + 0.32 * Math.sin(t * 0.85), y: 0.44 + 0.24 * Math.cos(t * 0.62), col: "120, 212, 255", a: 0.24 },
            { x: 0.5 - 0.30 * Math.cos(t * 0.72), y: 0.50 + 0.26 * Math.sin(t * 0.88), col: "228, 128, 255", a: 0.22 },
            { x: 0.5 + 0.24 * Math.sin(t * 1.12 + 2.1), y: 0.38 + 0.22 * Math.cos(t * 0.95), col: "255, 206, 128", a: 0.20 },
          ];

      for (const l of lobes) {
        const lx = originX + gridW * l.x;
        const ly = originY + gridH * l.y;
        const g = faceCtx.createRadialGradient(lx, ly, 0, lx, ly, rMain);
        g.addColorStop(0, `rgba(${l.col}, ${Math.min(0.42, l.a * mult).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(${l.col}, ${Math.min(0.18, l.a * 0.35 * mult).toFixed(3)})`);
        g.addColorStop(1, "rgba(0, 0, 0, 0)");
        faceCtx.fillStyle = g;
        faceCtx.fillRect(originX, originY, gridW, gridH);
      }
      faceCtx.restore();
    }

    _renderOrbitalMagic(ctx, tNow, fx, globalSpeed, originX, originY, gridW, gridH, alphaGate) {
      if (this.orbitalWisps.length === 0) return;
      const t = tNow * globalSpeed * fx.speed;
      const mult = Math.min(1.8, fx.intensity) * alphaGate;
      const isMono = this.activeColorMode === "monochrome";
      const cx = originX + gridW * 0.5;
      const cy = originY + gridH * 0.48;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";

      for (const w of this.orbitalWisps) {
        const aHead = w.angle + t * w.speed;
        const rx = gridW * w.radiusMul * (0.96 + 0.04 * Math.sin(t * 1.3 + w.phase));
        const ry = gridH * w.radiusMul * (0.98 + 0.04 * Math.cos(t * 1.1 + w.phase));
        const hx = cx + Math.cos(aHead) * rx;
        const hy = cy + Math.sin(aHead) * ry;
        const tx = cx + Math.cos(aHead - w.arcSpan * Math.sign(w.speed)) * rx;
        const ty = cy + Math.sin(aHead - w.arcSpan * Math.sign(w.speed)) * ry;
        const mx = cx + Math.cos(aHead - w.arcSpan * 0.5 * Math.sign(w.speed)) * rx * 1.04;
        const my = cy + Math.sin(aHead - w.arcSpan * 0.5 * Math.sign(w.speed)) * ry * 1.04;

        const col = isMono
          ? "228, 232, 245"
          : w.hueIdx === 0
            ? "255, 214, 126"
            : w.hueIdx === 1
              ? "142, 178, 255"
              : "194, 138, 255";

        const alpha = Math.min(0.62, (0.28 + 0.14 * Math.sin(t * 2.5 + w.phase)) * mult);
        const grad = ctx.createLinearGradient(tx, ty, hx, hy);
        grad.addColorStop(0, `rgba(${col}, 0)`);
        grad.addColorStop(1, `rgba(${col}, ${alpha.toFixed(3)})`);

        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.quadraticCurveTo(mx, my, hx, hy);
        ctx.stroke();

        ctx.fillStyle = `rgba(${col}, ${Math.min(0.85, alpha * 1.5).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(hx, hy, w.dotSize, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    _renderDigitalGlitch(faceCtx, now, dtSec, fx, globalSpeed, originX, originY, gridW, gridH, cellW, cellH, fontSpec) {
      const st = this.glitchState;
      const gSpeed = globalSpeed * fx.speed;
      const mult = Math.min(2.0, fx.intensity);
      st.timer -= dtSec * gSpeed;
      if (st.timer <= 0) {
        st.burstEnd = now + 90 + Math.random() * 110;
        st.timer = Math.max(0.35, (1.6 - 0.55 * Math.min(1.6, mult)) + Math.random() * 1.4);
        for (let k = 0; k < 3; k++) {
          st.rows[k] = originY + (0.12 + Math.random() * 0.76) * gridH;
          st.shifts[k] = (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 14) * mult;
        }
      }
      if (now > st.burstEnd) return;

      const isMono = this.activeColorMode === "monochrome";
      const dpr = this.layout.dpr || 1;
      const sliceCount = mult > 1.25 ? 3 : 2;

      faceCtx.save();
      for (let k = 0; k < sliceCount; k++) {
        const sy = st.rows[k];
        const sh = Math.max(3, cellH * (1.1 + (k % 2) * 0.7));
        const dx = st.shifts[k];
        faceCtx.drawImage(
          this.staticBuffer,
          originX * dpr,
          sy * dpr,
          gridW * dpr,
          sh * dpr,
          originX + dx,
          sy,
          gridW,
          sh
        );

        // Sprinkle 4 crisp chromatic glitch glyphs inside the shifted scan band.
        faceCtx.font = fontSpec;
        faceCtx.textAlign = "center";
        faceCtx.textBaseline = "middle";
        for (let g = 0; g < 4; g++) {
          const gx = originX + (0.15 + Math.random() * 0.70) * gridW;
          const ch = GLITCH_GLYPHS[(Math.floor(now * 0.1 + k * 7 + g * 3)) % GLITCH_GLYPHS.length];
          faceCtx.fillStyle = isMono
            ? "rgba(245, 248, 255, 0.75)"
            : g % 2 === 0
              ? "rgba(88, 240, 255, 0.72)"
              : "rgba(255, 92, 196, 0.68)";
          faceCtx.fillText(ch, gx, sy + sh * 0.5);
        }
      }
      faceCtx.restore();
    }

    _renderStudioEmbers(ctx, dtSec, tNow, fx, globalSpeed, width, height, originX, originY, gridW, gridH, alphaGate) {
      if (this.studioEmbers.length === 0) return;
      const isMono = this.activeColorMode === "monochrome";
      const mult = Math.min(1.8, fx.intensity) * alphaGate;
      const spd = globalSpeed * fx.speed;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const e of this.studioEmbers) {
        e.ny += e.vy * dtSec * spd;
        e.nx += (e.vx + Math.sin(tNow * e.swayFreq + e.phase) * e.swayAmp) * dtSec * spd;
        if (e.ny < -0.04) {
          e.ny = 1.04;
          e.nx = Math.random();
        }
        if (e.nx < -0.03) e.nx = 1.03;
        if (e.nx > 1.03) e.nx = -0.03;

        const px = e.nx * width + this.pointer.depthX * 0.9;
        const py = e.ny * height + this.pointer.depthY * 0.9;
        const inFaceCore =
          px > originX + gridW * 0.25 &&
          px < originX + gridW * 0.75 &&
          py > originY + gridH * 0.18 &&
          py < originY + gridH * 0.78;
        const flicker = 0.55 + 0.45 * Math.sin(tNow * 4.5 + e.phase);
        ctx.globalAlpha = Math.min(0.95, e.alpha * flicker * mult * (inFaceCore ? 0.25 : 0.85));
        const sprite = !isMono ? this.spriteGold : this.spriteWarm;
        const sz = e.size * (0.85 + 0.25 * flicker);
        ctx.drawImage(sprite, px - sz * 0.5, py - sz * 0.5, sz, sz);
      }
      ctx.restore();
    }
  }

  global.AsciiPortraitAnimator = AsciiPortraitAnimator;
})(window);
