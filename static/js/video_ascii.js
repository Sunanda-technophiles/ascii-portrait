(function (global) {
  "use strict";

  const VIDEO_CHARSETS = {
    living_code: "087?+=*:-.",
    standard: "@#%&*+=-:.",
    detailed: "@$B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'.",
    minimal: "@#*+=-:.",
    editorial: "#WMB8&%*o+=-:.",
    binary: "10+=-:.",
    blocks: "█▓▒░#*+=-:.",
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  class VideoAsciiEngine {
    constructor(opts = {}) {
      this.onReady = typeof opts.onReady === "function" ? opts.onReady : null;
      this.onTimeUpdate = typeof opts.onTimeUpdate === "function" ? opts.onTimeUpdate : null;
      this.onError = typeof opts.onError === "function" ? opts.onError : null;
      this.onStateChange = typeof opts.onStateChange === "function" ? opts.onStateChange : null;

      this.video = document.createElement("video");
      this.video.playsInline = true;
      this.video.setAttribute("playsinline", "");
      this.video.muted = false;
      this.video.defaultMuted = false;
      this.video.volume = 0.85;
      this.video.loop = true;
      this.video.preload = "auto";
      this.video.crossOrigin = "anonymous";
      this.video.style.cssText =
        "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;z-index:-1;";
      this._mountVideoInDom();

      this.sampleCanvas = document.createElement("canvas");
      this.sampleCtx = this.sampleCanvas.getContext("2d", { willReadFrequently: true });

      this._frameCacheCanvas = document.createElement("canvas");
      this._frameCacheCtx = this._frameCacheCanvas.getContext("2d");
      this._vidBatches = new Map();
      this._colorStrCache = new Map();
      this._lastCacheTime = -1;
      this._lastCacheW = 0;
      this._lastCacheH = 0;

      this.active = false;
      this.ready = false;
      this.isLiveStream = false;
      this.mediaStream = null;
      this.mirrorStream = true;
      this._lastStreamTickMs = 0;
      this.objectUrl = "";
      this.sourceFile = null;
      this.filename = "";
      this.autoplayMutedFallback = false;
      this._userExplicitMute = false;
      this._userVolume = 0.85;
      this._audioUnlockCtx = null;
      this._pendingAutoplayUnlock = null;
      this.onAutoplayBlocked = null;
      this.videoWidth = 0;
      this.videoHeight = 0;
      this.cols = 150;
      this.rows = 84;
      this.framesRendered = 0;
      this._lastSampledTime = -1;
      this._paramsDirty = true;
      this._cachedRows = null;
      this.paletteSamples = [[235, 235, 235]];

      this.params = {
        columns: 150,
        brightness: 1.0,
        contrast: 1.25,
        saturation: 1.0,
        shadow_cutoff: 0,
        color_mode: "true_color",
        charset: "living_code",
        custom_charset: "",
        polarity: "terminal_glow",
      };

      this._bindVideoEvents();
    }

    _bindVideoEvents() {
      this.video.addEventListener("timeupdate", () => {
        if (this.onTimeUpdate) this.onTimeUpdate(this.getPlaybackState());
      });
      this.video.addEventListener("play", () => {
        if (this.onStateChange) this.onStateChange(this.getPlaybackState());
      });
      this.video.addEventListener("pause", () => {
        if (this.onStateChange) this.onStateChange(this.getPlaybackState());
      });
      this.video.addEventListener("ended", () => {
        if (this.onStateChange) this.onStateChange(this.getPlaybackState());
      });
      this.video.addEventListener("error", () => {
        if (this.active && this.onError) {
          this.onError("Could not decode uploaded video format in this browser.");
        }
      });
    }

    _resolveRamp() {
      const custom = String(this.params.custom_charset || "").replace(/[\r\n\t]/g, "");
      if (custom.length >= 2) return custom;
      const key = String(this.params.charset || "living_code").trim().toLowerCase();
      return VIDEO_CHARSETS[key] || VIDEO_CHARSETS.living_code;
    }

    _recomputeGrid() {
      const vw = Math.max(16, this.videoWidth || 1280);
      const vh = Math.max(16, this.videoHeight || 720);
      const baseCols = Number(this.params.columns) || 180;
      // Balanced character grid (~115-136 cols) paired with 1-blit GPU continuous under-paint for crisp 60 FPS video
      const boost = vw >= vh ? 0.74 : 0.68;
      const targetCols = Math.round(clamp(baseCols * boost, 72, 136));
      const charAspect = 0.62;
      const targetRows = Math.max(24, Math.round(targetCols * (vh / vw) * charAspect));
      this.cols = targetCols;
      this.rows = targetRows;
      if (this.sampleCanvas.width !== targetCols || this.sampleCanvas.height !== targetRows) {
        this.sampleCanvas.width = targetCols;
        this.sampleCanvas.height = targetRows;
      }
      this._paramsDirty = true;
      this._lastCacheTime = -1;
    }

    _mountVideoInDom() {
      if (!this.video) return;
      if (typeof document === "undefined") return;
      if (document.body) {
        if (!this.video.isConnected) {
          document.body.appendChild(this.video);
        }
      } else {
        document.addEventListener(
          "DOMContentLoaded",
          () => {
            if (this.video && document.body && !this.video.isConnected) {
              document.body.appendChild(this.video);
            }
          },
          { once: true }
        );
      }
    }

    _disarmGestureAutoUnmute() {
      if (!this._pendingAutoplayUnlock || typeof document === "undefined") return;
      document.removeEventListener("pointerdown", this._pendingAutoplayUnlock, true);
      document.removeEventListener("keydown", this._pendingAutoplayUnlock, true);
      this._pendingAutoplayUnlock = null;
    }

    _armGestureAutoUnmute() {
      if (this._pendingAutoplayUnlock || typeof document === "undefined") return;
      const handler = () => {
        this._disarmGestureAutoUnmute();
        this.unlockAudioFromGesture({ forceUnmute: true, playIfPaused: true });
      };
      this._pendingAutoplayUnlock = handler;
      document.addEventListener("pointerdown", handler, { capture: true, once: true });
      document.addEventListener("keydown", handler, { capture: true, once: true });
    }

    unlockAudioFromGesture(opts = {}) {
      const forceUnmute = Boolean(opts && opts.forceUnmute);
      const playIfPaused = Boolean(opts && opts.playIfPaused);
      this._mountVideoInDom();
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          if (!this._audioUnlockCtx) {
            this._audioUnlockCtx = new AudioCtx();
          }
          if (this._audioUnlockCtx.state === "suspended") {
            this._audioUnlockCtx.resume().catch(() => {});
          }
        }
      } catch (_) {}

      if (forceUnmute || this.autoplayMutedFallback) {
        this._userExplicitMute = false;
        this.autoplayMutedFallback = false;
        this.video.muted = false;
        this.video.defaultMuted = false;
        this.video.volume = this._userVolume > 0 ? this._userVolume : 0.85;
        this._disarmGestureAutoUnmute();
        if (this.onStateChange) this.onStateChange(this.getPlaybackState());
      } else if (!this._userExplicitMute) {
        this.video.muted = false;
        this.video.volume = this._userVolume > 0 ? this._userVolume : 0.85;
      }

      if (playIfPaused && this.active && this.ready && this.video.paused) {
        this.video.play().catch(() => {});
      }
    }

    setParams(nextParams = {}) {
      let gridChanged = false;
      const keys = [
        "columns",
        "brightness",
        "contrast",
        "sharpness",
        "saturation",
        "shadow_cutoff",
        "color_mode",
        "charset",
        "custom_charset",
        "polarity",
      ];
      for (const k of keys) {
        if (nextParams[k] !== undefined && this.params[k] !== nextParams[k]) {
          if (k === "columns") gridChanged = true;
          this.params[k] = nextParams[k];
          this._paramsDirty = true;
        }
      }
      if (gridChanged && this.active) {
        this._recomputeGrid();
      }
    }

    loadFile(file) {
      return new Promise((resolve, reject) => {
        if (!file) {
          reject(new Error("No video file provided"));
          return;
        }
        this._mountVideoInDom();
        this.clear(false);
        this.active = true;
        this.ready = false;
        this.sourceFile = file;
        this.filename = file.name || "video.mp4";
        this.objectUrl = URL.createObjectURL(file);
        this.autoplayMutedFallback = false;
        this._lastCacheTime = -1;
        if (!this._userExplicitMute) {
          this.video.muted = false;
          this.video.defaultMuted = false;
          this.video.volume = this._userVolume > 0 ? this._userVolume : 0.85;
        }

        const cleanup = () => {
          this.video.removeEventListener("loadeddata", onLoaded);
          this.video.removeEventListener("error", onErr);
        };

        const onLoaded = async () => {
          cleanup();
          this._mountVideoInDom();
          this.videoWidth = this.video.videoWidth || 1280;
          this.videoHeight = this.video.videoHeight || 720;
          this.ready = true;
          this.framesRendered = 0;
          this._lastSampledTime = -1;
          this._lastCacheTime = -1;
          this._recomputeGrid();
          this.video.muted = Boolean(this._userExplicitMute);
          this.video.volume = this._userVolume > 0 ? this._userVolume : 0.85;
          try {
            await this.video.play();
            this.autoplayMutedFallback = false;
            this._disarmGestureAutoUnmute();
          } catch (_) {
            // Browser autoplay blocked unmuted audio after async file load; play muted and auto-unmute on next click
            this.video.muted = true;
            this.autoplayMutedFallback = true;
            await this.video.play().catch(() => {});
            this._armGestureAutoUnmute();
            if (this.onAutoplayBlocked) this.onAutoplayBlocked();
          }
          const st = this.getPlaybackState();
          if (this.onReady) this.onReady(st);
          if (this.onStateChange) this.onStateChange(st);
          resolve(st);
        };

        const onErr = () => {
          cleanup();
          this.clear(false);
          const err = new Error("Unsupported or corrupted video file.");
          if (this.onError) this.onError(err.message);
          reject(err);
        };

        this.video.addEventListener("loadeddata", onLoaded, { once: true });
        this.video.addEventListener("error", onErr, { once: true });
        this.video.src = this.objectUrl;
        this.video.load();
      });
    }

    loadStream(stream, opts = {}) {
      return new Promise((resolve, reject) => {
        if (!stream) {
          reject(new Error("No camera stream provided"));
          return;
        }
        this._mountVideoInDom();
        this.clear(false);
        this.active = true;
        this.ready = false;
        this.isLiveStream = true;
        this.mediaStream = stream;
        this.mirrorStream = opts.mirror !== false;
        this.filename = opts.filename || "Live Camera";
        this._lastCacheTime = -1;
        this._lastStreamTickMs = 0;
        this.video.muted = true;
        this.video.srcObject = stream;

        const finishReady = async () => {
          this.videoWidth = this.video.videoWidth || 1280;
          this.videoHeight = this.video.videoHeight || 720;
          this.ready = true;
          this.framesRendered = 0;
          this._lastSampledTime = -1;
          this._lastCacheTime = -1;
          this._recomputeGrid();
          await this.video.play().catch(() => {});
          const st = this.getPlaybackState();
          if (this.onReady) this.onReady(st);
          if (this.onStateChange) this.onStateChange(st);
          resolve(st);
        };

        if (this.video.readyState >= 2) {
          finishReady();
        } else {
          this.video.addEventListener("loadeddata", finishReady, { once: true });
          this.video.play().catch(() => {});
        }
      });
    }

    setMirror(enabled) {
      this.mirrorStream = Boolean(enabled);
      this._paramsDirty = true;
      this._lastCacheTime = -1;
      if (this.onStateChange) this.onStateChange(this.getPlaybackState());
    }

    captureSnapshotBlob() {
      if (!this.active || !this.ready || this.video.readyState < 2) {
        return Promise.reject(new Error("No active camera or video frame to capture"));
      }
      const w = Math.max(64, this.videoWidth || this.video.videoWidth || 1280);
      const h = Math.max(64, this.videoHeight || this.video.videoHeight || 720);
      const snap = document.createElement("canvas");
      snap.width = w;
      snap.height = h;
      const sctx = snap.getContext("2d");
      if (this.isLiveStream && this.mirrorStream) {
        sctx.translate(w, 0);
        sctx.scale(-1, 1);
      }
      sctx.drawImage(this.video, 0, 0, w, h);
      return new Promise((resolve, reject) => {
        snap.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Could not capture camera snapshot"));
        }, "image/jpeg", 0.94);
      });
    }

    clear(notify = true) {
      if (this.mediaStream) {
        try {
          this.mediaStream.getTracks().forEach((t) => t.stop());
        } catch (_) {}
        this.mediaStream = null;
      }
      try {
        this.video.pause();
        this.video.srcObject = null;
        this.video.removeAttribute("src");
        this.video.load();
      } catch (_) {}
      if (this.objectUrl) {
        URL.revokeObjectURL(this.objectUrl);
        this.objectUrl = "";
      }
      this.active = false;
      this.ready = false;
      this.isLiveStream = false;
      this.sourceFile = null;
      this.filename = "";
      this.autoplayMutedFallback = false;
      this.framesRendered = 0;
      this._cachedRows = null;
      this._lastSampledTime = -1;
      this._lastStreamTickMs = 0;
      if (notify && this.onStateChange) {
        this.onStateChange(this.getPlaybackState());
      }
    }

    play() {
      if (!this.active || !this.ready) return Promise.resolve();
      this._mountVideoInDom();
      if (this.autoplayMutedFallback && !this._userExplicitMute) {
        this.autoplayMutedFallback = false;
        this.video.muted = false;
        this.video.volume = this._userVolume > 0 ? this._userVolume : 0.85;
        this._disarmGestureAutoUnmute();
      }
      return this.video.play().catch(() => {});
    }

    pause() {
      if (!this.active) return;
      this.video.pause();
    }

    togglePlay() {
      if (!this.active || !this.ready) return;
      if (this.video.paused || this.video.ended) {
        this.play();
      } else {
        this.pause();
      }
    }

    seek(sec) {
      if (!this.active || !this.ready) return;
      const dur = Number.isFinite(this.video.duration) ? this.video.duration : 0;
      this.video.currentTime = clamp(Number(sec) || 0, 0, Math.max(0, dur));
      this._lastSampledTime = -1;
      if (this.onTimeUpdate) this.onTimeUpdate(this.getPlaybackState());
    }

    setMuted(muted) {
      this.video.muted = Boolean(muted);
      if (!this.video.muted && this.video.volume === 0) {
        this.video.volume = 0.75;
      }
      this.autoplayMutedFallback = false;
      if (this.onStateChange) this.onStateChange(this.getPlaybackState());
    }

    setVolume(volume) {
      const v = clamp(Number(volume), 0, 1);
      this.video.volume = v;
      if (v > 0 && this.video.muted) {
        this.video.muted = false;
      } else if (v === 0) {
        this.video.muted = true;
      }
      if (this.onStateChange) this.onStateChange(this.getPlaybackState());
    }

    setLoop(loop) {
      this.video.loop = Boolean(loop);
      if (this.onStateChange) this.onStateChange(this.getPlaybackState());
    }

    getPlaybackState() {
      return {
        active: this.active,
        ready: this.ready,
        isLiveStream: Boolean(this.isLiveStream),
        mirror: Boolean(this.mirrorStream),
        paused: this.video.paused,
        ended: this.video.ended,
        currentTime: Number.isFinite(this.video.currentTime) ? this.video.currentTime : 0,
        duration: Number.isFinite(this.video.duration) ? this.video.duration : 0,
        muted: Boolean(this.video.muted),
        volume: Number.isFinite(this.video.volume) ? this.video.volume : 0.85,
        autoplayMutedFallback: Boolean(this.autoplayMutedFallback),
        loop: Boolean(this.video.loop),
        cols: this.cols,
        rows: this.rows,
        videoWidth: this.videoWidth,
        videoHeight: this.videoHeight,
        filename: this.filename,
        framesRendered: this.framesRendered,
      };
    }

    _sampleCurrentFrame() {
      if (!this.ready || this.video.readyState < 2 || !this.sampleCtx) return null;
      const cols = this.cols;
      const rows = this.rows;
      const vTime = this.video.currentTime;
      const nowMs = performance.now();
      if (
        !this.isLiveStream &&
        !this._paramsDirty &&
        this._cachedRows &&
        Math.abs(vTime - this._lastSampledTime) < 0.002
      ) {
        return this._cachedRows;
      }

      this._lastSampledTime = vTime;
      this._lastStreamTickMs = nowMs;
      this._paramsDirty = false;
      this.framesRendered += 1;

      this.sampleCtx.save();
      this.sampleCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.sampleCtx.imageSmoothingEnabled = true;
      this.sampleCtx.imageSmoothingQuality = "high";
      if (this.isLiveStream && this.mirrorStream) {
        this.sampleCtx.translate(cols, 0);
        this.sampleCtx.scale(-1, 1);
      }
      this.sampleCtx.drawImage(this.video, 0, 0, cols, rows);
      this.sampleCtx.restore();
      const pixels = this.sampleCtx.getImageData(0, 0, cols, rows).data;

      const ramp = this._resolveRamp();
      const rampMax = ramp.length - 1;
      const brightness = Number(this.params.brightness) || 1.0;
      const contrast = Number(this.params.contrast) || 1.0;
      const sharpness = this.params.sharpness !== undefined ? Number(this.params.sharpness) : 1.4;
      const saturation = this.params.saturation !== undefined ? Number(this.params.saturation) : 1.0;
      const cutoff = Math.max(0, Number(this.params.shadow_cutoff) || 0);
      const cMode = String(this.params.color_mode || "true_color").toLowerCase();
      const isMono = cMode === "monochrome";
      const isVivid = cMode === "true_color_vivid";
      const darkToDense = this.params.polarity === "dark_to_dense";
      const edgeGain = clamp((sharpness - 0.8) * 0.45, 0, 0.75);

      // Compute luminance pass first for edge-detail sharpness & shadow protection
      const totalPx = cols * rows;
      if (!this._lumBuf || this._lumBuf.length !== totalPx) {
        this._lumBuf = new Float32Array(totalPx);
      }
      const lumBuf = this._lumBuf;
      let minL = 255;
      let maxL = 0;
      for (let i = 0; i < totalPx; i += 1) {
        const pOff = i * 4;
        const rawL = (0.299 * pixels[pOff] + 0.587 * pixels[pOff + 1] + 0.114 * pixels[pOff + 2]) * brightness;
        const clampedL = clamp(rawL, 0, 255);
        lumBuf[i] = clampedL;
        if (clampedL < minL) minL = clampedL;
        if (clampedL > maxL) maxL = clampedL;
      }
      const toneSpan = Math.max(48, maxL - minL);

      const cells = [];
      const pal = [];
      const stepSample = Math.max(4, Math.floor(totalPx / 28));
      let idxPixel = 0;

      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const pOff = idxPixel * 4;
          const baseL = lumBuf[idxPixel];

          // Cut out only intentional background threshold; protect shadow detail when cutoff == 0
          if (cutoff > 0 && baseL <= cutoff) {
            idxPixel += 1;
            continue;
          }

          // Inline edge/unsharp detail boost from 4-neighbors for crisp silhouettes & facial clarity
          let neighborAvg = baseL;
          if (c > 0 && c < cols - 1 && r > 0 && r < rows - 1) {
            neighborAvg =
              0.25 * (lumBuf[idxPixel - 1] + lumBuf[idxPixel + 1] + lumBuf[idxPixel - cols] + lumBuf[idxPixel + cols]);
          }
          const detail = (baseL - neighborAvg) * edgeGain;

          // Dynamic range normalization + gentle contrast curve that preserves dark tones without clipping holes
          const normBase = clamp((baseL - minL * 0.65) / toneSpan, 0, 1);
          const gammaLum = Math.pow(normBase, 0.82);
          const softContrast = clamp((gammaLum - 0.5) * (0.88 + (contrast - 1.0) * 0.55) + 0.5, 0.04, 1.0);
          const boostedNorm = clamp(softContrast + detail / 255.0, 0.03, 1.0);

          let mapNorm = boostedNorm;
          if (!darkToDense) mapNorm = 1.0 - mapNorm;
          const ch = ramp[clamp(Math.round(mapNorm * rampMax), 0, rampMax)];

          let cr = pixels[pOff] * brightness;
          let cg = pixels[pOff + 1] * brightness;
          let cb = pixels[pOff + 2] * brightness;
          const curLum = Math.max(1, 0.299 * cr + 0.587 * cg + 0.114 * cb);
          // Rescale original RGB smoothly to match the enhanced clarity luminance while keeping true hues
          const targetVisLum = 22 + boostedNorm * 233;
          const rgbGain = clamp(targetVisLum / curLum, 0.75, 2.25);
          cr = clamp(cr * rgbGain + detail * 0.55, 0, 255);
          cg = clamp(cg * rgbGain + detail * 0.55, 0, 255);
          cb = clamp(cb * rgbGain + detail * 0.55, 0, 255);

          if (!isMono && (saturation !== 1.0 || isVivid)) {
            const satMul = isVivid ? saturation * 1.24 : saturation;
            const postLum = 0.299 * cr + 0.587 * cg + 0.114 * cb;
            cr = clamp(postLum + (cr - postLum) * satMul, 0, 255);
            cg = clamp(postLum + (cg - postLum) * satMul, 0, 255);
            cb = clamp(postLum + (cb - postLum) * satMul, 0, 255);
          }

          let outR;
          let outG;
          let outB;
          if (isMono) {
            const gVal = clamp(Math.round(targetVisLum), 22, 255);
            outR = gVal;
            outG = gVal;
            outB = gVal;
          } else {
            outR = Math.round(cr);
            outG = Math.round(cg);
            outB = Math.round(cb);
          }

          cells.push(c, r, ch, outR, outG, outB);
          if (idxPixel % stepSample === 0 && outR + outG + outB > 85 && pal.length < 28) {
            pal.push([outR, outG, outB]);
          }
          idxPixel += 1;
        }
      }

      if (pal.length > 0) this.paletteSamples = pal;
      else if (isMono) this.paletteSamples = [[235, 235, 235]];

      this._cachedRows = cells;
      return cells;
    }

    renderAsciiFrame(faceCtx, originX, originY, cellW, cellH, fontSize, dpr) {
      if (!this.active || !this.ready || this.video.readyState < 2) return false;
      const gridW = Math.max(1, this.cols * cellW);
      const gridH = Math.max(1, this.rows * cellH);
      const safeDpr = Math.min(1.25, Math.max(1, Number(dpr) || 1));
      const cacheW = Math.max(64, Math.round(gridW * safeDpr));
      const cacheH = Math.max(64, Math.round(gridH * safeDpr));
      const vTime = this.video ? Number(this.video.currentTime || 0) : 0;
      const sizeChanged = this._frameCacheCanvas.width !== cacheW || this._frameCacheCanvas.height !== cacheH;
      const streamDue = this.isLiveStream && performance.now() - this._lastStreamTickMs >= 41;
      const frameDue = this._lastCacheTime < 0 || streamDue || Math.abs(vTime - this._lastCacheTime) >= 0.041;

      if (sizeChanged || this._paramsDirty || frameDue) {
        const cells = this._sampleCurrentFrame();
        if (!cells) return false;

        if (sizeChanged) {
          this._frameCacheCanvas.width = cacheW;
          this._frameCacheCanvas.height = cacheH;
        }
        const cctx = this._frameCacheCtx;
        cctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
        cctx.clearRect(0, 0, gridW, gridH);

        // Single GPU drawImage under-paint replaces thousands of individual fillRect calls while preserving rich solidity
        cctx.save();
        cctx.globalAlpha = 0.56;
        cctx.imageSmoothingEnabled = true;
        cctx.imageSmoothingQuality = "medium";
        cctx.drawImage(this.sampleCanvas, 0, 0, gridW, gridH);
        cctx.restore();

        cctx.font = `700 ${fontSize.toFixed(2)}px "DejaVu Sans Mono", "Courier New", monospace`;
        cctx.textAlign = "center";
        cctx.textBaseline = "middle";

        const batches = this._vidBatches;
        for (const bucket of batches.values()) bucket.length = 0;

        // 3-bit RGB batching (max 512 colors, typically ~80-120 batches/frame) with zero Map leak
        for (let i = 0; i < cells.length; i += 6) {
          const col = cells[i];
          const row = cells[i + 1];
          const ch = cells[i + 2];
          const r = cells[i + 3];
          const g = cells[i + 4];
          const b = cells[i + 5];
          const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
          let bucket = batches.get(key);
          if (!bucket) {
            bucket = [];
            batches.set(key, bucket);
          }
          bucket.push(ch, (col + 0.5) * cellW, (row + 0.5) * cellH);
        }

        for (const [key, bucket] of batches.entries()) {
          if (bucket.length === 0) continue;
          let colorStr = this._colorStrCache.get(key);
          if (!colorStr) {
            const r3 = Math.min(255, ((key >> 6) & 7) * 36 + 16);
            const g3 = Math.min(255, ((key >> 3) & 7) * 36 + 16);
            const b3 = Math.min(255, (key & 7) * 36 + 16);
            colorStr = `rgb(${r3},${g3},${b3})`;
            this._colorStrCache.set(key, colorStr);
          }
          cctx.fillStyle = colorStr;
          for (let j = 0; j < bucket.length; j += 3) {
            cctx.fillText(bucket[j], bucket[j + 1], bucket[j + 2]);
          }
        }

        this._lastCacheTime = vTime;
        this._lastCacheW = cacheW;
        this._lastCacheH = cacheH;
      }

      faceCtx.save();
      faceCtx.imageSmoothingEnabled = true;
      faceCtx.drawImage(this._frameCacheCanvas, originX, originY, gridW, gridH);
      faceCtx.restore();
      return true;
    }

    renderAsciiToContext(faceCtx, originX, originY, cellW, cellH, fontSize, dpr) {
      return this.renderAsciiFrame(faceCtx, originX, originY, cellW, cellH, fontSize, dpr);
    }

    async exportRecordedVideo(opts = {}) {
      if (!this.active || !this.ready) {
        throw new Error("Upload a video first before exporting ASCII video.");
      }
      if (typeof MediaRecorder === "undefined") {
        throw new Error("MediaRecorder is not supported in this browser.");
      }

      const fps = Math.max(15, Math.min(30, Number(opts.fps) || 24));
      const maxDurationSec = Math.max(3, Math.min(60, Number(opts.maxDurationSec) || 45));
      const fgCanvas = opts.foregroundCanvas;
      const bgCanvas = opts.backgroundCanvas;
      if (!fgCanvas) throw new Error("Missing stage canvas for video export.");

      // Build even-dimension export canvas (H.264 / ffmpeg requires even width & height)
      const srcW = fgCanvas.clientWidth || fgCanvas.width || 1280;
      const srcH = fgCanvas.clientHeight || fgCanvas.height || 720;
      const scale = Math.min(1, 1280 / Math.max(1, srcW));
      const expW = Math.max(320, Math.floor((srcW * scale) / 2) * 2);
      const expH = Math.max(240, Math.floor((srcH * scale) / 2) * 2);

      const expCanvas = document.createElement("canvas");
      expCanvas.width = expW;
      expCanvas.height = expH;
      const expCtx = expCanvas.getContext("2d");

      const mimeCandidates = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
      ];
      let chosenMime = "";
      for (const m of mimeCandidates) {
        if (MediaRecorder.isTypeSupported(m)) {
          chosenMime = m;
          break;
        }
      }
      if (!chosenMime) {
        throw new Error("No WebM MediaRecorder codec available in this browser.");
      }

      const prevLoop = this.video.loop;
      const prevPaused = this.video.paused;
      const prevTime = this.video.currentTime;

      const stream = expCanvas.captureStream(fps);
      const chunks = [];
      const recorder = new MediaRecorder(stream, {
        mimeType: chosenMime,
        videoBitsPerSecond: 4_500_000,
      });
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const targetDur = Math.min(
        maxDurationSec,
        Number.isFinite(this.video.duration) && this.video.duration > 0 ? this.video.duration : 10
      );

      this.video.pause();
      this.video.loop = false;
      this.seek(0);
      await new Promise((r) => {
        const done = () => r();
        this.video.addEventListener("seeked", done, { once: true });
        setTimeout(done, 450);
      });

      const stopPromise = new Promise((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: chosenMime }));
        };
      });

      recorder.start(200);
      await this.video.play().catch(() => {});

      const startWall = performance.now();
      let pumpId = 0;
      await new Promise((resolvePump) => {
        const drawComposite = () => {
          expCtx.fillStyle = "#000000";
          expCtx.fillRect(0, 0, expW, expH);
          if (bgCanvas && bgCanvas.width > 0 && opts.includeCosmicBg) {
            expCtx.drawImage(bgCanvas, 0, 0, expW, expH);
          }
          expCtx.drawImage(fgCanvas, 0, 0, expW, expH);

          // Optional crisp overlay typography inside exported clip
          if (opts.overlay && opts.overlay.text && opts.overlay.position !== "hidden") {
            const ov = opts.overlay;
            const fontPx = Math.max(18, Math.round(Math.min(expW * 0.068, 74) * (Number(ov.size) || 1)));
            const py =
              ov.position === "top"
                ? expH * 0.09
                : ov.position === "center"
                  ? expH * 0.56
                  : expH * 0.91;
            expCtx.save();
            expCtx.globalAlpha = clamp(Number(ov.opacity) ?? 0.9, 0, 1);
            expCtx.font = `400 ${fontPx}px Georgia, "Times New Roman", serif`;
            expCtx.textAlign = "center";
            expCtx.textBaseline = "middle";
            expCtx.shadowColor = "rgba(0,0,0,0.9)";
            expCtx.shadowBlur = 18;
            expCtx.fillStyle = "rgba(255,255,255,0.94)";
            expCtx.fillText(String(ov.text), expW * 0.5, py);
            expCtx.restore();
          }

          const elapsedSec = (performance.now() - startWall) * 0.001;
          const pct = Math.min(99, Math.round((elapsedSec / Math.max(0.4, targetDur)) * 100));
          if (typeof opts.onProgress === "function") opts.onProgress(pct);

          if (this.video.ended || elapsedSec >= targetDur + 0.12) {
            resolvePump();
            return;
          }
          pumpId = requestAnimationFrame(drawComposite);
        };
        pumpId = requestAnimationFrame(drawComposite);
      });
      if (pumpId) cancelAnimationFrame(pumpId);

      try {
        recorder.stop();
      } catch (_) {}
      const blob = await stopPromise;

      // Cleanly restore previous video state
      this.video.loop = prevLoop;
      this.seek(prevTime);
      if (prevPaused) this.video.pause();
      else this.video.play().catch(() => {});

      return { blob, mimeType: chosenMime, width: expW, height: expH, duration: targetDur };
    }
  }

  global.VideoAsciiEngine = VideoAsciiEngine;
})(typeof window !== "undefined" ? window : globalThis);
