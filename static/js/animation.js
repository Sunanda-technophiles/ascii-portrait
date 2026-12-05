/**
 * AsciiPortraitAnimator
 * 60 FPS HiDPI HTML5 Canvas engine with 256-step Fantasy Color LUTs,
 * 1/4-res hardware optical bloom, Arcane Rune Decode, Radial Astral Pulse,
 * Interactive Cursor Magicka spring physics, and multi-layer Stardust/Ember motes.
 */
(function (global) {
  "use strict";

  const ARCANE_RUNES = ["ᚠ", "ᚢ", "ᚦ", "ᚨ", "ᚱ", "ᚲ", "ᚷ", "ᚹ", "✦", "✧", "⋆"];
  const STANDARD_SCRAMBLE = "@#%&*+=-:.";
  const PARTICLE_GLYPHS = ["✦", "✧", "·", "*"];

  function buildFallbackSilverLut() {
    const lut = new Array(256);
    for (let i = 0; i < 256; i++) {
      lut[i] = [i, i, i];
    }
    return lut;
  }

  class AsciiPortraitAnimator {
    constructor(canvas, config = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: false });

      this.faceBuffer = document.createElement("canvas");
      this.faceCtx = this.faceBuffer.getContext("2d");
      // 1/4-resolution offscreen buffer for hardware-accelerated optical bloom.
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
      this.lut = buildFallbackSilverLut();
      this.cells = [];
      // Flat typed arrays for zero-GC 60 FPS spring physics (ox, oy, vx, vy)
      this.springPos = new Float32Array(0);
      this.springVel = new Float32Array(0);
      this.hasSpringMotion = false;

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
      this.lut =
        portraitData && Array.isArray(portraitData.lut) && portraitData.lut.length === 256
          ? portraitData.lut
          : buildFallbackSilverLut();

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
      this.canvas.removeEventListener("pointermove", this._onPointerMove);
      this.canvas.removeEventListener("pointerleave", this._onPointerLeave);
    }

    _buildCellList() {
      this.cells = [];
      if (!this.portrait || !this.portrait.lines) return;

      const { rows, columns, lines, intensities, delays, edges } = this.portrait;
      const cx = columns * 0.5;
      const cy = rows * 0.44;
      const maxR = Math.hypot(Math.max(cx, columns - cx), Math.max(cy, rows - cy)) || 1;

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
          const radialNorm = Math.hypot(x - cx, (y - cy) * 1.2) / maxR;
          this.cells.push({ x, y, ch, lum, delay, edge, seed, radialNorm });
        }
      }

      this.springPos = new Float32Array(this.cells.length * 2);
      this.springVel = new Float32Array(this.cells.length * 2);
      this.hasSpringMotion = false;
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

      // Strict 1/4-resolution bloom canvas for fast optical glow.
      this.glowBuffer.width = Math.max(100, Math.floor(width * 0.25));
      this.glowBuffer.height = Math.max(80, Math.floor(height * 0.25));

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
      const count = 78;
      this.particles = [];
      for (let i = 0; i < count; i++) {
        // 3 depth parallax layers: 0 (far), 1 (mid), 2 (near)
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
          lutIdx: Math.min(255, 130 + ((i * 23) % 120)),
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

    _renderFrame(now, dtMs) {
      const { ctx, faceCtx, glowCtx, layout, config, pointer, lut } = this;
      const { width, height, dpr, cellW, cellH, fontSize, originX, originY, gridW, gridH } = layout;

      const speed = Math.max(0.2, Math.min(3.0, Number(config.speed) || 1.0));
      const dtSec = dtMs / 1000;
      this.revealElapsed += dtMs * speed;

      const mode = config.animation_mode || "radial_astral";
      const totalRevealTime = mode === "instant" ? 1 : this.revealDurationMs;
      const globalProgress = Math.min(1.35, this.revealElapsed / totalRevealTime);

      // Smoothly ramp pointer lantern strength in/out.
      const targetStrength = pointer.active && (config.cursor_magicka || mode === "cursor_magicka") ? 1.0 : 0.0;
      pointer.strength += (targetStrength - pointer.strength) * Math.min(1, dtSec * 10);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);

      faceCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      faceCtx.clearRect(0, 0, width, height);

      if (!this.portrait || this.cells.length === 0) {
        return;
      }

      // Gentle ambient shimmer / arcane rune flicker on midtone cells.
      if (config.shimmer && globalProgress >= 0.85) {
        if (Math.random() < 0.34 * speed) {
          const idx = Math.floor(Math.random() * this.cells.length);
          const candidate = this.cells[idx];
          if (candidate && candidate.lum > 45 && candidate.lum < 215) {
            this.shimmerMap.set(idx, now + 260);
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

      // Radial Astral Pulse wave state
      const isAstralPulse = mode === "radial_astral";
      const pulsePhase = now * 0.0022 * speed;

      // Cursor Magicka / Lantern parameters
      const lanternActive = pointer.strength > 0.02;
      const isMagickaMode = mode === "cursor_magicka";
      const lanternRadius = Math.max(65, Math.min(gridW, gridH) * (isMagickaMode ? 0.22 : 0.16));
      const lanternRadiusSq = lanternRadius * lanternRadius;
      const springForce = isMagickaMode ? 15.0 : 10.5;
      const springStiffness = 28.0;
      const springDamping = 7.2;
      const runSpringStep = lanternActive || this.hasSpringMotion;
      let anyMotion = false;

      faceCtx.font = `${fontSize.toFixed(2)}px "DejaVu Sans Mono", "Courier New", monospace`;
      faceCtx.textAlign = "center";
      faceCtx.textBaseline = "middle";

      const BUCKETS = 32;
      const buckets = Array.from({ length: BUCKETS }, () => []);
      const breath = 0.96 + 0.04 * Math.sin(now * 0.0016 * speed);

      const useRunes = mode === "arcane_rune";
      const scrambleSet = useRunes ? ARCANE_RUNES : STANDARD_SCRAMBLE;

      for (let i = 0; i < this.cells.length; i++) {
        const cell = this.cells[i];
        let charToDraw = cell.ch;
        let lum = cell.lum;

        if (mode !== "instant") {
          const localT = (globalProgress - cell.delay) / 0.26;
          if (localT <= 0) continue;

          if (localT < 1.0) {
            const runeThreshold = useRunes ? 0.78 : 0.42;
            if (localT < runeThreshold) {
              const rate = useRunes ? 0.022 : 0.035;
              const sIdx = Math.floor((cell.seed * 29 + now * rate) % scrambleSet.length);
              charToDraw = scrambleSet[sIdx];
            }
            const flash = Math.sin(localT * Math.PI) * (useRunes ? 85 : 65);
            lum = Math.min(255, lum * localT + flash);
          }
        }

        const basePx = originX + (cell.x + 0.5) * cellW;
        const basePy = originY + (cell.y + 0.5) * cellH;
        let drawX = basePx;
        let drawY = basePy;

        // Radial Astral Pulse: gentle outward expanding ethereal energy rings.
        if (isAstralPulse) {
          const wave = Math.sin(cell.radialNorm * 11.5 - pulsePhase);
          if (wave > 0.35) {
            const ringEnergy = ((wave - 0.35) / 0.65);
            lum = Math.min(255, lum + ringEnergy * ringEnergy * 42);
          }
        }

        // Scanline highlight sweep.
        if (config.scanline && scanCycle >= -0.08 && scanCycle <= 1.08) {
          const dy = Math.abs(basePy - scanY);
          if (dy < scanBandPx) {
            lum = Math.min(255, lum + (1 - dy / scanBandPx) * 44);
          }
        }

        // Interactive Cursor Lantern / Magicka spring physics + ignition.
        if (runSpringStep) {
          const ix = i * 2;
          const iy = ix + 1;
          let ox = this.springPos[ix];
          let oy = this.springPos[iy];
          let vx = this.springVel[ix];
          let vy = this.springVel[iy];

          if (lanternActive) {
            const dx = basePx - pointer.x;
            const dy = basePy - pointer.y;
            const dSq = dx * dx + dy * dy;
            if (dSq < lanternRadiusSq && dSq > 0.5) {
              const dist = Math.sqrt(dSq);
              const falloff = 1.0 - dist / lanternRadius;
              const smoothFalloff = falloff * falloff;
              const invDist = 1.0 / dist;

              // Gently push nearby glyphs outward with organic ripple impulse.
              const push = smoothFalloff * springForce * pointer.strength;
              vx += dx * invDist * push * dtSec * 12.0;
              vy += dy * invDist * push * dtSec * 12.0;

              // Ignite characters inside the cursor lantern aura.
              lum = Math.min(255, lum + smoothFalloff * (isMagickaMode ? 145 : 110) * pointer.strength);
              if (useRunes && smoothFalloff > 0.62) {
                const rIdx = Math.floor((cell.seed * 17 + now * 0.018) % ARCANE_RUNES.length);
                charToDraw = ARCANE_RUNES[rIdx];
              }
            }
          }

          // Hooke's law spring return to exact resting facial position.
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
          drawX += ox;
          drawY += oy;
        }

        lum *= breath;

        if (this.shimmerMap.has(i)) {
          lum = Math.min(255, lum + 54);
          if (useRunes && cell.lum < 130) {
            charToDraw = ARCANE_RUNES[Math.floor(cell.seed * ARCANE_RUNES.length)];
          } else if (cell.lum < 120) {
            charToDraw = cell.seed > 0.5 ? "✦" : "*";
          }
        }

        const bucketIdx = Math.min(
          BUCKETS - 1,
          Math.max(1, Math.floor((lum / 255) * (BUCKETS - 1)))
        );
        buckets[bucketIdx].push(charToDraw, drawX, drawY);
      }

      this.hasSpringMotion = anyMotion;

      // Render quantized 256-step fantasy LUT buckets onto offscreen face buffer.
      for (let b = 1; b < BUCKETS; b++) {
        const list = buckets[b];
        if (list.length === 0) continue;
        const lutIndex = Math.min(255, Math.max(1, Math.round((b / (BUCKETS - 1)) * 255)));
        const rgb = lut[lutIndex] || [255, 255, 255];
        faceCtx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        for (let k = 0; k < list.length; k += 3) {
          faceCtx.fillText(list[k], list[k + 1], list[k + 2]);
        }
      }

      // 1. Far parallax stardust layer behind portrait.
      if (config.particles) {
        this._renderParticleLayer(ctx, now, dtSec, speed, width, height, originX, originY, gridW, gridH, 0, mode === "stardust_embers");
      }

      // 2. Crisp foreground ASCII characters.
      ctx.drawImage(this.faceBuffer, 0, 0, width, height);

      // 3. Hardware-accelerated 1/4-res optical bloom pass.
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

      // 4. Cursor Magicka ambient lantern halo.
      if (lanternActive) {
        const hi = lut[235] || [255, 255, 255];
        const mid = lut[140] || [160, 160, 255];
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const halo = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, lanternRadius * 1.15);
        halo.addColorStop(0, `rgba(${hi[0]}, ${hi[1]}, ${hi[2]}, ${(0.22 * pointer.strength).toFixed(3)})`);
        halo.addColorStop(0.45, `rgba(${mid[0]}, ${mid[1]}, ${mid[2]}, ${(0.10 * pointer.strength).toFixed(3)})`);
        halo.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, lanternRadius * 1.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 5. Hairline cinematic scanline beam tinted subtly by active LUT highlight.
      if (config.scanline && scanCycle >= 0 && scanCycle <= 1.02) {
        const hi = lut[225] || [255, 255, 255];
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const grad = ctx.createLinearGradient(0, scanY - 18, 0, scanY + 18);
        grad.addColorStop(0, "rgba(0, 0, 0, 0)");
        grad.addColorStop(0.5, `rgba(${hi[0]}, ${hi[1]}, ${hi[2]}, 0.085)`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(originX, scanY - 18, gridW, 36);

        ctx.strokeStyle = `rgba(${hi[0]}, ${hi[1]}, ${hi[2]}, 0.14)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(originX, scanY);
        ctx.lineTo(originX + gridW, scanY);
        ctx.stroke();
        ctx.restore();
      }

      // 6. Mid & near stardust/ember parallax layers over scene.
      if (config.particles) {
        this._renderParticleLayer(ctx, now, dtSec, speed, width, height, originX, originY, gridW, gridH, 1, mode === "stardust_embers");
        this._renderParticleLayer(ctx, now, dtSec, speed, width, height, originX, originY, gridW, gridH, 2, mode === "stardust_embers");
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
      vig.addColorStop(1, "rgba(0,0,0,0.48)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    _renderParticleLayer(ctx, now, dtSec, speed, width, height, originX, originY, gridW, gridH, targetLayer, richMode) {
      const lut = this.lut;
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

        // Keep central facial landmarks unobstructed.
        const inCoreFace =
          px > originX + gridW * 0.24 &&
          px < originX + gridW * 0.76 &&
          py > originY + gridH * 0.16 &&
          py < originY + gridH * 0.76;

        const pulse = 0.55 + 0.45 * Math.sin(now * 0.0024 + p.phase);
        const alpha = Math.min(0.75, p.alpha * pulse * (richMode ? 1.3 : 1.0) * (inCoreFace ? 0.2 : 1.0));
        const rgb = lut[p.lutIdx] || [235, 235, 235];

        ctx.font = `${p.size}px "DejaVu Sans Mono", "Courier New", monospace`;
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
        ctx.fillText(p.glyph, px, py);
      }

      ctx.restore();
    }
  }

  global.AsciiPortraitAnimator = AsciiPortraitAnimator;
})(window);
