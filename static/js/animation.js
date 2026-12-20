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

  const SEASONAL_EFFECT_DEFAULTS = {
    autumn_fall: { enabled: false, intensity: 1.0, speed: 1.0 },
    winter_snowfall: { enabled: false, intensity: 1.0, speed: 1.0 },
    spring_blossom: { enabled: false, intensity: 1.0, speed: 1.0 },
    summer_golden_hour: { enabled: false, intensity: 1.0, speed: 1.0 },
    monsoon_rain: { enabled: false, intensity: 1.0, speed: 1.0 },
    firefly_night: { enabled: false, intensity: 1.0, speed: 1.0 },
    blossom_storm: { enabled: false, intensity: 1.0, speed: 1.0 },
    winter_blizzard: { enabled: false, intensity: 1.0, speed: 1.0 },
    autumn_breeze: { enabled: false, intensity: 1.0, speed: 1.0 },
    enchanted_nature: { enabled: false, intensity: 1.0, speed: 1.0 },
  };

  const INTRO_SCENE_DEFAULTS = [
    { id: "particle_awakening", label: "Infinite Void / Awakening", enabled: true, duration: 1.2 },
    { id: "cosmic_vortex", label: "Cosmic Vortex", enabled: true, duration: 1.4 },
    { id: "energy_portal", label: "Energy Portal", enabled: true, duration: 1.1 },
    { id: "portrait_formation", label: "Portrait Formation", enabled: true, duration: 2.5 },
    { id: "facial_outline", label: "Divine Tracing", enabled: true, duration: 1.3 },
    { id: "final_burst", label: "Grand Reveal", enabled: true, duration: 1.0 },
    { id: "living_transition", label: "Living Portrait Transition", enabled: true, duration: 0.8 },
  ];

  const INTRO_COLORS = {
    gold_warm: {
      c0: "rgba(255, 252, 232, 1.0)",
      c1: "rgba(255, 214, 108, 0.85)",
      c2: "rgba(255, 168, 48, 0.22)",
      s0: "rgba(255, 255, 255, 1.0)",
      s1: "rgba(255, 240, 205, 0.82)",
      s2: "rgba(255, 218, 148, 0.20)",
      rgb1: "255, 214, 114",
      rgb2: "255, 246, 222",
    },
    astral_violet: {
      c0: "rgba(248, 242, 255, 1.0)",
      c1: "rgba(176, 134, 255, 0.85)",
      c2: "rgba(104, 88, 244, 0.24)",
      s0: "rgba(240, 248, 255, 1.0)",
      s1: "rgba(122, 178, 255, 0.82)",
      s2: "rgba(86, 134, 246, 0.20)",
      rgb1: "176, 134, 255",
      rgb2: "126, 184, 255",
    },
    emerald_gold: {
      c0: "rgba(242, 255, 246, 1.0)",
      c1: "rgba(114, 242, 168, 0.84)",
      c2: "rgba(62, 188, 132, 0.22)",
      s0: "rgba(255, 252, 234, 1.0)",
      s1: "rgba(255, 222, 122, 0.84)",
      s2: "rgba(232, 174, 62, 0.20)",
      rgb1: "128, 244, 174",
      rgb2: "255, 224, 128",
    },
    aurora_cyan: {
      c0: "rgba(240, 254, 255, 1.0)",
      c1: "rgba(102, 236, 255, 0.85)",
      c2: "rgba(58, 166, 238, 0.24)",
      s0: "rgba(245, 246, 255, 1.0)",
      s1: "rgba(148, 168, 255, 0.82)",
      s2: "rgba(96, 124, 242, 0.20)",
      rgb1: "102, 236, 255",
      rgb2: "152, 176, 255",
    },
    crimson_amber: {
      c0: "rgba(255, 244, 242, 1.0)",
      c1: "rgba(255, 112, 118, 0.85)",
      c2: "rgba(214, 52, 74, 0.24)",
      s0: "rgba(255, 250, 236, 1.0)",
      s1: "rgba(255, 192, 92, 0.84)",
      s2: "rgba(232, 122, 42, 0.22)",
      rgb1: "255, 118, 124",
      rgb2: "255, 198, 102",
    },
    monochrome_ice: {
      c0: "rgba(255, 255, 255, 1.0)",
      c1: "rgba(222, 230, 244, 0.84)",
      c2: "rgba(164, 176, 198, 0.22)",
      s0: "rgba(255, 255, 255, 1.0)",
      s1: "rgba(242, 246, 255, 0.82)",
      s2: "rgba(196, 206, 224, 0.20)",
      rgb1: "238, 244, 255",
      rgb2: "204, 214, 232",
    },
  };

  const ORBITAL_CONFIG_DEFAULTS = {
    overall_speed: 1.0,
    tilt: 1.0,
    orbital_angle: 0.0,
    particle_density: 1.0,
    trail_intensity: 1.0,
    core_intensity: 1.0,
    ring1_enabled: true,
    ring1_speed: 1.15,
    ring1_glow: 1.0,
    ring2_enabled: true,
    ring2_speed: -1.35,
    ring2_glow: 1.0,
    ring3_enabled: true,
    ring3_speed: 0.85,
    ring3_glow: 1.0,
    core_enabled: true,
    trails_enabled: true,
    particles_enabled: true,
    rays_enabled: true,
  };

  function cloneOrbitalConfig(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const num = (v, lo, hi, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
    };
    const flag = (k) => (src[k] !== undefined ? Boolean(src[k]) : ORBITAL_CONFIG_DEFAULTS[k]);
    return {
      overall_speed: num(src.overall_speed, 0.2, 3.0, ORBITAL_CONFIG_DEFAULTS.overall_speed),
      tilt: num(src.tilt, 0.0, 1.5, ORBITAL_CONFIG_DEFAULTS.tilt),
      orbital_angle: num(src.orbital_angle, -180, 180, ORBITAL_CONFIG_DEFAULTS.orbital_angle),
      particle_density: num(src.particle_density, 0.1, 2.5, ORBITAL_CONFIG_DEFAULTS.particle_density),
      trail_intensity: num(src.trail_intensity, 0.0, 2.0, ORBITAL_CONFIG_DEFAULTS.trail_intensity),
      core_intensity: num(src.core_intensity, 0.0, 2.0, ORBITAL_CONFIG_DEFAULTS.core_intensity),
      ring1_enabled: flag("ring1_enabled"),
      ring1_speed: num(src.ring1_speed, -3.0, 3.0, ORBITAL_CONFIG_DEFAULTS.ring1_speed),
      ring1_glow: num(src.ring1_glow, 0.0, 2.0, ORBITAL_CONFIG_DEFAULTS.ring1_glow),
      ring2_enabled: flag("ring2_enabled"),
      ring2_speed: num(src.ring2_speed, -3.0, 3.0, ORBITAL_CONFIG_DEFAULTS.ring2_speed),
      ring2_glow: num(src.ring2_glow, 0.0, 2.0, ORBITAL_CONFIG_DEFAULTS.ring2_glow),
      ring3_enabled: flag("ring3_enabled"),
      ring3_speed: num(src.ring3_speed, -3.0, 3.0, ORBITAL_CONFIG_DEFAULTS.ring3_speed),
      ring3_glow: num(src.ring3_glow, 0.0, 2.0, ORBITAL_CONFIG_DEFAULTS.ring3_glow),
      core_enabled: flag("core_enabled"),
      trails_enabled: flag("trails_enabled"),
      particles_enabled: flag("particles_enabled"),
      rays_enabled: flag("rays_enabled"),
    };
  }

  function cloneIntroConfig(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const validFreq = new Set(["every_launch", "first_launch", "manual"]);
    const validDir = new Set(["converge", "expand", "vortex", "ascend", "contour"]);
    const validAtm = new Set(["obsidian_dark", "starlight_veil", "purple_nebula", "golden_haze"]);

    const byId = new Map();
    if (Array.isArray(src.scenes)) {
      for (const s of src.scenes) {
        if (s && s.id) byId.set(s.id, s);
      }
    }
    const scenes = [];
    const seen = new Set();
    const rawOrder = Array.isArray(src.scenes) ? src.scenes : INTRO_SCENE_DEFAULTS;
    for (const item of rawOrder) {
      if (!item || !item.id || seen.has(item.id)) continue;
      const def = INTRO_SCENE_DEFAULTS.find((d) => d.id === item.id);
      if (!def) continue;
      seen.add(item.id);
      const dur = Number(item.duration);
      scenes.push({
        id: def.id,
        label: def.label,
        enabled: item.enabled !== undefined ? Boolean(item.enabled) : def.enabled,
        duration: Number.isFinite(dur) ? Math.max(0.3, Math.min(5.0, dur)) : def.duration,
      });
    }
    for (let dIdx = 0; dIdx < INTRO_SCENE_DEFAULTS.length; dIdx++) {
      const def = INTRO_SCENE_DEFAULTS[dIdx];
      if (!seen.has(def.id)) {
        const s = byId.get(def.id) || {};
        const dur = Number(s.duration);
        const entry = {
          id: def.id,
          label: def.label,
          enabled: s.enabled !== undefined ? Boolean(s.enabled) : def.enabled,
          duration: Number.isFinite(dur) ? Math.max(0.3, Math.min(5.0, dur)) : def.duration,
        };
        let insertAt = scenes.length;
        for (let prev = dIdx - 1; prev >= 0; prev--) {
          const predPos = scenes.findIndex((x) => x.id === INTRO_SCENE_DEFAULTS[prev].id);
          if (predPos >= 0) {
            insertAt = predPos + 1;
            break;
          }
        }
        if (dIdx === 0 && insertAt === scenes.length && scenes.length > 0) insertAt = 0;
        scenes.splice(insertAt, 0, entry);
      }
    }

    const num = (v, lo, hi, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
    };

    return {
      enabled: src.enabled !== undefined ? Boolean(src.enabled) : true,
      frequency: validFreq.has(src.frequency) ? src.frequency : "every_launch",
      speed: num(src.speed, 0.25, 3.0, 1.0),
      duration_scale: num(src.duration_scale, 0.4, 2.5, 1.0),
      particle_quantity: num(src.particle_quantity, 0.2, 2.5, 1.0),
      particle_size: num(src.particle_size, 0.5, 2.2, 1.0),
      glow_intensity: num(src.glow_intensity, 0.0, 2.0, 1.0),
      particle_color: INTRO_COLORS[src.particle_color] ? src.particle_color : "gold_warm",
      particle_direction: validDir.has(src.particle_direction) ? src.particle_direction : "converge",
      background_atmosphere: validAtm.has(src.background_atmosphere) ? src.background_atmosphere : "obsidian_dark",
      sound_enabled: Boolean(src.sound_enabled),
      sfx_volume: num(src.sfx_volume, 0.0, 1.0, 0.75),
      orbital_config: cloneOrbitalConfig(src.orbital_config),
      scenes,
    };
  }

  function normalizeSeasonalSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const wind = Number(src.wind);
    const density = Number(src.density);
    const speed = Number(src.speed);
    return {
      wind: Number.isFinite(wind) ? Math.max(0, Math.min(2.5, wind)) : 1.0,
      density: Number.isFinite(density) ? Math.max(0.25, Math.min(2.0, density)) : 1.0,
      speed: Number.isFinite(speed) ? Math.max(0.2, Math.min(3.0, speed)) : 1.0,
    };
  }

  function cloneSeasonalEffects(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const out = {};
    for (const [key, def] of Object.entries(SEASONAL_EFFECT_DEFAULTS)) {
      const entry = src[key] && typeof src[key] === "object" ? src[key] : {};
      const rawInt = Number(entry.intensity);
      const rawSpd = Number(entry.speed);
      out[key] = {
        enabled: Boolean(entry.enabled ?? def.enabled),
        intensity: Number.isFinite(rawInt) ? Math.max(0, Math.min(2.0, rawInt)) : def.intensity,
        speed: Number.isFinite(rawSpd) ? Math.max(0.2, Math.min(3.0, rawSpd)) : def.speed,
      };
    }
    return out;
  }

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
      this.ctx = canvas.getContext("2d", { alpha: true });

      this.faceBuffer = document.createElement("canvas");
      this.faceCtx = this.faceBuffer.getContext("2d");

      // Offscreen resting portrait cache & progressive reveal cache.
      this.staticBuffer = document.createElement("canvas");
      this.staticCtx = this.staticBuffer.getContext("2d");
      this.settledBuffer = document.createElement("canvas");
      this.settledCtx = this.settledBuffer.getContext("2d");

      // 1/4-resolution & 1/8-resolution offscreen buffers for zero-cost GPU bilinear optical bloom (no slow ctx.filter).
      this.glowBuffer = document.createElement("canvas");
      this.glowCtx = this.glowBuffer.getContext("2d");
      this.glowSoftBuffer = document.createElement("canvas");
      this.glowSoftCtx = this.glowSoftBuffer.getContext("2d");
      this._smoothDtMs = 16.67;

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
          cosmic_bg_enabled: true,
          cosmic_frame_alpha: 0.56,
          cosmic_theme_rgb: "166, 144, 248",
          onRevealProgress: null,
          onRenderCosmicBg: null,
        },
        config
      );
      this.config.studio_effects = cloneStudioEffects(config.studio_effects, this.config);
      if (this.config.live_mode) {
        this.config.studio_effects.living_portrait.enabled = true;
      }
      this.config.seasonal_settings = normalizeSeasonalSettings(config.seasonal_settings);
      this.config.seasonal_effects = cloneSeasonalEffects(config.seasonal_effects);
      this.config.intro_config = cloneIntroConfig(config.intro_config);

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
      this.videoSource = null;
      this.contours = [];
      this.tracerFireflies = [];
      this.driftingFireflies = [];
      this.waveParticles = [];
      this.sparkPool = [];
      this._sparkCursor = 0;
      this.orbitalWisps = [];
      this.studioEmbers = [];
      this.glitchState = { timer: 0, burstEnd: 0, rows: [0, 0, 0], shifts: [0, 0, 0] };
      this.seasonalPools = new Map();
      this.seasonalRipples = [];
      this.awakeningParticles = [];
      this.burstSparks = [];
      this.introStars = [];
      this._formCount = 0;
      this._formIdx = new Int32Array(0);
      this._formAngle = new Float32Array(0);
      this._formRadius = new Float32Array(0);
      this._formZ = new Float32Array(0);
      this._formPhase = new Float32Array(0);
      this._formDelay = new Float32Array(0);
      this._introVariant = {
        spiralSign: 1,
        spiralArms: 4,
        assembleStyle: "radial_bloom",
        traceMode: "simultaneous",
        burstStyle: "double_shockwave",
        streamAzimuth: 0.4,
      };
      this._orbitalHold = false;
      this._introAudioCtx = null;
      this._introState = {
        active: false,
        elapsedSec: 0,
        totalSec: 9.3,
        postSec: 10.0,
        currentSceneId: null,
        lastSoundScene: null,
        burstTriggered: false,
        hasLivingScene: true,
        revealBloomBoost: 0,
        timeline: [],
      };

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
      this._orbitalHold = false;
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
      this._initIntroPools();
      this._syncSeasonalPools();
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
      if (incoming.seasonal_settings) {
        this.config.seasonal_settings = normalizeSeasonalSettings(incoming.seasonal_settings);
      }
      if (incoming.seasonal_effects) {
        this.config.seasonal_effects = cloneSeasonalEffects(incoming.seasonal_effects);
      }
      if (incoming.seasonal_settings || incoming.seasonal_effects) {
        this._syncSeasonalPools();
      }
      if (incoming.intro_config) {
        this.config.intro_config = cloneIntroConfig(incoming.intro_config);
        this._rebuildIntroTimeline();
      }
      if (incoming.animation_mode && incoming.animation_mode !== prevMode) {
        if (incoming.animation_mode !== "cursor_magicka") {
          this.replay();
        }
      }
    }

    setIntroConfig(rawConfig) {
      this.config.intro_config = cloneIntroConfig(rawConfig);
      this._rebuildIntroTimeline();
    }

    setCosmicBackgroundConfig(enabled, frameAlpha = 0.56, themeRgb = "166, 144, 248") {
      const wasEnabled = Boolean(this.config.cosmic_bg_enabled);
      this.config.cosmic_bg_enabled = Boolean(enabled);
      if (Number.isFinite(Number(frameAlpha))) {
        this.config.cosmic_frame_alpha = Math.max(0.15, Math.min(0.95, Number(frameAlpha)));
      }
      if (themeRgb) {
        this.config.cosmic_theme_rgb = String(themeRgb);
      }
      if (wasEnabled !== this.config.cosmic_bg_enabled && this.layout && this.layout.width > 0) {
        this._bakeAmbientBackdrop();
      }
    }

    setOrbitalHoldPreview(enabled) {
      this._orbitalHold = Boolean(enabled);
    }

    previewIntro(rawConfig) {
      this._orbitalHold = false;
      this.setIntroConfig(rawConfig);
      this.replay(true);
    }

    skipIntro() {
      this._orbitalHold = false;
      this._introState.active = false;
      this._introState.currentSceneId = null;
      this._introState.elapsedSec = this._introState.totalSec;
      this._introState.postSec = 10.0;
      this._introState.revealBloomBoost = 0;
      this.revealElapsed = Math.max(this.revealElapsed, 10000);
      this.allSettled = true;
      this.settledCount = this.cellCount;
      if (this.cellSettled && this.cellSettled.length > 0) {
        this.cellSettled.fill(1);
      }
      if (this.layout.width > 0 && this.layout.height > 0 && this.staticBuffer.width > 0) {
        this.settledCtx.setTransform(this.layout.dpr, 0, 0, this.layout.dpr, 0, 0);
        this.settledCtx.clearRect(0, 0, this.layout.width, this.layout.height);
        this.settledCtx.drawImage(this.staticBuffer, 0, 0, this.layout.width, this.layout.height);
        this.trailCtx.setTransform(this.layout.dpr, 0, 0, this.layout.dpr, 0, 0);
        this.trailCtx.clearRect(0, 0, this.layout.width, this.layout.height);
      }
      if (typeof this.config.onIntroState === "function") {
        this.config.onIntroState(this.getIntroPlaybackState());
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ascii:intro-state", {
          detail: { phase: "complete", skipped: true, state: this.getIntroPlaybackState() },
        }));
      }
    }

    getIntroPlaybackState() {
      const st = this._introState;
      const total = Math.max(0.01, st.totalSec);
      return {
        playing: Boolean(st.active),
        elapsedSec: Math.min(total, st.elapsedSec),
        totalSec: st.totalSec,
        progress: Math.max(0, Math.min(1, st.elapsedSec / total)),
        currentSceneId: st.currentSceneId,
        timeline: st.timeline,
      };
    }

    _rebuildIntroTimeline() {
      const intro = this.config.intro_config || cloneIntroConfig(null);
      const scale = Math.max(0.4, Math.min(2.5, Number(intro.duration_scale) || 1.0));
      let acc = 0;
      const timeline = [];
      for (const s of intro.scenes) {
        if (!s.enabled) continue;
        const dur = Math.max(0.25, Number(s.duration) * scale);
        timeline.push({
          id: s.id,
          label: s.label,
          startSec: acc,
          endSec: acc + dur,
          duration: dur,
        });
        acc += dur;
      }
      this._introState.timeline = timeline;
      this._introState.totalSec = acc;
      this._introState.hasLivingScene = timeline.some((s) => s.id === "living_transition");
      return timeline;
    }

    setSeasonalSettings(partial) {
      this.config.seasonal_settings = normalizeSeasonalSettings(
        Object.assign({}, this.config.seasonal_settings, partial || {})
      );
      if (partial && partial.density !== undefined) {
        this._syncSeasonalPools();
      }
    }

    setSeasonalEffect(key, partial) {
      if (!this.config.seasonal_effects) {
        this.config.seasonal_effects = cloneSeasonalEffects(null);
      }
      const target = this.config.seasonal_effects[key];
      if (!target || !partial) return;
      if (typeof partial.enabled === "boolean") {
        target.enabled = partial.enabled;
      }
      if (partial.intensity !== undefined) {
        const v = Number(partial.intensity);
        if (Number.isFinite(v)) target.intensity = Math.max(0, Math.min(2.0, v));
      }
      if (partial.speed !== undefined) {
        const v = Number(partial.speed);
        if (Number.isFinite(v)) target.speed = Math.max(0.2, Math.min(3.0, v));
      }
      this._syncSeasonalPools();
    }

    setSeasonalEffects(effectsMap) {
      this.config.seasonal_effects = cloneSeasonalEffects(effectsMap);
      this._syncSeasonalPools();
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

    setVideoSource(videoEngine) {
      this.videoSource = videoEngine || null;
      if (this.videoSource && this.videoSource.active) {
        this.allSettled = true;
        this._introState.active = false;
        this._introState.playing = false;
        this.resize();
      } else {
        this.resize();
      }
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
      const autoStart = this.config.onShouldAutoPlayIntro ? this.config.onShouldAutoPlayIntro(this.config.intro_config) : true;
      if (!preserveProgress && autoStart && this.config.intro_config.enabled) {
        this.replay(true);
      } else {
        this.skipIntro();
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
      if (this.videoSource && this.videoSource.active) {
        this.activeColorMode = target;
        this.videoSource.setParams({ color_mode: target });
        if (target === "monochrome") {
          this.paletteSamples = [[235, 235, 235]];
        }
        return true;
      }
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
        this._flushSettledBatches(this.settledCtx, cellW, cellH);
      }
    }

    replay(forceIntro = true) {
      this._rebuildIntroTimeline();
      this._rollIntroVariation();
      this._applyFormationVariation();
      const hasScenes = this._introState.timeline.length > 0;
      if (!forceIntro || (!this.config.intro_config.enabled && this.config.animation_mode === "firefly_contour") || (this.config.animation_mode === "firefly_contour" && !hasScenes)) {
        this.skipIntro();
        return;
      }

      this._orbitalHold = false;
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
      this.trailsReady = true;
      for (const s of this.portalSparks || []) {
        s.life = 0;
      }
      for (const s of this.sparkPool) {
        s.life = 0;
      }
      for (const b of this.burstSparks) {
        b.life = 0;
      }
      this._introState.active = this.config.animation_mode === "firefly_contour";
      this._introState.elapsedSec = 0;
      this._introState.postSec = 0;
      this._introState.currentSceneId = null;
      this._introState.lastSoundScene = null;
      this._introState.burstTriggered = false;
      this._introState.revealBloomBoost = 0;
      if (typeof this.config.onIntroState === "function") {
        this.config.onIntroState(this.getIntroPlaybackState());
      }
      if (typeof window !== "undefined" && this._introState.active) {
        window.dispatchEvent(new CustomEvent("ascii:intro-state", {
          detail: { phase: "start", skipped: false, state: this.getIntroPlaybackState() },
        }));
      }
    }

    _rollIntroVariation() {
      const styles = ["radial_bloom", "crown_cascade", "bilateral_weave", "spiral_implode", "iris_first_bloom"];
      const traces = ["simultaneous", "sequential_stagger", "mirrored"];
      const bursts = ["double_shockwave", "halo_ring", "starburst_rays"];
      this._introVariant = {
        spiralSign: Math.random() < 0.5 ? 1 : -1,
        spiralArms: 3 + Math.floor(Math.random() * 3),
        assembleStyle: styles[Math.floor(Math.random() * styles.length)],
        traceMode: traces[Math.floor(Math.random() * traces.length)],
        burstStyle: bursts[Math.floor(Math.random() * bursts.length)],
        streamAzimuth: Math.random() * Math.PI * 2,
      };
    }

    _buildFormationParticles() {
      const n = this.cellCount;
      if (n <= 0) {
        this._formCount = 0;
        return;
      }
      const targetMax = Math.min(2800, n);
      const picked = [];
      const stride = Math.max(1, Math.floor(n / targetMax));
      for (let i = 0; i < n && picked.length < targetMax; i += stride) {
        if (this.cellLum[i] >= 18) picked.push(i);
      }
      // Top up with facial highlights if sparse regions skipped dark cells.
      if (picked.length < targetMax) {
        for (let i = 1; i < n && picked.length < targetMax; i += Math.max(1, stride)) {
          if (this.cellLum[i] >= 8) picked.push(i);
        }
      }

      const cnt = picked.length;
      this._formCount = cnt;
      this._formIdx = new Int32Array(cnt);
      this._formAngle = new Float32Array(cnt);
      this._formRadius = new Float32Array(cnt);
      this._formZ = new Float32Array(cnt);
      this._formPhase = new Float32Array(cnt);
      this._formDelay = new Float32Array(cnt);

      for (let k = 0; k < cnt; k++) {
        this._formIdx[k] = picked[k];
        this._formAngle[k] = Math.random() * Math.PI * 2;
        this._formRadius[k] = 0.25 + Math.random() * 0.85;
        this._formZ[k] = -0.35 + Math.random() * 1.15;
        this._formPhase[k] = Math.random() * Math.PI * 2;
      }
      this._applyFormationVariation();
    }

    _applyFormationVariation() {
      const cnt = this._formCount;
      if (cnt <= 0) return;
      const cols = Math.max(1, this.layout.cols);
      const rows = Math.max(1, this.layout.rows);
      const style = (this._introVariant && this._introVariant.assembleStyle) || "radial_bloom";

      for (let k = 0; k < cnt; k++) {
        const idx = this._formIdx[k];
        const nx = (this.cellCol[idx] + 0.5) / cols;
        const ny = (this.cellRow[idx] + 0.5) / rows;
        const jitter = this.cellSeed[idx] * 0.14;
        let d = 0;
        if (style === "crown_cascade") {
          d = ny * 0.52 + Math.abs(nx - 0.5) * 0.22 + jitter;
        } else if (style === "bilateral_weave") {
          d = (1.0 - Math.min(1.0, Math.abs(nx - 0.5) * 2.0)) * 0.45 + ny * 0.25 + jitter;
        } else if (style === "iris_first_bloom" && this.eyes && this.eyes.length > 0) {
          let minEye = 1.0;
          for (const eye of this.eyes) {
            const ed = Math.hypot(nx - eye.cx, ny - eye.cy);
            if (ed < minEye) minEye = ed;
          }
          d = Math.min(1.0, minEye * 1.9) * 0.56 + jitter;
        } else if (style === "spiral_implode") {
          const ang = (Math.atan2(ny - 0.46, nx - 0.5) + Math.PI) / (Math.PI * 2);
          const rad = Math.hypot(nx - 0.5, ny - 0.46);
          d = (1.0 - Math.min(1.0, rad * 1.6)) * 0.44 + (ang * 0.28) + jitter;
        } else {
          // radial_bloom
          d = Math.min(1.0, Math.hypot(nx - 0.5, (ny - 0.45) * 1.08) * 1.45) * 0.58 + jitter;
        }
        this._formDelay[k] = Math.max(0.0, Math.min(0.68, d));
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
      this.seasonalPools.clear();
      this.seasonalRipples.length = 0;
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
      this._flushSettledBatches(staticCtx, cellW, cellH);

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
      this.glowSoftBuffer.width = Math.max(48, Math.floor(width * 0.125));
      this.glowSoftBuffer.height = Math.max(40, Math.floor(height * 0.125));

      this.ambientBuffer.width = pw;
      this.ambientBuffer.height = ph;
      this.trailBuffer.width = pw;
      this.trailBuffer.height = ph;

      this.layout.width = width;
      this.layout.height = height;
      this.layout.dpr = dpr;

      const hasVideo = Boolean(this.videoSource && this.videoSource.active);
      if (hasVideo || this.portrait) {
        const cols = hasVideo ? this.videoSource.cols : (this.portrait.columns || 180);
        const rows = hasVideo ? this.videoSource.rows : (this.portrait.rows || 112);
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
        this.layout.fontSize = Math.max(3.2, cellH * 1.16);
        this.layout.gridW = gridW;
        this.layout.gridH = gridH;
        this.layout.originX = (width - gridW) * 0.5;
        this.layout.originY = (height - gridH) * 0.5;

        this._bakeAmbientBackdrop();
        if (!hasVideo && this.portrait) {
          this._bakeStaticPortrait();
          this._buildEyePatches();
          this._buildFormationParticles();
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
            this._flushSettledBatches(this.settledCtx, cellW, cellH);
          }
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
      if (this.config.cosmic_bg_enabled) {
        ambientCtx.clearRect(0, 0, width, height);
      } else {
        ambientCtx.fillStyle = "#020205";
        ambientCtx.fillRect(0, 0, width, height);
      }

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
      this.spriteViolet = makeSprite(
        "rgba(245, 236, 255, 1.0)",
        "rgba(182, 134, 255, 0.78)",
        "rgba(118, 62, 242, 0.16)"
      );

      // Procedural tapered spark/comet streak (64x18) for velocity-aligned GPU particle blits
      const makeStreak = (coreCol, tailCol, edgeCol) => {
        const c = document.createElement("canvas");
        c.width = 64;
        c.height = 18;
        const g = c.getContext("2d");
        const gx = g.createLinearGradient(0, 9, 64, 9);
        gx.addColorStop(0.0, "rgba(0,0,0,0)");
        gx.addColorStop(0.35, edgeCol);
        gx.addColorStop(0.75, tailCol);
        gx.addColorStop(0.88, coreCol);
        gx.addColorStop(1.0, "rgba(0,0,0,0)");
        g.fillStyle = gx;
        g.fillRect(0, 0, 64, 18);

        g.globalCompositeOperation = "destination-in";
        const gy = g.createLinearGradient(0, 0, 0, 18);
        gy.addColorStop(0.0, "rgba(0,0,0,0)");
        gy.addColorStop(0.32, "rgba(0,0,0,0.45)");
        gy.addColorStop(0.50, "rgba(0,0,0,1)");
        gy.addColorStop(0.68, "rgba(0,0,0,0.45)");
        gy.addColorStop(1.0, "rgba(0,0,0,0)");
        g.fillStyle = gy;
        g.fillRect(0, 0, 64, 18);

        g.globalCompositeOperation = "lighter";
        const tip = g.createRadialGradient(50, 9, 0, 50, 9, 9);
        tip.addColorStop(0, coreCol);
        tip.addColorStop(0.5, tailCol);
        tip.addColorStop(1, "rgba(0,0,0,0)");
        g.fillStyle = tip;
        g.beginPath();
        g.arc(50, 9, 9, 0, Math.PI * 2);
        g.fill();
        return c;
      };
      this.spriteStreak = makeStreak(
        "rgba(255, 254, 244, 0.98)",
        "rgba(255, 206, 98, 0.72)",
        "rgba(255, 148, 42, 0.16)"
      );
      this.spriteStreakViolet = makeStreak(
        "rgba(248, 240, 255, 0.96)",
        "rgba(182, 134, 255, 0.68)",
        "rgba(116, 62, 236, 0.14)"
      );

      // Procedural anamorphic horizontal lens flare (256x28)
      const fc = document.createElement("canvas");
      fc.width = 256;
      fc.height = 28;
      const fg = fc.getContext("2d");
      const fgx = fg.createLinearGradient(0, 14, 256, 14);
      fgx.addColorStop(0.0, "rgba(0,0,0,0)");
      fgx.addColorStop(0.18, "rgba(154, 108, 255, 0.16)");
      fgx.addColorStop(0.38, "rgba(255, 204, 112, 0.50)");
      fgx.addColorStop(0.50, "rgba(255, 252, 240, 0.98)");
      fgx.addColorStop(0.62, "rgba(255, 204, 112, 0.50)");
      fgx.addColorStop(0.82, "rgba(154, 108, 255, 0.16)");
      fgx.addColorStop(1.0, "rgba(0,0,0,0)");
      fg.fillStyle = fgx;
      fg.fillRect(0, 0, 256, 28);
      fg.globalCompositeOperation = "destination-in";
      const fgy = fg.createLinearGradient(0, 0, 0, 28);
      fgy.addColorStop(0.0, "rgba(0,0,0,0)");
      fgy.addColorStop(0.35, "rgba(0,0,0,0.32)");
      fgy.addColorStop(0.50, "rgba(0,0,0,1.0)");
      fgy.addColorStop(0.65, "rgba(0,0,0,0.32)");
      fgy.addColorStop(1.0, "rgba(0,0,0,0)");
      fg.fillStyle = fgy;
      fg.fillRect(0, 0, 256, 28);
      this.spriteFlareH = fc;

      // Procedural volumetric cosmic nebula cloud puffs (128x128)
      const makeCloud = (cInner, cOuter) => {
        const c = document.createElement("canvas");
        c.width = 128;
        c.height = 128;
        const g = c.getContext("2d");
        const pts = [[64, 64, 62], [50, 56, 42], [78, 70, 40]];
        for (const [cx0, cy0, rad] of pts) {
          const gr = g.createRadialGradient(cx0, cy0, 0, cx0, cy0, rad);
          gr.addColorStop(0, cInner);
          gr.addColorStop(0.5, cOuter);
          gr.addColorStop(1, "rgba(0,0,0,0)");
          g.fillStyle = gr;
          g.fillRect(0, 0, 128, 128);
        }
        return c;
      };
      this.spriteNebulaGold = makeCloud("rgba(255, 198, 92, 0.18)", "rgba(218, 122, 42, 0.06)");
      this.spriteNebulaViolet = makeCloud("rgba(154, 108, 255, 0.16)", "rgba(86, 48, 204, 0.05)");

      this.introSprites = {};
      for (const [k, pal] of Object.entries(INTRO_COLORS)) {
        this.introSprites[k] = {
          primary: makeSprite(pal.c0, pal.c1, pal.c2),
          secondary: makeSprite(pal.s0, pal.s1, pal.s2),
          rgb1: pal.rgb1,
          rgb2: pal.rgb2,
        };
      }
    }

    _initFireflySystems() {
      // Up to 80 contour-tracing fireflies covering all extracted NMS portrait ridges.
      this.tracerFireflies = [];
      for (let i = 0; i < 80; i++) {
        this.tracerFireflies.push({
          pathIdx: 0,
          reverse: i % 2 === 1,
          stagger: (i % 6) * 0.045,
          hoverNx: 0.12 + Math.random() * 0.76,
          hoverNy: 0.10 + Math.random() * 0.80,
          flutterAmp: 3.5 + Math.random() * 4.5,
          flutterFreq: 2.4 + Math.random() * 2.2,
          phase: Math.random() * Math.PI * 2,
          size: 13 + (i % 5) * 2.2,
          isGold: i % 3 !== 2,
          prevX: 0,
          prevY: 0,
          hasPrev: false,
        });
      }

      // 200 pre-allocated sparkling trail motes.
      this.sparkPool = [];
      for (let i = 0; i < 200; i++) {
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

      // Up to 220 luminous wave particles riding Portrait Formation wavefront.
      this.waveParticles = [];
      for (let i = 0; i < 220; i++) {
        this.waveParticles.push({
          angle: (i / 220) * Math.PI * 2 + (Math.random() - 0.5) * 0.08,
          radialJitter: (Math.random() - 0.5) * 0.08,
          size: 11 + (i % 5) * 2.4,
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
        const rawDt = Math.min(36, Math.max(1, now - this.lastFrameTime));
        this.lastFrameTime = now;
        this._smoothDtMs = rawDt > 28 ? rawDt : this._smoothDtMs * 0.28 + rawDt * 0.72;
        this._renderFrame(now, this._smoothDtMs);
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

    _flushSettledBatches(targetCtx, cellW, cellH, underpaintAlpha = 0.26) {
      // Subtle continuous cell-tone under-paint seals dark inter-glyph grid gaps without dulling crisp ASCII text.
      const fillW = cellW + 0.75;
      const fillH = cellH + 0.75;
      targetCtx.save();
      targetCtx.globalAlpha = underpaintAlpha;
      for (const [key, list] of this._colorBatches.entries()) {
        if (list.length === 0) continue;
        targetCtx.fillStyle = this._rgbStringCache.get(key);
        for (let k = 0; k < list.length; k += 3) {
          targetCtx.fillRect(list[k + 1] - fillW * 0.5, list[k + 2] - fillH * 0.5, fillW, fillH);
        }
      }
      targetCtx.restore();
      this._flushBatches(targetCtx);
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
      const introCfg = config.intro_config || cloneIntroConfig(null);
      const introState = this._introState;
      const revealSec = this.revealElapsed / 1000;
      const tNow = now * 0.001;

      let globalProgress;
      let backdropAlpha = 1.0;
      let introPostFade = 1.0;

      if (isFireflyMode) {
        if (this._orbitalHold) {
          globalProgress = 0;
          backdropAlpha = 0;
          introPostFade = 0;
          introState.revealBloomBoost = 0;
        } else if (this.allSettled && !introState.active) {
          introState.postSec = Math.min(10.0, (introState.postSec || 0) + dtSec);
          introPostFade = introState.hasLivingScene ? 1.0 : Math.min(1.0, (introState.postSec || 0) / 0.7);
          introState.revealBloomBoost = 0;
          globalProgress = 1.4;
          backdropAlpha = 1.0;
        } else {
          introState.elapsedSec += dtSec * speed * introCfg.speed;
          const timeline = introState.timeline.length > 0 ? introState.timeline : this._rebuildIntroTimeline();
          const totalSec = Math.max(0.01, introState.totalSec);
          const formSeg = timeline.find((s) => s.id === "portrait_formation");
          const outlineSeg = timeline.find((s) => s.id === "facial_outline");
          const burstSeg = timeline.find((s) => s.id === "final_burst");
          const livingSeg = timeline.find((s) => s.id === "living_transition");
          const curSeg = timeline.find((s) => introState.elapsedSec >= s.startSec && introState.elapsedSec < s.endSec) || null;
          introState.currentSceneId = curSeg ? curSeg.id : null;

          if (curSeg && introCfg.sound_enabled && introState.lastSoundScene !== curSeg.id) {
            introState.lastSoundScene = curSeg.id;
            this._playIntroSound(curSeg.id);
          }

          if (formSeg) {
            if (introState.elapsedSec < formSeg.startSec) {
              globalProgress = 0;
              backdropAlpha = 0;
            } else if (introState.elapsedSec < formSeg.endSec) {
              const formU = (introState.elapsedSec - formSeg.startSec) / Math.max(0.15, formSeg.duration);
              globalProgress = Math.min(1.38, formU * 1.28);
              const tBg = Math.max(0, Math.min(1, (formU - 0.08) / 0.86));
              backdropAlpha = tBg * tBg * (3 - 2 * tBg);
            } else {
              // Portrait Formation finished: ensure crisp settled ASCII portrait is visible under Divine Tracing & Grand Reveal.
              globalProgress = 1.4;
              backdropAlpha = 1.0;
              if (!this.allSettled) {
                this.allSettled = true;
                this.settledCount = this.cellCount;
                if (this.cellSettled && this.cellSettled.length > 0) this.cellSettled.fill(1);
                if (this.staticBuffer.width > 0) {
                  this.settledCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
                  this.settledCtx.clearRect(0, 0, width, height);
                  this.settledCtx.drawImage(this.staticBuffer, 0, 0, width, height);
                }
              }
            }
          } else {
            // Portrait Formation disabled: smooth dissolve at late stage before outline/burst/living.
            const anchorSeg = outlineSeg || burstSeg || livingSeg;
            const formStart = anchorSeg ? Math.max(0, anchorSeg.startSec - 0.35) : Math.max(0, totalSec - 0.65);
            const formDur = 0.55;
            if (introState.elapsedSec < formStart) {
              globalProgress = 0;
              backdropAlpha = 0;
            } else if (introState.elapsedSec < formStart + formDur) {
              const u = (introState.elapsedSec - formStart) / formDur;
              globalProgress = Math.min(1.4, u * 1.28);
              const sm = Math.max(0, Math.min(1, u));
              backdropAlpha = sm * sm * (3 - 2 * sm);
            } else {
              globalProgress = 1.4;
              backdropAlpha = 1.0;
              if (!this.allSettled) {
                this.allSettled = true;
                this.settledCount = this.cellCount;
                if (this.cellSettled && this.cellSettled.length > 0) this.cellSettled.fill(1);
                if (this.staticBuffer.width > 0) {
                  this.settledCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
                  this.settledCtx.clearRect(0, 0, width, height);
                  this.settledCtx.drawImage(this.staticBuffer, 0, 0, width, height);
                }
              }
            }
          }

          if (burstSeg && introState.elapsedSec >= burstSeg.startSec && introState.elapsedSec <= burstSeg.endSec) {
            const bu = (introState.elapsedSec - burstSeg.startSec) / Math.max(0.1, burstSeg.duration);
            introState.revealBloomBoost = Math.sin(Math.max(0, Math.min(1, bu)) * Math.PI) * 0.16;
          } else {
            introState.revealBloomBoost = 0;
          }

          if (livingSeg && introState.elapsedSec >= livingSeg.startSec) {
            const lu = Math.max(0, Math.min(1, (introState.elapsedSec - livingSeg.startSec) / Math.max(0.1, livingSeg.duration)));
            introPostFade = lu * lu * (3 - 2 * lu);
          } else {
            introPostFade = 0;
          }

          if (introState.elapsedSec >= totalSec) {
            introState.active = false;
            introState.currentSceneId = null;
            introState.postSec = 0;
            introState.revealBloomBoost = 0;
            introPostFade = introState.hasLivingScene ? 1.0 : 0.0;
            this.allSettled = true;
            this.settledCount = this.cellCount;
            if (this.cellSettled && this.cellSettled.length > 0) this.cellSettled.fill(1);
            if (this.staticBuffer.width > 0) {
              this.settledCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
              this.settledCtx.clearRect(0, 0, width, height);
              this.settledCtx.drawImage(this.staticBuffer, 0, 0, width, height);
            }
            backdropAlpha = 1.0;
            if (typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("ascii:intro-state", {
                detail: { phase: "complete", skipped: false, state: this.getIntroPlaybackState() },
              }));
            }
          }

          if (typeof config.onIntroState === "function") {
            config.onIntroState(this.getIntroPlaybackState());
          }
        }
      } else {
        const totalRevealTime = mode === "instant" ? 1 : this.revealDurationMs;
        globalProgress = Math.min(1.4, this.revealElapsed / totalRevealTime);
        backdropAlpha = 1.0;
        introPostFade = 1.0;
        introState.revealBloomBoost = 0;
      }

      const livingFade = isFireflyMode ? introPostFade : 1.0;
      const liveInt = livingInt * livingFade;

      if (typeof config.onRevealProgress === "function") {
        config.onRevealProgress(backdropAlpha);
      }

      const targetStrength =
        pointer.active && (config.cursor_magicka || mode === "cursor_magicka") ? 1.0 : 0.0;
      pointer.strength += (targetStrength - pointer.strength) * Math.min(1, dtSec * 10);

      // Gentle 3D depth parallax & subtle movement in LIVE mode (no zoom; eases smoothly via livingFade).
      const targetDepthX = isLive
        ? (pointer.active ? (pointer.nx - 0.5) * 26.0 : Math.sin(tNow * 0.58 * livingSpeed) * 12.0) * Math.min(1.5, liveInt)
        : 0.0;
      const targetDepthY = isLive
        ? (pointer.active ? (pointer.ny - 0.5) * 18.0 : Math.cos(tNow * 0.44 * livingSpeed) * 8.0) * Math.min(1.5, liveInt)
        : 0.0;
      pointer.depthX += (targetDepthX - pointer.depthX) * Math.min(1, dtSec * 5.0);
      pointer.depthY += (targetDepthY - pointer.depthY) * Math.min(1, dtSec * 5.0);
      const bgShiftX = -pointer.depthX * 0.72;
      const bgShiftY = -pointer.depthY * 0.72;
      const fgShiftX = pointer.depthX * 0.45;
      const fgShiftY = pointer.depthY * 0.45;
      const breathY = isLive ? -Math.sin(tNow * 1.15 * livingSpeed) * 2.0 * liveInt : 0.0;
      const headTilt = isLive ? Math.sin(tNow * 0.42 * livingSpeed) * 0.0038 * liveInt : 0.0;

      // Advance natural human eye-blink cycle when Living Portrait is active.
      this._updateBlinkState(dtSec, isLive && livingFade > 0.15 && (this.allSettled || globalProgress >= 0.45), livingSpeed);

      // Render live Cosmic Universe background synced cleanly with pointer & frame loop
      if (typeof config.onRenderCosmicBg === "function") {
        config.onRenderCosmicBg(now, dtSec, backdropAlpha, isLive, pointer);
      }

      // Clear foreground canvas transparently when Cosmic Background is active (dark veil fades open during intro reveal)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (config.cosmic_bg_enabled) {
        ctx.clearRect(0, 0, width, height);
        const veilAlpha = Math.max(0, 1.0 - backdropAlpha * 0.96);
        if (veilAlpha > 0.01) {
          ctx.fillStyle = `rgba(0, 0, 0, ${veilAlpha.toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);
        }
      } else {
        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, width, height);
      }

      if (isFireflyMode && (this._orbitalHold || introState.active || backdropAlpha < 0.99)) {
        this._renderIntroAtmosphere(ctx, tNow, backdropAlpha, width, height, introCfg);
      }

      const hasVideo = Boolean(this.videoSource && this.videoSource.active);
      if (backdropAlpha > 0.01 && this.ambientBuffer.width > 0 && (hasVideo || this.portrait)) {
        ctx.save();
        ctx.globalAlpha = backdropAlpha;
        ctx.drawImage(this.ambientBuffer, bgShiftX, bgShiftY, width, height);
        ctx.restore();
      }

      faceCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      faceCtx.clearRect(0, 0, width, height);

      if (!hasVideo && (!this.portrait || cellCount === 0)) {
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

        // Seasonal Atmosphere (back layer strictly behind portrait frame + Golden Hour backdrop).
        if (this.seasonalPools.size > 0 && livingFade > 0.01) {
          this._updateSeasonalAtmosphere(dtSec, tNow, speed, isLive, width, height, frameX, frameY, frameW, frameH);
          ctx.save();
          ctx.globalAlpha = backdropAlpha * livingFade;
          this._renderSeasonalLayer(ctx, tNow, width, height, frameX, frameY, frameW, frameH, originX, originY, gridW, gridH, 0, isLive);
          ctx.restore();
        }

        // Delicate glowing frame, soft depth shadow, and pure obsidian portrait backing.
        ctx.save();
        ctx.globalAlpha = backdropAlpha;
        this._renderPortraitFrame(ctx, now, speed, frameX, frameY, frameW, frameH, fxOutline);
        ctx.restore();
      }

      // 1. Update subtle shimmer map (clearly enhanced wave & sparkle density in LIVE mode).
      const shimmerMinLum = isLive ? 24 : 45;
      const shimmerMaxLum = isLive ? 242 : 215;
      if (!hasVideo && cellCount > 0 && config.shimmer && globalProgress >= 0.85) {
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
      const breath = 0.96 + 0.04 * Math.sin(now * 0.0016 * speed);
      const scanSpeed = speed * fxScan.speed;
      const scanCycle = ((now * 0.00013 * scanSpeed) % 1.35) - 0.15;
      const scanY = originY + scanCycle * gridH;
      const lanternActive = pointer.strength > 0.02;
      const isMagickaMode = mode === "cursor_magicka";
      const lanternRadius = Math.max(65, Math.min(gridW, gridH) * (isMagickaMode ? 0.22 : 0.16));

      if (hasVideo) {
        this.allSettled = true;
        const ok = this.videoSource.renderAsciiFrame
          ? this.videoSource.renderAsciiFrame(faceCtx, originX, originY, cellW, cellH, fontSize, dpr)
          : this.videoSource.renderAsciiToContext(faceCtx, originX, originY, cellW, cellH, fontSize, dpr);
        if (ok && Array.isArray(this.videoSource.paletteSamples) && this.videoSource.paletteSamples.length > 0) {
          this.paletteSamples = this.videoSource.paletteSamples;
        }
      } else {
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
          this._flushSettledBatches(settledCtx, cellW, cellH);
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

      // 3b. LIVE Mode (Living Portrait): Coherent dual-harmonic hair flow + directional sheen (photo portrait only).
      if (!hasVideo && isLive && livingFade > 0.02 && (this.allSettled || globalProgress >= 0.45) && this.hairIndices.length > 0) {
        const clearW = cellW * 0.96;
        const clearH = cellH * 0.96;
        const ampX = Math.max(2.6, cellW * 0.62) * liveInt;
        const ampY = Math.max(1.0, cellH * 0.26) * liveInt;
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
          const sheen = 1.0 + 0.36 * Math.min(1.5, liveInt) * hw * (0.5 + 0.5 * primaryGust);
          const crestLift = Math.round(26 * Math.min(1.5, liveInt) * hw * Math.max(0, primaryGust));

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

      // 3b2. LIVE Mode (Living Portrait): Natural anatomically curved portrait eye blinking (photo portrait only).
      if (!hasVideo && isLive && livingFade > 0.15 && this.blink.amount > 0.01 && (this.allSettled || globalProgress >= 0.45)) {
        this._renderLiveEyeBlink(faceCtx, cellW, cellH, fontSpec);
      }

      // 3c. LIVE Mode (Living Portrait): Animated Facial Studio Lighting (photo portrait only).
      if (!hasVideo && isLive && livingFade > 0.02 && (this.allSettled || globalProgress >= 0.45)) {
        const orbit = tNow * 0.72 * livingSpeed;
        const lBoost = Math.min(1.5, liveInt);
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

      // 4. Studio Effect: Scanning Effect row-only highlight sweep (draws ~10 rows only, photo portrait only).
      const scanBandPx = Math.max(22, gridH * 0.065);
      if (!hasVideo && fxScan.enabled && scanCycle >= -0.08 && scanCycle <= 1.08 && this.allSettled) {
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

      // 5. Differential living-code shimmer cells (skip active eye slots while blinking; photo portrait only).
      if (!hasVideo && this.shimmerMap.size > 0 && this.allSettled) {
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
          faceCtx.fillStyle = `rgba(${this.cellR[i]},${this.cellG[i]},${this.cellB[i]},0.26)`;
          faceCtx.fillRect(px - padW * 0.5, py - padH * 0.5, padW, padH);
          this._getBatch(r >> 1, g >> 1, b >> 1).push(ch, px, py);
        }
        this._flushBatches(faceCtx);
      }

      // 6. Differential Cursor Magicka / Lantern (only inspects cursor row band + active springs).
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
      } // end !hasVideo static portrait block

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
      const bloomStrength =
        (Number(config.bloom_intensity) || 0) +
        (isLive ? 0.10 * livingFade : 0) +
        bloomBonus +
        (introState.revealBloomBoost || 0);
      if (bloomStrength > 0.02) {
        const gw = this.glowBuffer.width;
        const gh = this.glowBuffer.height;
        const sw = this.glowSoftBuffer.width;
        const sh = this.glowSoftBuffer.height;
        glowCtx.clearRect(0, 0, gw, gh);
        glowCtx.drawImage(this.faceBuffer, 0, 0, gw, gh);
        this.glowSoftCtx.clearRect(0, 0, sw, sh);
        this.glowSoftCtx.drawImage(this.glowBuffer, 0, 0, sw, sh);

        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = Math.min(0.88, 0.42 * bloomStrength);
        if (isLive) {
          ctx.translate(pivotX, pivotY + breathY);
          ctx.rotate(headTilt);
          ctx.drawImage(this.glowBuffer, -width * 0.5, -(originY + gridH * 0.86), width, height);
        } else {
          ctx.drawImage(this.glowBuffer, fgShiftX, fgShiftY, width, height);
        }

        if (bloomStrength > 0.45) {
          ctx.globalAlpha = Math.min(0.48, 0.24 * bloomStrength);
          if (isLive) {
            ctx.drawImage(this.glowSoftBuffer, -width * 0.5, -(originY + gridH * 0.86), width, height);
          } else {
            ctx.drawImage(this.glowSoftBuffer, fgShiftX, fgShiftY, width, height);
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

      // Seasonal Atmosphere (foreground framing & outer depth layers; eases smoothly via livingFade).
      if (this.seasonalPools.size > 0 && backdropAlpha > 0.12 && livingFade > 0.01) {
        ctx.save();
        ctx.globalAlpha = backdropAlpha * livingFade;
        this._renderSeasonalLayer(ctx, tNow, width, height, frameX, frameY, frameW, frameH, originX, originY, gridW, gridH, 1, isLive);
        this._renderSeasonalLayer(ctx, tNow, width, height, frameX, frameY, frameW, frameH, originX, originY, gridW, gridH, 2, isLive);
        ctx.restore();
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
      const { trailCtx, trailBuffer, layout, _introState } = this;
      const { dpr } = layout;
      const tNow = now * 0.001;
      const isMono = this.activeColorMode === "monochrome";
      const introCfg = this.config.intro_config || cloneIntroConfig(null);
      const palKey = isMono ? "monochrome_ice" : (introCfg.particle_color || "gold_warm");
      const pal = (this.introSprites && this.introSprites[palKey]) || {
        primary: this.spriteGold,
        secondary: this.spriteWarm,
        rgb1: "255, 214, 114",
        rgb2: "255, 246, 222",
      };
      const qtyMul = Math.max(0.2, Math.min(2.5, Number(introCfg.particle_quantity) || 1.0));
      const sizeMul = Math.max(0.5, Math.min(2.2, Number(introCfg.particle_size) || 1.0));
      const glowMul = Math.max(0.0, Math.min(2.0, Number(introCfg.glow_intensity) ?? 1.0));
      const dirMode = introCfg.particle_direction || "converge";
      const introElapsed = _introState.elapsedSec;
      const timeline = _introState.timeline || [];

      const findSeg = (id) => timeline.find((s) => s.id === id) || null;
      const segAwaken = findSeg("particle_awakening");
      const segVortex = findSeg("cosmic_vortex");
      const segPortal = findSeg("energy_portal");
      const segForm = findSeg("portrait_formation");
      const segOutline = findSeg("facial_outline");
      const segBurst = findSeg("final_burst");
      const segLiving = findSeg("living_transition");

      // Fade contour trails smoothly after Divine Tracing completes.
      const outlineDone = !segOutline || introElapsed > segOutline.endSec;
      const fadeAlpha = this.allSettled && !_introState.active ? 0.075 : outlineDone ? 0.052 : 0.008;
      trailCtx.save();
      trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      trailCtx.globalCompositeOperation = "destination-out";
      trailCtx.fillStyle = `rgba(0, 0, 0, ${fadeAlpha})`;
      trailCtx.fillRect(0, 0, width, height);
      trailCtx.restore();

      const sm5 = (t) => {
        const c = Math.max(0, Math.min(1, t));
        return c * c * c * (c * (c * 6 - 15) + 10);
      };

      // Stage 1: Infinite Void / Awakening (C2 quintic fade in/out + accelerating spin into Vortex)
      if (segAwaken && introElapsed >= segAwaken.startSec && introElapsed <= segAwaken.endSec + 0.42) {
        const u = Math.max(0, Math.min(1, (introElapsed - segAwaken.startSec) / Math.max(0.1, segAwaken.duration)));
        const fadeIn = sm5(u / 0.28);
        const fadeOut = introElapsed > segAwaken.endSec ? sm5(1 - (introElapsed - segAwaken.endSec) / 0.42) : 1.0;
        this._renderAwakeningParticles(
          ctx, tNow, u, fadeIn * fadeOut, width, height, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode
        );
      }

      // Stage 2: Cosmic Vortex (seamless velocity handoff from Stage 1 + 0.42s overlap dissolve into Portal)
      if (segVortex && introElapsed >= segVortex.startSec && introElapsed <= segVortex.endSec + 0.42) {
        const u = Math.max(0, Math.min(1, (introElapsed - segVortex.startSec) / Math.max(0.1, segVortex.duration)));
        const fadeIn = sm5(u / 0.30);
        const fadeOut = introElapsed > segVortex.endSec ? sm5(1 - (introElapsed - segVortex.endSec) / 0.42) : 1.0;
        this._renderCosmicVortexScene(
          ctx, tNow, u, fadeIn * fadeOut, width, height, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode
        );
      }

      // Stage 3: Energy Portal (3D Celestial Orbital Mechanism) or Live Hold Preview
      if (this._orbitalHold) {
        this._renderEnergyPortalScene(
          ctx, dtSec, speed, tNow, 0.50, 1.0, width, height, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode, isMono, true
        );
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return;
      }

      if (segPortal && introElapsed >= segPortal.startSec && introElapsed <= segPortal.endSec + 0.48) {
        const u = Math.max(0, Math.min(1, (introElapsed - segPortal.startSec) / Math.max(0.1, segPortal.duration)));
        const fadeIn = sm5(u / 0.28);
        const fadeOut = introElapsed > segPortal.endSec ? sm5(1 - (introElapsed - segPortal.endSec) / 0.48) : 1.0;
        this._renderEnergyPortalScene(
          ctx, dtSec, speed, tNow, u, fadeIn * fadeOut, width, height, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode, isMono, false
        );
      }

      // Stage 5: Divine Tracing (golden + warm-white + subtle violet contour light gliding over formed portrait)
      if (segOutline && introElapsed >= segOutline.startSec && introElapsed <= segOutline.endSec + 0.55 && glowMul > 0.01) {
        const uSpan = Math.max(0.1, segOutline.duration);
        const rel = introElapsed - segOutline.startSec;
        const tracerOpacity = rel < 0.30 ? sm5(rel / 0.30) : rel > uSpan ? sm5(1 - (rel - uSpan) / 0.55) : 1.0;
        const tracerCount = Math.min(this.tracerFireflies.length, Math.max(8, Math.round(42 * qtyMul)));
        const traceMode = (this._introVariant && this._introVariant.traceMode) || "simultaneous";

        if (tracerOpacity > 0.01) {
          trailCtx.save();
          trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          trailCtx.globalCompositeOperation = "lighter";
          trailCtx.lineCap = "round";

          ctx.save();
          ctx.globalCompositeOperation = "lighter";

          const lineWeightMul = this.allSettled ? 0.68 : 1.0;
          for (let ti = 0; ti < tracerCount; ti++) {
            const f = this.tracerFireflies[ti];
            const path = this.contours[f.pathIdx];
            let traceStart = f.stagger * 0.50;
            if (traceMode === "sequential_stagger") {
              traceStart = (ti / Math.max(1, tracerCount)) * uSpan * 0.32;
            }
            const rev = traceMode === "mirrored" ? (ti % 2 === 0 ? !f.reverse : f.reverse) : f.reverse;
            const traceDur = Math.max(0.22, uSpan - traceStart);
            const rawU = Math.max(0, Math.min(1, (rel - traceStart) / traceDur));
            const u = rawU * rawU * rawU * (rawU * (rawU * 6 - 15) + 10);
            const pt = this._sampleContourPoint(path, u, rev);
            const fx = Math.sin(tNow * f.flutterFreq * 1.4 + f.phase) * (f.flutterAmp * 0.14);
            const fy = Math.cos(tNow * f.flutterFreq * 1.2 + f.phase) * (f.flutterAmp * 0.14);
            const curX = originX + pt[0] * gridW + fx;
            const curY = originY + pt[1] * gridH + fy;

            if (f.hasPrev && rawU > 0.01 && rawU < 1.0) {
              const lineAlpha = Math.min(0.85, 0.44 * lineWeightMul * tracerOpacity * Math.min(1.5, glowMul));
              trailCtx.strokeStyle =
                ti % 7 === 0 && !isMono
                  ? `rgba(176, 134, 255, ${(lineAlpha * 0.72).toFixed(3)})`
                  : f.isGold
                    ? `rgba(${pal.rgb1}, ${lineAlpha.toFixed(3)})`
                    : `rgba(${pal.rgb2}, ${lineAlpha.toFixed(3)})`;
              trailCtx.lineWidth = Math.max(0.85, 1.85 * Math.min(1.5, sizeMul));
              trailCtx.beginPath();
              trailCtx.moveTo(f.prevX, f.prevY);
              trailCtx.lineTo(curX, curY);
              trailCtx.stroke();

              if (Math.random() < Math.min(0.85, 0.38 * speed * qtyMul)) {
                this._spawnTrailSpark(curX, curY, f.isGold);
              }
            }

            f.prevX = curX;
            f.prevY = curY;
            f.hasPrev = true;

            const wingPulse = 0.65 + 0.35 * Math.sin(tNow * 6.5 + f.phase);
            const drawSize = f.size * sizeMul * (0.85 + 0.25 * wingPulse);
            ctx.globalAlpha = Math.min(1.0, tracerOpacity * wingPulse * Math.min(1.4, glowMul));
            const sprite = f.isGold ? pal.primary : pal.secondary;
            ctx.drawImage(sprite, curX - drawSize * 0.5, curY - drawSize * 0.5, drawSize, drawSize);
          }

          ctx.restore();
          trailCtx.restore();
        }
      }

      // Composite glowing contour trails cleanly onto main canvas (restrained alpha when portrait is underneath).
      if (!this.allSettled || _introState.active || introElapsed < _introState.totalSec + 1.2) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = this.allSettled
          ? Math.min(0.62, Math.max(0.14, glowMul * 0.56))
          : Math.min(1.0, Math.max(0.15, glowMul));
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
        const alpha = Math.max(0, s.life / s.maxLife) * Math.min(1.4, glowMul);
        ctx.globalAlpha = Math.min(1.0, alpha * 0.85);
        const sprite = s.isGold ? pal.primary : pal.secondary;
        const sz = s.size * sizeMul;
        ctx.drawImage(sprite, s.x - sz * 0.5, s.y - sz * 0.5, sz, sz);
      }
      ctx.restore();

      // Stage 4: Portrait Formation — particles from Energy Portal wave assemble real photo details into ASCII portrait
      if (segForm && _introState.active && introElapsed >= segForm.startSec && introElapsed <= segForm.endSec + 0.15) {
        const formU = Math.max(0, Math.min(1.08, (introElapsed - segForm.startSec) / Math.max(0.15, segForm.duration)));
        this._renderFaceFormationSwarm(
          ctx, tNow, Math.min(1.0, formU), width, height, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode, isMono
        );
      }

      // Stage 6: Grand Reveal Burst — hollow silhouette shockwave & perimeter sparks enhancing clarity (never covering face!)
      if (segBurst && introElapsed >= segBurst.startSec && introElapsed <= segBurst.endSec + 0.45) {
        const u = Math.max(0, Math.min(1.3, (introElapsed - segBurst.startSec) / Math.max(0.1, segBurst.duration)));
        this._renderFinalBurstScene(
          ctx, dtSec, speed, u, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode, isMono
        );
      }

      // Stage 7: Post-Intro Living Portrait Transition — smooth ease into drifting ambient fireflies & STILL/LIVE world
      const showPhase4 = (fxEmbers ? fxEmbers.enabled : true) || (fxBloom ? fxBloom.enabled : false);
      const isPostIntro = this.allSettled && !_introState.active;
      let settledBlend = 0;
      if (isPostIntro) {
        settledBlend = _introState.hasLivingScene ? 1.0 : Math.min(1.0, (_introState.postSec || 0) / 0.75);
      } else if (segLiving && introElapsed >= segLiving.startSec) {
        const lu = Math.max(0, Math.min(1, (introElapsed - segLiving.startSec) / Math.max(0.1, segLiving.duration)));
        settledBlend = lu * lu * lu * (lu * (lu * 6 - 15) + 10);
      }
      if (settledBlend > 0.01 && showPhase4) {
        const driftFade = settledBlend;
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

    _initIntroPools() {
      this.awakeningParticles = [];
      for (let i = 0; i < 480; i++) {
        this.awakeningParticles.push({
          angle: (i / 480) * Math.PI * 2 + (Math.random() - 0.5) * 0.65,
          armSpread: (Math.random() - 0.5) * 0.72,
          rFrac: 0.14 + Math.pow(Math.random(), 0.78) * 0.96,
          nx: Math.random(),
          ny: Math.random(),
          size: 5 + Math.random() * 11,
          phase: Math.random() * Math.PI * 2,
          freq: 1.8 + Math.random() * 2.8,
          isGold: i % 5 !== 1,
          isViolet: i % 6 === 0,
          depthLayer: i % 3,
        });
      }

      this.portalSparks = [];
      for (let i = 0; i < 260; i++) {
        this.portalSparks.push({
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 1,
          len: 16,
          thick: 4,
          isViolet: i % 7 === 0,
        });
      }

      this.portalNodes = [];
      for (let i = 0; i < 60; i++) {
        this.portalNodes.push({
          ringIdx: i % 3,
          angleOffset: (i / 60) * Math.PI * 2 + Math.random() * 0.2,
          speedMul: 0.72 + (i % 5) * 0.19,
          size: 7 + (i % 4) * 3.0,
          phase: Math.random() * Math.PI * 2,
          isFastMeteor: i % 9 === 0,
        });
      }

      // Reusable 3D orbital vertex scratch buffers (72 segments + closed endpoint per ring = 73)
      this._ringSegs = 72;
      this._ringPtsX = [new Float32Array(73), new Float32Array(73), new Float32Array(73)];
      this._ringPtsY = [new Float32Array(73), new Float32Array(73), new Float32Array(73)];
      this._ringPtsZ = [new Float32Array(73), new Float32Array(73), new Float32Array(73)];
      this._ringPtsP = [new Float32Array(73), new Float32Array(73), new Float32Array(73)];
      this._ringPhases = [0.0, 1.4, 2.8];
      this._orbitalTime = 0.0;
      this._orbitalPulse = { progress: 0.15, burstDone: false };

      this.orbitalDust = [];
      for (let i = 0; i < 140; i++) {
        this.orbitalDust.push({
          theta: Math.random() * Math.PI * 2,
          phi: (Math.random() - 0.5) * Math.PI * 0.85,
          rFrac: 0.35 + Math.random() * 1.15,
          speed: (0.12 + Math.random() * 0.34) * (i % 2 === 0 ? 1 : -1),
          size: 4.5 + Math.random() * 9.5,
          phase: Math.random() * Math.PI * 2,
          isGold: i % 4 !== 1,
          isViolet: i % 5 === 0,
        });
      }

      this._orbitalBurstPool = [];
      for (let i = 0; i < 36; i++) {
        this._orbitalBurstPool.push({
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 1,
          len: 18,
          thick: 4,
          isViolet: i % 3 === 1,
        });
      }

      this.burstSparks = [];
      for (let i = 0; i < 260; i++) {
        this.burstSparks.push({
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 1,
          size: 10,
          isGold: i % 3 !== 2,
        });
      }

      this.introStars = [];
      for (let i = 0; i < 85; i++) {
        this.introStars.push({
          nx: Math.random(),
          ny: Math.random(),
          r: 0.7 + Math.random() * 1.4,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.25 + Math.random() * 0.55,
        });
      }
    }

    _playIntroSound(sceneId) {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!this._introAudioCtx) {
          this._introAudioCtx = new AudioCtx();
        }
        const ctx = this._introAudioCtx;
        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {});
        }
        const now = ctx.currentTime;
        const introCfg = this.config.intro_config || {};
        const sfxVol = Math.max(0, Math.min(1, introCfg.sfx_volume !== undefined ? Number(introCfg.sfx_volume) : 0.75));
        if (sfxVol <= 0.001) return;
        const peakGain = Math.max(0.0005, 0.045 * sfxVol);
        const notes = {
          particle_awakening: [196.0, 293.66],
          cosmic_vortex: [246.94, 369.99],
          energy_portal: [293.66, 440.0],
          portrait_formation: [329.63, 493.88, 659.25],
          facial_outline: [392.0, 587.33],
          final_burst: [440.0, 554.37, 659.25, 880.0],
          living_transition: [523.25, 659.25, 783.99],
        }[sceneId] || [330];

        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = idx === 0 ? "sine" : "triangle";
          osc.frequency.setValueAtTime(freq, now + idx * 0.04);
          gain.gain.setValueAtTime(0.0001, now + idx * 0.04);
          gain.gain.exponentialRampToValueAtTime(peakGain, now + idx * 0.04 + 0.08);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.04 + 0.65);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + idx * 0.04);
          osc.stop(now + idx * 0.04 + 0.68);
        });
      } catch (_) {
        // Ignore browser audio restrictions gracefully.
      }
    }

    _renderIntroAtmosphere(ctx, tNow, backdropAlpha, width, height, introCfg) {
      const atm = introCfg.background_atmosphere || "obsidian_dark";
      const introFade = Math.max(0, 1.0 - backdropAlpha * 0.9);
      if (atm === "obsidian_dark" || introFade <= 0.01) return;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      if (atm === "starlight_veil") {
        for (const st of this.introStars) {
          const tw = 0.35 + 0.65 * Math.sin(tNow * 2.4 + st.phase);
          ctx.fillStyle = `rgba(220, 232, 255, ${(st.alpha * tw * introFade * 0.85).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(st.nx * width, st.ny * height, st.r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (atm === "purple_nebula") {
        const g1 = ctx.createRadialGradient(width * 0.32, height * 0.42, 0, width * 0.32, height * 0.42, width * 0.55);
        g1.addColorStop(0, `rgba(116, 76, 224, ${(0.22 * introFade).toFixed(3)})`);
        g1.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, width, height);

        const g2 = ctx.createRadialGradient(width * 0.68, height * 0.58, 0, width * 0.68, height * 0.58, width * 0.5);
        g2.addColorStop(0, `rgba(62, 118, 226, ${(0.18 * introFade).toFixed(3)})`);
        g2.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, width, height);
      } else if (atm === "golden_haze") {
        const g = ctx.createRadialGradient(width * 0.5, height * 0.46, 0, width * 0.5, height * 0.46, Math.max(width, height) * 0.62);
        g.addColorStop(0, `rgba(255, 192, 86, ${(0.20 * introFade).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(186, 108, 42, ${(0.08 * introFade).toFixed(3)})`);
        g.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
    }

    _smootherstep(t) {
      const c = Math.max(0, Math.min(1, t));
      return c * c * c * (c * (c * 6 - 15) + 10);
    }

    _drawStreak(ctx, dpr, x, y, ang, len, thick, sprite, alpha) {
      if (alpha <= 0.015 || !sprite) return;
      const c = Math.cos(ang) * dpr;
      const s = Math.sin(ang) * dpr;
      ctx.setTransform(c, s, -s, c, x * dpr, y * dpr);
      ctx.globalAlpha = alpha > 1 ? 1 : alpha;
      ctx.drawImage(sprite, -len * 0.78, -thick * 0.5, len, thick);
    }

    _renderAwakeningParticles(
      ctx, tNow, u, fade, width, height, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode
    ) {
      if (glowMul <= 0.01 || fade <= 0.01) return;
      const count = Math.min(this.awakeningParticles.length, Math.max(48, Math.round(360 * qtyMul)));
      const cx = originX + gridW * 0.5;
      const cy = originY + gridH * 0.46;
      const maxR = Math.max(gridW, gridH) * 0.72;
      const vr = this._introVariant || { spiralSign: 1, spiralArms: 4 };
      const pull = this._smootherstep((u - 0.24) / 0.76);
      const spinRamp = vr.spiralSign * 1.45 * pull * pull * pull;
      const isMono = this.activeColorMode === "monochrome";

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      if (this.spriteNebulaViolet && !isMono) {
        const nebSize = maxR * (0.95 + 0.35 * u);
        ctx.globalAlpha = fade * (0.24 + 0.34 * this._smootherstep(u)) * Math.min(1.4, glowMul);
        ctx.drawImage(this.spriteNebulaViolet, cx - nebSize * 0.5, cy - nebSize * 0.5, nebSize, nebSize);
      }

      // Stage 1: Infinite Void Singularity Heart + Anamorphic Lens Flare
      const corePulse = 0.78 + 0.22 * Math.sin(tNow * 4.8);
      const coreR = (10 + 44 * this._smootherstep(Math.min(1, u * 1.15))) * sizeMul * Math.min(1.5, glowMul);
      const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 2.8);
      coreGrad.addColorStop(0, `rgba(255, 254, 248, ${(0.95 * fade * corePulse).toFixed(3)})`);
      coreGrad.addColorStop(0.16, `rgba(${pal.rgb2}, ${(0.72 * fade * corePulse).toFixed(3)})`);
      coreGrad.addColorStop(0.42, `rgba(${pal.rgb1}, ${(0.34 * fade).toFixed(3)})`);
      coreGrad.addColorStop(0.75, isMono ? `rgba(210, 224, 240, ${(0.12 * fade).toFixed(3)})` : `rgba(148, 108, 248, ${(0.16 * fade).toFixed(3)})`);
      coreGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * 2.8, 0, Math.PI * 2);
      ctx.fill();

      if (this.spriteFlareH && !isMono) {
        const flareW = maxR * (0.35 + 0.62 * this._smootherstep(u)) * Math.min(1.4, glowMul);
        const flareH = (12 + 12 * corePulse) * sizeMul;
        ctx.globalAlpha = Math.min(0.85, fade * (0.35 + 0.45 * u) * corePulse);
        ctx.drawImage(this.spriteFlareH, cx - flareW * 0.5, cy - flareH * 0.5, flareW, flareH);
      }

      // Multi-depth cosmic stardust gliding smoothly into rotating Vortex orbits (zero angular jerk!)
      for (let i = 0; i < count; i++) {
        const p = this.awakeningParticles[i];
        const armAngle = ((i % vr.spiralArms) / vr.spiralArms) * Math.PI * 2;
        const depthLayer = p.depthLayer;
        const z = 0.16 + depthLayer * 0.42 + 0.22 * Math.sin(tNow * 1.4 + p.phase);
        const persp = 1.0 / (1.0 + z * 0.52);
        const aspectSquash = 0.78;
        const entryR = p.rFrac * maxR * persp * 1.02;
        const entryTheta = armAngle + p.angle * 0.26 + p.armSpread + spinRamp;

        let px;
        let py;
        const driftX = Math.sin(tNow * 1.3 + p.phase) * 14 * (1 - pull) * persp;
        const driftY = Math.cos(tNow * 1.1 + p.phase) * 10 * (1 - pull) * persp;
        if (dirMode === "ascend") {
          const sx = p.nx * width + driftX;
          const sy = ((p.ny - u * 0.28 + 1.0) % 1.0) * height;
          const tx = cx + Math.cos(entryTheta) * entryR;
          const ty = cy + Math.sin(entryTheta) * entryR * aspectSquash;
          px = sx + (tx - sx) * pull;
          py = sy + (ty - sy) * pull;
        } else if (dirMode === "expand") {
          const r = entryR * (0.04 + 0.34 * pull);
          px = cx + Math.cos(entryTheta) * r + driftX * 0.4;
          py = cy + Math.sin(entryTheta) * r * aspectSquash + driftY * 0.4;
        } else {
          const sx = p.nx * width + driftX;
          const sy = p.ny * height + driftY;
          const tx = cx + Math.cos(entryTheta) * entryR;
          const ty = cy + Math.sin(entryTheta) * entryR * aspectSquash;
          px = sx + (tx - sx) * pull;
          py = sy + (ty - sy) * pull;
        }

        const emergeGate = this._smootherstep((u - (i % 11) * 0.028) / 0.38);
        const pulse = 0.52 + 0.48 * Math.sin(tNow * p.freq + p.phase);
        const alpha = Math.min(1.0, emergeGate * fade * pulse * persp * 0.92 * Math.min(1.5, glowMul));
        if (alpha <= 0.015) continue;

        const sz = p.size * sizeMul * persp * (0.72 + 0.36 * pulse);
        const sprite = (!isMono && p.isViolet && this.spriteViolet)
          ? this.spriteViolet
          : (p.isGold ? pal.primary : pal.secondary);
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprite, px - sz * 0.5, py - sz * 0.5, sz, sz);
      }
      ctx.globalAlpha = 1.0;
      ctx.restore();
    }

    _renderCosmicVortexScene(
      ctx, tNow, u, fade, width, height, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode
    ) {
      if (glowMul <= 0.01 || fade <= 0.01) return;
      const dpr = this.layout.dpr || 1;
      const count = Math.min(this.awakeningParticles.length, Math.max(60, Math.round(380 * qtyMul)));
      const cx = originX + gridW * 0.5;
      const cy = originY + gridH * 0.46;
      const maxR = Math.max(gridW, gridH) * 0.72;
      const portalEdgeR = Math.min(gridW, gridH) * 0.28;
      const vr = this._introVariant || { spiralSign: 1, spiralArms: 4 };
      const aspectSquash = 0.78;
      const isMono = this.activeColorMode === "monochrome";
      const spinCarry = vr.spiralSign * 1.45;
      const uEase = this._smootherstep(u);

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      // Stage 2a: Volumetric Rotating Spiral Nebula Clouds (smooth fade-in, zero pop!)
      if (this.spriteNebulaGold && this.spriteNebulaViolet) {
        const cloudCount = 24;
        const cloudCurve = dirMode === "expand" ? 0.38 + 0.58 * uEase : (1.0 - 0.65 * Math.pow(u, 1.1));
        for (let c = 0; c < cloudCount; c++) {
          const armAng = ((c % vr.spiralArms) / vr.spiralArms) * Math.PI * 2;
          const rNorm = 0.22 + (c / cloudCount) * 0.74;
          const cr = Math.max(portalEdgeR * 0.45, rNorm * maxR * cloudCurve);
          const cTheta = armAng + (c * 0.42) + spinCarry + vr.spiralSign * (u * 4.4 + (1.0 - rNorm) * 1.35);
          const cpx = cx + Math.cos(cTheta) * cr;
          const cpy = cy + Math.sin(cTheta) * cr * aspectSquash;
          const cSize = maxR * (0.24 + 0.14 * (1 - rNorm)) * (1.05 - 0.22 * u);
          ctx.globalAlpha = fade * (0.44 - 0.18 * rNorm) * Math.min(1.4, glowMul);
          const clSprite = (!isMono && c % 2 === 1) ? this.spriteNebulaViolet : this.spriteNebulaGold;
          ctx.drawImage(clSprite, cpx - cSize * 0.5, cpy - cSize * 0.5, cSize, cSize);
        }
        ctx.globalAlpha = 1.0;
      }

      // Stage 2b Pass 1: Motion-blurred Comet Streaks using fast direct CTM transform (zero per-particle save/restore!)
      for (let i = 0; i < count; i++) {
        const p = this.awakeningParticles[i];
        if (p.depthLayer >= 2) continue;
        const armAngle = ((i % vr.spiralArms) / vr.spiralArms) * Math.PI * 2;
        const z = 0.16 + p.depthLayer * 0.42 + 0.22 * Math.sin(tNow * 1.4 + p.phase);
        const persp = 1.0 / (1.0 + z * 0.52);
        const entryR = p.rFrac * maxR * persp * 1.02;
        const entryTheta = armAngle + p.angle * 0.26 + p.armSpread + spinCarry;

        const rCurve = dirMode === "expand" ? 0.38 + 0.58 * uEase : (1.0 - 0.72 * Math.pow(u, 1.12));
        const r = Math.max(portalEdgeR * 0.28 * persp, rCurve * entryR);
        const theta = entryTheta + vr.spiralSign * (u * 5.0 + (1.0 - r / Math.max(1, maxR)) * 1.25);
        const px = cx + Math.cos(theta) * r;
        const py = cy + Math.sin(theta) * r * aspectSquash;

        const prevU = Math.max(0, u - 0.052);
        const prevEase = this._smootherstep(prevU);
        const prevCurve = dirMode === "expand" ? 0.38 + 0.58 * prevEase : (1.0 - 0.72 * Math.pow(prevU, 1.12));
        const prevR = Math.max(portalEdgeR * 0.28 * persp, prevCurve * entryR);
        const prevTheta = entryTheta + vr.spiralSign * (prevU * 5.0 + (1.0 - prevR / Math.max(1, maxR)) * 1.25);
        const dx = px - (cx + Math.cos(prevTheta) * prevR);
        const dy = py - (cy + Math.sin(prevTheta) * prevR * aspectSquash);
        const dist = Math.hypot(dx, dy);
        if (dist > 1.5) {
          const pulse = 0.54 + 0.46 * Math.sin(tNow * p.freq + p.phase);
          const alpha = Math.min(1.0, fade * pulse * persp * 0.88 * Math.min(1.5, glowMul));
          const stSprite = (!isMono && p.isViolet && this.spriteStreakViolet) ? this.spriteStreakViolet : this.spriteStreak;
          this._drawStreak(ctx, dpr, px, py, Math.atan2(dy, dx), Math.min(54 * sizeMul, Math.max(12, dist * 1.5)) * persp, (3.2 + (p.depthLayer === 0 ? 1.6 : 0.6)) * persp * sizeMul, stSprite, alpha * 0.82);
        }
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Stage 2b Pass 2: Glowing star heads (normal transform)
      for (let i = 0; i < count; i++) {
        const p = this.awakeningParticles[i];
        const armAngle = ((i % vr.spiralArms) / vr.spiralArms) * Math.PI * 2;
        const z = 0.16 + p.depthLayer * 0.42 + 0.22 * Math.sin(tNow * 1.4 + p.phase);
        const persp = 1.0 / (1.0 + z * 0.52);
        const entryR = p.rFrac * maxR * persp * 1.02;
        const entryTheta = armAngle + p.angle * 0.26 + p.armSpread + spinCarry;

        const rCurve = dirMode === "expand" ? 0.38 + 0.58 * uEase : (1.0 - 0.72 * Math.pow(u, 1.12));
        const r = Math.max(portalEdgeR * 0.28 * persp, rCurve * entryR);
        const theta = entryTheta + vr.spiralSign * (u * 5.0 + (1.0 - r / Math.max(1, maxR)) * 1.25);
        const px = cx + Math.cos(theta) * r;
        const py = cy + Math.sin(theta) * r * aspectSquash;

        const pulse = 0.54 + 0.46 * Math.sin(tNow * p.freq + p.phase);
        const alpha = Math.min(1.0, fade * pulse * persp * 0.90 * Math.min(1.5, glowMul));
        const sz = p.size * sizeMul * persp * (0.76 + 0.34 * pulse);
        const headSprite = (!isMono && p.isViolet && this.spriteViolet)
          ? this.spriteViolet
          : (p.isGold ? pal.primary : pal.secondary);
        ctx.globalAlpha = alpha * 0.85;
        ctx.drawImage(headSprite, px - sz * 0.5, py - sz * 0.5, sz, sz);
      }
      ctx.globalAlpha = 1.0;

      // Accretion core intensification & pre-portal gravitational ring shimmer (u: 0.58 -> 1.0)
      if (u > 0.58) {
        const seed = this._smootherstep((u - 0.58) / 0.42);
        const seedR = portalEdgeR * (0.48 + 0.72 * seed);
        const seedGrad = ctx.createRadialGradient(cx, cy, seedR * 0.14, cx, cy, seedR * 1.45);
        seedGrad.addColorStop(0.0, "rgba(0, 0, 0, 0)");
        seedGrad.addColorStop(0.32, `rgba(${pal.rgb2}, ${(0.52 * seed * fade).toFixed(3)})`);
        seedGrad.addColorStop(0.58, isMono ? `rgba(${pal.rgb1}, ${(0.28 * seed * fade).toFixed(3)})` : `rgba(148, 108, 248, ${(0.28 * seed * fade).toFixed(3)})`);
        seedGrad.addColorStop(1.0, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = seedGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, seedR * 1.45, 0, Math.PI * 2);
        ctx.fill();

        if (this.spriteFlareH && !isMono) {
          const fw = maxR * (0.42 + 0.52 * seed);
          const fh = 18 * sizeMul;
          ctx.globalAlpha = seed * fade * 0.65;
          ctx.drawImage(this.spriteFlareH, cx - fw * 0.5, cy - fh * 0.5, fw, fh);
        }
      }
      ctx.restore();
    }

    _projectOrbitalPoint(r, theta, sinR, cosR, sinP, cosP, sinY, cosY, cx, cy, fov, out) {
      const lx = r * Math.cos(theta);
      const ly = r * Math.sin(theta);
      const y1 = ly * cosP;
      const z1 = ly * sinP;
      const x2 = lx * cosY + z1 * sinY;
      const z2 = -lx * sinY + z1 * cosY;
      const x3 = x2 * cosR - y1 * sinR;
      const y3 = x2 * sinR + y1 * cosR;
      const persp = fov / Math.max(fov * 0.35, fov + z2);
      out[0] = cx + x3 * persp;
      out[1] = cy + y3 * persp;
      out[2] = z2;
      out[3] = persp;
    }

    _drawOrbitalHalfArcs(ctx, ri, drawBack, col, alpha, sizeMul, glowScale, phaseAngle) {
      const segs = this._ringSegs;
      const px = this._ringPtsX[ri];
      const py = this._ringPtsY[ri];
      const pz = this._ringPtsZ[ri];
      const pp = this._ringPtsP[ri];
      if (!px || glowScale <= 0.01) return;

      const depthMul = drawBack ? 0.38 : 1.0;
      const baseAlpha = Math.min(1.0, alpha * depthMul * glowScale);
      if (baseAlpha <= 0.01) return;

      // Pass 1: Soft atmospheric outer aura filament (chunked depth-correct runs for zero-flicker 3D crossing)
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let pass = 0; pass < 2; pass++) {
        const isCorePass = pass === 1;
        const passAlpha = isCorePass ? Math.min(0.95, baseAlpha * 0.56) : Math.min(0.65, baseAlpha * 0.18);
        const baseLW = (isCorePass ? 2.1 : 10.5) * Math.min(1.5, sizeMul);

        for (let j = 0; j < segs; j++) {
          const zMid = (pz[j] + pz[j + 1]) * 0.5;
          if (drawBack ? zMid <= 0 : zMid > 0) continue;
          const pMid = (pp[j] + pp[j + 1]) * 0.5;
          const fadeZ = drawBack ? Math.max(0.28, 1.0 - zMid / 260) : 1.0;
          ctx.strokeStyle = isCorePass
            ? `rgba(255, 252, 240, ${(passAlpha * fadeZ).toFixed(3)})`
            : `rgba(${col}, ${(passAlpha * fadeZ).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.7, baseLW * pMid);
          ctx.beginPath();
          ctx.moveTo(px[j], py[j]);
          ctx.lineTo(px[j + 1], py[j + 1]);
          ctx.stroke();
        }
      }

      // Pass 2: Metallic celestial carrier rail + rotating astrolabe tick graduations
      ctx.strokeStyle = `rgba(${col}, ${(Math.min(0.95, baseAlpha * 0.72)).toFixed(3)})`;
      for (let j = 0; j < segs; j++) {
        const zMid = (pz[j] + pz[j + 1]) * 0.5;
        if (drawBack ? zMid <= 0 : zMid > 0) continue;
        const pMid = (pp[j] + pp[j + 1]) * 0.5;
        ctx.lineWidth = Math.max(0.8, 3.0 * pMid * Math.min(1.5, sizeMul));
        ctx.beginPath();
        ctx.moveTo(px[j], py[j]);
        ctx.lineTo(px[j + 1], py[j + 1]);
        ctx.stroke();
      }

      // Delicate rotating celestial ticks on foreground arc segments (every 3rd vertex = 24 ticks)
      if (!drawBack && baseAlpha > 0.12) {
        const tickShift = Math.floor((((phaseAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / ((Math.PI * 2) / segs));
        ctx.strokeStyle = `rgba(${col}, ${(Math.min(0.68, baseAlpha * 0.42)).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.7, 1.1 * sizeMul);
        ctx.beginPath();
        for (let k = 0; k < segs; k += 3) {
          const j = (k + tickShift) % segs;
          if (pz[j] > 0) continue;
          const jNext = (j + 1) % segs;
          const tx = px[jNext] - px[j];
          const ty = py[jNext] - py[j];
          const tLen = Math.hypot(tx, ty);
          if (tLen < 0.5) continue;
          const nx = -ty / tLen;
          const ny = tx / tLen;
          const tickLen = (k % 6 === 0 ? 7.5 : 4.2) * pp[j] * sizeMul;
          ctx.moveTo(px[j] - nx * tickLen * 0.35, py[j] - ny * tickLen * 0.35);
          ctx.lineTo(px[j] + nx * tickLen * 0.65, py[j] + ny * tickLen * 0.65);
        }
        ctx.stroke();
      }
    }

    _drawOrbitalTrails(ctx, dpr, ri, drawBack, trailSpec, col, alpha, trailGain, sizeMul, phaseAngle, pal) {
      const segs = this._ringSegs;
      const px = this._ringPtsX[ri];
      const py = this._ringPtsY[ri];
      const pz = this._ringPtsZ[ri];
      const pp = this._ringPtsP[ri];
      if (!px || trailGain <= 0.01) return;

      const twoPi = Math.PI * 2;
      const depthMul = drawBack ? 0.42 : 1.0;

      // Fluid travelling light ribbons with staggered arc spans along the 3D orbital spline
      for (let s = 0; s < trailSpec.length; s++) {
        const tr = trailSpec[s];
        const headAng = phaseAngle * tr.speedMul + tr.offset;
        const arcRad = tr.span;
        const steps = Math.max(6, Math.round((arcRad / twoPi) * segs));
        const dirSign = tr.speedMul >= 0 ? 1 : -1;

        for (let stepIdx = 0; stepIdx < steps; stepIdx++) {
          const frac0 = stepIdx / steps;
          const frac1 = (stepIdx + 1) / steps;
          const a0 = headAng - dirSign * arcRad * (1.0 - frac0);
          const a1 = headAng - dirSign * arcRad * (1.0 - frac1);
          const normA0 = ((a0 % twoPi) + twoPi) % twoPi;
          const normA1 = ((a1 % twoPi) + twoPi) % twoPi;
          const f0 = (normA0 / twoPi) * segs;
          const f1 = (normA1 / twoPi) * segs;
          const i0 = Math.floor(f0) % segs;
          const i1 = Math.floor(f1) % segs;
          const t0 = f0 - Math.floor(f0);
          const t1 = f1 - Math.floor(f1);

          const z0 = pz[i0] + (pz[i0 + 1] - pz[i0]) * t0;
          if (drawBack ? z0 <= 0 : z0 > 0) continue;

          const x0 = px[i0] + (px[i0 + 1] - px[i0]) * t0;
          const y0 = py[i0] + (py[i0 + 1] - py[i0]) * t0;
          const x1 = px[i1] + (px[i1 + 1] - px[i1]) * t1;
          const y1 = py[i1] + (py[i1 + 1] - py[i1]) * t1;
          const p0 = pp[i0] + (pp[i0 + 1] - pp[i0]) * t0;

          const headCurve = Math.pow(frac1, 1.65);
          const segAlpha = Math.min(1.0, alpha * trailGain * depthMul * tr.bright * headCurve);
          if (segAlpha <= 0.015) continue;

          // Outer glow tail + white incandescent inner filament
          ctx.strokeStyle = `rgba(${col}, ${(segAlpha * 0.48).toFixed(3)})`;
          ctx.lineWidth = Math.max(1.0, (2.5 + 5.2 * headCurve) * p0 * sizeMul);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();

          ctx.strokeStyle = `rgba(255, 253, 245, ${(segAlpha * 0.88).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.7, (0.9 + 1.8 * headCurve) * p0 * sizeMul);
          ctx.stroke();
        }
      }

      // Luminous leading tip sprites + fast energy spark meteors
      if (!drawBack) {
        for (let s = 0; s < trailSpec.length; s++) {
          const tr = trailSpec[s];
          const headAng = ((phaseAngle * tr.speedMul + tr.offset) % twoPi + twoPi) % twoPi;
          const fH = (headAng / twoPi) * segs;
          const idxH = Math.floor(fH) % segs;
          const fracH = fH - Math.floor(fH);
          const zH = pz[idxH] + (pz[idxH + 1] - pz[idxH]) * fracH;
          if (zH > 0) continue;

          const hx = px[idxH] + (px[idxH + 1] - px[idxH]) * fracH;
          const hy = py[idxH] + (py[idxH + 1] - py[idxH]) * fracH;
          const hp = pp[idxH] + (pp[idxH + 1] - pp[idxH]) * fracH;
          const tipSz = (12 + 7 * tr.bright) * hp * sizeMul;
          ctx.globalAlpha = Math.min(1.0, alpha * trailGain * tr.bright * 0.92);
          ctx.drawImage(ri === 2 && this.spriteViolet ? this.spriteViolet : pal.primary, hx - tipSz * 0.5, hy - tipSz * 0.5, tipSz, tipSz);

          // Occasional fast tangent meteor streak
          if (s === 0 || s === 2) {
            const dirSign = tr.speedMul >= 0 ? 1 : -1;
            const tangAng = Math.atan2((py[idxH + 1] - py[idxH]) * dirSign, (px[idxH + 1] - px[idxH]) * dirSign);
            const stSprite = ri === 2 && this.spriteStreakViolet ? this.spriteStreakViolet : this.spriteStreak;
            this._drawStreak(ctx, dpr, hx, hy, tangAng, 28 * hp * sizeMul, 5.2 * hp * sizeMul, stSprite, Math.min(1.0, alpha * trailGain * 0.85));
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          }
        }
        ctx.globalAlpha = 1.0;
      }
    }

    _renderEnergyPortalScene(
      ctx, dtSec, speed, tNow, u, fade, width, height, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode, isMono, isHoldPreview = false
    ) {
      if (glowMul <= 0.01 || fade <= 0.01) return;
      const dpr = this.layout.dpr || 1;
      const cx = originX + gridW * 0.5;
      const cy = originY + gridH * 0.46;
      const vr = this._introVariant || { spiralSign: 1, streamAzimuth: 0.4 };
      const introCfg = this.config.intro_config || {};
      const orb = cloneOrbitalConfig(introCfg.orbital_config);
      const uEase = this._smootherstep(u);
      const expandTerm = isHoldPreview
        ? 0.82
        : dirMode === "converge"
          ? 1.0 - 0.24 * uEase
          : this._smootherstep(Math.min(1, u * 1.06));
      const baseR = Math.min(gridW, gridH) * (0.20 + 0.31 * expandTerm);
      const fov = baseR * 3.2;
      const alpha = fade * Math.min(1.5, glowMul);
      if (alpha <= 0.01) return;

      // Advance continuous phase accumulators cleanly so live slider tweaks never jump
      const timeStep = dtSec * speed * (Number(introCfg.speed) || 1.0) * orb.overall_speed;
      this._orbitalTime += timeStep;
      const tOrb = this._orbitalTime;
      const ringSpeeds = [orb.ring1_speed, orb.ring2_speed, orb.ring3_speed];
      for (let ri = 0; ri < 3; ri++) {
        this._ringPhases[ri] += timeStep * ringSpeeds[ri] * vr.spiralSign;
      }

      // Continuous harmonic core pulse timer (smooth expansion from center through all 3 rings)
      this._orbitalPulse.progress += timeStep * 0.42;
      if (this._orbitalPulse.progress >= 1.25) {
        this._orbitalPulse.progress = 0.0;
        this._orbitalPulse.burstDone = false;
      }
      const pulseWave = this._orbitalPulse.progress;

      // 3 distinct 3D astronomical ring specifications
      const orbAngleRad = (orb.orbital_angle * Math.PI) / 180;
      const tiltScale = orb.tilt;
      const ringDefs = [
        {
          enabled: orb.ring1_enabled,
          rMul: 0.62,
          pitch: 0.90 * tiltScale + Math.sin(tOrb * 0.68) * 0.09 * tiltScale,
          yaw: -0.48 + orbAngleRad + Math.cos(tOrb * 0.46) * 0.12,
          roll: 0.22 + Math.sin(tOrb * 0.34) * 0.08,
          col: pal.rgb1,
          glow: orb.ring1_glow,
          pulseCenter: 0.40,
          trails: [
            { span: 0.44, offset: 0.0, speedMul: 1.0, bright: 1.0 },
            { span: 0.72, offset: 2.2, speedMul: 1.15, bright: 0.85 },
            { span: 0.28, offset: 4.4, speedMul: 1.85, bright: 1.05 },
          ],
        },
        {
          enabled: orb.ring2_enabled,
          rMul: 0.87,
          pitch: 1.14 * tiltScale + Math.cos(tOrb * 0.56 + 1.1) * 0.09 * tiltScale,
          yaw: 0.64 + orbAngleRad + Math.sin(tOrb * 0.42 + 1.5) * 0.13,
          roll: -0.42 + Math.cos(tOrb * 0.29 + 0.7) * 0.08,
          col: pal.rgb2,
          glow: orb.ring2_glow,
          pulseCenter: 0.66,
          trails: [
            { span: 0.58, offset: 0.9, speedMul: 1.0, bright: 0.95 },
            { span: 0.88, offset: 3.1, speedMul: 0.92, bright: 0.78 },
            { span: 0.34, offset: 5.0, speedMul: 1.72, bright: 1.0 },
          ],
        },
        {
          enabled: orb.ring3_enabled,
          rMul: 1.14,
          pitch: 0.72 * tiltScale + Math.sin(tOrb * 0.49 + 2.3) * 0.08 * tiltScale,
          yaw: 1.34 + orbAngleRad + Math.cos(tOrb * 0.37 + 2.6) * 0.14,
          roll: 0.84 + Math.sin(tOrb * 0.25 + 1.9) * 0.09,
          col: isMono ? pal.rgb1 : "176, 134, 255",
          glow: orb.ring3_glow,
          pulseCenter: 0.92,
          trails: [
            { span: 0.64, offset: 1.4, speedMul: 1.0, bright: 0.92 },
            { span: 0.40, offset: 3.6, speedMul: 1.35, bright: 0.98 },
            { span: 0.92, offset: 5.4, speedMul: 0.84, bright: 0.75 },
          ],
        },
      ];

      // Pre-project all 3D vertices into zero-GC buffers
      const segs = this._ringSegs;
      const twoPi = Math.PI * 2;
      const vTmp = [0, 0, 0, 1];
      const activeRings = [];
      for (let ri = 0; ri < 3; ri++) {
        const rd = ringDefs[ri];
        if (!rd.enabled || rd.glow <= 0.01) continue;
        activeRings.push(ri);
        const sinP = Math.sin(rd.pitch);
        const cosP = Math.cos(rd.pitch);
        const sinY = Math.sin(rd.yaw);
        const cosY = Math.cos(rd.yaw);
        const sinR = Math.sin(rd.roll);
        const cosR = Math.cos(rd.roll);
        const r = baseR * rd.rMul;
        const pxArr = this._ringPtsX[ri];
        const pyArr = this._ringPtsY[ri];
        const pzArr = this._ringPtsZ[ri];
        const ppArr = this._ringPtsP[ri];

        for (let j = 0; j <= segs; j++) {
          const theta = (j / segs) * twoPi;
          this._projectOrbitalPoint(r, theta, sinR, cosR, sinP, cosP, sinY, cosY, cx, cy, fov, vTmp);
          pxArr[j] = vTmp[0];
          pyArr[j] = vTmp[1];
          pzArr[j] = vTmp[2];
          ppArr[j] = vTmp[3];
        }
      }

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      // =========================================================================
      // LAYER 1: Deep Cosmic Aura + Subtle Volumetric Light Rays
      // =========================================================================
      const halo = ctx.createRadialGradient(cx, cy, baseR * 0.06, cx, cy, baseR * 2.0);
      halo.addColorStop(0.0, `rgba(${pal.rgb2}, ${(0.22 * alpha * (orb.core_enabled ? orb.core_intensity : 0.4)).toFixed(3)})`);
      halo.addColorStop(0.32, `rgba(${pal.rgb1}, ${(0.24 * alpha).toFixed(3)})`);
      halo.addColorStop(0.66, isMono ? `rgba(${pal.rgb1}, ${(0.12 * alpha).toFixed(3)})` : `rgba(138, 92, 246, ${(0.18 * alpha).toFixed(3)})`);
      halo.addColorStop(1.0, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * 2.0, 0, twoPi);
      ctx.fill();

      if (this.spriteNebulaGold && this.spriteNebulaViolet) {
        const ns = baseR * 2.45;
        ctx.globalAlpha = alpha * 0.36;
        ctx.drawImage(!isMono ? this.spriteNebulaViolet : this.spriteNebulaGold, cx - ns * 0.5, cy - ns * 0.5, ns, ns);
        ctx.globalAlpha = 1.0;
      }

      if (orb.rays_enabled) {
        const rayCount = 6;
        const rayMaxR = baseR * 1.95;
        for (let ry = 0; ry < rayCount; ry++) {
          const aMid = tOrb * (ry % 2 === 0 ? 0.14 : -0.11) + (ry / rayCount) * twoPi;
          const spread = 0.16 + 0.04 * Math.sin(tOrb * 0.9 + ry);
          const xEnd = cx + Math.cos(aMid) * rayMaxR;
          const yEnd = cy + Math.sin(aMid) * rayMaxR;
          const rGrad = ctx.createLinearGradient(cx, cy, xEnd, yEnd);
          const rayA = alpha * (0.065 + 0.03 * Math.sin(tOrb * 1.4 + ry * 1.7));
          const col = (!isMono && ry % 2 === 1) ? "168, 128, 255" : pal.rgb1;
          rGrad.addColorStop(0.0, `rgba(${col}, ${(rayA * 1.35).toFixed(3)})`);
          rGrad.addColorStop(0.45, `rgba(${col}, ${(rayA * 0.55).toFixed(3)})`);
          rGrad.addColorStop(1.0, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = rGrad;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(aMid - spread) * rayMaxR, cy + Math.sin(aMid - spread) * rayMaxR);
          ctx.lineTo(cx + Math.cos(aMid + spread) * rayMaxR, cy + Math.sin(aMid + spread) * rayMaxR);
          ctx.closePath();
          ctx.fill();
        }
      }

      // =========================================================================
      // LAYER 2: Far Half of 3D Rings (z > 0, behind core) & Rear 3D Depth Dust
      // =========================================================================
      const partDensity = qtyMul * orb.particle_density;
      const dustLimit = Math.min(this.orbitalDust.length, Math.max(12, Math.round(110 * partDensity)));
      const dSinY = Math.sin(orbAngleRad * 0.5);
      const dCosY = Math.cos(orbAngleRad * 0.5);
      if (orb.particles_enabled && dustLimit > 0) {
        for (let di = 0; di < dustLimit; di++) {
          const d = this.orbitalDust[di];
          const th = d.theta + tOrb * d.speed;
          const dr = baseR * d.rFrac;
          const cosPhi = Math.cos(d.phi);
          const lx = dr * Math.cos(th) * cosPhi;
          const ly = dr * Math.sin(d.phi);
          const lz = dr * Math.sin(th) * cosPhi;
          const rx = lx * dCosY + lz * dSinY;
          const rz = -lx * dSinY + lz * dCosY;
          if (rz <= 0) continue; // Rear pass only
          const persp = fov / Math.max(fov * 0.35, fov + rz);
          const sx = cx + rx * persp;
          const sy = cy + ly * persp;
          const tw = 0.5 + 0.5 * Math.sin(tNow * 2.8 + d.phase);
          const da = Math.min(0.65, alpha * persp * tw * 0.55);
          const sz = d.size * persp * sizeMul;
          ctx.globalAlpha = da;
          ctx.drawImage(!isMono && d.isViolet && this.spriteViolet ? this.spriteViolet : (d.isGold ? pal.primary : pal.secondary), sx - sz * 0.5, sy - sz * 0.5, sz, sz);
        }
        ctx.globalAlpha = 1.0;
      }

      for (const ri of activeRings) {
        const rd = ringDefs[ri];
        const pulseBoost = orb.core_enabled
          ? Math.exp(-Math.pow((pulseWave - rd.pulseCenter) / 0.14, 2)) * 0.55 * orb.core_intensity
          : 0;
        const rGlow = rd.glow * (1.0 + pulseBoost);
        this._drawOrbitalHalfArcs(ctx, ri, true, rd.col, alpha, sizeMul, rGlow, this._ringPhases[ri]);
        if (orb.trails_enabled && orb.trail_intensity > 0.01) {
          this._drawOrbitalTrails(ctx, dpr, ri, true, rd.trails, rd.col, alpha, orb.trail_intensity, sizeMul, this._ringPhases[ri], pal);
        }
      }

      // =========================================================================
      // LAYER 3: Central Celestial Energy Core, Breathing Waves & Harmonic Pulse
      // =========================================================================
      if (orb.core_enabled && orb.core_intensity > 0.01) {
        const cInt = orb.core_intensity;
        const breath = 0.84 + 0.16 * Math.sin(tOrb * 2.4) + 0.06 * Math.sin(tOrb * 5.1);
        const coreR = baseR * 0.24 * breath * Math.min(1.4, 0.72 + 0.28 * cInt);
        const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 2.1);
        coreGrad.addColorStop(0.0, `rgba(255, 254, 248, ${(Math.min(1.0, 0.94 * alpha * cInt)).toFixed(3)})`);
        coreGrad.addColorStop(0.18, `rgba(${pal.rgb2}, ${(Math.min(1.0, 0.72 * alpha * cInt)).toFixed(3)})`);
        coreGrad.addColorStop(0.42, `rgba(${pal.rgb1}, ${(Math.min(0.85, 0.34 * alpha * cInt)).toFixed(3)})`);
        coreGrad.addColorStop(0.74, isMono ? `rgba(${pal.rgb1}, ${(0.12 * alpha * cInt).toFixed(3)})` : `rgba(154, 108, 255, ${(0.16 * alpha * cInt).toFixed(3)})`);
        coreGrad.addColorStop(1.0, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR * 2.1, 0, twoPi);
        ctx.fill();

        // Subtle expanding continuous energy waves around center
        for (let w = 0; w < 2; w++) {
          const wp = ((tOrb * 0.55 + w * 0.5) % 1.0);
          const wEase = 1.0 - Math.pow(1.0 - wp, 3.0);
          const wRad = baseR * (0.08 + 0.36 * wEase);
          const wAlpha = (1.0 - wp) * 0.36 * alpha * Math.min(1.4, cInt);
          ctx.strokeStyle = w === 0 ? `rgba(${pal.rgb2}, ${wAlpha.toFixed(3)})` : `rgba(176, 134, 255, ${(wAlpha * 0.85).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.8, 1.8 * (1.0 - wEase * 0.5) * sizeMul);
          ctx.beginPath();
          ctx.arc(cx, cy, wRad, 0, twoPi);
          ctx.stroke();
        }

        // Synchronized Harmonic Pulse sweeping cleanly from center across all 3 rings
        if (pulseWave < 1.15) {
          const pNorm = Math.min(1.0, pulseWave / 1.15);
          const pEase = 1.0 - Math.pow(1.0 - pNorm, 2.4);
          const pRad = baseR * (0.08 + 1.18 * pEase);
          const pAlpha = Math.sin(pNorm * Math.PI) * 0.42 * alpha * Math.min(1.4, cInt);
          if (pAlpha > 0.01) {
            ctx.strokeStyle = `rgba(${pal.rgb1}, ${(pAlpha * 0.25).toFixed(3)})`;
            ctx.lineWidth = Math.max(3, 12 * (1.0 - pNorm * 0.4) * sizeMul);
            ctx.beginPath();
            ctx.arc(cx, cy, pRad, 0, twoPi);
            ctx.stroke();

            ctx.strokeStyle = `rgba(${pal.rgb2}, ${(pAlpha * 0.78).toFixed(3)})`;
            ctx.lineWidth = Math.max(0.9, 2.0 * (1.0 - pNorm * 0.4) * sizeMul);
            ctx.beginPath();
            ctx.arc(cx, cy, pRad, 0, twoPi);
            ctx.stroke();
          }
        }

        // Soft horizontal anamorphic core shimmer
        if (this.spriteFlareH && !isMono) {
          const swFlare = !isHoldPreview && u > 0.60 ? this._smootherstep((u - 0.60) / 0.40) : 0;
          const flareW = baseR * (1.55 + 0.9 * swFlare) * Math.min(1.4, 0.7 + 0.3 * cInt);
          const flareH = (16 + 14 * swFlare) * sizeMul;
          ctx.globalAlpha = Math.min(0.9, alpha * (0.38 + 0.42 * swFlare) * Math.min(1.3, cInt));
          ctx.drawImage(this.spriteFlareH, cx - flareW * 0.5, cy - flareH * 0.5, flareW, flareH);
          ctx.globalAlpha = 1.0;
        }
      }

      // =========================================================================
      // LAYER 4: Front Half of 3D Rings (z <= 0), Trails, 3D Nodes, Dust & Bursts
      // =========================================================================
      for (const ri of activeRings) {
        const rd = ringDefs[ri];
        const pulseBoost = orb.core_enabled
          ? Math.exp(-Math.pow((pulseWave - rd.pulseCenter) / 0.14, 2)) * 0.65 * orb.core_intensity
          : 0;
        const rGlow = rd.glow * (1.0 + pulseBoost);
        this._drawOrbitalHalfArcs(ctx, ri, false, rd.col, alpha, sizeMul, rGlow, this._ringPhases[ri]);
        if (orb.trails_enabled && orb.trail_intensity > 0.01) {
          this._drawOrbitalTrails(ctx, dpr, ri, false, rd.trails, rd.col, alpha, orb.trail_intensity, sizeMul, this._ringPhases[ri], pal);
        }
      }

      // 3D Orbiting Glowing Nodes riding directly along projected rings
      const nodeCount = Math.min(this.portalNodes.length, Math.max(12, Math.round(45 * partDensity)));
      if (orb.particles_enabled && activeRings.length > 0 && orb.trails_enabled) {
        const nodeFade = Math.min(1.4, Math.max(0.2, orb.trail_intensity));
        // Meteor streak pass on hero nodes
        for (let ni = 0; ni < nodeCount; ni++) {
          const nd = this.portalNodes[ni];
          const ri = nd.ringIdx;
          if (!ringDefs[ri].enabled || ringDefs[ri].glow <= 0.01 || !nd.isFastMeteor) continue;
          const ang = ((nd.angleOffset + this._ringPhases[ri] * nd.speedMul) % twoPi + twoPi) % twoPi;
          const fIdx = (ang / twoPi) * segs;
          const j = Math.floor(fIdx) % segs;
          const frac = fIdx - Math.floor(fIdx);
          const nz = this._ringPtsZ[ri][j] + (this._ringPtsZ[ri][j + 1] - this._ringPtsZ[ri][j]) * frac;
          if (nz > 0) continue;
          const nx = this._ringPtsX[ri][j] + (this._ringPtsX[ri][j + 1] - this._ringPtsX[ri][j]) * frac;
          const ny = this._ringPtsY[ri][j] + (this._ringPtsY[ri][j + 1] - this._ringPtsY[ri][j]) * frac;
          const np = this._ringPtsP[ri][j] + (this._ringPtsP[ri][j + 1] - this._ringPtsP[ri][j]) * frac;
          const dSign = ringSpeeds[ri] * vr.spiralSign >= 0 ? 1 : -1;
          const tangAng = Math.atan2((this._ringPtsY[ri][j + 1] - this._ringPtsY[ri][j]) * dSign, (this._ringPtsX[ri][j + 1] - this._ringPtsX[ri][j]) * dSign);
          const stSprite = (!isMono && ri === 2 && this.spriteStreakViolet) ? this.spriteStreakViolet : this.spriteStreak;
          this._drawStreak(ctx, dpr, nx, ny, tangAng, 24 * np * sizeMul, 4.8 * np * sizeMul, stSprite, Math.min(1.0, alpha * nodeFade * 0.85));
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        for (let ni = 0; ni < nodeCount; ni++) {
          const nd = this.portalNodes[ni];
          const ri = nd.ringIdx;
          if (!ringDefs[ri].enabled || ringDefs[ri].glow <= 0.01) continue;
          const ang = ((nd.angleOffset + this._ringPhases[ri] * nd.speedMul) % twoPi + twoPi) % twoPi;
          const fIdx = (ang / twoPi) * segs;
          const j = Math.floor(fIdx) % segs;
          const frac = fIdx - Math.floor(fIdx);
          const nx = this._ringPtsX[ri][j] + (this._ringPtsX[ri][j + 1] - this._ringPtsX[ri][j]) * frac;
          const ny = this._ringPtsY[ri][j] + (this._ringPtsY[ri][j + 1] - this._ringPtsY[ri][j]) * frac;
          const nz = this._ringPtsZ[ri][j] + (this._ringPtsZ[ri][j + 1] - this._ringPtsZ[ri][j]) * frac;
          const np = this._ringPtsP[ri][j] + (this._ringPtsP[ri][j + 1] - this._ringPtsP[ri][j]) * frac;
          const shimmer = 0.55 + 0.45 * Math.sin(tNow * 6.0 + nd.phase);
          const depthVis = nz > 0 ? 0.38 : 1.0;
          const bSz = nd.size * np * sizeMul;
          ctx.globalAlpha = Math.min(1.0, alpha * nodeFade * shimmer * depthVis * 0.82);
          ctx.drawImage(ri === 2 && !isMono && this.spriteViolet ? this.spriteViolet : (ni % 2 === 0 ? pal.primary : pal.secondary), nx - bSz * 0.5, ny - bSz * 0.5, bSz, bSz);
        }
        ctx.globalAlpha = 1.0;
      }

      // Foreground 3D Depth Dust (z <= 0, crisp bokeh parallax)
      if (orb.particles_enabled && dustLimit > 0) {
        for (let di = 0; di < dustLimit; di++) {
          const d = this.orbitalDust[di];
          const th = d.theta + tOrb * d.speed;
          const dr = baseR * d.rFrac;
          const cosPhi = Math.cos(d.phi);
          const lx = dr * Math.cos(th) * cosPhi;
          const ly = dr * Math.sin(d.phi);
          const lz = dr * Math.sin(th) * cosPhi;
          const rx = lx * dCosY + lz * dSinY;
          const rz = -lx * dSinY + lz * dCosY;
          if (rz > 0) continue; // Foreground pass only
          const persp = fov / Math.max(fov * 0.35, fov + rz);
          const sx = cx + rx * persp;
          const sy = cy + ly * persp;
          const tw = 0.55 + 0.45 * Math.sin(tNow * 3.1 + d.phase);
          const da = Math.min(0.95, alpha * persp * tw * 0.78);
          const sz = d.size * persp * sizeMul;
          ctx.globalAlpha = da;
          ctx.drawImage(!isMono && d.isViolet && this.spriteViolet ? this.spriteViolet : (d.isGold ? pal.primary : pal.secondary), sx - sz * 0.5, sy - sz * 0.5, sz, sz);
        }
        ctx.globalAlpha = 1.0;
      }

      // Tangential 3D Sparks + Occasional Golden/Violet Core Burst Sparks
      if (orb.particles_enabled) {
        const activeTarget = activeRings.length > 0
          ? Math.min(this.portalSparks.length, Math.max(20, Math.round(160 * partDensity)))
          : 0;
        const spawnRate = activeTarget * 3.4 * dtSec * speed * orb.overall_speed * (isHoldPreview ? 1.0 : Math.min(1.0, u / 0.15 + 0.2));
        let spawned = 0;
        const damp = Math.exp(-1.6 * dtSec);
        for (let i = 0; i < this.portalSparks.length; i++) {
          const ps = this.portalSparks[i];
          if (ps.life <= 0) {
            if (activeRings.length > 0 && spawned < spawnRate && (isHoldPreview || u < 0.96)) {
              spawned++;
              const ri = activeRings[i % activeRings.length];
              const j = Math.floor(Math.random() * segs);
              const dSign = ringSpeeds[ri] * vr.spiralSign >= 0 ? 1 : -1;
              const tx = (this._ringPtsX[ri][j + 1] - this._ringPtsX[ri][j]) * dSign;
              const ty = (this._ringPtsY[ri][j + 1] - this._ringPtsY[ri][j]) * dSign;
              const tNorm = Math.max(0.001, Math.hypot(tx, ty));
              const np = this._ringPtsP[ri][j];
              const spd = (135 + Math.random() * 215) * np;
              ps.x = this._ringPtsX[ri][j];
              ps.y = this._ringPtsY[ri][j];
              ps.vx = (tx / tNorm) * spd + (Math.random() - 0.5) * 38;
              ps.vy = (ty / tNorm) * spd + (Math.random() - 0.5) * 38;
              ps.maxLife = 0.28 + Math.random() * 0.36;
              ps.life = ps.maxLife;
              ps.len = (14 + Math.random() * 20) * np * sizeMul;
              ps.thick = (2.8 + Math.random() * 2.4) * np * sizeMul;
            }
            continue;
          }
          ps.life -= dtSec * speed * orb.overall_speed;
          if (ps.life <= 0) continue;
          ps.vx *= damp;
          ps.vy = ps.vy * damp + 28 * dtSec;
          ps.x += ps.vx * dtSec * speed * orb.overall_speed;
          ps.y += ps.vy * dtSec * speed * orb.overall_speed;
          const lifeNorm = Math.max(0, ps.life / ps.maxLife);
          const sAlpha = fade * (lifeNorm * lifeNorm) * 0.88 * Math.min(1.4, glowMul);
          const sprite = (!isMono && ps.isViolet && this.spriteStreakViolet) ? this.spriteStreakViolet : this.spriteStreak;
          this._drawStreak(ctx, dpr, ps.x, ps.y, Math.atan2(ps.vy, ps.vx), ps.len * (0.6 + 0.5 * lifeNorm), ps.thick, sprite, sAlpha);
        }

        // Occasional harmonic golden & violet core burst when pulse passes center
        if (orb.core_enabled && pulseWave > 0.14 && !this._orbitalPulse.burstDone) {
          this._orbitalPulse.burstDone = true;
          const bCnt = Math.min(this._orbitalBurstPool.length, Math.max(8, Math.round(22 * partDensity)));
          for (let bi = 0; bi < bCnt; bi++) {
            const b = this._orbitalBurstPool[bi];
            const ang = (bi / bCnt) * twoPi + (Math.random() - 0.5) * 0.25;
            const bSpd = 120 + Math.random() * 180;
            b.x = cx + Math.cos(ang) * baseR * 0.12;
            b.y = cy + Math.sin(ang) * baseR * 0.12;
            b.vx = Math.cos(ang) * bSpd;
            b.vy = Math.sin(ang) * bSpd;
            b.maxLife = 0.55 + Math.random() * 0.35;
            b.life = b.maxLife;
            b.len = (16 + Math.random() * 14) * sizeMul;
            b.thick = (3.2 + Math.random() * 2.0) * sizeMul;
          }
        }
        for (const b of this._orbitalBurstPool) {
          if (b.life <= 0) continue;
          b.life -= dtSec * speed * orb.overall_speed;
          if (b.life <= 0) continue;
          b.vx *= damp;
          b.vy *= damp;
          b.x += b.vx * dtSec * speed * orb.overall_speed;
          b.y += b.vy * dtSec * speed * orb.overall_speed;
          const ln = Math.max(0, b.life / b.maxLife);
          const sprite = (!isMono && b.isViolet && this.spriteStreakViolet) ? this.spriteStreakViolet : this.spriteStreak;
          this._drawStreak(ctx, dpr, b.x, b.y, Math.atan2(b.vy, b.vx), b.len, b.thick, sprite, fade * ln * ln * 0.85 * Math.min(1.4, glowMul));
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      // =========================================================================
      // LAYER 5: Portal Release Opening Wave into Portrait Formation (intro only)
      // =========================================================================
      if (!isHoldPreview && u > 0.60) {
        const sw = Math.max(0, Math.min(1, (u - 0.60) / 0.40));
        const swEase = 1.0 - Math.pow(1.0 - sw, 4.0);
        const ringR = Math.max(gridW, gridH) * (0.12 + swEase * 0.78);
        const swAlpha = Math.pow(1.0 - sw * 0.78, 1.5) * 0.78 * fade * Math.min(1.5, glowMul);

        ctx.strokeStyle = `rgba(${pal.rgb1}, ${(swAlpha * 0.24).toFixed(3)})`;
        ctx.lineWidth = Math.max(4, 18 * (1.0 - swEase * 0.5) * sizeMul);
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, twoPi);
        ctx.stroke();

        ctx.strokeStyle = `rgba(${pal.rgb2}, ${(swAlpha * 0.78).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.2, 3.0 * (1.0 - swEase * 0.5) * sizeMul);
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, twoPi);
        ctx.stroke();

        const seedRingR = ringR * 0.94;
        for (let k = 0; k < 28; k++) {
          const sa = (k / 28) * twoPi + uEase * 1.4 * vr.spiralSign;
          const sx = cx + Math.cos(sa) * seedRingR;
          const sy = cy + Math.sin(sa) * seedRingR;
          const sprite = (!isMono && k % 4 === 0 && this.spriteStreakViolet) ? this.spriteStreakViolet : this.spriteStreak;
          this._drawStreak(ctx, dpr, sx, sy, sa, (28 - 10 * swEase) * sizeMul, 5.2 * sizeMul, sprite, swAlpha * 0.85);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      ctx.restore();
    }

    _renderFaceFormationSwarm(
      ctx, tNow, formU, width, height, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode, isMono
    ) {
      if (this._formCount <= 0 || glowMul <= 0.01) return;
      const dpr = this.layout.dpr || 1;
      const { cellW, cellH } = this.layout;
      const cx = originX + gridW * 0.5;
      const cy = originY + gridH * 0.46;
      const maxR = Math.max(gridW, gridH) * 0.74;
      const vr = this._introVariant || { spiralSign: 1 };
      const drawLimit = Math.min(this._formCount, Math.max(320, Math.round(this._formCount * Math.min(1.0, 0.42 + 0.36 * qtyMul))));
      const step = Math.max(1, Math.floor(this._formCount / drawLimit));
      const baseDot = Math.max(1.6, Math.min(4.2, cellW * 0.42) * sizeMul);
      const waveCount = Math.min(this.waveParticles.length, Math.max(32, Math.round(140 * qtyMul)));
      const fadeOut = formU > 0.78 ? 1.0 - this._smootherstep((formU - 0.78) / 0.22) : 1.0;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      // Pass 1: Fast pigment dot swarm (zero per-particle arc/beginPath overhead) + hero bokeh halos
      for (let k = 0; k < this._formCount; k += step) {
        const delay = this._formDelay[k];
        const localT = (formU - delay) / Math.max(0.24, 0.78 - delay * 0.35);
        if (localT <= 0.01 || localT >= 1.15) continue;

        const idx = this._formIdx[k];
        const tx = originX + (this.cellCol[idx] + 0.5) * cellW;
        const ty = originY + (this.cellRow[idx] + 0.5) * cellH;
        const prog = Math.min(1.0, localT);
        const ease = 1.0 - Math.pow(1.0 - prog, 4.0);

        const ang = this._formAngle[k] + (1.0 - ease) * vr.spiralSign * (dirMode === "vortex" ? 3.2 : 1.6);
        const startR = this._formRadius[k] * maxR;
        let sx = cx + Math.cos(ang) * startR;
        let sy = cy + Math.sin(ang) * startR * 0.92;
        if (dirMode === "ascend") {
          sx = tx + Math.sin(this._formPhase[k]) * 110;
          sy = height * 1.02;
        } else if (dirMode === "expand") {
          sx = cx + Math.cos(ang) * 18;
          sy = cy + Math.sin(ang) * 18;
        }

        const arcBoost = Math.sin(ease * Math.PI) * 32 * (1.0 - ease * 0.5);
        const px = sx + (tx - sx) * ease + Math.cos(ang + 1.57) * arcBoost;
        const py = sy + (ty - sy) * ease + Math.sin(ang + 1.57) * arcBoost;

        const r = Math.min(255, Math.round(255 * (1.0 - ease) + this.cellR[idx] * ease));
        const g = Math.min(255, Math.round(218 * (1.0 - ease) + this.cellG[idx] * ease));
        const b = Math.min(255, Math.round((isMono ? 255 : 140) * (1.0 - ease) + this.cellB[idx] * ease));
        const alpha = Math.sin(Math.min(1, localT) * Math.PI) * 0.88 * Math.min(1.5, glowMul) * fadeOut;
        if (alpha <= 0.02) continue;

        const dotSz = baseDot * (1.35 - 0.45 * ease);
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
        ctx.fillRect(px - dotSz * 0.5, py - dotSz * 0.5, dotSz, dotSz);

        if (k % 13 === 0 && ease < 0.92) {
          const spSz = 12 * sizeMul * (1.15 - 0.4 * ease);
          ctx.globalAlpha = alpha * 0.72;
          ctx.drawImage(k % 26 === 0 ? pal.primary : pal.secondary, px - spSz * 0.5, py - spSz * 0.5, spSz, spSz);
          ctx.globalAlpha = 1.0;
        }
      }

      // Pass 2: Fast CTM tapered comet streaks on hero flight paths (1/4th subset, silky 60FPS!)
      const streakStep = step * 4;
      for (let k = 0; k < this._formCount; k += streakStep) {
        const delay = this._formDelay[k];
        const localT = (formU - delay) / Math.max(0.24, 0.78 - delay * 0.35);
        if (localT <= 0.01 || localT >= 0.95) continue;

        const idx = this._formIdx[k];
        const tx = originX + (this.cellCol[idx] + 0.5) * cellW;
        const ty = originY + (this.cellRow[idx] + 0.5) * cellH;
        const prog = Math.min(1.0, localT);
        const ease = 1.0 - Math.pow(1.0 - prog, 4.0);
        if (ease >= 0.90) continue;

        const ang = this._formAngle[k] + (1.0 - ease) * vr.spiralSign * (dirMode === "vortex" ? 3.2 : 1.6);
        const startR = this._formRadius[k] * maxR;
        let sx = cx + Math.cos(ang) * startR;
        let sy = cy + Math.sin(ang) * startR * 0.92;
        if (dirMode === "ascend") {
          sx = tx + Math.sin(this._formPhase[k]) * 110;
          sy = height * 1.02;
        } else if (dirMode === "expand") {
          sx = cx + Math.cos(ang) * 18;
          sy = cy + Math.sin(ang) * 18;
        }

        const arcBoost = Math.sin(ease * Math.PI) * 32 * (1.0 - ease * 0.5);
        const px = sx + (tx - sx) * ease + Math.cos(ang + 1.57) * arcBoost;
        const py = sy + (ty - sy) * ease + Math.sin(ang + 1.57) * arcBoost;

        const prevEase = 1.0 - Math.pow(1.0 - Math.max(0, prog - 0.055), 4.0);
        const prevArc = Math.sin(prevEase * Math.PI) * 32 * (1.0 - prevEase * 0.5);
        const prevAng = this._formAngle[k] + (1.0 - prevEase) * vr.spiralSign * (dirMode === "vortex" ? 3.2 : 1.6);
        const ddx = px - (sx + (tx - sx) * prevEase + Math.cos(prevAng + 1.57) * prevArc);
        const ddy = py - (sy + (ty - sy) * prevEase + Math.sin(prevAng + 1.57) * prevArc);
        const dist = Math.hypot(ddx, ddy);
        if (dist > 1.4) {
          const alpha = Math.sin(Math.min(1, localT) * Math.PI) * 0.62 * Math.min(1.5, glowMul) * fadeOut;
          const stSprite = (!isMono && k % 16 === 0 && this.spriteStreakViolet) ? this.spriteStreakViolet : this.spriteStreak;
          this._drawStreak(ctx, dpr, px, py, Math.atan2(ddy, ddx), Math.min(34 * sizeMul, Math.max(10, dist * 1.4)), baseDot * 1.5, stSprite, alpha);
        }
      }

      // Pass 3: Leading wavefront luminous orbiting energy streaks & glowing orbs
      const formEase = this._smootherstep(formU);
      const waveR = (dirMode === "converge" ? (1.0 - Math.min(1.0, formEase * 0.85)) : Math.min(1.05, formEase)) * maxR * 0.85;
      for (let wi = 0; wi < waveCount; wi++) {
        const wp = this.waveParticles[wi];
        const swirlAng = wp.angle + (dirMode === "vortex" ? formEase * 2.4 : formEase * 0.9);
        const r = waveR * (1.0 + wp.radialJitter) + Math.sin(tNow * 4 + wp.phase) * 8;
        const px = cx + Math.cos(swirlAng) * r;
        const py = dirMode === "ascend" ? originY + gridH * (1.0 - formEase) + Math.sin(wp.angle) * 28 : cy + Math.sin(swirlAng) * r * 1.04;
        const shimmer = 0.55 + 0.45 * Math.sin(tNow * 7 + wp.phase);
        const wAlpha = Math.min(1.0, fadeOut * shimmer * 0.72 * Math.min(1.5, glowMul));
        this._drawStreak(ctx, dpr, px, py, swirlAng + Math.PI * 0.5, wp.size * 1.45 * sizeMul, 4.4 * sizeMul, this.spriteStreak, wAlpha * 0.72);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      for (let wi = 0; wi < waveCount; wi++) {
        const wp = this.waveParticles[wi];
        const swirlAng = wp.angle + (dirMode === "vortex" ? formEase * 2.4 : formEase * 0.9);
        const r = waveR * (1.0 + wp.radialJitter) + Math.sin(tNow * 4 + wp.phase) * 8;
        const px = cx + Math.cos(swirlAng) * r;
        const py = dirMode === "ascend" ? originY + gridH * (1.0 - formEase) + Math.sin(wp.angle) * 28 : cy + Math.sin(swirlAng) * r * 1.04;
        const shimmer = 0.55 + 0.45 * Math.sin(tNow * 7 + wp.phase);
        ctx.globalAlpha = Math.min(1.0, fadeOut * shimmer * 0.68 * Math.min(1.5, glowMul));
        const sz = wp.size * sizeMul;
        ctx.drawImage(wp.isGold ? pal.primary : pal.secondary, px - sz * 0.5, py - sz * 0.5, sz, sz);
      }
      ctx.globalAlpha = 1.0;
      ctx.restore();
    }

    _renderFinalBurstScene(
      ctx, dtSec, speed, u, originX, originY, gridW, gridH, pal, qtyMul, sizeMul, glowMul, dirMode, isMono
    ) {
      const dpr = this.layout.dpr || 1;
      const cx = originX + gridW * 0.5;
      const cy = originY + gridH * 0.46;
      const st = this._introState;
      const vr = this._introVariant || { burstStyle: "double_shockwave" };

      if (!st.burstTriggered) {
        st.burstTriggered = true;
        const burstCount = Math.min(this.burstSparks.length, Math.max(36, Math.round(210 * qtyMul)));
        const spawnR = Math.min(gridW, gridH) * 0.35;
        for (let i = 0; i < burstCount; i++) {
          const sp = this.burstSparks[i];
          const ang = (i / burstCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
          const spdMag = (150 + Math.random() * 290) * (dirMode === "vortex" ? 0.85 : 1.0);
          sp.x = cx + Math.cos(ang) * (spawnR + Math.random() * 32);
          sp.y = cy + Math.sin(ang) * (spawnR + Math.random() * 32);
          if (dirMode === "ascend") {
            sp.vx = (Math.random() - 0.5) * 140;
            sp.vy = -140 - Math.random() * 250;
          } else {
            sp.vx = Math.cos(ang) * spdMag;
            sp.vy = Math.sin(ang) * spdMag;
          }
          sp.maxLife = 0.65 + Math.random() * 0.44;
          sp.life = sp.maxLife;
          sp.size = (8 + Math.random() * 10) * sizeMul;
        }
      }

      if (glowMul <= 0.01) return;

      // Smooth easeOutQuart perimeter corona shockwaves + upper crown lens flare
      if (u <= 1.05) {
        const normU = Math.min(1.0, u);
        const rEase = 1.0 - Math.pow(1.0 - normU, 4.0);
        const ringR = Math.min(gridW, gridH) * (0.30 + 0.72 * rEase);
        const alpha = Math.pow(1.0 - normU, 1.8) * 0.74 * Math.min(1.5, glowMul);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";

        ctx.strokeStyle = `rgba(${pal.rgb1}, ${(alpha * 0.24).toFixed(3)})`;
        ctx.lineWidth = Math.max(4, 16 * (1.0 - rEase * 0.5) * sizeMul);
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(${pal.rgb2}, ${(alpha * 0.76).toFixed(3)})`;
        ctx.lineWidth = Math.max(1, 2.8 * (1.0 - rEase * 0.7) * sizeMul);
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();

        if (vr.burstStyle === "double_shockwave" || vr.burstStyle === "halo_ring") {
          const ring2R = ringR * 0.85;
          const a2 = alpha * 0.54;
          ctx.strokeStyle = isMono ? `rgba(${pal.rgb2}, ${a2.toFixed(3)})` : `rgba(164, 126, 255, ${a2.toFixed(3)})`;
          ctx.lineWidth = Math.max(1, 2.0 * (1.0 - rEase * 0.7) * sizeMul);
          ctx.beginPath();
          ctx.arc(cx, cy, ring2R, 0, Math.PI * 2);
          ctx.stroke();
        }

        if (this.spriteFlareH && normU < 0.78) {
          const crownY = originY + gridH * 0.08;
          const fw = gridW * (0.55 + 0.55 * rEase);
          const fh = 18 * sizeMul;
          ctx.globalAlpha = Math.sin((normU / 0.78) * Math.PI) * 0.52 * Math.min(1.4, glowMul);
          ctx.drawImage(this.spriteFlareH, cx - fw * 0.5, crownY - fh * 0.5, fw, fh);
          ctx.globalAlpha = 1.0;
        }

        const flashR = ringR * 1.08;
        const flash = ctx.createRadialGradient(cx, cy, 0, cx, cy, flashR);
        flash.addColorStop(0, "rgba(0, 0, 0, 0)");
        flash.addColorStop(0.46, "rgba(0, 0, 0, 0)");
        flash.addColorStop(0.72, `rgba(${pal.rgb1}, ${(alpha * 0.16).toFixed(3)})`);
        flash.addColorStop(0.86, `rgba(${pal.rgb2}, ${(alpha * 0.22).toFixed(3)})`);
        flash.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = flash;
        ctx.beginPath();
        ctx.arc(cx, cy, flashR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Update + draw Burst Streaks (Pass 1) then Orbs (Pass 2, exponential drag)
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const drag = Math.exp(-1.75 * dtSec);
      for (const sp of this.burstSparks) {
        if (sp.life <= 0) continue;
        sp.life -= dtSec * speed;
        if (sp.life <= 0) continue;
        if (dirMode === "vortex") {
          const dx = sp.x - cx;
          const dy = sp.y - cy;
          sp.vx += -dy * 1.35 * dtSec;
          sp.vy += dx * 1.35 * dtSec;
        }
        sp.vx *= drag;
        sp.vy *= drag;
        sp.x += sp.vx * dtSec * speed;
        sp.y += sp.vy * dtSec * speed;
        const ln = Math.max(0, sp.life / sp.maxLife);
        const a = (ln * ln) * Math.min(1.5, glowMul);
        const stSprite = (!isMono && !sp.isGold && this.spriteStreakViolet) ? this.spriteStreakViolet : this.spriteStreak;
        this._drawStreak(ctx, dpr, sp.x, sp.y, Math.atan2(sp.vy, sp.vx), sp.size * 2.2, sp.size * 0.52, stSprite, a * 0.88);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      for (const sp of this.burstSparks) {
        if (sp.life <= 0) continue;
        const ln = Math.max(0, sp.life / sp.maxLife);
        const a = (ln * ln) * Math.min(1.5, glowMul);
        ctx.globalAlpha = Math.min(1.0, a * 0.72);
        ctx.drawImage(sp.isGold ? pal.primary : pal.secondary, sp.x - sp.size * 0.5, sp.y - sp.size * 0.5, sp.size, sp.size);
      }
      ctx.globalAlpha = 1.0;
      ctx.restore();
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
      // Soft multi-depth drop shadow lifting the portrait off the ambient cosmic backdrop.
      ctx.shadowColor = "rgba(0, 0, 0, 0.90)";
      ctx.shadowBlur = 34;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 10;
      if (this.config.cosmic_bg_enabled) {
        const baseFa = Math.max(0.15, Math.min(0.95, Number(this.config.cosmic_frame_alpha) || 0.56));
        const fa = this.videoSource && this.videoSource.active ? Math.max(0.88, baseFa) : baseFa;
        ctx.fillStyle = `rgba(2, 4, 12, ${fa.toFixed(2)})`;
      } else {
        ctx.fillStyle = "#010103";
      }
      this._roundRectPath(ctx, frameX, frameY, frameW, frameH, radius);
      ctx.fill();
      ctx.restore();

      // Delicate universe-harmonized glowing border hairline.
      ctx.save();
      const themeRgb = this.config.cosmic_bg_enabled && this.config.cosmic_theme_rgb
        ? this.config.cosmic_theme_rgb
        : "166, 144, 248";
      const borderGrad = ctx.createLinearGradient(frameX, frameY, frameX + frameW, frameY + frameH);
      borderGrad.addColorStop(0, `rgba(${themeRgb}, ${(0.28 * pulse).toFixed(3)})`);
      borderGrad.addColorStop(0.5, `rgba(104, 158, 244, ${(0.22 * pulse).toFixed(3)})`);
      borderGrad.addColorStop(1, `rgba(${themeRgb}, ${(0.28 * pulse).toFixed(3)})`);

      ctx.shadowColor = `rgba(${themeRgb}, ${(0.26 * pulse * Math.min(1.6, outlineStrength)).toFixed(3)})`;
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

    _seasonalBaseCount(key) {
      switch (key) {
        case "autumn_fall": return 46;
        case "winter_snowfall": return 76;
        case "spring_blossom": return 48;
        case "summer_golden_hour": return 54;
        case "monsoon_rain": return 110;
        case "firefly_night": return 42;
        case "blossom_storm": return 78;
        case "winter_blizzard": return 120;
        case "autumn_breeze": return 44;
        case "enchanted_nature": return 56;
        default: return 40;
      }
    }

    _makeSeasonalParticle(key, randomY) {
      const p = {
        nx: Math.random(),
        ny: randomY ? Math.random() : -0.05 - Math.random() * 0.12,
        vx: 0,
        vy: 0,
        size: 6,
        alpha: 0.65,
        depth: Math.random() < 0.45 ? 0 : Math.random() < 0.72 ? 1 : 2,
        rot: Math.random() * Math.PI * 2,
        rotVel: (Math.random() - 0.5) * 2.4,
        tiltPhase: Math.random() * Math.PI * 2,
        tiltFreq: 1.5 + Math.random() * 2.2,
        swayPhase: Math.random() * Math.PI * 2,
        swayFreq: 0.8 + Math.random() * 1.4,
        swayAmp: 0.018 + Math.random() * 0.032,
        kind: 0,
        hue: 0,
        len: 14,
      };

      const depthScale = p.depth === 0 ? 0.68 : p.depth === 1 ? 1.0 : 1.28;
      if (key === "autumn_fall") {
        p.hue = Math.floor(Math.random() * 4); // orange, red, amber, gold
        p.size = (6.5 + Math.random() * 6.5) * depthScale;
        p.vy = (0.045 + Math.random() * 0.048) * depthScale;
        p.vx = (Math.random() - 0.35) * 0.018;
        p.alpha = 0.55 + Math.random() * 0.35;
      } else if (key === "autumn_breeze") {
        p.nx = randomY ? Math.random() : -0.06;
        p.ny = Math.random();
        p.hue = Math.floor(Math.random() * 4);
        p.size = (6.0 + Math.random() * 6.0) * depthScale;
        p.vx = (0.085 + Math.random() * 0.095) * depthScale;
        p.vy = (Math.random() - 0.45) * 0.024;
        p.rotVel = (1.8 + Math.random() * 2.8) * (Math.random() < 0.5 ? 1 : -1);
        p.alpha = 0.55 + Math.random() * 0.35;
      } else if (key === "winter_snowfall") {
        p.size = (2.0 + Math.random() * 4.2) * depthScale;
        p.vy = (0.036 + Math.random() * 0.046) * depthScale;
        p.vx = (Math.random() - 0.45) * 0.015;
        p.kind = p.size > 4.4 ? 1 : 0; // star crystal vs soft flake
        p.alpha = p.depth === 0 ? 0.32 + Math.random() * 0.25 : 0.52 + Math.random() * 0.38;
      } else if (key === "winter_blizzard") {
        p.size = (1.8 + Math.random() * 3.8) * depthScale;
        p.vy = (0.14 + Math.random() * 0.16) * depthScale;
        p.vx = (0.12 + Math.random() * 0.14) * depthScale;
        p.len = 7 + Math.random() * 11;
        p.alpha = 0.36 + Math.random() * 0.52;
      } else if (key === "spring_blossom") {
        p.hue = Math.floor(Math.random() * 3); // pink, blush, white
        p.size = (5.0 + Math.random() * 5.0) * depthScale;
        p.vy = (0.032 + Math.random() * 0.036) * depthScale;
        p.vx = (0.008 + Math.random() * 0.022) * depthScale;
        p.alpha = 0.58 + Math.random() * 0.34;
      } else if (key === "blossom_storm") {
        p.nx = randomY ? Math.random() : -0.06;
        p.ny = Math.random();
        p.hue = Math.floor(Math.random() * 3);
        p.size = (5.2 + Math.random() * 5.6) * depthScale;
        p.vx = (0.12 + Math.random() * 0.14) * depthScale;
        p.vy = (0.022 + Math.random() * 0.045) * depthScale;
        p.rotVel = (2.2 + Math.random() * 3.0) * (Math.random() < 0.5 ? 1 : -1);
        p.alpha = 0.60 + Math.random() * 0.34;
      } else if (key === "summer_golden_hour") {
        p.ny = Math.random();
        p.size = (2.4 + Math.random() * 5.5) * depthScale;
        p.vy = -(0.008 + Math.random() * 0.016);
        p.vx = (Math.random() - 0.5) * 0.012;
        p.kind = Math.random() < 0.38 ? 1 : 0; // warm bokeh sun orb vs golden pollen speck
        p.alpha = 0.35 + Math.random() * 0.48;
      } else if (key === "monsoon_rain") {
        p.size = 0.85 + Math.random() * 0.85;
        p.len = (16 + Math.random() * 24) * depthScale;
        p.vy = (0.58 + Math.random() * 0.38) * depthScale;
        p.vx = 0.065 + Math.random() * 0.04;
        p.alpha = p.depth === 0 ? 0.24 + Math.random() * 0.18 : 0.38 + Math.random() * 0.34;
      } else if (key === "firefly_night") {
        p.ny = Math.random();
        p.size = (7.5 + Math.random() * 8.5) * depthScale;
        p.vx = (Math.random() - 0.5) * 0.022;
        p.vy = (Math.random() - 0.5) * 0.018;
        p.hue = Math.random() < 0.72 ? 0 : 1; // chartreuse-gold vs amber
        p.swayFreq = 1.6 + Math.random() * 2.4;
        p.alpha = 0.45 + Math.random() * 0.50;
      } else if (key === "enchanted_nature") {
        p.ny = Math.random();
        p.kind = Math.random() < 0.48 ? 1 : 0; // 1 = floating green leaf, 0 = glowing pollen
        p.hue = Math.floor(Math.random() * 3);
        p.size = p.kind === 1 ? (5.5 + Math.random() * 5.0) * depthScale : (3.5 + Math.random() * 4.5) * depthScale;
        p.vx = (Math.random() - 0.4) * 0.026;
        p.vy = p.kind === 1 ? (0.014 + Math.random() * 0.025) : -(0.014 + Math.random() * 0.022);
        p.alpha = 0.50 + Math.random() * 0.42;
      }
      return p;
    }

    _syncSeasonalPools() {
      const fxMap = this.config.seasonal_effects || {};
      const settings = this.config.seasonal_settings || { wind: 1.0, density: 1.0, speed: 1.0 };
      const densityMul = Math.max(0.25, Math.min(2.0, Number(settings.density) || 1.0));
      let rainOn = false;

      for (const [key, cfg] of Object.entries(fxMap)) {
        if (!cfg || !cfg.enabled) {
          this.seasonalPools.delete(key);
          continue;
        }
        if (key === "monsoon_rain") rainOn = true;
        const targetCount = Math.max(8, Math.round(this._seasonalBaseCount(key) * densityMul));
        let pool = this.seasonalPools.get(key);
        if (!pool) {
          pool = [];
          this.seasonalPools.set(key, pool);
        }
        while (pool.length < targetCount) {
          pool.push(this._makeSeasonalParticle(key, true));
        }
        if (pool.length > targetCount) {
          pool.length = targetCount;
        }
      }

      if (!rainOn) {
        this.seasonalRipples.length = 0;
      }
    }

    _spawnSeasonalRipple(px, py, radiusMax, alpha) {
      if (this.seasonalRipples.length >= 28) {
        this.seasonalRipples.shift();
      }
      this.seasonalRipples.push({
        x: px,
        y: py,
        r: 2,
        maxR: radiusMax,
        alpha,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.30,
      });
    }

    _updateSeasonalAtmosphere(dtSec, tNow, globalSpeed, isLive, width, height, frameX, frameY, frameW, frameH) {
      const fxMap = this.config.seasonal_effects || {};
      const settings = this.config.seasonal_settings || { wind: 1.0, density: 1.0, speed: 1.0 };
      const windStr = Math.max(0, Math.min(2.5, Number(settings.wind) ?? 1.0));
      const baseSpeed = globalSpeed * Math.max(0.2, Math.min(3.0, Number(settings.speed) || 1.0)) * (isLive ? 1.18 : 1.0);

      for (const [key, pool] of this.seasonalPools.entries()) {
        const cfg = fxMap[key];
        if (!cfg || !cfg.enabled) continue;
        const spd = baseSpeed * Math.max(0.2, Math.min(3.0, Number(cfg.speed) || 1.0));
        const windGust = (windStr * 0.048) + Math.sin(tNow * 0.65 * spd) * 0.018 * windStr;

        for (let i = 0; i < pool.length; i++) {
          const p = pool[i];
          const depthFactor = p.depth === 0 ? 0.72 : p.depth === 1 ? 1.0 : 1.24;

          if (key === "monsoon_rain") {
            p.nx += (p.vx * (0.4 + windStr * 0.85)) * dtSec * spd;
            p.ny += p.vy * dtSec * spd;
            const py = p.ny * height;
            const px = p.nx * width;
            // Splash & water ripple on lower stage boundary or lower frame sill.
            const hitGround = p.ny >= 0.96;
            const hitSill = Math.abs(py - (frameY + frameH)) < 12 && px >= frameX && px <= frameX + frameW && Math.random() < 0.25;
            if (hitGround || hitSill) {
              if (Math.random() < 0.45) {
                this._spawnSeasonalRipple(px, hitSill ? frameY + frameH : height * (0.94 + Math.random() * 0.04), 10 + Math.random() * 14, p.alpha * 0.75);
              }
              p.ny = -0.08 - Math.random() * 0.08;
              p.nx = Math.random();
            }
            if (p.nx > 1.06) p.nx = -0.06;
            if (p.nx < -0.06) p.nx = 1.06;
            continue;
          }

          if (key === "firefly_night") {
            p.swayPhase += (Math.random() - 0.5) * 1.4 * dtSec;
            const wAngle = p.swayPhase + Math.sin(tNow * 0.7 + i) * 1.5;
            p.nx += (Math.cos(wAngle) * 0.025 + windGust * 0.18) * dtSec * spd;
            p.ny += Math.sin(wAngle) * 0.020 * dtSec * spd;
          } else if (key === "autumn_breeze" || key === "blossom_storm") {
            const waveCurl = Math.sin(tNow * 2.1 * spd + p.nx * 5.0 + p.swayPhase) * (key === "blossom_storm" ? 0.065 : 0.042);
            p.nx += (p.vx * (0.35 + 0.75 * windStr) + windGust * 0.5) * dtSec * spd * depthFactor;
            p.ny += (p.vy + waveCurl) * dtSec * spd;
          } else if (key === "winter_blizzard") {
            const swirl = Math.sin(tNow * 3.4 * spd + p.swayPhase + p.ny * 6.0) * 0.055 * (0.4 + windStr * 0.6);
            p.nx += (p.vx * (0.35 + 0.85 * windStr) + swirl) * dtSec * spd * depthFactor;
            p.ny += p.vy * dtSec * spd * depthFactor;
          } else {
            const sway = Math.sin(tNow * p.swayFreq * spd + p.swayPhase) * p.swayAmp;
            p.nx += (p.vx + sway + windGust * depthFactor) * dtSec * spd;
            p.ny += p.vy * dtSec * spd;
          }

          p.rot += p.rotVel * dtSec * spd;
          p.tiltPhase += p.tiltFreq * dtSec * spd;

          if (p.ny > 1.07) {
            p.ny = -0.06;
            p.nx = Math.random();
          } else if (p.ny < -0.07) {
            p.ny = 1.06;
            p.nx = Math.random();
          }
          if (p.nx > 1.08) p.nx = -0.06;
          else if (p.nx < -0.08) p.nx = 1.06;
        }
      }

      for (let i = this.seasonalRipples.length - 1; i >= 0; i--) {
        const rp = this.seasonalRipples[i];
        rp.life += dtSec * baseSpeed;
        if (rp.life >= rp.maxLife) {
          this.seasonalRipples.splice(i, 1);
        }
      }
    }

    _drawLeaf(ctx, x, y, size, rot, tilt, colorStr, alpha) {
      const scaleX = Math.max(0.24, Math.abs(Math.cos(tilt)));
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(scaleX, 1);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = colorStr;
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.quadraticCurveTo(size * 0.85, -size * 0.25, 0, size * 0.95);
      ctx.quadraticCurveTo(-size * 0.85, -size * 0.25, 0, -size);
      ctx.fill();
      ctx.strokeStyle = "rgba(40, 20, 10, 0.35)";
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(0, -size * 0.75);
      ctx.lineTo(0, size * 0.75);
      ctx.stroke();
      ctx.restore();
    }

    _drawPetal(ctx, x, y, size, rot, tilt, colorStr, alpha) {
      const scaleY = 0.45 + 0.55 * Math.abs(Math.sin(tilt));
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(1, scaleY);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = colorStr;
      ctx.beginPath();
      ctx.moveTo(0, size * 0.75);
      ctx.bezierCurveTo(size * 0.95, size * 0.25, size * 0.75, -size * 0.85, 0, -size * 0.45);
      ctx.bezierCurveTo(-size * 0.75, -size * 0.85, -size * 0.95, size * 0.25, 0, size * 0.75);
      ctx.fill();
      ctx.restore();
    }

    _renderSeasonalLayer(ctx, tNow, width, height, frameX, frameY, frameW, frameH, originX, originY, gridW, gridH, targetDepth, isLive) {
      const fxMap = this.config.seasonal_effects || {};
      const globalInt = Math.max(0, Math.min(2.0, Number(this.config.effect_intensity ?? 1.0)));
      if (globalInt <= 0.005) return;
      const isMono = this.activeColorMode === "monochrome";
      const parX = isLive ? this.pointer.depthX * (targetDepth === 0 ? -0.35 : targetDepth === 1 ? 0.55 : 1.1) : 0;
      const parY = isLive ? this.pointer.depthY * (targetDepth === 0 ? -0.35 : targetDepth === 1 ? 0.55 : 1.1) : 0;

      // Golden Hour warm sunwash on back layer strictly behind portrait.
      if (targetDepth === 0 && fxMap.summer_golden_hour && fxMap.summer_golden_hour.enabled) {
        const gInt = Math.min(1.8, fxMap.summer_golden_hour.intensity * globalInt);
        const sunX = width * (0.76 + 0.04 * Math.sin(tNow * 0.35));
        const sunY = height * 0.14;
        const sunR = Math.max(width, height) * 0.78;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const sunGrad = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, sunR);
        const cTop = isMono ? "240, 240, 236" : "255, 206, 114";
        const cMid = isMono ? "205, 205, 205" : "255, 162, 68";
        sunGrad.addColorStop(0, `rgba(${cTop}, ${(0.16 * gInt).toFixed(3)})`);
        sunGrad.addColorStop(0.45, `rgba(${cMid}, ${(0.075 * gInt).toFixed(3)})`);
        sunGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = sunGrad;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }

      const leafPalette = isMono
        ? ["rgb(218,218,224)", "rgb(186,186,194)", "rgb(236,236,240)", "rgb(164,164,174)"]
        : ["rgb(232,108,36)", "rgb(206,52,46)", "rgb(240,158,42)", "rgb(245,202,74)"];
      const petalPalette = isMono
        ? ["rgb(245,245,248)", "rgb(220,220,226)", "rgb(200,200,208)"]
        : ["rgb(255,186,214)", "rgb(255,214,228)", "rgb(255,246,248)"];
      const naturePalette = isMono
        ? ["rgb(212,216,220)", "rgb(188,192,198)", "rgb(235,238,242)"]
        : ["rgb(104,214,132)", "rgb(144,230,150)", "rgb(78,186,118)"];

      const windVal = this.config.seasonal_settings ? this.config.seasonal_settings.wind : 1.0;

      for (const [key, pool] of this.seasonalPools.entries()) {
        const cfg = fxMap[key];
        if (!cfg || !cfg.enabled) continue;
        const modInt = Math.min(1.8, cfg.intensity * globalInt);
        if (modInt <= 0.01) continue;

        for (let i = 0; i < pool.length; i++) {
          const p = pool[i];
          if (p.depth !== targetDepth) continue;

          const px = p.nx * width + parX;
          const py = p.ny * height + parY;

          // Strictly protect the portrait interior on foreground layers so ASCII text remains crystal sharp!
          let portraitAtten = 1.0;
          if (targetDepth >= 1) {
            const inCoreFace =
              px > originX + gridW * 0.16 &&
              px < originX + gridW * 0.84 &&
              py > originY + gridH * 0.12 &&
              py < originY + gridH * 0.88;
            if (inCoreFace) {
              // Rain/snow/blizzard drop softly in core face; dense leaves/petals frame the outer silhouette!
              if (key === "autumn_fall" || key === "autumn_breeze" || key === "spring_blossom" || key === "blossom_storm" || (key === "enchanted_nature" && p.kind === 1)) {
                continue;
              }
              portraitAtten = 0.16;
            } else if (px >= frameX && px <= frameX + frameW && py >= frameY && py <= frameY + frameH) {
              portraitAtten = 0.42;
            }
          }

          const alpha = Math.min(0.92, p.alpha * modInt * portraitAtten);
          if (alpha <= 0.015) continue;

          if (key === "autumn_fall" || key === "autumn_breeze") {
            this._drawLeaf(ctx, px, py, p.size, p.rot, p.tiltPhase, leafPalette[p.hue], alpha);
          } else if (key === "spring_blossom" || key === "blossom_storm") {
            this._drawPetal(ctx, px, py, p.size, p.rot, p.tiltPhase, petalPalette[p.hue], alpha);
          } else if (key === "winter_snowfall") {
            ctx.save();
            ctx.fillStyle = `rgba(242, 248, 255, ${alpha.toFixed(3)})`;
            if (p.kind === 1) {
              ctx.translate(px, py);
              ctx.rotate(p.rot * 0.3);
              ctx.strokeStyle = `rgba(242, 248, 255, ${(alpha * 0.9).toFixed(3)})`;
              ctx.lineWidth = 1.0;
              for (let a = 0; a < 3; a++) {
                ctx.rotate(Math.PI / 3);
                ctx.beginPath();
                ctx.moveTo(-p.size, 0);
                ctx.lineTo(p.size, 0);
                ctx.stroke();
              }
            } else {
              ctx.beginPath();
              ctx.arc(px, py, p.size * 0.62, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          } else if (key === "winter_blizzard") {
            const dx = (0.45 + 0.55 * windVal) * p.len * 0.55;
            const dy = p.len;
            ctx.save();
            ctx.strokeStyle = `rgba(232, 244, 255, ${alpha.toFixed(3)})`;
            ctx.lineWidth = p.size * 0.55;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(px - dx, py - dy);
            ctx.lineTo(px, py);
            ctx.stroke();
            ctx.restore();
          } else if (key === "monsoon_rain") {
            const dx = p.len * (0.12 + 0.14 * windVal);
            ctx.save();
            ctx.strokeStyle = isMono
              ? `rgba(220, 228, 240, ${alpha.toFixed(3)})`
              : `rgba(168, 206, 252, ${alpha.toFixed(3)})`;
            ctx.lineWidth = p.size;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(px - dx, py - p.len);
            ctx.lineTo(px, py);
            ctx.stroke();
            ctx.restore();
          } else if (key === "summer_golden_hour") {
            const pulse = 0.65 + 0.35 * Math.sin(tNow * 2.2 + p.swayPhase);
            const col = isMono ? "240, 242, 248" : p.kind === 1 ? "255, 224, 134" : "255, 198, 96";
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            const r = p.kind === 1 ? p.size * 3.0 : p.size * 1.4;
            const g = ctx.createRadialGradient(px, py, 0, px, py, r);
            g.addColorStop(0, `rgba(${col}, ${(alpha * pulse).toFixed(3)})`);
            g.addColorStop(1, "rgba(0, 0, 0, 0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          } else if (key === "firefly_night") {
            const glow = 0.22 + 0.78 * Math.pow(0.5 + 0.5 * Math.sin(tNow * p.swayFreq + p.tiltPhase), 1.8);
            const col = isMono ? "244, 246, 250" : p.hue === 0 ? "226, 255, 128" : "255, 218, 112";
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            const r = p.size * (0.85 + 0.25 * glow);
            const g = ctx.createRadialGradient(px, py, 0, px, py, r);
            g.addColorStop(0, `rgba(255, 255, 242, ${(alpha * glow).toFixed(3)})`);
            g.addColorStop(0.35, `rgba(${col}, ${(alpha * glow * 0.72).toFixed(3)})`);
            g.addColorStop(1, "rgba(0, 0, 0, 0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          } else if (key === "enchanted_nature") {
            if (p.kind === 1) {
              this._drawLeaf(ctx, px, py, p.size, p.rot, p.tiltPhase, naturePalette[p.hue], alpha);
            } else {
              const glow = 0.45 + 0.55 * Math.sin(tNow * 3.2 + p.swayPhase);
              const col = isMono ? "238, 242, 246" : p.hue % 2 === 0 ? "166, 255, 190" : "255, 234, 142";
              ctx.save();
              ctx.globalCompositeOperation = "lighter";
              const r = p.size * 2.2;
              const g = ctx.createRadialGradient(px, py, 0, px, py, r);
              g.addColorStop(0, `rgba(${col}, ${(alpha * glow).toFixed(3)})`);
              g.addColorStop(1, "rgba(0, 0, 0, 0)");
              ctx.fillStyle = g;
              ctx.beginPath();
              ctx.arc(px, py, r, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }
        }
      }

      // Draw water ripples for Monsoon Rain on the outer foreground layer.
      if (targetDepth === 2 && this.seasonalRipples.length > 0 && fxMap.monsoon_rain && fxMap.monsoon_rain.enabled) {
        const rainInt = Math.min(1.6, fxMap.monsoon_rain.intensity * globalInt);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (const rp of this.seasonalRipples) {
          const prog = rp.life / rp.maxLife;
          const rad = rp.r + (rp.maxR - rp.r) * prog;
          const a = rp.alpha * (1 - prog) * 0.55 * rainInt;
          ctx.strokeStyle = isMono
            ? `rgba(224, 230, 240, ${a.toFixed(3)})`
            : `rgba(176, 214, 255, ${a.toFixed(3)})`;
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.ellipse(rp.x, rp.y, rad, rad * 0.34, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  global.AsciiPortraitAnimator = AsciiPortraitAnimator;
})(window);
