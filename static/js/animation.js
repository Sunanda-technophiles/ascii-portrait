/**
 * AsciiPortraitAnimator
 * High-FPS HiDPI HTML5 Canvas renderer & cinematic animator for ASCII portraits.
 */
(function (global) {
  "use strict";

  const PARTICLE_GLYPHS = ["·", "+", ":", "*", "0", "1", "-", "."];
  const SCRAMBLE_GLYPHS = "@#%&*+=-:.";

  class AsciiPortraitAnimator {
    constructor(canvas, config = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: false });

      this.faceBuffer = document.createElement("canvas");
      this.faceCtx = this.faceBuffer.getContext("2d");
      this.glowBuffer = document.createElement("canvas");
      this.glowCtx = this.glowBuffer.getContext("2d");

      this.config = Object.assign(
        {
          speed: 1.0,
          reveal_style: "radial",
          glow_intensity: 0.75,
          scanline: true,
          particles: true,
          shimmer: true,
        },
        config
      );

      this.portrait = null;
      this.cells = [];
      this.particles = [];
      this.shimmerMap = new Map();

      this.startTime = performance.now();
      this.lastFrameTime = this.startTime;
      this.revealElapsed = 0;
      this.revealDurationMs = 2600;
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
      };

      this._onResize = this.resize.bind(this);
      window.addEventListener("resize", this._onResize);
      this.resize();
      this._initParticles();
      this._startLoop();
    }

    updateConfig(partial) {
      const prevStyle = this.config.reveal_style;
      Object.assign(this.config, partial || {});
      if (partial && partial.reveal_style && partial.reveal_style !== prevStyle) {
        this.replay();
      }
    }

    setPortrait(portraitData, preserveProgress = false) {
      this.portrait = portraitData;
      this._buildCellList();
      this.resize();
      if (!preserveProgress) {
        this.replay();
      } else {
        this.revealElapsed = this.revealDurationMs * 2;
      }
    }

    replay() {
      this.revealElapsed = 0;
      this.startTime = performance.now();
      this.shimmerMap.clear();
    }

    destroy() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      window.removeEventListener("resize", this._onResize);
    }

    _buildCellList() {
      this.cells = [];
      if (!this.portrait || !this.portrait.lines) return;

      const { rows, columns, lines, intensities, delays, edges } = this.portrait;
      for (let y = 0; y < rows; y++) {
        const line = lines[y] || "";
        const rowInt = intensities[y] || [];
        const rowDelay = (delays && delays[y]) || [];
        const rowEdge = (edges && edges[y]) || [];

        for (let x = 0; x < columns; x++) {
          const ch = line[x] || " ";
          if (ch === " ") continue;
          const lum = rowInt[x] ?? 0;
          if (lum <= 0) continue;

          const delay = rowDelay[x] ?? 0;
          const edge = rowEdge[x] ?? 0;
          const seed = (((x * 374761393 + y * 668265263) >>> 0) % 1000) / 1000;
          this.cells.push({ x, y, ch, lum, delay, edge, seed });
        }
      }
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width || window.innerWidth));
      const height = Math.max(240, Math.floor(rect.height || window.innerHeight));
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      this.canvas.width = Math.floor(width * dpr);
      this.canvas.height = Math.floor(height * dpr);

      this.faceBuffer.width = this.canvas.width;
      this.faceBuffer.height = this.canvas.height;

      this.glowBuffer.width = Math.max(120, Math.floor(width * 0.35));
      this.glowBuffer.height = Math.max(100, Math.floor(height * 0.35));

      this.layout.width = width;
      this.layout.height = height;
      this.layout.dpr = dpr;

      if (this.portrait) {
        const cols = this.portrait.columns || 160;
        const rows = this.portrait.rows || 90;
        const charAspect = 0.56;

        const maxGridW = width * 0.92;
        const maxGridH = height * 0.90;

        const cellWByWidth = maxGridW / cols;
        const cellWByHeight = (maxGridH / rows) * charAspect;
        const cellW = Math.max(2.6, Math.min(cellWByWidth, cellWByHeight));
        const cellH = cellW / charAspect;

        const gridW = cols * cellW;
        const gridH = rows * cellH;

        this.layout.cellW = cellW;
        this.layout.cellH = cellH;
        this.layout.fontSize = Math.max(4.2, cellH * 0.96);
        this.layout.gridW = gridW;
        this.layout.gridH = gridH;
        this.layout.originX = (width - gridW) * 0.5;
        this.layout.originY = (height - gridH) * 0.5;
      }
    }

    _initParticles() {
      const count = 48;
      this.particles = [];
      for (let i = 0; i < count; i++) {
        this.particles.push({
          nx: Math.random(),
          ny: Math.random(),
          vx: (Math.random() - 0.5) * 0.008,
          vy: -0.006 - Math.random() * 0.014,
          alpha: 0.08 + Math.random() * 0.24,
          size: 9 + Math.floor(Math.random() * 5),
          glyph: PARTICLE_GLYPHS[i % PARTICLE_GLYPHS.length],
          phase: Math.random() * Math.PI * 2,
        });
      }
    }

    _startLoop() {
      const tick = (now) => {
        const dtMs = Math.min(80, Math.max(1, now - this.lastFrameTime));
        this.lastFrameTime = now;
        this._renderFrame(now, dtMs);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    _renderFrame(now, dtMs) {
      const { ctx, faceCtx, glowCtx, layout, config } = this;
      const { width, height, dpr, cellW, cellH, fontSize, originX, originY, gridW, gridH } = layout;

      const speed = Math.max(0.2, Math.min(3.0, Number(config.speed) || 1.0));
      this.revealElapsed += dtMs * speed;

      const totalRevealTime = config.reveal_style === "instant" ? 1 : this.revealDurationMs;
      const globalProgress = Math.min(1.35, this.revealElapsed / totalRevealTime);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);

      faceCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      faceCtx.clearRect(0, 0, width, height);

      if (!this.portrait || this.cells.length === 0) {
        return;
      }

      if (config.shimmer && globalProgress >= 0.85) {
        if (Math.random() < 0.28 * speed) {
          const idx = Math.floor(Math.random() * this.cells.length);
          const candidate = this.cells[idx];
          if (candidate && candidate.lum > 45 && candidate.lum < 215) {
            this.shimmerMap.set(idx, now + 220);
          }
        }
        for (const [k, exp] of this.shimmerMap.entries()) {
          if (exp <= now) this.shimmerMap.delete(k);
        }
      } else if (this.shimmerMap.size > 0) {
        this.shimmerMap.clear();
      }

      const scanCycle = ((now * 0.00013 * speed) % 1.35) - 0.15;
      const scanY = originY + scanCycle * gridH;
      const scanBandPx = Math.max(22, gridH * 0.065);

      faceCtx.font = `${fontSize.toFixed(2)}px "DejaVu Sans Mono", "Courier New", monospace`;
      faceCtx.textAlign = "center";
      faceCtx.textBaseline = "middle";

      const BUCKETS = 24;
      const buckets = Array.from({ length: BUCKETS }, () => []);
      const breath = 0.96 + 0.04 * Math.sin(now * 0.0016 * speed);

      for (let i = 0; i < this.cells.length; i++) {
        const cell = this.cells[i];
        let charToDraw = cell.ch;
        let lum = cell.lum;

        if (config.reveal_style !== "instant") {
          const localT = (globalProgress - cell.delay) / 0.22;
          if (localT <= 0) continue;

          if (localT < 1.0) {
            if (localT < 0.45) {
              const sIdx = Math.floor((cell.seed * 17 + now * 0.035) % SCRAMBLE_GLYPHS.length);
              charToDraw = SCRAMBLE_GLYPHS[sIdx];
            }
            const flash = Math.sin(localT * Math.PI) * 70;
            lum = Math.min(255, lum * localT + flash);
          }
        }

        const py = originY + (cell.y + 0.5) * cellH;
        if (config.scanline && scanCycle >= -0.08 && scanCycle <= 1.08) {
          const dy = Math.abs(py - scanY);
          if (dy < scanBandPx) {
            const boost = (1 - dy / scanBandPx) * 48;
            lum = Math.min(255, lum + boost);
          }
        }

        lum *= breath;
        if (this.shimmerMap.has(i)) {
          lum = Math.min(255, lum + 55);
          if (cell.lum < 120) {
            charToDraw = cell.seed > 0.5 ? "+" : "*";
          }
        }

        const bucketIdx = Math.min(
          BUCKETS - 1,
          Math.max(0, Math.floor((lum / 255) * (BUCKETS - 1)))
        );
        const px = originX + (cell.x + 0.5) * cellW;
        buckets[bucketIdx].push(charToDraw, px, py);
      }

      for (let b = 0; b < BUCKETS; b++) {
        const list = buckets[b];
        if (list.length === 0) continue;
        const v = Math.round((b / (BUCKETS - 1)) * 255);
        faceCtx.fillStyle = `rgb(${v},${v},${v})`;
        for (let k = 0; k < list.length; k += 3) {
          faceCtx.fillText(list[k], list[k + 1], list[k + 2]);
        }
      }

      if (config.particles) {
        this._renderParticles(ctx, now, dtMs, speed, width, height, originX, originY, gridW, gridH);
      }

      ctx.drawImage(this.faceBuffer, 0, 0, width, height);

      const glowStrength = Number(config.glow_intensity) || 0;
      if (glowStrength > 0.02) {
        const gw = this.glowBuffer.width;
        const gh = this.glowBuffer.height;
        glowCtx.clearRect(0, 0, gw, gh);
        glowCtx.drawImage(this.faceBuffer, 0, 0, gw, gh);

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = Math.min(0.75, 0.36 * glowStrength);
        ctx.filter = "blur(8px)";
        ctx.drawImage(this.glowBuffer, 0, 0, width, height);
        ctx.restore();
      }

      if (config.scanline && scanCycle >= 0 && scanCycle <= 1.02) {
        ctx.save();
        const grad = ctx.createLinearGradient(0, scanY - 18, 0, scanY + 18);
        grad.addColorStop(0, "rgba(255, 255, 255, 0)");
        grad.addColorStop(0.5, "rgba(255, 255, 255, 0.09)");
        grad.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(originX, scanY - 18, gridW, 36);

        ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(originX, scanY);
        ctx.lineTo(originX + gridW, scanY);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      const vig = ctx.createRadialGradient(
        width * 0.5,
        height * 0.48,
        Math.min(gridW, gridH) * 0.34,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72
      );
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(0,0,0,0.45)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    _renderParticles(ctx, now, dtMs, speed, width, height, originX, originY, gridW, gridH) {
      const dtSec = (dtMs / 1000) * speed;
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (const p of this.particles) {
        p.nx += p.vx * dtSec;
        p.ny += p.vy * dtSec;
        if (p.ny < -0.02) {
          p.ny = 1.02;
          p.nx = Math.random();
        }
        if (p.nx < -0.02) p.nx = 1.02;
        if (p.nx > 1.02) p.nx = -0.02;

        const px = p.nx * width;
        const py = p.ny * height;

        const inCoreFace =
          px > originX + gridW * 0.22 &&
          px < originX + gridW * 0.78 &&
          py > originY + gridH * 0.14 &&
          py < originY + gridH * 0.78;

        const pulse = 0.6 + 0.4 * Math.sin(now * 0.002 + p.phase);
        const alpha = p.alpha * pulse * (inCoreFace ? 0.22 : 1.0);

        ctx.font = `${p.size}px "DejaVu Sans Mono", "Courier New", monospace`;
        ctx.fillStyle = `rgba(220, 220, 220, ${alpha.toFixed(3)})`;
        ctx.fillText(p.glyph, px, py);
      }
      ctx.restore();
    }
  }

  global.AsciiPortraitAnimator = AsciiPortraitAnimator;
})(window);
