/**
 * space_environment.js
 * Cinematic multi-environment universe renderer for the Music Studio.
 * Environments: 'moon', 'earth', 'saturn', 'deep_space', 'galaxy'.
 * Designed for 60 FPS hardware-accelerated 2D Canvas with pre-baked equirectangular
 * spherical textures, true 3D terminator shading, Rayleigh atmospheric limbs,
 * parallax depth planes, volumetric nebulae, and smoooth cross-fades.
 */
(function (global) {
  "use strict";

  const ENVIRONMENTS = [
    { id: "moon", label: "Moon Universe", subtitle: "Craters & Silver Limb" },
    { id: "deep_space", label: "Deep Space", subtitle: "Infinite Void & Meteors" },
    { id: "galaxy", label: "Galaxy", subtitle: "Spiral Core & Nebulae" },
    { id: "saturn", label: "Saturn Orbit", subtitle: "3D Rings & Golden Bands" },
    { id: "earth", label: "Earth from Space", subtitle: "Oceans, Clouds & Aurora" },
    { id: "purple_nebula", label: "Purple Nebula", subtitle: "Violet Clouds & Pulsars" },
    { id: "golden_cosmic", label: "Golden Cosmic Universe", subtitle: "Celestial Amber & Solaris" },
  ];

  const PLANET_POSITIONS = [
    { id: "edge", label: "Horizon Arc" },
    { id: "right", label: "Right Orbit" },
    { id: "left", label: "Left Orbit" },
    { id: "center", label: "Center Sphere" },
    { id: "bottom", label: "Low Horizon" },
  ];

  const DEFAULT_CONFIG = {
    environment: "moon",
    planetSize: 1.15,
    planetPosition: "edge",
    bgBrightness: 1.0,
    starDensity: 1.0,
    particleDensity: 1.0,
    rotationSpeed: 1.0,
    planetMovement: 1.0,
    animationSpeed: 1.0,
    nebulaIntensity: 1.0,
    glowIntensity: 1.0,
    audioReactiveIntensity: 1.0,
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(t) {
    const x = clamp(t, 0, 1);
    return x * x * (3 - 2 * x);
  }

  // Deterministic PRNG for seeded stars, craters, and planet features
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Seamless tileable 2D value noise (periodic along X for clean sphere wrapping!)
  function createPeriodicNoise(gridW, gridH, seed) {
    const rng = mulberry32(seed);
    const grid = new Float32Array(gridW * gridH);
    for (let i = 0; i < grid.length; i++) {
      grid[i] = rng();
    }
    return function sample(u, v) {
      // u wraps seamlessly in [0, 1), v clamps in [0, 1]
      const uu = ((u % 1) + 1) % 1;
      const vv = clamp(v, 0, 0.9999);
      const gx = uu * gridW;
      const gy = vv * (gridH - 1);
      const x0 = Math.floor(gx) % gridW;
      const x1 = (x0 + 1) % gridW;
      const y0 = Math.floor(gy);
      const y1 = Math.min(gridH - 1, y0 + 1);
      const fx = gx - Math.floor(gx);
      const fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const v00 = grid[y0 * gridW + x0];
      const v10 = grid[y0 * gridW + x1];
      const v01 = grid[y1 * gridW + x0];
      const v11 = grid[y1 * gridW + x1];
      return lerp(lerp(v00, v10, sx), lerp(v01, v11, sx), sy);
    };
  }

  function fbmPeriodic(noises, u, v) {
    let sum = 0;
    let amp = 0.52;
    let norm = 0;
    for (let i = 0; i < noises.length; i++) {
      sum += noises[i](u * (1 << i), v) * amp;
      norm += amp;
      amp *= 0.5;
    }
    return sum / norm;
  }

  // Shared NASA LRO real Moon equirectangular texture & precomputed 3D spherical projection LUTs
  const _REAL_MOON_MAP = {
    started: false,
    ready: false,
    width: 0,
    height: 0,
    rgb: null,   // Uint8ClampedArray (w * h * 3)
    luma: null,  // Float32Array (w * h)
  };
  const _MOON_LUTS = {};

  function _ensureRealMoonMapLoaded() {
    if (_REAL_MOON_MAP.started || typeof Image === "undefined") return;
    _REAL_MOON_MAP.started = true;
    try {
      const img = new Image();
      img.onload = function () {
        try {
          const w = img.naturalWidth || img.width || 1024;
          const h = img.naturalHeight || img.height || 512;
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const cx = c.getContext("2d");
          cx.drawImage(img, 0, 0, w, h);
          const raw = cx.getImageData(0, 0, w, h).data;
          const rgb = new Uint8ClampedArray(w * h * 3);
          const luma = new Float32Array(w * h);
          for (let i = 0, p = 0; i < w * h; i++, p += 4) {
            const r = raw[p];
            const g = raw[p + 1];
            const b = raw[p + 2];
            rgb[i * 3] = r;
            rgb[i * 3 + 1] = g;
            rgb[i * 3 + 2] = b;
            luma[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0;
          }
          _REAL_MOON_MAP.width = w;
          _REAL_MOON_MAP.height = h;
          _REAL_MOON_MAP.rgb = rgb;
          _REAL_MOON_MAP.luma = luma;
          _REAL_MOON_MAP.ready = true;
        } catch (_) {}
      };
      img.src = "/static/samples/moon_lro_map.jpg";
    } catch (_) {}
  }

  function _getMoonSphereLut(diskSize) {
    const key = diskSize;
    if (_MOON_LUTS[key]) return _MOON_LUTS[key];
    const half = diskSize * 0.5;
    const R = half - 2.0;
    // Slight axial tilt matching NASA lunar video (~9 deg) & sun from upper-right-front
    const tiltCos = Math.cos(0.16);
    const tiltSin = Math.sin(0.16);
    const sx = 0.8;
    const sy = -0.32;
    const sz = 0.44;
    const sNorm = Math.hypot(sx, sy, sz) || 1;
    const Lx = sx / sNorm;
    const Ly = sy / sNorm;
    const Lz = sz / sNorm;

    const total = diskSize * diskSize;
    const pixIdx = [];
    const lonFrac = [];
    const latFrac = [];
    const ndotlArr = [];
    const nxArr = [];
    const nyArr = [];
    const nzArr = [];
    const edgeArr = [];

    for (let y = 0; y < diskSize; y++) {
      const dy = y - half + 0.5;
      const ny = dy / R;
      for (let x = 0; x < diskSize; x++) {
        const dx = x - half + 0.5;
        const nx = dx / R;
        const rSq = nx * nx + ny * ny;
        const dist = Math.sqrt(rSq);
        if (dist > 1.0 + 1.4 / R) continue;
        const edgeA = clamp((1.0 - dist) * R * 1.2 + 0.65, 0, 1);
        if (edgeA <= 0.005) continue;

        const rClampedSq = Math.min(0.9992, rSq);
        const nz = Math.sqrt(1.0 - rClampedSq);
        // Axial tilt around X axis for realistic 3D libration angle
        const ty = ny * tiltCos - nz * tiltSin;
        const tz = ny * tiltSin + nz * tiltCos;
        const tx = nx;

        const lat = Math.asin(clamp(ty, -0.9999, 0.9999));
        const lon = Math.atan2(tx, tz);
        const ndotl = tx * Lx + ty * Ly + tz * Lz;

        pixIdx.push(y * diskSize + x);
        lonFrac.push(((lon / (Math.PI * 2)) % 1 + 1) % 1);
        latFrac.push(clamp(lat / Math.PI + 0.5, 0.001, 0.998));
        ndotlArr.push(ndotl);
        nxArr.push(tx);
        nyArr.push(ty);
        nzArr.push(tz);
        edgeArr.push(edgeA);
      }
    }

    const lut = {
      diskSize,
      count: pixIdx.length,
      pixIdx: new Int32Array(pixIdx),
      lonFrac: new Float32Array(lonFrac),
      latFrac: new Float32Array(latFrac),
      ndotl: new Float32Array(ndotlArr),
      nx: new Float32Array(nxArr),
      ny: new Float32Array(nyArr),
      nz: new Float32Array(nzArr),
      edgeA: new Float32Array(edgeArr),
    };
    _MOON_LUTS[key] = lut;
    return lut;
  }

  class SpaceEnvironmentRenderer {
    constructor(canvas, initialConfig = {}) {
      this.canvas = canvas;
      this.ctx = canvas ? canvas.getContext("2d", { alpha: false }) : null;
      this.config = { ...DEFAULT_CONFIG, ...initialConfig };

      this.width = 0;
      this.height = 0;
      this.dpr = 1;

      this.prevEnv = this.config.environment;
      this.targetEnv = this.config.environment;
      this.envTransition = 1.0; // 1.0 = settled on targetEnv

      this.planetAngle = 0.25;
      this.cloudAngle = 0.42;
      this.galaxyAngle = 0;
      this.lastTime = 0;

      // Smooth pointer parallax (-1 .. 1)
      this.pointerTarget = { x: 0, y: 0 };
      this.pointer = { x: 0, y: 0 };

      // Ambient pools
      this.stars = [];
      this.particles = [];
      this.shootingStars = [];
      this.nextMeteorIn = 2.6;

      // Audio-reactive visualizer state & pools
      this.vizConfig = global.AudioVisualizerEngine
        ? global.AudioVisualizerEngine.DEFAULT_VIZ_CONFIG
        : {};
      this.vizStyle = "bars";
      this.prevVizStyle = "bars";
      this.vizStyleTransition = 1.0;
      this._stageState = global.AudioVisualizerEngine
        ? global.AudioVisualizerEngine.createStageState()
        : { galaxyAngle: 0, particles: [] };
      this.explosionSparks = [];
      this.soundWaves = [];
      this.spectrumPhase = 0;
      this.ringPhase = 0;
      this.auroraPhase = 0;
      this.galaxyVibPhase = 0;
      this._waveCooldown = 0;
      this._explosionCooldown = 0;

      // Offscreen pre-baked canvases
      this._texturesReady = false;
      this._textures = {};
      this._offscreenSphere = null;
      this._offscreenCtx = null;
      this._moonDiskBuffers = {};

      _ensureRealMoonMapLoaded();
      this._initPools();
      this._buildPlanetTextures();
    }

    static get ENVIRONMENTS() {
      return ENVIRONMENTS;
    }

    static get PLANET_POSITIONS() {
      return PLANET_POSITIONS;
    }

    static get DEFAULT_CONFIG() {
      return { ...DEFAULT_CONFIG };
    }

    setConfig(partial) {
      if (!partial) return;
      if (partial.environment && partial.environment !== this.targetEnv) {
        this.prevEnv = this.envTransition > 0.45 ? this.targetEnv : this.prevEnv;
        this.targetEnv = partial.environment;
        this.envTransition = 0.0;
      }
      this.config = { ...this.config, ...partial };
    }

    setPointer(nx, ny) {
      this.pointerTarget.x = clamp(nx, -1, 1);
      this.pointerTarget.y = clamp(ny, -1, 1);
    }

    setVizConfig(vizConfig) {
      if (vizConfig && typeof vizConfig === "object") {
        this.vizConfig = vizConfig;
      }
    }

    setVizStyle(styleId) {
      const valid = ["bars", "waves", "circular", "particles", "neon", "galaxy"];
      if (!valid.includes(styleId) || styleId === this.vizStyle) return;
      this.prevVizStyle = this.vizStyle;
      this.vizStyle = styleId;
      this.vizStyleTransition = 0.0;
    }

    _getViz(id) {
      const entry = this.vizConfig && this.vizConfig[id];
      if (!entry) return { enabled: true, intensity: 1.0, speed: 1.0, glow: 1.0 };
      return {
        enabled: entry.enabled !== false,
        intensity: clamp(Number(entry.intensity) ?? 1.0, 0.05, 2.5),
        speed: clamp(Number(entry.speed) ?? 1.0, 0.1, 3.0),
        glow: clamp(Number(entry.glow) ?? 1.0, 0.0, 2.5),
      };
    }

    _getFocalPoint(w, h) {
      const envId = this.targetEnv || "moon";
      if (envId === "deep_space") {
        return {
          cx: w * 0.5 - this.pointer.x * 16,
          cy: h * 0.48 - this.pointer.y * 12,
          r: Math.min(w, h) * 0.24 * clamp(Number(this.config.planetSize) || 1.0, 0.4, 1.8),
        };
      }
      return this._getPlanetCenterAndRadius(envId, w, h);
    }

    _getThemeColorRgb() {
      switch (this.targetEnv) {
        case "earth":
          return "96, 188, 255";
        case "saturn":
          return "245, 206, 146";
        case "galaxy":
          return "178, 132, 255";
        case "purple_nebula":
          return "192, 118, 255";
        case "golden_cosmic":
          return "255, 206, 112";
        case "deep_space":
          return "162, 184, 255";
        case "moon":
        default:
          return "214, 226, 255";
      }
    }

    _initPools() {
      const rng = mulberry32(42917);
      // 380 multi-depth stars (rendered quantity scaled smoothly by starDensity)
      this.stars = [];
      const starColors = [
        "245, 248, 255",
        "210, 226, 255",
        "255, 238, 214",
        "198, 206, 255",
        "225, 200, 255",
      ];
      for (let i = 0; i < 420; i++) {
        const depth = 0.15 + Math.pow(rng(), 1.6) * 0.85;
        this.stars.push({
          x: rng(),
          y: rng(),
          depth,
          size: 0.45 + depth * 1.45,
          alpha: 0.28 + rng() * 0.65,
          twinkleSpeed: 0.8 + rng() * 2.4,
          twinklePhase: rng() * Math.PI * 2,
          color: starColors[Math.floor(rng() * starColors.length)],
          isBrightHero: i < 24,
        });
      }

      // 180 floating stardust / cosmic motes
      this.particles = [];
      for (let i = 0; i < 180; i++) {
        const z = 0.25 + rng() * 0.75;
        this.particles.push({
          x: rng(),
          y: rng(),
          vx: (rng() - 0.5) * 0.008,
          vy: -0.003 - rng() * 0.009,
          size: 0.7 + z * 2.1,
          z,
          alpha: 0.14 + rng() * 0.5,
          phase: rng() * Math.PI * 2,
          hueShift: rng(),
        });
      }
    }

    _makeCanvas(w, h) {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      return c;
    }

    _buildPlanetTextures() {
      if (this._texturesReady) return;
      this._texturesReady = true;

      // 1. MOON TEXTURE (512 x 256 tileable equirectangular strip)
      const mw = 512;
      const mh = 256;
      const moonCanvas = this._makeCanvas(mw, mh);
      const mCtx = moonCanvas.getContext("2d");
      const mImg = mCtx.createImageData(mw, mh);
      const mNoises = [
        createPeriodicNoise(10, 6, 101),
        createPeriodicNoise(22, 12, 202),
        createPeriodicNoise(48, 24, 303),
        createPeriodicNoise(96, 48, 404),
        createPeriodicNoise(160, 80, 409),
      ];

      // Generate seeded multi-scale sharp rocky craters with rim & deep shadow bevels
      const cRng = mulberry32(88421);
      const craters = [];
      for (let i = 0; i < 240; i++) {
        craters.push({
          u: cRng(),
          v: 0.06 + cRng() * 0.88,
          r: 0.006 + Math.pow(cRng(), 2.6) * 0.072,
          depth: 0.45 + cRng() * 0.75,
        });
      }

      for (let y = 0; y < mh; y++) {
        const v = y / (mh - 1);
        const latScale = Math.max(0.28, Math.sin(v * Math.PI));
        for (let x = 0; x < mw; x++) {
          const u = x / mw;
          const base = fbmPeriodic(mNoises, u, v);
          // Rich rocky maria + high-contrast highland ridges
          const maria = fbmPeriodic([mNoises[0], mNoises[1]], u + 0.18, v * 0.9);
          let lum = 148 + (base - 0.5) * 118;
          if (maria < 0.48) {
            const darkFactor = smoothstep((0.48 - maria) / 0.22);
            lum -= darkFactor * 64;
          }

          // Crisp sunlit lunar crater shading (deep shadowed inner edge + sharp bright outer rim)
          for (let ci = 0; ci < craters.length; ci++) {
            const cr = craters[ci];
            let du = u - cr.u;
            if (du > 0.5) du -= 1.0;
            if (du < -0.5) du += 1.0;
            const dux = Math.abs(du) * latScale * 2.0;
            const dv = v - cr.v;
            const distSq = dux * dux + dv * dv;
            const rSq = cr.r * cr.r;
            if (distSq < rSq * 1.35) {
              const d = Math.sqrt(distSq) / cr.r;
              const sunSide = (du * 0.7 + dv * 0.7) / (cr.r || 0.01);
              if (d < 0.78) {
                const bowl = (1 - (d / 0.78) * (d / 0.78)) * 34 * cr.depth;
                const bevel = clamp(sunSide, -1, 1) * 24 * cr.depth;
                lum = lum - bowl + bevel;
              } else if (d < 1.12) {
                const rim = Math.sin(((d - 0.78) / 0.34) * Math.PI) * (36 + clamp(-sunSide, -0.5, 1) * 20) * cr.depth;
                lum += rim;
              }
            }
          }

          const val = clamp(Math.round(lum), 22, 248);
          const idx = (y * mw + x) * 4;
          mImg.data[idx] = clamp(val + 1, 0, 255);
          mImg.data[idx + 1] = clamp(val + 2, 0, 255);
          mImg.data[idx + 2] = clamp(val + 7, 0, 255);
          mImg.data[idx + 3] = 255;
        }
      }
      mCtx.putImageData(mImg, 0, 0);
      this._textures.moon = moonCanvas;

      // 2. EARTH TEXTURE + CLOUD TEXTURE (512 x 256)
      const earthCanvas = this._makeCanvas(mw, mh);
      const eCtx = earthCanvas.getContext("2d");
      const eImg = eCtx.createImageData(mw, mh);

      const cloudCanvas = this._makeCanvas(mw, mh);
      const clCtx = cloudCanvas.getContext("2d");
      const clImg = clCtx.createImageData(mw, mh);

      const eNoises = [
        createPeriodicNoise(8, 5, 501),
        createPeriodicNoise(16, 10, 602),
        createPeriodicNoise(36, 20, 703),
        createPeriodicNoise(72, 40, 804),
      ];
      const clNoises = [
        createPeriodicNoise(10, 6, 901),
        createPeriodicNoise(22, 12, 902),
        createPeriodicNoise(48, 24, 903),
      ];

      for (let y = 0; y < mh; y++) {
        const v = y / (mh - 1);
        const polar = Math.abs(v - 0.5) * 2; // 0 equator .. 1 poles
        for (let x = 0; x < mw; x++) {
          const u = x / mw;
          const elev = fbmPeriodic(eNoises, u, v);
          const moisture = fbmPeriodic([eNoises[1], eNoises[2]], u + 0.37, v);
          const idx = (y * mw + x) * 4;

          let r, g, b;
          if (polar > 0.87 + (elev - 0.5) * 0.14) {
            // Polar ice cap
            r = 228;
            g = 238;
            b = 248;
          } else if (elev < 0.505) {
            // Deep to shallow sapphire ocean
            const shallow = smoothstep((elev - 0.32) / 0.185);
            r = Math.round(lerp(8, 28, shallow));
            g = Math.round(lerp(24, 86, shallow));
            b = Math.round(lerp(66, 152, shallow));
          } else {
            // Continents: lush forests, arid deserts, alpine peaks
            const alt = clamp((elev - 0.505) / 0.34, 0, 1);
            if (alt > 0.72) {
              r = 165;
              g = 158;
              b = 148;
            } else if (moisture < 0.45 && polar < 0.55) {
              // Desert ochre
              r = Math.round(lerp(138, 178, alt));
              g = Math.round(lerp(122, 150, alt));
              b = Math.round(lerp(84, 102, alt));
            } else {
              // Deep verdant emerald/olive land
              r = Math.round(lerp(28, 68, alt));
              g = Math.round(lerp(82, 118, alt));
              b = Math.round(lerp(42, 62, alt));
            }
          }

          eImg.data[idx] = r;
          eImg.data[idx + 1] = g;
          eImg.data[idx + 2] = b;
          eImg.data[idx + 3] = 255;

          // Separate wispy Earth cloud canopy
          const swirlU = u + Math.sin(v * Math.PI * 5) * 0.04;
          const clVal = fbmPeriodic(clNoises, swirlU, v);
          const clAlpha = clVal > 0.51 ? smoothstep((clVal - 0.51) / 0.25) * 215 : 0;
          clImg.data[idx] = 242;
          clImg.data[idx + 1] = 247;
          clImg.data[idx + 2] = 255;
          clImg.data[idx + 3] = Math.round(clAlpha);
        }
      }
      eCtx.putImageData(eImg, 0, 0);
      clCtx.putImageData(clImg, 0, 0);
      this._textures.earth = earthCanvas;
      this._textures.earthClouds = cloudCanvas;

      // 3. SATURN TEXTURE (512 x 256 banded golden gas giant)
      const satCanvas = this._makeCanvas(mw, mh);
      const sCtx = satCanvas.getContext("2d");
      const sImg = sCtx.createImageData(mw, mh);
      const sNoise = createPeriodicNoise(16, 16, 1205);
      for (let y = 0; y < mh; y++) {
        const v = y / (mh - 1);
        const polar = Math.abs(v - 0.5) * 2;
        for (let x = 0; x < mw; x++) {
          const u = x / mw;
          const turb = (sNoise(u * 2, v * 4) - 0.5) * 0.035;
          const bandCoord = (v + turb) * Math.PI * 16;
          const band = Math.sin(bandCoord) * 0.5 + Math.cos(bandCoord * 2.1 + 0.8) * 0.28;
          const storm = sNoise(u * 5 + 0.1, v * 3);
          const t = clamp(0.5 + band * 0.36 + (storm - 0.5) * 0.18, 0, 1);

          // Blend warm cream -> honey ochre -> bronze amber -> cool slate polar hexagon
          let r = lerp(176, 240, t);
          let g = lerp(142, 212, t);
          let b = lerp(96, 158, t);

          if (polar > 0.72) {
            const pf = smoothstep((polar - 0.72) / 0.28);
            r = lerp(r, 118, pf);
            g = lerp(g, 134, pf);
            b = lerp(b, 152, pf);
          }

          const idx = (y * mw + x) * 4;
          sImg.data[idx] = clamp(Math.round(r), 0, 255);
          sImg.data[idx + 1] = clamp(Math.round(g), 0, 255);
          sImg.data[idx + 2] = clamp(Math.round(b), 0, 255);
          sImg.data[idx + 3] = 255;
        }
      }
      sCtx.putImageData(sImg, 0, 0);
      this._textures.saturn = satCanvas;

      // Offscreen sphere compositing buffer
      this._offscreenSphere = this._makeCanvas(640, 640);
      this._offscreenCtx = this._offscreenSphere.getContext("2d");
    }

    _resizeIfNeeded() {
      if (!this.canvas) return false;
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width || window.innerWidth));
      const h = Math.max(240, Math.floor(rect.height || window.innerHeight));
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      if (w !== this.width || h !== this.height || dpr !== this.dpr) {
        this.width = w;
        this.height = h;
        this.dpr = dpr;
        this.canvas.width = Math.floor(w * dpr);
        this.canvas.height = Math.floor(h * dpr);
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return true;
      }
      return false;
    }

    _getPlanetCenterAndRadius(envId, w, h) {
      const sizeScale = clamp(Number(this.config.planetSize) || 1.0, 0.35, 2.0);
      const baseMin = Math.min(w, h);
      const pos = this.config.planetPosition || "edge";

      let r = baseMin * 0.34 * sizeScale;
      let cx = w * 0.72;
      let cy = h * 0.56;

      if (envId === "saturn") {
        // Slightly more compact core so 3D rings frame majestically
        r *= 0.68;
      }

      if (pos === "edge") {
        // Dramatic giant planet framing right beside the centered portrait without clipping into center
        if (envId === "moon") {
          r = baseMin * 0.42 * sizeScale;
          cx = w * 0.78;
          cy = h * 0.52;
        } else {
          r = baseMin * (envId === "saturn" ? 0.36 : 0.56) * sizeScale;
          cx = w * 0.84;
          cy = h * 0.68;
        }
      } else if (pos === "right") {
        cx = w * 0.74;
        cy = h * 0.5;
      } else if (pos === "left") {
        cx = w * 0.26;
        cy = h * 0.5;
      } else if (pos === "center") {
        cx = w * 0.5;
        cy = h * 0.48;
      } else if (pos === "bottom") {
        r = baseMin * (envId === "saturn" ? 0.42 : 0.68) * sizeScale;
        cx = w * 0.5;
        cy = h * 1.02;
      }

      // Subtle pointer parallax
      cx += this.pointer.x * -18;
      cy += this.pointer.y * -14;

      return { cx, cy, r };
    }

    /**
     * Render rotating equirectangular texture wrapped onto a lit 3D sphere offscreen,
     * then draw cleanly onto main canvas. Preserves crisp limb edges and spherical shading.
     */
    _drawSphericalPlanet(ctx, opts) {
      const {
        cx,
        cy,
        r,
        texCanvas,
        cloudCanvas = null,
        rotOffset = 0,
        cloudOffset = 0,
        rimColor = "180, 210, 255",
        rimStrength = 0.7,
        glowIntensity = 1.0,
        alpha = 1.0,
        cityLights = false,
      } = opts;

      if (r < 4 || alpha <= 0.01) return;

      const pad = Math.ceil(r * 0.48);
      const boxSize = Math.ceil(r * 2 + pad * 2);
      if (
        this._offscreenSphere.width !== boxSize ||
        this._offscreenSphere.height !== boxSize
      ) {
        this._offscreenSphere.width = boxSize;
        this._offscreenSphere.height = boxSize;
      }

      const oCtx = this._offscreenCtx;
      const mid = boxSize * 0.5;
      oCtx.clearRect(0, 0, boxSize, boxSize);

      // 1. Atmospheric halo behind sphere
      if (glowIntensity > 0.02) {
        const halo = oCtx.createRadialGradient(mid, mid, r * 0.78, mid, mid, r * 1.44);
        halo.addColorStop(0, `rgba(${rimColor}, ${0.34 * rimStrength * glowIntensity})`);
        halo.addColorStop(0.55, `rgba(${rimColor}, ${0.1 * rimStrength * glowIntensity})`);
        halo.addColorStop(1, `rgba(${rimColor}, 0)`);
        oCtx.fillStyle = halo;
        oCtx.beginPath();
        oCtx.arc(mid, mid, r * 1.44, 0, Math.PI * 2);
        oCtx.fill();
      }

      // 2. Clip to crisp planet sphere
      oCtx.save();
      oCtx.beginPath();
      oCtx.arc(mid, mid, r, 0, Math.PI * 2);
      oCtx.clip();

      // Draw wrapped equirectangular texture scrolled smoothly across sphere diameter
      const tw = texCanvas.width;
      const th = texCanvas.height;
      const drawW = r * 4; // Equator maps 2*r per half-sphere
      const drawH = r * 2;
      const scroll = (((rotOffset % 1) + 1) % 1) * drawW;

      // Subtle vertical bulge simulation: scale slightly horizontally to reduce polar pinch
      oCtx.drawImage(texCanvas, 0, 0, tw, th, mid - r - scroll, mid - r, drawW, drawH);
      oCtx.drawImage(texCanvas, 0, 0, tw, th, mid - r - scroll + drawW, mid - r, drawW, drawH);

      // Independent drifting cloud canopy (Earth)
      if (cloudCanvas) {
        const cw = cloudCanvas.width;
        const ch = cloudCanvas.height;
        const cScroll = (((cloudOffset % 1) + 1) % 1) * drawW;
        oCtx.globalAlpha = 0.86;
        oCtx.drawImage(cloudCanvas, 0, 0, cw, ch, mid - r - cScroll, mid - r, drawW, drawH);
        oCtx.drawImage(
          cloudCanvas,
          0,
          0,
          cw,
          ch,
          mid - r - cScroll + drawW,
          mid - r,
          drawW,
          drawH
        );
        oCtx.globalAlpha = 1.0;
      }

      // 3. Spherical 3D terminator lighting (sunlit top-left, deep shadow bottom-right)
      const lightX = mid - r * 0.44;
      const lightY = mid - r * 0.38;
      const shadowGrad = oCtx.createRadialGradient(
        lightX,
        lightY,
        r * 0.14,
        mid + r * 0.16,
        mid + r * 0.16,
        r * 1.18
      );
      shadowGrad.addColorStop(0.0, "rgba(255, 250, 240, 0.14)");
      shadowGrad.addColorStop(0.46, "rgba(18, 22, 38, 0.06)");
      shadowGrad.addColorStop(0.74, "rgba(6, 9, 20, 0.68)");
      shadowGrad.addColorStop(0.92, "rgba(2, 4, 10, 0.94)");
      shadowGrad.addColorStop(1.0, "rgba(1, 2, 7, 0.98)");
      oCtx.fillStyle = shadowGrad;
      oCtx.fillRect(mid - r, mid - r, r * 2, r * 2);

      // Optional warm city lights shimmering softly on Earth's dark night hemisphere
      if (cityLights) {
        const cityGrad = oCtx.createRadialGradient(
          mid + r * 0.48,
          mid + r * 0.34,
          r * 0.04,
          mid + r * 0.48,
          mid + r * 0.34,
          r * 0.56
        );
        cityGrad.addColorStop(0, "rgba(255, 198, 112, 0.22)");
        cityGrad.addColorStop(0.5, "rgba(255, 168, 86, 0.08)");
        cityGrad.addColorStop(1, "rgba(255, 150, 70, 0)");
        oCtx.globalCompositeOperation = "lighter";
        oCtx.fillStyle = cityGrad;
        oCtx.fillRect(mid - r, mid - r, r * 2, r * 2);
        oCtx.globalCompositeOperation = "source-over";
      }

      // 4. Inner Fresnel atmospheric limb glow on sunlit edge
      const limbGrad = oCtx.createRadialGradient(
        mid + r * 0.12,
        mid + r * 0.1,
        r * 0.72,
        mid,
        mid,
        r
      );
      limbGrad.addColorStop(0, `rgba(${rimColor}, 0)`);
      limbGrad.addColorStop(0.84, `rgba(${rimColor}, ${0.14 * rimStrength * glowIntensity})`);
      limbGrad.addColorStop(0.97, `rgba(${rimColor}, ${0.58 * rimStrength * glowIntensity})`);
      limbGrad.addColorStop(1, `rgba(${rimColor}, ${0.75 * rimStrength * glowIntensity})`);
      oCtx.globalCompositeOperation = "screen";
      oCtx.fillStyle = limbGrad;
      oCtx.fillRect(mid - r, mid - r, r * 2, r * 2);
      oCtx.globalCompositeOperation = "source-over";

      oCtx.restore();

      // Blit composited planet box centered on (cx, cy)
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.drawImage(this._offscreenSphere, cx - mid, cy - mid);
      ctx.restore();
    }

    _drawRealisticMoon(ctx, opts) {
      const {
        cx,
        cy,
        r,
        rotOffset = 0,
        rimColor = "226, 232, 248",
        rimStrength = 0.65,
        glowIntensity = 1.0,
        alpha = 1.0,
      } = opts;

      if (r < 4 || alpha <= 0.01) return;
      _ensureRealMoonMapLoaded();

      if (!_REAL_MOON_MAP.ready || !_REAL_MOON_MAP.rgb) {
        this._drawSphericalPlanet(ctx, {
          cx,
          cy,
          r,
          texCanvas: this._textures.moon,
          rotOffset,
          rimColor,
          rimStrength,
          glowIntensity,
          alpha,
        });
        return;
      }

      // Select cached power-friendly sphere buffer size matching visual scale cleanly
      const diskSize = r <= 125 ? 240 : 380;
      let buf = this._moonDiskBuffers[diskSize];
      if (!buf) {
        const c = document.createElement("canvas");
        c.width = diskSize;
        c.height = diskSize;
        const bCtx = c.getContext("2d");
        const img = bCtx.createImageData(diskSize, diskSize);
        buf = { canvas: c, ctx: bCtx, img, lastShift: -99999, lastGlow: -1 };
        this._moonDiskBuffers[diskSize] = buf;
      }

      const tw = _REAL_MOON_MAP.width;
      const th = _REAL_MOON_MAP.height;
      const rgb = _REAL_MOON_MAP.rgb;
      const luma = _REAL_MOON_MAP.luma;
      // Default rotation starts centered nicely on iconic near-side face (Mare Serenitatis, Mare Crisium & Tycho rays matching obRyQCqvGpg)
      const shiftFloat = (((0.56 + rotOffset) % 1) + 1) % 1;
      const shiftTex = Math.round(shiftFloat * tw);
      const qGlow = Math.round(clamp(glowIntensity, 0, 2) * 10);

      if (buf.lastShift !== shiftTex || buf.lastGlow !== qGlow) {
        buf.lastShift = shiftTex;
        buf.lastGlow = qGlow;
        const lut = _getMoonSphereLut(diskSize);
        const out = buf.img.data;
        const n = lut.count;
        const pixIdx = lut.pixIdx;
        const lonFrac = lut.lonFrac;
        const latFrac = lut.latFrac;
        const ndotlArr = lut.ndotl;
        const nzArr = lut.nz;
        const nxArr = lut.nx;
        const nyArr = lut.ny;
        const edgeArr = lut.edgeA;

        for (let i = 0; i < n; i++) {
          let tx = (Math.floor(lonFrac[i] * tw) + shiftTex) % tw;
          if (tx < 0) tx += tw;
          const ty = Math.min(th - 1, Math.floor(latFrac[i] * th));
          const texIdx = ty * tw + tx;

          const txR = (tx + 1) % tw;
          const tyD = Math.min(th - 1, ty + 1);
          const slopeX = (luma[ty * tw + txR] - luma[texIdx]) * 1.85;
          const slopeY = (luma[tyD * tw + tx] - luma[texIdx]) * 1.85;

          const bumpDot = ndotlArr[i] + slopeX * 0.78 - slopeY * 0.42;
          // Crisp spherical terminator falloff + deep earthshine matching 4K Moon video (obRyQCqvGpg)
          const lit = bumpDot > 0
            ? Math.pow(clamp(bumpDot / (0.18 + bumpDot * 0.65), 0, 1.04), 0.88)
            : 0;
          const earthshine = 0.042 + 0.022 * clamp(nzArr[i], 0, 1);
          const bright = clamp(earthshine + lit * (1.08 + 0.08 * qGlow / 10), 0.03, 1.24);

          // Strong mare-vs-highland albedo separation (deep dark basalt seas & bright silver-white rays)
          const p3 = texIdx * 3;
          let sr = rgb[p3] / 255.0;
          let sg = rgb[p3 + 1] / 255.0;
          let sb = rgb[p3 + 2] / 255.0;
          const avg = (sr + sg + sb) / 3.0;
          const contrastAlb = clamp(Math.pow(clamp((avg - 0.12) / 0.84, 0.015, 1.0), 1.68), 0.025, 1.0);
          const gain = avg > 0.001 ? contrastAlb / avg : 1.0;
          sr = clamp(sr * gain, 0, 1.15);
          sg = clamp(sg * gain, 0, 1.15);
          sb = clamp(sb * gain, 0, 1.15);

          // Cool silvery-violet titanium mineral sheen on dark maria & craters (matches reference 4K Moon)
          const mineral = (1.0 - lit) * 0.28 + clamp(0.45 - avg, 0, 0.4) * 0.42;
          const rimLit = Math.pow(clamp(1.0 - nzArr[i], 0, 1), 3.6) * clamp(nxArr[i] * 0.78 - nyArr[i] * 0.35 + 0.25, 0, 1);
          const outIdx = pixIdx[i] * 4;
          out[outIdx] = clamp(Math.round((sr * bright * (1.0 - mineral * 0.12) + rimLit * 0.14) * 255), 0, 255);
          out[outIdx + 1] = clamp(Math.round((sg * bright * (1.0 - mineral * 0.08) + rimLit * 0.15) * 255), 0, 255);
          out[outIdx + 2] = clamp(Math.round((sb * bright * (1.0 + mineral * 0.28) + rimLit * 0.22) * 255), 0, 255);
          out[outIdx + 3] = Math.round(edgeArr[i] * 255);
        }
        buf.ctx.putImageData(buf.img, 0, 0);
      }

      ctx.save();
      ctx.globalAlpha = alpha;
      // Subtle razor-thin silver limb aura (only visible around sunlit upper-right edge, zero fog!)
      if (glowIntensity > 0.05) {
        const limbAura = ctx.createRadialGradient(
          cx + r * 0.14,
          cy - r * 0.08,
          r * 0.92,
          cx + r * 0.14,
          cy - r * 0.08,
          r * 1.12
        );
        limbAura.addColorStop(0, `rgba(${rimColor}, ${clamp(0.16 * rimStrength * glowIntensity, 0, 0.38)})`);
        limbAura.addColorStop(0.55, `rgba(${rimColor}, ${clamp(0.05 * glowIntensity, 0, 0.15)})`);
        limbAura.addColorStop(1, `rgba(${rimColor}, 0)`);
        ctx.fillStyle = limbAura;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.14, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.drawImage(buf.canvas, cx - r, cy - r, r * 2, r * 2);
      ctx.restore();
    }

    static drawSharedMoonOrb(targetCtx, cx, cy, r, rotOffset = 0, glowIntensity = 1.0) {
      if (!SpaceEnvironmentRenderer._sharedMoonHelper) {
        const tmpCanvas = document.createElement("canvas");
        tmpCanvas.width = 4;
        tmpCanvas.height = 4;
        SpaceEnvironmentRenderer._sharedMoonHelper = new SpaceEnvironmentRenderer(tmpCanvas, { environment: "moon" });
      }
      const helper = SpaceEnvironmentRenderer._sharedMoonHelper;
      helper._drawRealisticMoon(targetCtx, {
        cx,
        cy,
        r,
        rotOffset,
        rimColor: "226, 234, 252",
        rimStrength: 0.78,
        glowIntensity,
        alpha: 1.0,
      });
    }

    /**
     * Draw Saturn with true 3D occluded rings:
     * 1. Back ring half (behind planet sphere + planet shadow cast across rings)
     * 2. Banded Saturn sphere
     * 3. Front ring half curving cleanly in front of Saturn
     */
    _drawSaturnWithRings(ctx, cx, cy, r, rotOffset, glowIntensity, alpha, tNow) {
      if (r < 4 || alpha <= 0.01) return;

      const tiltAngle = -0.34; // Classic 19.5 deg cosmic tilt
      const ringCompression = 0.3; // 3D perspective foreshortening

      const ringBands = [
        { inner: 1.24, outer: 1.44, color: "212, 186, 146", a: 0.24 },
        { inner: 1.46, outer: 1.88, color: "238, 214, 174", a: 0.62 }, // B Ring (bright)
        // Cassini Division dark gap around 1.88 - 1.98
        { inner: 1.98, outer: 2.34, color: "204, 182, 152", a: 0.44 }, // A Ring
        { inner: 2.40, outer: 2.44, color: "245, 232, 208", a: 0.32 }, // F Ring wisp
      ];

      const drawRingHalf = (isFront) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(cx, cy);
        ctx.rotate(tiltAngle);
        ctx.scale(1, ringCompression);

        const startA = isFront ? 0 : Math.PI;
        const endA = isFront ? Math.PI : Math.PI * 2;

        for (let i = 0; i < ringBands.length; i++) {
          const b = ringBands[i];
          const midR = ((b.inner + b.outer) * 0.5) * r;
          const lw = (b.outer - b.inner) * r;
          const shimmer = 0.92 + 0.08 * Math.sin(tNow * 0.7 + i * 1.4);
          ctx.beginPath();
          ctx.arc(0, 0, midR, startA, endA);
          ctx.strokeStyle = `rgba(${b.color}, ${clamp(b.a * shimmer * (0.75 + 0.25 * glowIntensity), 0, 0.92)})`;
          ctx.lineWidth = lw;
          ctx.stroke();
        }

        // Subtle Saturn shadow cast onto the back-right of the rings
        if (!isFront) {
          ctx.beginPath();
          ctx.arc(0, 0, r * 1.88, Math.PI * 1.72, Math.PI * 1.98);
          ctx.strokeStyle = "rgba(4, 6, 16, 0.72)";
          ctx.lineWidth = r * 1.3;
          ctx.stroke();
        }

        ctx.restore();
      };

      // Step 1: Back ring arc
      drawRingHalf(false);

      // Step 2: Saturn sphere
      this._drawSphericalPlanet(ctx, {
        cx,
        cy,
        r,
        texCanvas: this._textures.saturn,
        rotOffset,
        rimColor: "245, 212, 160",
        rimStrength: 0.65,
        glowIntensity,
        alpha,
      });

      // Step 3: Front ring arc overlapping planet face
      drawRingHalf(true);
    }

    _drawNebulaClouds(ctx, w, h, envId, alpha, tNow, energy) {
      const nebInt = clamp(Number(this.config.nebulaIntensity) ?? 1.0, 0, 2.2);
      if (nebInt <= 0.01 || alpha <= 0.01) return;

      const palettes = {
        moon: [
          { x: 0.22, y: 0.28, r: 0.42, c: "46, 54, 86", a: 0.05 },
          { x: 0.78, y: 0.72, r: 0.46, c: "62, 72, 108", a: 0.04 },
        ],
        earth: [
          { x: 0.25, y: 0.35, r: 0.5, c: "38, 128, 225", a: 0.18 },
          { x: 0.72, y: 0.24, r: 0.44, c: "75, 210, 190", a: 0.12 }, // Subtle aurora veil
        ],
        saturn: [
          { x: 0.28, y: 0.32, r: 0.48, c: "175, 132, 86", a: 0.14 },
          { x: 0.75, y: 0.62, r: 0.54, c: "130, 96, 185", a: 0.16 },
        ],
        deep_space: [
          { x: 0.32, y: 0.4, r: 0.55, c: "62, 74, 148", a: 0.11 },
          { x: 0.7, y: 0.65, r: 0.5, c: "105, 72, 158", a: 0.1 },
        ],
        galaxy: [
          { x: 0.5, y: 0.5, r: 0.62, c: "148, 92, 232", a: 0.26 },
          { x: 0.34, y: 0.38, r: 0.48, c: "68, 158, 245", a: 0.2 },
          { x: 0.68, y: 0.62, r: 0.46, c: "242, 135, 192", a: 0.16 },
        ],
        purple_nebula: [
          { x: 0.24, y: 0.32, r: 0.58, c: "146, 68, 238", a: 0.32 },
          { x: 0.78, y: 0.64, r: 0.6, c: "92, 108, 248", a: 0.24 },
          { x: 0.52, y: 0.22, r: 0.45, c: "212, 92, 228", a: 0.18 },
        ],
        golden_cosmic: [
          { x: 0.22, y: 0.28, r: 0.56, c: "242, 174, 72", a: 0.28 },
          { x: 0.78, y: 0.68, r: 0.58, c: "255, 214, 128", a: 0.22 },
          { x: 0.5, y: 0.55, r: 0.48, c: "136, 98, 212", a: 0.12 },
        ],
      };

      const clouds = palettes[envId] || palettes.moon;
      const px = this.pointer.x * -10;
      const py = this.pointer.y * -8;

      ctx.save();
      ctx.globalCompositeOperation = "screen";
      for (let i = 0; i < clouds.length; i++) {
        const cl = clouds[i];
        const driftX = Math.sin(tNow * 0.12 + i * 2.1) * 18;
        const driftY = Math.cos(tNow * 0.1 + i * 1.7) * 14;
        const cx = cl.x * w + driftX + px;
        const cy = cl.y * h + driftY + py;
        const rad = Math.max(w, h) * cl.r;
        const grad = ctx.createRadialGradient(cx, cy, rad * 0.04, cx, cy, rad);
        const effA = clamp(cl.a * nebInt * alpha * (0.85 + energy * 0.55), 0, 0.68);
        grad.addColorStop(0, `rgba(${cl.c}, ${effA})`);
        grad.addColorStop(0.5, `rgba(${cl.c}, ${effA * 0.42})`);
        grad.addColorStop(1, `rgba(${cl.c}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
    }

    _drawGalaxyEnvironment(ctx, w, h, alpha, tNow, energy, glowIntensity, vibState = null) {
      if (alpha <= 0.01) return;
      let { cx, cy, r } = this._getPlanetCenterAndRadius("galaxy", w, h);
      let vibRotation = 0;
      let vibScale = 1.0;
      if (vibState && vibState.enabled) {
        const vibAmp = (vibState.bass * 0.5 + vibState.beatPulse * 0.65) * vibState.intensity;
        cx += Math.sin(this.galaxyVibPhase * 2.4) * vibAmp * 5.0;
        cy += Math.cos(this.galaxyVibPhase * 1.9) * vibAmp * 4.0;
        vibScale = 1.0 + vibAmp * 0.055;
        vibRotation = Math.sin(this.galaxyVibPhase * 1.4) * vibAmp * 0.035;
      }
      const galRadius = r * 1.48 * vibScale;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(cx, cy);
      ctx.rotate(-0.42 + vibRotation); // Inclined spiral plane
      ctx.scale(1, 0.46); // Perspective depth compression
      ctx.rotate(this.galaxyAngle);
      ctx.globalCompositeOperation = "lighter";

      const vibGlow = vibState && vibState.enabled ? 1.0 + vibState.energy * 0.35 * vibState.glow : 1.0;

      // Luminous warm-gold + violet galactic core
      const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, galRadius * 0.55);
      coreGrad.addColorStop(0, `rgba(255, 244, 224, ${clamp(0.85 * glowIntensity * vibGlow, 0, 1)})`);
      coreGrad.addColorStop(0.22, `rgba(248, 198, 138, ${clamp(0.46 * glowIntensity * vibGlow, 0, 0.9)})`);
      coreGrad.addColorStop(0.55, `rgba(148, 108, 245, ${clamp(0.2 * glowIntensity * vibGlow, 0, 0.7)})`);
      coreGrad.addColorStop(1, "rgba(40, 30, 95, 0)");
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(0, 0, galRadius * 0.55, 0, Math.PI * 2);
      ctx.fill();

      // 4 Logarithmic spiral arms made of soft glowing dust knots & blue star clusters
      const arms = 4;
      const steps = 38;
      for (let arm = 0; arm < arms; arm++) {
        const baseTheta = (arm / arms) * Math.PI * 2;
        for (let s = 1; s <= steps; s++) {
          const frac = s / steps;
          const radius = galRadius * (0.08 + frac * 0.92);
          const theta = baseTheta + frac * 3.85;
          const x = Math.cos(theta) * radius;
          const y = Math.sin(theta) * radius;
          const knotR = galRadius * (0.14 - frac * 0.08) * (0.85 + 0.15 * Math.sin(tNow + s));
          const knotAlpha = (1 - frac * 0.78) * 0.11 * glowIntensity * (0.9 + energy * 0.3);

          const isInner = frac < 0.35;
          const col = isInner
            ? "245, 196, 152"
            : arm % 2 === 0
              ? "138, 128, 255"
              : "96, 196, 255";

          const kg = ctx.createRadialGradient(x, y, 0, x, y, knotR);
          kg.addColorStop(0, `rgba(${col}, ${clamp(knotAlpha, 0, 0.38)})`);
          kg.addColorStop(1, `rgba(${col}, 0)`);
          ctx.fillStyle = kg;
          ctx.beginPath();
          ctx.arc(x, y, knotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }

    _drawDeepSpaceAccents(ctx, w, h, alpha, dt, tNow, glowIntensity) {
      if (alpha <= 0.01) return;

      // Occasional distant golden/white meteors gliding cleanly across Deep Space
      this.nextMeteorIn -= dt;
      if (this.nextMeteorIn <= 0 && this.shootingStars.length < 3) {
        this.nextMeteorIn = 1.9 + Math.random() * 3.4;
        const startX = Math.random() * w * 0.8 + w * 0.1;
        const startY = Math.random() * h * 0.4;
        const speed = 420 + Math.random() * 280;
        const angle = Math.PI * (0.68 + Math.random() * 0.18);
        this.shootingStars.push({
          x: startX,
          y: startY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 0,
          maxLife: 0.75 + Math.random() * 0.45,
          len: 70 + Math.random() * 65,
        });
      }

      ctx.save();
      ctx.globalAlpha = alpha;
      for (let i = this.shootingStars.length - 1; i >= 0; i--) {
        const m = this.shootingStars[i];
        m.life += dt;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        if (m.life >= m.maxLife) {
          this.shootingStars.splice(i, 1);
          continue;
        }
        const env = Math.sin((m.life / m.maxLife) * Math.PI);
        const norm = Math.hypot(m.vx, m.vy) || 1;
        const tx = m.x - (m.vx / norm) * m.len;
        const ty = m.y - (m.vy / norm) * m.len;
        const grad = ctx.createLinearGradient(tx, ty, m.x, m.y);
        grad.addColorStop(0, "rgba(200, 220, 255, 0)");
        grad.addColorStop(1, `rgba(245, 248, 255, ${0.75 * env * glowIntensity})`);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(m.x, m.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawEnvironmentForeground(ctx, w, h, envId, alpha, dt, tNow, energy, glowIntensity, vibState = null) {
      if (alpha <= 0.01) return;

      const vibAngleJitter = vibState && vibState.enabled
        ? Math.sin(this.galaxyVibPhase * 2.1) * vibState.beatPulse * 0.008 * vibState.intensity
        : 0;
      const vibRadiusBoost = vibState && vibState.enabled
        ? 1.0 + vibState.beatPulse * 0.018 * vibState.intensity
        : 1.0;

      // Moon Universe background: Photorealistic 3D rotating NASA LRO Moon in crisp deep-black starry space (matching 4K Moon video)
      if (envId === "moon") {
        const { cx, cy, r } = this._getPlanetCenterAndRadius("moon", w, h);
        this._drawRealisticMoon(ctx, {
          cx,
          cy,
          r: r * vibRadiusBoost,
          rotOffset: this.planetAngle * 0.45 + vibAngleJitter,
          rimColor: "226, 234, 252",
          rimStrength: 0.72,
          glowIntensity,
          alpha,
        });
      } else if (envId === "earth") {
        const { cx, cy, r } = this._getPlanetCenterAndRadius("earth", w, h);
        this._drawSphericalPlanet(ctx, {
          cx,
          cy,
          r: r * vibRadiusBoost,
          texCanvas: this._textures.earth,
          cloudCanvas: this._textures.earthClouds,
          rotOffset: this.planetAngle + vibAngleJitter,
          cloudOffset: this.cloudAngle,
          rimColor: "92, 178, 255",
          rimStrength: 0.95,
          glowIntensity,
          alpha,
          cityLights: true,
        });
      } else if (envId === "saturn") {
        const { cx, cy, r } = this._getPlanetCenterAndRadius("saturn", w, h);
        this._drawSaturnWithRings(
          ctx,
          cx,
          cy,
          r * vibRadiusBoost,
          this.planetAngle * 0.8 + vibAngleJitter,
          glowIntensity,
          alpha,
          tNow
        );
      } else if (envId === "galaxy") {
        this._drawGalaxyEnvironment(ctx, w, h, alpha, tNow, energy, glowIntensity, vibState);
      } else if (envId === "deep_space") {
        this._drawDeepSpaceAccents(ctx, w, h, alpha, dt, tNow, glowIntensity);
      } else if (envId === "purple_nebula") {
        const { cx, cy, r } = this._getPlanetCenterAndRadius("purple_nebula", w, h);
        this._drawRealisticMoon(ctx, {
          cx,
          cy,
          r: r * 0.62 * vibRadiusBoost,
          rotOffset: this.planetAngle * 0.45 + vibAngleJitter,
          rimColor: "188, 118, 255",
          rimStrength: 0.92,
          glowIntensity,
          alpha: alpha * 0.92,
        });
        this._drawDeepSpaceAccents(ctx, w, h, alpha * 0.75, dt, tNow, glowIntensity);
      } else if (envId === "golden_cosmic") {
        const { cx, cy, r } = this._getPlanetCenterAndRadius("golden_cosmic", w, h);
        this._drawSphericalPlanet(ctx, {
          cx,
          cy,
          r: r * 0.74 * vibRadiusBoost,
          texCanvas: this._textures.saturn,
          rotOffset: this.planetAngle * 0.65 + vibAngleJitter,
          rimColor: "255, 206, 116",
          rimStrength: 0.95,
          glowIntensity,
          alpha,
        });
      }
    }

    /**
     * Visualizer 1: Aurora Flow (flowing multi-curtain space aurora reacting to mids/treble)
     */
    _drawAuroraVisualizer(ctx, w, h, audio, dt, baseGlow) {
      const cfg = this._getViz("auroraFlow");
      if (!cfg.enabled) return;
      this.auroraPhase += dt * cfg.speed * (0.45 + audio.energy * 1.15);

      const vocalLift = audio.vocals ?? audio.mid;
      const waveform = audio.waveform;
      const ribbons = [
        { yFrac: 0.24, c1: "64, 224, 198", c2: "138, 102, 255", amp: 44 },
        { yFrac: 0.36, c1: "110, 148, 255", c2: "212, 118, 245", amp: 56 },
      ];

      ctx.save();
      ctx.globalCompositeOperation = "screen";
      for (let i = 0; i < ribbons.length; i++) {
        const rb = ribbons[i];
        const amp = rb.amp * (0.52 + (vocalLift * 1.05 + audio.treble * 0.72) * cfg.intensity);
        const alpha = clamp(
          (0.08 + (audio.energy * 0.24 + vocalLift * 0.14 + audio.treble * 0.12) * cfg.intensity) * cfg.glow * baseGlow,
          0.02,
          0.54
        );
        const baseY = h * rb.yFrac + this.pointer.y * -14;
        const grad = ctx.createLinearGradient(0, baseY - amp * 1.4, w, baseY + amp * 1.4);
        grad.addColorStop(0, `rgba(${rb.c1}, 0)`);
        grad.addColorStop(0.28, `rgba(${rb.c1}, ${alpha})`);
        grad.addColorStop(0.7, `rgba(${rb.c2}, ${alpha * 0.9})`);
        grad.addColorStop(1, `rgba(${rb.c2}, 0)`);

        ctx.beginPath();
        ctx.moveTo(0, baseY + amp * 2);
        const segs = 36;
        for (let s = 0; s <= segs; s++) {
          const x = (s / segs) * w;
          const wfIdx = waveform && waveform.length ? Math.floor((s / segs) * (waveform.length - 1)) : 0;
          const wfHarmonic = waveform && waveform.length && audio.playing ? waveform[wfIdx] * 18 * cfg.intensity : 0;
          const wave =
            Math.sin(s * 0.3 + this.auroraPhase * (1 + i * 0.25)) * amp +
            Math.cos(s * 0.16 - this.auroraPhase * 0.7) * amp * 0.52 +
            wfHarmonic;
          ctx.lineTo(x, baseY + wave);
        }
        ctx.lineTo(w, baseY + amp * 2.4);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      }
      ctx.restore();
    }

    /**
     * Visualizer 2: Cosmic Pulse (radial bass aura behind & around planet limb)
     */
    _drawCosmicPulseVisualizer(ctx, cx, cy, r, audio, baseGlow) {
      const cfg = this._getViz("cosmicPulse");
      if (!cfg.enabled) return;

      const col = this._getThemeColorRgb();
      const pulseMag = clamp((audio.bass * 0.75 + audio.beatPulse * 0.55) * cfg.intensity, 0.03, 2.2);
      const outerR = r * (1.35 + pulseMag * 0.55);
      const alpha = clamp(0.14 * pulseMag * cfg.glow * baseGlow, 0.01, 0.62);

      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const g = ctx.createRadialGradient(cx, cy, r * 0.82, cx, cy, outerR);
      g.addColorStop(0, `rgba(${col}, ${alpha})`);
      g.addColorStop(0.45, `rgba(${col}, ${alpha * 0.45})`);
      g.addColorStop(1, `rgba(${col}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    /**
     * Visualizer 3: Sound Waves (circular traveling wave fronts emitted on beats/bass)
     */
    _drawSoundWavesVisualizer(ctx, cx, cy, r, w, h, audio, dt, baseGlow) {
      const cfg = this._getViz("soundWaves");
      if (!cfg.enabled) {
        this.soundWaves.length = 0;
        return;
      }
      this._waveCooldown = Math.max(0, this._waveCooldown - dt);
      if (
        audio.playing &&
        (audio.beat || (audio.bass > 0.36 && this._waveCooldown <= 0)) &&
        this.soundWaves.length < 10
      ) {
        this._waveCooldown = 0.28 / Math.max(0.4, cfg.speed);
        this.soundWaves.push({
          radius: r * 0.96,
          maxRadius: Math.max(w, h) * 0.82,
          speed: (180 + audio.bass * 240) * cfg.speed,
          strength: clamp(0.42 + audio.bass * 0.6, 0.2, 1.2) * cfg.intensity,
          col: this._getThemeColorRgb(),
        });
      }

      if (this.soundWaves.length === 0) return;
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      for (let i = this.soundWaves.length - 1; i >= 0; i--) {
        const sw = this.soundWaves[i];
        sw.radius += sw.speed * dt;
        const progress = (sw.radius - r * 0.95) / Math.max(120, sw.maxRadius - r * 0.95);
        if (progress >= 1.0) {
          this.soundWaves.splice(i, 1);
          continue;
        }
        const fade = Math.sin(progress * Math.PI) * (1 - progress * 0.6);
        const alpha = clamp(fade * 0.38 * sw.strength * cfg.glow * baseGlow, 0, 0.72);
        ctx.strokeStyle = `rgba(${sw.col}, ${alpha})`;
        ctx.lineWidth = 1.6 + (1 - progress) * 2.4 * cfg.intensity;
        ctx.beginPath();
        ctx.arc(cx, cy, sw.radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    /**
     * Visualizer 4: Energy Rings (expanding & contracting 3D tilted energy orbits)
     */
    _drawEnergyRingsVisualizer(ctx, cx, cy, r, audio, dt, baseGlow) {
      const cfg = this._getViz("energyRings");
      if (!cfg.enabled) return;

      this.ringPhase += dt * cfg.speed * (0.55 + audio.mid * 1.45);
      const col = this._getThemeColorRgb();
      const rings = 3;

      ctx.save();
      ctx.globalCompositeOperation = "screen";
      for (let i = 0; i < rings; i++) {
        const bandVal = i === 0 ? audio.bass : i === 1 ? audio.mid : audio.treble;
        const ringR =
          r * (1.16 + i * 0.22 + bandVal * 0.26 * cfg.intensity + audio.beatPulse * 0.08 * cfg.intensity);
        const tilt = -0.28 + i * 0.34;
        const alpha = clamp(
          (0.14 + bandVal * 0.38 * cfg.intensity) * cfg.glow * baseGlow,
          0.03,
          0.75
        );

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(tilt);
        ctx.scale(1, 0.36 + i * 0.08);
        ctx.beginPath();
        ctx.arc(0, 0, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${col}, ${alpha})`;
        ctx.lineWidth = 1.4 + bandVal * 2.2 * cfg.intensity;
        ctx.stroke();

        // Orbiting luminous energy node along each ring
        const nodeA = this.ringPhase * (i % 2 === 0 ? 1 : -0.82) + i * 2.1;
        const nx = Math.cos(nodeA) * ringR;
        const ny = Math.sin(nodeA) * ringR;
        ctx.fillStyle = `rgba(255, 255, 255, ${clamp(alpha * 1.4, 0, 0.95)})`;
        ctx.beginPath();
        ctx.arc(nx, ny, 2.4 + bandVal * 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    /**
     * Visualizer 5: Circular Spectrum (glowing harmonic audio rays around Moon/planet)
     */
    _drawCircularSpectrumVisualizer(ctx, cx, cy, r, audio, dt, baseGlow) {
      const cfg = this._getViz("circularSpectrum");
      if (!cfg.enabled) return;

      this.spectrumPhase += dt * cfg.speed * 0.22;
      const count = 64;
      const bins = audio.bins;
      const peaks = audio.peaks;
      const col = this._getThemeColorRgb();
      const baseR = r * 1.035;
      const circBoost = this.vizStyle === "circular" ? 1.28 : 1.0;
      const maxLen = Math.max(24, r * 0.44) * cfg.intensity * circBoost;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";

      for (let i = 0; i < count; i++) {
        const halfRatio = i < count / 2 ? i / (count / 2) : (count - 1 - i) / (count / 2);
        const binIdx = clamp(Math.floor(halfRatio * (bins.length - 1)), 0, bins.length - 1);
        const val = clamp(bins[binIdx] || 0.05, 0.03, 1.0);
        const pk = peaks && peaks.length ? clamp(peaks[binIdx] || val, val, 1.0) : val;
        // Bass rays surge deeper; treble tips stay delicate & needle-sharp
        const bassWeight = halfRatio < 0.28 ? 1.24 : 0.92;
        const len = 4 + val * maxLen * bassWeight * (audio.playing ? 1.0 : 0.42);
        const angle = (i / count) * Math.PI * 2 + this.spectrumPhase;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);

        const x1 = cx + cosA * baseR;
        const y1 = cy + sinA * baseR;
        const x2 = cx + cosA * (baseR + len);
        const y2 = cy + sinA * (baseR + len);

        const barAlpha = clamp((0.18 + val * 0.68) * cfg.glow * baseGlow, 0.04, 0.9);
        ctx.strokeStyle = `rgba(${col}, ${barAlpha})`;
        ctx.lineWidth = Math.max(1.3, r * (halfRatio < 0.25 ? 0.015 : halfRatio > 0.7 ? 0.008 : 0.011));
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Bright crown spark at peak radius
        if (pk > 0.36 && cfg.glow > 0.2) {
          const pkLen = 4 + pk * maxLen * bassWeight * (audio.playing ? 1.0 : 0.42);
          ctx.fillStyle = `rgba(255, 255, 255, ${clamp(barAlpha * 0.92, 0, 0.95)})`;
          ctx.beginPath();
          ctx.arc(cx + cosA * (baseR + pkLen + 2), cy + sinA * (baseR + pkLen + 2), halfRatio > 0.7 ? 1.2 : 1.7, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    /**
     * Visualizer 6: Particle Explosion (radial beat-triggered spark emitter)
     */
    _drawParticleExplosionVisualizer(ctx, cx, cy, r, audio, dt, baseGlow) {
      const cfg = this._getViz("particleExplosion");
      if (!cfg.enabled) {
        this.explosionSparks.length = 0;
        return;
      }

      this._explosionCooldown = Math.max(0, this._explosionCooldown - dt);
      if (audio.playing && audio.beat && this._explosionCooldown <= 0 && this.explosionSparks.length < 220) {
        this._explosionCooldown = 0.2 / Math.max(0.4, cfg.speed);
        const burstCount = Math.min(36, Math.max(10, Math.round(18 * cfg.intensity)));
        const col = this._getThemeColorRgb();
        for (let i = 0; i < burstCount; i++) {
          const theta = Math.random() * Math.PI * 2;
          const speed = (140 + Math.random() * 290) * cfg.speed * (0.7 + audio.bass * 0.7);
          const spawnR = r * (0.65 + Math.random() * 0.35);
          this.explosionSparks.push({
            x: cx + Math.cos(theta) * spawnR,
            y: cy + Math.sin(theta) * spawnR,
            vx: Math.cos(theta) * speed,
            vy: Math.sin(theta) * speed,
            size: (1.4 + Math.random() * 2.6) * (0.8 + cfg.intensity * 0.35),
            life: 0,
            maxLife: (0.75 + Math.random() * 0.7) / Math.max(0.5, cfg.speed * 0.7),
            col,
          });
        }
      }

      if (this.explosionSparks.length === 0) return;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const drag = Math.pow(0.28, dt);
      for (let i = this.explosionSparks.length - 1; i >= 0; i--) {
        const sp = this.explosionSparks[i];
        sp.life += dt;
        if (sp.life >= sp.maxLife) {
          this.explosionSparks.splice(i, 1);
          continue;
        }
        sp.vx *= drag;
        sp.vy *= drag;
        const px = sp.x;
        const py = sp.y;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;

        const env = 1 - sp.life / sp.maxLife;
        const alpha = clamp(env * env * 0.9 * cfg.glow * baseGlow, 0, 0.95);
        ctx.strokeStyle = `rgba(${sp.col}, ${alpha})`;
        ctx.lineWidth = sp.size * env;
        ctx.beginPath();
        ctx.moveTo(px - sp.vx * 0.025, py - sp.vy * 0.025);
        ctx.lineTo(sp.x, sp.y);
        ctx.stroke();

        ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size * env * 0.75, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    /**
     * Visualizer 7: Frequency Bars (ambient crystalline cosmic horizon spectrum)
     */
    _drawFrequencyBarsVisualizer(ctx, w, h, audio, baseGlow) {
      const cfg = this._getViz("frequencyBars");
      if (!cfg.enabled) return;

      const bins = audio.bins;
      const peaks = audio.peaks;
      const waveform = audio.waveform;
      const barCount = Math.min(64, bins.length);
      const col = this._getThemeColorRgb();
      const totalW = Math.min(w * 0.86, 1180);
      const startX = (w - totalW) * 0.5;
      const slotW = totalW / barCount;
      const barW = Math.max(2, slotW * 0.58);
      const baseY = h - 10;
      const maxH = Math.min(118, h * 0.17) * cfg.intensity;

      ctx.save();
      ctx.globalCompositeOperation = "screen";
      for (let i = 0; i < barCount; i++) {
        // Mirror around center for symmetric cosmic stage look (low frequencies centered strong)
        const mirrorIdx = Math.abs(i - (barCount - 1) * 0.5) / (barCount * 0.5);
        const binIdx = Math.floor(mirrorIdx * (bins.length - 1));
        const val = clamp(bins[binIdx] || 0.04, 0.03, 1.0);
        const pk = peaks && peaks.length ? clamp(peaks[binIdx] || val, val, 1.0) : val;
        const bh = 3 + val * maxH * (audio.playing ? 1.0 : 0.35);
        const pkH = 3 + pk * maxH * (audio.playing ? 1.0 : 0.35);
        const x = startX + i * slotW + (slotW - barW) * 0.5;
        const alpha = clamp((0.14 + val * 0.48) * cfg.glow * baseGlow, 0.02, 0.78);

        const g = ctx.createLinearGradient(0, baseY - bh, 0, baseY);
        g.addColorStop(0, `rgba(245, 248, 255, ${alpha})`);
        g.addColorStop(0.45, `rgba(${col}, ${alpha * 0.72})`);
        g.addColorStop(1, `rgba(${col}, 0.02)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, baseY - bh, barW, bh, 2);
        else ctx.rect(x, baseY - bh, barW, bh);
        ctx.fill();

        if (audio.playing && pk > 0.14) {
          ctx.fillStyle = `rgba(255, 255, 255, ${clamp(alpha * 0.95, 0.08, 0.88)})`;
          ctx.fillRect(x, baseY - pkH - 2, barW, 1.6);
        }
      }

      // Subtle fluid waveform crest above the horizon bars during live audio
      if (waveform && waveform.length && audio.playing) {
        ctx.beginPath();
        const midY = baseY - maxH * 0.52;
        const waveAmp = Math.max(14, maxH * 0.42);
        for (let s = 0; s < waveform.length; s++) {
          const wx = startX + (s / (waveform.length - 1)) * totalW;
          const wy = midY + waveform[s] * waveAmp;
          if (s === 0) ctx.moveTo(wx, wy);
          else ctx.lineTo(wx, wy);
        }
        ctx.strokeStyle = `rgba(220, 212, 255, ${clamp(0.28 * cfg.glow * baseGlow, 0.06, 0.55)})`;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();
    }

    /**
     * Draw whichever visualizer style (Bars / Waves / Circular / Particles / Neon EQ / Galaxy)
     * is currently active along the lower cosmic horizon with smooth cross-fade transitions.
     */
    _drawHorizonStageVisualizer(ctx, w, h, audio, tNow, dt, baseGlow) {
      const cfg = this._getViz("frequencyBars");
      const activeStyle = this.vizStyle || "bars";
      if (!cfg.enabled && activeStyle === "bars") return;

      const stageW = Math.min(w * 0.88, 1220);
      const stageH = Math.min(128, Math.max(82, h * 0.145));
      const startX = (w - stageW) * 0.5;
      const startY = h - stageH - 10;
      const stageAlpha = clamp(0.76 * (cfg.enabled ? cfg.glow : 0.85) * baseGlow, 0.22, 0.92);
      const sm = this.vizStyleTransition * this.vizStyleTransition * (3 - 2 * this.vizStyleTransition);

      const drawPass = (styleId, weight) => {
        if (weight <= 0.01) return;
        if (styleId === "bars" && this.prevVizStyle === "bars" && sm >= 0.99) {
          this._drawFrequencyBarsVisualizer(ctx, w, h, audio, baseGlow);
          return;
        }
        if (global.AudioVisualizerEngine && typeof global.AudioVisualizerEngine.drawStageStyle === "function") {
          global.AudioVisualizerEngine.drawStageStyle(
            ctx,
            startX,
            startY,
            stageW,
            stageH,
            styleId,
            audio,
            tNow,
            dt,
            this._stageState,
            stageAlpha * weight,
            { mirrorBars: true, maxBars: 64, barGap: 4, ampScale: clamp(cfg.intensity, 0.35, 1.8) }
          );
        } else if (styleId === "bars") {
          this._drawFrequencyBarsVisualizer(ctx, w, h, audio, baseGlow);
        }
      };

      if (sm < 0.999 && this.prevVizStyle !== activeStyle) {
        drawPass(this.prevVizStyle, 1.0 - sm);
      }
      drawPass(activeStyle, sm);
    }

    render(tNowMs, audioInput = 0.15) {
      if (!this.ctx || !this.canvas) return;
      this._resizeIfNeeded();

      const w = this.width;
      const h = this.height;
      const animSpeed = clamp(Number(this.config.animationSpeed) ?? 1.0, 0.05, 3.0);
      const tNow = (tNowMs || performance.now()) * 0.001;
      const rawDt = this.lastTime > 0 ? clamp(tNow - this.lastTime, 0.001, 0.06) : 0.016;
      this.lastTime = tNow;
      const dt = rawDt * animSpeed;

      const reactScale = clamp(Number(this.config.audioReactiveIntensity) ?? 1.0, 0.0, 2.2);

      // Normalize backward-compatible numeric energy OR full AudioVisualizerEngine snapshot
      const baseAudio =
        typeof audioInput === "object" && audioInput !== null
          ? audioInput
          : {
              playing: false,
              subBass: Number(audioInput) || 0.12,
              bass: Number(audioInput) || 0.14,
              lowMid: Number(audioInput) || 0.14,
              vocals: Number(audioInput) || 0.14,
              mid: Number(audioInput) || 0.14,
              treble: Number(audioInput) || 0.12,
              energy: Number(audioInput) || 0.14,
              beat: false,
              beatPulse: 0,
              bins: new Float32Array(64).fill(0.08),
              peaks: new Float32Array(64).fill(0.08),
              waveform: new Float32Array(128),
            };

      // Scale reactive components cleanly by audioReactiveIntensity while keeping serene idle drift
      const scaledAudio = {
        ...baseAudio,
        subBass: baseAudio.playing ? clamp(0.06 + (baseAudio.subBass ?? baseAudio.bass) * reactScale, 0, 1.5) : 0.05,
        bass: baseAudio.playing ? clamp(0.08 + baseAudio.bass * reactScale, 0, 1.5) : 0.06,
        lowMid: baseAudio.playing ? clamp(0.07 + (baseAudio.lowMid ?? baseAudio.mid) * reactScale, 0, 1.5) : 0.06,
        vocals: baseAudio.playing ? clamp(0.08 + (baseAudio.vocals ?? baseAudio.mid) * reactScale, 0, 1.5) : 0.06,
        mid: baseAudio.playing ? clamp(0.08 + baseAudio.mid * reactScale, 0, 1.5) : 0.06,
        treble: baseAudio.playing ? clamp(0.06 + baseAudio.treble * reactScale, 0, 1.5) : 0.05,
        energy: baseAudio.playing ? clamp(0.08 + baseAudio.energy * reactScale, 0, 1.5) : 0.08,
        beat: Boolean(baseAudio.playing && baseAudio.beat && reactScale > 0.08),
        beatPulse: baseAudio.playing ? clamp((baseAudio.beatPulse || 0) * reactScale, 0, 1.8) : 0,
      };
      const audio = scaledAudio;

      const vibCfg = this._getViz("galaxyVibration");
      const pulseCfg = this._getViz("cosmicPulse");
      const energy = clamp(Number(audio.energy) || 0.12, 0, 1.5);

      if (vibCfg.enabled) {
        this.galaxyVibPhase += dt * vibCfg.speed * (1.2 + energy * 3.0);
      }

      // Smooth pointer parallax easing
      this.pointer.x += (this.pointerTarget.x - this.pointer.x) * Math.min(1, rawDt * 4.5);
      this.pointer.y += (this.pointerTarget.y - this.pointer.y) * Math.min(1, rawDt * 4.5);

      const rotSpeed = clamp(Number(this.config.rotationSpeed) ?? 1.0, 0, 3.0);
      const planetMove = clamp(Number(this.config.planetMovement) ?? 1.0, 0, 3.0);
      const bgBright = clamp(Number(this.config.bgBrightness) ?? 1.0, 0.2, 2.0);
      const starDensity = clamp(Number(this.config.starDensity) ?? 1.0, 0.15, 2.5);
      const particleDensity = clamp(Number(this.config.particleDensity) ?? 1.0, 0.05, 2.5);
      const baseGlow = clamp(Number(this.config.glowIntensity) ?? 1.0, 0, 2.2);
      const pulseGlowLift = pulseCfg.enabled
        ? 1.0 + (audio.bass * 0.52 + audio.beatPulse * 0.42) * pulseCfg.intensity * pulseCfg.glow
        : 1.0;
      const glowIntensity = baseGlow * pulseGlowLift;

      // Advance planet & cloud rotation
      const vibSpinBoost = vibCfg.enabled ? energy * 0.55 * vibCfg.speed * vibCfg.intensity : 0;
      const musicSpinBoost = 1.0 + energy * 0.35 + vibSpinBoost;
      this.planetAngle += dt * 0.009 * rotSpeed * planetMove * musicSpinBoost;
      this.cloudAngle += dt * 0.013 * rotSpeed * planetMove * musicSpinBoost;
      this.galaxyAngle += dt * 0.045 * rotSpeed * planetMove * musicSpinBoost;

      const vibState = vibCfg.enabled
        ? {
            enabled: true,
            bass: audio.bass,
            beatPulse: audio.beatPulse,
            energy,
            intensity: vibCfg.intensity,
            glow: vibCfg.glow,
          }
        : null;

      // Crossfade progression
      if (this.envTransition < 1.0) {
        this.envTransition = Math.min(1.0, this.envTransition + dt * 0.95);
      }
      if (this.vizStyleTransition < 1.0) {
        this.vizStyleTransition = Math.min(1.0, this.vizStyleTransition + rawDt * 2.4);
      }
      const mix = smoothstep(this.envTransition);

      const ctx = this.ctx;

      // 1. Deep space cosmic gradient base (moon mode uses crisp deep black like 4K lunar space photography)
      const isMoonEnv = this.targetEnv === "moon";
      const baseTopR = Math.round(clamp((isMoonEnv ? 2 : 5) * bgBright, 1, 28));
      const baseTopG = Math.round(clamp((isMoonEnv ? 3 : 7) * bgBright, 1, 34));
      const baseTopB = Math.round(clamp((isMoonEnv ? 6 : 18) * bgBright, 2, 62));

      const baseBotR = Math.round(clamp((isMoonEnv ? 5 : 10) * bgBright, 2, 42));
      const baseBotG = Math.round(clamp((isMoonEnv ? 7 : 14) * bgBright, 2, 52));
      const baseBotB = Math.round(clamp((isMoonEnv ? 12 : 34) * bgBright, 4, 88));

      const bgGrad = ctx.createRadialGradient(
        w * (0.5 + this.pointer.x * 0.04),
        h * (0.42 + this.pointer.y * 0.04),
        Math.min(w, h) * 0.05,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.9
      );
      bgGrad.addColorStop(0, `rgb(${baseBotR}, ${baseBotG}, ${baseBotB})`);
      bgGrad.addColorStop(0.55, `rgb(${baseTopR}, ${baseTopG}, ${baseTopB})`);
      bgGrad.addColorStop(1, "rgb(2, 3, 8)");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // 2. Parallax Starfield
      const starCount = Math.min(
        this.stars.length,
        Math.max(24, Math.floor(165 * starDensity))
      );
      for (let i = 0; i < starCount; i++) {
        const s = this.stars[i];
        // Continuous slow cosmic drift + pointer depth parallax
        const sx =
          (((s.x + tNow * 0.0012 * s.depth * (0.4 + rotSpeed * 0.6)) % 1) + 1) % 1;
        const px = sx * w - this.pointer.x * 26 * s.depth;
        const py = s.y * h - this.pointer.y * 20 * s.depth;

        const twinkle =
          0.62 + 0.38 * Math.sin(tNow * animSpeed * s.twinkleSpeed + s.twinklePhase);
        const beatStarBoost = 1.0 + audio.beatPulse * 0.45 + audio.treble * 0.22;
        const alpha = clamp(
          s.alpha * twinkle * (0.7 + 0.3 * bgBright) * (0.84 + energy * 0.36) * beatStarBoost,
          0.04,
          0.99
        );

        ctx.fillStyle = `rgba(${s.color}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(px, py, s.size * (1 + audio.beatPulse * 0.22), 0, Math.PI * 2);
        ctx.fill();

        // Subtle 4-point diffraction cross on hero stars (pulses with beat)
        if (s.isBrightHero && s.size > 1.25 && glowIntensity > 0.3) {
          const spike = s.size * (3.6 + glowIntensity * 2.2 + audio.beatPulse * 2.8) * twinkle;
          ctx.strokeStyle = `rgba(${s.color}, ${alpha * 0.35})`;
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(px - spike, py);
          ctx.lineTo(px + spike, py);
          ctx.moveTo(px, py - spike);
          ctx.lineTo(px, py + spike);
          ctx.stroke();
        }
      }

      // 3. Volumetric Nebula Clouds (with cross-fade between prevEnv -> targetEnv)
      if (mix < 0.999 && this.prevEnv !== this.targetEnv) {
        this._drawNebulaClouds(ctx, w, h, this.prevEnv, 1 - mix, tNow, energy);
      }
      this._drawNebulaClouds(ctx, w, h, this.targetEnv, mix, tNow, energy);

      // Visualizer: Flowing Aurora curtains (behind primary planet)
      this._drawAuroraVisualizer(ctx, w, h, audio, dt, baseGlow);

      const { cx: focalX, cy: focalY, r: focalR } = this._getFocalPoint(w, h);

      // Visualizer: Cosmic Pulse aura & Sound Waves emanating behind planet edge
      this._drawCosmicPulseVisualizer(ctx, focalX, focalY, focalR, audio, baseGlow);
      this._drawSoundWavesVisualizer(ctx, focalX, focalY, focalR, w, h, audio, dt, baseGlow);

      // 4. Primary Environment Foreground (Planet / Saturn Rings / Galaxy / Deep Space Meteors)
      if (mix < 0.999 && this.prevEnv !== this.targetEnv) {
        this._drawEnvironmentForeground(
          ctx,
          w,
          h,
          this.prevEnv,
          1 - mix,
          dt,
          tNow,
          energy,
          glowIntensity,
          vibState
        );
      }
      this._drawEnvironmentForeground(
        ctx,
        w,
        h,
        this.targetEnv,
        mix,
        dt,
        tNow,
        energy,
        glowIntensity,
        vibState
      );

      // Visualizers around & over the cosmos: Circular Spectrum, Energy Rings, Beat Explosions, Horizon Stage
      this._drawCircularSpectrumVisualizer(ctx, focalX, focalY, focalR, audio, dt, baseGlow);
      this._drawEnergyRingsVisualizer(ctx, focalX, focalY, focalR, audio, dt, baseGlow);
      this._drawParticleExplosionVisualizer(ctx, focalX, focalY, focalR, audio, dt, baseGlow);
      this._drawHorizonStageVisualizer(ctx, w, h, audio, tNow, dt, baseGlow);

      // 5. Floating luminous cosmic dust & foreground motes
      const pCount = Math.min(
        this.particles.length,
        Math.floor(72 * particleDensity)
      );
      if (pCount > 0) {
        ctx.save();
        ctx.globalCompositeOperation = "screen";
        for (let i = 0; i < pCount; i++) {
          const p = this.particles[i];
          const speedMul = 0.55 + energy * 1.15;
          p.x = (((p.x + p.vx * dt * speedMul) % 1) + 1) % 1;
          p.y = (((p.y + p.vy * dt * speedMul) % 1) + 1) % 1;

          const x = p.x * w - this.pointer.x * 38 * p.z;
          const y = p.y * h - this.pointer.y * 28 * p.z;
          const pulse = 0.6 + 0.4 * Math.sin(tNow * 1.8 + p.phase);
          const pa = clamp(p.alpha * pulse * (0.7 + 0.45 * glowIntensity), 0, 0.85);
          const col =
            this.targetEnv === "saturn" || this.targetEnv === "golden_cosmic"
              ? "255, 218, 152"
              : this.targetEnv === "earth"
                ? "138, 206, 255"
                : this.targetEnv === "galaxy" || this.targetEnv === "purple_nebula"
                  ? "204, 152, 255"
                  : "220, 232, 255";

          const g = ctx.createRadialGradient(x, y, 0, x, y, p.size * 2.6);
          g.addColorStop(0, `rgba(255, 255, 255, ${pa})`);
          g.addColorStop(0.4, `rgba(${col}, ${pa * 0.55})`);
          g.addColorStop(1, `rgba(${col}, 0)`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, p.size * 2.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
  }

  global.SpaceEnvironmentRenderer = SpaceEnvironmentRenderer;
})(window);
