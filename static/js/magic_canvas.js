(function (global) {
  "use strict";

  const SPELL_TYPES = ["butterfly", "flower", "crystal", "comet", "firefly", "nova"];

  const SPELL_LABELS = {
    auto: "Prism Shuffle",
    butterfly: "Luminous Butterflies",
    flower: "Enchanted Blooms",
    crystal: "Arcane Crystals",
    comet: "Shooting Stars",
    firefly: "Wisp Constellation",
    nova: "Cosmic Mandala",
  };

  const PALETTES = [
    {
      name: "Celestial Gold",
      primary: "#ffd98e",
      secondary: "#b89dff",
      accent: "#fff4d6",
      glow: "rgba(255, 206, 118, 0.55)",
      core: "#fffae8",
    },
    {
      name: "Bioluminescent Cyan",
      primary: "#74f9ff",
      secondary: "#9d8cff",
      accent: "#e2ffff",
      glow: "rgba(116, 249, 255, 0.52)",
      core: "#f0ffff",
    },
    {
      name: "Moonlit Rose",
      primary: "#ff9ed2",
      secondary: "#ffd194",
      accent: "#fff0f8",
      glow: "rgba(255, 146, 208, 0.52)",
      core: "#fff5fb",
    },
    {
      name: "Aurora Violet",
      primary: "#c89bff",
      secondary: "#6ef3d6",
      accent: "#f3e9ff",
      glow: "rgba(192, 138, 255, 0.55)",
      core: "#fbf7ff",
    },
    {
      name: "Solar Ember",
      primary: "#ffb469",
      secondary: "#ff6ea8",
      accent: "#fff1d0",
      glow: "rgba(255, 172, 92, 0.54)",
      core: "#fff8e8",
    },
    {
      name: "Astral Emerald",
      primary: "#7dffb3",
      secondary: "#7ec8ff",
      accent: "#ebfff4",
      glow: "rgba(125, 255, 179, 0.50)",
      core: "#f4fff9",
    },
  ];

  const MAX_DUST = 580;
  const MAX_CURSOR_TRAIL = 32;

  const CURSOR_THEMES = {
    moon: ["#ffffff", "#a8e6ff", "#d4b8ff", "#ffe5a3"],
    deep_space: ["#9ef7ff", "#7fa8ff", "#d89eff", "#ffe4a3"],
    galaxy: ["#ff90e8", "#74f9ff", "#b890ff", "#ffe296"],
    saturn: ["#ffe9a8", "#ffb86c", "#d6b2ff", "#fff7e2"],
    earth: ["#84f8ff", "#7dffb3", "#88bfff", "#ffe8a8"],
    purple_nebula: ["#e2a0ff", "#ff82d6", "#7ff2ff", "#ffe39a"],
    golden_cosmic: ["#fff4c4", "#ffc85c", "#ff82b8", "#c89eff"],
  };
  const CAPS = {
    butterflies: 46,
    flowers: 28,
    crystals: 22,
    comets: 18,
    fireflies: 72,
    waves: 14,
    sigils: 16,
    rays: 24,
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function hexToRgba(hex, alpha) {
    const clean = hex.replace("#", "");
    const num = parseInt(clean, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(3)})`;
  }

  class MagicUniverseEngine {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas ? canvas.getContext("2d", { alpha: true }) : null;
      this.onSpellCast = typeof opts.onSpellCast === "function" ? opts.onSpellCast : null;

      this.width = 0;
      this.height = 0;
      this.dpr = 1;

      this.spellFilter = "auto";
      this.lastAutoIndex = -1;
      this.lastPaletteIndex = -1;
      this.spellCount = 0;
      this.worldCharge = 0;
      this.clearFlash = 0;
      this.lastCastInfo = null;
      this.lastBeatTrigger = 0;
      this.themeId = opts.themeId && CURSOR_THEMES[opts.themeId] ? opts.themeId : "moon";
      this.lastPointer = {
        x: -9999,
        y: -9999,
        headX: -9999,
        headY: -9999,
        vx: 0,
        vy: 0,
        speed: 0,
        smoothSpeed: 0,
        angle: 0,
        lastMoveAt: 0,
        active: false,
      };
      this.cursorTrail = [];
      this._idleSparkTimer = 0;
      this._cursorClickFlash = 0;
      this.chargeState = {
        holding: false,
        x: 0,
        y: 0,
        startedAt: 0,
        elapsed: 0,
        charge: 0,
        vortexSpawnTimer: 0,
        vortexAngle: 0,
        supernovaCount: 0,
      };
      this.lastRenderMs = 0;

      // Ring-buffered pooled stardust/pollen/spark particle pool
      this.dustPool = new Array(MAX_DUST);
      for (let i = 0; i < MAX_DUST; i += 1) {
        this.dustPool[i] = {
          active: false,
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          size: 1.5,
          life: 0,
          maxLife: 1,
          color: "#ffd98e",
          kind: 0, // 0: orb, 1: 4-pt glint star, 2: glowing petal flake
          spin: 0,
          spinVel: 0,
          gravity: 0,
          drag: 0.98,
        };
      }
      this.dustCursor = 0;

      this.butterflies = [];
      this.flowers = [];
      this.crystals = [];
      this.comets = [];
      this.fireflies = [];
      this.waves = [];
      this.sigils = [];
      this.rays = [];

      this._boundResize = () => this.resize();
      if (typeof global.addEventListener === "function") {
        global.addEventListener("resize", this._boundResize);
      }
      this.resize();
    }

    resize() {
      if (!this.canvas || !this.ctx) return;
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width || this.canvas.clientWidth || global.innerWidth || 1280));
      const h = Math.max(1, Math.round(rect.height || this.canvas.clientHeight || global.innerHeight || 720));
      const dpr = clamp(global.devicePixelRatio || 1, 1, 1.75);
      if (this.width !== w || this.height !== h || this.dpr !== dpr) {
        this.width = w;
        this.height = h;
        this.dpr = dpr;
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
      }
    }

    setSpellFilter(type) {
      if (type === "auto" || SPELL_TYPES.includes(type)) {
        this.spellFilter = type;
      }
    }

    beginHold(x, y) {
      if (!this.canvas || !this.ctx) return;
      if (this.width <= 0 || this.height <= 0) this.resize();
      const cx = clamp(x, 0, Math.max(1, this.width || 1920));
      const cy = clamp(y, 0, Math.max(1, this.height || 1080));
      const nowReal = (typeof performance !== "undefined" ? performance.now() : Date.now()) * 0.001;
      this.setPointer(cx, cy, true);
      this.chargeState.holding = true;
      this.chargeState.x = cx;
      this.chargeState.y = cy;
      this.chargeState.startedAt = nowReal;
      this.chargeState.elapsed = 0;
      this.chargeState.charge = 0;
      this.chargeState.vortexSpawnTimer = 0;
    }

    updateHold(x, y) {
      if (!this.chargeState.holding) return;
      this.chargeState.x = clamp(x, 0, Math.max(1, this.width || 1920));
      this.chargeState.y = clamp(y, 0, Math.max(1, this.height || 1080));
    }

    cancelHold() {
      this.chargeState.holding = false;
      this.chargeState.elapsed = 0;
      this.chargeState.charge = 0;
    }

    releaseHold(x, y) {
      if (!this.chargeState.holding) return null;
      const rx = Number.isFinite(x) ? clamp(x, 12, Math.max(24, this.width - 12)) : this.chargeState.x;
      const ry = Number.isFinite(y) ? clamp(y, 12, Math.max(24, this.height - 12)) : this.chargeState.y;
      const nowReal = (typeof performance !== "undefined" ? performance.now() : Date.now()) * 0.001;
      const wallElapsed = this.chargeState.startedAt > 0 ? Math.max(0, nowReal - this.chargeState.startedAt) : this.chargeState.elapsed;
      const charge = Math.max(this.chargeState.charge, clamp((wallElapsed - 0.16) / 1.25, 0, 1));
      this.cancelHold();
      if (charge >= 0.38) {
        return this.castChargedSupernova(rx, ry, charge);
      }
      return this.castAt(rx, ry);
    }

    castChargedSupernova(x, y, charge = 1.0) {
      if (!this.canvas || !this.ctx) return null;
      if (this.width <= 0 || this.height <= 0) this.resize();
      const cx = clamp(x, 16, Math.max(32, this.width - 16));
      const cy = clamp(y, 16, Math.max(32, this.height - 16));
      const power = clamp(charge, 0.4, 1.25);
      const palette = this._pickPalette();
      const curPal = this._getCursorPalette();

      this.spellCount += 1;
      this.chargeState.supernovaCount += 1;
      this.worldCharge = clamp(this.worldCharge + 0.14, 0, 1);
      this.clearFlash = Math.max(this.clearFlash, 0.42 * power);
      this._cursorClickFlash = 1.25;

      // Multi-layered cosmic supernova waves
      for (let w = 0; w < 3; w += 1) {
        this._pushBounded(
          this.waves,
          {
            x: cx,
            y: cy,
            radius: 6 + w * 10,
            maxRadius: rand(310, 500) * (0.75 + 0.35 * power),
            speed: rand(240, 390) * (1 + w * 0.12),
            alpha: 1.0 - w * 0.18,
            color: curPal[w % curPal.length],
            secondary: palette.primary,
            width: 4.4 - w * 0.8,
            echo: true,
            triggeredCrystals: new WeakSet(),
          },
          CAPS.waves
        );
      }

      // Counter-rotating sacred mandala sigils
      for (let s = 0; s < 2; s += 1) {
        this._pushBounded(
          this.sigils,
          {
            x: cx,
            y: cy,
            radius: (s === 0 ? 58 : 88) * (0.8 + 0.3 * power),
            rotation: rand(0, Math.PI * 2),
            rotSpeed: (s === 0 ? 1.4 : -1.1),
            life: 2.8,
            maxLife: 2.8,
            sides: s === 0 ? 6 : 8,
            color: s === 0 ? curPal[0] : palette.primary,
            secondary: palette.secondary,
          },
          CAPS.sigils
        );
      }

      // Radiant volumetric supernova rays
      const rayTotal = 14;
      for (let i = 0; i < rayTotal; i += 1) {
        this._pushBounded(
          this.rays,
          {
            x: cx,
            y: cy,
            angle: (Math.PI * 2 * i) / rayTotal + rand(-0.1, 0.1),
            length: rand(130, 260) * (0.75 + 0.35 * power),
            width: rand(10, 26),
            life: rand(0.95, 1.55),
            maxLife: 1.55,
            color: curPal[i % curPal.length],
          },
          CAPS.rays
        );
      }

      // Spiraling Luminous Butterfly Swarm!
      const butterflyTotal = Math.round(lerp(6, 11, clamp((power - 0.38) / 0.62, 0, 1)));
      for (let i = 0; i < butterflyTotal; i += 1) {
        const ang = (Math.PI * 2 * i) / butterflyTotal + rand(-0.22, 0.22);
        const spd = rand(88, 165) * (0.8 + 0.3 * power);
        const colA = i % 2 === 0 ? curPal[i % curPal.length] : palette.primary;
        const colB = curPal[(i + 1) % curPal.length];
        this._pushBounded(
          this.butterflies,
          {
            x: cx + Math.cos(ang) * rand(8, 26),
            y: cy + Math.sin(ang) * rand(8, 26),
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            size: rand(14, 24),
            flapPhase: rand(0, Math.PI * 2),
            flapRate: rand(10, 15),
            wanderAngle: ang,
            huePrimary: colA,
            hueSecondary: colB,
            core: palette.core,
            life: rand(24, 38),
            maxLife: 38,
            trailTimer: 0,
            pollinateCooldown: rand(0.8, 2.4),
          },
          CAPS.butterflies
        );
      }

      // Sweeping comet arcs radiating from supernova
      for (let i = 0; i < 6; i += 1) {
        const ang = (Math.PI * 2 * i) / 6 + rand(-0.2, 0.2);
        const spd = rand(240, 380);
        this._pushBounded(
          this.comets,
          {
            x: cx,
            y: cy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            turn: (i % 2 === 0 ? 1 : -1) * rand(1.0, 1.8),
            trail: [],
            size: rand(3.2, 5.2),
            color: curPal[i % curPal.length],
            core: "#ffffff",
            life: rand(1.9, 2.9),
            maxLife: 2.9,
          },
          CAPS.comets
        );
      }

      // High-velocity supernova streaks & twinkling stardust explosion
      const burstCount = 56;
      for (let i = 0; i < burstCount; i += 1) {
        const ang = rand(0, Math.PI * 2);
        const spd = rand(90, 440) * (0.75 + 0.35 * power);
        const col = curPal[i % curPal.length];
        this._spawnDust(
          cx,
          cy,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd,
          rand(1.6, 4.2),
          rand(0.75, 1.9),
          col,
          i % 3 === 0 ? 1 : 2,
          rand(-6, 12),
          0.955
        );
      }

      this.lastCastInfo = {
        type: "supernova",
        label: "Charged Supernova Swarm",
        paletteName: palette.name,
        color: curPal[0],
        spellCount: this.spellCount,
        butterflySwarm: butterflyTotal,
      };
      if (this.onSpellCast) {
        this.onSpellCast(this.lastCastInfo, this.getStats());
      }
      return this.lastCastInfo;
    }

    setTheme(themeId) {
      if (themeId && CURSOR_THEMES[themeId]) {
        this.themeId = themeId;
      }
    }

    _getCursorPalette() {
      return CURSOR_THEMES[this.themeId] || CURSOR_THEMES.moon;
    }

    setPointer(x, y, active) {
      const nowSec = (typeof performance !== "undefined" ? performance.now() : Date.now()) * 0.001;
      const p = this.lastPointer;
      const isAct = Boolean(active);
      if (!isAct) {
        p.active = false;
        p.vx = 0;
        p.vy = 0;
        p.speed = 0;
        return;
      }
      const cx = clamp(x, 0, Math.max(1, this.width || 1920));
      const cy = clamp(y, 0, Math.max(1, this.height || 1080));
      const dt = clamp(nowSec - (p.lastMoveAt || nowSec - 0.016), 0.004, 0.08);
      if (!p.active || p.headX < -5000) {
        p.x = cx;
        p.y = cy;
        p.headX = cx;
        p.headY = cy;
        p.vx = 0;
        p.vy = 0;
        p.speed = 0;
        p.smoothSpeed = 0;
        p.lastMoveAt = nowSec;
        p.active = true;
        this.cursorTrail.push({ x: cx, y: cy, t: nowSec, speed: 0 });
        if (this.cursorTrail.length > MAX_CURSOR_TRAIL) this.cursorTrail.shift();
        return;
      }

      const dx = cx - p.x;
      const dy = cy - p.y;
      const dist = Math.hypot(dx, dy);
      p.vx = dx / dt;
      p.vy = dy / dt;
      p.speed = dist / dt;
      p.smoothSpeed = lerp(p.smoothSpeed, p.speed, 0.45);
      if (dist > 0.6) {
        p.angle = Math.atan2(dy, dx);
      }
      p.x = cx;
      p.y = cy;
      p.lastMoveAt = nowSec;
      p.active = true;

      // Interpolate intermediate ribbon points on fast cursor flicks for fluid unbroken trails
      if (dist > 3) {
        const steps = Math.min(5, Math.max(1, Math.floor(dist / 20)));
        const px0 = cx - dx;
        const py0 = cy - dy;
        for (let s = 1; s <= steps; s += 1) {
          const frac = s / steps;
          this.cursorTrail.push({
            x: px0 + dx * frac,
            y: py0 + dy * frac,
            t: nowSec,
            speed: p.speed,
          });
          if (this.cursorTrail.length > MAX_CURSOR_TRAIL) {
            this.cursorTrail.shift();
          }
        }
      }
    }

    _pickSpellType(forcedType) {
      if (forcedType && SPELL_TYPES.includes(forcedType)) return forcedType;
      if (this.spellFilter !== "auto") return this.spellFilter;
      let idx = Math.floor(Math.random() * SPELL_TYPES.length);
      if (idx === this.lastAutoIndex) {
        idx = (idx + 1 + Math.floor(Math.random() * (SPELL_TYPES.length - 1))) % SPELL_TYPES.length;
      }
      this.lastAutoIndex = idx;
      return SPELL_TYPES[idx];
    }

    _pickPalette() {
      let idx = Math.floor(Math.random() * PALETTES.length);
      if (idx === this.lastPaletteIndex) {
        idx = (idx + 1 + Math.floor(Math.random() * (PALETTES.length - 1))) % PALETTES.length;
      }
      this.lastPaletteIndex = idx;
      return PALETTES[idx];
    }

    _pushBounded(arr, item, maxLen) {
      if (arr.length >= maxLen) {
        // Retire oldest element gently
        arr.shift();
      }
      arr.push(item);
    }

    _spawnDust(x, y, vx, vy, size, maxLife, color, kind = 0, gravity = 0, drag = 0.982) {
      const p = this.dustPool[this.dustCursor];
      this.dustCursor = (this.dustCursor + 1) % MAX_DUST;
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = vx;
      p.vy = vy;
      p.size = size;
      p.life = maxLife;
      p.maxLife = maxLife;
      p.color = color;
      p.kind = kind;
      p.spin = rand(0, Math.PI * 2);
      p.spinVel = rand(-3.5, 3.5);
      p.gravity = gravity;
      p.drag = drag;
    }

    _spawnSpellBurst(x, y, palette, scale = 1) {
      this._pushBounded(
        this.waves,
        {
          x,
          y,
          radius: 4,
          maxRadius: rand(140, 260) * scale,
          speed: rand(190, 290),
          alpha: 0.9,
          color: palette.primary,
          secondary: palette.secondary,
          width: rand(2.0, 3.4),
          echo: Math.random() > 0.45,
          triggeredCrystals: new WeakSet(),
        },
        CAPS.waves
      );

      this._pushBounded(
        this.sigils,
        {
          x,
          y,
          radius: rand(28, 52) * scale,
          rotation: rand(0, Math.PI * 2),
          rotSpeed: rand(-1.2, 1.2),
          life: 2.2,
          maxLife: 2.2,
          sides: [5, 6, 7, 8][Math.floor(Math.random() * 4)],
          color: palette.primary,
          secondary: palette.secondary,
        },
        CAPS.sigils
      );

      const rayCount = Math.floor(rand(5, 9));
      for (let i = 0; i < rayCount; i += 1) {
        this._pushBounded(
          this.rays,
          {
            x,
            y,
            angle: (Math.PI * 2 * i) / rayCount + rand(-0.22, 0.22),
            length: rand(65, 165) * scale,
            width: rand(8, 22),
            life: rand(0.65, 1.25),
            maxLife: 1.25,
            color: i % 2 === 0 ? palette.primary : palette.secondary,
          },
          CAPS.rays
        );
      }

      const burstDust = Math.round(18 * scale);
      for (let i = 0; i < burstDust; i += 1) {
        const ang = rand(0, Math.PI * 2);
        const spd = rand(40, 220) * scale;
        this._spawnDust(
          x,
          y,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd,
          rand(1.4, 3.8),
          rand(0.7, 1.8),
          i % 3 === 0 ? palette.accent : i % 2 === 0 ? palette.primary : palette.secondary,
          i % 3 === 0 ? 1 : 0,
          rand(-8, 16),
          0.955
        );
      }
    }

    castAt(x, y, forcedType = null) {
      if (!this.canvas || !this.ctx) return null;
      if (this.width <= 0 || this.height <= 0) this.resize();
      const cx = clamp(x, 12, Math.max(24, this.width - 12));
      const cy = clamp(y, 12, Math.max(24, this.height - 12));
      const type = this._pickSpellType(forcedType);
      const palette = this._pickPalette();

      this.spellCount += 1;
      this.worldCharge = clamp(this.worldCharge + 0.085, 0, 1);

      const curPal = this._getCursorPalette();
      this._cursorClickFlash = 1.0;
      this._spawnSpellBurst(cx, cy, palette, type === "nova" ? 1.35 : 1.0);
      if (this.lastPointer.active) {
        // Extra multi-chromatic shooting-star click glitter burst
        for (let k = 0; k < 18; k += 1) {
          const ang = (Math.PI * 2 * k) / 18 + rand(-0.16, 0.16);
          const spd = rand(95, 340);
          this._spawnDust(
            cx,
            cy,
            Math.cos(ang) * spd,
            Math.sin(ang) * spd,
            rand(1.6, 3.6),
            rand(0.45, 1.1),
            curPal[k % curPal.length],
            k % 2 === 0 ? 2 : 1,
            0,
            0.94
          );
        }
      }

      // Helper to spawn a spell layer (allows rich random companion combinations!)
      const emitPhenomenon = (kind, px, py, pal, scaleFactor = 1.0) => {
        if (kind === "butterfly") {
          const count = Math.max(1, Math.floor(rand(2, 5) * scaleFactor));
          for (let i = 0; i < count; i += 1) {
            const ang = rand(0, Math.PI * 2);
            const spd = rand(38, 76);
            this._pushBounded(
              this.butterflies,
              {
                x: px + rand(-14, 14),
                y: py + rand(-14, 14),
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                size: rand(13, 23),
                flapPhase: rand(0, Math.PI * 2),
                flapRate: rand(8.5, 13.5),
                wanderAngle: ang,
                huePrimary: i % 2 === 0 ? pal.primary : pal.secondary,
                hueSecondary: i % 2 === 0 ? pal.secondary : pal.accent,
                core: pal.core,
                life: rand(22, 36),
                maxLife: 36,
                trailTimer: 0,
                pollinateCooldown: rand(1.0, 3.0),
              },
              CAPS.butterflies
            );
          }
        } else if (kind === "flower") {
          const petals = [6, 7, 8, 10, 12][Math.floor(Math.random() * 5)];
          this._pushBounded(
            this.flowers,
            {
              x: px,
              y: py,
              maxRadius: rand(34, 58) * scaleFactor,
              petals,
              bloom: 0.04,
              bloomSpeed: rand(0.9, 1.4),
              rotation: rand(0, Math.PI * 2),
              rotSpeed: rand(-0.22, 0.22),
              palette: pal,
              life: rand(26, 42),
              maxLife: 42,
              spawnedChild: false,
              childCount: 0,
              pulse: 0,
            },
            CAPS.flowers
          );
        } else if (kind === "crystal") {
          const shards = Math.floor(rand(3, 6));
          const cluster = [];
          for (let i = 0; i < shards; i += 1) {
            const spread = shards === 1 ? 0 : (i / (shards - 1) - 0.5) * 1.15;
            cluster.push({
              angle: -Math.PI / 2 + spread + rand(-0.12, 0.12),
              length: rand(28, 66) * (i === Math.floor(shards / 2) ? 1.18 : 0.85) * scaleFactor,
              width: rand(8, 15),
              color: i % 2 === 0 ? pal.primary : pal.secondary,
            });
          }
          this._pushBounded(
            this.crystals,
            {
              x: px,
              y: py,
              shards: cluster,
              growth: 0.05,
              resonance: 1.0,
              palette: pal,
              life: rand(26, 40),
              maxLife: 40,
              floatPhase: rand(0, Math.PI * 2),
            },
            CAPS.crystals
          );
        } else if (kind === "comet") {
          const count = Math.max(1, Math.floor(rand(2, 4) * scaleFactor));
          for (let i = 0; i < count; i += 1) {
            const ang = rand(0, Math.PI * 2);
            const spd = rand(230, 380);
            this._pushBounded(
              this.comets,
              {
                x: px,
                y: py,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                turn: rand(-1.35, 1.35),
                trail: [],
                size: rand(3.2, 5.4),
                color: i % 2 === 0 ? pal.primary : pal.secondary,
                core: pal.core,
                life: rand(2.1, 3.4),
                maxLife: 3.4,
              },
              CAPS.comets
            );
          }
        } else if (kind === "firefly") {
          const count = Math.max(3, Math.floor(rand(7, 12) * scaleFactor));
          for (let i = 0; i < count; i += 1) {
            const ang = rand(0, Math.PI * 2);
            const spd = rand(25, 70);
            this._pushBounded(
              this.fireflies,
              {
                x: px + rand(-18, 18),
                y: py + rand(-18, 18),
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                size: rand(2.2, 4.4),
                pulsePhase: rand(0, Math.PI * 2),
                pulseSpeed: rand(2.6, 5.2),
                color: i % 2 === 0 ? pal.primary : pal.secondary,
                core: pal.core,
                life: rand(20, 34),
                maxLife: 34,
              },
              CAPS.fireflies
            );
          }
        } else if (kind === "nova") {
          this._pushBounded(
            this.waves,
            {
              x: px,
              y: py,
              radius: 10,
              maxRadius: rand(260, 400),
              speed: rand(210, 310),
              alpha: 1,
              color: pal.secondary,
              secondary: pal.primary,
              width: 4.0,
              echo: true,
              triggeredCrystals: new WeakSet(),
            },
            CAPS.waves
          );
          for (let i = 0; i < 6; i += 1) {
            const ang = (Math.PI * 2 * i) / 6 + rand(-0.2, 0.2);
            const spd = rand(180, 270);
            this._pushBounded(
              this.comets,
              {
                x: px,
                y: py,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                turn: (i % 2 === 0 ? 1 : -1) * rand(0.9, 1.7),
                trail: [],
                size: rand(2.6, 4.2),
                color: i % 2 === 0 ? pal.primary : pal.secondary,
                core: pal.core,
                life: rand(1.6, 2.5),
                maxLife: 2.5,
              },
              CAPS.comets
            );
          }
          for (let i = 0; i < 24; i += 1) {
            const ang = rand(0, Math.PI * 2);
            const spd = rand(65, 290);
            this._spawnDust(
              px,
              py,
              Math.cos(ang) * spd,
              Math.sin(ang) * spd,
              rand(1.8, 4.5),
              rand(1.0, 2.4),
              i % 2 === 0 ? pal.primary : pal.secondary,
              i % 2,
              0,
              0.96
            );
          }
        }
      };

      emitPhenomenon(type, cx, cy, palette, 1.0);

      // Pure spontaneous random pairings when no forced spell type is given
      if (!forcedType && Math.random() < 0.42) {
        const companionMap = {
          flower: "butterfly",
          crystal: "firefly",
          nova: "flower",
          comet: "firefly",
          butterfly: "firefly",
          firefly: "flower",
        };
        const companion = companionMap[type] || "firefly";
        const offsetAng = rand(0, Math.PI * 2);
        const offsetDist = rand(24, 58);
        emitPhenomenon(
          companion,
          clamp(cx + Math.cos(offsetAng) * offsetDist, 24, Math.max(48, this.width - 24)),
          clamp(cy + Math.sin(offsetAng) * offsetDist, 24, Math.max(48, this.height - 24)),
          palette,
          0.72
        );
      }

      this.lastCastInfo = {
        type,
        label: SPELL_LABELS[type] || type,
        paletteName: palette.name,
        color: palette.primary,
        spellCount: this.spellCount,
      };
      if (this.onSpellCast) {
        this.onSpellCast(this.lastCastInfo, this.getStats());
      }
      return this.lastCastInfo;
    }

    spawnTrailAt(x, y, vx = 0, vy = 0) {
      const curPal = this._getCursorPalette();
      const speed = Math.hypot(vx, vy);
      const count = speed > 380 ? 4 : 2;
      for (let i = 0; i < count; i += 1) {
        const isStreak = speed > 280 && i % 2 === 0;
        const col = curPal[Math.floor(Math.random() * curPal.length)];
        this._spawnDust(
          x + rand(-5, 5),
          y + rand(-5, 5),
          vx * (isStreak ? 0.24 : 0.12) + rand(-34, 34),
          vy * (isStreak ? 0.24 : 0.12) + rand(-34, 34),
          rand(1.3, isStreak ? 2.8 : 2.6),
          rand(0.42, 0.95),
          col,
          isStreak ? 2 : 1,
          rand(-4, 10),
          isStreak ? 0.93 : 0.955
        );
      }
    }

    clear(withWave = true) {
      if (withWave && this.width > 0 && this.height > 0) {
        this.clearFlash = 1.0;
        this._pushBounded(
          this.waves,
          {
            x: this.width * 0.5,
            y: this.height * 0.5,
            radius: 12,
            maxRadius: Math.hypot(this.width, this.height) * 0.6,
            speed: 620,
            alpha: 0.95,
            color: "#e6dcff",
            secondary: "#ffd98e",
            width: 3.5,
            echo: true,
            triggeredCrystals: new WeakSet(),
          },
          CAPS.waves
        );
      }
      this.butterflies.length = 0;
      this.flowers.length = 0;
      this.crystals.length = 0;
      this.comets.length = 0;
      this.fireflies.length = 0;
      this.sigils.length = 0;
      this.rays.length = 0;
      if (!withWave) this.waves.length = 0;
      for (let i = 0; i < MAX_DUST; i += 1) {
        this.dustPool[i].active = false;
      }
      this.worldCharge = 0;
      this.spellCount = 0;
      this.clearFlash = 0;
      this.lastCastInfo = null;
      this.cursorTrail.length = 0;
      this.cancelHold();
      if (!withWave && this.ctx && this.canvas) {
        this.ctx.save();
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.restore();
      }
    }

    getCursorStats() {
      return {
        active: Boolean(this.lastPointer.active),
        x: Math.round(this.lastPointer.headX),
        y: Math.round(this.lastPointer.headY),
        speed: Math.round(this.lastPointer.smoothSpeed),
        trailLength: this.cursorTrail.length,
        themeId: this.themeId,
        holding: Boolean(this.chargeState.holding),
        charge: Number(this.chargeState.charge.toFixed(3)),
        supernovaCount: this.chargeState.supernovaCount,
      };
    }

    getStats() {
      let activeDust = 0;
      for (let i = 0; i < MAX_DUST; i += 1) {
        if (this.dustPool[i].active) activeDust += 1;
      }
      return {
        spellCount: this.spellCount,
        worldCharge: Number(this.worldCharge.toFixed(3)),
        butterflies: this.butterflies.length,
        flowers: this.flowers.length,
        crystals: this.crystals.length,
        comets: this.comets.length,
        fireflies: this.fireflies.length,
        waves: this.waves.length,
        activeDust,
        totalEntities:
          this.butterflies.length +
          this.flowers.length +
          this.crystals.length +
          this.comets.length +
          this.fireflies.length,
        lastRenderMs: Number(this.lastRenderMs.toFixed(2)),
      };
    }

    _drawWorldAurora(ctx, tSec, bass, mid, treble) {
      if (this.worldCharge <= 0.01 && this.clearFlash <= 0.01) return;
      const w = this.width;
      const h = this.height;
      const strength = clamp(this.worldCharge * (0.26 + bass * 0.22 + mid * 0.14), 0, 0.44);
      if (strength > 0.01) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";

        // Soft feathered volumetric aurora clouds (no hard horizontal seams)
        const nodes = [
          { x: 0.24, y: 0.34, r: 0.42, c1: [182, 134, 255], c2: [116, 249, 255] },
          { x: 0.72, y: 0.62, r: 0.46, c1: [255, 204, 122], c2: [176, 128, 255] },
          { x: 0.48, y: 0.48, r: 0.38, c1: [116, 249, 255], c2: [255, 162, 214] },
        ];
        for (let i = 0; i < nodes.length; i += 1) {
          const n = nodes[i];
          const nx = w * (n.x + Math.sin(tSec * (0.35 + i * 0.11) + i) * 0.07);
          const ny = h * (n.y + Math.cos(tSec * (0.28 + i * 0.09) + i * 1.4) * 0.06);
          const nr = Math.min(w, h) * n.r * (0.85 + this.worldCharge * 0.35 + bass * 0.16);
          const rg = ctx.createRadialGradient(nx, ny, nr * 0.05, nx, ny, nr);
          rg.addColorStop(0, `rgba(${n.c1[0]}, ${n.c1[1]}, ${n.c1[2]}, ${(strength * 0.32).toFixed(3)})`);
          rg.addColorStop(0.48, `rgba(${n.c2[0]}, ${n.c2[1]}, ${n.c2[2]}, ${(strength * (0.14 + treble * 0.08)).toFixed(3)})`);
          rg.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = rg;
          ctx.beginPath();
          ctx.arc(nx, ny, nr, 0, Math.PI * 2);
          ctx.fill();
        }

        // Delicate flowing silk aurora threads
        for (let band = 0; band < 2; band += 1) {
          const yBase = h * (band === 0 ? 0.34 : 0.66);
          const grad = ctx.createLinearGradient(0, yBase, w, yBase);
          grad.addColorStop(0, "rgba(182, 134, 255, 0)");
          grad.addColorStop(0.25, band === 0 ? `rgba(116, 249, 255, ${(strength * 0.42).toFixed(3)})` : `rgba(255, 208, 128, ${(strength * 0.4).toFixed(3)})`);
          grad.addColorStop(0.55, `rgba(202, 148, 255, ${(strength * (0.45 + mid * 0.2)).toFixed(3)})`);
          grad.addColorStop(0.85, `rgba(255, 174, 218, ${(strength * 0.34).toFixed(3)})`);
          grad.addColorStop(1, "rgba(182, 134, 255, 0)");
          ctx.strokeStyle = grad;
          ctx.lineWidth = 18 + mid * 24;
          ctx.lineCap = "round";
          ctx.beginPath();
          const amp = (26 + mid * 38) * (0.5 + this.worldCharge * 0.65);
          for (let px = 0; px <= w; px += 48) {
            const py =
              yBase +
              Math.sin(px * 0.0045 + tSec * (0.65 + band * 0.2) + band * 2.1) * amp +
              Math.cos(px * 0.0022 - tSec * 0.45) * (amp * 0.55);
            if (px === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
        ctx.restore();
      }
      if (this.clearFlash > 0.01) {
        ctx.save();
        ctx.fillStyle = `rgba(225, 214, 255, ${(this.clearFlash * 0.12).toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    }

    _updateAndDrawRays(ctx, dt, treble) {
      for (let i = this.rays.length - 1; i >= 0; i -= 1) {
        const r = this.rays[i];
        r.life -= dt;
        if (r.life <= 0) {
          this.rays.splice(i, 1);
          continue;
        }
        const t = r.life / r.maxLife;
        const alpha = Math.sin(t * Math.PI) * (0.34 + treble * 0.22);
        const len = r.length * (1 + (1 - t) * 0.35 + treble * 0.18);
        const x2 = r.x + Math.cos(r.angle) * len;
        const y2 = r.y + Math.sin(r.angle) * len;
        const grad = ctx.createLinearGradient(r.x, r.y, x2, y2);
        grad.addColorStop(0, hexToRgba(r.color, alpha));
        grad.addColorStop(1, hexToRgba(r.color, 0));
        ctx.strokeStyle = grad;
        ctx.lineWidth = r.width * (0.5 + t * 0.5);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(r.x, r.y);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }

    _updateAndDrawSigils(ctx, dt, mid, treble) {
      for (let i = this.sigils.length - 1; i >= 0; i -= 1) {
        const s = this.sigils[i];
        s.life -= dt;
        if (s.life <= 0) {
          this.sigils.splice(i, 1);
          continue;
        }
        s.rotation += s.rotSpeed * dt * (1 + mid * 1.4);
        const p = s.life / s.maxLife;
        const alpha = Math.sin(clamp(p, 0, 1) * Math.PI) * (0.58 + treble * 0.28);
        const rad = s.radius * (1.15 - p * 0.22 + mid * 0.14);

        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(s.rotation);
        ctx.strokeStyle = hexToRgba(s.color, alpha);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = hexToRgba(s.secondary, alpha * 0.8);
        ctx.beginPath();
        for (let k = 0; k <= s.sides; k += 1) {
          const ang = (Math.PI * 2 * k) / s.sides;
          const vx = Math.cos(ang) * rad * 0.86;
          const vy = Math.sin(ang) * rad * 0.86;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.stroke();

        // Outer rune ticks
        for (let k = 0; k < s.sides; k += 1) {
          const ang = (Math.PI * 2 * k) / s.sides;
          ctx.beginPath();
          ctx.arc(Math.cos(ang) * rad, Math.sin(ang) * rad, 2.2, 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(s.color, alpha);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    _updateAndDrawWaves(ctx, dt, bass, mid) {
      for (let i = this.waves.length - 1; i >= 0; i -= 1) {
        const wv = this.waves[i];
        wv.radius += wv.speed * dt * (1 + mid * 0.85 + bass * 0.5);
        const progress = wv.radius / wv.maxRadius;
        if (progress >= 1) {
          this.waves.splice(i, 1);
          continue;
        }
        const alpha = (1 - progress) * (1 - progress) * wv.alpha;

        // Resonate with nearby arcane crystals!
        for (let c = 0; c < this.crystals.length; c += 1) {
          const cr = this.crystals[c];
          if (wv.triggeredCrystals.has(cr)) continue;
          const d = Math.hypot(cr.x - wv.x, cr.y - wv.y);
          if (Math.abs(d - wv.radius) < 26) {
            wv.triggeredCrystals.add(cr);
            cr.resonance = Math.min(1.8, cr.resonance + 0.9);
            for (let sp = 0; sp < 4; sp += 1) {
              const ang = rand(0, Math.PI * 2);
              this._spawnDust(
                cr.x,
                cr.y - 14,
                Math.cos(ang) * rand(25, 70),
                Math.sin(ang) * rand(25, 70),
                rand(1.8, 3.4),
                0.9,
                cr.palette.accent,
                1,
                0,
                0.95
              );
            }
          }
        }

        ctx.strokeStyle = hexToRgba(wv.color, alpha);
        ctx.lineWidth = Math.max(0.7, wv.width * (1 - progress * 0.6));
        ctx.beginPath();
        ctx.arc(wv.x, wv.y, wv.radius, 0, Math.PI * 2);
        ctx.stroke();

        if (wv.echo && wv.radius > 24) {
          ctx.strokeStyle = hexToRgba(wv.secondary, alpha * 0.62);
          ctx.lineWidth = Math.max(0.5, wv.width * 0.55);
          ctx.beginPath();
          ctx.arc(wv.x, wv.y, wv.radius * 0.78, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    _updateAndDrawFlowers(ctx, dt, tSec, bass, mid, treble) {
      for (let i = this.flowers.length - 1; i >= 0; i -= 1) {
        const f = this.flowers[i];
        f.life -= dt;
        if (f.life <= 0) {
          this.flowers.splice(i, 1);
          continue;
        }
        const fade = clamp(f.life / 2.8, 0, 1);
        f.bloom = clamp(f.bloom + f.bloomSpeed * dt * (1 + mid * 0.65), 0, 1);
        f.rotation += f.rotSpeed * dt * (1 + mid * 0.45);
        f.pulse = Math.max(0, f.pulse - dt * 1.8);

        // Organic propagation: bloom buds a smaller baby flower nearby once mature
        if (!f.spawnedChild && f.bloom > 0.96 && f.childCount < 1 && this.flowers.length < CAPS.flowers - 2 && Math.random() < dt * 0.24) {
          f.spawnedChild = true;
          f.childCount += 1;
          const ang = rand(0, Math.PI * 2);
          const dist = f.maxRadius * rand(1.45, 2.05);
          const nx = clamp(f.x + Math.cos(ang) * dist, 36, this.width - 36);
          const ny = clamp(f.y + Math.sin(ang) * dist, 36, this.height - 36);
          this._pushBounded(
            this.flowers,
            {
              x: nx,
              y: ny,
              maxRadius: f.maxRadius * rand(0.55, 0.72),
              petals: f.petals,
              bloom: 0.05,
              bloomSpeed: rand(0.95, 1.35),
              rotation: rand(0, Math.PI * 2),
              rotSpeed: -f.rotSpeed * 1.15,
              palette: f.palette,
              life: rand(18, 28),
              maxLife: 28,
              spawnedChild: true,
              childCount: 1,
              pulse: 0.4,
            },
            CAPS.flowers
          );
          this._spawnDust(nx, ny, 0, -25, 2.4, 1.0, f.palette.accent, 1);
        }

        const easeBloom = 1 - Math.pow(1 - f.bloom, 3);
        const breathe = 1 + Math.sin(tSec * 2.6 + i) * 0.05 + bass * 0.14 + mid * 0.08 + f.pulse * 0.12;
        const rad = f.maxRadius * easeBloom * breathe;

        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.rotation);

        // Ambient floral aura
        const aura = ctx.createRadialGradient(0, 0, 2, 0, 0, rad * 1.5);
        aura.addColorStop(0, hexToRgba(f.palette.primary, 0.28 * fade));
        aura.addColorStop(0.55, hexToRgba(f.palette.secondary, 0.11 * fade));
        aura.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(0, 0, rad * 1.5, 0, Math.PI * 2);
        ctx.fill();

        // Outer & inner luminous petal rings
        for (let layer = 0; layer < 2; layer += 1) {
          const pCount = f.petals;
          const pScale = layer === 0 ? 1.0 : 0.62;
          const pRotOffset = layer === 0 ? 0 : Math.PI / pCount;
          const colA = layer === 0 ? f.palette.primary : f.palette.secondary;
          const colB = layer === 0 ? f.palette.secondary : f.palette.accent;

          for (let p = 0; p < pCount; p += 1) {
            const ang = (Math.PI * 2 * p) / pCount + pRotOffset;
            ctx.save();
            ctx.rotate(ang);
            const pLen = rad * pScale;
            const pW = pLen * 0.4;
            const pGrad = ctx.createLinearGradient(0, 0, pLen, 0);
            pGrad.addColorStop(0, hexToRgba(colA, 0.22 * fade));
            pGrad.addColorStop(0.45, hexToRgba(colA, (0.34 + treble * 0.14) * fade));
            pGrad.addColorStop(1, hexToRgba(colB, 0.08 * fade));

            ctx.fillStyle = pGrad;
            ctx.strokeStyle = hexToRgba(f.palette.accent, (0.38 + treble * 0.22) * fade);
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.bezierCurveTo(pLen * 0.35, -pW, pLen * 0.82, -pW * 0.55, pLen, 0);
            ctx.bezierCurveTo(pLen * 0.82, pW * 0.55, pLen * 0.35, pW, 0, 0);
            ctx.fill();
            ctx.stroke();

            // Delicate inner petal vein
            ctx.strokeStyle = hexToRgba(f.palette.core, 0.26 * fade);
            ctx.lineWidth = 0.6;
            ctx.beginPath();
            ctx.moveTo(rad * 0.14, 0);
            ctx.lineTo(pLen * 0.78, 0);
            ctx.stroke();
            ctx.restore();
          }
        }

        // Golden glowing pistil core
        const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(4, rad * 0.22));
        coreGrad.addColorStop(0, hexToRgba("#ffffff", 0.95 * fade));
        coreGrad.addColorStop(0.5, hexToRgba(f.palette.primary, 0.78 * fade));
        coreGrad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(4, rad * 0.22), 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }
    }

    _updateAndDrawCrystals(ctx, dt, tSec, bass, treble) {
      for (let i = this.crystals.length - 1; i >= 0; i -= 1) {
        const c = this.crystals[i];
        c.life -= dt;
        if (c.life <= 0) {
          this.crystals.splice(i, 1);
          continue;
        }
        c.growth = clamp(c.growth + dt * 2.1, 0, 1);
        c.resonance = Math.max(0, c.resonance - dt * 1.45);
        const fade = clamp(c.life / 2.6, 0, 1);
        const hoverY = Math.sin(tSec * 1.8 + c.floatPhase) * 3.5;
        const glowBoost = c.resonance * 0.45 + bass * 0.35;

        ctx.save();
        ctx.translate(c.x, c.y + hoverY);

        // Crystal halo
        const haloR = 52 * (1 + glowBoost * 0.35);
        const halo = ctx.createRadialGradient(0, -14, 2, 0, -14, haloR);
        halo.addColorStop(0, hexToRgba(c.palette.primary, clamp((0.35 + glowBoost * 0.3) * fade, 0, 0.85)));
        halo.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(0, -14, haloR, 0, Math.PI * 2);
        ctx.fill();

        // Faceted quartz shards
        const easeG = 1 - Math.pow(1 - c.growth, 3);
        for (let s = 0; s < c.shards.length; s += 1) {
          const sh = c.shards[s];
          const len = sh.length * easeG * (1 + bass * 0.1 + c.resonance * 0.12);
          const halfW = sh.width * 0.5 * easeG;
          ctx.save();
          ctx.rotate(sh.angle + Math.PI / 2);

          const grad = ctx.createLinearGradient(0, 0, 0, -len);
          grad.addColorStop(0, hexToRgba(sh.color, 0.26 * fade));
          grad.addColorStop(0.55, hexToRgba(sh.color, clamp((0.62 + treble * 0.22) * fade, 0, 0.95)));
          grad.addColorStop(1, hexToRgba("#ffffff", clamp((0.88 + c.resonance * 0.12) * fade, 0, 1)));

          ctx.fillStyle = grad;
          ctx.strokeStyle = hexToRgba(c.palette.accent, clamp((0.55 + treble * 0.35) * fade, 0, 0.98));
          ctx.lineWidth = 1.05;

          ctx.beginPath();
          ctx.moveTo(0, 4);
          ctx.lineTo(-halfW, -len * 0.24);
          ctx.lineTo(-halfW * 0.68, -len * 0.78);
          ctx.lineTo(0, -len);
          ctx.lineTo(halfW * 0.68, -len * 0.78);
          ctx.lineTo(halfW, -len * 0.24);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Internal refraction rib
          ctx.strokeStyle = hexToRgba("#ffffff", (0.45 + treble * 0.35) * fade);
          ctx.lineWidth = 0.75;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(-halfW * 0.15, -len * 0.68);
          ctx.lineTo(0, -len);
          ctx.stroke();

          ctx.restore();
        }
        ctx.restore();
      }
    }

    _updateAndDrawButterflies(ctx, dt, tSec, bass, mid, treble) {
      for (let i = this.butterflies.length - 1; i >= 0; i -= 1) {
        const b = this.butterflies[i];
        b.life -= dt;
        if (b.life <= 0) {
          this.butterflies.splice(i, 1);
          continue;
        }
        const fade = clamp(b.life / 2.6, 0, 1);
        b.pollinateCooldown = Math.max(0, b.pollinateCooldown - dt);

        // Find nearest flower for natural pollination flight
        let steerX = 0;
        let steerY = 0;
        let nearFlower = null;
        let nearDist = 260;
        for (let fIdx = 0; fIdx < this.flowers.length; fIdx += 1) {
          const fl = this.flowers[fIdx];
          if (fl.bloom < 0.5) continue;
          const d = Math.hypot(fl.x - b.x, fl.y - b.y);
          if (d < nearDist) {
            nearDist = d;
            nearFlower = fl;
          }
        }

        if (nearFlower) {
          const dx = nearFlower.x - b.x;
          const dy = nearFlower.y - b.y;
          const len = Math.max(1, nearDist);
          steerX = (dx / len) * 65;
          steerY = (dy / len) * 65;
          if (nearDist < 28 && b.pollinateCooldown <= 0) {
            b.pollinateCooldown = 3.2;
            nearFlower.pulse = 1.0;
            this._spawnDust(
              nearFlower.x + rand(-8, 8),
              nearFlower.y + rand(-8, 8),
              rand(-35, 35),
              rand(-45, -10),
              rand(2.0, 3.6),
              1.1,
              b.huePrimary,
              1
            );
          }
        }

        b.wanderAngle += Math.sin(tSec * 2.1 + i * 1.7) * 1.8 * dt + rand(-1.4, 1.4) * dt;
        const targetSpeed = 52 + mid * 78 + bass * 42;
        b.vx = lerp(b.vx, Math.cos(b.wanderAngle) * targetSpeed + steerX, clamp(dt * 2.2, 0, 1));
        b.vy = lerp(b.vy, Math.sin(b.wanderAngle) * targetSpeed + steerY, clamp(dt * 2.2, 0, 1));

        // Subtle screen edge bounce so butterflies gracefully remain inside stage
        if (b.x < 32) b.vx += 110 * dt;
        if (b.x > this.width - 32) b.vx -= 110 * dt;
        if (b.y < 32) b.vy += 110 * dt;
        if (b.y > this.height - 32) b.vy -= 110 * dt;

        b.x += b.vx * dt;
        b.y += b.vy * dt;

        b.flapPhase += b.flapRate * dt * (1 + mid * 0.9 + bass * 0.5);
        const wingScale = 0.22 + Math.abs(Math.sin(b.flapPhase)) * 0.88;

        b.trailTimer -= dt;
        if (b.trailTimer <= 0) {
          b.trailTimer = 0.08;
          this._spawnDust(
            b.x + rand(-4, 4),
            b.y + rand(-4, 4),
            -b.vx * 0.18 + rand(-10, 10),
            -b.vy * 0.18 + rand(-10, 10),
            rand(1.2, 2.5),
            rand(0.55, 1.05),
            b.hueSecondary,
            Math.random() > 0.5 ? 1 : 0
          );
        }

        const heading = Math.atan2(b.vy, b.vx) + Math.PI / 2;
        const sz = b.size * (1 + bass * 0.12);

        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(heading);

        // Soft volumetric butterfly glow
        const bAura = ctx.createRadialGradient(0, 0, 1, 0, 0, sz * 1.45);
        bAura.addColorStop(0, hexToRgba(b.huePrimary, 0.34 * fade));
        bAura.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = bAura;
        ctx.beginPath();
        ctx.arc(0, 0, sz * 1.45, 0, Math.PI * 2);
        ctx.fill();

        // Draw symmetric left & right luminous morpho wings
        for (let side = -1; side <= 1; side += 2) {
          ctx.save();
          ctx.scale(side * wingScale, 1);

          const wGrad = ctx.createLinearGradient(0, -sz, sz * 1.2, sz * 0.8);
          wGrad.addColorStop(0, hexToRgba(b.core, 0.9 * fade));
          wGrad.addColorStop(0.45, hexToRgba(b.huePrimary, (0.72 + treble * 0.22) * fade));
          wGrad.addColorStop(1, hexToRgba(b.hueSecondary, 0.32 * fade));
          ctx.fillStyle = wGrad;
          ctx.strokeStyle = hexToRgba("#ffffff", (0.48 + treble * 0.32) * fade);
          ctx.lineWidth = 0.85;

          // Forewing
          ctx.beginPath();
          ctx.moveTo(0, -sz * 0.1);
          ctx.bezierCurveTo(sz * 0.72, -sz * 1.12, sz * 1.38, -sz * 0.42, sz * 0.92, sz * 0.16);
          ctx.lineTo(0, sz * 0.12);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Hindwing
          ctx.beginPath();
          ctx.moveTo(0, sz * 0.08);
          ctx.bezierCurveTo(sz * 0.9, sz * 0.12, sz * 0.88, sz * 0.85, sz * 0.24, sz * 0.72);
          ctx.lineTo(0, sz * 0.26);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.restore();
        }

        // Luminous body & antennae
        ctx.strokeStyle = hexToRgba(b.core, 0.92 * fade);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, -sz * 0.25);
        ctx.lineTo(0, sz * 0.32);
        ctx.stroke();

        ctx.restore();
      }
    }

    _updateAndDrawComets(ctx, dt, mid, treble) {
      for (let i = this.comets.length - 1; i >= 0; i -= 1) {
        const cm = this.comets[i];
        cm.life -= dt;
        if (cm.life <= 0) {
          this.comets.splice(i, 1);
          continue;
        }
        const cos = Math.cos(cm.turn * dt);
        const sin = Math.sin(cm.turn * dt);
        const nvx = cm.vx * cos - cm.vy * sin;
        const nvy = cm.vx * sin + cm.vy * cos;
        cm.vx = nvx;
        cm.vy = nvy;
        cm.x += cm.vx * dt * (1 + mid * 0.45);
        cm.y += cm.vy * dt * (1 + mid * 0.45);

        cm.trail.push({ x: cm.x, y: cm.y });
        if (cm.trail.length > 22) cm.trail.shift();

        if (Math.random() < 0.55 + treble * 0.4) {
          this._spawnDust(
            cm.x,
            cm.y,
            -cm.vx * 0.12 + rand(-18, 18),
            -cm.vy * 0.12 + rand(-18, 18),
            rand(1.2, 2.6),
            0.6,
            cm.color,
            Math.random() > 0.5 ? 1 : 0
          );
        }

        const fade = clamp(cm.life / 0.8, 0, 1);
        if (cm.trail.length > 1) {
          for (let j = 1; j < cm.trail.length; j += 1) {
            const frac = j / cm.trail.length;
            ctx.strokeStyle = hexToRgba(cm.color, frac * frac * 0.85 * fade);
            ctx.lineWidth = cm.size * frac * 1.45;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(cm.trail[j - 1].x, cm.trail[j - 1].y);
            ctx.lineTo(cm.trail[j].x, cm.trail[j].y);
            ctx.stroke();
          }
        }

        const headR = cm.size * 3.4;
        const hg = ctx.createRadialGradient(cm.x, cm.y, 0.5, cm.x, cm.y, headR);
        hg.addColorStop(0, hexToRgba("#ffffff", fade));
        hg.addColorStop(0.35, hexToRgba(cm.color, 0.8 * fade));
        hg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.arc(cm.x, cm.y, headR, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _updateAndDrawFireflies(ctx, dt, tSec, bass, mid, treble) {
      const len = this.fireflies.length;
      for (let i = len - 1; i >= 0; i -= 1) {
        const ff = this.fireflies[i];
        ff.life -= dt;
        if (ff.life <= 0) {
          this.fireflies.splice(i, 1);
          continue;
        }
        ff.vx += Math.cos(tSec * 1.4 + i) * 24 * dt + rand(-28, 28) * dt;
        ff.vy += Math.sin(tSec * 1.7 + i * 1.3) * 24 * dt + rand(-28, 28) * dt;

        // Gentle pointer attraction when hovering/dragging in Magic Mode
        if (this.lastPointer.active) {
          const pdx = this.lastPointer.x - ff.x;
          const pdy = this.lastPointer.y - ff.y;
          const pDist = Math.hypot(pdx, pdy);
          if (pDist > 18 && pDist < 190) {
            ff.vx += (pdx / pDist) * 48 * dt;
            ff.vy += (pdy / pDist) * 48 * dt;
          }
        }

        const spd = Math.hypot(ff.vx, ff.vy);
        const maxSpd = 68 + mid * 75;
        if (spd > maxSpd) {
          ff.vx = (ff.vx / spd) * maxSpd;
          ff.vy = (ff.vy / spd) * maxSpd;
        }
        ff.x += ff.vx * dt;
        ff.y += ff.vy * dt;
        if (ff.x < 16 || ff.x > this.width - 16) ff.vx *= -0.85;
        if (ff.y < 16 || ff.y > this.height - 16) ff.vy *= -0.85;
      }

      // Gossamer constellation links between neighboring wisps
      const activeLen = this.fireflies.length;
      for (let i = 0; i < activeLen; i += 1) {
        const a = this.fireflies[i];
        const aFade = clamp(a.life / 2.2, 0, 1);
        for (let j = i + 1; j < activeLen; j += 1) {
          const b = this.fireflies[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d < 92) {
            const lineAlpha = (1 - d / 92) * (0.24 + treble * 0.25) * aFade * clamp(b.life / 2.2, 0, 1);
            ctx.strokeStyle = hexToRgba(a.color, lineAlpha);
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      for (let i = 0; i < activeLen; i += 1) {
        const ff = this.fireflies[i];
        const fade = clamp(ff.life / 2.2, 0, 1);
        const pulse = 0.55 + 0.45 * Math.sin(tSec * ff.pulseSpeed + ff.pulsePhase);
        const r = ff.size * (2.6 + pulse * 1.4 + bass * 1.6);
        const grad = ctx.createRadialGradient(ff.x, ff.y, 0.2, ff.x, ff.y, r);
        grad.addColorStop(0, hexToRgba(ff.core, 0.95 * fade));
        grad.addColorStop(0.35, hexToRgba(ff.color, (0.68 + treble * 0.22) * fade * pulse));
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(ff.x, ff.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _updateAndDrawDust(ctx, dt, bass, treble) {
      const ch = this.chargeState;
      const pullActive = ch.holding && ch.charge > 0.02;
      const pullStrength = pullActive ? 340 + ch.charge * 920 : 0;

      for (let i = 0; i < MAX_DUST; i += 1) {
        const p = this.dustPool[i];
        if (!p.active) continue;
        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
          continue;
        }
        if (pullActive) {
          const dx = ch.x - p.x;
          const dy = ch.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (dist > 8 && dist < 290) {
            const nx = dx / dist;
            const ny = dy / dist;
            const falloff = 1 - dist / 290;
            // Inward gravity + swirling vortex tangential spin
            const swirl = pullStrength * (0.72 + ch.charge * 0.55) * falloff;
            p.vx += (nx * pullStrength * falloff - ny * swirl) * dt;
            p.vy += (ny * pullStrength * falloff + nx * swirl) * dt;
          } else if (dist <= 8) {
            // Consumed into glowing vortex singularity core
            p.active = false;
            continue;
          }
        }
        p.vx *= p.drag;
        p.vy = p.vy * p.drag + p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.spin += p.spinVel * dt;

        const alpha = clamp((p.life / p.maxLife) * (0.85 + treble * 0.15), 0, 1);
        const sz = p.size * (1 + bass * 0.22);

        if (p.kind === 2) {
          // Velocity-aligned shooting-star needle streak
          const tailX = p.x - clamp(p.vx * 0.045, -36, 36);
          const tailY = p.y - clamp(p.vy * 0.045, -36, 36);
          const sg = ctx.createLinearGradient(tailX, tailY, p.x, p.y);
          sg.addColorStop(0, hexToRgba(p.color, 0));
          sg.addColorStop(0.65, hexToRgba(p.color, alpha * 0.78));
          sg.addColorStop(1, hexToRgba("#ffffff", alpha));
          ctx.strokeStyle = sg;
          ctx.lineWidth = Math.max(1.1, sz * 1.15);
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        } else if (p.kind === 1) {
          // 4-point starlight sparkle
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.spin);
          ctx.fillStyle = hexToRgba(p.color, alpha);
          ctx.beginPath();
          const arm = sz * (2.1 + treble * 1.4);
          const waist = sz * 0.45;
          ctx.moveTo(0, -arm);
          ctx.lineTo(waist, -waist);
          ctx.lineTo(arm, 0);
          ctx.lineTo(waist, waist);
          ctx.lineTo(0, arm);
          ctx.lineTo(-waist, waist);
          ctx.lineTo(-arm, 0);
          ctx.lineTo(-waist, -waist);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else {
          ctx.fillStyle = hexToRgba(p.color, alpha);
          ctx.beginPath();
          ctx.arc(p.x, p.y, sz, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    _updateAndDrawVortex(ctx, dt, tSec, bass, mid, treble) {
      const ch = this.chargeState;
      if (!ch.holding) return;

      const nowReal = (typeof performance !== "undefined" ? performance.now() : Date.now()) * 0.001;
      ch.elapsed = ch.startedAt > 0 ? Math.max(0, nowReal - ch.startedAt) : ch.elapsed + dt;
      if (ch.elapsed < 0.16) return;

      // Ramps 0 -> 1 smoothly between 0.16s and ~1.41s (~1.4s total hold to full supernova!)
      ch.charge = clamp((ch.elapsed - 0.16) / 1.25, 0, 1);
      ch.vortexAngle += dt * (3.2 + ch.charge * 7.8 + mid * 2.5);

      const cx = ch.x;
      const cy = ch.y;
      const cVal = ch.charge;
      const curPal = this._getCursorPalette();

      // Continuously spawn swirling outer particles drawn inward toward the core
      ch.vortexSpawnTimer -= dt * (1 + cVal * 2.6 + treble * 0.8);
      if (ch.vortexSpawnTimer <= 0) {
        ch.vortexSpawnTimer = 0.038;
        const spawnCount = cVal > 0.65 ? 3 : 2;
        for (let k = 0; k < spawnCount; k += 1) {
          const ang = rand(0, Math.PI * 2);
          const spawnR = lerp(85, 195, cVal) * rand(0.7, 1.15);
          const sx = cx + Math.cos(ang) * spawnR;
          const sy = cy + Math.sin(ang) * spawnR;
          const tangentAng = ang + Math.PI * 0.62;
          const inSpd = rand(90, 175) * (0.6 + cVal * 0.7);
          this._spawnDust(
            sx,
            sy,
            Math.cos(tangentAng) * inSpd,
            Math.sin(tangentAng) * inSpd,
            rand(1.4, 3.0),
            rand(0.55, 1.05),
            curPal[Math.floor(Math.random() * curPal.length)],
            Math.random() > 0.35 ? 2 : 1,
            0,
            0.97
          );
        }
      }

      // Draw growing glowing cosmic vortex singularity & converging spiral arms
      const outerR = (38 + cVal * 95 + bass * 18) * (1 + Math.sin(tSec * 8) * 0.04 * cVal);
      const vGlow = ctx.createRadialGradient(cx, cy, 2, cx, cy, outerR * 1.45);
      vGlow.addColorStop(0, hexToRgba("#ffffff", 0.92 * clamp(0.35 + cVal * 0.65, 0, 1)));
      vGlow.addColorStop(0.24, hexToRgba(curPal[0], 0.72 * cVal + 0.12));
      vGlow.addColorStop(0.58, hexToRgba(curPal[1], 0.35 * cVal));
      vGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = vGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // 3 swirling spiral energy arms pulling inward
      for (let arm = 0; arm < 3; arm += 1) {
        const baseA = ch.vortexAngle + (Math.PI * 2 * arm) / 3;
        ctx.strokeStyle = hexToRgba(curPal[arm % curPal.length], 0.38 + cVal * 0.48);
        ctx.lineWidth = 1.4 + cVal * 2.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        const steps = 16;
        for (let st = 0; st <= steps; st += 1) {
          const f = st / steps;
          const r = lerp(outerR * 1.12, 6, f);
          const a = baseA + f * 3.1;
          const px = cx + Math.cos(a) * r;
          const py = cy + Math.sin(a) * r;
          if (st === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // Circular charge gauge halo around vortex core
      const gaugeR = 26 + cVal * 18 + bass * 6;
      ctx.strokeStyle = hexToRgba(curPal[2], 0.22);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, gaugeR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = hexToRgba(cVal >= 0.96 ? "#ffffff" : curPal[0], 0.65 + cVal * 0.32);
      ctx.lineWidth = 2.4 + cVal * 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, gaugeR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cVal);
      ctx.stroke();
    }

    _updateAndDrawCursor(ctx, dt, tSec, bass, mid, treble) {
      const p = this.lastPointer;
      const nowReal = (typeof performance !== "undefined" ? performance.now() : Date.now()) * 0.001;
      const curPal = this._getCursorPalette();
      const maxTrailAge = 0.48 + clamp(p.smoothSpeed / 2400, 0, 0.25) + bass * 0.14;

      // Age out old trail points even if pointer left canvas cleanly
      while (this.cursorTrail.length > 0 && nowReal - this.cursorTrail[0].t > maxTrailAge) {
        this.cursorTrail.shift();
      }

      this._cursorClickFlash = Math.max(0, this._cursorClickFlash - dt * 2.8);

      // Draw fluid multicolored shooting-star ribbon trail
      const tLen = this.cursorTrail.length;
      if (tLen >= 2) {
        for (let i = 1; i < tLen; i += 1) {
          const pt0 = this.cursorTrail[i - 1];
          const pt1 = this.cursorTrail[i];
          const ageFrac = clamp(1 - (nowReal - pt1.t) / maxTrailAge, 0, 1);
          const posFrac = i / tLen;
          const weight = ageFrac * posFrac;
          if (weight <= 0.015) continue;

          const colIdx = Math.floor((1 - posFrac) * (curPal.length - 0.01));
          const col = curPal[clamp(colIdx, 0, curPal.length - 1)];
          const speedBoost = clamp(pt1.speed / 900, 0, 1.35);

          // Outer chromatic bloom ribbon
          ctx.strokeStyle = hexToRgba(col, weight * (0.34 + speedBoost * 0.24 + treble * 0.15));
          ctx.lineWidth = (5 + posFrac * 12 + bass * 4 + speedBoost * 5) * ageFrac;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(pt0.x, pt0.y);
          ctx.lineTo(pt1.x, pt1.y);
          ctx.stroke();

          // Luminous inner starlight thread
          ctx.strokeStyle = hexToRgba(i > tLen - 5 ? "#ffffff" : col, weight * (0.72 + treble * 0.22));
          ctx.lineWidth = (1.3 + posFrac * 3.2 + speedBoost * 1.4) * ageFrac;
          ctx.beginPath();
          ctx.moveTo(pt0.x, pt0.y);
          ctx.lineTo(pt1.x, pt1.y);
          ctx.stroke();
        }
      }

      if (!p.active) return;

      // Zero-lag responsive chase for crisp glowing star head
      const followGain = clamp(1 - Math.exp(-dt * 44), 0.35, 1);
      p.headX = lerp(p.headX, p.x, followGain);
      p.headY = lerp(p.headY, p.y, followGain);
      p.smoothSpeed = Math.max(0, lerp(p.smoothSpeed, 0, dt * 7.5));

      const speedFactor = clamp(p.smoothSpeed / 650, 0, 1.6);

      // Gentle ambient resting sparkles when cursor slows or pauses
      const isResting = p.smoothSpeed < 65;
      this._idleSparkTimer -= dt * (1 + treble * 1.4 + mid * 0.8 + (isResting ? 0.5 : 0));
      if (this._idleSparkTimer <= 0) {
        this._idleSparkTimer = isResting ? 0.09 : 0.05;
        const ang = rand(0, Math.PI * 2);
        const rad = isResting ? rand(8, 28) : rand(2, 10);
        const col = curPal[Math.floor(Math.random() * curPal.length)];
        this._spawnDust(
          p.headX + Math.cos(ang) * rad,
          p.headY + Math.sin(ang) * rad,
          Math.cos(ang) * (isResting ? rand(6, 20) : rand(14, 42)),
          Math.sin(ang) * (isResting ? rand(6, 20) : rand(14, 42)) - (isResting ? 12 : 0),
          rand(1.1, 2.3),
          isResting ? rand(0.55, 1.15) : rand(0.35, 0.75),
          col,
          Math.random() > 0.3 ? 1 : 0,
          isResting ? -8 : 0,
          0.95
        );
      }

      const cx = p.headX;
      const cy = p.headY;

      // Fast shooting-star directional flare cone
      if (speedFactor > 0.25) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(p.angle);
        const tailLen = 36 + speedFactor * 92 + bass * 22;
        const coneGrad = ctx.createLinearGradient(0, 0, -tailLen, 0);
        coneGrad.addColorStop(0, hexToRgba("#ffffff", clamp(0.75 * speedFactor, 0, 0.85)));
        coneGrad.addColorStop(0.28, hexToRgba(curPal[1], clamp(0.55 * speedFactor, 0, 0.75)));
        coneGrad.addColorStop(0.65, hexToRgba(curPal[2], clamp(0.28 * speedFactor, 0, 0.5)));
        coneGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = coneGrad;
        ctx.beginPath();
        ctx.moveTo(4, 0);
        ctx.lineTo(-tailLen, -3.5 - speedFactor * 6);
        ctx.lineTo(-tailLen * 0.72, 0);
        ctx.lineTo(-tailLen, 3.5 + speedFactor * 6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Soft multi-layered cosmic bloom around star head
      const bloomR = 24 + bass * 18 + this._cursorClickFlash * 18 + speedFactor * 10;
      const bloomGrad = ctx.createRadialGradient(cx, cy, 1, cx, cy, bloomR);
      bloomGrad.addColorStop(0, hexToRgba("#ffffff", 0.96));
      bloomGrad.addColorStop(0.22, hexToRgba(curPal[0], 0.78));
      bloomGrad.addColorStop(0.55, hexToRgba(curPal[1], 0.34));
      bloomGrad.addColorStop(0.82, hexToRgba(curPal[2], 0.14));
      bloomGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = bloomGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, bloomR, 0, Math.PI * 2);
      ctx.fill();

      // Twinkling orbital ring around cursor star
      const ringR = 11 + bass * 6 + Math.sin(tSec * 3.4) * 1.4;
      ctx.strokeStyle = hexToRgba(curPal[2], 0.32 + treble * 0.25 + this._cursorClickFlash * 0.35);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // Primary 4-point + diagonal celestial star spikes
      const armMain = 14 + treble * 9 + bass * 5 + speedFactor * 5 + this._cursorClickFlash * 8;
      const armDiag = armMain * 0.56;
      const waist = 1.65 + bass * 0.8;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tSec * 0.65);

      const drawCross = (armLen, waistW, color, alpha) => {
        ctx.fillStyle = hexToRgba(color, alpha);
        ctx.beginPath();
        ctx.moveTo(0, -armLen);
        ctx.lineTo(waistW, -waistW);
        ctx.lineTo(armLen, 0);
        ctx.lineTo(waistW, waistW);
        ctx.lineTo(0, armLen);
        ctx.lineTo(-waistW, waistW);
        ctx.lineTo(-armLen, 0);
        ctx.lineTo(-waistW, -waistW);
        ctx.closePath();
        ctx.fill();
      };

      drawCross(armMain, waist, "#ffffff", 0.95);
      ctx.rotate(Math.PI / 4);
      drawCross(armDiag, waist * 0.75, curPal[1], 0.78);
      ctx.restore();
    }

    render(tNowSec, dtSec, audioFrame) {
      if (!this.canvas || !this.ctx) return;
      const tStart = typeof performance !== "undefined" ? performance.now() : Date.now();
      const dt = clamp(dtSec || 0.016, 0.001, 0.05);
      const ctx = this.ctx;

      if (this.clearFlash > 0) {
        this.clearFlash = Math.max(0, this.clearFlash - dt * 1.6);
      }

      const bass = audioFrame ? clamp((audioFrame.bass || 0) * 0.7 + (audioFrame.subBass || 0) * 0.5 + (audioFrame.beatPulse || 0) * 0.45, 0, 1.4) : 0.08;
      const mid = audioFrame ? clamp((audioFrame.mid || 0) * 0.65 + (audioFrame.vocals || 0) * 0.6, 0, 1.3) : 0.08;
      const treble = audioFrame ? clamp(audioFrame.treble || 0, 0, 1.3) : 0.06;

      // Audio beat pulse spawns extra glints on active entities!
      if (audioFrame && audioFrame.beat && tNowSec - this.lastBeatTrigger > 0.22) {
        this.lastBeatTrigger = tNowSec;
        if (this.flowers.length > 0) {
          const rf = this.flowers[Math.floor(Math.random() * this.flowers.length)];
          rf.pulse = Math.min(1.2, rf.pulse + 0.75);
        }
        if (this.crystals.length > 0) {
          const rc = this.crystals[Math.floor(Math.random() * this.crystals.length)];
          rc.resonance = Math.min(1.8, rc.resonance + 0.85);
        }
      }

      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.width, this.height);

      this._drawWorldAurora(ctx, tNowSec, bass, mid, treble);

      ctx.globalCompositeOperation = "lighter";
      this._updateAndDrawRays(ctx, dt, treble);
      this._updateAndDrawSigils(ctx, dt, mid, treble);
      this._updateAndDrawWaves(ctx, dt, bass, mid);
      this._updateAndDrawFlowers(ctx, dt, tNowSec, bass, mid, treble);
      this._updateAndDrawCrystals(ctx, dt, tNowSec, bass, treble);
      this._updateAndDrawButterflies(ctx, dt, tNowSec, bass, mid, treble);
      this._updateAndDrawComets(ctx, dt, mid, treble);
      this._updateAndDrawFireflies(ctx, dt, tNowSec, bass, mid, treble);
      this._updateAndDrawDust(ctx, dt, bass, treble);
      this._updateAndDrawVortex(ctx, dt, tNowSec, bass, mid, treble);
      this._updateAndDrawCursor(ctx, dt, tNowSec, bass, mid, treble);

      ctx.restore();

      const tEnd = typeof performance !== "undefined" ? performance.now() : Date.now();
      this.lastRenderMs = tEnd - tStart;
    }

    destroy() {
      if (typeof global.removeEventListener === "function") {
        global.removeEventListener("resize", this._boundResize);
      }
      this.clear(false);
    }
  }

  global.MagicUniverseEngine = MagicUniverseEngine;
  global.MAGIC_SPELL_TYPES = SPELL_TYPES;
  global.MAGIC_SPELL_LABELS = SPELL_LABELS;
})(typeof window !== "undefined" ? window : globalThis);
