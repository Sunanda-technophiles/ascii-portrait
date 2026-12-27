/**
 * Music Studio — External Source Streaming & Playlist Module
 * Supports official YouTube IFrame Player API, official Spotify Track/Album/Playlist Embeds,
 * direct public MP3/WAV/OGG streams, custom music URLs, personal playlists, favorites, and history.
 * Zero local audio downloads or third-party stream extraction.
 */
(function (global) {
  "use strict";

  const STORAGE_KEY = "ascii_music_studio_v2";

  const MUSIC_MOODS = [
    { id: "cinematic", label: "Cinematic", query: "cinematic orchestral space soundtrack" },
    { id: "romantic", label: "Romantic", query: "romantic instrumental piano strings" },
    { id: "dark_ambient", label: "Dark Ambient", query: "dark ambient cosmic atmospheric drone" },
    { id: "emotional_piano", label: "Emotional Piano", query: "emotional solo piano soundtrack" },
    { id: "cosmic", label: "Cosmic", query: "interstellar space ambient synth" },
    { id: "electronic", label: "Electronic", query: "melodic chillwave electronic ambient" },
    { id: "nature", label: "Nature Atmosphere", query: "nature rain forest ambient soundscape" },
  ];

  const DEFAULT_INTRO_MUSIC_CONFIG = {
    enabled: false,
    fadeIn: true,
    fadeOut: true,
  };

  const FALLBACK_ART_SVG =
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">' +
        '<defs><radialGradient id="g" cx="35%" cy="32%" r="72%">' +
        '<stop offset="0%" stop-color="#f2f4fa"/><stop offset="45%" stop-color="#9ca6ba"/>' +
        '<stop offset="82%" stop-color="#485064"/><stop offset="100%" stop-color="#111524"/></radialGradient></defs>' +
        '<rect width="128" height="128" fill="url(#g)"/>' +
        '<circle cx="42" cy="40" r="14" fill="rgba(55,62,82,0.34)"/>' +
        '<circle cx="78" cy="52" r="10" fill="rgba(48,54,74,0.38)"/>' +
        '<circle cx="52" cy="78" r="16" fill="rgba(38,44,62,0.36)"/>' +
        '<circle cx="88" cy="84" r="7" fill="rgba(40,46,66,0.4)"/>' +
        '<circle cx="64" cy="26" r="5" fill="rgba(255,255,255,0.28)"/>' +
        '<circle cx="64" cy="64" r="46" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>' +
      "</svg>"
    );

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return "0:00";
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

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  /* ==========================================================================
     Unified Source Adapter Architecture (YouTube, Spotify, Direct Audio)
     ========================================================================== */

  class BaseSourceAdapter {
    constructor(id, label) {
      this.id = id;
      this.label = label;
    }
    canHandleUrl(_url) {
      return false;
    }
    mount(_container, _callbacks) {}
    async play(_track, _startSec, _opts) {}
    pause() {}
    resume() {}
    stop() {}
    seek(_sec) {}
    setVolume(_vol, _muted) {}
    getState() {
      return { currentTime: 0, duration: 0, playing: false, supportsSeek: false, supportsVolume: false };
    }
  }

  /**
   * Official YouTube IFrame Player API Adapter (https://www.youtube.com/iframe_api)
   * Supports individual videos (watch, youtu.be, embed, live, shorts) & playlists (playlist?list=...).
   */
  class YouTubeSourceAdapter extends BaseSourceAdapter {
    constructor() {
      super("youtube", "YouTube IFrame");
      this.player = null;
      this.hostEl = null;
      this.callbacks = {};
      this.ready = false;
      this.pendingTrack = null;
      this.pendingVol = { vol: 0.72, muted: false };
      this._apiPromise = null;
      this._creatingPromise = null;
      this._bootTrackKey = "";
      this._bootKind = "";
      this._autoplayCheckTimer = null;
      this._playlistErrorSkips = 0;
      this._playing = false;
      this._activeTrack = null;
      this._loadedTrackId = null;
    }

    canHandleUrl(url) {
      return /(youtube\.com|youtu\.be|music\.youtube\.com)/i.test(url || "");
    }

    _clearAutoplayCheck() {
      if (this._autoplayCheckTimer) {
        clearTimeout(this._autoplayCheckTimer);
        this._autoplayCheckTimer = null;
      }
    }

    _loadOfficialApi() {
      if (global.YT && typeof global.YT.Player === "function") {
        return Promise.resolve(global.YT);
      }
      if (this._apiPromise) return this._apiPromise;

      this._apiPromise = new Promise((resolve) => {
        let settled = false;
        const finish = (yt) => {
          if (settled) return;
          settled = true;
          resolve(yt || null);
        };

        const timeoutId = setTimeout(() => {
          if (global.YT && typeof global.YT.Player === "function") {
            finish(global.YT);
          } else {
            this._apiPromise = null;
            finish(null);
          }
        }, 8500);

        const prevReady = global.onYouTubeIframeAPIReady;
        global.onYouTubeIframeAPIReady = () => {
          clearTimeout(timeoutId);
          if (typeof prevReady === "function") {
            try {
              prevReady();
            } catch (_) {}
          }
          finish(global.YT);
        };

        // Poll briefly in case YouTube API already finished initializing before hookup
        const pollId = setInterval(() => {
          if (global.YT && typeof global.YT.Player === "function") {
            clearInterval(pollId);
            clearTimeout(timeoutId);
            finish(global.YT);
          } else if (settled) {
            clearInterval(pollId);
          }
        }, 120);

        if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
          const tag = document.createElement("script");
          tag.src = "https://www.youtube.com/iframe_api";
          tag.async = true;
          tag.onerror = () => {
            clearInterval(pollId);
            clearTimeout(timeoutId);
            this._apiPromise = null;
            finish(null);
          };
          document.head.appendChild(tag);
        }
      });
      return this._apiPromise;
    }

    mount(container, callbacks) {
      this.callbacks = callbacks || {};
      this.hostEl = document.createElement("div");
      this.hostEl.id = "msYtPlayerMount";
      this.hostEl.className = "ms-embed-frame-wrap";
      this._resetInnerTarget();
      container.appendChild(this.hostEl);
      // Preload official YouTube IFrame API quietly so Play clicks initialize synchronously
      setTimeout(() => {
        this._loadOfficialApi().catch(() => null);
      }, 80);
    }

    _resetInnerTarget() {
      if (!this.hostEl) return;
      this.hostEl.innerHTML = "";
      const inner = document.createElement("div");
      inner.id = "msYtInnerTarget";
      this.hostEl.appendChild(inner);
    }

    _destroyPlayer() {
      this._clearAutoplayCheck();
      this.ready = false;
      this._playing = false;
      this._bootTrackKey = "";
      if (this.player && typeof this.player.destroy === "function") {
        try {
          this.player.destroy();
        } catch (_) {}
      }
      this.player = null;
      this._creatingPromise = null;
      this._resetInnerTarget();
    }

    _syncLiveVideoMetadata() {
      if (!this.player || !this.ready || !this._activeTrack) return;
      try {
        const vd = typeof this.player.getVideoData === "function" ? this.player.getVideoData() : null;
        const dur = typeof this.player.getDuration === "function" ? Number(this.player.getDuration()) || 0 : 0;
        const idx = typeof this.player.getPlaylistIndex === "function" ? Number(this.player.getPlaylistIndex()) : -1;
        const list = typeof this.player.getPlaylist === "function" ? this.player.getPlaylist() : null;
        if (vd && (vd.title || vd.video_id)) {
          const curVid = vd.video_id || "";
          const countTag = Array.isArray(list) && list.length > 0 && idx >= 0 ? ` (${idx + 1}/${list.length})` : "";
          const patch = {
            title: vd.title || this._activeTrack.title,
            artist: (vd.author || this._activeTrack.artist || "YouTube") + countTag,
            thumbnail: curVid ? `https://i.ytimg.com/vi/${curVid}/hqdefault.jpg` : this._activeTrack.thumbnail,
            duration: dur > 0 ? dur : this._activeTrack.duration || 0,
            currentVideoId: curVid,
            playlistCount: Array.isArray(list) ? list.length : 0,
            playlistIndex: idx,
          };
          if (this.callbacks.onTrackInfoUpdate) {
            this.callbacks.onTrackInfoUpdate(this._activeTrack, patch);
          }
        } else if (dur > 0 && this.callbacks.onTrackInfoUpdate) {
          this.callbacks.onTrackInfoUpdate(this._activeTrack, { duration: dur });
        }
      } catch (_) {}
    }

    _scheduleAutoplayCheck(track) {
      this._clearAutoplayCheck();
      this._autoplayCheckTimer = setTimeout(() => {
        if (!this.player || !this.ready || !this._activeTrack || this._activeTrack.id !== track.id) return;
        try {
          const st = typeof this.player.getPlayerState === "function" ? this.player.getPlayerState() : -1;
          if (st === -1 || st === 5) {
            this._playing = false;
            if (track._isFallbackAttempt && this.callbacks.onRestricted) {
              const target = this._activeTrack || track;
              this._destroyPlayer();
              this.callbacks.onRestricted(target, "Alternative YouTube source did not start playback.");
              return;
            }
            if (this.callbacks.onPlaybackState) {
              this.callbacks.onPlaybackState(
                "paused",
                "Press ▶ inside the YouTube player or Play again if browser autoplay paused playback."
              );
            }
          }
        } catch (_) {}
      }, track && track._isFallbackAttempt ? 4200 : 2800);
    }

    _ensurePlayer(track, volume, muted) {
      if (this.player && this.ready) return Promise.resolve(this.player);
      if (this._creatingPromise) return this._creatingPromise;

      this._creatingPromise = this._loadOfficialApi().then((YT) => {
        if (!YT || typeof YT.Player !== "function") {
          this._creatingPromise = null;
          if (this.callbacks.onRestricted) {
            this.callbacks.onRestricted(
              track,
              "YouTube IFrame Player API could not be loaded (check internet access or ad-blocker)."
            );
          }
          return null;
        }

        if (!document.getElementById("msYtInnerTarget")) {
          this._resetInnerTarget();
        }

        return new Promise((resolve) => {
          let settled = false;
          const finishCreate = (val) => {
            if (settled) return;
            settled = true;
            clearTimeout(initFailTimer);
            if (!val) this._creatingPromise = null;
            resolve(val || null);
          };

          const isPlaylist = track.kind === "playlist";
          const vars = {
            autoplay: 1,
            controls: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            enablejsapi: 1,
          };
          if (global.location && global.location.origin && global.location.origin !== "null") {
            vars.origin = global.location.origin;
            vars.widget_referrer = global.location.href;
          }
          if (isPlaylist) {
            vars.listType = "playlist";
            vars.list = track.mediaId;
          }

          this._bootTrackKey = `${track.kind}:${track.mediaId}`;
          this._bootKind = track.kind || "video";
          this.pendingVol = { vol: volume, muted };

          const initFailTimer = setTimeout(() => {
            if (!settled && !this.ready) {
              const targetTrack = this._activeTrack || track;
              this._destroyPlayer();
              finishCreate(null);
              if (targetTrack && this.callbacks.onRestricted) {
                this.callbacks.onRestricted(
                  targetTrack,
                  "YouTube player timed out initializing. Check network or try another public YouTube link."
                );
              }
            }
          }, 10000);

          try {
            const playerOpts = {
              width: "100%",
              height: "100%",
              playerVars: vars,
              events: {
                onReady: () => {
                  clearTimeout(initFailTimer);
                  this.ready = true;
                  this._creatingPromise = null;
                  this.setVolume(this.pendingVol.vol, this.pendingVol.muted);
                  if (this.pendingTrack) {
                    const pt = this.pendingTrack;
                    this.pendingTrack = null;
                    const ptKey = `${pt.kind}:${pt.mediaId}`;
                    if (ptKey === this._bootTrackKey) {
                      try {
                        this.player.playVideo();
                      } catch (_) {}
                      this._scheduleAutoplayCheck(pt);
                    } else {
                      this._cueOrPlay(pt, pt._startSec || 0);
                    }
                  } else if (!this._activeTrack) {
                    try { this.player.stopVideo(); } catch (_) {}
                  }
                  finishCreate(this.player);
                },
                onStateChange: (ev) => {
                  if (!this._activeTrack) return;
                  const state = ev.data;
                  if (state === YT.PlayerState.PLAYING) {
                    this._clearAutoplayCheck();
                    this._playing = true;
                    this._playlistErrorSkips = 0;
                    this._syncLiveVideoMetadata();
                    if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("playing");
                    else if (this.callbacks.onStateChange) this.callbacks.onStateChange(true);
                  } else if (state === YT.PlayerState.PAUSED) {
                    this._clearAutoplayCheck();
                    this._playing = false;
                    if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("paused");
                    else if (this.callbacks.onStateChange) this.callbacks.onStateChange(false);
                  } else if (state === YT.PlayerState.BUFFERING) {
                    this._clearAutoplayCheck();
                    if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");
                  } else if (state === YT.PlayerState.CUED) {
                    this._playing = false;
                    this._syncLiveVideoMetadata();
                    if (this._pendingForcePlay && this.player && typeof this.player.playVideo === "function") {
                      this._pendingForcePlay = false;
                      try {
                        this.player.playVideo();
                        if (this._activeTrack && this._activeTrack._isFallbackAttempt) {
                          this._scheduleAutoplayCheck(this._activeTrack);
                        }
                        return;
                      } catch (_) {}
                    }
                    if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("paused");
                  } else if (state === YT.PlayerState.ENDED) {
                    this._clearAutoplayCheck();
                    const cur = this._activeTrack;
                    if (cur && cur.kind === "playlist") {
                      let list = null;
                      let idx = -1;
                      try {
                        list = typeof this.player.getPlaylist === "function" ? this.player.getPlaylist() : null;
                        idx = typeof this.player.getPlaylistIndex === "function" ? Number(this.player.getPlaylistIndex()) : -1;
                      } catch (_) {}
                      // YouTube advances internal playlist items automatically until last index
                      if (Array.isArray(list) && list.length > 1 && idx >= 0 && idx < list.length - 1) {
                        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");
                        return;
                      }
                    }
                    this._playing = false;
                    if (this.callbacks.onEnded) this.callbacks.onEnded();
                  }
                },
                onError: (ev) => {
                  clearTimeout(initFailTimer);
                  this._clearAutoplayCheck();
                  this._playing = false;
                  const active = this._activeTrack || track;
                  // Auto-skip unavailable/restricted videos inside an embedded YouTube playlist cleanly
                  if (active && active.kind === "playlist" && this.player) {
                    try {
                      const pl = typeof this.player.getPlaylist === "function" ? this.player.getPlaylist() : null;
                      const curIdx = typeof this.player.getPlaylistIndex === "function" ? Number(this.player.getPlaylistIndex()) : 0;
                      if (Array.isArray(pl) && pl.length > 1 && this._playlistErrorSkips < Math.min(10, pl.length - 1)) {
                        this._playlistErrorSkips += 1;
                        const nextIdx = (Math.max(0, curIdx) + 1) % pl.length;
                        if (this.callbacks.onAutoSkip) {
                          this.callbacks.onAutoSkip(`Skipped restricted item (${this._playlistErrorSkips}) in playlist...`);
                        }
                        if (typeof this.player.playVideoAt === "function") {
                          this.player.playVideoAt(nextIdx);
                        } else if (typeof this.player.nextVideo === "function") {
                          this.player.nextVideo();
                        }
                        return;
                      }
                    } catch (_) {}
                  }
                    if (!this._activeTrack && this.ready) return;
                    const activeForError = this._activeTrack || track;
                    const reasons = {
                      2: "Invalid YouTube video or playlist ID.",
                      5: "YouTube HTML5 player encountered a rendering error.",
                      100: "Video or playlist was removed or marked private on YouTube.",
                      101: "Video is restricted from embedded or regional playback on YouTube.",
                      150: "Video is restricted from embedded or regional playback on YouTube.",
                    };
                    const msg = reasons[ev.data] || `YouTube playback error (code ${ev.data}).`;
                    if (!this.ready || !activeForError || activeForError.kind !== "playlist") {
                      this._destroyPlayer();
                      finishCreate(null);
                    }
                    if (activeForError && this.callbacks.onRestricted) {
                      this.callbacks.onRestricted(activeForError, msg);
                    }
                },
              },
            };
            if (!isPlaylist) {
              playerOpts.videoId = track.mediaId;
            }
            this.player = new YT.Player("msYtInnerTarget", playerOpts);
          } catch (err) {
            this._destroyPlayer();
            finishCreate(null);
            if (this.callbacks.onRestricted) {
              this.callbacks.onRestricted(track, err.message || "Could not initialize YouTube player.");
            }
          }
        });
      });

      return this._creatingPromise;
    }

    _cueOrPlay(track, startSec) {
      if (!this.player || !this.ready) return;
      this._activeTrack = track;
      this._pendingForcePlay = true;
      try {
        if (track.kind === "playlist") {
          this.player.loadPlaylist({ list: track.mediaId, listType: "playlist", index: 0, startSeconds: startSec || 0 });
        } else {
          this.player.loadVideoById({ videoId: track.mediaId, startSeconds: startSec || 0 });
        }
        if (typeof this.player.playVideo === "function") {
          this.player.playVideo();
        }
        this._scheduleAutoplayCheck(track);
      } catch (err) {
        if (this.callbacks.onRestricted) {
          this.callbacks.onRestricted(track, err.message || "Failed to load YouTube stream.");
        }
      }
    }

    async play(track, startSec = 0, opts = {}) {
      this._activeTrack = track;
      this._loadedTrackId = track.id;
      this._pendingForcePlay = true;
      this._playlistErrorSkips = 0;
      this.pendingVol = { vol: opts.volume ?? 0.72, muted: Boolean(opts.muted) };
      if (this.hostEl) this.hostEl.classList.add("active");
      if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");
      // Recreate YT.Player when loading a playlist or switching between video <-> playlist
      // so YouTube IFrame API switches cleanly instead of keeping the previous embed.
      if (this.player && (track.kind === "playlist" || this._bootKind !== (track.kind || "video"))) {
        this._destroyPlayer();
      }
      if (!this.player || !this.ready) {
        this.pendingTrack = { ...track, _startSec: startSec };
        await this._ensurePlayer(track, this.pendingVol.vol, this.pendingVol.muted);
        return;
      }
      this._cueOrPlay(track, startSec);
      this.setVolume(this.pendingVol.vol, this.pendingVol.muted);
    }

    hasInternalPlaylist() {
      if (!this.player || !this.ready || !this._activeTrack || this._activeTrack.kind !== "playlist") return false;
      try {
        const list = typeof this.player.getPlaylist === "function" ? this.player.getPlaylist() : null;
        return Array.isArray(list) && list.length > 1;
      } catch (_) {
        return false;
      }
    }

    nextInPlaylist() {
      if (!this.hasInternalPlaylist()) return false;
      try {
        const list = this.player.getPlaylist();
        const idx = Number(this.player.getPlaylistIndex());
        if (idx >= list.length - 1) {
          this.player.playVideoAt(0);
        } else {
          this.player.nextVideo();
        }
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");
        return true;
      } catch (_) {
        return false;
      }
    }

    prevInPlaylist() {
      if (!this.hasInternalPlaylist()) return false;
      try {
        const idx = Number(this.player.getPlaylistIndex());
        const list = this.player.getPlaylist();
        if (idx <= 0) {
          this.player.playVideoAt(list.length - 1);
        } else {
          this.player.previousVideo();
        }
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");
        return true;
      } catch (_) {
        return false;
      }
    }

    pause() {
      this._clearAutoplayCheck();
      this._playing = false;
      if (this.player && this.ready && typeof this.player.pauseVideo === "function") {
        this.player.pauseVideo();
      }
    }

    resume() {
      if (this.player && this.ready && typeof this.player.playVideo === "function") {
        this._pendingForcePlay = true;
        this.player.playVideo();
        if (this._activeTrack) this._scheduleAutoplayCheck(this._activeTrack);
      }
    }

    stop() {
      this._clearAutoplayCheck();
      this._playing = false;
      this.pendingTrack = null;
      this._activeTrack = null;
      if (this.hostEl) this.hostEl.classList.remove("active");
      if (this.player && this.ready && typeof this.player.stopVideo === "function") {
        try {
          this.player.stopVideo();
        } catch (_) {}
      }
    }

    seek(sec) {
      if (this.player && this.ready && typeof this.player.seekTo === "function") {
        this.player.seekTo(sec, true);
      }
    }

    getLoadedTrackId() {
      return this._loadedTrackId || null;
    }

    setVolume(vol, muted) {
      this.pendingVol = { vol, muted };
      if (!this.player || !this.ready) return;
      try {
        if (muted) {
          this.player.mute();
        } else {
          this.player.unMute();
          this.player.setVolume(Math.round(Math.max(0, Math.min(1, vol)) * 100));
        }
      } catch (_) {}
    }

    fadeTo(fromVol, toVol, durationMs, muted, onDone) {
      this._cancelFade();
      if (muted || durationMs <= 0) {
        this.setVolume(toVol, muted);
        if (onDone) onDone();
        return;
      }
      const start = performance.now();
      this.setVolume(fromVol, false);
      const step = (now) => {
        const u = Math.min(1, (now - start) / durationMs);
        const eased = u * u * (3 - 2 * u);
        this.setVolume(fromVol + (toVol - fromVol) * eased, false);
        if (u < 1) {
          this._fadeRaf = requestAnimationFrame(step);
        } else {
          this._fadeRaf = null;
          if (onDone) onDone();
        }
      };
      this._fadeRaf = requestAnimationFrame(step);
    }

    _cancelFade() {
      if (this._fadeRaf) {
        cancelAnimationFrame(this._fadeRaf);
        this._fadeRaf = null;
      }
    }

    getState() {
      if (!this.player || !this.ready) {
        return { currentTime: 0, duration: 0, playing: this._playing, supportsSeek: true, supportsVolume: true };
      }
      try {
        return {
          currentTime: Number(this.player.getCurrentTime()) || 0,
          duration: Number(this.player.getDuration()) || 0,
          playing: this._playing,
          supportsSeek: true,
          supportsVolume: true,
        };
      } catch (_) {
        return { currentTime: 0, duration: 0, playing: this._playing, supportsSeek: true, supportsVolume: true };
      }
    }
  }

  /**
   * Official Spotify Track, Album & Playlist Embed Adapter
   */
  class SpotifySourceAdapter extends BaseSourceAdapter {
    constructor() {
      super("spotify", "Spotify Embed");
      this.hostEl = null;
      this.callbacks = {};
      this.controller = null;
      this.controllerHeight = "";
      this.apiReady = false;
      this._apiPromise = null;
      this._playing = false;
      this._pos = 0;
      this._dur = 0;
      this._currentUri = "";
      this._activeTrack = null;
      this._loadedTrackId = null;
    }

    canHandleUrl(url) {
      return /(open\.spotify\.com|spotify:(track|album|playlist):)/i.test(url || "");
    }

    _loadSpotifyIframeApi() {
      if (this._apiPromise) return this._apiPromise;
      this._apiPromise = new Promise((resolve) => {
        if (global.SpotifyIframeApi) {
          resolve(global.SpotifyIframeApi);
          return;
        }
        const prev = global.onSpotifyIframeApiReady;
        global.onSpotifyIframeApiReady = (IFrameAPI) => {
          global.SpotifyIframeApi = IFrameAPI;
          if (typeof prev === "function") prev(IFrameAPI);
          resolve(IFrameAPI);
        };
        if (!document.querySelector('script[src*="open.spotify.com/embed/iframe-api/v1"]')) {
          const s = document.createElement("script");
          s.src = "https://open.spotify.com/embed/iframe-api/v1";
          s.async = true;
          s.onerror = () => resolve(null);
          document.head.appendChild(s);
        }
        setTimeout(() => resolve(global.SpotifyIframeApi || null), 3500);
      });
      return this._apiPromise;
    }

    mount(container, callbacks) {
      this.callbacks = callbacks || {};
      this.hostEl = document.createElement("div");
      this.hostEl.id = "msSpotifyHost";
      this.hostEl.className = "ms-embed-frame-wrap ms-spotify-wrap";
      const target = document.createElement("div");
      target.id = "msSpotifyTarget";
      this.hostEl.appendChild(target);
      container.appendChild(this.hostEl);
    }

    getLoadedTrackId() {
      return this._loadedTrackId || null;
    }

    async play(track) {
      if (!this.hostEl) return;
      this._activeTrack = track;
      this._loadedTrackId = track.id;
      this.hostEl.classList.add("active");
      const kind = track.kind || "track";
      const desiredHeight = kind === "track" ? "152" : "352";
      const uri = `spotify:${kind}:${track.mediaId}`;
      this._currentUri = uri;
      this._pos = 0;
      this._dur = Number(track.duration) || 0;
      if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");

      const IFrameAPI = await this._loadSpotifyIframeApi();
      if (this._activeTrack !== track) return;
      if (IFrameAPI && typeof IFrameAPI.createController === "function") {
        if (this.controller && this.controllerHeight === desiredHeight) {
          try {
            this.controller.loadUri(uri);
            this.controller.play();
            if (this.callbacks.onPlaybackState) {
              this.callbacks.onPlaybackState(
                "paused",
                "Spotify Embed loaded. Click ▶ inside the player (logged-in Spotify plays full tracks; guests get previews)."
              );
            }
            return;
          } catch (_) {}
        }
        const target = document.getElementById("msSpotifyTarget");
        if (target) {
          target.innerHTML = "";
          this.controller = null;
          this.controllerHeight = desiredHeight;
          IFrameAPI.createController(
            target,
            {
              uri,
              width: "100%",
              height: desiredHeight,
            },
            (EmbedController) => {
              this.controller = EmbedController;
              this.apiReady = true;
              EmbedController.addListener("playback_update", (e) => {
                if (!this._activeTrack) return;
                const d = e && e.data ? e.data : {};
                this._playing = !d.isPaused;
                this._pos = (Number(d.position) || 0) / 1000;
                const durSec = (Number(d.duration) || 0) / 1000;
                if (durSec > 0) {
                  this._dur = durSec;
                  if (this._activeTrack.duration !== durSec) {
                    this._activeTrack.duration = durSec;
                    if (this.callbacks.onMetadata) this.callbacks.onMetadata(this._activeTrack);
                  }
                }
                if (this.callbacks.onPlaybackState) {
                  this.callbacks.onPlaybackState(this._playing ? "playing" : "paused");
                } else if (this.callbacks.onStateChange) {
                  this.callbacks.onStateChange(this._playing);
                }
              });
              try {
                EmbedController.play();
              } catch (_) {}
              if (this.callbacks.onPlaybackState) {
                this.callbacks.onPlaybackState(
                  this._playing ? "playing" : "paused",
                  "Spotify Embed ready — click ▶ inside the Spotify frame if preview or account login is required."
                );
              }
            }
          );
          return;
        }
      }

      // Permitted official Spotify Embed iframe fallback (handles auth/regional UI natively)
      const target = document.getElementById("msSpotifyTarget");
      if (target) {
        const embedUrl = track.embedUrl || `https://open.spotify.com/embed/${kind}/${track.mediaId}?utm_source=generator&theme=0`;
        target.innerHTML = `<iframe class="ms-spotify-iframe" src="${escapeHtml(embedUrl)}" width="100%" height="${desiredHeight}" frameBorder="0" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>`;
      }
      this._playing = false;
      if (this.callbacks.onPlaybackState) {
        this.callbacks.onPlaybackState(
          "paused",
          "Spotify Embed ready — click ▶ inside the embedded Spotify player (browser restricts remote autoplay without Spotify login)."
        );
      }
    }

    pause() {
      this._playing = false;
      if (this.controller && typeof this.controller.pause === "function") {
        try {
          this.controller.pause();
        } catch (_) {}
      }
    }

    resume() {
      if (this.controller && typeof this.controller.play === "function") {
        try {
          this.controller.play();
        } catch (_) {}
      }
    }

    stop() {
      this._playing = false;
      this._activeTrack = null;
      this._pos = 0;
      this._dur = 0;
      if (this.controller && typeof this.controller.pause === "function") {
        try {
          this.controller.pause();
        } catch (_) {}
      }
      if (this.hostEl) this.hostEl.classList.remove("active");
    }

    seek(sec) {
      this._pos = Math.max(0, Number(sec) || 0);
      if (this.controller && typeof this.controller.seek === "function") {
        try {
          this.controller.seek(Math.floor(sec));
        } catch (_) {}
      }
    }

    getState() {
      return {
        currentTime: this._pos,
        duration: this._dur,
        playing: this._playing,
        supportsSeek: Boolean(this.controller),
        supportsVolume: false,
      };
    }
  }

  /**
   * SoundCloud Widget Adapter (Official SoundCloud Widget IFrame API)
   */
  class SoundCloudSourceAdapter extends BaseSourceAdapter {
    constructor() {
      super("soundcloud", "SoundCloud Widget");
      this.hostEl = null;
      this.iframe = null;
      this.widget = null;
      this.callbacks = {};
      this._loadedTrackId = null;
      this._activeTrack = null;
      this._playing = false;
      this._pos = 0;
      this._dur = 0;
      this._volume = 0.72;
      this._muted = false;
    }

    canHandleUrl(url) {
      return /https?:\/\/(www\.|m\.|on\.)?soundcloud\.com\/.+/i.test(url || "");
    }

    _ensureWidgetAPI() {
      if (global.SC && global.SC.Widget) return Promise.resolve(global.SC.Widget);
      if (this._apiPromise) return this._apiPromise;
      this._apiPromise = new Promise((resolve) => {
        let done = false;
        const finish = (val) => {
          if (done) return;
          done = true;
          resolve(val);
        };
        const existing = document.querySelector('script[src*="w.soundcloud.com/player/api.js"]');
        if (existing) {
          const t = setInterval(() => {
            if (global.SC && global.SC.Widget) {
              clearInterval(t);
              finish(global.SC.Widget);
            }
          }, 80);
          setTimeout(() => { clearInterval(t); finish(null); }, 4000);
          return;
        }
        const s = document.createElement("script");
        s.src = "https://w.soundcloud.com/player/api.js";
        s.async = true;
        s.onload = () => finish(global.SC && global.SC.Widget ? global.SC.Widget : null);
        s.onerror = () => finish(null);
        document.head.appendChild(s);
        setTimeout(() => finish(global.SC && global.SC.Widget ? global.SC.Widget : null), 4500);
      });
      return this._apiPromise;
    }

    mount(container, callbacks) {
      this.callbacks = callbacks || {};
      let host = document.getElementById("msScHost");
      if (!host && container) {
        host = document.createElement("div");
        host.id = "msScHost";
        host.className = "ms-embed-frame-wrap ms-sc-wrap";
        host.style.display = "none";
        container.appendChild(host);
      }
      this.hostEl = host;
    }

    async play(track, _startSec = 0, opts = {}) {
      this._activeTrack = track;
      this._loadedTrackId = track.id;
      this._pos = 0;
      this._dur = Number(track.duration) || 0;
      this._volume = opts.volume ?? this._volume ?? 0.72;
      this._muted = Boolean(opts.muted);
      if (!this.hostEl) return;

      this.hostEl.style.display = "block";
      const targetUrl = track.externalUrl || track.mediaId || "";
      const embedSrc =
        track.embedUrl ||
        `https://w.soundcloud.com/player/?url=${encodeURIComponent(targetUrl)}&color=%238d74ff&auto_play=true&hide_related=true&show_comments=false&show_user=true&show_reposts=false&show_teaser=false&visual=true`;

      if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");

      this.hostEl.innerHTML = "";
      const iframe = document.createElement("iframe");
      iframe.className = "ms-sc-iframe";
      iframe.allow = "autoplay; encrypted-media";
      iframe.title = track.title || "SoundCloud Player";
      iframe.src = embedSrc;
      this.hostEl.appendChild(iframe);
      this.iframe = iframe;
      this.widget = null;

      const SCWidget = await this._ensureWidgetAPI();
      if (this.iframe !== iframe) return;

      if (!SCWidget) {
        this._playing = false;
        if (this.callbacks.onPlaybackState) {
          this.callbacks.onPlaybackState("paused", "SoundCloud Widget loaded — click ▶ inside the player to start playback.");
        }
        return;
      }

      try {
        const w = SCWidget(iframe);
        this.widget = w;
        const Events = SCWidget.Events || {};

        w.bind(Events.READY || "ready", () => {
          if (this.widget !== w) return;
          try {
            w.setVolume(this._muted ? 0 : Math.round(this._volume * 100));
            w.getDuration((ms) => {
              if (Number.isFinite(ms) && ms > 0) this._dur = ms / 1000;
            });
            w.getCurrentSound((snd) => {
              if (snd && this._activeTrack && this.callbacks.onTrackInfoUpdate) {
                this.callbacks.onTrackInfoUpdate(this._activeTrack, {
                  title: snd.title || this._activeTrack.title,
                  artist: (snd.user && snd.user.username) || this._activeTrack.artist,
                  thumbnail: snd.artwork_url ? snd.artwork_url.replace("-large", "-t500x500") : this._activeTrack.thumbnail,
                  duration: snd.duration ? snd.duration / 1000 : this._dur,
                });
              }
            });
            w.play();
          } catch (_) {}
        });

        w.bind(Events.PLAY || "play", () => {
          if (this.widget !== w) return;
          this._playing = true;
          try {
            w.getDuration((ms) => {
              if (Number.isFinite(ms) && ms > 0) this._dur = ms / 1000;
            });
          } catch (_) {}
          if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("playing");
        });

        w.bind(Events.PAUSE || "pause", () => {
          if (this.widget !== w) return;
          this._playing = false;
          if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("paused");
        });

        w.bind(Events.FINISH || "finish", () => {
          if (this.widget !== w) return;
          this._playing = false;
          if (this.callbacks.onEnded) this.callbacks.onEnded();
        });

        w.bind(Events.PLAY_PROGRESS || "playProgress", (ev) => {
          if (this.widget !== w || !ev) return;
          if (Number.isFinite(ev.currentPosition)) this._pos = ev.currentPosition / 1000;
        });

        w.bind(Events.ERROR || "error", () => {
          if (this.widget !== w) return;
          this._playing = false;
          if (this._activeTrack && this.callbacks.onRestricted) {
            this.callbacks.onRestricted(this._activeTrack, "SoundCloud track could not be streamed inside the embed.");
          }
        });
      } catch (_) {
        this._playing = false;
        if (this.callbacks.onPlaybackState) {
          this.callbacks.onPlaybackState("paused", "SoundCloud embed ready — click ▶ inside the player to start playback.");
        }
      }
    }

    pause() {
      this._playing = false;
      if (this.widget && typeof this.widget.pause === "function") {
        try { this.widget.pause(); } catch (_) {}
      }
    }

    resume() {
      if (this.widget && typeof this.widget.play === "function") {
        try { this.widget.play(); return; } catch (_) {}
      }
      if (this._activeTrack) this.play(this._activeTrack);
    }

    stop() {
      this._playing = false;
      this._activeTrack = null;
      this._pos = 0;
      this._dur = 0;
      this.widget = null;
      this.iframe = null;
      if (this.hostEl) {
        this.hostEl.innerHTML = "";
        this.hostEl.style.display = "none";
      }
    }

    seek(sec) {
      this._pos = Math.max(0, Number(sec) || 0);
      if (this.widget && typeof this.widget.seekTo === "function") {
        try { this.widget.seekTo(this._pos * 1000); } catch (_) {}
      }
    }

    setVolume(vol, muted = false) {
      this._volume = vol;
      this._muted = Boolean(muted);
      if (this.widget && typeof this.widget.setVolume === "function") {
        try { this.widget.setVolume(this._muted ? 0 : Math.round(vol * 100)); } catch (_) {}
      }
    }

    getLoadedTrackId() {
      return this._loadedTrackId || null;
    }

    getState() {
      return {
        currentTime: this._pos,
        duration: this._dur,
        playing: this._playing,
        supportsSeek: Boolean(this.widget),
        supportsVolume: Boolean(this.widget),
      };
    }
  }

  /**
   * Direct Public Audio Stream & Local Audio Adapter (MP3, WAV, OGG, M4A, AAC, FLAC, WEBM, Blob)
   * Uses corsAudio (+ Web Audio FFT) for same-origin, local uploads, and CORS-enabled official previews,
   * with automatic clean plainAudio fallback for third-party MP3/WAV/OGG streams.
   */
  class DirectAudioAdapter extends BaseSourceAdapter {
    constructor(audioEngine = null) {
      super("direct", "Direct Audio Stream");
      this.audioEngine = audioEngine;
      this.plainAudio = document.createElement("audio");
      this.plainAudio.preload = "metadata";
      this.corsAudio = document.createElement("audio");
      this.corsAudio.preload = "metadata";
      this.audio = this.plainAudio;
      this.callbacks = {};
      this._activeTrack = null;
      this._loadedTrackId = null;
      this._playing = false;
      this._corsFallbackTried = false;
      this._corsCache = new Map();
    }

    canHandleUrl(url) {
      return /^(https?:\/\/.+\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)(\?.*)?|blob:.+|data:audio\/.+)$/i.test(url || "");
    }

    _wireAudioEvents(el) {
      el.addEventListener("loadstart", () => {
        if (el !== this.audio || (!el.paused && el.readyState >= 3)) return;
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");
      });
      el.addEventListener("waiting", () => {
        if (el !== this.audio || el.paused) return;
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");
      });
      el.addEventListener("canplay", () => {
        if (el !== this.audio || el.paused || el.ended || el.currentTime <= 0) return;
        this._playing = true;
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("playing");
      });
      el.addEventListener("canplaythrough", () => {
        if (el !== this.audio || el.paused || el.ended) return;
        this._playing = true;
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("playing");
      });
      el.addEventListener("seeked", () => {
        if (el !== this.audio || el.paused || el.ended) return;
        this._playing = true;
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("playing");
      });
      el.addEventListener("loadedmetadata", () => {
        if (el !== this.audio) return;
        if (this._activeTrack && Number.isFinite(el.duration) && el.duration > 0) {
          this._activeTrack.duration = el.duration;
          if (this.callbacks.onMetadata) this.callbacks.onMetadata(this._activeTrack);
        }
      });
      el.addEventListener("playing", () => {
        if (el !== this.audio) return;
        this._playing = true;
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("playing");
        else if (this.callbacks.onStateChange) this.callbacks.onStateChange(true);
      });
      el.addEventListener("timeupdate", () => {
        if (el !== this.audio || el.paused || el.ended) return;
        if (!this._playing && el.readyState >= 2 && el.currentTime > 0) {
          this._playing = true;
          if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("playing");
        }
      });
      el.addEventListener("pause", () => {
        if (el !== this.audio) return;
        this._playing = false;
        if (el.ended) return;
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("paused");
        else if (this.callbacks.onStateChange) this.callbacks.onStateChange(false);
      });
      el.addEventListener("ended", () => {
        if (el !== this.audio) return;
        this._playing = false;
        if (this.callbacks.onEnded) this.callbacks.onEnded();
      });
      el.addEventListener("error", () => {
        if (el !== this.audio) return;
        this._playing = false;
        const streamUrl = this._activeTrack && (this._activeTrack.embedUrl || this._activeTrack.externalUrl || this._activeTrack.mediaId);
        if (
          el === this.corsAudio &&
          this._activeTrack &&
          streamUrl &&
          !this._isSameOriginUrl(streamUrl) &&
          !this._corsFallbackTried
        ) {
          this._corsFallbackTried = true;
          this.play(this._activeTrack, 0, { forcePlain: true });
          return;
        }
        if (!this._activeTrack) return;
        const code = el.error ? el.error.code : 0;
        const extHit = String(streamUrl || "").match(/\.(flac|ogg|aac|m4a|opus|webm|wav|mp3)(\?.*)?$/i);
        const fmtHint = extHit ? extHit[1].toUpperCase() : "audio";
        const msgMap = {
          1: "Audio loading was aborted.",
          2: "Network error while streaming audio URL.",
          3: "Audio stream decoding failed or file is corrupted.",
          4: `Browser could not decode ${fmtHint} stream or URL returned HTTP 403/404.`,
        };
        const msg = msgMap[code] || "Direct audio stream failed to load or format is unsupported.";
        if (this._activeTrack && this.callbacks.onRestricted) {
          this.callbacks.onRestricted(this._activeTrack, msg);
        }
      });
    }

    mount(_container, callbacks) {
      this.callbacks = callbacks || {};
      this._wireAudioEvents(this.plainAudio);
      this._wireAudioEvents(this.corsAudio);
    }

    _isSameOriginUrl(url) {
      try {
        if (url.startsWith("blob:") || url.startsWith("data:") || url.startsWith("/")) return true;
        return new URL(url, global.location.href).origin === global.location.origin;
      } catch (_) {
        return false;
      }
    }

    async play(track, startSec = 0, opts = {}) {
      this._activeTrack = track;
      const streamUrl = track.embedUrl || track.externalUrl || track.mediaId;
      const sameOrigin = this._isSameOriginUrl(streamUrl);
      if (!opts.forcePlain) this._corsFallbackTried = false;

      if (this.audioEngine) {
        this.audioEngine.resumeContext();
      }

      // Same-origin, blob:, data:, or cached/detected CORS-enabled streams use corsAudio (+ live Web Audio FFT);
      // non-CORS streams use plainAudio without preflight errors.
      let corsAllowed = sameOrigin || Boolean(track.corsLiveFft);
      if (!opts.forcePlain && !corsAllowed && this.audioEngine && /^https?:\/\//i.test(streamUrl)) {
        if (this._corsCache.has(streamUrl)) {
          corsAllowed = Boolean(this._corsCache.get(streamUrl));
        } else {
          try {
            corsAllowed = await this.audioEngine.prepareDirectAudioElement(this.corsAudio, streamUrl);
          } catch (_) {
            corsAllowed = false;
          }
          if (this._corsCache.size > 80) this._corsCache.clear();
          this._corsCache.set(streamUrl, corsAllowed);
        }
      }
      const useCors = !opts.forcePlain && corsAllowed && Boolean(this.audioEngine);
      const nextEl = useCors ? this.corsAudio : this.plainAudio;
      const prevEl = nextEl === this.corsAudio ? this.plainAudio : this.corsAudio;
      prevEl.pause();
      if (nextEl === this.corsAudio && this.audioEngine) {
        if (streamUrl.startsWith("blob:") || streamUrl.startsWith("data:")) {
          this.corsAudio.removeAttribute("crossorigin");
        } else {
          this.corsAudio.crossOrigin = "anonymous";
        }
        this.audioEngine.corsSupported = this.audioEngine._ensureGraphForAudio(this.corsAudio);
        this.audioEngine.resumeContext();
      } else if (this.audioEngine) {
        this.audioEngine.corsSupported = false;
      }
      this.audio = nextEl;

      if (this.audio.dataset.trackId !== track.id || this.audio.src !== streamUrl) {
        this.audio.dataset.trackId = track.id;
        this._loadedTrackId = track.id;
        this.audio.src = streamUrl;
      }

      this._cancelFade();
      this.setVolume(opts.volume ?? 0.72, Boolean(opts.muted));
      if (startSec > 0 && Number.isFinite(startSec)) {
        try {
          this.audio.currentTime = startSec;
        } catch (_) {}
      }

      if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");
      try {
        await this.audio.play();
        this._playing = true;
        if (!this.audio.paused && !this.audio.ended && this.callbacks.onPlaybackState) {
          this.callbacks.onPlaybackState("playing");
        }
      } catch (err) {
        this._playing = false;
        if (err && err.name === "NotAllowedError") {
          if (this.callbacks.onPlaybackState) {
            this.callbacks.onPlaybackState("paused", "Browser blocked autoplay — click ▶ Play to start the audio.");
          }
          return;
        }
        if (
          this.audio === this.corsAudio &&
          !sameOrigin &&
          !this._corsFallbackTried
        ) {
          this._corsFallbackTried = true;
          return this.play(track, startSec, { ...opts, forcePlain: true });
        }
        if (this.callbacks.onRestricted) {
          this.callbacks.onRestricted(
            track,
            err && err.message ? err.message : "Could not play direct audio stream."
          );
        }
      }
    }

    pause() {
      this._cancelFade();
      this._playing = false;
      this.audio.pause();
    }

    resume() {
      this._cancelFade();
      if (this.audioEngine) this.audioEngine.resumeContext();
      this.audio.play().catch((err) => {
        if (err && err.name === "NotAllowedError" && this.callbacks.onPlaybackState) {
          this.callbacks.onPlaybackState("paused", "Browser blocked playback — click ▶ Play to start.");
        }
      });
    }

    stop() {
      this._cancelFade();
      this._playing = false;
      this._activeTrack = null;
      this.plainAudio.pause();
      this.corsAudio.pause();
      try {
        this.audio.currentTime = 0;
      } catch (_) {}
    }

    getLoadedTrackId() {
      return this._loadedTrackId || null;
    }

    _cancelFade() {
      if (this._fadeRaf) {
        cancelAnimationFrame(this._fadeRaf);
        this._fadeRaf = null;
      }
    }

    fadeTo(fromVol, toVol, durationMs, muted, onDone) {
      this._cancelFade();
      if (muted || durationMs <= 0) {
        this.setVolume(toVol, muted);
        if (onDone) onDone();
        return;
      }
      const start = performance.now();
      this.setVolume(fromVol, false);
      const step = (now) => {
        const u = Math.min(1, (now - start) / durationMs);
        const eased = u * u * (3 - 2 * u);
        this.setVolume(fromVol + (toVol - fromVol) * eased, false);
        if (u < 1) {
          this._fadeRaf = requestAnimationFrame(step);
        } else {
          this._fadeRaf = null;
          if (onDone) onDone();
        }
      };
      this._fadeRaf = requestAnimationFrame(step);
    }

    seek(sec) {
      if (this.audio.src) {
        try {
          this.audio.currentTime = sec;
        } catch (_) {}
      }
    }

    setVolume(vol, muted) {
      const clamped = Math.max(0, Math.min(1, Number(vol)));
      this.plainAudio.volume = clamped;
      this.plainAudio.muted = Boolean(muted);
      this.corsAudio.volume = clamped;
      this.corsAudio.muted = Boolean(muted);
    }

    getState() {
      return {
        currentTime: Number(this.audio.currentTime) || 0,
        duration: Number.isFinite(this.audio.duration) ? this.audio.duration : 0,
        playing: this._playing,
        supportsSeek: true,
        supportsVolume: true,
      };
    }
  }

  /**
   * Registry pattern so future external streaming providers plug in cleanly.
   */
  class SourceAdapterRegistry {
    constructor() {
      this.adapters = new Map();
    }
    register(adapter) {
      this.adapters.set(adapter.id, adapter);
    }
    get(providerId) {
      return this.adapters.get(providerId) || null;
    }
    list() {
      return Array.from(this.adapters.values());
    }
  }

  /* ==========================================================================
     Main MusicStudio Controller
     ========================================================================== */

  class MusicStudio {
    constructor(options = {}) {
      this.options = options || {};
      this.onStatus = typeof options.onStatus === "function" ? options.onStatus : () => {};
      this.onSpaceConfigChange = typeof options.onSpaceConfigChange === "function" ? options.onSpaceConfigChange : null;
      this.onMagicModeChange = typeof options.onMagicModeChange === "function" ? options.onMagicModeChange : null;

      const saved = this._loadState();
      this.trackRefs = saved.trackRefs && typeof saved.trackRefs === "object" ? saved.trackRefs : {};
      this.playlists = Array.isArray(saved.playlists) && saved.playlists.length > 0
        ? saved.playlists
        : [{ id: "pl_default", name: "Midnight Mix", trackIds: [] }];
      this.activePlaylistId = saved.activePlaylistId || this.playlists[0].id;
      if (!this.playlists.some((p) => p.id === this.activePlaylistId)) {
        this.activePlaylistId = this.playlists[0].id;
      }
      this.favorites = new Set(Array.isArray(saved.favorites) ? saved.favorites : []);
      this.recentIds = Array.isArray(saved.recentIds) ? saved.recentIds : [];

      this.volume = Number.isFinite(saved.volume) ? Math.max(0, Math.min(1, saved.volume)) : 0.72;
      this.muted = Boolean(saved.muted);
      this.shuffle = Boolean(saved.shuffle);
      this.repeatMode = ["off", "all", "one"].includes(saved.repeatMode) ? saved.repeatMode : "all";
      this.selectedMood = typeof saved.selectedMood === "string" ? saved.selectedMood : "";
      this.introMusicConfig = {
        ...DEFAULT_INTRO_MUSIC_CONFIG,
        ...(saved.introMusicConfig && typeof saved.introMusicConfig === "object" ? saved.introMusicConfig : {}),
      };
      this.settingsPanelOpen = false;
      this.userHasInteracted = false;
      this._pendingIntroMusic = false;
      this._fadeOutLock = false;

      const defaultSpace = global.SpaceEnvironmentRenderer
        ? global.SpaceEnvironmentRenderer.DEFAULT_CONFIG
        : {
            environment: "galaxy",
            planetSize: 1.15,
            planetPosition: "edge",
            bgBrightness: 1.0,
            starDensity: 1.0,
            particleDensity: 1.0,
            rotationSpeed: 1.0,
            nebulaIntensity: 1.0,
            glowIntensity: 1.0,
          };
      this.spaceConfig = {
        ...defaultSpace,
        ...(saved.spaceConfig && typeof saved.spaceConfig === "object" ? saved.spaceConfig : {}),
      };
      this.spacePanelOpen = false;
      this.spaceRenderer = null;
      this.magicMode = false;
      this.magicCanvas = null;
      this._magicLastPtr = null;

      const defaultViz = global.AudioVisualizerEngine
        ? global.AudioVisualizerEngine.DEFAULT_VIZ_CONFIG
        : {};
      this.vizConfig = {};
      const savedViz = saved.vizConfig && typeof saved.vizConfig === "object" ? saved.vizConfig : {};
      for (const [k, defVal] of Object.entries(defaultViz)) {
        this.vizConfig[k] = { ...defVal, ...(savedViz[k] && typeof savedViz[k] === "object" ? savedViz[k] : {}) };
      }
      this.vizStyle =
        typeof saved.vizStyle === "string" && ["bars", "waves", "circular", "particles", "neon", "galaxy"].includes(saved.vizStyle)
          ? saved.vizStyle
          : "bars";
      this._prevVizStyle = this.vizStyle;
      this._vizTransition = 1.0;
      this._vizLastFrameAt = 0;
      this._vizStageState = global.AudioVisualizerEngine
        ? global.AudioVisualizerEngine.createStageState()
        : { galaxyAngle: 0, particles: [] };
      this.vizPanelOpen = false;
      this.audioEngine = global.AudioVisualizerEngine ? new global.AudioVisualizerEngine() : null;

      this.searchResults = [];
      this.searchWarnings = [];
      this.providerCaps = { youtube_search: false, spotify_search: false, youtube_embed: true, spotify_embed: true, direct_audio: true };
      this.ytAuth = { configured: false, connected: false, account: null, redirect_uri: "", authorized_origin: "" };
      this.ytPlaylists = [];
      this.ytActiveCollection = null;
      this.ytCollectionTracks = [];
      this.ytNextPageToken = "";
      this.ytLibLoading = false;
      this.ytLibError = "";

      this.activeTab = "search"; // search | playlists | youtube | recent | favorites
      this.searchProvider = "all";
      this.searchQuery = "";
      this.currentTrackId = this.recentIds[0] || this.playlists[0].trackIds[0] || null;
      this.isPlaying = false;
      this.playbackState = "standby"; // standby | loading | playing | paused | error
      this.playbackNotice = "";
      this._autoSkipVisited = new Set();
      this._fallbackSearchedIds = new Set();
      this._activeFallbackList = [];
      this._availablePreviewAlternatives = [];
      this._lastFallbackWarnings = [];
      this._recoveryRootTrack = null;
      this._queueAnchorTrackId = null;
      this.activeStreamOverrides = {};
      this._triedProviders = [];
      this._recoveryInFlight = false;
      this._playGeneration = 0;
      this._localObjectUrls = new Set();
      this.isExpanded = false;
      this.miniVisible = true;
      this.diskExpanded = Boolean(saved.diskExpanded);
      this.floatingLibOpen = Boolean(saved.floatingLibOpen);
      this.diskPosition = saved.diskPosition && Number.isFinite(saved.diskPosition.left) && Number.isFinite(saved.diskPosition.top)
        ? saved.diskPosition
        : null;
      this._diskWaves = [];
      this._diskSparks = this._initDiskSparks();
      this._moonDiskAngle = 0.28;
      this._lastDiskBeatAt = 0;
      this._suppressDiskClick = false;
      this._lastAudioSampleSec = -1;
      this._lastAudioFrame = null;
      this.specPeaks = new Float32Array(64);
      this.rafId = null;

      this.registry = new SourceAdapterRegistry();
      this.registry.register(new YouTubeSourceAdapter());
      this.registry.register(new SpotifySourceAdapter());
      this.registry.register(new SoundCloudSourceAdapter());
      this.registry.register(new DirectAudioAdapter(this.audioEngine));

      this._buildDOM();
      if (global.SpaceEnvironmentRenderer && this.dom.ambientCanvas) {
        this.spaceRenderer = new global.SpaceEnvironmentRenderer(this.dom.ambientCanvas, this.spaceConfig);
        this.spaceRenderer.setVizConfig(this.vizConfig);
        if (typeof this.spaceRenderer.setVizStyle === "function") {
          this.spaceRenderer.setVizStyle(this.vizStyle);
        }
      }
      if (global.MagicUniverseEngine && this.dom.magicCanvas) {
        this.magicCanvas = new global.MagicUniverseEngine(this.dom.magicCanvas, {
          themeId: this.spaceConfig ? this.spaceConfig.environment : "galaxy",
        });
      }
      this._syncSpaceControlsUI();
      this._renderVizControlsList();
      this._syncSettingsUI();
      this._applyDiskPosition();
      this._mountAdapters();
      this._bindDOMEvents();
      this._bindIntroContinuity();
      this._bindYouTubeOAuthListener();
      this._fetchProviderCaps();
      this._fetchYouTubeOAuthStatus();
      this._renderTrackInfo();
      this._renderPlaylistBar();
      this.switchTab(this.activeTab);
      this._syncTransportUI();
      this._startTicker();
      this.toggleMagicMode(true, { silent: true });
    }

    _loadState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.trackRefs) {
            for (const [id, t] of Object.entries(parsed.trackRefs)) {
              if (t && (t.isLocalUpload || String(t.embedUrl || "").startsWith("blob:"))) {
                delete parsed.trackRefs[id];
              }
            }
            if (Array.isArray(parsed.playlists)) {
              parsed.playlists.forEach((pl) => {
                if (Array.isArray(pl.trackIds)) {
                  pl.trackIds = pl.trackIds.filter((tid) => Boolean(parsed.trackRefs[tid]));
                }
              });
            }
            if (Array.isArray(parsed.recentIds)) {
              parsed.recentIds = parsed.recentIds.filter((tid) => Boolean(parsed.trackRefs[tid]));
            }
          }
          return parsed;
        }
        // Preserve volume/repeat/shuffle preferences from earlier storage cleanly
        const old = localStorage.getItem("ascii_music_studio_v1");
        if (old) {
          const p = JSON.parse(old);
          return { volume: p.volume, muted: p.muted, shuffle: p.shuffle, repeatMode: p.repeatMode };
        }
      } catch (_) {}
      return {};
    }

    _saveState() {
      try {
        const persistRefs = {};
        for (const [id, t] of Object.entries(this.trackRefs || {})) {
          if (t && !t.isLocalUpload && !String(t.embedUrl || "").startsWith("blob:")) {
            persistRefs[id] = t;
          }
        }
        const persistPlaylists = (this.playlists || []).map((pl) => ({
          ...pl,
          trackIds: (pl.trackIds || []).filter((tid) => Boolean(persistRefs[tid])),
        }));
        const persistRecent = (this.recentIds || []).filter((tid) => Boolean(persistRefs[tid]));
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            trackRefs: persistRefs,
            playlists: persistPlaylists,
            activePlaylistId: this.activePlaylistId,
            favorites: Array.from(this.favorites).filter((tid) => Boolean(persistRefs[tid])),
            recentIds: persistRecent,
            volume: this.volume,
            muted: this.muted,
            shuffle: this.shuffle,
            repeatMode: this.repeatMode,
            selectedMood: this.selectedMood,
            diskExpanded: this.diskExpanded,
            floatingLibOpen: this.floatingLibOpen,
            diskPosition: this.diskPosition,
            vizStyle: this.vizStyle,
            introMusicConfig: this.introMusicConfig,
            spaceConfig: this.spaceConfig,
            vizConfig: this.vizConfig,
          })
        );
      } catch (_) {}
    }

    async _fetchProviderCaps() {
      try {
        const res = await fetch("/api/music/providers", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.providers) {
          this.providerCaps = data.providers;
          this._renderProviderBanner();
        }
      } catch (_) {}
    }

    _mountAdapters() {
      const callbacks = {
        onPlaybackState: (state, notice = "") => {
          const nextState = ["standby", "loading", "playing", "paused", "error"].includes(state)
            ? state
            : (this.isPlaying ? "playing" : "paused");
          this.playbackState = nextState;
          this.isPlaying = nextState === "playing";
          if (this.isPlaying) {
            this._autoSkipVisited.clear();
          }
          if (notice) {
            this.playbackNotice = notice;
            this.onStatus(notice);
          } else if (nextState === "playing" || nextState === "standby") {
            this.playbackNotice = "";
          }
          this._renderTrackInfo();
          this._syncTransportUI();
          this._renderTrackList();
          if (this.isPlaying || this.playbackState === "loading") {
            this._ensureTickerRunning();
          }
        },
        onAutoSkip: (msg) => {
          if (msg) {
            this.playbackNotice = msg;
            this.onStatus(msg);
          }
          this._renderTrackInfo();
        },
        onStateChange: (playing) => {
          this.isPlaying = Boolean(playing);
          this.playbackState = this.isPlaying ? "playing" : (this.currentTrackId ? "paused" : "standby");
          if (this.isPlaying) this.playbackNotice = "";
          this._syncTransportUI();
          this._renderTrackList();
        },
        onEnded: () => {
          this.isPlaying = false;
          this.playbackState = "paused";
          const activePb = this._getPlaybackTrack();
          if (activePb && activePb.isPreview) {
            if (this.repeatMode === "one") {
              this.stopAll();
              this.playbackNotice = "30-second promotional preview finished (previews do not loop as complete songs).";
              this._renderTrackInfo();
              this.onStatus(this.playbackNotice);
              return;
            }
          }
          if (this.repeatMode === "one") {
            this.seek(0);
            this.playCurrentTrack();
          } else {
            this.next(true);
          }
        },
        onMetadata: (track) => {
          if (track && track.id) {
            const ov = this.currentTrackId ? this.activeStreamOverrides[this.currentTrackId] : null;
            if (ov && ov.id === track.id) {
              this.activeStreamOverrides[this.currentTrackId] = track;
            } else {
              this.trackRefs[track.id] = track;
            }
            this._saveState();
            this._renderTrackInfo();
            this._renderTrackList();
          }
        },
        onTrackInfoUpdate: (track, patch) => {
          if (!track || !track.id || !patch) return;
          const ov = this.currentTrackId ? this.activeStreamOverrides[this.currentTrackId] : null;
          // Preserve requested track identity (title/artist/album/thumbnail) when playing via an alternate stream
          if (ov && ov.id === track.id && track.id !== this.currentTrackId) {
            if (patch.duration > 0) ov.duration = patch.duration;
            this._updateProgressUI();
            return;
          }
          const stored = this.trackRefs[track.id] || track;
          if (track.kind === "playlist") {
            // Preserve playlist base label while surfacing currently playing video title
            if (!stored.playlistTitle) stored.playlistTitle = stored.title;
            stored.title = patch.title ? `${patch.title}` : stored.title;
            stored.artist = patch.artist || stored.artist;
          } else {
            if (patch.title) stored.title = patch.title;
            if (patch.artist) stored.artist = patch.artist;
          }
          if (patch.thumbnail) stored.thumbnail = patch.thumbnail;
          if (patch.duration > 0) stored.duration = patch.duration;
          this.trackRefs[track.id] = stored;
          this._saveState();
          if (this.currentTrackId === track.id) {
            this._renderTrackInfo();
          }
          this._renderTrackList();
        },
        onRestricted: (track, msg) => {
          this._handleUnplayableTrack(track, msg);
        },
      };
      for (const adapter of this.registry.list()) {
        adapter.mount(this.dom.embedStage, callbacks);
      }
    }

    _buildDOM() {
      const floatingBar = document.getElementById("floatingBar");
      if (floatingBar) {
        this.navBtn = document.createElement("button");
        this.navBtn.type = "button";
        this.navBtn.id = "musicStudioNavBtn";
        this.navBtn.className = "pill-btn ms-nav-btn";
        this.navBtn.title = "Open / Close Music Studio (U)";
        this.navBtn.innerHTML = `
          <span class="ms-nav-dot" aria-hidden="true"></span>
          <span class="ms-nav-eq" aria-hidden="true"><i></i><i></i><i></i></span>
          <span>Music</span>
        `;
        const drawerBtn = document.getElementById("drawerToggleBtn");
        floatingBar.insertBefore(this.navBtn, drawerBtn || null);
      }

      this.overlay = document.createElement("section");
      this.overlay.id = "musicStudioOverlay";
      this.overlay.className = "ms-overlay";
      this.overlay.setAttribute("aria-label", "Cinematic External Music Studio");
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
                <p>YouTube · Spotify · Direct Audio Streams</p>
              </div>
            </div>
            <div class="ms-header-actions">
              <div class="ms-env-quick-bar" id="msEnvQuickBar" role="group" aria-label="Space Environment">
                <button type="button" class="ms-env-pill" data-env="moon">Moon</button>
                <button type="button" class="ms-env-pill" data-env="deep_space">Deep Space</button>
                <button type="button" class="ms-env-pill" data-env="galaxy">Galaxy</button>
                <button type="button" class="ms-env-pill" data-env="saturn">Saturn</button>
                <button type="button" class="ms-env-pill" data-env="earth">Earth</button>
                <button type="button" class="ms-env-pill" data-env="purple_nebula">Purple</button>
                <button type="button" class="ms-env-pill" data-env="golden_cosmic">Golden</button>
              </div>
              <button type="button" class="ms-head-btn ms-env-toggle" id="msEnvToggleBtn" title="Customize Space Environment">
                ✦ Universe
              </button>
              <button type="button" class="ms-head-btn ms-magic-btn" id="msMagicModeBtn" title="Enter Enchanted Interactive Magic Mode">
                ✧ Magic
              </button>
              <button type="button" class="ms-head-btn ms-viz-toggle" id="msVizToggleBtn" title="Customize Audio Visualizers">
                ⚡ Visualizers
              </button>
              <button type="button" class="ms-head-btn ms-settings-toggle" id="msSettingsToggleBtn" title="Music Studio Settings & Intro Sync">
                ⚙ Settings
              </button>
              <div class="ms-live-pill" id="msPlayStateBadge">
                <span class="ms-live-dot"></span>
                <span id="msStateBadgeText">Standby</span>
              </div>
              <button type="button" class="ms-head-btn" id="msMinimizeBtn" title="Minimize to ASCII Portrait (Esc)">
                Minimize to Portrait
              </button>
              <button type="button" class="ms-head-btn ms-close-btn" id="msCloseBtn" title="Close Music Studio" aria-label="Close Music Studio">
                ✕
              </button>
            </div>
          </header>

          <!-- Floating Translucent Space Environment Customization Drawer -->
          <aside class="ms-env-panel glass-card" id="msEnvPanel" aria-label="Space Environment Controls" aria-hidden="true">
            <div class="ms-env-panel-head">
              <div>
                <h3>Universe Atmosphere</h3>
                <p>Customize celestial scenery & ambient glow</p>
              </div>
              <button type="button" class="ms-icon-btn ms-env-close" id="msEnvCloseBtn" title="Close Universe Panel">✕</button>
            </div>

            <div class="ms-env-selector-grid" id="msEnvPanelPills">
              <button type="button" class="ms-env-card-btn" data-env="moon"><span>Moon Universe</span><small>Craters & Silver Limb</small></button>
              <button type="button" class="ms-env-card-btn" data-env="deep_space"><span>Deep Space</span><small>Abyss & Meteors</small></button>
              <button type="button" class="ms-env-card-btn" data-env="galaxy"><span>Galaxy</span><small>Spiral Core & Dust</small></button>
              <button type="button" class="ms-env-card-btn" data-env="saturn"><span>Saturn Orbit</span><small>3D Rings & Bands</small></button>
              <button type="button" class="ms-env-card-btn" data-env="earth"><span>Earth from Space</span><small>Clouds & Aurora</small></button>
              <button type="button" class="ms-env-card-btn" data-env="purple_nebula"><span>Purple Nebula</span><small>Violet Clouds & Pulsars</small></button>
              <button type="button" class="ms-env-card-btn" data-env="golden_cosmic"><span>Golden Cosmic Universe</span><small>Celestial Amber & Solaris</small></button>
            </div>

            <div class="ms-env-controls-grid">
              <label class="ms-env-field">
                <div class="ms-env-label-row"><span>Planet Position</span></div>
                <select id="msSpacePosition" class="ms-provider-select ms-env-select">
                  <option value="edge">Horizon Arc (Reel Style)</option>
                  <option value="right">Right Orbit</option>
                  <option value="left">Left Orbit</option>
                  <option value="center">Center Sphere</option>
                  <option value="bottom">Low Horizon</option>
                </select>
              </label>

              <label class="ms-env-field">
                <div class="ms-env-label-row"><span>Planet Size</span><span id="msSpaceSizeVal">1.15x</span></div>
                <input id="msSpaceSize" class="ms-range" type="range" min="0.4" max="1.8" step="0.05" value="1.15" />
              </label>

              <label class="ms-env-field">
                <div class="ms-env-label-row"><span>Rotation Speed</span><span id="msSpaceRotationVal">1.00x</span></div>
                <input id="msSpaceRotation" class="ms-range" type="range" min="0" max="3" step="0.05" value="1.0" />
              </label>

              <label class="ms-env-field">
                <div class="ms-env-label-row"><span>Star Density</span><span id="msSpaceStarsVal">1.00x</span></div>
                <input id="msSpaceStars" class="ms-range" type="range" min="0.2" max="2.5" step="0.05" value="1.0" />
              </label>

              <label class="ms-env-field">
                <div class="ms-env-label-row"><span>Particle Density</span><span id="msSpaceParticlesVal">1.00x</span></div>
                <input id="msSpaceParticles" class="ms-range" type="range" min="0.1" max="2.5" step="0.05" value="1.0" />
              </label>

              <label class="ms-env-field">
                <div class="ms-env-label-row"><span>Nebula Intensity</span><span id="msSpaceNebulaVal">1.00x</span></div>
                <input id="msSpaceNebula" class="ms-range" type="range" min="0" max="2" step="0.05" value="1.0" />
              </label>

              <label class="ms-env-field">
                <div class="ms-env-label-row"><span>Glow Intensity</span><span id="msSpaceGlowVal">1.00x</span></div>
                <input id="msSpaceGlow" class="ms-range" type="range" min="0" max="2" step="0.05" value="1.0" />
              </label>

              <label class="ms-env-field">
                <div class="ms-env-label-row"><span>Background Brightness</span><span id="msSpaceBrightnessVal">1.00x</span></div>
                <input id="msSpaceBrightness" class="ms-range" type="range" min="0.25" max="1.8" step="0.05" value="1.0" />
              </label>
            </div>

            <div class="ms-env-panel-foot">
              <button type="button" class="ms-pl-btn" id="msSpaceResetBtn">Reset Space Defaults</button>
            </div>
          </aside>

          <!-- Floating Audio-Reactive Visualizer Studio Drawer -->
          <aside class="ms-env-panel ms-viz-panel glass-card" id="msVizPanel" aria-label="Audio Visualizer Controls" aria-hidden="true">
            <div class="ms-env-panel-head">
              <div>
                <h3>Audio Visualizers</h3>
                <p>Synchronize space effects with real-time music</p>
              </div>
              <button type="button" class="ms-icon-btn ms-env-close" id="msVizCloseBtn" title="Close Visualizer Studio">✕</button>
            </div>

            <div class="ms-viz-telemetry">
              <div class="ms-telemetry-row">
                <span class="ms-telemetry-badge" id="msAudioAnalysisBadge">○ Standby — Idle Ambient</span>
              </div>
              <div class="ms-viz-meters" aria-hidden="true">
                <div class="ms-meter-col">
                  <span>BASS</span>
                  <div class="ms-meter-track"><i id="msMeterBass"></i></div>
                </div>
                <div class="ms-meter-col">
                  <span>MID</span>
                  <div class="ms-meter-track"><i id="msMeterMid"></i></div>
                </div>
                <div class="ms-meter-col">
                  <span>TREBLE</span>
                  <div class="ms-meter-track"><i id="msMeterTreble"></i></div>
                </div>
              </div>
            </div>

            <div class="ms-viz-list" id="msVizList"></div>

            <div class="ms-env-panel-foot ms-viz-foot">
              <button type="button" class="ms-pl-btn" id="msVizAllOnBtn">All On</button>
              <button type="button" class="ms-pl-btn" id="msVizChillBtn">Chill Flow</button>
              <button type="button" class="ms-pl-btn" id="msVizResetBtn">Reset Defaults</button>
            </div>
          </aside>

          <!-- Floating Music Studio Settings, Intro Continuity & Volume Mixing Drawer -->
          <aside class="ms-env-panel ms-settings-panel glass-card" id="msSettingsPanel" aria-label="Music Studio Settings" aria-hidden="true">
            <div class="ms-env-panel-head">
              <div>
                <h3>Studio Settings</h3>
                <p>Intro continuity, fade transitions & independent mixing</p>
              </div>
              <button type="button" class="ms-icon-btn ms-env-close" id="msSettingsCloseBtn" title="Close Studio Settings">✕</button>
            </div>

            <div class="ms-settings-section">
              <h4>Cinematic Intro Continuity</h4>
              <label class="ms-settings-toggle-row">
                <div>
                  <strong>Play Music During Intro</strong>
                  <small>Starts after user interaction & continues seamlessly into the portrait</small>
                </div>
                <label class="ms-switch">
                  <input type="checkbox" id="msIntroMusicToggle" />
                  <span class="ms-switch-slider"></span>
                </label>
              </label>
              <label class="ms-settings-toggle-row">
                <div>
                  <strong>Smooth Music Fade-In</strong>
                  <small>Gently raises volume when intro or new tracks begin</small>
                </div>
                <label class="ms-switch">
                  <input type="checkbox" id="msFadeInToggle" />
                  <span class="ms-switch-slider"></span>
                </label>
              </label>
              <label class="ms-settings-toggle-row">
                <div>
                  <strong>Smooth Pause / Stop Fade-Out</strong>
                  <small>Gradually softens volume instead of abrupt silence</small>
                </div>
                <label class="ms-switch">
                  <input type="checkbox" id="msFadeOutToggle" />
                  <span class="ms-switch-slider"></span>
                </label>
              </label>
            </div>

            <div class="ms-settings-section">
              <h4>Independent Audio Mixing</h4>
              <label class="ms-env-field">
                <div class="ms-env-label-row"><span>Music Master Volume</span><span id="msSettingsMusicVolVal">72%</span></div>
                <input id="msSettingsMusicVol" class="ms-range" type="range" min="0" max="1" step="0.01" value="0.72" />
              </label>
              <label class="ms-settings-toggle-row" style="margin-top:4px;">
                <div>
                  <strong>Intro Web Audio SFX</strong>
                  <small>Chimes & portal resonance during THE AWAKENING</small>
                </div>
                <label class="ms-switch">
                  <input type="checkbox" id="msSettingsSfxToggle" />
                  <span class="ms-switch-slider"></span>
                </label>
              </label>
              <label class="ms-env-field">
                <div class="ms-env-label-row"><span>Intro SFX Volume</span><span id="msSettingsSfxVolVal">75%</span></div>
                <input id="msSettingsSfxVol" class="ms-range" type="range" min="0" max="1" step="0.01" value="0.75" />
              </label>
            </div>

            <div class="ms-settings-section">
              <h4>Keyboard Shortcuts</h4>
              <div class="ms-shortcuts-grid">
                <span><b>U</b> Open / Minimize Studio</span>
                <span><b>Space</b> Play / Pause</span>
                <span><b>N / →</b> Next Track</span>
                <span><b>P / ←</b> Previous Track</span>
                <span><b>↑ / ↓</b> Volume ±5%</span>
                <span><b>S / Y</b> Shuffle / Repeat</span>
              </div>
            </div>

            <div class="ms-settings-section">
              <h4>Persistent Storage & Reset</h4>
              <p class="ms-settings-note">Environment, visualizers, volume, intro sync, playlists, favorites & track links are saved automatically.</p>
              <div class="ms-env-panel-foot ms-viz-foot" style="border-top:none;padding-top:4px;">
                <button type="button" class="ms-pl-btn" id="msResetPrefsBtn">Reset Preferences</button>
                <button type="button" class="ms-pl-btn danger" id="msResetAllBtn">Reset All & Library</button>
              </div>
            </div>
          </aside>

          <div class="ms-workspace">
            <!-- Left Showcase: Artwork / Official Embed Player / Transport -->
            <div class="ms-showcase glass-card">
              <div class="ms-media-stage" id="msMediaStage">
                <div class="ms-artwork-stage" id="msArtworkStage">
                  <canvas class="ms-artwork-viz-canvas" id="msArtworkVizCanvas" width="320" height="320" aria-hidden="true"></canvas>
                  <div class="ms-artwork-halo" id="msArtworkHalo"></div>
                  <div class="ms-artwork-frame" id="msArtworkFrame">
                    <img id="msMainArtwork" src="${FALLBACK_ART_SVG}" alt="Album artwork" />
                    <div class="ms-vinyl-sheen"></div>
                  </div>
                </div>
                <div class="ms-embed-stage" id="msEmbedStage"></div>
              </div>

              <div class="ms-restricted-banner" id="msRestrictedBanner">
                <span id="msRestrictedMsg">Playback unavailable or restricted on this track.</span>
                <div class="ms-banner-actions">
                  <button type="button" class="ms-preview-play-btn" id="msPlayPreviewBtn" title="Play official 30-second promotional preview only">▶ Play 30s Preview</button>
                  <button type="button" class="ms-fallback-upload-btn" id="msFallbackUploadBtn" title="Upload an audio file from your device to play directly in Music Studio">Upload Local Audio</button>
                </div>
              </div>

              <div class="ms-viz-stage-wrap">
                <div class="ms-viz-head-row">
                  <div class="ms-viz-style-pills" id="msVizStyleBar" role="group" aria-label="Visualizer Style">
                    <button type="button" class="ms-viz-style-pill active" data-viz-style="bars">Bars</button>
                    <button type="button" class="ms-viz-style-pill" data-viz-style="waves">Waves</button>
                    <button type="button" class="ms-viz-style-pill" data-viz-style="circular">Circular</button>
                    <button type="button" class="ms-viz-style-pill" data-viz-style="particles">Particles</button>
                    <button type="button" class="ms-viz-style-pill" data-viz-style="neon">Neon EQ</button>
                    <button type="button" class="ms-viz-style-pill" data-viz-style="galaxy">Galaxy</button>
                  </div>
                  <div class="ms-showcase-telemetry" id="msShowcaseTelemetry">○ Standby</div>
                </div>
                <canvas class="ms-visualizer-canvas" id="msVisualizerCanvas" width="640" height="96"></canvas>
              </div>

              <div class="ms-track-meta">
                <div class="ms-track-titles">
                  <div class="ms-meta-badges">
                    <span class="ms-genre-pill" id="msTrackPlatform">EXTERNAL MUSIC</span>
                  </div>
                  <h2 id="msMainTitle">Select or Paste an External Track</h2>
                  <p id="msMainArtist">YouTube · Spotify Embed · Direct MP3/WAV/OGG Stream</p>
                </div>
                <div class="ms-meta-actions">
                  <button type="button" class="ms-icon-btn" id="msMainAddPlBtn" title="Add active track to current playlist">+</button>
                  <button type="button" class="ms-fav-btn" id="msMainFavBtn" title="Toggle Favorite" aria-label="Favorite track">♡</button>
                </div>
              </div>

              <div class="ms-progress-block">
                <input class="ms-range ms-seek-range" id="msMainSeek" type="range" min="0" max="1000" step="1" value="0" aria-label="Playback progress" />
                <div class="ms-time-row">
                  <span id="msTimeCurrent">0:00</span>
                  <span id="msTimeTotal">0:00</span>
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
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
                </button>
                <input class="ms-range ms-vol-range" id="msMainVolume" type="range" min="0" max="1" step="0.01" value="0.72" aria-label="Volume" />
                <span class="ms-vol-val" id="msMainVolVal">72%</span>
              </div>
            </div>

            <!-- Right Library Panel: Search, Custom URL, Playlists, Recents & Favorites -->
            <div class="ms-library glass-card">
              <div class="ms-lib-top">
                <div class="ms-search-wrap">
                  <svg class="ms-search-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>
                  <input type="text" id="msSearchInput" placeholder="Search songs or artists (YouTube / Spotify)..." aria-label="Search songs or artists" />
                  <button type="button" class="ms-search-clear" id="msSearchClearBtn" title="Clear search">✕</button>
                </div>
                <select id="msProviderSelect" class="ms-provider-select" aria-label="Search provider">
                  <option value="all">All</option>
                  <option value="youtube">YouTube</option>
                  <option value="spotify">Spotify</option>
                  <option value="audius">Audius / Previews</option>
                </select>
                <button type="button" class="ms-upload-btn" id="msSearchGoBtn">Search</button>
              </div>

              <div class="ms-url-bar">
                <input type="url" id="msUrlInput" placeholder="Paste YouTube, Spotify, SoundCloud, or MP3/WAV/M4A URL..." aria-label="Paste music URL" />
                <button type="button" class="ms-url-btn" id="msUrlPlayBtn" title="Resolve, add to playlist, and play URL">Play Link</button>
                <button type="button" class="ms-url-btn secondary" id="msUrlAddPlBtn" title="Resolve and add to active playlist">+ Playlist</button>
                <label class="ms-local-upload-btn" for="msLocalFileInput" title="Upload local audio files (MP3, WAV, OGG, M4A, FLAC, AAC)">
                  ↑ Upload
                  <input type="file" id="msLocalFileInput" accept="audio/*" multiple hidden />
                </label>
              </div>
              <div class="ms-url-feedback" id="msUrlFeedback" role="status" aria-live="polite"></div>

              <div class="ms-mood-strip" id="msMoodBar" role="group" aria-label="Discover Music Moods">
                ${MUSIC_MOODS.map((m) => `<button type="button" class="ms-mood-chip" data-mood="${m.id}" title="Discover ${escapeHtml(m.label)} music">${escapeHtml(m.label)}</button>`).join("")}
              </div>

              <div class="ms-provider-status" id="msProviderStatusBar"></div>

              <div class="ms-filter-row" role="tablist" aria-label="Music sections">
                <button type="button" class="ms-filter-pill active" data-tab="search">Search Results</button>
                <button type="button" class="ms-filter-pill" data-tab="playlists">Playlists</button>
                <button type="button" class="ms-filter-pill" data-tab="youtube">My YouTube</button>
                <button type="button" class="ms-filter-pill" data-tab="recent">Recent</button>
                <button type="button" class="ms-filter-pill" data-tab="favorites">Favorites</button>
                <span class="ms-track-count" id="msTrackCountLabel">0 Tracks</span>
              </div>

              <!-- Official Google OAuth YouTube Account Bar -->
              <div class="ms-yt-account-bar" id="msYtAccountBar"></div>

              <!-- Personal Playlist Manager Bar -->
              <div class="ms-playlist-manager" id="msPlaylistManager">
                <select id="msPlaylistSelect" class="ms-pl-select" aria-label="Active playlist"></select>
                <input type="text" id="msNewPlaylistInput" class="ms-pl-new-input" placeholder="New playlist name..." maxlength="40" />
                <button type="button" class="ms-pl-btn" id="msCreatePlBtn" title="Create playlist">+ New</button>
                <button type="button" class="ms-pl-btn danger" id="msDeletePlBtn" title="Delete selected playlist">Delete</button>
              </div>

              <div class="ms-playlist" id="msPlaylistList" role="list"></div>
            </div>
          </div>
        </div>

        <canvas class="ms-magic-canvas" id="msMagicCanvas" aria-label="Interactive Enchanted Magic Canvas"></canvas>
      `;
      document.body.appendChild(this.overlay);

      // Floating Circular Vinyl Music Disk Player (Lower-Left Portrait Experience)
      this.miniPlayer = document.createElement("aside");
      this.miniPlayer.id = "msMiniPlayer";
      this.miniPlayer.className = "ms-mini-player ms-disk-player";
      this.miniPlayer.setAttribute("aria-label", "Floating Circular Music Disk Player");
      this.miniPlayer.innerHTML = `
        <!-- Floating Glassmorphic Playlist / Search / Mood Drawer -->
        <div class="ms-float-lib-drawer" id="msFloatLibDrawer" aria-hidden="true">
          <div class="ms-float-lib-head">
            <span>Track Queue &amp; Discovery</span>
            <span class="ms-float-telemetry" id="msFloatTelemetry">○ Standby</span>
          </div>
          <div class="ms-float-search-row">
            <input type="text" id="msFloatSearchInput" placeholder="Search songs / artists (YouTube · Spotify)..." aria-label="Search music" />
            <button type="button" class="ms-pl-btn" id="msFloatSearchGoBtn">Search</button>
          </div>
          <div class="ms-float-search-row">
            <input type="url" id="msFloatUrlInput" placeholder="Paste YouTube, Spotify, or MP3/WAV/OGG link..." aria-label="Paste music URL" />
            <button type="button" class="ms-pl-btn" id="msFloatUrlGoBtn" title="Play &amp; Add to Playlist">Play</button>
          </div>
          <div class="ms-float-mood-row" id="msFloatMoodBar">
            ${MUSIC_MOODS.map((m) => `<button type="button" class="ms-mood-chip" data-float-mood="${m.id}">${escapeHtml(m.label)}</button>`).join("")}
          </div>
          <div class="ms-float-tabs">
            <button type="button" class="ms-filter-pill active" data-float-tab="search">Search</button>
            <button type="button" class="ms-filter-pill" data-float-tab="playlists">Playlists</button>
            <button type="button" class="ms-filter-pill" data-float-tab="youtube">YouTube</button>
            <button type="button" class="ms-filter-pill" data-float-tab="recent">Recent</button>
            <button type="button" class="ms-filter-pill" data-float-tab="favorites">Favorites</button>
            <select id="msFloatPlaylistSelect" class="ms-pl-select ms-float-pl-sel" aria-label="Floating Playlist"></select>
          </div>
          <div class="ms-float-list" id="msFloatTrackList"></div>
        </div>

        <div class="ms-disk-dock-row">
          <!-- 1. Large Luminous Cratered Moon Rising on Left + Concentric Orbital Ring + Rim Play Orb -->
          <div class="ms-disk-orb-wrap" id="msDiskOrbWrap" title="Click Moon to expand/minimize · Drag setup">
            <canvas class="ms-disk-ring-canvas" id="msDiskRingCanvas" width="440" height="440" aria-hidden="true"></canvas>
            <button type="button" class="ms-disk-orb" id="msDiskOrbBtn" aria-label="Expand or minimize music controls">
              <span class="ms-disk-spinner" id="msDiskSpinner" style="display:none;">
                <img id="msMiniArtwork" src="${FALLBACK_ART_SVG}" alt="Album artwork" />
              </span>
            </button>
            <button type="button" class="ms-mini-play ms-orbital-play-btn" id="msMiniPlayBtn" title="Play / Pause (Space)" aria-label="Play or Pause">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
            </button>
          </div>

          <!-- 2 & 3. Borderless Floating Track Stack overlapping the Moon's luminous surface & orbital arc -->
          <div class="ms-disk-card ms-disk-floating-stack">
            <div class="ms-disk-pill-bar" id="msDiskDragHandle" title="Drag setup anywhere">
              <button type="button" class="ms-mini-btn" id="msMiniLibBtn" title="Playlists, Search &amp; Add Track">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>
              </button>
              <div class="ms-disk-vol-dock" id="msDiskVolDock">
                <button type="button" class="ms-mini-btn ms-disk-vol-orb" id="msMiniMuteBtn" title="Mute / Adjust Volume">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>
                </button>
                <div class="ms-disk-vol-popover">
                  <input class="ms-mini-vol" id="msMiniVolume" type="range" min="0" max="1" step="0.01" value="0.72" aria-label="Volume" />
                </div>
              </div>
              <button type="button" class="ms-mini-btn" id="msMiniNextBtn" title="Next Track">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M16 6h2v12h-2zM6 6l8.5 6L6 18z"/></svg>
              </button>
              <button type="button" class="ms-mini-btn" id="msMiniExpandControlsBtn" title="More Controls (Prev / Seek / Repeat)">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>
              </button>
              <button type="button" class="ms-mini-btn ms-disk-hide-btn" id="msMiniCloseBtn" title="Hide Player (Music keeps playing)">
                <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            </div>

            <div class="ms-disk-now-block" id="msMiniInfoClick" title="Click to expand or minimize">
              <span class="ms-np-accent-bar" aria-hidden="true"></span>
              <div class="ms-np-texts">
                <div class="ms-disk-status-wrap">
                  <span class="ms-disk-status-badge" id="msDiskStatusBadge">NOW PLAYING</span>
                  <span class="ms-disk-source-badge" id="msDiskSourceBadge"></span>
                </div>
                <div class="ms-mini-title" id="msMiniTitle">Select a Track</div>
                <div class="ms-mini-artist" id="msMiniArtist">Search · Paste Link · Moods</div>
              </div>
            </div>

            <!-- Staggered Up-Next Track Arc floating across the Moon's right rim -->
            <div class="ms-disk-queue-preview" id="msDiskQueuePreview"></div>

            <!-- Expanded Prev, Seek, Time & Extra Options -->
            <div class="ms-disk-expanded-extras" id="msDiskExpandedExtras">
              <div class="ms-mini-progress-bar">
                <div class="ms-mini-progress-fill" id="msMiniFill"></div>
                <input class="ms-mini-seek" id="msMiniSeek" type="range" min="0" max="1000" step="1" value="0" aria-label="Playback progress" />
              </div>
              <div class="ms-disk-extra-row">
                <span class="ms-disk-time" id="msDiskTime">0:00 / --:--</span>
                <div class="ms-disk-extra-btns">
                  <button type="button" class="ms-mini-btn" id="msMiniPrevBtn" title="Previous Track">
                    <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>
                  </button>
                  <button type="button" class="ms-mini-btn" id="msFloatShuffleBtn" title="Toggle Shuffle">
                    <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>
                  </button>
                  <button type="button" class="ms-mini-btn" id="msFloatRepeatBtn" title="Cycle Repeat">
                    <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>
                  </button>
                  <button type="button" class="ms-mini-btn" id="msMiniExpandBtn" title="Audio Visualizers &amp; Settings">
                    <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(this.miniPlayer);

      this.dom = {
        ambientCanvas: document.getElementById("msAmbientCanvas"),
        artworkVizCanvas: document.getElementById("msArtworkVizCanvas"),
        vizStyleBar: document.getElementById("msVizStyleBar"),
        vizCanvas: document.getElementById("msVisualizerCanvas"),
        mediaStage: document.getElementById("msMediaStage"),
        artworkStage: document.getElementById("msArtworkStage"),
        embedStage: document.getElementById("msEmbedStage"),
        artworkHalo: document.getElementById("msArtworkHalo"),
        artworkFrame: document.getElementById("msArtworkFrame"),
        mainArtwork: document.getElementById("msMainArtwork"),
        restrictedBanner: document.getElementById("msRestrictedBanner"),
        restrictedMsg: document.getElementById("msRestrictedMsg"),
        playPreviewBtn: document.getElementById("msPlayPreviewBtn"),
        fallbackUploadBtn: document.getElementById("msFallbackUploadBtn"),
        localFileInput: document.getElementById("msLocalFileInput"),
        libraryPanel: this.overlay.querySelector(".ms-library"),
        trackPlatform: document.getElementById("msTrackPlatform"),
        mainTitle: document.getElementById("msMainTitle"),
        mainArtist: document.getElementById("msMainArtist"),
        mainAddPlBtn: document.getElementById("msMainAddPlBtn"),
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
        providerSelect: document.getElementById("msProviderSelect"),
        searchGoBtn: document.getElementById("msSearchGoBtn"),
        urlInput: document.getElementById("msUrlInput"),
        urlPlayBtn: document.getElementById("msUrlPlayBtn"),
        urlAddPlBtn: document.getElementById("msUrlAddPlBtn"),
        urlFeedback: document.getElementById("msUrlFeedback"),
        providerStatusBar: document.getElementById("msProviderStatusBar"),
        ytAccountBar: document.getElementById("msYtAccountBar"),
        playlistManager: document.getElementById("msPlaylistManager"),
        playlistSelect: document.getElementById("msPlaylistSelect"),
        newPlaylistInput: document.getElementById("msNewPlaylistInput"),
        createPlBtn: document.getElementById("msCreatePlBtn"),
        deletePlBtn: document.getElementById("msDeletePlBtn"),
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
        envQuickBar: document.getElementById("msEnvQuickBar"),
        envToggleBtn: document.getElementById("msEnvToggleBtn"),
        magicModeBtn: document.getElementById("msMagicModeBtn"),
        magicCanvas: document.getElementById("msMagicCanvas"),
        envPanel: document.getElementById("msEnvPanel"),
        envCloseBtn: document.getElementById("msEnvCloseBtn"),
        spacePosition: document.getElementById("msSpacePosition"),
        spaceSize: document.getElementById("msSpaceSize"),
        spaceSizeVal: document.getElementById("msSpaceSizeVal"),
        spaceRotation: document.getElementById("msSpaceRotation"),
        spaceRotationVal: document.getElementById("msSpaceRotationVal"),
        spaceStars: document.getElementById("msSpaceStars"),
        spaceStarsVal: document.getElementById("msSpaceStarsVal"),
        spaceParticles: document.getElementById("msSpaceParticles"),
        spaceParticlesVal: document.getElementById("msSpaceParticlesVal"),
        spaceNebula: document.getElementById("msSpaceNebula"),
        spaceNebulaVal: document.getElementById("msSpaceNebulaVal"),
        spaceGlow: document.getElementById("msSpaceGlow"),
        spaceGlowVal: document.getElementById("msSpaceGlowVal"),
        spaceBrightness: document.getElementById("msSpaceBrightness"),
        spaceBrightnessVal: document.getElementById("msSpaceBrightnessVal"),
        spaceResetBtn: document.getElementById("msSpaceResetBtn"),
        vizToggleBtn: document.getElementById("msVizToggleBtn"),
        vizPanel: document.getElementById("msVizPanel"),
        vizCloseBtn: document.getElementById("msVizCloseBtn"),
        vizList: document.getElementById("msVizList"),
        vizAllOnBtn: document.getElementById("msVizAllOnBtn"),
        vizChillBtn: document.getElementById("msVizChillBtn"),
        vizResetBtn: document.getElementById("msVizResetBtn"),
        audioAnalysisBadge: document.getElementById("msAudioAnalysisBadge"),
        showcaseTelemetry: document.getElementById("msShowcaseTelemetry"),
        meterBass: document.getElementById("msMeterBass"),
        meterMid: document.getElementById("msMeterMid"),
        meterTreble: document.getElementById("msMeterTreble"),
        moodBar: document.getElementById("msMoodBar"),
        settingsToggleBtn: document.getElementById("msSettingsToggleBtn"),
        settingsPanel: document.getElementById("msSettingsPanel"),
        settingsCloseBtn: document.getElementById("msSettingsCloseBtn"),
        introMusicToggle: document.getElementById("msIntroMusicToggle"),
        fadeInToggle: document.getElementById("msFadeInToggle"),
        fadeOutToggle: document.getElementById("msFadeOutToggle"),
        settingsMusicVol: document.getElementById("msSettingsMusicVol"),
        settingsMusicVolVal: document.getElementById("msSettingsMusicVolVal"),
        settingsSfxToggle: document.getElementById("msSettingsSfxToggle"),
        settingsSfxVol: document.getElementById("msSettingsSfxVol"),
        settingsSfxVolVal: document.getElementById("msSettingsSfxVolVal"),
        resetPrefsBtn: document.getElementById("msResetPrefsBtn"),
        resetAllBtn: document.getElementById("msResetAllBtn"),
        miniLibBtn: document.getElementById("msMiniLibBtn"),
        floatLibDrawer: document.getElementById("msFloatLibDrawer"),
        floatTelemetry: document.getElementById("msFloatTelemetry"),
        floatSearchInput: document.getElementById("msFloatSearchInput"),
        floatSearchGoBtn: document.getElementById("msFloatSearchGoBtn"),
        floatUrlInput: document.getElementById("msFloatUrlInput"),
        floatUrlGoBtn: document.getElementById("msFloatUrlGoBtn"),
        floatMoodBar: document.getElementById("msFloatMoodBar"),
        floatPlSelect: document.getElementById("msFloatPlaylistSelect"),
        floatTrackList: document.getElementById("msFloatTrackList"),
        diskOrbWrap: document.getElementById("msDiskOrbWrap"),
        diskOrbBtn: document.getElementById("msDiskOrbBtn"),
        diskSpinner: document.getElementById("msDiskSpinner"),
        diskRingCanvas: document.getElementById("msDiskRingCanvas"),
        diskDragHandle: document.getElementById("msDiskDragHandle"),
        diskStatusBadge: document.getElementById("msDiskStatusBadge"),
        diskSourceBadge: document.getElementById("msDiskSourceBadge"),
        diskNextTrack: document.getElementById("msDiskNextTrack"),
        diskQueuePreview: document.getElementById("msDiskQueuePreview"),
        diskExpandControlsBtn: document.getElementById("msMiniExpandControlsBtn"),
        diskTime: document.getElementById("msDiskTime"),
        floatShuffleBtn: document.getElementById("msFloatShuffleBtn"),
        floatRepeatBtn: document.getElementById("msFloatRepeatBtn"),
      };
    }

    _initDiskSparks() {
      const out = [];
      for (let i = 0; i < 24; i++) {
        out.push({
          angle: (i / 24) * Math.PI * 2,
          speed: (0.28 + (i % 5) * 0.14) * (i % 2 === 0 ? 1 : -1),
          dist: 0.72 + (i % 4) * 0.08,
          size: 1.1 + (i % 3) * 0.75,
          phase: i * 0.7,
        });
      }
      return out;
    }

    _isMobileMiniDock() {
      const vw = global.innerWidth || 1280;
      const vh = global.innerHeight || 720;
      return vw <= 768 || (vw <= 960 && vh <= 520);
    }

    _applyDiskPosition() {
      if (!this.miniPlayer) return;
      if (this.diskPosition && !this._isMobileMiniDock()) {
        const w = this.miniPlayer.offsetWidth || 340;
        const h = this.miniPlayer.offsetHeight || 130;
        const left = Math.max(12, Math.min(global.innerWidth - w - 12, this.diskPosition.left));
        const top = Math.max(12, Math.min(global.innerHeight - h - 12, this.diskPosition.top));
        this.miniPlayer.style.left = left + "px";
        this.miniPlayer.style.top = top + "px";
        this.miniPlayer.style.bottom = "auto";
      } else {
        this.miniPlayer.style.left = "";
        this.miniPlayer.style.top = "";
        this.miniPlayer.style.bottom = "";
      }
    }

    _bindDiskDrag() {
      if (!this.miniPlayer) return;
      let dragging = false;
      let moved = false;
      let startX = 0;
      let startY = 0;
      let origLeft = 0;
      let origTop = 0;

      const onDown = (e) => {
        if (this._isMobileMiniDock()) return;
        if (e.button !== undefined && e.button !== 0) return;
        const target = e.target;
        if (target && target.closest("input, select, .ms-float-list, .ms-float-search-row")) return;
        const allowDrag = target && target.closest("#msDiskOrbBtn, #msDiskDragHandle, .ms-disk-card");
        if (!allowDrag) return;
        // Let buttons inside controls click normally unless drag threshold passed
        if (target.closest("button") && !target.closest("#msDiskOrbBtn")) return;

        dragging = true;
        moved = false;
        const rect = this.miniPlayer.getBoundingClientRect();
        startX = e.clientX;
        startY = e.clientY;
        origLeft = rect.left;
        origTop = rect.top;
      };

      const onMove = (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) > 6) {
          moved = true;
          this._suppressDiskClick = true;
          this.miniPlayer.classList.add("dragging");
        }
        if (moved) {
          const w = this.miniPlayer.offsetWidth || 340;
          const h = this.miniPlayer.offsetHeight || 130;
          const nextL = Math.max(12, Math.min(global.innerWidth - w - 12, origLeft + dx));
          const nextT = Math.max(12, Math.min(global.innerHeight - h - 12, origTop + dy));
          this.diskPosition = { left: Math.round(nextL), top: Math.round(nextT) };
          this._applyDiskPosition();
        }
      };

      const onUp = () => {
        if (!dragging) return;
        dragging = false;
        this.miniPlayer.classList.remove("dragging");
        if (moved) {
          this._saveState();
          setTimeout(() => {
            this._suppressDiskClick = false;
          }, 80);
        }
      };

      this.miniPlayer.addEventListener("pointerdown", onDown);
      global.addEventListener("pointermove", onMove);
      global.addEventListener("pointerup", onUp);
      global.addEventListener("resize", () => this._applyDiskPosition());
    }

    toggleDiskExpanded(forceState = null) {
      this.diskExpanded = forceState !== null ? Boolean(forceState) : !this.diskExpanded;
      if (this.diskExpanded) {
        this.miniVisible = true;
      } else {
        this.floatingLibOpen = false;
        if (this.dom.floatLibDrawer) {
          this.dom.floatLibDrawer.classList.remove("open");
          this.dom.floatLibDrawer.setAttribute("aria-hidden", "true");
        }
      }
      this._saveState();
      this._syncTransportUI();
      this._ensureTickerRunning();
    }

    toggleFloatingLibrary(forceState = null) {
      this.floatingLibOpen = forceState !== null ? Boolean(forceState) : !this.floatingLibOpen;
      if (this.floatingLibOpen) {
        this.miniVisible = true;
        this.diskExpanded = true;
      }
      if (this.dom.floatLibDrawer) {
        this.dom.floatLibDrawer.classList.toggle("open", this.floatingLibOpen);
        this.dom.floatLibDrawer.setAttribute("aria-hidden", this.floatingLibOpen ? "false" : "true");
      }
      if (this.dom.miniLibBtn) {
        this.dom.miniLibBtn.classList.toggle("active", this.floatingLibOpen);
      }
      this._saveState();
      this._syncTransportUI();
      this._ensureTickerRunning();
    }

    syncSfxVolume(vol, enabled) {
      if (!this.dom) return;
      if (this.dom.settingsSfxToggle) this.dom.settingsSfxToggle.checked = Boolean(enabled);
      if (this.dom.settingsSfxVol) this.dom.settingsSfxVol.value = Number(vol).toFixed(2);
      if (this.dom.settingsSfxVolVal) this.dom.settingsSfxVolVal.textContent = Math.round(Number(vol) * 100) + "%";
    }

    _syncSettingsUI() {
      if (!this.dom) return;
      if (this.dom.introMusicToggle) this.dom.introMusicToggle.checked = Boolean(this.introMusicConfig.enabled);
      if (this.dom.fadeInToggle) this.dom.fadeInToggle.checked = Boolean(this.introMusicConfig.fadeIn);
      if (this.dom.fadeOutToggle) this.dom.fadeOutToggle.checked = Boolean(this.introMusicConfig.fadeOut);
      const effVol = this.muted ? 0 : this.volume;
      if (this.dom.settingsMusicVol) this.dom.settingsMusicVol.value = effVol.toFixed(2);
      if (this.dom.settingsMusicVolVal) this.dom.settingsMusicVolVal.textContent = Math.round(effVol * 100) + "%";
      if (typeof this.options.getSfxState === "function") {
        const sfx = this.options.getSfxState();
        this.syncSfxVolume(sfx.volume, sfx.enabled);
      }
      if (this.dom.moodBar) {
        this.dom.moodBar.querySelectorAll("[data-mood]").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-mood") === this.selectedMood);
        });
      }
    }

    _toggleSettingsPanel(forceState = null) {
      this.settingsPanelOpen = forceState !== null ? Boolean(forceState) : !this.settingsPanelOpen;
      if (this.settingsPanelOpen) {
        if (this.spacePanelOpen) this._toggleSpacePanel(false);
        if (this.vizPanelOpen) this._toggleVizPanel(false);
        this._syncSettingsUI();
      }
      if (this.dom.settingsPanel) {
        this.dom.settingsPanel.classList.toggle("open", this.settingsPanelOpen);
        this.dom.settingsPanel.setAttribute("aria-hidden", this.settingsPanelOpen ? "false" : "true");
      }
      if (this.dom.settingsToggleBtn) {
        this.dom.settingsToggleBtn.classList.toggle("active", this.settingsPanelOpen);
      }
    }

    _bindIntroContinuity() {
      const unlockInteraction = () => {
        if (this.userHasInteracted) return;
        this.userHasInteracted = true;
        if (this.audioEngine) this.audioEngine.resumeContext();
        if (
          this._pendingIntroMusic &&
          this.introMusicConfig.enabled &&
          !this.isPlaying &&
          (typeof this.options.isIntroActive !== "function" || this.options.isIntroActive())
        ) {
          this._pendingIntroMusic = false;
          this._startIntroMusicIfNeeded();
        }
      };
      ["pointerdown", "keydown"].forEach((evt) => {
        document.addEventListener(evt, unlockInteraction, { once: true, passive: true });
      });

      global.addEventListener("ascii:intro-state", (e) => {
        const detail = (e && e.detail) || {};
        if (detail.phase === "start") {
          this._pendingIntroMusic = false;
          if (this.introMusicConfig.enabled && !this.isPlaying) {
            if (this.userHasInteracted) {
              this._startIntroMusicIfNeeded();
            } else {
              this._pendingIntroMusic = true;
            }
          }
        } else if (detail.phase === "complete") {
          this._pendingIntroMusic = false;
          this._syncEmbedStagePosition();
          this._syncTransportUI();
        }
      });
    }

    _startIntroMusicIfNeeded() {
      if (!this.introMusicConfig.enabled || this.isPlaying) return;
      const queue = this._getPlaybackQueue();
      const target = this.getCurrentTrack() || queue[0];
      if (!target) {
        this.onStatus("Intro Music ON — add or search a track in Music Studio to play during intro");
        return;
      }
      this.playTrack(target, { fadeIn: Boolean(this.introMusicConfig.fadeIn) });
    }

    _renderVizControlsList() {
      if (!this.dom || !this.dom.vizList || !global.AudioVisualizerEngine) return;
      const meta = global.AudioVisualizerEngine.VISUALIZER_META;
      this.dom.vizList.innerHTML = meta
        .map((item) => {
          const cfg = this.vizConfig[item.id] || { enabled: true, intensity: 1.0, speed: 1.0, glow: 1.0 };
          return `
            <div class="ms-viz-card ${cfg.enabled ? "enabled" : ""}" data-viz-card="${item.id}">
              <div class="ms-viz-card-head">
                <div class="ms-viz-card-info">
                  <strong>${escapeHtml(item.name)}</strong>
                  <span>${escapeHtml(item.desc)}</span>
                </div>
                <label class="ms-switch" title="Toggle ${escapeHtml(item.name)}">
                  <input type="checkbox" data-viz-toggle="${item.id}" ${cfg.enabled ? "checked" : ""} />
                  <span class="ms-switch-slider"></span>
                </label>
              </div>
              <div class="ms-viz-sliders">
                <label class="ms-viz-slider-col">
                  <div><span>Intensity</span><i data-viz-val="${item.id}:intensity">${Number(cfg.intensity).toFixed(2)}x</i></div>
                  <input class="ms-range" type="range" min="0.1" max="2.0" step="0.05" value="${Number(cfg.intensity).toFixed(2)}" data-viz-range="${item.id}:intensity" />
                </label>
                <label class="ms-viz-slider-col">
                  <div><span>Speed</span><i data-viz-val="${item.id}:speed">${Number(cfg.speed).toFixed(2)}x</i></div>
                  <input class="ms-range" type="range" min="0.2" max="2.5" step="0.05" value="${Number(cfg.speed).toFixed(2)}" data-viz-range="${item.id}:speed" />
                </label>
                <label class="ms-viz-slider-col">
                  <div><span>Glow</span><i data-viz-val="${item.id}:glow">${Number(cfg.glow).toFixed(2)}x</i></div>
                  <input class="ms-range" type="range" min="0.0" max="2.0" step="0.05" value="${Number(cfg.glow).toFixed(2)}" data-viz-range="${item.id}:glow" />
                </label>
              </div>
            </div>
          `;
        })
        .join("");

      this.dom.vizList.querySelectorAll("[data-viz-toggle]").forEach((cb) => {
        cb.addEventListener("change", () => {
          const id = cb.getAttribute("data-viz-toggle");
          this._updateVizEffect(id, { enabled: cb.checked });
          const card = this.dom.vizList.querySelector(`[data-viz-card="${id}"]`);
          if (card) card.classList.toggle("enabled", cb.checked);
        });
      });

      this.dom.vizList.querySelectorAll("[data-viz-range]").forEach((rng) => {
        rng.addEventListener("input", () => {
          const [id, prop] = rng.getAttribute("data-viz-range").split(":");
          const val = parseFloat(rng.value);
          this._updateVizEffect(id, { [prop]: val });
          const valEl = this.dom.vizList.querySelector(`[data-viz-val="${id}:${prop}"]`);
          if (valEl) valEl.textContent = val.toFixed(2) + "x";
        });
      });
    }

    _updateVizEffect(id, partial) {
      if (!this.vizConfig[id]) {
        this.vizConfig[id] = { enabled: true, intensity: 1.0, speed: 1.0, glow: 1.0 };
      }
      this.vizConfig[id] = { ...this.vizConfig[id], ...partial };
      if (this.spaceRenderer) {
        this.spaceRenderer.setVizConfig(this.vizConfig);
      }
      this._saveState();
    }

    _toggleVizPanel(forceState = null) {
      this.vizPanelOpen = forceState !== null ? Boolean(forceState) : !this.vizPanelOpen;
      if (this.vizPanelOpen) {
        if (this.spacePanelOpen) this._toggleSpacePanel(false);
        if (this.settingsPanelOpen) this._toggleSettingsPanel(false);
      }
      if (this.dom.vizPanel) {
        this.dom.vizPanel.classList.toggle("open", this.vizPanelOpen);
        this.dom.vizPanel.setAttribute("aria-hidden", this.vizPanelOpen ? "false" : "true");
      }
      if (this.dom.vizToggleBtn) {
        this.dom.vizToggleBtn.classList.toggle("active", this.vizPanelOpen);
      }
    }

    _syncSpaceControlsUI() {
      if (!this.dom) return;
      const cfg = this.spaceConfig;
      this.overlay.querySelectorAll("[data-env]").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-env") === cfg.environment);
      });
      if (this.dom.spacePosition) this.dom.spacePosition.value = cfg.planetPosition || "edge";
      const bindSlider = (el, valEl, val) => {
        if (el) el.value = Number(val).toFixed(2);
        if (valEl) valEl.textContent = Number(val).toFixed(2) + "x";
      };
      bindSlider(this.dom.spaceSize, this.dom.spaceSizeVal, cfg.planetSize);
      bindSlider(this.dom.spaceRotation, this.dom.spaceRotationVal, cfg.rotationSpeed);
      bindSlider(this.dom.spaceStars, this.dom.spaceStarsVal, cfg.starDensity);
      bindSlider(this.dom.spaceParticles, this.dom.spaceParticlesVal, cfg.particleDensity);
      bindSlider(this.dom.spaceNebula, this.dom.spaceNebulaVal, cfg.nebulaIntensity);
      bindSlider(this.dom.spaceGlow, this.dom.spaceGlowVal, cfg.glowIntensity);
      bindSlider(this.dom.spaceBrightness, this.dom.spaceBrightnessVal, cfg.bgBrightness);
      this.overlay.setAttribute("data-space-env", cfg.environment || "galaxy");
      if (this.magicCanvas && typeof this.magicCanvas.setTheme === "function") {
        this.magicCanvas.setTheme(cfg.environment || "galaxy");
      }
    }

    _emitSpaceConfigChange(fromUserAction = true) {
      const snapshot = { ...this.spaceConfig };
      if (this.onSpaceConfigChange) {
        try {
          this.onSpaceConfigChange(snapshot, this.vizConfig, Boolean(fromUserAction));
        } catch (_) {}
      }
      try {
        global.dispatchEvent(
          new CustomEvent("musicStudioSpaceChange", {
            detail: { spaceConfig: snapshot, vizConfig: this.vizConfig, fromUserAction: Boolean(fromUserAction) },
          })
        );
      } catch (_) {}
    }

    syncExternalSpaceConfig(extCfg) {
      if (!extCfg || typeof extCfg !== "object") return;
      const next = {};
      if (typeof extCfg.environment === "string" && extCfg.environment) {
        next.environment = extCfg.environment;
      }
      if (typeof extCfg.planetPosition === "string" && extCfg.planetPosition) {
        next.planetPosition = extCfg.planetPosition;
      }
      if (Number.isFinite(extCfg.planetSize)) next.planetSize = extCfg.planetSize;
      if (Number.isFinite(extCfg.bgBrightness)) next.bgBrightness = extCfg.bgBrightness;
      if (Number.isFinite(extCfg.particleDensity)) next.particleDensity = extCfg.particleDensity;
      if (Number.isFinite(extCfg.nebulaIntensity)) next.nebulaIntensity = extCfg.nebulaIntensity;
      if (Number.isFinite(extCfg.planetMovement)) next.rotationSpeed = extCfg.planetMovement;
      else if (Number.isFinite(extCfg.rotationSpeed)) next.rotationSpeed = extCfg.rotationSpeed;
      if (Number.isFinite(extCfg.starDensity)) next.starDensity = extCfg.starDensity;
      if (Number.isFinite(extCfg.glowIntensity)) next.glowIntensity = extCfg.glowIntensity;
      this.spaceConfig = { ...this.spaceConfig, ...next };
      if (this.spaceRenderer) {
        this.spaceRenderer.setConfig(next);
      }
      this._saveState();
      this._syncSpaceControlsUI();
    }

    _updateSpaceConfig(partial, statusText = null) {
      this.spaceConfig = { ...this.spaceConfig, ...partial };
      if (this.spaceRenderer) {
        this.spaceRenderer.setConfig(partial);
      }
      this._saveState();
      this._syncSpaceControlsUI();
      this._emitSpaceConfigChange(true);
      if (statusText) this.onStatus(statusText);
    }

    _toggleSpacePanel(forceState = null) {
      this.spacePanelOpen = forceState !== null ? Boolean(forceState) : !this.spacePanelOpen;
      if (this.spacePanelOpen) {
        if (this.vizPanelOpen) this._toggleVizPanel(false);
        if (this.settingsPanelOpen) this._toggleSettingsPanel(false);
      }
      if (this.dom.envPanel) {
        this.dom.envPanel.classList.toggle("open", this.spacePanelOpen);
        this.dom.envPanel.setAttribute("aria-hidden", this.spacePanelOpen ? "false" : "true");
      }
      if (this.dom.envToggleBtn) {
        this.dom.envToggleBtn.classList.toggle("active", this.spacePanelOpen);
      }
    }

    _bindDOMEvents() {
      this._bindDiskDrag();
      if (this.navBtn) {
        this.navBtn.addEventListener("click", () => {
          if (this.isExpanded) {
            this.minimizeToPortrait();
          } else {
            this.openOverlay();
          }
        });
      }
      document.getElementById("msMinimizeBtn").addEventListener("click", () => this.minimizeToPortrait());
      document.getElementById("msCloseBtn").addEventListener("click", () => this.minimizeToPortrait());
      document.getElementById("msMiniExpandBtn").addEventListener("click", () => this.openOverlay());
      if (this.dom.diskOrbBtn) {
        this.dom.diskOrbBtn.addEventListener("click", () => {
          if (this._suppressDiskClick) return;
          this.toggleDiskExpanded();
        });
      }
      if (this.dom.diskExpandControlsBtn) {
        this.dom.diskExpandControlsBtn.addEventListener("click", () => this.toggleDiskExpanded());
      }
      if (this.dom.miniLibBtn) {
        this.dom.miniLibBtn.addEventListener("click", () => this.toggleFloatingLibrary());
      }
      document.getElementById("msMiniInfoClick").addEventListener("click", () => {
        if (this._suppressDiskClick) return;
        this.toggleDiskExpanded();
      });
      document.getElementById("msMiniCloseBtn").addEventListener("click", () => {
        this.floatingLibOpen = false;
        if (this.dom.floatLibDrawer) this.dom.floatLibDrawer.classList.remove("open");
        this.miniVisible = false;
        this._syncTransportUI();
        this.onStatus("Music player hidden (playback continues)");
      });
      if (this.dom.floatShuffleBtn) {
        this.dom.floatShuffleBtn.addEventListener("click", () => this.dom.shuffleBtn.click());
      }
      if (this.dom.floatRepeatBtn) {
        this.dom.floatRepeatBtn.addEventListener("click", () => this.dom.repeatBtn.click());
      }

      // Floating Music Panel search, URL paste, moods, tabs & playlist controls
      if (this.dom.floatSearchGoBtn) {
        this.dom.floatSearchGoBtn.addEventListener("click", () => {
          this.dom.searchInput.value = this.dom.floatSearchInput.value;
          this.performExternalSearch();
        });
      }
      if (this.dom.floatSearchInput) {
        this.dom.floatSearchInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            this.dom.searchInput.value = this.dom.floatSearchInput.value;
            this.performExternalSearch();
          }
        });
      }
      if (this.dom.floatUrlGoBtn) {
        this.dom.floatUrlGoBtn.addEventListener("click", () => {
          this.dom.urlInput.value = this.dom.floatUrlInput.value;
          this.dom.floatUrlInput.value = "";
          this.resolveCustomUrl(true, true);
        });
      }
      if (this.dom.floatUrlInput) {
        this.dom.floatUrlInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            this.dom.urlInput.value = this.dom.floatUrlInput.value;
            this.dom.floatUrlInput.value = "";
            this.resolveCustomUrl(true, true);
          }
        });
      }
      if (this.dom.floatMoodBar) {
        this.dom.floatMoodBar.querySelectorAll("[data-float-mood]").forEach((btn) => {
          btn.addEventListener("click", () => {
            this.selectMood(btn.getAttribute("data-float-mood"));
          });
        });
      }
      this.miniPlayer.querySelectorAll("[data-float-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.switchTab(btn.getAttribute("data-float-tab") || "playlists");
        });
      });
      if (this.dom.floatPlSelect) {
        this.dom.floatPlSelect.addEventListener("change", () => {
          this.activePlaylistId = this.dom.floatPlSelect.value;
          this._saveState();
          this._renderTrackList();
        });
      }

      this.dom.mainPlayBtn.addEventListener("click", () => this.togglePlay());
      this.dom.miniPlayBtn.addEventListener("click", () => this.togglePlay());
      this.dom.prevBtn.addEventListener("click", () => this.prev());
      document.getElementById("msMiniPrevBtn").addEventListener("click", () => this.prev());
      this.dom.nextBtn.addEventListener("click", () => this.next(false));
      document.getElementById("msMiniNextBtn").addEventListener("click", () => this.next(false));

      this.dom.shuffleBtn.addEventListener("click", () => {
        this.shuffle = !this.shuffle;
        this._saveState();
        this._syncTransportUI();
        this.onStatus(this.shuffle ? "Shuffle enabled" : "Shuffle disabled");
      });

      this.dom.repeatBtn.addEventListener("click", () => {
        const order = ["off", "all", "one"];
        this.repeatMode = order[(order.indexOf(this.repeatMode) + 1) % order.length];
        this._saveState();
        this._syncTransportUI();
        this.onStatus(`Repeat: ${this.repeatMode.toUpperCase()}`);
      });

      this.dom.mainFavBtn.addEventListener("click", () => {
        const cur = this.getCurrentTrack();
        if (cur) this.toggleFavorite(cur.id);
      });

      this.dom.mainAddPlBtn.addEventListener("click", () => {
        const cur = this.getCurrentTrack();
        if (cur) this.addTrackToPlaylist(cur, this.activePlaylistId);
      });

      const handleSeek = (ratio) => {
        const adapter = this._getActiveAdapter();
        if (!adapter) return;
        const st = adapter.getState();
        const cur = this.getCurrentTrack();
        const pb = this._getPlaybackTrack(cur);
      const dur = st.duration || (pb && pb.duration) || (cur && cur.duration) || 0;
        if (dur > 0 && st.supportsSeek) {
          this.seek(ratio * dur);
        }
      };
      this.dom.mainSeek.addEventListener("input", () => handleSeek(parseFloat(this.dom.mainSeek.value) / 1000));
      this.dom.miniSeek.addEventListener("input", () => handleSeek(parseFloat(this.dom.miniSeek.value) / 1000));

      const setVol = (v) => {
        this.volume = Math.max(0, Math.min(1, Number(v)));
        if (this.volume > 0 && this.muted) this.muted = false;
        const adapter = this._getActiveAdapter();
        if (adapter) adapter.setVolume(this.volume, this.muted);
        this._saveState();
        this._syncTransportUI();
      };
      this.dom.mainVolume.addEventListener("input", () => setVol(this.dom.mainVolume.value));
      this.dom.miniVolume.addEventListener("input", () => setVol(this.dom.miniVolume.value));

      const toggleMute = () => {
        this.muted = !this.muted;
        const adapter = this._getActiveAdapter();
        if (adapter) adapter.setVolume(this.volume, this.muted);
        this._saveState();
        this._syncTransportUI();
      };
      this.dom.mainMuteBtn.addEventListener("click", toggleMute);
      this.dom.miniMuteBtn.addEventListener("click", toggleMute);

      // Search Input (local filter immediately + external YouTube/Spotify search on Enter or button)
      this.dom.searchInput.addEventListener("input", () => {
        this.searchQuery = this.dom.searchInput.value.trim();
        this.dom.searchClearBtn.classList.toggle("visible", this.searchQuery.length > 0);
        if (this.activeTab !== "search") this._renderTrackList();
      });
      this.dom.searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          this.performExternalSearch();
        }
      });
      this.dom.searchGoBtn.addEventListener("click", () => this.performExternalSearch());
      this.dom.searchClearBtn.addEventListener("click", () => {
        this.dom.searchInput.value = "";
        this.searchQuery = "";
        this.dom.searchClearBtn.classList.remove("visible");
        this._renderTrackList();
        this.dom.searchInput.focus();
      });

      // Custom URL paste & resolve
      this.dom.urlPlayBtn.addEventListener("click", () => this.resolveCustomUrl(true, true));
      this.dom.urlAddPlBtn.addEventListener("click", () => this.resolveCustomUrl(false, true));
      this.dom.urlInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          this.resolveCustomUrl(true, true);
        }
      });

      // Local Audio File Upload & Drag-and-Drop
      if (this.dom.localFileInput) {
        this.dom.localFileInput.addEventListener("change", (e) => {
          if (e.target && e.target.files && e.target.files.length > 0) {
            this.handleLocalAudioFiles(e.target.files);
            e.target.value = "";
          }
        });
      }
      if (this.dom.playPreviewBtn) {
        this.dom.playPreviewBtn.addEventListener("click", () => {
          this.playPreviewAlternative();
        });
      }
      if (this.dom.fallbackUploadBtn && this.dom.localFileInput) {
        this.dom.fallbackUploadBtn.addEventListener("click", () => {
          this.dom.localFileInput.click();
        });
      }
      if (this.dom.libraryPanel) {
        this.dom.libraryPanel.addEventListener("dragover", (e) => {
          if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
            e.preventDefault();
            this.dom.libraryPanel.classList.add("drag-audio");
          }
        });
        this.dom.libraryPanel.addEventListener("dragleave", () => {
          this.dom.libraryPanel.classList.remove("drag-audio");
        });
        this.dom.libraryPanel.addEventListener("drop", (e) => {
          this.dom.libraryPanel.classList.remove("drag-audio");
          if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            e.preventDefault();
            this.handleLocalAudioFiles(e.dataTransfer.files);
          }
        });
      }

      // Section Tabs
      this.overlay.querySelectorAll(".ms-filter-pill[data-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.switchTab(btn.getAttribute("data-tab") || "playlists");
        });
      });

      // Personal Playlist Create / Select / Delete
      this.dom.playlistSelect.addEventListener("change", () => {
        this.activePlaylistId = this.dom.playlistSelect.value;
        this._saveState();
        this._renderTrackList();
      });
      this.dom.createPlBtn.addEventListener("click", () => {
        this.createPlaylist(this.dom.newPlaylistInput.value);
      });
      this.dom.newPlaylistInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          this.createPlaylist(this.dom.newPlaylistInput.value);
        }
      });
      this.dom.deletePlBtn.addEventListener("click", () => {
        this.deletePlaylist(this.activePlaylistId);
      });

      // Space Environment controls & smooth pointer parallax
      this.overlay.addEventListener("pointermove", (e) => {
        if (!this.isExpanded || !this.spaceRenderer) return;
        const w = global.innerWidth || 1;
        const h = global.innerHeight || 1;
        const nx = (e.clientX / w - 0.5) * 2;
        const ny = (e.clientY / h - 0.5) * 2;
        this.spaceRenderer.setPointer(nx, ny);
      });

      this.overlay.querySelectorAll("[data-env]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const envId = btn.getAttribute("data-env");
          const envMeta = global.SpaceEnvironmentRenderer
            ? global.SpaceEnvironmentRenderer.ENVIRONMENTS.find((x) => x.id === envId)
            : null;
          this._updateSpaceConfig(
            { environment: envId },
            envMeta ? `Environment: ${envMeta.label}` : null
          );
        });
      });

      if (this.dom.envToggleBtn) {
        this.dom.envToggleBtn.addEventListener("click", () => this._toggleSpacePanel());
      }
      if (this.dom.envCloseBtn) {
        this.dom.envCloseBtn.addEventListener("click", () => this._toggleSpacePanel(false));
      }
      if (this.dom.spacePosition) {
        this.dom.spacePosition.addEventListener("change", () => {
          this._updateSpaceConfig({ planetPosition: this.dom.spacePosition.value });
        });
      }

      const wireRange = (el, key) => {
        if (!el) return;
        el.addEventListener("input", () => {
          this._updateSpaceConfig({ [key]: parseFloat(el.value) });
        });
      };
      wireRange(this.dom.spaceSize, "planetSize");
      wireRange(this.dom.spaceRotation, "rotationSpeed");
      wireRange(this.dom.spaceStars, "starDensity");
      wireRange(this.dom.spaceParticles, "particleDensity");
      wireRange(this.dom.spaceNebula, "nebulaIntensity");
      wireRange(this.dom.spaceGlow, "glowIntensity");
      wireRange(this.dom.spaceBrightness, "bgBrightness");

      if (this.dom.spaceResetBtn) {
        this.dom.spaceResetBtn.addEventListener("click", () => {
          const def = global.SpaceEnvironmentRenderer
            ? global.SpaceEnvironmentRenderer.DEFAULT_CONFIG
            : {
                environment: "galaxy",
                planetSize: 1.15,
                planetPosition: "edge",
                bgBrightness: 1.0,
                starDensity: 1.0,
                particleDensity: 1.0,
                rotationSpeed: 1.0,
                nebulaIntensity: 1.0,
                glowIntensity: 1.0,
              };
          this._updateSpaceConfig(def, "Space environment reset to defaults");
        });
      }

      if (this.dom.vizToggleBtn) {
        this.dom.vizToggleBtn.addEventListener("click", () => this._toggleVizPanel());
      }
      if (this.dom.vizCloseBtn) {
        this.dom.vizCloseBtn.addEventListener("click", () => this._toggleVizPanel(false));
      }
      if (this.dom.vizStyleBar) {
        this._syncVizStyleUI();
        this.dom.vizStyleBar.querySelectorAll("[data-viz-style]").forEach((btn) => {
          btn.addEventListener("click", () => {
            this.setVisualizerStyle(btn.getAttribute("data-viz-style"));
          });
        });
      }
      if (this.dom.vizAllOnBtn) {
        this.dom.vizAllOnBtn.addEventListener("click", () => {
          for (const k of Object.keys(this.vizConfig)) {
            this.vizConfig[k].enabled = true;
          }
          if (this.spaceRenderer) this.spaceRenderer.setVizConfig(this.vizConfig);
          this._saveState();
          this._renderVizControlsList();
          this.onStatus("All 8 visualizers enabled");
        });
      }
      if (this.dom.vizChillBtn) {
        this.dom.vizChillBtn.addEventListener("click", () => {
          const chillOn = new Set(["cosmicPulse", "auroraFlow", "soundWaves", "galaxyVibration"]);
          for (const k of Object.keys(this.vizConfig)) {
            this.vizConfig[k].enabled = chillOn.has(k);
            this.vizConfig[k].intensity = 0.85;
            this.vizConfig[k].speed = 0.75;
            this.vizConfig[k].glow = 1.05;
          }
          if (this.spaceRenderer) this.spaceRenderer.setVizConfig(this.vizConfig);
          this._saveState();
          this._renderVizControlsList();
          this.onStatus("Applied Chill Flow visualizer preset");
        });
      }
      if (this.dom.vizResetBtn) {
        this.dom.vizResetBtn.addEventListener("click", () => {
          this.vizConfig = global.AudioVisualizerEngine
            ? global.AudioVisualizerEngine.DEFAULT_VIZ_CONFIG
            : {};
          if (this.spaceRenderer) this.spaceRenderer.setVizConfig(this.vizConfig);
          this._saveState();
          this._renderVizControlsList();
          this.onStatus("Visualizers reset to defaults");
        });
      }

      // Music Moods Discovery Bar
      if (this.dom.moodBar) {
        this.dom.moodBar.querySelectorAll("[data-mood]").forEach((btn) => {
          btn.addEventListener("click", () => {
            this.selectMood(btn.getAttribute("data-mood"));
          });
        });
      }

      // Settings Drawer, Intro Continuity & Reset Controls
      if (this.dom.settingsToggleBtn) {
        this.dom.settingsToggleBtn.addEventListener("click", () => this._toggleSettingsPanel());
      }
      if (this.dom.settingsCloseBtn) {
        this.dom.settingsCloseBtn.addEventListener("click", () => this._toggleSettingsPanel(false));
      }
      if (this.dom.introMusicToggle) {
        this.dom.introMusicToggle.addEventListener("change", () => {
          this.introMusicConfig.enabled = this.dom.introMusicToggle.checked;
          this._saveState();
          this.onStatus(this.introMusicConfig.enabled ? "Intro Music enabled (starts on intro/interaction)" : "Intro Music disabled");
        });
      }
      if (this.dom.fadeInToggle) {
        this.dom.fadeInToggle.addEventListener("change", () => {
          this.introMusicConfig.fadeIn = this.dom.fadeInToggle.checked;
          this._saveState();
        });
      }
      if (this.dom.fadeOutToggle) {
        this.dom.fadeOutToggle.addEventListener("change", () => {
          this.introMusicConfig.fadeOut = this.dom.fadeOutToggle.checked;
          this._saveState();
        });
      }
      if (this.dom.settingsMusicVol) {
        this.dom.settingsMusicVol.addEventListener("input", () => {
          setVol(this.dom.settingsMusicVol.value);
        });
      }
      if (this.dom.settingsSfxToggle) {
        this.dom.settingsSfxToggle.addEventListener("change", () => {
          if (typeof this.options.setSfxState === "function") {
            this.options.setSfxState({ enabled: this.dom.settingsSfxToggle.checked });
          }
        });
      }
      if (this.dom.settingsSfxVol) {
        this.dom.settingsSfxVol.addEventListener("input", () => {
          const val = parseFloat(this.dom.settingsSfxVol.value);
          if (typeof this.options.setSfxState === "function") {
            this.options.setSfxState({ volume: val });
          }
          if (this.dom.settingsSfxVolVal) {
            this.dom.settingsSfxVolVal.textContent = Math.round(val * 100) + "%";
          }
        });
      }
      if (this.dom.resetPrefsBtn) {
        this.dom.resetPrefsBtn.addEventListener("click", () => this.resetSettings(false));
      }
      if (this.dom.resetAllBtn) {
        this.dom.resetAllBtn.addEventListener("click", () => this.resetSettings(true));
      }

      // Enchanted Interactive Magic Mode (Overlay-wide FX keeping Music Player & Library visible & clickable)
      if (this.dom.magicModeBtn) {
        this.dom.magicModeBtn.addEventListener("click", () => this.toggleMagicMode());
      }
      if (this.overlay && this.dom.magicCanvas) {
        const toCanvasXY = (ev) => {
          const rect = this.dom.magicCanvas.getBoundingClientRect();
          return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
        };
        const isInteractiveTarget = (t) =>
          Boolean(
            t &&
              t.closest &&
              t.closest("button, a, input, select, textarea, label, iframe, .ms-track-row, .ms-float-item")
          );
        let holdingSpell = false;
        this.overlay.addEventListener("pointerdown", (ev) => {
          if (!this.magicMode || !this.magicCanvas) return;
          if (isInteractiveTarget(ev.target)) return;
          const pt = toCanvasXY(ev);
          holdingSpell = true;
          this._magicLastPtr = { x: pt.x, y: pt.y, down: true };
          this.magicCanvas.beginHold(pt.x, pt.y);
        });
        this.overlay.addEventListener("pointermove", (ev) => {
          if (!this.magicMode || !this.magicCanvas) return;
          const pt = toCanvasXY(ev);
          this.magicCanvas.setPointer(pt.x, pt.y, true);
          if (holdingSpell) this.magicCanvas.updateHold(pt.x, pt.y);
          if (this._magicLastPtr) {
            const vx = (pt.x - this._magicLastPtr.x) * 18;
            const vy = (pt.y - this._magicLastPtr.y) * 18;
            if (Math.hypot(pt.x - this._magicLastPtr.x, pt.y - this._magicLastPtr.y) > 4) {
              this.magicCanvas.spawnTrailAt(pt.x, pt.y, vx, vy);
              this._magicLastPtr.x = pt.x;
              this._magicLastPtr.y = pt.y;
            }
          } else {
            this._magicLastPtr = { x: pt.x, y: pt.y, down: false };
          }
        });
        const stopPtr = () => {
          this._magicLastPtr = null;
          holdingSpell = false;
          if (this.magicCanvas) {
            this.magicCanvas.cancelHold();
            this.magicCanvas.setPointer(-9999, -9999, false);
          }
        };
        this.overlay.addEventListener("pointerenter", (ev) => {
          if (!this.magicMode || !this.magicCanvas) return;
          const pt = toCanvasXY(ev);
          this.magicCanvas.setPointer(pt.x, pt.y, true);
        });
        this.overlay.addEventListener("pointerup", (ev) => {
          const pt = toCanvasXY(ev);
          this._magicLastPtr = null;
          if (this.magicMode && this.magicCanvas && holdingSpell) {
            this.magicCanvas.releaseHold(pt.x, pt.y);
          }
          holdingSpell = false;
          if (ev.pointerType === "touch" && this.magicCanvas) {
            this.magicCanvas.setPointer(-9999, -9999, false);
          }
        });
        this.overlay.addEventListener("pointerleave", stopPtr);
        this.overlay.addEventListener("pointercancel", stopPtr);
      }

      document.addEventListener("keydown", (e) => {
        const tag = (e.target && e.target.tagName) || "";
        if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
        this.userHasInteracted = true;
        if (e.key === "u" || e.key === "U") {
          if (this.isExpanded) {
            this.minimizeToPortrait();
          } else {
            this.openOverlay();
          }
        } else if (e.key === "Escape") {
          if (this.isExpanded) {
            if (this.magicMode) {
              this.toggleMagicMode(false);
            } else if (this.spacePanelOpen) {
              this._toggleSpacePanel(false);
            } else if (this.vizPanelOpen) {
              this._toggleVizPanel(false);
            } else if (this.settingsPanelOpen) {
              this._toggleSettingsPanel(false);
            } else {
              this.minimizeToPortrait();
            }
          } else if (this.diskExpanded) {
            this.toggleDiskExpanded(false);
          }
        } else if (this.isExpanded || this.diskExpanded) {
          if (e.code === "Space") {
            e.preventDefault();
            this.togglePlay();
          } else if (e.key === "n" || e.key === "N" || e.key === "ArrowRight") {
            e.preventDefault();
            this.next(false);
          } else if (e.key === "p" || e.key === "P" || e.key === "ArrowLeft") {
            e.preventDefault();
            this.prev();
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setVol(this.volume + 0.05);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setVol(this.volume - 0.05);
          } else if (e.key === "s" || e.key === "S") {
            this.dom.shuffleBtn.click();
          } else if (e.key === "y" || e.key === "Y") {
            this.dom.repeatBtn.click();
          }
        }
      });
    }

    switchTab(tabName) {
      this.activeTab = tabName;
      this.overlay.querySelectorAll(".ms-filter-pill[data-tab]").forEach((b) => {
        b.classList.toggle("active", b.getAttribute("data-tab") === tabName);
      });
      if (this.miniPlayer) {
        this.miniPlayer.querySelectorAll("[data-float-tab]").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-float-tab") === tabName);
        });
      }
      this.dom.playlistManager.style.display = tabName === "playlists" ? "flex" : "none";
      if (this.dom.ytAccountBar) {
        this.dom.ytAccountBar.classList.toggle("visible", tabName === "youtube");
      }
      if (tabName === "youtube") {
        this._renderYouTubeAccountBar();
        if (this.ytAuth.connected && this.ytPlaylists.length === 0 && !this.ytLibLoading) {
          this._loadYouTubePlaylists(false);
        }
      }
      this._renderProviderBanner();
      this._renderTrackList();
    }

    openOverlay() {
      this.isExpanded = true;
      this.overlay.classList.add("open");
      this.overlay.setAttribute("aria-hidden", "false");
      if (this.navBtn) this.navBtn.classList.add("active");
      this._syncEmbedStagePosition();
      this._syncTransportUI();
      if (this.magicMode && this.magicCanvas) {
        this.magicCanvas.resize();
      }
      this._ensureTickerRunning();
    }

    minimizeToPortrait() {
      this.isExpanded = false;
      this.overlay.classList.remove("open");
      this.overlay.setAttribute("aria-hidden", "true");
      if (this.navBtn) this.navBtn.classList.remove("active");
      if (this.currentTrackId) {
        this.miniVisible = true;
      }
      this._syncEmbedStagePosition();
      this._syncTransportUI();
    }

    toggleOverlay() {
      if (this.isExpanded) {
        this.minimizeToPortrait();
      } else {
        this.openOverlay();
      }
    }

    _syncEmbedStagePosition() {
      // Never use display:none on active YouTube/Spotify/SoundCloud embeds so playback persists in Mini Player mode.
      const pb = this._getPlaybackTrack();
      const isEmbed = Boolean(
        pb &&
        (pb.provider === "youtube" || pb.provider === "spotify" || pb.provider === "soundcloud") &&
        pb.available !== false
      );
      this.dom.artworkStage.style.display = isEmbed ? "none" : "grid";
      this.dom.embedStage.style.display = isEmbed ? "block" : "none";
      const keepMiniEmbedAlive =
        !this.isExpanded &&
        isEmbed &&
        (this.isPlaying || this.playbackState === "loading" || pb.provider === "spotify" || pb.provider === "soundcloud");
      this.overlay.classList.toggle("ms-minimized-embed", keepMiniEmbedAlive);
    }

    getCurrentTrack() {
      return this.currentTrackId ? (this.trackRefs[this.currentTrackId] || null) : null;
    }

    _getPlaybackTrack(track = null) {
      const base = track || this.getCurrentTrack();
      if (!base) return null;
      return this.activeStreamOverrides[base.id] || base;
    }

    _getActiveAdapter() {
      const pb = this._getPlaybackTrack();
      return pb ? this.registry.get(pb.provider) : null;
    }

    async performExternalSearch() {
      const q = this.dom.searchInput.value.trim();
      this.searchQuery = q;
      if (!q) {
        this.onStatus("Enter a song title or artist name to search");
        return;
      }
      this.switchTab("search");
      this.dom.playlistList.innerHTML = `<div class="ms-empty-state">Searching external providers...</div>`;
      try {
        const provider = this.dom.providerSelect.value || "all";
        const url = `/api/music/search?q=${encodeURIComponent(q)}&provider=${encodeURIComponent(provider)}`;
        const res = await fetch(url, { cache: "no-store" });
        let data = {};
        try {
          data = await res.json();
        } catch (_) {
          data = {};
        }
        if (res.status === 404) {
          throw new Error("Music Search endpoint unavailable on running server — restart main.py or paste a YouTube/Spotify/MP3 link below.");
        }
        if (!res.ok) throw new Error(data.error || "Search failed");
        this.searchResults = Array.isArray(data.results) ? data.results : [];
        this.searchWarnings = Array.isArray(data.warnings) ? data.warnings : [];
        if (data.provider_status) this.providerCaps = data.provider_status;
        for (const t of this.searchResults) {
          this.trackRefs[t.id] = { ...(this.trackRefs[t.id] || {}), ...t };
        }
        this._saveState();
        this._renderProviderBanner();
        this._renderTrackList();
      } catch (err) {
        this.searchWarnings = [err.message || "External search failed"];
        this._renderProviderBanner();
        this._renderTrackList();
      }
    }

    _setUrlFeedback(msg = "", kind = "info") {
      if (!this.dom || !this.dom.urlFeedback) return;
      if (!msg) {
        this.dom.urlFeedback.textContent = "";
        this.dom.urlFeedback.className = "ms-url-feedback";
        return;
      }
      this.dom.urlFeedback.textContent = msg;
      this.dom.urlFeedback.className = `ms-url-feedback visible ${kind === "error" ? "error" : "info"}`;
    }

    _normalizeExternalUrl(raw) {
      let text = String(raw || "").trim();
      if (!text) return "";
      if (/^spotify:(track|album|playlist):[A-Za-z0-9]{10,40}$/i.test(text)) {
        return text;
      }
      if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(text)) {
        if (/^(www\.|m\.|music\.|on\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com|open\.spotify\.com|soundcloud\.com)(\/|$)/i.test(text)) {
          text = "https://" + text;
        }
      }
      return text;
    }

    _resolveExternalUrlClientSide(rawUrl) {
      const text = String(rawUrl || "").trim();
      const spUri = text.match(/^spotify:(track|album|playlist):([A-Za-z0-9]{10,40})$/i);
      if (spUri) {
        const kind = spUri[1].toLowerCase();
        const itemId = spUri[2];
        return {
          id: `sp_${kind}_${itemId}`,
          provider: "spotify",
          sourceLabel: `Spotify ${kind.charAt(0).toUpperCase() + kind.slice(1)}`,
          kind,
          mediaId: itemId,
          title: `Spotify ${kind.charAt(0).toUpperCase() + kind.slice(1)}`,
          artist: "Spotify",
          album: kind.charAt(0).toUpperCase() + kind.slice(1),
          thumbnail: "",
          externalUrl: `https://open.spotify.com/${kind}/${itemId}`,
          embedUrl: `https://open.spotify.com/embed/${kind}/${itemId}?utm_source=generator&theme=0`,
          duration: 0,
          available: true,
          restrictedReason: "",
        };
      }

      let parsed;
      try {
        parsed = new URL(text);
      } catch (_) {
        throw new Error("Malformed URL. Paste a YouTube, Spotify, or direct MP3/WAV/OGG link.");
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Only HTTP/HTTPS links are supported.");
      }

      const host = (parsed.hostname || "").toLowerCase();
      const pathClean = (parsed.pathname || "").replace(/\/+$/, "");

      if (
        host === "youtube.com" ||
        host === "www.youtube.com" ||
        host === "m.youtube.com" ||
        host === "music.youtube.com" ||
        host === "youtu.be" ||
        host === "www.youtube-nocookie.com"
      ) {
        let videoId = "";
        const listId = (parsed.searchParams.get("list") || "").trim();
        if (host === "youtu.be") {
          videoId = pathClean.replace(/^\/+/, "").split("/")[0] || "";
        } else if (pathClean === "/watch") {
          videoId = (parsed.searchParams.get("v") || "").trim();
        } else if (
          pathClean.startsWith("/embed/") ||
          pathClean.startsWith("/shorts/") ||
          pathClean.startsWith("/live/")
        ) {
          const parts = pathClean.split("/").filter(Boolean);
          if (parts.length >= 2) videoId = parts[1].trim();
        }

        const isYtMix = /^RD/i.test(listId);
        const validList = !isYtMix && /^[A-Za-z0-9_-]{6,80}$/.test(listId) ? listId : "";
        if (pathClean === "/playlist" && validList) {
          return {
            id: `yt_playlist_${validList}`,
            provider: "youtube",
            sourceLabel: "YouTube Playlist",
            kind: "playlist",
            mediaId: validList,
            playlistId: validList,
            title: "YouTube Playlist",
            artist: "YouTube Playlist",
            album: "YouTube Stream",
            thumbnail: "",
            externalUrl: `https://www.youtube.com/playlist?list=${validList}`,
            embedUrl: `https://www.youtube.com/embed/videoseries?list=${validList}&enablejsapi=1`,
            duration: 0,
            available: true,
            restrictedReason: "",
          };
        }

        if (videoId && /^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
          return {
            id: `yt_video_${videoId}`,
            provider: "youtube",
            sourceLabel: "YouTube IFrame",
            kind: "video",
            mediaId: videoId,
            playlistId: validList,
            title: "YouTube Track",
            artist: "YouTube",
            album: "YouTube Stream",
            thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            externalUrl: `https://www.youtube.com/watch?v=${videoId}` + (validList ? `&list=${validList}` : ""),
            embedUrl: `https://www.youtube.com/embed/${videoId}?enablejsapi=1` + (validList ? `&list=${validList}` : ""),
            duration: 0,
            available: true,
            restrictedReason: "",
          };
        }

        if (validList) {
          return {
            id: `yt_playlist_${validList}`,
            provider: "youtube",
            sourceLabel: "YouTube Playlist",
            kind: "playlist",
            mediaId: validList,
            playlistId: validList,
            title: "YouTube Playlist",
            artist: "YouTube Playlist",
            album: "YouTube Stream",
            thumbnail: "",
            externalUrl: `https://www.youtube.com/playlist?list=${validList}`,
            embedUrl: `https://www.youtube.com/embed/videoseries?list=${validList}&enablejsapi=1`,
            duration: 0,
            available: true,
            restrictedReason: "",
          };
        }

        throw new Error("Invalid YouTube URL. Include a valid video ID (v=...) or playlist ID (list=...).");
      }

      if (host === "open.spotify.com") {
        let parts = pathClean.split("/").filter(Boolean);
        if (parts[0] && parts[0].startsWith("intl-") && parts.length >= 3) {
          parts = parts.slice(1);
        }
        if (parts.length >= 2 && ["track", "album", "playlist"].includes(parts[0]) && /^[A-Za-z0-9]{10,40}$/.test(parts[1])) {
          const kind = parts[0];
          const itemId = parts[1];
          return {
            id: `sp_${kind}_${itemId}`,
            provider: "spotify",
            sourceLabel: `Spotify ${kind.charAt(0).toUpperCase() + kind.slice(1)}`,
            kind,
            mediaId: itemId,
            title: `Spotify ${kind.charAt(0).toUpperCase() + kind.slice(1)}`,
            artist: "Spotify",
            album: kind.charAt(0).toUpperCase() + kind.slice(1),
            thumbnail: "",
            externalUrl: `https://open.spotify.com/${kind}/${itemId}`,
            embedUrl: `https://open.spotify.com/embed/${kind}/${itemId}?utm_source=generator&theme=0`,
            duration: 0,
            available: true,
            restrictedReason: "",
          };
        }
        throw new Error("Invalid Spotify link. Supported: track, album, or playlist URLs.");
      }

      if (host === "soundcloud.com" || host === "www.soundcloud.com" || host === "m.soundcloud.com" || host === "on.soundcloud.com") {
        const parts = pathClean.split("/").filter(Boolean);
        const reserved = new Set(["discover", "stream", "search", "charts", "upload", "settings"]);
        if (parts.length >= 1 && !reserved.has(parts[0].toLowerCase())) {
          const isSet = parts.includes("sets");
          const rawTitle = decodeURIComponent(parts[parts.length - 1] || "SoundCloud Track").replace(/[-_]+/g, " ").trim();
          const niceTitle = rawTitle ? rawTitle.replace(/\b\w/g, (c) => c.toUpperCase()) : "SoundCloud Track";
          const niceArtist = decodeURIComponent(parts[0] || "SoundCloud").replace(/[-_]+/g, " ").trim();
          const scId = `sc_${btoa(unescape(encodeURIComponent(text))).replace(/[^A-Za-z0-9]/g, "").slice(0, 22)}`;
          return {
            id: scId,
            provider: "soundcloud",
            sourceLabel: isSet ? "SoundCloud Set" : "SoundCloud",
            kind: isSet ? "playlist" : "track",
            mediaId: text,
            title: niceTitle,
            artist: niceArtist || "SoundCloud",
            album: "SoundCloud Stream",
            thumbnail: "",
            externalUrl: text,
            embedUrl: `https://w.soundcloud.com/player/?url=${encodeURIComponent(text)}&color=%238d74ff&auto_play=true&hide_related=true&show_comments=false&show_user=true&show_reposts=false&show_teaser=false&visual=true`,
            duration: 0,
            available: true,
            restrictedReason: "",
          };
        }
        throw new Error("Invalid SoundCloud link. Paste a SoundCloud track or playlist URL.");
      }

      const extMatch = pathClean.match(/\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$/i);
      if (extMatch) {
        const fmt = extMatch[1].toUpperCase();
        const rawName = decodeURIComponent((pathClean.split("/").pop() || "Audio Stream")).replace(/\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$/i, "");
        const cleanTitle = rawName.replace(/_/g, " ").replace(/-/g, " ").trim() || parsed.hostname || "Audio Stream";
        return {
          id: `dir_${btoa(unescape(encodeURIComponent(text))).replace(/[^A-Za-z0-9]/g, "").slice(0, 24)}`,
          provider: "direct",
          sourceLabel: `Direct ${fmt}`,
          kind: "stream",
          mediaId: text,
          title: cleanTitle,
          artist: parsed.hostname || "Direct Stream",
          album: parsed.hostname || "Direct Audio Stream",
          thumbnail: "",
          externalUrl: text,
          embedUrl: text,
          duration: 0,
          available: true,
          restrictedReason: "",
        };
      }

      throw new Error("Unsupported link format. Paste a YouTube, Spotify, SoundCloud, or MP3/WAV/M4A URL.");
    }

    handleLocalAudioFiles(fileList) {
      const files = Array.from(fileList || []);
      const accepted = files.filter((f) => {
        if (!f) return false;
        if (f.type && f.type.startsWith("audio/")) return true;
        return /\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$/i.test(f.name || "");
      });
      if (accepted.length === 0) {
        this._setUrlFeedback("Please select a valid audio file (MP3, WAV, OGG, M4A, FLAC, or AAC).", "error");
        return;
      }

      const added = [];
      for (const file of accepted) {
        const blobUrl = URL.createObjectURL(file);
        this._localObjectUrls.add(blobUrl);
        const baseName = String(file.name || "Local Track").replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
        let title = baseName || "Local Audio";
        let artist = "Local Device File";
        if (baseName.includes(" - ")) {
          const parts = baseName.split(" - ");
          if (parts[0].trim() && parts[1].trim()) {
            artist = parts[0].trim();
            title = parts.slice(1).join(" - ").trim();
          }
        }
        const trackId = `loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const track = {
          id: trackId,
          provider: "direct",
          sourceLabel: "Local Audio",
          kind: "local",
          mediaId: blobUrl,
          title,
          artist,
          album: "Uploaded Audio",
          thumbnail: "",
          externalUrl: blobUrl,
          embedUrl: blobUrl,
          duration: 0,
          available: true,
          isLocalUpload: true,
          corsLiveFft: true,
          restrictedReason: "",
        };
        this.trackRefs[track.id] = track;
        this.addTrackToPlaylist(track, this.activePlaylistId, true);
        added.push(track);
      }

      if (added.length > 0) {
        this.switchTab("playlists");
        this._setUrlFeedback(
          added.length === 1
            ? `Loaded local audio "${added[0].title}" — playing with live FFT visualizer.`
            : `Added ${added.length} local audio files to active playlist.`,
          "info"
        );
        this.playTrack(added[0]);
      }
    }

    _enrichTrackInBackground(normalizedUrl, trackId) {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
      fetch("/api/music/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: normalizedUrl }),
        signal: ctrl ? ctrl.signal : undefined,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (timer) clearTimeout(timer);
          if (!data || !data.track || !this.trackRefs[trackId]) return;
          const srv = data.track;
          const cur = this.trackRefs[trackId];
          // Merge richer oEmbed/API metadata without overriding live YouTube playlist video data
          if (srv.title && (cur.provider === "soundcloud" || cur.title === "YouTube Track" || cur.title === "YouTube Playlist" || cur.title.startsWith("Spotify "))) {
            cur.title = srv.title;
          }
          if (srv.artist && (cur.provider === "soundcloud" || cur.artist === "YouTube" || cur.artist === "YouTube Playlist" || cur.artist === "Spotify")) {
            cur.artist = srv.artist;
          }
          if (srv.thumbnail && !cur.thumbnail) cur.thumbnail = srv.thumbnail;
          if (srv.duration > 0 && !cur.duration) cur.duration = srv.duration;
          const enrichTrackId = trackId;
          const curTrackNow = this.trackRefs[enrichTrackId];
          if (srv.available === false && srv.restrictedReason && this.playbackState !== "playing") {
            cur.available = false;
            cur.restrictedReason = srv.restrictedReason;
            this._saveState();
            if (this.currentTrackId === enrichTrackId && curTrackNow && this.getCurrentTrack() === curTrackNow) {
              this._handleUnplayableTrack(cur, srv.restrictedReason);
              return;
            }
          }
          this._saveState();
          if (this.currentTrackId === trackId) this._renderTrackInfo();
          this._renderTrackList();
        })
        .catch(() => {
          if (timer) clearTimeout(timer);
        });
    }

    async resolveCustomUrl(autoPlay = true, addToActivePlaylist = true) {
      const normalized = this._normalizeExternalUrl(this.dom.urlInput.value);
      if (!normalized) {
        const msg = "Paste a valid YouTube, Spotify, or direct MP3/WAV/OGG link.";
        this._setUrlFeedback(msg, "error");
        this.onStatus(msg);
        return;
      }
      if (!/^https?:\/\//i.test(normalized) && !/^spotify:/i.test(normalized)) {
        const msg = "Invalid URL. Enter a full HTTP/HTTPS YouTube, Spotify, or direct MP3/WAV/OGG link.";
        this.playbackState = "error";
        this.playbackNotice = msg;
        this._setUrlFeedback(msg, "error");
        this._syncTransportUI();
        this.onStatus(msg);
        return;
      }

      // 1. Parse YouTube, Spotify & Direct MP3/WAV/OGG synchronously so playback runs
      // immediately inside the browser user-gesture token without waiting on network fetch.
      let clientTrack = null;
      let clientErr = null;
      try {
        clientTrack = this._resolveExternalUrlClientSide(normalized);
      } catch (err) {
        clientErr = err;
      }

      if (clientTrack) {
        this.trackRefs[clientTrack.id] = clientTrack;
        if (addToActivePlaylist) {
          this.addTrackToPlaylist(clientTrack, this.activePlaylistId, true);
        } else {
          this._saveState();
        }
        this.dom.urlInput.value = "";
        this._setUrlFeedback(`Loaded "${clientTrack.title}" (${clientTrack.sourceLabel})`, "info");
        if (autoPlay) {
          this.playTrack(clientTrack);
        } else {
          this._renderTrackList();
          this.onStatus(`Added "${clientTrack.title}" (${clientTrack.sourceLabel})`);
        }
        // Quietly enrich oEmbed/API title/art in background without blocking playback
        this._enrichTrackInBackground(normalized, clientTrack.id);
        return;
      }

      if (clientErr && !/Unsupported link format/i.test(clientErr.message || "")) {
        const msg = clientErr.message || "Invalid link format.";
        this.isPlaying = false;
        this.playbackState = "error";
        this.playbackNotice = msg;
        this._setUrlFeedback(msg, "error");
        this._renderTrackInfo();
        this._syncTransportUI();
        this.onStatus(msg);
        return;
      }

      // 2. Extensionless stream probe via server (/api/music/resolve)
      this.dom.urlPlayBtn.disabled = true;
      this.dom.urlAddPlBtn.disabled = true;
      if (autoPlay) {
        this.playbackState = "loading";
        this.isPlaying = false;
        this._syncTransportUI();
      }
      this._setUrlFeedback("Probing external audio stream...", "info");

      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const reqTimer = ctrl ? setTimeout(() => ctrl.abort("Request timed out"), 6000) : null;
      try {
        const res = await fetch("/api/music/resolve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: normalized }),
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (reqTimer) clearTimeout(reqTimer);
        let data = {};
        try {
          data = await res.json();
        } catch (_) {
          data = {};
        }
        if (!res.ok || !data.track) {
          throw new Error(
            res.status === 404
              ? "Unsupported link format. Paste a YouTube, Spotify, or direct MP3/WAV/OGG URL."
              : (data.error || "Could not recognize external music link.")
          );
        }
        const track = data.track;
        this.trackRefs[track.id] = track;
        if (addToActivePlaylist) {
          this.addTrackToPlaylist(track, this.activePlaylistId, true);
        } else {
          this._saveState();
        }
        this.dom.urlInput.value = "";
        this._setUrlFeedback(
          track.available === false
            ? (track.restrictedReason || "Track unavailable")
            : `Loaded "${track.title}" (${track.sourceLabel})`,
          track.available === false ? "error" : "info"
        );
        if (autoPlay) {
          this.playTrack(track);
        } else {
          this._renderTrackList();
          this.onStatus(`Added "${track.title}" (${track.sourceLabel})`);
        }
      } catch (err) {
        if (reqTimer) clearTimeout(reqTimer);
        const msg = err.message || "Unsupported or unreachable music URL.";
        this.isPlaying = false;
        this.playbackState = "error";
        this.playbackNotice = msg;
        this._setUrlFeedback(msg, "error");
        this._renderTrackInfo();
        this._syncTransportUI();
        this.onStatus(msg);
      } finally {
        this.dom.urlPlayBtn.disabled = false;
        this.dom.urlAddPlBtn.disabled = false;
      }
    }

    createPlaylist(name) {
      const clean = (name || "").trim();
      if (!clean) {
        this.onStatus("Enter a playlist name first");
        return;
      }
      const pl = { id: uid("pl"), name: clean, trackIds: [] };
      this.playlists.push(pl);
      this.activePlaylistId = pl.id;
      this.dom.newPlaylistInput.value = "";
      this._saveState();
      this._renderPlaylistBar();
      this._renderTrackList();
      this.onStatus(`Created playlist "${clean}"`);
    }

    deletePlaylist(plId) {
      if (this.playlists.length <= 1) {
        this.onStatus("At least one playlist must remain");
        return;
      }
      const idx = this.playlists.findIndex((p) => p.id === plId);
      if (idx < 0) return;
      const removedName = this.playlists[idx].name;
      this.playlists.splice(idx, 1);
      this.activePlaylistId = this.playlists[Math.max(0, idx - 1)].id;
      this._saveState();
      this._renderPlaylistBar();
      this._renderTrackList();
      this.onStatus(`Deleted playlist "${removedName}"`);
    }

    addTrackToPlaylist(track, playlistId, silent = false) {
      if (!track || !track.id) return;
      this.trackRefs[track.id] = track;
      const pl = this.playlists.find((p) => p.id === playlistId) || this.playlists[0];
      if (!pl) return;
      if (!pl.trackIds.includes(track.id)) {
        pl.trackIds.push(track.id);
        this._saveState();
        if (this.activeTab === "playlists") this._renderTrackList();
        if (!silent) this.onStatus(`Added "${track.title}" to "${pl.name}"`);
      } else if (!silent) {
        this.onStatus(`Already in "${pl.name}"`);
      }
    }

    removeTrackFromSection(trackId) {
      if (this.activeTab === "playlists") {
        const pl = this.playlists.find((p) => p.id === this.activePlaylistId);
        if (pl) {
          pl.trackIds = pl.trackIds.filter((id) => id !== trackId);
          this._saveState();
          this._renderTrackList();
        }
      } else if (this.activeTab === "recent") {
        this.recentIds = this.recentIds.filter((id) => id !== trackId);
        this._saveState();
        this._renderTrackList();
      }
    }

    toggleFavorite(trackId) {
      if (!trackId) return;
      if (this.favorites.has(trackId)) {
        this.favorites.delete(trackId);
      } else {
        this.favorites.add(trackId);
      }
      this._saveState();
      this._renderTrackInfo();
      this._renderTrackList();
    }

    _recordRecent(trackId) {
      this.recentIds = [trackId, ...this.recentIds.filter((id) => id !== trackId)].slice(0, 30);
    }

    async selectMood(moodId) {
      const mood = MUSIC_MOODS.find((m) => m.id === moodId);
      if (!mood) return;
      this.selectedMood = this.selectedMood === mood.id ? "" : mood.id;
      this._saveState();
      this._syncSettingsUI();
      if (!this.selectedMood) return;
      this.dom.searchInput.value = mood.query;
      this.onStatus(`Discovering ${mood.label} music...`);
      await this.performExternalSearch();
    }

    resetSettings(clearLibrary = false) {
      this.volume = 0.72;
      this.muted = false;
      this.shuffle = false;
      this.repeatMode = "all";
      this.selectedMood = "";
      this.introMusicConfig = { ...DEFAULT_INTRO_MUSIC_CONFIG };
      this.spaceConfig = global.SpaceEnvironmentRenderer
        ? global.SpaceEnvironmentRenderer.DEFAULT_CONFIG
        : this.spaceConfig;
      this.vizConfig = global.AudioVisualizerEngine
        ? global.AudioVisualizerEngine.DEFAULT_VIZ_CONFIG
        : this.vizConfig;

      if (clearLibrary) {
        this.stopAll();
        this.trackRefs = {};
        this.playlists = [{ id: "pl_default", name: "Midnight Mix", trackIds: [] }];
        this.activePlaylistId = "pl_default";
        this.favorites = new Set();
        this.recentIds = [];
        this.currentTrackId = null;
        this.miniVisible = false;
      }

      if (this.spaceRenderer) {
        this.spaceRenderer.setConfig(this.spaceConfig);
        this.spaceRenderer.setVizConfig(this.vizConfig);
      }
      const adapter = this._getActiveAdapter();
      if (adapter) adapter.setVolume(this.volume, this.muted);

      this._saveState();
      this._syncSpaceControlsUI();
      this._emitSpaceConfigChange(true);
      this._renderVizControlsList();
      this._syncSettingsUI();
      this._renderTrackInfo();
      this._renderPlaylistBar();
      this.switchTab(this.activeTab);
      this._syncTransportUI();
      this.onStatus(clearLibrary ? "Music Studio & library reset to factory defaults" : "Music Studio settings reset to defaults (library preserved)");
    }

    async _findAlternativeCandidates(failedTrack) {
      if (!failedTrack) return [];
      const genericTitles = new Set(["", "youtube track", "youtube video", "youtube playlist", "spotify track", "untitled track"]);
      const genericArtists = new Set(["", "youtube", "youtube stream", "youtube playlist", "spotify"]);

      let liveTrack = (failedTrack.id && this.trackRefs[failedTrack.id]) || failedTrack;
      let rawTitle = String(liveTrack.title || "").trim();
      let rawArtist = String(liveTrack.artist || "").trim();

      // If metadata was still generic (e.g. pasted URL triggered error before background oEmbed finished), resolve title first
      if (genericTitles.has(rawTitle.toLowerCase()) && liveTrack.externalUrl && liveTrack.externalUrl.startsWith("http")) {
        try {
          const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
          const t = ctrl ? setTimeout(() => ctrl.abort(), 3200) : null;
          const metaRes = await fetch("/api/music/resolve", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: liveTrack.externalUrl }),
            signal: ctrl ? ctrl.signal : undefined,
          });
          if (t) clearTimeout(t);
          if (metaRes.ok) {
            const metaData = await metaRes.json();
            if (metaData && metaData.track) {
              if (metaData.track.title && !genericTitles.has(String(metaData.track.title).toLowerCase())) {
                liveTrack.title = metaData.track.title;
                rawTitle = metaData.track.title;
              }
              if (metaData.track.artist && !genericArtists.has(String(metaData.track.artist).toLowerCase())) {
                liveTrack.artist = metaData.track.artist;
                rawArtist = metaData.track.artist;
              }
              if (metaData.track.thumbnail && !liveTrack.thumbnail) {
                liveTrack.thumbnail = metaData.track.thumbnail;
              }
            }
          }
        } catch (_) {}
      }

      const titleClean = genericTitles.has(rawTitle.toLowerCase()) ? "" : rawTitle;
      const artistClean = genericArtists.has(rawArtist.toLowerCase()) ? "" : rawArtist;
      if (!titleClean) return [];

      const candidates = [];
      const seenMedia = new Set([failedTrack.id, failedTrack.mediaId].filter(Boolean));
      const pushCandidate = (t) => {
        if (!t || !t.id || t.available === false) return;
        if (this._autoSkipVisited.has(t.id)) return;
        const mKey = `${t.provider}:${t.mediaId || t.id}`;
        if (seenMedia.has(t.id) || seenMedia.has(t.mediaId) || seenMedia.has(mKey)) return;
        seenMedia.add(t.id);
        if (t.mediaId) seenMedia.add(t.mediaId);
        seenMedia.add(mKey);
        candidates.push(t);
      };

      // Query strict backend validator (Audius, Deezer, Internet Archive, Apple iTunes Official Previews, verified YouTube/Spotify)
      try {
        const params = new URLSearchParams({
          title: titleClean,
          artist: artistClean,
          duration: String(Math.round(Number(liveTrack.duration) || 0)),
          exclude: String(failedTrack.mediaId || ""),
        });
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        const t = ctrl ? setTimeout(() => ctrl.abort(), 18000) : null;
        const res = await fetch(`/api/music/resolve-fallback?${params.toString()}`, {
          cache: "no-store",
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (t) clearTimeout(t);
        if (res.ok) {
          const data = await res.json();
          this._lastRejectedCandidates = Array.isArray(data.rejected) ? data.rejected : [];
          this._availablePreviewAlternatives = Array.isArray(data.previews) ? data.previews : [];
          this._lastFallbackWarnings = Array.isArray(data.warnings) ? data.warnings : [];
          const items = Array.isArray(data.alternatives)
            ? data.alternatives
            : (Array.isArray(data.candidates) ? data.candidates : []);
          for (const item of items) {
            const dur = Number(item && item.duration) || 0;
            if (!item || item.isPreview || (dur > 0 && dur <= 35)) continue;
            pushCandidate(item);
          }
        }
      } catch (_) {}

      return candidates;
    }

    playPreviewAlternative() {
      const root = this._recoveryRootTrack || this.getCurrentTrack();
      const prev = this._availablePreviewAlternatives && this._availablePreviewAlternatives[0];
      if (!prev || !root) return;
      const markedPrev = {
        ...prev,
        isPreview: true,
        sourceLabel: prev.sourceLabel || "30s Preview (Promo)",
      };
      this.playbackNotice = `Playing 30s promotional preview (${markedPrev.sourceLabel}) — full-length song unavailable; previews do not loop.`;
      this._setUrlFeedback(this.playbackNotice, "info");
      this.onStatus(this.playbackNotice);
      this.playTrack(markedPrev, { isAutoRecovery: true, overrideForTrackId: root.id });
    }

    async _handleUnplayableTrack(track, msg) {
      const root = this._recoveryRootTrack || track;
      const activeOv = root && this.activeStreamOverrides[root.id];
      const isCurrentTarget =
        !this.currentTrackId ||
        !track ||
        track.id === this.currentTrackId ||
        (activeOv && activeOv.id === track.id);
      if (!isCurrentTarget) return;

      if (track && track.id) {
        this._autoSkipVisited.add(track.id);
      }
      if (root && activeOv && track && track.id === activeOv.id) {
        delete this.activeStreamOverrides[root.id];
      }

      const gen = this._playGeneration;
      this.isPlaying = false;

      if (this._recoveryInFlight) return;
      this._recoveryInFlight = true;
      try {
        // A. Filter remaining strictly-validated alternative sources for THIS SAME requested song
        this._activeFallbackList = (this._activeFallbackList || []).filter(
          (c) => c && c.id && c.available !== false && !this._autoSkipVisited.has(c.id)
        );

        if (
          this._activeFallbackList.length === 0 &&
          root &&
          root.kind !== "playlist" &&
          !this._fallbackSearchedIds.has(root.id)
        ) {
          this._fallbackSearchedIds.add(root.id);
          this.playbackState = "loading";
          this.playbackNotice = `Original source restricted — searching genuine matches for "${root.title}"...`;
          this._setUrlFeedback(this.playbackNotice, "info");
          this._renderTrackInfo();
          this._syncTransportUI();
          this.onStatus(this.playbackNotice);

          const found = await this._findAlternativeCandidates(root);
          if (gen !== this._playGeneration) return;
          for (const alt of found) {
            if (alt && !this._autoSkipVisited.has(alt.id)) {
              this._activeFallbackList.push(alt);
            }
          }
        }

        if (gen !== this._playGeneration) return;
        const nextAlt = this._activeFallbackList.shift();
        if (nextAlt && root) {
          this._triedProviders.push(nextAlt.sourceLabel || nextAlt.provider);
          const switchMsg = `YouTube restricted — playing genuine match via ${nextAlt.sourceLabel} (keeping "${root.title}")`;
          this.playbackNotice = switchMsg;
          this._setUrlFeedback(switchMsg, "info");
          this.onStatus(switchMsg);
          this._recoveryInFlight = false;
          this.playTrack(nextAlt, { isAutoRecovery: true, overrideForTrackId: root.id });
          return;
        }
      } finally {
        if (gen === this._playGeneration) {
          this._recoveryInFlight = false;
        }
      }

      if (gen !== this._playGeneration) return;
      // B. Never auto-switch to another unrelated song in the playlist — stop cleanly, keep original track & offer local upload
      for (const adapter of this.registry.list()) {
        adapter.stop();
      }
      if (root) {
        delete this.activeStreamOverrides[root.id];
        this.currentTrackId = root.id;
      }
      const warnNote = this._lastFallbackWarnings && this._lastFallbackWarnings.length > 0
        ? ` (${this._lastFallbackWarnings[0]})`
        : "";
      const hasPromoPreview = Boolean(this._availablePreviewAlternatives && this._availablePreviewAlternatives.length > 0);
      const promoLabel = hasPromoPreview
        ? ` Only a 30-second promotional preview (${this._availablePreviewAlternatives[0].sourceLabel}) or local upload is available.`
        : " Upload a local audio file below for full playback.";
      const triedNote = this._triedProviders && this._triedProviders.length > 0
        ? ` Checked full-length sources: ${Array.from(new Set([...this._triedProviders, "YouTube (Quota-Free)", "Audius", "Internet Archive"])).join(", ")}.`
        : "";
      const cleanErr = `${msg || "Full-length track unavailable."}${warnNote} No authorized full-length stream found for "${(root && root.title) || "this track"}".${triedNote}${promoLabel}`;
      this.isPlaying = false;
      this.playbackState = "error";
      this.playbackNotice = cleanErr;
      this._setUrlFeedback(cleanErr, "error");
      this._renderTrackInfo();
      this._renderTrackList();
      this._syncTransportUI();
      this.onStatus(cleanErr);
    }

    playTrack(track, opts = {}) {
      if (!track || !track.id) return;
      this.userHasInteracted = true;
      this._fadeOutLock = false;
      const isOverride = Boolean(opts.isAutoRecovery && opts.overrideForTrackId);
      const canonicalId = isOverride ? opts.overrideForTrackId : track.id;

      if (!opts.isAutoRecovery) {
        this._playGeneration += 1;
        this._recoveryInFlight = false;
        this._autoSkipVisited.clear();
        this._fallbackSearchedIds.clear();
        this._activeFallbackList = [];
        this._availablePreviewAlternatives = [];
        this._lastFallbackWarnings = [];
        this._lastRejectedCandidates = [];
        this.activeStreamOverrides = {};
        this._recoveryRootTrack = track;
        this._queueAnchorTrackId = track.id;
        this._triedProviders = [track.sourceLabel || track.provider];
        this.playbackNotice = "";
        this.trackRefs[track.id] = track;
      } else if (isOverride) {
        this.activeStreamOverrides[canonicalId] = track;
      }

      const adapter = this.registry.get(track.provider);
      if (!adapter) {
        this.playbackState = "error";
        this.playbackNotice = `No playback adapter for provider "${track.provider}"`;
        this._syncTransportUI();
        this.onStatus(this.playbackNotice);
        return;
      }

      for (const other of this.registry.list()) {
        if (other.id !== adapter.id) other.stop();
      }

      this.currentTrackId = canonicalId;
      this.miniVisible = true;
      this._recordRecent(canonicalId);
      this._saveState();

      if (track.available === false) {
        adapter.stop();
        this._handleUnplayableTrack(track, track.restrictedReason || "Video cannot be embedded inside external players.");
        return;
      }

      this.isPlaying = false;
      this.playbackState = "loading";
      this._renderTrackInfo();
      this._renderTrackList();
      this._syncEmbedStagePosition();
      this._syncTransportUI();
      this._ensureTickerRunning();

      const playPayload = isOverride ? { ...track, _isFallbackAttempt: true } : track;
      const useFadeIn = (opts.fadeIn !== undefined ? opts.fadeIn : this.introMusicConfig.fadeIn) && !this.muted;
      if (useFadeIn && typeof adapter.fadeTo === "function") {
        adapter.play(playPayload, 0, { volume: 0.02, muted: this.muted });
        adapter.fadeTo(0.02, this.volume, 1400, this.muted);
      } else {
        adapter.play(playPayload, 0, { volume: this.volume, muted: this.muted });
      }
    }

    playCurrentTrack() {
      const cur = this.getCurrentTrack();
      if (cur) this.playTrack(cur);
    }

    stopAll() {
      this._playGeneration += 1;
      this._recoveryInFlight = false;
      this._fadeOutLock = false;
      this.isPlaying = false;
      this.playbackState = this.currentTrackId ? "paused" : "standby";
      this.playbackNotice = "";
      for (const adapter of this.registry.list()) {
        adapter.stop();
      }
      this._syncTransportUI();
      this._renderTrackList();
    }

    togglePlay() {
      this.userHasInteracted = true;
      const cur = this.getCurrentTrack();
      const pb = this._getPlaybackTrack(cur);
      if (!cur) {
        const list = this._getVisibleTracks();
        if (list.length > 0) this.playTrack(list[0]);
        else this.onStatus("Search, choose a Mood, or paste a YouTube/Spotify/MP3 link first");
        return;
      }
      const adapter = this._getActiveAdapter();
      if (!adapter) return;
      if (this.isPlaying || Boolean(adapter.getState().playing)) {
        if (this.introMusicConfig.fadeOut && !this.muted && typeof adapter.fadeTo === "function" && !this._fadeOutLock) {
          this._fadeOutLock = true;
          this.isPlaying = false;
          this.playbackState = "paused";
          this._syncTransportUI();
          adapter.fadeTo(this.volume, 0.0, 520, false, () => {
            this._fadeOutLock = false;
            if (!this.isPlaying) {
              adapter.pause();
              adapter.setVolume(this.volume, this.muted);
            }
          });
        } else {
          adapter.pause();
          this.isPlaying = false;
          this.playbackState = "paused";
        }
      } else {
        const pb = this._getPlaybackTrack(cur);
        if (cur.available === false && !this.activeStreamOverrides[cur.id]) {
          this.playTrack(cur);
          return;
        }
        const loadedId = typeof adapter.getLoadedTrackId === "function" ? adapter.getLoadedTrackId() : pb.id;
        if (loadedId !== pb.id) {
          this.playTrack(cur);
          return;
        }
        this._fadeOutLock = false;
        this.playbackState = "loading";
        adapter.resume();
        if (this.introMusicConfig.fadeIn && !this.muted && typeof adapter.fadeTo === "function") {
          adapter.fadeTo(0.05, this.volume, 900, this.muted);
        } else {
          adapter.setVolume(this.volume, this.muted);
        }
        this._ensureTickerRunning();
      }
      this._syncTransportUI();
      this._renderTrackList();
    }

    seek(sec) {
      const adapter = this._getActiveAdapter();
      if (adapter) adapter.seek(sec);
    }

    _getPlaybackQueue() {
      const tabTracks = this._getVisibleTracks();
      const anchor = this._queueAnchorTrackId || this.currentTrackId;
      if (tabTracks.some((t) => t.id === this.currentTrackId || t.id === anchor)) {
        return tabTracks;
      }
      const pl = this.playlists.find((p) => p.id === this.activePlaylistId);
      const plTracks = pl ? pl.trackIds.map((id) => this.trackRefs[id]).filter(Boolean) : [];
      if (plTracks.length > 0) return plTracks;
      return this.recentIds.map((id) => this.trackRefs[id]).filter(Boolean);
    }

    next(fromEnded = false) {
      const adapter = this._getActiveAdapter();
      if (!fromEnded && adapter && typeof adapter.hasInternalPlaylist === "function" && adapter.hasInternalPlaylist()) {
        if (adapter.nextInPlaylist()) return;
      }
      const queue = this._getPlaybackQueue();
      if (queue.length === 0) return;
      const anchor = this._queueAnchorTrackId || this.currentTrackId;
      let curIdx = queue.findIndex((t) => t.id === this.currentTrackId);
      if (curIdx < 0 && anchor) curIdx = queue.findIndex((t) => t.id === anchor);
      if (this.shuffle && queue.length > 1) {
        const candidates = queue.filter((t) => t && t.id !== this.currentTrackId && t.id !== anchor && t.available !== false);
        const pool = candidates.length > 0 ? candidates : queue.filter((t) => t && t.id !== this.currentTrackId && t.id !== anchor);
        const picked = pool[Math.floor(Math.random() * pool.length)] || queue[0];
        this.playTrack(picked);
        return;
      }
      const nextIdx = curIdx + 1;
      if (nextIdx >= queue.length) {
        if (fromEnded && this.repeatMode === "off") {
          this.stopAll();
          return;
        }
        this.playTrack(queue[0]);
      } else {
        this.playTrack(queue[nextIdx]);
      }
    }

    prev() {
      const adapter = this._getActiveAdapter();
      const curSec = adapter ? adapter.getState().currentTime : 0;
      if (curSec > 4) {
        this.seek(0);
        return;
      }
      if (adapter && typeof adapter.hasInternalPlaylist === "function" && adapter.hasInternalPlaylist()) {
        if (adapter.prevInPlaylist()) return;
      }
      const queue = this._getPlaybackQueue();
      if (queue.length === 0) return;
      const anchor = this._queueAnchorTrackId || this.currentTrackId;
      let curIdx = queue.findIndex((t) => t.id === this.currentTrackId);
      if (curIdx < 0 && anchor) curIdx = queue.findIndex((t) => t.id === anchor);
      const prevIdx = (curIdx <= 0 ? queue.length - 1 : curIdx - 1);
      this.playTrack(queue[prevIdx]);
    }

    _getVisibleTracks() {
      let base = [];
      if (this.activeTab === "search") {
        base = this.searchResults;
      } else if (this.activeTab === "playlists") {
        const pl = this.playlists.find((p) => p.id === this.activePlaylistId);
        base = pl ? pl.trackIds.map((id) => this.trackRefs[id]).filter(Boolean) : [];
      } else if (this.activeTab === "youtube") {
        base = this.ytCollectionTracks || [];
      } else if (this.activeTab === "recent") {
        base = this.recentIds.map((id) => this.trackRefs[id]).filter(Boolean);
      } else if (this.activeTab === "favorites") {
        base = Array.from(this.favorites).map((id) => this.trackRefs[id]).filter(Boolean);
      }

      const q = this.searchQuery.toLowerCase();
      if (!q || this.activeTab === "search") return base;
      return base.filter((t) =>
        `${t.title} ${t.artist} ${t.album} ${t.sourceLabel}`.toLowerCase().includes(q)
      );
    }

    _isTrustedOAuthOrigin(originStr) {
      if (!originStr) return false;
      if (originStr === global.location.origin) return true;
      try {
        const a = new URL(originStr);
        const b = new URL(global.location.origin);
        const loop = new Set(["127.0.0.1", "localhost"]);
        return a.protocol === b.protocol && a.port === b.port && loop.has(a.hostname) && loop.has(b.hostname);
      } catch (_) {
        return false;
      }
    }

    _bindYouTubeOAuthListener() {
      global.addEventListener("message", (ev) => {
        if (!this._isTrustedOAuthOrigin(ev.origin)) return;
        const data = ev.data;
        if (!data || data.type !== "ascii:yt-oauth") return;
        if (data.ok) {
          this.ytLibError = "";
          this.onStatus(data.message || "YouTube account connected");
          this._fetchProviderCaps();
          this._fetchYouTubeOAuthStatus().then(() => {
            if (this.ytAuth.connected) {
              this.switchTab("youtube");
              this._loadYouTubePlaylists(true);
            }
          });
        } else {
          this.ytLibError = data.message || "YouTube authorization cancelled or failed.";
          this._renderYouTubeAccountBar();
          this.onStatus(this.ytLibError);
        }
      });
    }

    async _fetchYouTubeOAuthStatus() {
      try {
        const res = await fetch("/api/youtube/oauth/status", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        this.ytAuth = data || this.ytAuth;
        this._renderProviderBanner();
        this._renderYouTubeAccountBar();
        if (this.activeTab === "youtube" && this.ytAuth.connected && this.ytPlaylists.length === 0) {
          this._loadYouTubePlaylists(false);
        }
      } catch (_) {}
    }

    async connectYouTubeAccount() {
      this.switchTab("youtube");
      if (!this.ytAuth.configured) {
        await this._fetchYouTubeOAuthStatus();
      }
      if (this.ytAuth.static_host || global.__ASCII_STATIC_PAGES__) {
        const msg = "YouTube OAuth requires the local Python backend (run `python3 main.py` locally with .env OAuth keys). Public YouTube search & URLs still work here.";
        this.ytLibError = msg;
        this._renderYouTubeAccountBar();
        this.onStatus("YouTube OAuth unavailable on GitHub Pages — run python3 main.py locally");
        return;
      }
      if (!this.ytAuth.configured) {
        const uri = this.ytAuth.redirect_uri || `${global.location.origin}/api/youtube/oauth/callback`;
        const msg = `Configure GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in .env (Redirect URI: ${uri})`;
        this.ytLibError = msg;
        this._renderYouTubeAccountBar();
        this.onStatus("Google OAuth credentials required on server (.env)");
        return;
      }
      this.ytLibError = "";
      const popup = global.open(
        "/api/youtube/oauth/start",
        "ascii_yt_oauth",
        "width=540,height=680,menubar=no,toolbar=no,location=yes,resizable=yes,scrollbars=yes"
      );
      if (!popup) {
        this.ytLibError = "Popup blocked by browser. Allow popups for this site and click Connect YouTube again.";
        this._renderYouTubeAccountBar();
        this.onStatus(this.ytLibError);
        return;
      }
      const poll = setInterval(() => {
        if (popup.closed) {
          clearInterval(poll);
          this._fetchProviderCaps();
          this._fetchYouTubeOAuthStatus();
        }
      }, 650);
    }

    async disconnectYouTubeAccount() {
      try {
        await fetch("/api/youtube/oauth/disconnect", { method: "POST" });
      } catch (_) {}
      this.ytAuth = { ...this.ytAuth, connected: false, account: null };
      this.ytPlaylists = [];
      this.ytActiveCollection = null;
      this.ytCollectionTracks = [];
      this.ytNextPageToken = "";
      this.ytLibError = "";
      this._fetchProviderCaps();
      this._renderProviderBanner();
      this._renderYouTubeAccountBar();
      this._renderTrackList();
      this.onStatus("Disconnected YouTube account");
    }

    async _loadYouTubePlaylists(forceRefresh = false) {
      if (!this.ytAuth.connected) return;
      this.ytLibLoading = true;
      this.ytLibError = "";
      this._renderYouTubeAccountBar();
      this._renderTrackList();
      try {
        const res = await fetch(`/api/youtube/library/playlists?refresh=${forceRefresh ? "1" : "0"}`, { cache: "no-store" });
        const data = await res.json();
        if (res.status === 401) {
          this.ytAuth.connected = false;
          this.ytAuth.account = null;
          throw new Error(data.error || "YouTube session expired. Reconnect your account.");
        }
        if (!res.ok) throw new Error(data.error || "Failed to load YouTube playlists.");
        this.ytPlaylists = Array.isArray(data.playlists) ? data.playlists : [];
        if (data.account) this.ytAuth.account = data.account;
      } catch (err) {
        this.ytLibError = err.message || "Could not load YouTube account playlists.";
        this.onStatus(this.ytLibError);
      } finally {
        this.ytLibLoading = false;
        this._renderYouTubeAccountBar();
        this._renderTrackList();
      }
    }

    async _openYouTubeCollection(collection, pageToken = "", append = false) {
      if (!collection || !collection.playlistId) return;
      this.ytActiveCollection = collection;
      this.ytLibLoading = true;
      this.ytLibError = "";
      if (!append) {
        this.ytCollectionTracks = [];
        this.ytNextPageToken = "";
      }
      this._renderTrackList();
      try {
        const qs = new URLSearchParams({
          playlistId: collection.playlistId,
          pageToken: pageToken || "",
        });
        const res = await fetch(`/api/youtube/library/playlist-items?${qs.toString()}`, { cache: "no-store" });
        const data = await res.json();
        if (res.status === 401) {
          this.ytAuth.connected = false;
          throw new Error(data.error || "YouTube session expired. Reconnect account.");
        }
        if (!res.ok) throw new Error(data.error || "Could not fetch playlist tracks.");
        const fetched = Array.isArray(data.tracks) ? data.tracks : [];
        for (const t of fetched) {
          if (t && t.id && t.available !== false) {
            this.trackRefs[t.id] = { ...(this.trackRefs[t.id] || {}), ...t };
          } else if (t && t.id) {
            this.trackRefs[t.id] = t;
          }
        }
        this.ytCollectionTracks = append ? [...this.ytCollectionTracks, ...fetched] : fetched;
        this.ytNextPageToken = data.nextPageToken || "";
        this._saveState();
      } catch (err) {
        this.ytLibError = err.message || "Failed to fetch playlist items.";
        this.onStatus(this.ytLibError);
      } finally {
        this.ytLibLoading = false;
        this._renderTrackList();
      }
    }

    _playYouTubeCollection(collection) {
      if (!collection) return;
      if (collection.playableAsIframePlaylist && collection.mediaId) {
        const plTrack = {
          id: `yt_playlist_${collection.mediaId}`,
          provider: "youtube",
          sourceLabel: "YouTube Playlist",
          kind: "playlist",
          mediaId: collection.mediaId,
          playlistId: collection.mediaId,
          title: collection.title || "YouTube Playlist",
          artist: collection.artist || "YouTube",
          album: "YouTube Account",
          thumbnail: collection.thumbnail || "",
          externalUrl: collection.externalUrl || `https://www.youtube.com/playlist?list=${collection.mediaId}`,
          embedUrl: `https://www.youtube.com/embed/videoseries?list=${collection.mediaId}&enablejsapi=1`,
          duration: 0,
          available: true,
          restrictedReason: "",
        };
        this.playTrack(plTrack);
        return;
      }
      // Liked Videos (LL) or private playlists: play first playable track from fetched list
      const playable = (this.ytCollectionTracks || []).find((t) => t.available !== false);
      if (playable) {
        this.playTrack(playable);
      } else {
        this._openYouTubeCollection(collection).then(() => {
          const first = (this.ytCollectionTracks || []).find((t) => t.available !== false);
          if (first) this.playTrack(first);
          else this.onStatus("No embeddable videos found in this collection — try another playlist or search.");
        });
      }
    }

    _renderYouTubeAccountBar() {
      const bar = this.dom && this.dom.ytAccountBar;
      if (!bar) return;
      if (this.activeTab !== "youtube") {
        bar.classList.remove("visible");
        return;
      }
      bar.classList.add("visible");

      if (this.ytAuth.connected && this.ytAuth.account) {
        const acct = this.ytAuth.account;
        const avatar = acct.thumbnail || FALLBACK_ART_SVG;
        const handleNote = acct.customUrl ? `${acct.customUrl} · ` : "";
        bar.innerHTML = `
          <div class="ms-yt-account-row">
            <div class="ms-yt-acct-info">
              <img class="ms-yt-acct-avatar" src="${escapeHtml(avatar)}" alt="" onerror="this.src='${FALLBACK_ART_SVG}'" />
              <div class="ms-yt-acct-meta">
                <strong>${escapeHtml(acct.title || "YouTube Account")}</strong>
                <small>${escapeHtml(handleNote)}Google OAuth Connected · youtube.readonly</small>
              </div>
            </div>
            <div class="ms-yt-acct-actions">
              <button type="button" class="ms-pl-btn" id="msYtRefreshBtn" title="Refresh playlists">${this.ytLibLoading ? "Loading..." : "Refresh"}</button>
              <button type="button" class="ms-pl-btn danger" id="msYtDisconnectBtn" title="Revoke & disconnect YouTube">Disconnect</button>
            </div>
          </div>
          ${this.ytLibError ? `<div class="ms-url-feedback visible error">${escapeHtml(this.ytLibError)}</div>` : ""}
        `;
        const refBtn = document.getElementById("msYtRefreshBtn");
        const disBtn = document.getElementById("msYtDisconnectBtn");
        if (refBtn) refBtn.addEventListener("click", () => this._loadYouTubePlaylists(true));
        if (disBtn) disBtn.addEventListener("click", () => this.disconnectYouTubeAccount());
        return;
      }

      const isStaticHost = Boolean(this.ytAuth.static_host || global.__ASCII_STATIC_PAGES__);
      const origin = this.ytAuth.authorized_origin || global.location.origin;
      const redirectUri = this.ytAuth.redirect_uri || `${origin}/api/youtube/oauth/callback`;
      const setupHtml = isStaticHost
        ? `<div class="ms-yt-setup-note ms-yt-static-note">
             <strong>Unavailable on GitHub Pages (Static Web Host):</strong><br/>
             Personal Google OAuth sign-in cannot run on static hosting without exposing client secrets. To connect your personal YouTube playlists, run the local server: <code>python3 main.py</code> (with <code>GOOGLE_CLIENT_ID</code> &amp; <code>GOOGLE_CLIENT_SECRET</code> in <code>.env</code>).<br/>
             <em>Public YouTube search, pasted links, Spotify/SoundCloud embeds, Audius, Internet Archive, and local uploads still work here.</em>
           </div>`
        : !this.ytAuth.configured
        ? `<div class="ms-yt-setup-note">
             <strong>Google OAuth Setup Required (.env):</strong><br/>
             Add <code>GOOGLE_CLIENT_ID</code> &amp; <code>GOOGLE_CLIENT_SECRET</code> from Google Cloud Console (YouTube Data API v3).<br/>
             Authorized JS Origin: <code>${escapeHtml(origin)}</code><br/>
             Authorized Redirect URI: <code>${escapeHtml(redirectUri)}</code>
           </div>`
        : `<div class="ms-yt-setup-note">
             Official Google OAuth 2.0 (<code>youtube.readonly</code>). Playlists &amp; Liked Videos load directly; creator embedding/age rules still apply.
           </div>`;

      bar.innerHTML = `
        <div class="ms-yt-account-row">
          <div class="ms-yt-acct-info">
            <div class="ms-yt-acct-meta">
              <strong>YouTube Account Library</strong>
              <small>${
                isStaticHost
                  ? "Unavailable on GitHub Pages — requires local Python backend (python3 main.py)"
                  : this.ytAuth.configured
                  ? "Ready for Google OAuth sign-in"
                  : "Waiting for Google OAuth credentials in .env"
              }</small>
            </div>
          </div>
          <div class="ms-yt-acct-actions">
            <button type="button" class="ms-yt-connect-btn ${isStaticHost ? "is-unavailable" : ""}" id="msYtConnectBtn" ${
              isStaticHost ? 'disabled title="Requires local Python backend (python3 main.py)"' : ""
            }>${isStaticHost ? "Local Backend Only" : "Connect YouTube"}</button>
          </div>
        </div>
        ${setupHtml}
        ${this.ytLibError ? `<div class="ms-url-feedback visible error">${escapeHtml(this.ytLibError)}</div>` : ""}
      `;
      const conBtn = document.getElementById("msYtConnectBtn");
      if (conBtn) conBtn.addEventListener("click", () => this.connectYouTubeAccount());
    }

    _renderProviderBanner() {
      const el = this.dom.providerStatusBar;
      if (!el) return;
      if (this.activeTab === "search" && this.searchWarnings.length > 0) {
        el.innerHTML = `<span class="ms-warn-pill">${escapeHtml(this.searchWarnings[0])}</span>`;
        el.style.display = "block";
        return;
      }
      const yt = this.providerCaps.youtube_search ? "YT Search Ready" : "YT URLs Ready";
      const sp = this.providerCaps.spotify_search ? "Spotify Search Ready" : "Spotify Embeds Ready";
      const ytAcctLabel = this.ytAuth.connected && this.ytAuth.account
        ? `● YT: ${escapeHtml(this.ytAuth.account.title)}`
        : "Connect YouTube";
      el.innerHTML = `
        <span class="ms-cap-pill">${yt}</span>
        <span class="ms-cap-pill">${sp}</span>
        <span class="ms-cap-pill">MP3 / WAV / OGG</span>
        <button type="button" class="ms-cap-pill ms-yt-pill-trigger${this.ytAuth.connected ? " connected" : ""}" id="msBannerYtBtn" title="Connect or browse your YouTube account">${ytAcctLabel}</button>
      `;
      el.style.display = "flex";
      const bBtn = document.getElementById("msBannerYtBtn");
      if (bBtn) {
        bBtn.style.cursor = "pointer";
        bBtn.addEventListener("click", () => {
          if (this.ytAuth.connected) this.switchTab("youtube");
          else this.connectYouTubeAccount();
        });
      }
    }

    _renderPlaylistBar() {
      const html = this.playlists
        .map((p) => `<option value="${escapeHtml(p.id)}" ${p.id === this.activePlaylistId ? "selected" : ""}>${escapeHtml(p.name)} (${p.trackIds.length})</option>`)
        .join("");
      this.dom.playlistSelect.innerHTML = html;
      if (this.dom.floatPlSelect) this.dom.floatPlSelect.innerHTML = html;
      this.dom.deletePlBtn.disabled = this.playlists.length <= 1;
    }

    _renderTrackInfo() {
      const cur = this.getCurrentTrack();
      const pb = this._getPlaybackTrack(cur);
      if (!cur) {
        this.dom.mainArtwork.src = FALLBACK_ART_SVG;
        this.dom.miniArtwork.src = FALLBACK_ART_SVG;
        this.dom.mainTitle.textContent = "Select or Paste an External Track";
        this.dom.miniTitle.textContent = "No Track Selected";
        this.dom.mainArtist.textContent = "YouTube · Spotify · SoundCloud · Direct & Local Audio";
        this.dom.miniArtist.textContent = "Music Studio · Universal";
        this.dom.trackPlatform.textContent = "EXTERNAL MUSIC";
        this.dom.restrictedBanner.classList.remove("visible", "is-info");
        if (this.dom.playPreviewBtn) {
          this.dom.playPreviewBtn.classList.remove("visible");
        }
        if (this.dom.fallbackUploadBtn) {
          this.dom.fallbackUploadBtn.classList.remove("visible");
        }
        this.dom.mainFavBtn.textContent = "♡";
        this.dom.mainFavBtn.classList.remove("active");
        this._syncEmbedStagePosition();
        return;
      }

      const art = cur.thumbnail || FALLBACK_ART_SVG;
      const isFav = this.favorites.has(cur.id);
      this.dom.mainArtwork.src = art;
      this.dom.miniArtwork.src = art;
      this.dom.mainArtwork.onerror = () => { this.dom.mainArtwork.src = FALLBACK_ART_SVG; };
      this.dom.miniArtwork.onerror = () => { this.dom.miniArtwork.src = FALLBACK_ART_SVG; };
      this._renderDiskQueuePreview();

      if (this.dom.mainTitle) {
        this.dom.mainTitle.textContent = cur.title || "Untitled Track";
      }
      this.dom.miniTitle.textContent = cur.title || "Untitled Track";
      this.dom.mainArtist.textContent = `${cur.artist || "External Artist"}${cur.album ? " · " + cur.album : ""}`;
      this.dom.miniArtist.textContent = cur.artist || "External Artist";
      const rawSrcLabel = (pb && (pb.sourceLabel || pb.provider)) || cur.sourceLabel || cur.provider || "EXTERNAL";
      const srcLabel = pb && pb.isPreview && !/preview/i.test(rawSrcLabel)
        ? `30S PROMO PREVIEW · ${rawSrcLabel}`
        : rawSrcLabel;
      this.dom.trackPlatform.textContent = srcLabel.toUpperCase();
      this.dom.trackPlatform.dataset.provider = (pb && pb.provider) || cur.provider || "";
      if (this.dom.diskSourceBadge) {
        this.dom.diskSourceBadge.textContent = srcLabel.toUpperCase();
      }
      if (this.dom.diskNextTrack) {
        const q = this._getPlaybackQueue();
        const curIdx = q.findIndex((t) => t.id === cur.id);
        const nxt = q.length > 1 ? q[(curIdx + 1) % q.length] : null;
        if (nxt && nxt.id !== cur.id) {
          this.dom.diskNextTrack.textContent = `Next: ${nxt.title}`;
          this.dom.diskNextTrack.style.display = "block";
        } else {
          this.dom.diskNextTrack.style.display = "none";
        }
      }

      const showPrevBtn = Boolean(
        this.playbackState === "error" &&
        this._availablePreviewAlternatives &&
        this._availablePreviewAlternatives.length > 0
      );
      if (cur.available === false && pb === cur) {
        this.dom.restrictedMsg.textContent = this.playbackNotice || cur.restrictedReason || "Track cannot be embedded or streamed here.";
        this.dom.restrictedBanner.classList.remove("is-info");
        this.dom.restrictedBanner.classList.add("visible");
        if (this.dom.playPreviewBtn) this.dom.playPreviewBtn.classList.toggle("visible", showPrevBtn);
        if (this.dom.fallbackUploadBtn) {
          this.dom.fallbackUploadBtn.classList.toggle("visible", this.playbackState === "error");
        }
      } else if (cur.restrictedReason || this.playbackNotice) {
        this.dom.restrictedMsg.textContent = this.playbackNotice || cur.restrictedReason;
        this.dom.restrictedBanner.classList.toggle("is-info", this.playbackState !== "error");
        this.dom.restrictedBanner.classList.add("visible");
        if (this.dom.playPreviewBtn) this.dom.playPreviewBtn.classList.toggle("visible", showPrevBtn);
        if (this.dom.fallbackUploadBtn) {
          this.dom.fallbackUploadBtn.classList.toggle("visible", this.playbackState === "error");
        }
      } else {
        this.dom.restrictedBanner.classList.remove("visible", "is-info");
        if (this.dom.playPreviewBtn) this.dom.playPreviewBtn.classList.remove("visible");
        if (this.dom.fallbackUploadBtn) {
          this.dom.fallbackUploadBtn.classList.remove("visible");
        }
      }

      this.dom.mainFavBtn.textContent = isFav ? "♥" : "♡";
      this.dom.mainFavBtn.classList.toggle("active", isFav);
      this._syncEmbedStagePosition();
      this._updateProgressUI();
    }

    _renderTrackList() {
      this._renderPlaylistBar();
      const list = this.dom.playlistList;

      if (this.activeTab === "youtube") {
        this._renderYouTubeAccountBar();
        if (!this.ytAuth.connected) {
          this.dom.trackCountLabel.textContent = "Not Connected";
          list.innerHTML = `<div class="ms-empty-state">Click <strong>Connect YouTube</strong> above to sign in with Google OAuth and browse your playlists &amp; liked videos.</div>`;
          this._renderFloatingTrackList([]);
          return;
        }
        if (this.ytLibLoading && !this.ytActiveCollection && this.ytPlaylists.length === 0) {
          this.dom.trackCountLabel.textContent = "Loading...";
          list.innerHTML = `<div class="ms-empty-state">Loading your YouTube playlists &amp; collections...</div>`;
          return;
        }
        // Collections list view when no playlist is opened
        if (!this.ytActiveCollection) {
          this.dom.trackCountLabel.textContent = `${this.ytPlaylists.length} Collection${this.ytPlaylists.length === 1 ? "" : "s"}`;
          if (this.ytPlaylists.length === 0) {
            list.innerHTML = `<div class="ms-empty-state">No playlists returned for this YouTube channel.</div>`;
            return;
          }
          list.innerHTML = this.ytPlaylists
            .map((col) => {
              const thumb = col.thumbnail || FALLBACK_ART_SVG;
              const cnt = col.itemCount !== null && col.itemCount !== undefined ? `${col.itemCount} videos` : "Collection";
              const priv = col.privacyStatus ? ` · ${escapeHtml(col.privacyStatus)}` : "";
              return `
                <div class="ms-yt-collection-card" data-ytcol="${escapeHtml(col.playlistId)}">
                  <img src="${escapeHtml(thumb)}" alt="" onerror="this.src='${FALLBACK_ART_SVG}'" />
                  <div class="ms-yt-collection-meta">
                    <strong>${escapeHtml(col.title)}</strong>
                    <span>${cnt}${priv}</span>
                  </div>
                  ${col.playableAsIframePlaylist ? `<button type="button" class="ms-pl-btn" data-ytplaycol="${escapeHtml(col.playlistId)}" title="Play entire playlist">▶ Play</button>` : ""}
                </div>
              `;
            })
            .join("");
          list.querySelectorAll("[data-ytcol]").forEach((card) => {
            card.addEventListener("click", (e) => {
              const playBtn = e.target.closest("[data-ytplaycol]");
              const pid = (playBtn || card).getAttribute(playBtn ? "data-ytplaycol" : "data-ytcol");
              const col = this.ytPlaylists.find((c) => c.playlistId === pid);
              if (!col) return;
              if (playBtn) {
                e.stopPropagation();
                this._playYouTubeCollection(col);
              } else {
                this._openYouTubeCollection(col);
              }
            });
          });
          this._renderFloatingTrackList(this.ytCollectionTracks);
          return;
        }
      }

      const tracks = this._getVisibleTracks();
      this.dom.trackCountLabel.textContent = `${tracks.length} Track${tracks.length === 1 ? "" : "s"}`;

      let ytCollectionHeader = "";
      if (this.activeTab === "youtube" && this.ytActiveCollection) {
        ytCollectionHeader = `
          <div class="ms-yt-col-head">
            <button type="button" class="ms-pl-btn" id="msYtBackBtn">← Collections</button>
            <span class="ms-yt-col-title">${escapeHtml(this.ytActiveCollection.title)}</span>
            <button type="button" class="ms-pl-btn" id="msYtPlayColBtn">▶ Play All</button>
          </div>
        `;
      }

      if (tracks.length === 0) {
        const emptyMsgs = {
          search: "Enter a song/artist above and click Search, or paste a YouTube/Spotify/MP3 URL.",
          playlists: "This playlist is empty. Paste a YouTube, Spotify, or MP3 URL and click + Playlist.",
          youtube: this.ytLibLoading ? "Fetching videos from YouTube Data API..." : "No tracks found in this YouTube collection.",
          recent: "No recently played external tracks yet.",
          favorites: "Click ♥ on any track to save it to Favorites.",
        };
        list.innerHTML = ytCollectionHeader + `<div class="ms-empty-state">${emptyMsgs[this.activeTab] || "No tracks found."}</div>`;
        const backBtn = document.getElementById("msYtBackBtn");
        if (backBtn) backBtn.addEventListener("click", () => { this.ytActiveCollection = null; this._renderTrackList(); });
        const playColBtn = document.getElementById("msYtPlayColBtn");
        if (playColBtn) playColBtn.addEventListener("click", () => this._playYouTubeCollection(this.ytActiveCollection));
        return;
      }

      const canRemove = this.activeTab === "playlists" || this.activeTab === "recent";
      list.innerHTML = ytCollectionHeader + tracks
        .map((t, idx) => {
          const isActive = t.id === this.currentTrackId || t.id === this._queueAnchorTrackId;
          const isFav = this.favorites.has(t.id);
          const isUnavail = t.available === false && t.id !== this._queueAnchorTrackId;
          const durText = t.duration > 0 ? formatTime(t.duration) : (t.provider === "spotify" ? "Embed" : "--:--");
          const art = t.thumbnail || FALLBACK_ART_SVG;
          const remHtml = canRemove
            ? `<button type="button" class="ms-item-del" data-rem-id="${escapeHtml(t.id)}" title="Remove">✕</button>`
            : "";
          const badge = escapeHtml(t.sourceLabel || t.provider || "URL");
          return `
            <div class="ms-track-item ${isActive ? "active" : ""} ${isActive && this.isPlaying ? "playing" : ""} ${isUnavail ? "unavailable" : ""}" data-tid="${escapeHtml(t.id)}" role="listitem" title="${escapeHtml(t.restrictedReason || "")}">
              <div class="ms-track-idx">
                <span class="ms-idx-num">${idx + 1}</span>
                <span class="ms-eq-bars" aria-hidden="true"><i></i><i></i><i></i></span>
              </div>
              <img class="ms-item-art" src="${escapeHtml(art)}" alt="" onerror="this.src='${FALLBACK_ART_SVG}'" />
              <div class="ms-item-meta">
                <div class="ms-item-title">${escapeHtml(t.title)}</div>
                <div class="ms-item-sub">
                  <span class="ms-src-tag p-${escapeHtml(t.provider)}">${badge}</span>
                  <span>${escapeHtml(t.artist)}${isUnavail ? " · Unavailable in player" : ""}</span>
                </div>
              </div>
              <div class="ms-item-right">
                <button type="button" class="ms-item-addpl" data-addpl-id="${escapeHtml(t.id)}" title="Add to active playlist">+</button>
                <button type="button" class="ms-item-fav ${isFav ? "active" : ""}" data-fav-id="${escapeHtml(t.id)}" title="Favorite">${isFav ? "♥" : "♡"}</button>
                <span class="ms-item-dur">${durText}</span>
                ${remHtml}
              </div>
            </div>
          `;
        })
        .join("") + (this.activeTab === "youtube" && this.ytNextPageToken ? `<button type="button" class="ms-pl-btn" id="msYtMoreBtn" style="margin-top:6px;">Load More Tracks</button>` : "");

      const backBtn = document.getElementById("msYtBackBtn");
      if (backBtn) backBtn.addEventListener("click", () => { this.ytActiveCollection = null; this._renderTrackList(); });
      const playColBtn = document.getElementById("msYtPlayColBtn");
      if (playColBtn) playColBtn.addEventListener("click", () => this._playYouTubeCollection(this.ytActiveCollection));
      const moreBtn = document.getElementById("msYtMoreBtn");
      if (moreBtn) moreBtn.addEventListener("click", () => this._openYouTubeCollection(this.ytActiveCollection, this.ytNextPageToken, true));

      list.querySelectorAll(".ms-track-item").forEach((el) => {
        el.addEventListener("click", (e) => {
          const addBtn = e.target.closest("[data-addpl-id]");
          if (addBtn) {
            e.stopPropagation();
            const t = this.trackRefs[addBtn.getAttribute("data-addpl-id")];
            if (t) this.addTrackToPlaylist(t, this.activePlaylistId);
            return;
          }
          const favBtn = e.target.closest("[data-fav-id]");
          if (favBtn) {
            e.stopPropagation();
            this.toggleFavorite(favBtn.getAttribute("data-fav-id"));
            return;
          }
          const remBtn = e.target.closest("[data-rem-id]");
          if (remBtn) {
            e.stopPropagation();
            this.removeTrackFromSection(remBtn.getAttribute("data-rem-id"));
            return;
          }
          const tid = el.getAttribute("data-tid");
          if (tid === this.currentTrackId) {
            this.togglePlay();
          } else if (this.trackRefs[tid]) {
            this.playTrack(this.trackRefs[tid]);
          }
        });
      });

      this._renderFloatingTrackList(tracks);
      this._renderDiskQueuePreview();
    }

    _renderDiskQueuePreview() {
      const box = this.dom && this.dom.diskQueuePreview;
      if (!box) return;
      const queue = this._getPlaybackQueue();
      if (!queue || queue.length === 0) {
        // Show clean curved discovery starters hugging the Moon rim matching the reference stack layout
        const starters = [
          { mood: "cinematic", title: "Cinematic Space", sub: "Discover · Soundtracks", grad: "linear-gradient(135deg,#2d364d,#0f1320)" },
          { mood: "dark_ambient", title: "Cosmic Ambient", sub: "Discover · Deep Space", grad: "linear-gradient(135deg,#d8b544,#4d3d12)" },
          { mood: "romantic", title: "Midnight Glow", sub: "Discover · Atmospheric", grad: "linear-gradient(135deg,#b43b4e,#2b111c)" },
        ];
        box.innerHTML = starters
          .map(
            (s, idx) => `
              <button type="button" class="ms-dq-row ms-dq-${idx}" data-dqmood="${s.mood}">
                <span class="ms-dq-thumb-badge" style="background:${s.grad};">♪</span>
                <span class="ms-dq-meta">
                  <strong>${s.title}</strong>
                  <small>${s.sub}</small>
                </span>
              </button>
            `
          )
          .join("");
        box.querySelectorAll("[data-dqmood]").forEach((btn) => {
          btn.addEventListener("click", () => {
            if (this._suppressDiskClick) return;
            this.toggleFloatingLibrary(true);
            this.selectMood(btn.getAttribute("data-dqmood"));
          });
        });
        return;
      }
      const curIdx = queue.findIndex((t) => t.id === this.currentTrackId);
      const upcoming = [];
      for (let i = 1; i <= 3 && i < queue.length; i++) {
        upcoming.push(queue[(Math.max(-1, curIdx) + i) % queue.length]);
      }
      if (upcoming.length === 0) {
        box.innerHTML = "";
        return;
      }
      box.innerHTML = upcoming
        .map((t, idx) => {
          const art = t.thumbnail || FALLBACK_ART_SVG;
          return `
            <button type="button" class="ms-dq-row ms-dq-${idx}" data-dqid="${escapeHtml(t.id)}">
              <img src="${escapeHtml(art)}" alt="" onerror="this.src='${FALLBACK_ART_SVG}'" />
              <span class="ms-dq-meta">
                <strong>${escapeHtml(t.title)}</strong>
                <small>${escapeHtml(t.artist || t.sourceLabel || "Track")}</small>
              </span>
            </button>
          `;
        })
        .join("");
      box.querySelectorAll("[data-dqid]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (this._suppressDiskClick) return;
          const t = this.trackRefs[btn.getAttribute("data-dqid")];
          if (t) this.playTrack(t);
        });
      });
    }

    _renderFloatingTrackList(tracks) {
      const fl = this.dom.floatTrackList;
      if (!fl) return;
      if (this.dom.floatMoodBar) {
        this.dom.floatMoodBar.querySelectorAll("[data-float-mood]").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-float-mood") === this.selectedMood);
        });
      }
      if (this.activeTab === "youtube") {
        if (!this.ytAuth.connected) {
          fl.innerHTML = `<button type="button" class="ms-float-item" id="msFloatYtConBtn"><span class="ms-float-title">Connect YouTube Account</span><span class="ms-float-sub">Authorize read-only access via Google OAuth 2.0</span></button>`;
          const btn = document.getElementById("msFloatYtConBtn");
          if (btn) btn.addEventListener("click", () => { this.openOverlay(); this.connectYouTubeAccount(); });
          return;
        }
        if (!this.ytActiveCollection) {
          if (!this.ytPlaylists || this.ytPlaylists.length === 0) {
            fl.innerHTML = `<div class="ms-float-empty">${this.ytLibLoading ? "Loading YouTube playlists..." : "No YouTube collections found."}</div>`;
            return;
          }
          fl.innerHTML = this.ytPlaylists
            .map((col) => `
              <button type="button" class="ms-float-item" data-fcol="${escapeHtml(col.playlistId)}">
                <span class="ms-float-title">${escapeHtml(col.title)}</span>
                <span class="ms-float-sub">${col.itemCount !== null && col.itemCount !== undefined ? col.itemCount + " videos" : "Collection"} · Click to browse</span>
              </button>
            `)
            .join("");
          fl.querySelectorAll("[data-fcol]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const col = this.ytPlaylists.find((c) => c.playlistId === btn.getAttribute("data-fcol"));
              if (col) this._openYouTubeCollection(col);
            });
          });
          return;
        }
      }
      if (!tracks || tracks.length === 0) {
        fl.innerHTML = `<div class="ms-float-empty">No tracks here — pick a Mood, Search, or paste a URL above.</div>`;
        return;
      }
      fl.innerHTML = tracks
        .slice(0, 20)
        .map((t) => {
          const isActive = t.id === this.currentTrackId;
          return `
            <button type="button" class="ms-float-item ${isActive ? "active" : ""}" data-ftid="${escapeHtml(t.id)}">
              <span class="ms-float-title">${escapeHtml(t.title)}</span>
              <span class="ms-float-sub">${escapeHtml(t.artist || t.sourceLabel || "External")}</span>
            </button>
          `;
        })
        .join("");
      fl.querySelectorAll("[data-ftid]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const tid = btn.getAttribute("data-ftid");
          if (tid === this.currentTrackId) this.togglePlay();
          else if (this.trackRefs[tid]) this.playTrack(this.trackRefs[tid]);
        });
      });
    }

    _syncTransportUI() {
      this.dom.mainPlayGlyph.textContent = this.isPlaying ? "❚❚" : "▶";
      this.dom.mainPlayBtn.classList.toggle("playing", this.isPlaying);
      this.dom.miniPlayBtn.innerHTML = this.isPlaying
        ? `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>`
        : `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`;
      const st = this.playbackState || (this.isPlaying ? "playing" : (this.currentTrackId ? "paused" : "standby"));
      const stateTextMap = {
        standby: "Standby",
        loading: "Loading",
        playing: "Playing",
        paused: "Paused",
        error: "Error",
      };
      this.dom.artworkFrame.classList.toggle("playing", this.isPlaying);
      this.dom.playStateBadge.classList.remove("playing", "loading", "paused", "error");
      if (st !== "standby") {
        this.dom.playStateBadge.classList.add(st);
      }
      this.dom.stateBadgeText.textContent = stateTextMap[st] || "Standby";

      this.dom.shuffleBtn.classList.toggle("active", this.shuffle);
      this.dom.repeatBtn.classList.toggle("active", this.repeatMode !== "off");
      this.dom.repeatBadge.textContent = this.repeatMode === "one" ? "1" : "";

      const volVal = this.muted ? 0 : this.volume;
      this.dom.mainVolume.value = volVal.toFixed(2);
      this.dom.miniVolume.value = volVal.toFixed(2);
      this.dom.mainVolVal.textContent = Math.round(volVal * 100) + "%";
      this.dom.mainMuteBtn.classList.toggle("muted", this.muted);
      this.dom.miniMuteBtn.innerHTML =
        this.muted || volVal === 0
          ? `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/></svg>`
          : `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`;

      if (this.navBtn) {
        this.navBtn.classList.toggle("playing", this.isPlaying);
      }
      const effVol = this.muted ? 0 : this.volume;
      if (this.dom.settingsMusicVol) this.dom.settingsMusicVol.value = effVol.toFixed(2);
      if (this.dom.settingsMusicVolVal) this.dom.settingsMusicVolVal.textContent = Math.round(effVol * 100) + "%";

      const showMini = this.miniVisible && !this.isExpanded;
      this.miniPlayer.classList.toggle("visible", showMini);
      this.miniPlayer.classList.toggle("playing", this.isPlaying);
      this.miniPlayer.classList.toggle("expanded", this.diskExpanded);
      this._applyDiskPosition();
      if (this.dom.diskExpandControlsBtn) {
        this.dom.diskExpandControlsBtn.setAttribute("aria-expanded", String(this.diskExpanded));
      }
      if (this.dom.diskStatusBadge) {
        const diskBadgeMap = {
          standby: "STANDBY",
          loading: "LOADING",
          playing: "NOW PLAYING",
          paused: "PAUSED",
          error: "ERROR",
        };
        this.dom.diskStatusBadge.textContent = diskBadgeMap[st] || "STANDBY";
      }
      if (this.dom.diskExpandControlsBtn) {
        this.dom.diskExpandControlsBtn.innerHTML = this.diskExpanded
          ? `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="m18 15-6-6-6 6"/></svg>`
          : `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>`;
      }
      if (this.dom.floatShuffleBtn) this.dom.floatShuffleBtn.classList.toggle("active", this.shuffle);
      if (this.dom.floatRepeatBtn) this.dom.floatRepeatBtn.classList.toggle("active", this.repeatMode !== "off");
      if (this.dom.floatLibDrawer) {
        this.dom.floatLibDrawer.classList.toggle("open", this.floatingLibOpen && this.diskExpanded);
      }
    }

    _updateProgressUI() {
      const adapter = this._getActiveAdapter();
      const cur = this.getCurrentTrack();
      const st = adapter ? adapter.getState() : { currentTime: 0, duration: 0 };
      const pb = this._getPlaybackTrack(cur);
      const dur = st.duration || (pb && pb.duration) || (cur && cur.duration) || 0;
      const pos = Math.max(0, st.currentTime || 0);
      const ratio = dur > 0 ? Math.max(0, Math.min(1, pos / dur)) : 0;
      const val = Math.round(ratio * 1000);
      this.dom.mainSeek.value = val;
      this.dom.miniSeek.value = val;
      this.dom.miniFill.style.width = (ratio * 100).toFixed(2) + "%";
      this.dom.mainSeek.style.setProperty("--seek-pct", (ratio * 100).toFixed(2) + "%");
      this.dom.timeCurrent.textContent = formatTime(pos);
      this.dom.timeTotal.textContent = dur > 0 ? formatTime(dur) : "--:--";
      if (this.dom.diskTime) {
        this.dom.diskTime.textContent = `${formatTime(pos)} / ${dur > 0 ? formatTime(dur) : "--:--"}`;
      }
    }

    setVisualizerStyle(styleId) {
      const valid = ["bars", "waves", "circular", "particles", "neon", "galaxy"];
      if (!valid.includes(styleId) || styleId === this.vizStyle) return;
      this._prevVizStyle = this.vizStyle;
      this.vizStyle = styleId;
      this._vizTransition = 0.0;
      if (this.spaceRenderer && typeof this.spaceRenderer.setVizStyle === "function") {
        this.spaceRenderer.setVizStyle(this.vizStyle);
      }
      if (typeof this.options.onVizStyleChange === "function") {
        this.options.onVizStyleChange(this.vizStyle);
      }
      this._syncVizStyleUI();
      this._saveState();
      const meta = global.AudioVisualizerEngine && global.AudioVisualizerEngine.VIZ_STYLES
        ? global.AudioVisualizerEngine.VIZ_STYLES.find((s) => s.id === styleId)
        : null;
      if (meta) this.onStatus(`Visualizer: ${meta.label}`);
    }

    _syncVizStyleUI() {
      if (!this.dom || !this.dom.vizStyleBar) return;
      this.dom.vizStyleBar.querySelectorAll("[data-viz-style]").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-viz-style") === this.vizStyle);
      });
    }

    sampleAudioFrame(tNowSec) {
      if (this._lastAudioFrame && Math.abs(tNowSec - this._lastAudioSampleSec) < 0.006) {
        return this._lastAudioFrame;
      }
      this._lastAudioSampleSec = tNowSec;
      const pb = this._getPlaybackTrack();
      const provider = pb ? pb.provider : "none";
      const adapter = this._getActiveAdapter();
      const st = adapter && typeof adapter.getState === "function" ? adapter.getState() : null;
      const playbackMeta = {
        volume: this.volume,
        muted: this.muted,
        currentTime: st ? Number(st.currentTime) || 0 : 0,
      };
      const frame = this.audioEngine
        ? this.audioEngine.sample(tNowSec, this.isPlaying, provider, playbackMeta)
        : {
            playing: this.isPlaying,
            mode: "standby",
            reason: "Standby",
            subBass: 0.06,
            bass: 0.08,
            lowMid: 0.08,
            vocals: 0.07,
            mid: 0.08,
            treble: 0.06,
            energy: this.isPlaying ? 0.4 : 0.1,
            centroid: 0.35,
            beat: false,
            beatPulse: 0,
            bins: this.specPeaks,
            peaks: this.specPeaks,
            waveform: new Float32Array(128),
          };
      this._lastAudioFrame = frame;
      if (this.dom && this.dom.floatTelemetry) {
        const prefix = frame.mode === "live_fft" ? "●" : frame.mode === "fallback" ? "◐" : "○";
        const shortLabel =
          frame.mode === "live_fft"
            ? `${prefix} Live Web Audio FFT`
            : frame.mode === "fallback"
              ? `${prefix} Ambient Sync Fallback`
              : `${prefix} Standby`;
        if (this.dom.floatTelemetry.textContent !== shortLabel) {
          this.dom.floatTelemetry.textContent = shortLabel;
          this.dom.floatTelemetry.className = `ms-float-telemetry m-${frame.mode}`;
        }
      }
      return frame;
    }

    _drawVisualizerStylePass(ctx, vw, vh, styleId, audioFrame, tNow, dt, alpha) {
      if (alpha <= 0.01 || !global.AudioVisualizerEngine || typeof global.AudioVisualizerEngine.drawStageStyle !== "function") {
        return;
      }
      global.AudioVisualizerEngine.drawStageStyle(
        ctx,
        0,
        0,
        vw,
        vh,
        styleId,
        audioFrame,
        tNow,
        dt,
        this._vizStageState,
        alpha,
        { mirrorBars: false, maxBars: 56, barGap: 3, ampScale: 1.0 }
      );
    }

    _renderArtworkCircularSpectrum(audioFrame, tNow) {
      const ac = this.dom && this.dom.artworkVizCanvas;
      if (!ac) return;
      const ctx = ac.getContext("2d");
      const w = ac.width;
      const h = ac.height;
      ctx.clearRect(0, 0, w, h);

      const isCircular = this.vizStyle === "circular" || this._prevVizStyle === "circular";
      const circSpaceEnabled = Boolean(this.vizConfig && this.vizConfig.circularSpectrum && this.vizConfig.circularSpectrum.enabled);
      if (!isCircular && !circSpaceEnabled && !this.isPlaying) return;

      const styleWeight = this.vizStyle === "circular"
        ? (this._vizTransition < 1 ? this._vizTransition : 1)
        : (this._prevVizStyle === "circular" ? 1 - this._vizTransition : (circSpaceEnabled ? 0.48 : 0.22));
      if (styleWeight <= 0.02) return;

      const cx = w * 0.5;
      const cy = h * 0.5;
      const innerR = w * 0.35;
      const bass = Number(audioFrame.bass ?? 0.06);
      const treble = Number(audioFrame.treble ?? 0.05);
      const beatPulse = Number(audioFrame.beatPulse ?? 0);
      const bins = audioFrame.bins || this.specPeaks;
      const rays = 72;

      ctx.save();
      ctx.globalAlpha = styleWeight;
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";

      // Sub-bass pulsing aura ring around album cover
      const haloR = innerR * (1.04 + bass * 0.14 + beatPulse * 0.08);
      const ringGrad = ctx.createRadialGradient(cx, cy, innerR * 0.86, cx, cy, haloR * 1.32);
      ringGrad.addColorStop(0, `rgba(176, 146, 255, ${0.08 + bass * 0.25})`);
      ringGrad.addColorStop(0.55, `rgba(255, 214, 146, ${0.05 + beatPulse * 0.18})`);
      ringGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = ringGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR * 1.32, 0, Math.PI * 2);
      ctx.fill();

      for (let i = 0; i < rays; i++) {
        const ang = (i / rays) * Math.PI * 2 + tNow * (0.28 + bass * 0.35);
        const sym = i < rays / 2 ? i / (rays / 2) : (rays - 1 - i) / (rays / 2);
        const bIdx = Math.min(bins.length - 1, Math.floor(sym * (bins.length - 1)));
        const val = Math.max(0.04, bins[bIdx] || 0.04);
        const len = 3 + val * (w * 0.145) * (audioFrame.playing ? 1.0 + bass * 0.28 : 0.3);
        const cA = Math.cos(ang);
        const sA = Math.sin(ang);
        const x1 = cx + cA * haloR;
        const y1 = cy + sA * haloR;
        const x2 = cx + cA * (haloR + len);
        const y2 = cy + sA * (haloR + len);

        ctx.strokeStyle = sym < 0.35
          ? `rgba(255, 218, 142, ${0.32 + val * 0.62})`
          : `rgba(164, 198, 255, ${0.28 + val * 0.62})`;
        ctx.lineWidth = sym < 0.35 ? 2.4 : 1.7;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        if (val > 0.56 || (sym > 0.72 && treble > 0.35)) {
          ctx.fillStyle = `rgba(255, 255, 255, ${0.4 + val * 0.55})`;
          ctx.beginPath();
          ctx.arc(x2, y2, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    _renderVisualizers(tNow) {
      if (!this.isExpanded) return;

      const dt = this._vizLastFrameAt > 0 ? Math.min(0.06, Math.max(0.001, tNow - this._vizLastFrameAt)) : 0.016;
      this._vizLastFrameAt = tNow;

      if (this._vizTransition < 1.0) {
        this._vizTransition = Math.min(1.0, this._vizTransition + dt * 2.4);
      }

      const audioFrame = this.sampleAudioFrame(tNow);

      const bins = audioFrame.bins.length;
      if (this.specPeaks.length !== bins) this.specPeaks = new Float32Array(bins);
      for (let i = 0; i < bins; i++) {
        this.specPeaks[i] = audioFrame.bins[i];
      }

      // Telemetry badges & live Bass/Mid/Treble meters
      if (this.dom.audioAnalysisBadge) {
        const prefix =
          audioFrame.mode === "live_fft"
            ? "●"
            : audioFrame.mode === "fallback"
              ? "◐"
              : "○";
        const label = `${prefix} ${audioFrame.reason}`;
        if (this._lastTelemetryText !== label) {
          this._lastTelemetryText = label;
          this.dom.audioAnalysisBadge.textContent = label;
          this.dom.audioAnalysisBadge.className = `ms-telemetry-badge m-${audioFrame.mode}`;
          if (this.dom.showcaseTelemetry) {
            this.dom.showcaseTelemetry.textContent =
              audioFrame.mode === "live_fft"
                ? "● Live Web Audio FFT"
                : audioFrame.mode === "fallback"
                  ? "◐ Playback Sync (PCM Restricted)"
                  : "○ Standby";
            this.dom.showcaseTelemetry.className = `ms-showcase-telemetry m-${audioFrame.mode}`;
          }
        }
      }
      if (this.vizPanelOpen) {
        if (this.dom.meterBass) this.dom.meterBass.style.width = Math.round(audioFrame.bass * 100) + "%";
        if (this.dom.meterMid) this.dom.meterMid.style.width = Math.round(audioFrame.mid * 100) + "%";
        if (this.dom.meterTreble) this.dom.meterTreble.style.width = Math.round(audioFrame.treble * 100) + "%";
      }

      // Circular spectrum around album artwork stage
      this._renderArtworkCircularSpectrum(audioFrame, tNow);

      const vc = this.dom.vizCanvas;
      if (vc) {
        const vctx = vc.getContext("2d");
        const vw = vc.width;
        const vh = vc.height;
        vctx.clearRect(0, 0, vw, vh);

        const mix = this._vizTransition;
        const sm = mix * mix * (3 - 2 * mix);
        if (sm < 0.999 && this._prevVizStyle !== this.vizStyle) {
          this._drawVisualizerStylePass(vctx, vw, vh, this._prevVizStyle, audioFrame, tNow, dt, 1.0 - sm);
        }
        this._drawVisualizerStylePass(vctx, vw, vh, this.vizStyle, audioFrame, tNow, dt, sm);
      }

      if (this.spaceRenderer) {
        this.spaceRenderer.render(tNow * 1000, audioFrame);
      } else {
        const ac = this.dom.ambientCanvas;
        const aw = ac.clientWidth || global.innerWidth;
        const ah = ac.clientHeight || global.innerHeight;
        if (ac.width !== aw || ac.height !== ah) {
          ac.width = aw;
          ac.height = ah;
        }
        const actx = ac.getContext("2d");
        actx.clearRect(0, 0, aw, ah);
      }
      if (this.magicMode && this.magicCanvas) {
        this.magicCanvas.render(tNow, dt, audioFrame);
      }
    }

    toggleMagicMode(force, opts = {}) {
      const silent = Boolean(opts && opts.silent);
      const next = typeof force === "boolean" ? force : !this.magicMode;
      this.magicMode = next;
      if (this.overlay) {
        this.overlay.classList.toggle("ms-magic-active", next);
      }
      if (this.dom.magicModeBtn) {
        this.dom.magicModeBtn.classList.toggle("active", next);
      }
      if (next) {
        this._toggleSpacePanel(false);
        this._toggleVizPanel(false);
        this._toggleSettingsPanel(false);
        if (this.magicCanvas) {
          this.magicCanvas.resize();
          if (typeof this.magicCanvas.setTheme === "function" && this.spaceConfig) {
            this.magicCanvas.setTheme(this.spaceConfig.environment || "galaxy");
          }
          if (this.magicCanvas.spellCount === 0) {
            const w = this.magicCanvas.width || global.innerWidth || 1280;
            const h = this.magicCanvas.height || global.innerHeight || 720;
            this.magicCanvas.castAt(w * 0.5, h * 0.45);
          }
        }
        this._ensureTickerRunning();
        if (!silent) {
          this.onStatus("Enchanted Magic Mode active — click Magic again to clear & exit");
        }
      } else {
        if (this.magicCanvas) {
          this.magicCanvas.clear(false);
        }
        this._magicLastPtr = null;
        if (!silent) {
          this.onStatus("Magic Mode turned off & cleared");
        }
      }
      if (this.onMagicModeChange) {
        try {
          this.onMagicModeChange(next, this.spaceConfig ? this.spaceConfig.environment : "galaxy");
        } catch (_) {}
      }
      return this.magicMode;
    }

    _ensureTickerRunning() {
      if (!this.rafId) {
        this._startTicker();
      }
    }

    _renderDiskRing(tNow) {
      const rc = this.dom && this.dom.diskRingCanvas;
      if (!rc || !this.miniVisible || this.isExpanded) return;
      const ctx = rc.getContext("2d");
      const w = rc.width;
      const h = rc.height;
      const cx = w * 0.44;
      const cy = h * 0.52;
      const diskR = 148; // Massive 296px luminous Moon rising from lower-left desktop edge!
      const arcR = diskR + 18; // Outer concentric orbital track ring
      ctx.clearRect(0, 0, w, h);

      const audio = this.sampleAudioFrame(tNow);
      const reactGain = this.isPlaying ? Math.max(0.18, audio.energy) : 0.05;
      const dt = 0.016;

      if (this.isPlaying) {
        this._moonDiskAngle += dt * (0.014 + audio.energy * 0.012);
      }

      // 1. Clean Silvery-White Lunar Rim Atmospheric Glow
      const haloR = diskR * (1.28 + (this.isPlaying ? audio.bass * 0.18 + audio.beatPulse * 0.12 : 0.015 * Math.sin(tNow * 1.2)));
      const aura = ctx.createRadialGradient(cx - 14, cy - 14, diskR * 0.88, cx, cy, haloR);
      aura.addColorStop(0, `rgba(255, 255, 255, ${(0.34 + reactGain * 0.36).toFixed(3)})`);
      aura.addColorStop(0.45, `rgba(218, 228, 248, ${(0.14 + reactGain * 0.18).toFixed(3)})`);
      aura.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Crisp Photorealistic Rocky Moon Sphere inside the center
      if (global.SpaceEnvironmentRenderer && global.SpaceEnvironmentRenderer.drawSharedMoonOrb) {
        const glowLift = 0.96 + (this.isPlaying ? audio.bass * 0.5 + audio.beatPulse * 0.35 : 0);
        global.SpaceEnvironmentRenderer.drawSharedMoonOrb(ctx, cx, cy, diskR, this._moonDiskAngle, glowLift);
      }

      // 3. Thin Concentric Orbital Track Arc around the Moon's right rim
      const startAng = -Math.PI * 0.44;
      const endAng = Math.PI * 0.42;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(cx, cy, arcR, startAng, endAng);
      ctx.stroke();

      // 4. Radiant White Active Segment & Luminous Orbital Dot aligned at NOW PLAYING
      const activeDotAng = -Math.PI * 0.22;
      const segGlowAlpha = 0.62 + (this.isPlaying ? audio.energy * 0.36 + audio.beatPulse * 0.2 : 0.08);
      ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(0.98, segGlowAlpha).toFixed(3)})`;
      ctx.lineWidth = 1.85;
      ctx.beginPath();
      ctx.arc(cx, cy, arcR, startAng + 0.14, activeDotAng);
      ctx.stroke();

      const dxActive = cx + Math.cos(activeDotAng) * arcR;
      const dyActive = cy + Math.sin(activeDotAng) * arcR;
      const glowRad = 12 + (this.isPlaying ? audio.beatPulse * 6 : 0);
      const dotGlow = ctx.createRadialGradient(dxActive, dyActive, 0, dxActive, dyActive, glowRad);
      dotGlow.addColorStop(0, "rgba(255, 255, 255, 1)");
      dotGlow.addColorStop(0.45, "rgba(255, 255, 255, 0.55)");
      dotGlow.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = dotGlow;
      ctx.beginPath();
      ctx.arc(dxActive, dyActive, glowRad, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(dxActive, dyActive, 4.2 + (this.isPlaying ? audio.beatPulse * 1.1 : 0), 0, Math.PI * 2);
      ctx.fill();

      // 5. Three Orbital Anchor Dots along the arc aligned beside each stacked song row
      const queueAngles = [-0.04, 0.16, 0.36];
      for (let i = 0; i < queueAngles.length; i++) {
        const qa = queueAngles[i];
        const qx = cx + Math.cos(qa) * arcR;
        const qy = cy + Math.sin(qa) * arcR;
        ctx.fillStyle = `rgba(235, 240, 255, ${(0.58 - i * 0.13).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(qx, qy, 3.4 - i * 0.35, 0, Math.PI * 2);
        ctx.fill();
      }

      // 6. Subtle expanding white atmospheric beat wave ripple on strong beats
      if (this.isPlaying && (audio.beat || (audio.bass > 0.44 && tNow - this._lastDiskBeatAt > 0.52)) && this._diskWaves.length < 3) {
        this._lastDiskBeatAt = tNow;
        this._diskWaves.push({ r: arcR, alpha: 0.28 + audio.bass * 0.24 });
      }
      for (let i = this._diskWaves.length - 1; i >= 0; i--) {
        const wv = this._diskWaves[i];
        wv.r += dt * (28 + audio.bass * 24);
        wv.alpha -= dt * 0.55;
        if (wv.alpha <= 0.01 || wv.r > w * 0.54) {
          this._diskWaves.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = `rgba(255, 255, 255, ${wv.alpha.toFixed(3)})`;
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.arc(cx, cy, wv.r, startAng, endAng);
        ctx.stroke();
      }
    }

    _startTicker() {
      const tick = (now) => {
        const tSec = now * 0.001;
        if (this.isPlaying) {
          this._updateProgressUI();
        }
        if (this.miniVisible && !this.isExpanded) {
          this._renderDiskRing(tSec);
        }
        if (this.isExpanded) {
          this._renderVisualizers(tSec);
        }
        if (!this.isExpanded && !this.miniVisible && !this.isPlaying) {
          this.rafId = null;
          return;
        }
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }
  }

  global.MusicStudio = MusicStudio;
  global.MusicStudioAdapters = {
    BaseSourceAdapter,
    YouTubeSourceAdapter,
    SpotifySourceAdapter,
    SoundCloudSourceAdapter,
    DirectAudioAdapter,
    SourceAdapterRegistry,
  };
})(window);
