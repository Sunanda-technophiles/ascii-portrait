/**
 * Music Studio — Independent Cinematic Audio Module
 * Self-contained polyphonic Web Audio ambient composer + local audio file player,
 * reactive spectrum visualizer, expanded dashboard, mini player, and playlist manager.
 */
(function (global) {
  "use strict";

  const STORAGE_KEY = "ascii_music_studio_v1";

  const CURATED_TRACKS = [
    {
      id: "curated_astral_reverie",
      title: "Astral Reverie",
      artist: "Luna & The Void",
      album: "Obsidian Horizons",
      genre: "Ambient Synth",
      duration: 204,
      bpm: 72,
      palette: ["#070b1a", "#7f5af0", "#d4ddff"],
      chords: [
        [220.0, 261.63, 329.63, 392.0],
        [174.61, 220.0, 261.63, 329.63],
        [196.0, 246.94, 293.66, 392.0],
        [164.81, 196.0, 246.94, 329.63],
      ],
      arp: [440.0, 523.25, 659.25, 783.99, 659.25, 587.33],
    },
    {
      id: "curated_midnight_nocturne",
      title: "Midnight Nocturne",
      artist: "Vespera",
      album: "Nocturne in Violet",
      genre: "Cinematic Keys",
      duration: 232,
      bpm: 64,
      palette: ["#050714", "#9b6dff", "#e8ecff"],
      chords: [
        [196.0, 233.08, 293.66, 349.23],
        [155.56, 196.0, 233.08, 311.13],
        [174.61, 220.0, 261.63, 349.23],
        [146.83, 196.0, 233.08, 293.66],
      ],
      arp: [392.0, 466.16, 587.33, 698.46, 587.33, 523.25],
    },
    {
      id: "curated_silver_horizon",
      title: "Silver Horizon",
      artist: "Kaelen Drift",
      album: "Starlight Architecture",
      genre: "Deep Space",
      duration: 248,
      bpm: 58,
      palette: ["#060c1f", "#5b7cfa", "#d8e3ff"],
      chords: [
        [164.81, 246.94, 329.63, 392.0],
        [146.83, 220.0, 293.66, 349.23],
        [130.81, 196.0, 261.63, 329.63],
        [146.83, 220.0, 293.66, 392.0],
      ],
      arp: [329.63, 392.0, 493.88, 659.25, 587.33, 493.88],
    },
    {
      id: "curated_velvet_eclipse",
      title: "Velvet Eclipse",
      artist: "Aurelia Choir",
      album: "Eclipse Sessions",
      genre: "Celestial Chill",
      duration: 176,
      bpm: 78,
      palette: ["#090617", "#b074ff", "#f1e8ff"],
      chords: [
        [207.65, 261.63, 311.13, 415.3],
        [185.0, 233.08, 277.18, 369.99],
        [155.56, 207.65, 246.94, 311.13],
        [174.61, 220.0, 261.63, 349.23],
      ],
      arp: [415.3, 493.88, 622.25, 739.99, 622.25, 554.37],
    },
    {
      id: "curated_quantum_pulse",
      title: "Quantum Pulse",
      artist: "Soren Vex",
      album: "Neon Solitude",
      genre: "Downtempo Score",
      duration: 218,
      bpm: 84,
      palette: ["#040a16", "#6c7cff", "#cfe0ff"],
      chords: [
        [185.0, 220.0, 277.18, 329.63],
        [146.83, 185.0, 220.0, 293.66],
        [164.81, 207.65, 246.94, 329.63],
        [138.59, 185.0, 220.0, 277.18],
      ],
      arp: [369.99, 440.0, 554.37, 659.25, 554.37, 493.88],
    },
    {
      id: "curated_golden_awakening",
      title: "Midnight Awakening",
      artist: "Solstice Ensemble",
      album: "First Light",
      genre: "Atmospheric Drone",
      duration: 195,
      bpm: 68,
      palette: ["#080914", "#8e73ff", "#fff3dc"],
      chords: [
        [220.0, 277.18, 329.63, 440.0],
        [196.0, 246.94, 293.66, 392.0],
        [174.61, 220.0, 261.63, 349.23],
        [164.81, 207.65, 246.94, 329.63],
      ],
      arp: [440.0, 554.37, 659.25, 880.0, 659.25, 554.37],
    },
  ];

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const total = Math.floor(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function generateCoverDataUrl(title, artist, palette, seedIndex) {
    try {
      const c = document.createElement("canvas");
      c.width = 256;
      c.height = 256;
      const g = c.getContext("2d");
      const bg = (palette && palette[0]) || "#060814";
      const accent = (palette && palette[1]) || "#8a68ff";
      const hi = (palette && palette[2]) || "#e4e8ff";

      g.fillStyle = bg;
      g.fillRect(0, 0, 256, 256);

      const radial = g.createRadialGradient(
        110 + ((seedIndex * 37) % 52),
        96 + ((seedIndex * 23) % 44),
        10,
        128,
        128,
        165
      );
      radial.addColorStop(0, hi);
      radial.addColorStop(0.26, accent);
      radial.addColorStop(0.68, "rgba(22, 26, 62, 0.55)");
      radial.addColorStop(1, "rgba(4, 5, 12, 0)");
      g.globalAlpha = 0.72;
      g.fillStyle = radial;
      g.fillRect(0, 0, 256, 256);

      // Subtle silver-violet orbital rings
      g.globalAlpha = 0.42;
      g.strokeStyle = hi;
      g.lineWidth = 1.4;
      for (let r = 0; r < 3; r++) {
        g.beginPath();
        g.ellipse(
          128,
          128,
          56 + r * 24,
          36 + r * 18,
          (seedIndex * 0.45 + r * 0.35) % Math.PI,
          0,
          Math.PI * 2
        );
        g.stroke();
      }

      // Subtle stars
      g.fillStyle = "#ffffff";
      for (let s = 0; s < 26; s++) {
        const px = ((seedIndex * 73 + s * 97) % 236) + 10;
        const py = ((seedIndex * 41 + s * 61) % 236) + 10;
        g.globalAlpha = 0.22 + ((s % 5) * 0.14);
        g.fillRect(px, py, s % 3 === 0 ? 2 : 1.3, s % 3 === 0 ? 2 : 1.3);
      }

      // Vignette frame & subtle centered orb
      g.globalAlpha = 0.85;
      const core = g.createRadialGradient(128, 128, 2, 128, 128, 34);
      core.addColorStop(0, "#ffffff");
      core.addColorStop(0.42, accent);
      core.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = core;
      g.beginPath();
      g.arc(128, 128, 34, 0, Math.PI * 2);
      g.fill();

      g.globalAlpha = 0.9;
      g.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      g.fillStyle = "rgba(255,255,255,0.72)";
      g.textAlign = "center";
      g.fillText((artist || "STUDIO").toUpperCase().slice(0, 22), 128, 234);

      return c.toDataURL("image/png");
    } catch (_) {
      return "";
    }
  }

  class MusicStudio {
    constructor(options = {}) {
      this.options = options;
      this.onStatus = typeof options.onStatus === "function" ? options.onStatus : () => {};

      this.prefs = this._loadPrefs();
      this.favorites = new Set(Array.isArray(this.prefs.favorites) ? this.prefs.favorites : []);
      this.volume = Number.isFinite(this.prefs.volume) ? Math.max(0, Math.min(1, this.prefs.volume)) : 0.72;
      this.muted = Boolean(this.prefs.muted);
      this.shuffle = Boolean(this.prefs.shuffle);
      this.repeatMode = ["off", "all", "one"].includes(this.prefs.repeatMode) ? this.prefs.repeatMode : "all";

      this.tracks = CURATED_TRACKS.map((t, idx) => ({
        ...t,
        sourceType: "curated",
        artwork: generateCoverDataUrl(t.title, t.artist, t.palette, idx + 1),
      }));

      this.currentIndex = 0;
      this.isPlaying = false;
      this.isExpanded = false;
      this.miniVisible = false;
      this.activeFilter = "all";
      this.searchQuery = "";
      this.currentTime = 0;
      this.lastTickMs = performance.now();
      this.nextStepSec = 0;
      this.stepCounter = 0;
      this.rafId = null;
      this.specPeaks = new Float32Array(48);

      // Audio graph
      this.audioCtx = null;
      this.masterGain = null;
      this.analyser = null;
      this.freqData = null;
      this.delayNode = null;
      this.delayFeedback = null;
      this.htmlAudio = document.createElement("audio");
      this.htmlAudio.crossOrigin = "anonymous";
      this.htmlAudio.preload = "metadata";
      this.mediaSrcNode = null;
      this.synthVoices = [];

      this._bindAudioElementEvents();
      this._buildDOM();
      this._bindDOMEvents();
      this._loadOptionalServerLibrary();
      this._renderTrackInfo();
      this._renderPlaylist();
      this._syncTransportUI();
      this._startTicker();
    }

    _loadPrefs() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : {};
      } catch (_) {
        return {};
      }
    }

    _savePrefs() {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            volume: this.volume,
            muted: this.muted,
            shuffle: this.shuffle,
            repeatMode: this.repeatMode,
            favorites: Array.from(this.favorites),
          })
        );
      } catch (_) {}
    }

    _ensureAudioGraph() {
      if (!this.audioCtx) {
        const AC = global.AudioContext || global.webkitAudioContext;
        if (!AC) return null;
        this.audioCtx = new AC();
        this.masterGain = this.audioCtx.createGain();
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 128;
        this.analyser.smoothingTimeConstant = 0.82;
        this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

        // Warm ambient stereo-feel delay bus for synth tracks
        this.delayNode = this.audioCtx.createDelay(1.0);
        this.delayNode.delayTime.value = 0.36;
        this.delayFeedback = this.audioCtx.createGain();
        this.delayFeedback.gain.value = 0.32;
        const delayTone = this.audioCtx.createBiquadFilter();
        delayTone.type = "lowpass";
        delayTone.frequency.value = 2100;

        this.delayNode.connect(delayTone);
        delayTone.connect(this.delayFeedback);
        this.delayFeedback.connect(this.delayNode);
        delayTone.connect(this.masterGain);

        this.masterGain.connect(this.analyser);
        this.analyser.connect(this.audioCtx.destination);

        try {
          this.mediaSrcNode = this.audioCtx.createMediaElementSource(this.htmlAudio);
          this.mediaSrcNode.connect(this.masterGain);
        } catch (_) {
          // Graceful fallback if element source already bound
        }
      }
      if (this.audioCtx.state === "suspended") {
        this.audioCtx.resume().catch(() => {});
      }
      this._applyVolumeToGain();
      return this.audioCtx;
    }

    _applyVolumeToGain() {
      const target = this.muted ? 0 : this.volume;
      if (this.masterGain && this.audioCtx) {
        this.masterGain.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.03);
      }
      this.htmlAudio.volume = target;
      this.htmlAudio.muted = this.muted;
    }

    _bindAudioElementEvents() {
      this.htmlAudio.addEventListener("loadedmetadata", () => {
        const cur = this.getCurrentTrack();
        if (cur && cur.sourceType !== "curated" && Number.isFinite(this.htmlAudio.duration) && this.htmlAudio.duration > 0) {
          cur.duration = this.htmlAudio.duration;
          this._renderTrackInfo();
          this._renderPlaylist();
        }
      });
      this.htmlAudio.addEventListener("ended", () => {
        if (this.repeatMode === "one") {
          this.seek(0);
          this.play();
        } else {
          this.next(true);
        }
      });
      this.htmlAudio.addEventListener("error", () => {
        const cur = this.getCurrentTrack();
        if (cur && cur.sourceType !== "curated") {
          this.onStatus(`Unable to decode "${cur.title}" — skipping`);
          this.next(false);
        }
      });
    }

    async _loadOptionalServerLibrary() {
      try {
        const res = await fetch("/api/music/library", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!data || !Array.isArray(data.tracks) || data.tracks.length === 0) return;
        const baseCount = this.tracks.length;
        data.tracks.forEach((item, idx) => {
          this.tracks.push({
            id: item.id || `server_${idx}_${item.filename}`,
            title: item.title || item.filename || "Audio Track",
            artist: item.artist || "Local Library",
            album: item.album || "Studio Vault",
            genre: "Audio File",
            duration: Number(item.duration) || 0,
            src: item.url,
            sourceType: "local",
            palette: ["#050919", "#7c6bff", "#dce4ff"],
            artwork: generateCoverDataUrl(item.title, item.artist || "Studio Vault", ["#050919", "#7c6bff", "#dce4ff"], baseCount + idx + 1),
          });
        });
        this._renderPlaylist();
      } catch (_) {
        // Standalone / offline mode safely ignores server library lookup.
      }
    }

    _buildDOM() {
      // 1. Navigation Pill in top floating bar (cleanly alongside Replay/Fullscreen/Controls)
      const floatingBar = document.getElementById("floatingBar");
      if (floatingBar) {
        this.navBtn = document.createElement("button");
        this.navBtn.type = "button";
        this.navBtn.id = "musicStudioNavBtn";
        this.navBtn.className = "pill-btn ms-nav-btn";
        this.navBtn.title = "Open Music Studio (U)";
        this.navBtn.innerHTML = `
          <span class="ms-nav-dot" aria-hidden="true"></span>
          <span class="ms-nav-eq" aria-hidden="true"><i></i><i></i><i></i></span>
          <span>Music Studio</span>
        `;
        const drawerBtn = document.getElementById("drawerToggleBtn");
        floatingBar.insertBefore(this.navBtn, drawerBtn || null);
      }

      // 2. Full-Screen Music Environment + Expanded Dashboard
      this.overlay = document.createElement("section");
      this.overlay.id = "musicStudioOverlay";
      this.overlay.className = "ms-overlay";
      this.overlay.setAttribute("aria-label", "Cinematic Music Studio");
      this.overlay.setAttribute("aria-hidden", "true");
      this.overlay.innerHTML = `
        <canvas class="ms-ambient-canvas" id="msAmbientCanvas"></canvas>
        <div class="ms-aura-layer" aria-hidden="true"></div>

        <div class="ms-shell">
          <header class="ms-header">
            <div class="ms-brand">
              <div class="ms-brand-badge">♪</div>
              <div class="ms-brand-text">
                <h1>Music Studio</h1>
                <p>Midnight Sonic Atmosphere</p>
              </div>
            </div>
            <div class="ms-header-actions">
              <div class="ms-live-pill" id="msPlayStateBadge">
                <span class="ms-live-dot"></span>
                <span id="msStateBadgeText">Standby</span>
              </div>
              <button type="button" class="ms-head-btn" id="msMinimizeBtn" title="Return to ASCII Portrait while keeping music player active">
                Minimize to Portrait
              </button>
              <button type="button" class="ms-head-btn ms-close-btn" id="msCloseBtn" title="Close Music Studio (Esc)" aria-label="Close Music Studio">
                ✕
              </button>
            </div>
          </header>

          <div class="ms-workspace">
            <!-- Expanded Now Playing Showcase -->
            <div class="ms-showcase glass-card">
              <div class="ms-artwork-stage">
                <div class="ms-artwork-halo" id="msArtworkHalo"></div>
                <div class="ms-artwork-frame" id="msArtworkFrame">
                  <img id="msMainArtwork" src="" alt="Album artwork" />
                  <div class="ms-vinyl-sheen"></div>
                </div>
              </div>

              <canvas class="ms-visualizer-canvas" id="msVisualizerCanvas" width="520" height="72"></canvas>

              <div class="ms-track-meta">
                <div class="ms-track-titles">
                  <div class="ms-genre-pill" id="msTrackGenre">AMBIENT SYNTH</div>
                  <h2 id="msMainTitle">Astral Reverie</h2>
                  <p id="msMainArtist">Luna &amp; The Void · Obsidian Horizons</p>
                </div>
                <button type="button" class="ms-fav-btn" id="msMainFavBtn" title="Toggle Favorite" aria-label="Favorite track">♡</button>
              </div>

              <div class="ms-progress-block">
                <input class="ms-range ms-seek-range" id="msMainSeek" type="range" min="0" max="1000" step="1" value="0" aria-label="Playback progress" />
                <div class="ms-time-row">
                  <span id="msTimeCurrent">0:00</span>
                  <span id="msTimeTotal">3:24</span>
                </div>
              </div>

              <div class="ms-controls-row">
                <div class="ms-transport-left">
                  <button type="button" class="ms-icon-btn" id="msShuffleBtn" title="Shuffle">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>
                  </button>
                </div>

                <div class="ms-transport-core">
                  <button type="button" class="ms-icon-btn ms-step-btn" id="msPrevBtn" title="Previous Track" aria-label="Previous Track">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M6 5h2v14H6zm3.5 7 9.5 6V6z"/></svg>
                  </button>
                  <button type="button" class="ms-play-orb" id="msMainPlayBtn" title="Play / Pause (Space)" aria-label="Play or Pause">
                    <span class="ms-play-glyph" id="msMainPlayGlyph">▶</span>
                  </button>
                  <button type="button" class="ms-icon-btn ms-step-btn" id="msNextBtn" title="Next Track" aria-label="Next Track">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M16 5h2v14h-2zM5 6v12l9.5-6z"/></svg>
                  </button>
                </div>

                <div class="ms-transport-right">
                  <button type="button" class="ms-icon-btn" id="msRepeatBtn" title="Repeat Mode">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>
                    <span class="ms-repeat-badge" id="msRepeatBadge"></span>
                  </button>
                </div>
              </div>

              <div class="ms-volume-row">
                <button type="button" class="ms-icon-btn ms-vol-btn" id="msMainMuteBtn" title="Mute / Unmute" aria-label="Mute or Unmute">
                  <svg id="msVolSvg" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
                </button>
                <input class="ms-range ms-vol-range" id="msMainVolume" type="range" min="0" max="1" step="0.01" value="0.72" aria-label="Volume" />
                <span class="ms-vol-val" id="msMainVolVal">72%</span>
              </div>
            </div>

            <!-- Playlist & Search Library Panel -->
            <div class="ms-library glass-card" id="msDropZone">
              <div class="ms-lib-top">
                <div class="ms-search-wrap">
                  <svg class="ms-search-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>
                  <input type="text" id="msSearchInput" placeholder="Search songs, artists, albums..." aria-label="Search songs or artists" />
                  <button type="button" class="ms-search-clear" id="msSearchClearBtn" title="Clear search">✕</button>
                </div>
                <label class="ms-upload-btn" title="Import local MP3, WAV, OGG or FLAC files">
                  <span>+ Add Tracks</span>
                  <input type="file" id="msFileInput" accept="audio/*" multiple hidden />
                </label>
              </div>

              <div class="ms-filter-row" role="tablist" aria-label="Playlist filters">
                <button type="button" class="ms-filter-pill active" data-filter="all">All</button>
                <button type="button" class="ms-filter-pill" data-filter="curated">Curated</button>
                <button type="button" class="ms-filter-pill" data-filter="local">My Files</button>
                <button type="button" class="ms-filter-pill" data-filter="favorites">Favorites</button>
                <span class="ms-track-count" id="msTrackCountLabel">6 Tracks</span>
              </div>

              <div class="ms-playlist" id="msPlaylistList" role="list"></div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(this.overlay);

      // 3. Floating Glassmorphic Mini Music Player
      this.miniPlayer = document.createElement("aside");
      this.miniPlayer.id = "msMiniPlayer";
      this.miniPlayer.className = "ms-mini-player";
      this.miniPlayer.setAttribute("aria-label", "Mini Music Player");
      this.miniPlayer.innerHTML = `
        <div class="ms-mini-progress-bar">
          <div class="ms-mini-progress-fill" id="msMiniFill"></div>
          <input class="ms-mini-seek" id="msMiniSeek" type="range" min="0" max="1000" step="1" value="0" aria-label="Mini player progress" />
        </div>
        <div class="ms-mini-body">
          <button type="button" class="ms-mini-art-btn" id="msMiniExpandArtBtn" title="Open Expanded Music Studio">
            <img id="msMiniArtwork" src="" alt="Track artwork" />
            <span class="ms-mini-eq"><i></i><i></i><i></i></span>
          </button>
          <div class="ms-mini-info" id="msMiniInfoClick" title="Open Expanded Music Studio">
            <div class="ms-mini-title" id="msMiniTitle">Astral Reverie</div>
            <div class="ms-mini-artist" id="msMiniArtist">Luna &amp; The Void</div>
          </div>
          <div class="ms-mini-controls">
            <button type="button" class="ms-mini-btn" id="msMiniPrevBtn" title="Previous">⏮</button>
            <button type="button" class="ms-mini-btn ms-mini-play" id="msMiniPlayBtn" title="Play / Pause">▶</button>
            <button type="button" class="ms-mini-btn" id="msMiniNextBtn" title="Next">⏭</button>
          </div>
          <div class="ms-mini-right">
            <button type="button" class="ms-mini-btn ms-mini-vol-icon" id="msMiniMuteBtn" title="Mute / Unmute">🔊</button>
            <input class="ms-mini-vol" id="msMiniVolume" type="range" min="0" max="1" step="0.01" value="0.72" aria-label="Mini volume" />
            <button type="button" class="ms-mini-btn" id="msMiniExpandBtn" title="Expand Music Studio">⤢</button>
            <button type="button" class="ms-mini-btn" id="msMiniCloseBtn" title="Close Mini Player & Stop">✕</button>
          </div>
        </div>
      `;
      document.body.appendChild(this.miniPlayer);

      // Cache UI elements
      this.dom = {
        ambientCanvas: document.getElementById("msAmbientCanvas"),
        vizCanvas: document.getElementById("msVisualizerCanvas"),
        artworkHalo: document.getElementById("msArtworkHalo"),
        artworkFrame: document.getElementById("msArtworkFrame"),
        mainArtwork: document.getElementById("msMainArtwork"),
        trackGenre: document.getElementById("msTrackGenre"),
        mainTitle: document.getElementById("msMainTitle"),
        mainArtist: document.getElementById("msMainArtist"),
        mainFavBtn: document.getElementById("msMainFavBtn"),
        mainSeek: document.getElementById("msMainSeek"),
        timeCurrent: document.getElementById("msTimeCurrent"),
        timeTotal: document.getElementById("msTimeTotal"),
        shuffleBtn: document.getElementById("msShuffleBtn"),
        prevBtn: document.getElementById("msPrevBtn"),
        mainPlayBtn: document.getElementById("msMainPlayBtn"),
        mainPlayGlyph: document.getElementById("msMainPlayGlyph"),
        nextBtn: document.getElementById("msNextBtn"),
        repeatBtn: document.getElementById("msRepeatBtn"),
        repeatBadge: document.getElementById("msRepeatBadge"),
        mainMuteBtn: document.getElementById("msMainMuteBtn"),
        mainVolume: document.getElementById("msMainVolume"),
        mainVolVal: document.getElementById("msMainVolVal"),
        playStateBadge: document.getElementById("msPlayStateBadge"),
        stateBadgeText: document.getElementById("msStateBadgeText"),
        searchInput: document.getElementById("msSearchInput"),
        searchClearBtn: document.getElementById("msSearchClearBtn"),
        fileInput: document.getElementById("msFileInput"),
        dropZone: document.getElementById("msDropZone"),
        playlistList: document.getElementById("msPlaylistList"),
        trackCountLabel: document.getElementById("msTrackCountLabel"),
        miniFill: document.getElementById("msMiniFill"),
        miniSeek: document.getElementById("msMiniSeek"),
        miniArtwork: document.getElementById("msMiniArtwork"),
        miniTitle: document.getElementById("msMiniTitle"),
        miniArtist: document.getElementById("msMiniArtist"),
        miniPlayBtn: document.getElementById("msMiniPlayBtn"),
        miniMuteBtn: document.getElementById("msMiniMuteBtn"),
        miniVolume: document.getElementById("msMiniVolume"),
      };
    }

    _bindDOMEvents() {
      if (this.navBtn) {
        this.navBtn.addEventListener("click", () => this.toggleOverlay());
      }
      document.getElementById("msMinimizeBtn").addEventListener("click", () => this.minimizeToPortrait());
      document.getElementById("msCloseBtn").addEventListener("click", () => this.minimizeToPortrait());
      document.getElementById("msMiniExpandBtn").addEventListener("click", () => this.openOverlay());
      document.getElementById("msMiniExpandArtBtn").addEventListener("click", () => this.openOverlay());
      document.getElementById("msMiniInfoClick").addEventListener("click", () => this.openOverlay());
      document.getElementById("msMiniCloseBtn").addEventListener("click", () => {
        this.pause();
        this.miniVisible = false;
        this._syncTransportUI();
      });

      this.dom.mainPlayBtn.addEventListener("click", () => this.togglePlay());
      document.getElementById("msMiniPlayBtn").addEventListener("click", () => this.togglePlay());
      this.dom.prevBtn.addEventListener("click", () => this.prev());
      document.getElementById("msMiniPrevBtn").addEventListener("click", () => this.prev());
      this.dom.nextBtn.addEventListener("click", () => this.next(false));
      document.getElementById("msMiniNextBtn").addEventListener("click", () => this.next(false));

      this.dom.shuffleBtn.addEventListener("click", () => {
        this.shuffle = !this.shuffle;
        this._savePrefs();
        this._syncTransportUI();
        this.onStatus(this.shuffle ? "Shuffle enabled" : "Shuffle disabled");
      });

      this.dom.repeatBtn.addEventListener("click", () => {
        const order = ["off", "all", "one"];
        this.repeatMode = order[(order.indexOf(this.repeatMode) + 1) % order.length];
        this._savePrefs();
        this._syncTransportUI();
        this.onStatus(`Repeat: ${this.repeatMode.toUpperCase()}`);
      });

      this.dom.mainFavBtn.addEventListener("click", () => {
        const cur = this.getCurrentTrack();
        if (cur) this.toggleFavorite(cur.id);
      });

      const handleSeek = (ratio) => {
        const cur = this.getCurrentTrack();
        const dur = this._getEffectiveDuration(cur);
        if (dur > 0) this.seek(ratio * dur);
      };
      this.dom.mainSeek.addEventListener("input", () => handleSeek(parseFloat(this.dom.mainSeek.value) / 1000));
      this.dom.miniSeek.addEventListener("input", () => handleSeek(parseFloat(this.dom.miniSeek.value) / 1000));

      const setVol = (v) => {
        this.volume = Math.max(0, Math.min(1, Number(v)));
        if (this.volume > 0 && this.muted) this.muted = false;
        this._applyVolumeToGain();
        this._savePrefs();
        this._syncTransportUI();
      };
      this.dom.mainVolume.addEventListener("input", () => setVol(this.dom.mainVolume.value));
      this.dom.miniVolume.addEventListener("input", () => setVol(this.dom.miniVolume.value));

      const toggleMute = () => {
        this.muted = !this.muted;
        this._applyVolumeToGain();
        this._savePrefs();
        this._syncTransportUI();
      };
      this.dom.mainMuteBtn.addEventListener("click", toggleMute);
      this.dom.miniMuteBtn.addEventListener("click", toggleMute);

      this.dom.searchInput.addEventListener("input", () => {
        this.searchQuery = this.dom.searchInput.value.trim();
        this.dom.searchClearBtn.classList.toggle("visible", this.searchQuery.length > 0);
        this._renderPlaylist();
      });
      this.dom.searchClearBtn.addEventListener("click", () => {
        this.dom.searchInput.value = "";
        this.searchQuery = "";
        this.dom.searchClearBtn.classList.remove("visible");
        this._renderPlaylist();
        this.dom.searchInput.focus();
      });

      this.overlay.querySelectorAll(".ms-filter-pill[data-filter]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.overlay.querySelectorAll(".ms-filter-pill").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          this.activeFilter = btn.getAttribute("data-filter") || "all";
          this._renderPlaylist();
        });
      });

      this.dom.fileInput.addEventListener("change", (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.importFiles(e.target.files);
          e.target.value = "";
        }
      });

      this.dom.dropZone.addEventListener("dragover", (e) => {
        e.preventDefault();
        this.dom.dropZone.classList.add("drag-over");
      });
      this.dom.dropZone.addEventListener("dragleave", () => {
        this.dom.dropZone.classList.remove("drag-over");
      });
      this.dom.dropZone.addEventListener("drop", (e) => {
        e.preventDefault();
        this.dom.dropZone.classList.remove("drag-over");
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          this.importFiles(e.dataTransfer.files);
        }
      });

      document.addEventListener("keydown", (e) => {
        const tag = (e.target && e.target.tagName) || "";
        if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
        if (e.key === "u" || e.key === "U") {
          this.toggleOverlay();
        } else if (e.key === "Escape" && this.isExpanded) {
          this.minimizeToPortrait();
        } else if (e.code === "Space" && this.isExpanded) {
          e.preventDefault();
          this.togglePlay();
        }
      });
    }

    openOverlay() {
      this.isExpanded = true;
      this.overlay.classList.add("open");
      this.overlay.setAttribute("aria-hidden", "false");
      if (this.navBtn) this.navBtn.classList.add("active");
      this._syncTransportUI();
    }

    minimizeToPortrait() {
      this.isExpanded = false;
      this.overlay.classList.remove("open");
      this.overlay.setAttribute("aria-hidden", "true");
      if (this.navBtn) this.navBtn.classList.remove("active");
      if (this.isPlaying || this.currentTime > 0) {
        this.miniVisible = true;
      }
      this._syncTransportUI();
    }

    toggleOverlay() {
      if (this.isExpanded) {
        this.minimizeToPortrait();
      } else {
        this.openOverlay();
      }
    }

    getCurrentTrack() {
      return this.tracks[this.currentIndex] || null;
    }

    _getEffectiveDuration(track) {
      if (!track) return 0;
      if (track.sourceType === "curated") return Number(track.duration) || 180;
      return Number.isFinite(this.htmlAudio.duration) && this.htmlAudio.duration > 0
        ? this.htmlAudio.duration
        : (Number(track.duration) || 0);
    }

    importFiles(fileList) {
      const files = Array.from(fileList).filter((f) =>
        (f.type && f.type.startsWith("audio/")) || /\.(mp3|wav|ogg|flac|m4a|aac|webm)$/i.test(f.name)
      );
      if (files.length === 0) {
        this.onStatus("No supported audio files selected");
        return;
      }
      let firstAddedIdx = -1;
      files.forEach((file, i) => {
        const cleanName = file.name.replace(/\.[^/.]+$/, "").replace(/_/g, " ");
        let artist = "Personal Library";
        let title = cleanName;
        if (cleanName.includes(" - ")) {
          const parts = cleanName.split(" - ");
          artist = parts[0].trim() || artist;
          title = parts.slice(1).join(" - ").trim() || title;
        }
        const palette = ["#050919", "#8c6aff", "#e1e7ff"];
        const trackIdx = this.tracks.length;
        this.tracks.push({
          id: `local_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
          title,
          artist,
          album: "Imported Track",
          genre: "Local Audio",
          duration: 0,
          src: URL.createObjectURL(file),
          sourceType: "local",
          palette,
          artwork: generateCoverDataUrl(title, artist, palette, trackIdx + 7),
        });
        if (firstAddedIdx === -1) firstAddedIdx = trackIdx;
      });
      this._renderPlaylist();
      if (firstAddedIdx >= 0) {
        this.selectTrack(firstAddedIdx, true);
      }
      this.onStatus(`Added ${files.length} track${files.length > 1 ? "s" : ""} to Music Studio`);
    }

    removeLocalTrack(trackId) {
      const idx = this.tracks.findIndex((t) => t.id === trackId);
      if (idx < 0 || this.tracks[idx].sourceType !== "local") return;
      const removed = this.tracks[idx];
      if (removed.src && removed.src.startsWith("blob:")) {
        URL.revokeObjectURL(removed.src);
      }
      const wasCurrent = idx === this.currentIndex;
      this.tracks.splice(idx, 1);
      if (this.tracks.length === 0) return;
      if (wasCurrent) {
        this.currentIndex = Math.min(idx, this.tracks.length - 1);
        this.currentTime = 0;
        if (this.isPlaying) {
          this.play();
        }
      } else if (idx < this.currentIndex) {
        this.currentIndex--;
      }
      this._renderTrackInfo();
      this._renderPlaylist();
    }

    toggleFavorite(trackId) {
      if (this.favorites.has(trackId)) {
        this.favorites.delete(trackId);
      } else {
        this.favorites.add(trackId);
      }
      this._savePrefs();
      this._renderTrackInfo();
      this._renderPlaylist();
    }

    selectTrack(index, autoPlay = true) {
      if (index < 0 || index >= this.tracks.length) return;
      this.currentIndex = index;
      this.currentTime = 0;
      this.nextStepSec = 0;
      this.stepCounter = 0;
      this._stopAllSynthVoices();
      this.htmlAudio.pause();
      this.htmlAudio.currentTime = 0;
      if (autoPlay) {
        this.play();
      } else {
        this._renderTrackInfo();
        this._renderPlaylist();
        this._syncTransportUI();
      }
    }

    play() {
      const cur = this.getCurrentTrack();
      if (!cur) return;
      const ctx = this._ensureAudioGraph();
      this.isPlaying = true;
      this.miniVisible = true;
      this.lastTickMs = performance.now();

      if (cur.sourceType === "curated") {
        this.htmlAudio.pause();
        if (ctx) {
          this.nextStepSec = ctx.currentTime + 0.03;
          this.stepCounter = Math.floor(this.currentTime / (60 / (cur.bpm || 70)));
        }
      } else if (cur.src) {
        this._stopAllSynthVoices();
        if (this.htmlAudio.dataset.trackId !== cur.id) {
          this.htmlAudio.dataset.trackId = cur.id;
          this.htmlAudio.src = cur.src;
        }
        if (Math.abs(this.htmlAudio.currentTime - this.currentTime) > 0.35) {
          this.htmlAudio.currentTime = this.currentTime;
        }
        this.htmlAudio.play().catch(() => {});
      }

      this._renderTrackInfo();
      this._renderPlaylist();
      this._syncTransportUI();
    }

    pause() {
      this.isPlaying = false;
      this._stopAllSynthVoices();
      this.htmlAudio.pause();
      this._syncTransportUI();
      this._renderPlaylist();
    }

    togglePlay() {
      if (this.isPlaying) {
        this.pause();
      } else {
        this.play();
      }
    }

    seek(targetSec) {
      const cur = this.getCurrentTrack();
      if (!cur) return;
      const dur = this._getEffectiveDuration(cur);
      const clamped = Math.max(0, Math.min(dur || 0, targetSec));
      this.currentTime = clamped;
      if (cur.sourceType === "curated") {
        const beatDur = 60 / (cur.bpm || 70);
        this.stepCounter = Math.floor(clamped / beatDur);
      } else if (this.htmlAudio.src) {
        this.htmlAudio.currentTime = clamped;
      }
      this._updateProgressUI();
    }

    next(fromEnded = false) {
      if (this.tracks.length === 0) return;
      if (this.shuffle && this.tracks.length > 1) {
        let nextIdx = this.currentIndex;
        while (nextIdx === this.currentIndex) {
          nextIdx = Math.floor(Math.random() * this.tracks.length);
        }
        this.selectTrack(nextIdx, true);
        return;
      }
      const nextIdx = this.currentIndex + 1;
      if (nextIdx >= this.tracks.length) {
        if (fromEnded && this.repeatMode === "off") {
          this.pause();
          this.seek(0);
          return;
        }
        this.selectTrack(0, true);
      } else {
        this.selectTrack(nextIdx, true);
      }
    }

    prev() {
      if (this.tracks.length === 0) return;
      if (this.currentTime > 4) {
        this.seek(0);
        return;
      }
      const prevIdx = (this.currentIndex - 1 + this.tracks.length) % this.tracks.length;
      this.selectTrack(prevIdx, true);
    }

    _stopAllSynthVoices() {
      if (!this.audioCtx) return;
      const t = this.audioCtx.currentTime;
      for (const v of this.synthVoices) {
        try {
          v.gain.gain.cancelScheduledValues(t);
          v.gain.gain.setTargetAtTime(0.0001, t, 0.08);
          v.osc.stop(t + 0.35);
        } catch (_) {}
      }
      this.synthVoices = [];
    }

    _scheduleSynthBeat(track) {
      if (!this.audioCtx || !this.masterGain || !track) return;
      const ctx = this.audioCtx;
      const now = ctx.currentTime;
      const beatDur = 60 / (track.bpm || 70);

      while (this.nextStepSec < now + 0.16) {
        const step = this.stepCounter;
        const when = Math.max(now, this.nextStepSec);
        const barIdx = Math.floor(step / 4) % track.chords.length;
        const chord = track.chords[barIdx];

        // Trigger lush stereo-detuned pad chord + warm sub-bass on downbeat of every 4-beat bar
        if (step % 4 === 0) {
          const padDur = beatDur * 4.2;
          chord.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const filter = ctx.createBiquadFilter();
            const gain = ctx.createGain();
            osc.type = idx === 0 ? "triangle" : "sine";
            osc.frequency.setValueAtTime(freq, when);
            osc.detune.setValueAtTime((idx % 2 === 0 ? 1 : -1) * 6, when);

            filter.type = "lowpass";
            filter.frequency.setValueAtTime(620, when);
            filter.frequency.exponentialRampToValueAtTime(1650, when + padDur * 0.45);
            filter.frequency.exponentialRampToValueAtTime(520, when + padDur);

            gain.gain.setValueAtTime(0.0001, when);
            gain.gain.linearRampToValueAtTime(idx === 0 ? 0.12 : 0.065, when + beatDur * 0.85);
            gain.gain.exponentialRampToValueAtTime(0.0001, when + padDur);

            osc.connect(filter);
            filter.connect(gain);
            gain.connect(this.masterGain);
            if (this.delayNode) gain.connect(this.delayNode);
            osc.start(when);
            osc.stop(when + padDur + 0.05);
            this.synthVoices.push({ osc, gain });
          });

          // Deep warm sub-octave anchor
          const subOsc = ctx.createOscillator();
          const subGain = ctx.createGain();
          subOsc.type = "sine";
          subOsc.frequency.setValueAtTime(chord[0] * 0.5, when);
          subGain.gain.setValueAtTime(0.0001, when);
          subGain.gain.linearRampToValueAtTime(0.16, when + 0.35);
          subGain.gain.exponentialRampToValueAtTime(0.0001, when + beatDur * 4.0);
          subOsc.connect(subGain);
          subGain.connect(this.masterGain);
          subOsc.start(when);
          subOsc.stop(when + beatDur * 4.05);
          this.synthVoices.push({ osc: subOsc, gain: subGain });
        }

        // Delicate crystalline shimmer arpeggio pluck every beat
        if (step % 2 === 0 || step % 3 === 1) {
          const arpNote = track.arp[step % track.arp.length];
          const pOsc = ctx.createOscillator();
          const pGain = ctx.createGain();
          pOsc.type = "sine";
          pOsc.frequency.setValueAtTime(arpNote, when);
          pGain.gain.setValueAtTime(0.0001, when);
          pGain.gain.linearRampToValueAtTime(0.048, when + 0.025);
          pGain.gain.exponentialRampToValueAtTime(0.0001, when + beatDur * 1.45);
          pOsc.connect(pGain);
          pGain.connect(this.masterGain);
          if (this.delayNode) pGain.connect(this.delayNode);
          pOsc.start(when);
          pOsc.stop(when + beatDur * 1.5);
          this.synthVoices.push({ osc: pOsc, gain: pGain });
        }

        if (this.synthVoices.length > 48) {
          this.synthVoices.splice(0, this.synthVoices.length - 48);
        }
        this.stepCounter++;
        this.nextStepSec += beatDur;
      }
    }

    _getFilteredTracks() {
      const q = this.searchQuery.toLowerCase();
      return this.tracks
        .map((t, idx) => ({ track: t, idx }))
        .filter(({ track }) => {
          if (this.activeFilter === "curated" && track.sourceType !== "curated") return false;
          if (this.activeFilter === "local" && track.sourceType !== "local") return false;
          if (this.activeFilter === "favorites" && !this.favorites.has(track.id)) return false;
          if (!q) return true;
          const hay = `${track.title} ${track.artist} ${track.album} ${track.genre}`.toLowerCase();
          return hay.includes(q);
        });
    }

    _renderTrackInfo() {
      const cur = this.getCurrentTrack();
      if (!cur) return;
      const isFav = this.favorites.has(cur.id);
      this.dom.mainArtwork.src = cur.artwork;
      this.dom.miniArtwork.src = cur.artwork;
      this.dom.mainTitle.textContent = cur.title;
      this.dom.miniTitle.textContent = cur.title;
      this.dom.mainArtist.textContent = `${cur.artist} · ${cur.album}`;
      this.dom.miniArtist.textContent = cur.artist;
      this.dom.trackGenre.textContent = cur.genre.toUpperCase();
      this.dom.mainFavBtn.textContent = isFav ? "♥" : "♡";
      this.dom.mainFavBtn.classList.toggle("active", isFav);

      const accent = (cur.palette && cur.palette[1]) || "#8a68ff";
      this.dom.artworkHalo.style.background = `radial-gradient(circle, ${accent}55 0%, rgba(18, 24, 58, 0.25) 55%, rgba(0,0,0,0) 75%)`;
      this._updateProgressUI();
    }

    _renderPlaylist() {
      const items = this._getFilteredTracks();
      const list = this.dom.playlistList;
      this.dom.trackCountLabel.textContent = `${items.length} Track${items.length === 1 ? "" : "s"}`;

      if (items.length === 0) {
        list.innerHTML = `<div class="ms-empty-state">No tracks match your filter or search.</div>`;
        return;
      }

      list.innerHTML = items
        .map(({ track, idx }) => {
          const isActive = idx === this.currentIndex;
          const isFav = this.favorites.has(track.id);
          const durText = track.duration > 0 ? formatTime(track.duration) : "--:--";
          return `
            <div class="ms-track-item ${isActive ? "active" : ""} ${isActive && this.isPlaying ? "playing" : ""}" data-idx="${idx}" role="listitem">
              <div class="ms-track-idx">
                <span class="ms-idx-num">${idx + 1}</span>
                <span class="ms-eq-bars" aria-hidden="true"><i></i><i></i><i></i></span>
              </div>
              <img class="ms-item-art" src="${track.artwork}" alt="" />
              <div class="ms-item-meta">
                <div class="ms-item-title">${escapeHtml(track.title)}</div>
                <div class="ms-item-sub">${escapeHtml(track.artist)} · ${escapeHtml(track.album)}</div>
              </div>
              <div class="ms-item-right">
                <button type="button" class="ms-item-fav ${isFav ? "active" : ""}" data-fav-id="${track.id}" title="Favorite">${isFav ? "♥" : "♡"}</button>
                <span class="ms-item-dur">${durText}</span>
                ${track.sourceType === "local" ? `<button type="button" class="ms-item-del" data-del-id="${track.id}" title="Remove track">✕</button>` : ""}
              </div>
            </div>
          `;
        })
        .join("");

      list.querySelectorAll(".ms-track-item").forEach((el) => {
        el.addEventListener("click", (e) => {
          const favBtn = e.target.closest("[data-fav-id]");
          if (favBtn) {
            e.stopPropagation();
            this.toggleFavorite(favBtn.getAttribute("data-fav-id"));
            return;
          }
          const delBtn = e.target.closest("[data-del-id]");
          if (delBtn) {
            e.stopPropagation();
            this.removeLocalTrack(delBtn.getAttribute("data-del-id"));
            return;
          }
          const idx = parseInt(el.getAttribute("data-idx"), 10);
          if (idx === this.currentIndex) {
            this.togglePlay();
          } else {
            this.selectTrack(idx, true);
          }
        });
      });
    }

    _syncTransportUI() {
      this.dom.mainPlayGlyph.textContent = this.isPlaying ? "❚❚" : "▶";
      this.dom.mainPlayBtn.classList.toggle("playing", this.isPlaying);
      this.dom.miniPlayBtn.textContent = this.isPlaying ? "❚❚" : "▶";
      this.dom.artworkFrame.classList.toggle("playing", this.isPlaying);
      this.dom.playStateBadge.classList.toggle("playing", this.isPlaying);
      this.dom.stateBadgeText.textContent = this.isPlaying ? "Playing" : "Paused";

      this.dom.shuffleBtn.classList.toggle("active", this.shuffle);
      this.dom.repeatBtn.classList.toggle("active", this.repeatMode !== "off");
      this.dom.repeatBadge.textContent = this.repeatMode === "one" ? "1" : "";

      const volVal = this.muted ? 0 : this.volume;
      this.dom.mainVolume.value = volVal.toFixed(2);
      this.dom.miniVolume.value = volVal.toFixed(2);
      this.dom.mainVolVal.textContent = Math.round(volVal * 100) + "%";
      this.dom.mainMuteBtn.classList.toggle("muted", this.muted);
      this.dom.miniMuteBtn.textContent = this.muted || volVal === 0 ? "🔇" : volVal < 0.45 ? "🔉" : "🔊";

      if (this.navBtn) {
        this.navBtn.classList.toggle("playing", this.isPlaying);
      }
      const showMini = this.miniVisible && !this.isExpanded;
      this.miniPlayer.classList.toggle("visible", showMini);
      this.miniPlayer.classList.toggle("playing", this.isPlaying);
    }

    _updateProgressUI() {
      const cur = this.getCurrentTrack();
      const dur = this._getEffectiveDuration(cur);
      const ratio = dur > 0 ? Math.max(0, Math.min(1, this.currentTime / dur)) : 0;
      const val = Math.round(ratio * 1000);
      this.dom.mainSeek.value = val;
      this.dom.miniSeek.value = val;
      this.dom.miniFill.style.width = (ratio * 100).toFixed(2) + "%";
      this.dom.mainSeek.style.setProperty("--seek-pct", (ratio * 100).toFixed(2) + "%");
      this.dom.timeCurrent.textContent = formatTime(this.currentTime);
      this.dom.timeTotal.textContent = dur > 0 ? formatTime(dur) : "--:--";
    }

    _renderVisualizers(tNow) {
      if (!this.isExpanded) return;

      // Read live audio spectrum or idle gentle cosine shimmer when paused
      const bins = 48;
      let energySum = 0;
      if (this.analyser && this.freqData && this.isPlaying) {
        this.analyser.getByteFrequencyData(this.freqData);
        for (let i = 0; i < bins; i++) {
          const idx = Math.min(this.freqData.length - 1, Math.floor((i / bins) * (this.freqData.length * 0.78)));
          const v = this.freqData[idx] / 255.0;
          this.specPeaks[i] += (v - this.specPeaks[i]) * 0.28;
          energySum += this.specPeaks[i];
        }
      } else {
        for (let i = 0; i < bins; i++) {
          const idle = 0.04 + 0.03 * Math.sin(tNow * 1.4 + i * 0.35);
          this.specPeaks[i] += (idle - this.specPeaks[i]) * 0.12;
          energySum += this.specPeaks[i];
        }
      }
      const avgEnergy = energySum / bins;

      // 1. Crisp Spectrum Visualizer inside Expanded Dashboard
      const vc = this.dom.vizCanvas;
      const vctx = vc.getContext("2d");
      const vw = vc.width;
      const vh = vc.height;
      vctx.clearRect(0, 0, vw, vh);

      const barGap = 4;
      const barW = (vw - barGap * (bins - 1)) / bins;
      const grad = vctx.createLinearGradient(0, vh, 0, 0);
      grad.addColorStop(0.0, "rgba(132, 102, 255, 0.38)");
      grad.addColorStop(0.55, "rgba(176, 152, 255, 0.85)");
      grad.addColorStop(1.0, "rgba(235, 240, 255, 0.98)");
      vctx.fillStyle = grad;

      for (let i = 0; i < bins; i++) {
        const amp = Math.max(0.04, Math.min(1.0, this.specPeaks[i]));
        const bh = Math.max(3, amp * (vh - 8));
        const x = i * (barW + barGap);
        const y = vh - bh;
        vctx.beginPath();
        if (vctx.roundRect) {
          vctx.roundRect(x, y, barW, bh, 2);
        } else {
          vctx.rect(x, y, barW, bh);
        }
        vctx.fill();
      }

      // 2. Reactive Ambient Backdrop Glow in Full-Screen Music Environment
      const ac = this.dom.ambientCanvas;
      const aw = ac.clientWidth || window.innerWidth;
      const ah = ac.clientHeight || window.innerHeight;
      if (ac.width !== aw || ac.height !== ah) {
        ac.width = aw;
        ac.height = ah;
      }
      const actx = ac.getContext("2d");
      actx.clearRect(0, 0, aw, ah);

      const pulseR = Math.max(aw, ah) * (0.42 + avgEnergy * 0.25);
      const gx = aw * (0.34 + 0.04 * Math.sin(tNow * 0.35));
      const gy = ah * (0.45 + 0.04 * Math.cos(tNow * 0.28));
      const g1 = actx.createRadialGradient(gx, gy, 0, gx, gy, pulseR);
      g1.addColorStop(0, `rgba(126, 94, 248, ${(0.16 + avgEnergy * 0.24).toFixed(3)})`);
      g1.addColorStop(0.5, `rgba(34, 52, 118, ${(0.12 + avgEnergy * 0.14).toFixed(3)})`);
      g1.addColorStop(1, "rgba(0, 0, 0, 0)");
      actx.fillStyle = g1;
      actx.fillRect(0, 0, aw, ah);
    }

    _startTicker() {
      const tick = (now) => {
        const dtSec = Math.min(0.1, Math.max(0.001, (now - this.lastTickMs) * 0.001));
        this.lastTickMs = now;
        const cur = this.getCurrentTrack();

        if (this.isPlaying && cur) {
          if (cur.sourceType === "curated") {
            this._scheduleSynthBeat(cur);
            this.currentTime += dtSec;
            const dur = this._getEffectiveDuration(cur);
            if (dur > 0 && this.currentTime >= dur) {
              if (this.repeatMode === "one") {
                this.seek(0);
              } else {
                this.next(true);
              }
            }
          } else if (this.htmlAudio.src) {
            this.currentTime = this.htmlAudio.currentTime || 0;
          }
          this._updateProgressUI();
        }

        this._renderVisualizers(now * 0.001);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }
  }

  global.MusicStudio = MusicStudio;
})(window);
