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
  const PARTICLE_GLYPHS = ["✦", "✧", "·", "*"];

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

      this.config = Object.assign(
        {
          speed: 1.0,
          animation_mode: "radial_astral",
          bloom_intensity: 0.85,
          scanline: true,
          particles: true,
          shimmer: true,
          cursor_magicka: true,
        },
        config
      );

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
      this.rowRanges = [];

      this.springPos = new Float32Array(0);
      this.springVel = new Float32Array(0);
      this.hasSpringMotion = false;
      this.allSettled = false;
      this.settledCount = 0;

      this._colorBatches = new Map();
      this._rgbStringCache = new Map();
      this._activeIndices = [];

      this.particles = [];
      this.shimmerMap = new Map();

      this.pointer = {
        x: -9999,
        y: -9999,
        nx: 0.5,
        ny: 0.5,
        active: false,
        strength: 0,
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
      Object.assign(this.config, partial || {});
      if (partial && partial.animation_mode && partial.animation_mode !== prevMode) {
        if (partial.animation_mode !== "cursor_magicka") {
          this.replay();
        }
      }
    }

    setPortrait(portraitData, preserveProgress = false) {
      this.portrait = portraitData;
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
      if (!preserveProgress) {
        this.replay();
      } else {
        this.revealElapsed = this.revealDurationMs * 2;
        this.allSettled = true;
        this.settledCount = this.cellCount;
        this.cellSettled.fill(1);
        this.settledCtx.setTransform(this.layout.dpr, 0, 0, this.layout.dpr, 0, 0);
        this.settledCtx.clearRect(0, 0, this.layout.width, this.layout.height);
        this.settledCtx.drawImage(this.staticBuffer, 0, 0, this.layout.width, this.layout.height);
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
      this.rowRanges = new Array(rows);

      let idx = 0;
      for (let y = 0; y < rows; y++) {
        const rowStart = idx;
        const line = lines[y] || "";
        const rowInt = intensities[y] || [];
        const rowCol = (colors && colors[y]) || null;
        const rowDelay = (delays && delays[y]) || [];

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

      this.layout.width = width;
      this.layout.height = height;
      this.layout.dpr = dpr;

      if (this.portrait) {
        const cols = this.portrait.columns || 180;
        const rows = this.portrait.rows || 112;
        const charAspect = 0.62;

        const maxGridW = width * 0.92;
        const maxGridH = height * 0.90;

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

        this._bakeStaticPortrait();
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
      const count = 78;
      this.particles = [];
      for (let i = 0; i < count; i++) {
        const layer = i % 3;
        const depthScale = layer === 0 ? 0.55 : layer === 1 ? 1.0 : 1.55;
        this.particles.push({
          layer,
          depthScale,
          nx: Math.random(),
          ny: Math.random(),
          vx: (Math.random() - 0.5) * 0.006 * depthScale,
          vy: (-0.008 - Math.random() * 0.016) * depthScale,
          swayAmp: (0.003 + Math.random() * 0.008) * depthScale,
          swayFreq: 0.7 + Math.random() * 1.4,
          alpha: (layer === 0 ? 0.14 : layer === 1 ? 0.28 : 0.44) * (0.65 + Math.random() * 0.35),
          size: layer === 0 ? 8 : layer === 1 ? 11 : 15,
          glyph: PARTICLE_GLYPHS[(i + layer) % PARTICLE_GLYPHS.length],
          phase: Math.random() * Math.PI * 2,
          sampleIdx: i,
        });
      }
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

      const mode = config.animation_mode || "radial_astral";
      const totalRevealTime = mode === "instant" ? 1 : this.revealDurationMs;
      const globalProgress = Math.min(1.4, this.revealElapsed / totalRevealTime);

      const targetStrength =
        pointer.active && (config.cursor_magicka || mode === "cursor_magicka") ? 1.0 : 0.0;
      pointer.strength += (targetStrength - pointer.strength) * Math.min(1, dtSec * 10);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);

      faceCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      faceCtx.clearRect(0, 0, width, height);

      if (!this.portrait || cellCount === 0) {
        return;
      }

      // 1. Update subtle shimmer map on midtone cells after reveal settles.
      if (config.shimmer && globalProgress >= 0.85) {
        if (Math.random() < 0.34 * speed) {
          const idx = Math.floor(Math.random() * cellCount);
          const lum = this.cellLum[idx];
          if (lum > 45 && lum < 215) {
            this.shimmerMap.set(idx, now + 260);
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
          const r = Math.min(255, Math.max(0, (this.cellR[i] * lumScale) | 0));
          const g = Math.min(255, Math.max(0, (this.cellG[i] * lumScale) | 0));
          const b = Math.min(255, Math.max(0, (this.cellB[i] * lumScale) | 0));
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

      // 4. Narrow-band row-only Scanline highlight (draws only ~10 rows instead of entire grid).
      const scanCycle = ((now * 0.00013 * speed) % 1.35) - 0.15;
      const scanY = originY + scanCycle * gridH;
      const scanBandPx = Math.max(22, gridH * 0.065);
      if (config.scanline && scanCycle >= -0.08 && scanCycle <= 1.08 && this.allSettled) {
        const startRow = Math.max(0, Math.floor((scanY - scanBandPx - originY) / cellH));
        const endRow = Math.min(rows - 1, Math.ceil((scanY + scanBandPx - originY) / cellH));
        this._clearBatches();
        for (let row = startRow; row <= endRow; row++) {
          const range = this.rowRanges[row];
          if (!range) continue;
          const py = originY + (row + 0.5) * cellH;
          const dy = Math.abs(py - scanY);
          if (dy >= scanBandPx) continue;
          const boost = 1.0 + (1 - dy / scanBandPx) * 0.24;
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

      // 5. Differential living-code shimmer cells (only ~15-35 active cells).
      if (this.shimmerMap.size > 0 && this.allSettled) {
        const padW = cellW * 1.15;
        const padH = cellH * 1.15;
        this._clearBatches();
        for (const i of this.shimmerMap.keys()) {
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
          const r = Math.min(255, (this.cellR[i] * 1.24) | 0);
          const g = Math.min(255, (this.cellG[i] * 1.24) | 0);
          const b = Math.min(255, (this.cellB[i] * 1.24) | 0);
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

      // 7. Far parallax stardust layer behind portrait.
      if (config.particles) {
        this._renderParticleLayer(
          ctx, now, dtSec, speed, width, height, originX, originY, gridW, gridH, 0, mode === "stardust_embers"
        );
      }

      // 8. Composite crisp foreground true-color ASCII characters with gentle breathing.
      ctx.save();
      ctx.globalAlpha = breath;
      ctx.drawImage(this.faceBuffer, 0, 0, width, height);
      ctx.restore();

      // 9. Hardware-accelerated 1/4-res True-Color Optical Bloom pass.
      const bloomStrength = Number(config.bloom_intensity) || 0;
      if (bloomStrength > 0.02) {
        const gw = this.glowBuffer.width;
        const gh = this.glowBuffer.height;
        glowCtx.clearRect(0, 0, gw, gh);
        glowCtx.drawImage(this.faceBuffer, 0, 0, gw, gh);

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = Math.min(0.88, 0.44 * bloomStrength);
        ctx.filter = "blur(8px)";
        ctx.drawImage(this.glowBuffer, 0, 0, width, height);

        if (bloomStrength > 0.45) {
          ctx.globalAlpha = Math.min(0.45, 0.22 * bloomStrength);
          ctx.filter = "blur(20px)";
          ctx.drawImage(this.glowBuffer, 0, 0, width, height);
        }
        ctx.restore();
      }

      // 10. Cursor Magicka lantern halo.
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

      // 11. Hairline cinematic scanline beam.
      if (config.scanline && scanCycle >= 0 && scanCycle <= 1.02) {
        const hi = this.paletteSamples[0] || [255, 255, 255];
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const grad = ctx.createLinearGradient(0, scanY - 18, 0, scanY + 18);
        grad.addColorStop(0, "rgba(0, 0, 0, 0)");
        grad.addColorStop(0.5, `rgba(${hi[0]}, ${hi[1]}, ${hi[2]}, 0.08)`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(originX, scanY - 18, gridW, 36);

        ctx.strokeStyle = `rgba(${hi[0]}, ${hi[1]}, ${hi[2]}, 0.13)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(originX, scanY);
        ctx.lineTo(originX + gridW, scanY);
        ctx.stroke();
        ctx.restore();
      }

      // 12. Mid & near stardust motes.
      if (config.particles) {
        this._renderParticleLayer(
          ctx, now, dtSec, speed, width, height, originX, originY, gridW, gridH, 1, mode === "stardust_embers"
        );
        this._renderParticleLayer(
          ctx, now, dtSec, speed, width, height, originX, originY, gridW, gridH, 2, mode === "stardust_embers"
        );
      }

      // Subtle outer obsidian vignette.
      ctx.save();
      const vig = ctx.createRadialGradient(
        width * 0.5,
        height * 0.48,
        Math.min(gridW, gridH) * 0.34,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.74
      );
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(0,0,0,0.46)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    _renderParticleLayer(ctx, now, dtSec, speed, width, height, originX, originY, gridW, gridH, targetLayer, richMode) {
      const samples = this.paletteSamples;
      const pointerOffsetX = (this.pointer.nx - 0.5) * 18;
      const pointerOffsetY = (this.pointer.ny - 0.5) * 12;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (const p of this.particles) {
        if (p.layer !== targetLayer) continue;

        const mult = richMode ? 1.35 : 1.0;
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

        const inCoreFace =
          px > originX + gridW * 0.24 &&
          px < originX + gridW * 0.76 &&
          py > originY + gridH * 0.16 &&
          py < originY + gridH * 0.76;

        const pulse = 0.55 + 0.45 * Math.sin(now * 0.0024 + p.phase);
        const alpha = Math.min(0.75, p.alpha * pulse * (richMode ? 1.3 : 1.0) * (inCoreFace ? 0.2 : 1.0));
        const rgb = samples[p.sampleIdx % samples.length] || [235, 235, 235];

        ctx.font = `${p.size}px "DejaVu Sans Mono", "Courier New", monospace`;
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
        ctx.fillText(p.glyph, px, py);
      }

      ctx.restore();
    }
  }

  global.AsciiPortraitAnimator = AsciiPortraitAnimator;
})(window);
