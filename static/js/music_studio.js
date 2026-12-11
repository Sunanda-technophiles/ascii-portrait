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
            if (this.callbacks.onPlaybackState) {
              this.callbacks.onPlaybackState(
                "paused",
                "Press ▶ inside the YouTube player or Play again if browser autoplay paused playback."
              );
            }
          }
        } catch (_) {}
      }, 2800);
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
          }
          if (isPlaylist) {
            vars.listType = "playlist";
            vars.list = track.mediaId;
          }

          this._bootTrackKey = `${track.kind}:${track.mediaId}`;
          this._bootKind = track.kind || "video";
          this.pendingVol = { vol: volume, muted };

          const initFailTimer = setTimeout(() => {
            if (!this.ready) {
              const targetTrack = this._activeTrack || track;
              this._destroyPlayer();
              if (this.callbacks.onRestricted) {
                this.callbacks.onRestricted(
                  targetTrack,
                  "YouTube player timed out initializing. Check network or try another public YouTube link."
                );
              }
              resolve(null);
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
                  }
                  resolve(this.player);
                },
                onStateChange: (ev) => {
                  const state = ev.data;
                  if (state === YT.PlayerState.PLAYING) {
                    this._clearAutoplayCheck();
                    this._playing = true;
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
                  const reasons = {
                    2: "Invalid YouTube video or playlist ID.",
                    5: "YouTube HTML5 player encountered a rendering error.",
                    100: "Video or playlist was removed or marked private on YouTube.",
                    101: "Owner disabled embedded playback outside YouTube.",
                    150: "Video is restricted from embedded or regional playback.",
                  };
                  const msg = reasons[ev.data] || `YouTube playback error (code ${ev.data}).`;
                  if (this.callbacks.onRestricted) {
                    this.callbacks.onRestricted(this._activeTrack || track, msg);
                  }
                },
              },
            };
            if (!isPlaylist) {
              playerOpts.videoId = track.mediaId;
            }
            this.player = new YT.Player("msYtInnerTarget", playerOpts);
          } catch (err) {
            clearTimeout(initFailTimer);
            this._destroyPlayer();
            if (this.callbacks.onRestricted) {
              this.callbacks.onRestricted(track, err.message || "Could not initialize YouTube player.");
            }
            resolve(null);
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
                const d = e && e.data ? e.data : {};
                this._playing = !d.isPaused;
                this._pos = (Number(d.position) || 0) / 1000;
                this._dur = (Number(d.duration) || 0) / 1000;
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
      if (this.controller && typeof this.controller.pause === "function") {
        try {
          this.controller.pause();
        } catch (_) {}
      }
      if (this.hostEl) this.hostEl.classList.remove("active");
    }

    seek(sec) {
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
   * Direct Public Audio Stream Adapter (MP3, WAV, OGG)
   * Keeps same-origin/CORS audio on a Web Audio element while non-CORS streams use a clean
   * HTMLAudioElement synchronously on click so neither CORS nor user-gesture timing breaks playback.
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
      this._corsCache = new Map();
    }

    canHandleUrl(url) {
      return /^https?:\/\/.+\.(mp3|wav|ogg)(\?.*)?$/i.test(url || "");
    }

    _wireAudioEvents(el) {
      el.addEventListener("loadstart", () => {
        if (el !== this.audio) return;
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");
      });
      el.addEventListener("waiting", () => {
        if (el !== this.audio || el.paused) return;
        if (this.callbacks.onPlaybackState) this.callbacks.onPlaybackState("loading");
      });
      el.addEventListener("canplay", () => {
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
        const code = el.error ? el.error.code : 0;
        const msgMap = {
          1: "Audio loading was aborted.",
          2: "Network error while streaming audio URL.",
          3: "Audio stream decoding failed or file is corrupted.",
          4: "Audio format unsupported or stream URL unreachable (HTTP 403/404).",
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

      if (this.audioEngine) {
        this.audioEngine.resumeContext();
      }

      // Same-origin/blob/data streams use corsAudio (+ live Web Audio FFT);
      // third-party public MP3/WAV/OGG streams use plainAudio immediately without preflight CORS errors.
      const nextEl = sameOrigin && this.audioEngine ? this.corsAudio : this.plainAudio;
      const prevEl = nextEl === this.corsAudio ? this.plainAudio : this.corsAudio;
      prevEl.pause();
      if (nextEl === this.corsAudio && this.audioEngine) {
        this.corsAudio.crossOrigin = "anonymous";
        this.audioEngine.corsSupported = this.audioEngine._ensureGraphForAudio(this.corsAudio);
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
      } catch (err) {
        this._playing = false;
        if (err && err.name === "NotAllowedError") {
          if (this.callbacks.onPlaybackState) {
            this.callbacks.onPlaybackState("paused", "Browser blocked autoplay — click ▶ Play to start the audio.");
          }
          return;
        }
        if (this.callbacks.onRestricted) {
          this.callbacks.onRestricted(
            track,
            err && err.message ? err.message : "Could not play direct MP3/WAV/OGG stream."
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
            environment: "moon",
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

      const defaultViz = global.AudioVisualizerEngine
        ? global.AudioVisualizerEngine.DEFAULT_VIZ_CONFIG
        : {};
      this.vizConfig = {};
      const savedViz = saved.vizConfig && typeof saved.vizConfig === "object" ? saved.vizConfig : {};
      for (const [k, defVal] of Object.entries(defaultViz)) {
        this.vizConfig[k] = { ...defVal, ...(savedViz[k] && typeof savedViz[k] === "object" ? savedViz[k] : {}) };
      }
      this.vizPanelOpen = false;
      this.audioEngine = global.AudioVisualizerEngine ? new global.AudioVisualizerEngine() : null;

      this.searchResults = [];
      this.searchWarnings = [];
      this.providerCaps = { youtube_search: false, spotify_search: false, youtube_embed: true, spotify_embed: true, direct_audio: true };

      this.activeTab = "playlists"; // search | playlists | recent | favorites
      this.searchProvider = "all";
      this.searchQuery = "";
      this.currentTrackId = this.recentIds[0] || this.playlists[0].trackIds[0] || null;
      this.isPlaying = false;
      this.playbackState = "standby"; // standby | loading | playing | paused | error
      this.playbackNotice = "";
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
      this.specPeaks = new Float32Array(48);
      this.rafId = null;

      this.registry = new SourceAdapterRegistry();
      this.registry.register(new YouTubeSourceAdapter());
      this.registry.register(new SpotifySourceAdapter());
      this.registry.register(new DirectAudioAdapter(this.audioEngine));

      this._buildDOM();
      if (global.SpaceEnvironmentRenderer && this.dom.ambientCanvas) {
        this.spaceRenderer = new global.SpaceEnvironmentRenderer(this.dom.ambientCanvas, this.spaceConfig);
        this.spaceRenderer.setVizConfig(this.vizConfig);
      }
      this._syncSpaceControlsUI();
      this._renderVizControlsList();
      this._syncSettingsUI();
      this._applyDiskPosition();
      this._mountAdapters();
      this._bindDOMEvents();
      this._bindIntroContinuity();
      this._fetchProviderCaps();
      this._renderTrackInfo();
      this._renderPlaylistBar();
      this._renderTrackList();
      this._syncTransportUI();
      this._startTicker();
    }

    _loadState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw);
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
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            trackRefs: this.trackRefs,
            playlists: this.playlists,
            activePlaylistId: this.activePlaylistId,
            favorites: Array.from(this.favorites),
            recentIds: this.recentIds,
            volume: this.volume,
            muted: this.muted,
            shuffle: this.shuffle,
            repeatMode: this.repeatMode,
            selectedMood: this.selectedMood,
            diskExpanded: this.diskExpanded,
            floatingLibOpen: this.floatingLibOpen,
            diskPosition: this.diskPosition,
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
          if (this.repeatMode === "one") {
            this.seek(0);
            this.playCurrentTrack();
          } else {
            this.next(true);
          }
        },
        onMetadata: (track) => {
          if (track && track.id) {
            this.trackRefs[track.id] = track;
            this._saveState();
            this._renderTrackInfo();
            this._renderTrackList();
          }
        },
        onTrackInfoUpdate: (track, patch) => {
          if (!track || !track.id || !patch) return;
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
          if (track && track.id && this.trackRefs[track.id]) {
            this.trackRefs[track.id].available = false;
            this.trackRefs[track.id].restrictedReason = msg;
            this._saveState();
          }
          this.isPlaying = false;
          this.playbackState = "error";
          this.playbackNotice = msg;
          this._setUrlFeedback(msg, "error");
          this._renderTrackInfo();
          this._renderTrackList();
          this._syncTransportUI();
          this.onStatus(msg);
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
        this.navBtn.title = "Toggle Floating Music Panel (U)";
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
                <a id="msRestrictedExtLink" href="#" target="_blank" rel="noopener noreferrer">Open Source ↗</a>
              </div>

              <div class="ms-viz-stage-wrap">
                <div class="ms-showcase-telemetry" id="msShowcaseTelemetry">○ Standby</div>
                <canvas class="ms-visualizer-canvas" id="msVisualizerCanvas" width="520" height="58"></canvas>
              </div>

              <div class="ms-track-meta">
                <div class="ms-track-titles">
                  <div class="ms-meta-badges">
                    <span class="ms-genre-pill" id="msTrackPlatform">EXTERNAL MUSIC</span>
                    <a class="ms-ext-link" id="msOpenSourceLink" href="#" target="_blank" rel="noopener noreferrer" style="display:none;">Source ↗</a>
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
                </select>
                <button type="button" class="ms-upload-btn" id="msSearchGoBtn">Search</button>
              </div>

              <div class="ms-url-bar">
                <input type="url" id="msUrlInput" placeholder="Paste YouTube, Spotify Track/Album/Playlist, or MP3/WAV/OGG URL..." aria-label="Paste music URL" />
                <button type="button" class="ms-url-btn" id="msUrlPlayBtn" title="Resolve, add to playlist, and play URL">Play Link</button>
                <button type="button" class="ms-url-btn secondary" id="msUrlAddPlBtn" title="Resolve and add to active playlist">+ Playlist</button>
              </div>
              <div class="ms-url-feedback" id="msUrlFeedback" role="status" aria-live="polite"></div>

              <div class="ms-mood-strip" id="msMoodBar" role="group" aria-label="Discover Music Moods">
                ${MUSIC_MOODS.map((m) => `<button type="button" class="ms-mood-chip" data-mood="${m.id}" title="Discover ${escapeHtml(m.label)} music">${escapeHtml(m.label)}</button>`).join("")}
              </div>

              <div class="ms-provider-status" id="msProviderStatusBar"></div>

              <div class="ms-filter-row" role="tablist" aria-label="Music sections">
                <button type="button" class="ms-filter-pill" data-tab="search">Search Results</button>
                <button type="button" class="ms-filter-pill active" data-tab="playlists">Playlists</button>
                <button type="button" class="ms-filter-pill" data-tab="recent">Recent</button>
                <button type="button" class="ms-filter-pill" data-tab="favorites">Favorites</button>
                <span class="ms-track-count" id="msTrackCountLabel">0 Tracks</span>
              </div>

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
            <button type="button" class="ms-filter-pill" data-float-tab="search">Search</button>
            <button type="button" class="ms-filter-pill active" data-float-tab="playlists">Playlists</button>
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
        vizCanvas: document.getElementById("msVisualizerCanvas"),
        mediaStage: document.getElementById("msMediaStage"),
        artworkStage: document.getElementById("msArtworkStage"),
        embedStage: document.getElementById("msEmbedStage"),
        artworkHalo: document.getElementById("msArtworkHalo"),
        artworkFrame: document.getElementById("msArtworkFrame"),
        mainArtwork: document.getElementById("msMainArtwork"),
        restrictedBanner: document.getElementById("msRestrictedBanner"),
        restrictedMsg: document.getElementById("msRestrictedMsg"),
        restrictedExtLink: document.getElementById("msRestrictedExtLink"),
        trackPlatform: document.getElementById("msTrackPlatform"),
        openSourceLink: document.getElementById("msOpenSourceLink"),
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

    _applyDiskPosition() {
      if (!this.miniPlayer) return;
      if (this.diskPosition && global.innerWidth > 640) {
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
      this.overlay.setAttribute("data-space-env", cfg.environment || "moon");
    }

    _updateSpaceConfig(partial, statusText = null) {
      this.spaceConfig = { ...this.spaceConfig, ...partial };
      if (this.spaceRenderer) {
        this.spaceRenderer.setConfig(partial);
      }
      this._saveState();
      this._syncSpaceControlsUI();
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
          } else if (!this.miniVisible) {
            this.miniVisible = true;
            this.toggleDiskExpanded(true);
          } else {
            this.toggleDiskExpanded();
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
        const dur = st.duration || (cur && cur.duration) || 0;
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
                environment: "moon",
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

      document.addEventListener("keydown", (e) => {
        const tag = (e.target && e.target.tagName) || "";
        if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
        this.userHasInteracted = true;
        if (e.key === "u" || e.key === "U") {
          if (this.isExpanded) {
            this.minimizeToPortrait();
          } else if (!this.miniVisible) {
            this.miniVisible = true;
            this.toggleDiskExpanded(true);
          } else {
            this.toggleDiskExpanded();
          }
        } else if (e.key === "Escape") {
          if (this.isExpanded) {
            if (this.spacePanelOpen) {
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
      // Never use display:none on active YouTube/Spotify embeds so playback persists in Mini Player mode.
      const cur = this.getCurrentTrack();
      const isEmbed = Boolean(cur && (cur.provider === "youtube" || cur.provider === "spotify") && cur.available !== false);
      this.dom.artworkStage.style.display = isEmbed ? "none" : "grid";
      this.dom.embedStage.style.display = isEmbed ? "block" : "none";
      const keepMiniEmbedAlive =
        !this.isExpanded &&
        isEmbed &&
        (this.isPlaying || this.playbackState === "loading" || cur.provider === "spotify");
      this.overlay.classList.toggle("ms-minimized-embed", keepMiniEmbedAlive);
    }

    getCurrentTrack() {
      return this.currentTrackId ? (this.trackRefs[this.currentTrackId] || null) : null;
    }

    _getActiveAdapter() {
      const cur = this.getCurrentTrack();
      return cur ? this.registry.get(cur.provider) : null;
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
        if (/^(www\.|m\.|music\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com|open\.spotify\.com)(\/|$)/i.test(text)) {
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

        const validList = /^[A-Za-z0-9_-]{6,80}$/.test(listId) ? listId : "";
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

      const extMatch = pathClean.match(/\.(mp3|wav|ogg)$/i);
      if (extMatch) {
        const fmt = extMatch[1].toUpperCase();
        const rawName = decodeURIComponent((pathClean.split("/").pop() || "Audio Stream")).replace(/\.(mp3|wav|ogg)$/i, "");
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

      throw new Error("Unsupported link format. Paste a YouTube, Spotify, or direct MP3/WAV/OGG URL.");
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
          if (srv.title && (cur.title === "YouTube Track" || cur.title === "YouTube Playlist" || cur.title.startsWith("Spotify "))) {
            cur.title = srv.title;
          }
          if (srv.artist && (cur.artist === "YouTube" || cur.artist === "YouTube Playlist" || cur.artist === "Spotify")) {
            cur.artist = srv.artist;
          }
          if (srv.thumbnail && !cur.thumbnail) cur.thumbnail = srv.thumbnail;
          if (srv.duration > 0 && !cur.duration) cur.duration = srv.duration;
          if (srv.available === false && srv.restrictedReason && this.playbackState !== "playing") {
            cur.available = false;
            cur.restrictedReason = srv.restrictedReason;
            if (this.currentTrackId === trackId) {
              this.playbackState = "error";
              this.isPlaying = false;
              this.playbackNotice = srv.restrictedReason;
              this._setUrlFeedback(srv.restrictedReason, "error");
              this._syncTransportUI();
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
      this._renderVizControlsList();
      this._syncSettingsUI();
      this._renderTrackInfo();
      this._renderPlaylistBar();
      this._renderTrackList();
      this._syncTransportUI();
      this.onStatus(clearLibrary ? "Music Studio & library reset to factory defaults" : "Music Studio settings reset to defaults (library preserved)");
    }

    playTrack(track, opts = {}) {
      if (!track || !track.id) return;
      this.userHasInteracted = true;
      this._fadeOutLock = false;
      this.playbackNotice = "";
      this.trackRefs[track.id] = track;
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

      this.currentTrackId = track.id;
      this.miniVisible = true;
      this._recordRecent(track.id);
      this._saveState();

      if (track.available === false) {
        this.isPlaying = false;
        this.playbackState = "error";
        this.playbackNotice = track.restrictedReason || "Track unavailable";
        this._renderTrackInfo();
        this._renderTrackList();
        this._syncEmbedStagePosition();
        this._syncTransportUI();
        this.onStatus(this.playbackNotice);
        return;
      }

      this.isPlaying = false;
      this.playbackState = "loading";
      this._renderTrackInfo();
      this._renderTrackList();
      this._syncEmbedStagePosition();
      this._syncTransportUI();
      this._ensureTickerRunning();

      const useFadeIn = (opts.fadeIn !== undefined ? opts.fadeIn : this.introMusicConfig.fadeIn) && !this.muted;
      if (useFadeIn && typeof adapter.fadeTo === "function") {
        adapter.play(track, 0, { volume: 0.02, muted: this.muted });
        adapter.fadeTo(0.02, this.volume, 1400, this.muted);
      } else {
        adapter.play(track, 0, { volume: this.volume, muted: this.muted });
      }
    }

    playCurrentTrack() {
      const cur = this.getCurrentTrack();
      if (cur) this.playTrack(cur);
    }

    stopAll() {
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
        if (cur.available === false) {
          this.playbackState = "error";
          this.playbackNotice = cur.restrictedReason || "Track restricted or unavailable";
          this._syncTransportUI();
          this.onStatus(this.playbackNotice);
          return;
        }
        const loadedId = typeof adapter.getLoadedTrackId === "function" ? adapter.getLoadedTrackId() : cur.id;
        if (loadedId !== cur.id) {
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
      if (tabTracks.some((t) => t.id === this.currentTrackId)) {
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
      const curIdx = queue.findIndex((t) => t.id === this.currentTrackId);
      if (this.shuffle && queue.length > 1) {
        let pick = curIdx;
        while (pick === curIdx) {
          pick = Math.floor(Math.random() * queue.length);
        }
        this.playTrack(queue[pick]);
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
      const curIdx = queue.findIndex((t) => t.id === this.currentTrackId);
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
      el.innerHTML = `<span class="ms-cap-pill">${yt}</span><span class="ms-cap-pill">${sp}</span><span class="ms-cap-pill">MP3 / WAV / OGG</span>`;
      el.style.display = "flex";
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
      if (!cur) {
        this.dom.mainArtwork.src = FALLBACK_ART_SVG;
        this.dom.miniArtwork.src = FALLBACK_ART_SVG;
        this.dom.mainTitle.textContent = "Select or Paste an External Track";
        this.dom.miniTitle.textContent = "No Track Selected";
        this.dom.mainArtist.textContent = "YouTube · Spotify Embed · Direct MP3/WAV/OGG Stream";
        this.dom.miniArtist.textContent = "Music Studio · External";
        this.dom.trackPlatform.textContent = "EXTERNAL MUSIC";
        this.dom.openSourceLink.style.display = "none";
        this.dom.restrictedBanner.classList.remove("visible");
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

      this.dom.mainTitle.textContent = cur.title || "Untitled Track";
      this.dom.miniTitle.textContent = cur.title || "Untitled Track";
      this.dom.mainArtist.textContent = `${cur.artist || "External Artist"}${cur.album ? " · " + cur.album : ""}`;
      this.dom.miniArtist.textContent = cur.artist || "External Artist";
      this.dom.trackPlatform.textContent = (cur.sourceLabel || cur.provider || "EXTERNAL").toUpperCase();
      this.dom.trackPlatform.dataset.provider = cur.provider || "";
      if (this.dom.diskSourceBadge) {
        this.dom.diskSourceBadge.textContent = (cur.sourceLabel || cur.provider || "EXTERNAL").toUpperCase();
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

      if (cur.externalUrl) {
        this.dom.openSourceLink.href = cur.externalUrl;
        this.dom.openSourceLink.style.display = "inline-flex";
      } else {
        this.dom.openSourceLink.style.display = "none";
      }

      if (cur.available === false || cur.restrictedReason) {
        this.dom.restrictedMsg.textContent = cur.restrictedReason || "Track restricted or unavailable.";
        this.dom.restrictedExtLink.href = cur.externalUrl || "#";
        this.dom.restrictedExtLink.style.display = cur.externalUrl ? "inline-flex" : "none";
        this.dom.restrictedBanner.classList.remove("is-info");
        this.dom.restrictedBanner.classList.add("visible");
      } else if (this.playbackNotice) {
        this.dom.restrictedMsg.textContent = this.playbackNotice;
        this.dom.restrictedExtLink.href = cur.externalUrl || "#";
        this.dom.restrictedExtLink.style.display = cur.externalUrl ? "inline-flex" : "none";
        this.dom.restrictedBanner.classList.toggle("is-info", this.playbackState !== "error");
        this.dom.restrictedBanner.classList.add("visible");
      } else {
        this.dom.restrictedBanner.classList.remove("visible", "is-info");
      }

      this.dom.mainFavBtn.textContent = isFav ? "♥" : "♡";
      this.dom.mainFavBtn.classList.toggle("active", isFav);
      this._syncEmbedStagePosition();
      this._updateProgressUI();
    }

    _renderTrackList() {
      this._renderPlaylistBar();
      const tracks = this._getVisibleTracks();
      const list = this.dom.playlistList;
      this.dom.trackCountLabel.textContent = `${tracks.length} Track${tracks.length === 1 ? "" : "s"}`;

      if (tracks.length === 0) {
        const emptyMsgs = {
          search: "Enter a song/artist above and click Search, or paste a YouTube/Spotify/MP3 URL.",
          playlists: "This playlist is empty. Paste a YouTube, Spotify, or MP3 URL and click + Playlist.",
          recent: "No recently played external tracks yet.",
          favorites: "Click ♥ on any track to save it to Favorites.",
        };
        list.innerHTML = `<div class="ms-empty-state">${emptyMsgs[this.activeTab] || "No tracks found."}</div>`;
        return;
      }

      const canRemove = this.activeTab === "playlists" || this.activeTab === "recent";
      list.innerHTML = tracks
        .map((t, idx) => {
          const isActive = t.id === this.currentTrackId;
          const isFav = this.favorites.has(t.id);
          const isUnavail = t.available === false;
          const durText = t.duration > 0 ? formatTime(t.duration) : (t.provider === "spotify" ? "Embed" : "--:--");
          const art = t.thumbnail || FALLBACK_ART_SVG;
          const remHtml = canRemove
            ? `<button type="button" class="ms-item-del" data-rem-id="${escapeHtml(t.id)}" title="Remove">✕</button>`
            : "";
          const badge = escapeHtml(t.sourceLabel || t.provider || "URL");
          return `
            <div class="ms-track-item ${isActive ? "active" : ""} ${isActive && this.isPlaying ? "playing" : ""} ${isUnavail ? "unavailable" : ""}" data-tid="${escapeHtml(t.id)}" role="listitem">
              <div class="ms-track-idx">
                <span class="ms-idx-num">${idx + 1}</span>
                <span class="ms-eq-bars" aria-hidden="true"><i></i><i></i><i></i></span>
              </div>
              <img class="ms-item-art" src="${escapeHtml(art)}" alt="" onerror="this.src='${FALLBACK_ART_SVG}'" />
              <div class="ms-item-meta">
                <div class="ms-item-title">${escapeHtml(t.title)}</div>
                <div class="ms-item-sub">
                  <span class="ms-src-tag p-${escapeHtml(t.provider)}">${badge}</span>
                  <span>${escapeHtml(t.artist)}${isUnavail ? " · Restricted" : ""}</span>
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
        .join("");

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
      const dur = st.duration || (cur && cur.duration) || 0;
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

    sampleAudioFrame(tNowSec) {
      if (this._lastAudioFrame && Math.abs(tNowSec - this._lastAudioSampleSec) < 0.006) {
        return this._lastAudioFrame;
      }
      this._lastAudioSampleSec = tNowSec;
      const cur = this.getCurrentTrack();
      const provider = cur ? cur.provider : "none";
      const frame = this.audioEngine
        ? this.audioEngine.sample(tNowSec, this.isPlaying, provider)
        : {
            playing: this.isPlaying,
            mode: "standby",
            reason: "Standby",
            bass: 0.08,
            mid: 0.08,
            treble: 0.06,
            energy: this.isPlaying ? 0.4 : 0.1,
            beat: false,
            beatPulse: 0,
            bins: this.specPeaks,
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

    _renderVisualizers(tNow) {
      if (!this.isExpanded) return;

      const audioFrame = this.sampleAudioFrame(tNow);

      const bins = audioFrame.bins.length;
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
                  ? "◐ Fallback Sync (Source Restricted)"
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
        if (vctx.roundRect) vctx.roundRect(x, y, barW, bh, 2);
        else vctx.rect(x, y, barW, bh);
        vctx.fill();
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
    DirectAudioAdapter,
    SourceAdapterRegistry,
  };
})(window);
