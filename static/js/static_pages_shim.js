/**
 * Static GitHub Pages Compatibility Shim
 *
 * Activates ONLY when window.__ASCII_STATIC_PAGES__ === true or hosted on *.github.io.
 * Keeps local Python server (main.py) completely untouched while enabling Photo/Video
 * ASCII conversion, exports, and public-API Music Studio features on pure static hosting.
 */
(function (global) {
  "use strict";

  const isGhPages =
    Boolean(global.__ASCII_STATIC_PAGES__) ||
    (global.location && String(global.location.hostname || "").toLowerCase().endsWith(".github.io"));

  if (!isGhPages || typeof global.fetch !== "function") return;

  const nativeFetch = global.fetch.bind(global);
  const uploadedImages = new Map();
  let cachedDefaultPayload = null;
  let lastGeneratedPayload = null;

  const CHARSETS = {
    living_code: "087?+=*:-.",
    standard: "@#%&*+=-:.",
    detailed: "@$B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'.",
    minimal: "@#*+=-:.",
    editorial: "#WMB8&%*o+=-:.",
    binary: "10+=-:.",
    blocks: "█▓▒░#*+=-:.",
  };

  function jsonResponse(obj, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(obj), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
    });
  }

  function blobResponse(blob, contentType, filename = "") {
    const headers = { "Content-Type": contentType };
    if (filename) headers["Content-Disposition"] = `attachment; filename="${filename}"`;
    return new Response(blob, { status: 200, headers });
  }

  function clamp255(v) {
    return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
  }

  function loadImageFromUrl(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not decode image"));
      img.src = src;
    });
  }

  function computeDelays(cols, rows, intensities, mode) {
    const cx = cols * 0.5;
    const cy = rows * 0.44;
    const maxD = Math.hypot(cx, cy) || 1;
    const delays = new Array(rows);
    for (let r = 0; r < rows; r++) {
      const rowDelays = new Array(cols);
      for (let c = 0; c < cols; c++) {
        if (mode === "scanline") {
          rowDelays[c] = Number(((r / Math.max(1, rows)) * 0.85).toFixed(4));
        } else {
          const dist = Math.hypot(c - cx, (r - cy) * 1.15) / maxD;
          const lumBias = (255 - (intensities[r][c] || 0)) / 900;
          rowDelays[c] = Number(Math.min(0.95, dist * 0.78 + lumBias).toFixed(4));
        }
      }
      delays[r] = rowDelays;
    }
    return delays;
  }

  function extractSimpleContours(cols, rows, edges, intensities) {
    const contours = [];
    const stride = Math.max(2, Math.floor(rows / 60));
    for (let r = 2; r < rows - 2; r += stride) {
      for (let c = 2; c < cols - 2; c += stride) {
        if (edges[r][c] > 42 && intensities[r][c] > 28) {
          contours.push([Number((c / cols).toFixed(4)), Number((r / rows).toFixed(4))]);
          if (contours.length >= 280) return contours;
        }
      }
    }
    return contours;
  }

  function isDefaultGenerateRequest(p) {
    const imgId = String(p.image_id || "default");
    if (imgId !== "default") return false;
    return (
      Number(p.columns ?? 180) === 180 &&
      String(p.charset || "living_code") === "living_code" &&
      String(p.color_mode || "true_color") === "true_color" &&
      Math.abs(Number(p.brightness ?? 1.0) - 1.0) < 0.01 &&
      Math.abs(Number(p.contrast ?? 1.25) - 1.25) < 0.01 &&
      Math.abs(Number(p.saturation ?? 1.0) - 1.0) < 0.01 &&
      Number(p.shadow_cutoff ?? 0) === 0 &&
      !p.remove_background &&
      String(p.polarity || "terminal_glow") === "terminal_glow" &&
      Number(p.rim_light ?? 0) < 0.01
    );
  }

  async function buildPortraitClient(params) {
    if (isDefaultGenerateRequest(params)) {
      if (!cachedDefaultPayload) {
        const res = await nativeFetch("static/samples/default_portrait_payload.json");
        if (res.ok) {
          cachedDefaultPayload = await res.json();
        }
      }
      if (cachedDefaultPayload) {
        lastGeneratedPayload = cachedDefaultPayload;
        return cachedDefaultPayload;
      }
    }

    const imgId = String(params.image_id || "default");
    let srcUrl = "static/samples/default_portrait.jpg";
    if (imgId !== "default") {
      const rec = uploadedImages.get(imgId);
      if (!rec) throw new Error("Uploaded image session not found");
      srcUrl = rec.url;
    }

    const img = await loadImageFromUrl(srcUrl);
    const cols = Math.max(32, Math.min(320, parseInt(params.columns ?? 180, 10) || 180));
    const iw = img.naturalWidth || img.width || 800;
    const ih = img.naturalHeight || img.height || 800;
    const rows = Math.max(24, Math.round(cols * (ih / iw) * 0.62));

    const off = document.createElement("canvas");
    off.width = cols;
    off.height = rows;
    const ctx = off.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, cols, rows);

    const data = ctx.getImageData(0, 0, cols, rows).data;
    const brightness = Number(params.brightness ?? 1.0);
    const contrast = Number(params.contrast ?? 1.25);
    const saturation = Number(params.saturation ?? 1.0);
    const shadowCut = Number(params.shadow_cutoff ?? 0);
    const rimLight = Number(params.rim_light ?? 0);
    const removeBg = Boolean(params.remove_background);
    const colorMode = String(params.color_mode || "true_color");
    const isMono = colorMode === "monochrome";
    const vividBoost = colorMode === "true_color_vivid" ? 1.32 : 1.0;
    const charsetName = String(params.charset || "living_code");
    let ramp = charsetName === "custom" ? String(params.custom_charset || "") : CHARSETS[charsetName] || CHARSETS.living_code;
    if (!ramp || ramp.length < 2) ramp = CHARSETS.living_code;
    const polarity = String(params.polarity || "terminal_glow");
    const useDenseHigh = polarity !== "dark_to_dense";

    const gradedR = new Float32Array(cols * rows);
    const gradedG = new Float32Array(cols * rows);
    const gradedB = new Float32Array(cols * rows);
    const lumArr = new Float32Array(cols * rows);

    let bgR = data[0], bgG = data[1], bgB = data[2];
    if (removeBg) {
      bgR = (data[0] + data[(cols - 1) * 4]) * 0.5;
      bgG = (data[1] + data[(cols - 1) * 4 + 1]) * 0.5;
      bgB = (data[2] + data[(cols - 1) * 4 + 2]) * 0.5;
    }

    for (let i = 0, p = 0; i < cols * rows; i++, p += 4) {
      let r = data[p] * brightness;
      let g = data[p + 1] * brightness;
      let b = data[p + 2] * brightness;
      r = (r - 128) * contrast + 128;
      g = (g - 128) * contrast + 128;
      b = (b - 128) * contrast + 128;

      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const sat = saturation * vividBoost;
      r = luma + (r - luma) * sat;
      g = luma + (g - luma) * sat;
      b = luma + (b - luma) * sat;

      if (removeBg) {
        const dBg = Math.hypot(data[p] - bgR, data[p + 1] - bgG, data[p + 2] - bgB);
        if (dBg < 44) {
          r = g = b = 0;
        }
      }

      const finL = clamp255(0.2126 * r + 0.7152 * g + 0.0722 * b);
      if (finL <= shadowCut) {
        gradedR[i] = gradedG[i] = gradedB[i] = lumArr[i] = 0;
      } else {
        gradedR[i] = isMono ? finL : clamp255(r);
        gradedG[i] = isMono ? finL : clamp255(g);
        gradedB[i] = isMono ? finL : clamp255(b);
        lumArr[i] = finL;
      }
    }

    const lines = new Array(rows);
    const intensities = new Array(rows);
    const colors = new Array(rows);
    const edges = new Array(rows);
    const paletteSamples = [];
    const stepSample = Math.max(1, Math.floor((cols * rows) / 48));

    for (let y = 0; y < rows; y++) {
      let rowStr = "";
      const rowInt = new Array(cols);
      const rowCol = new Array(cols);
      const rowEdge = new Array(cols);
      for (let x = 0; x < cols; x++) {
        const idx = y * cols + x;
        const lL = lumArr[y * cols + Math.max(0, x - 1)];
        const lR = lumArr[y * cols + Math.min(cols - 1, x + 1)];
        const lU = lumArr[Math.max(0, y - 1) * cols + x];
        const lD = lumArr[Math.min(rows - 1, y + 1) * cols + x];
        const edgeVal = Math.min(255, Math.round(Math.hypot(lR - lL, lD - lU)));
        const lum = Math.min(255, Math.round(lumArr[idx] + (rimLight > 0 ? edgeVal * rimLight * 0.45 : 0)));

        let ch = " ";
        if (lum > 4) {
          const norm = lum / 255;
          const pos = useDenseHigh ? Math.round((1 - norm) * (ramp.length - 1)) : Math.round(norm * (ramp.length - 1));
          ch = ramp[Math.max(0, Math.min(ramp.length - 1, pos))];
        }
        rowStr += ch;
        rowInt[x] = lum;
        rowEdge[x] = edgeVal;
        const rgb = [
          Math.min(255, Math.round(gradedR[idx])),
          Math.min(255, Math.round(gradedG[idx])),
          Math.min(255, Math.round(gradedB[idx])),
        ];
        rowCol[x] = rgb;
        if (lum > 60 && idx % stepSample === 0 && paletteSamples.length < 36) {
          paletteSamples.push(rgb);
        }
      }
      lines[y] = rowStr;
      intensities[y] = rowInt;
      colors[y] = rowCol;
      edges[y] = rowEdge;
    }

    const animMode = (params.animation && params.animation.animation_mode) || params.animation_mode || "firefly_contour";
    const payload = {
      columns: cols,
      rows,
      charset_name: charsetName,
      polarity,
      color_mode: colorMode,
      lines,
      intensities,
      colors,
      edges,
      palette_samples: paletteSamples.length ? paletteSamples : [[235, 235, 235]],
      delays: computeDelays(cols, rows, intensities, animMode),
      contours: extractSimpleContours(cols, rows, edges, intensities),
      eyes: [],
    };
    lastGeneratedPayload = payload;
    return payload;
  }

  async function renderPortraitPngBlob(payload, params) {
    const reqScale = Number(params && params.export_scale);
    const scale = reqScale >= 5 ? 2.5 : reqScale <= 2 ? 1.4 : 2;
    const cellW = 10 * scale;
    const cellH = 16 * scale;
    const padX = 44 * scale;
    const padY = 44 * scale;
    const w = payload.columns * cellW + padX * 2;
    const h = payload.rows * cellH + padY * 2;

    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#04060d";
    ctx.fillRect(0, 0, w, h);

    ctx.font = `700 ${Math.round(14 * scale)}px "DejaVu Sans Mono", "Courier New", monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let r = 0; r < payload.rows; r++) {
      const line = payload.lines[r] || "";
      const rowCols = payload.colors[r] || [];
      for (let col = 0; col < payload.columns; col++) {
        const ch = line[col] || " ";
        if (ch === " ") continue;
        const rgb = rowCols[col] || [220, 220, 220];
        ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        ctx.fillText(ch, padX + (col + 0.5) * cellW, padY + (r + 0.5) * cellH);
      }
    }

    const ov = (params && params.overlay) || {};
    if (ov.text && ov.position !== "hidden") {
      const op = Math.max(0, Math.min(1, Number(ov.opacity ?? 0.9)));
      const sz = Math.round(72 * scale * Number(ov.size ?? 1.0));
      const fStyle = String(ov.font_style || "serif");
      const fontMap = {
        sans: `700 ${sz}px "Space Grotesk", "Inter", sans-serif`,
        italic: `italic 600 ${sz}px Georgia, "Times New Roman", serif`,
        mono: `700 ${sz}px "JetBrains Mono", "DejaVu Sans Mono", monospace`,
        serif: `600 ${sz}px Georgia, "Times New Roman", serif`,
      };
      ctx.save();
      ctx.globalAlpha = op;
      ctx.font = fontMap[fStyle] || fontMap.serif;
      ctx.fillStyle = String(ov.color || "#f4f6ff");
      const align = String(ov.align || "center");
      ctx.textAlign = align === "left" ? "left" : align === "right" ? "right" : "center";
      const tx = align === "left" ? padX * 1.4 : align === "right" ? w - padX * 1.4 : w * 0.5;
      const ty = ov.position === "top" ? padY + sz : ov.position === "center" ? h * 0.56 : h - padY * 0.9;
      ctx.fillText(String(ov.text), tx, ty);
      ctx.restore();
    }

    return new Promise((resolve) => c.toBlob((blob) => resolve(blob), "image/png"));
  }

  function renderPortraitHtmlBlob(payload) {
    const spans = [];
    for (let r = 0; r < payload.rows; r++) {
      const line = payload.lines[r] || "";
      const cols = payload.colors[r] || [];
      let rowHtml = "";
      for (let c = 0; c < payload.columns; c++) {
        const ch = (line[c] || " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const rgb = cols[c] || [220, 220, 220];
        rowHtml += `<span style="color:rgb(${rgb[0]},${rgb[1]},${rgb[2]})">${ch}</span>`;
      }
      spans.push(rowHtml);
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>ASCII Portrait Export</title></head><body style="margin:0;background:#04060d;display:flex;justify-content:center;align-items:center;min-height:100vh;"><pre style="font:700 8px/1.05 'DejaVu Sans Mono',monospace;letter-spacing:0.06em;">${spans.join("\n")}</pre></body></html>`;
    return new Blob([html], { type: "text/html;charset=utf-8" });
  }

  async function fetchWithTimeout(url, ms = 5500) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await nativeFetch(url, { signal: ctrl.signal });
      return res;
    } finally {
      clearTimeout(t);
    }
  }

  function cleanSongTokens(raw) {
    return String(raw || "")
      .replace(/\|.*$/g, "")
      .replace(/[\(\[].*?[\)\]]/g, " ")
      .replace(/\b(official|video|lyrics|lyrical|audio|full song|title track|hd|4k|karaoke)\b/gi, " ")
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .trim();
  }

  async function searchStaticMusic(query, provider) {
    const q = String(query || "").trim();
    const want = String(provider || "all").toLowerCase();
    const results = [];
    const warnings = [];
    if (!q) return { results, warnings };

    const jobs = [];
    if (want === "all" || want === "audius") {
      jobs.push(
        fetchWithTimeout(`https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=AsciiPortraitStudio`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            for (const item of (d && d.data) || []) {
              if (!item || !item.id) continue;
              const art = (item.artwork && (item.artwork["480x480"] || item.artwork["150x150"])) || "";
              results.push({
                id: `audius_${item.id}`,
                provider: "audius",
                sourceLabel: "Audius Stream",
                kind: "audio",
                mediaId: String(item.id),
                title: item.title || "Audius Track",
                artist: (item.user && (item.user.name || item.user.handle)) || "Audius Artist",
                album: "Audius",
                thumbnail: art,
                streamUrl: `https://api.audius.co/v1/tracks/${item.id}/stream?app_name=AsciiPortraitStudio`,
                externalUrl: `https://audius.co${item.permalink || ""}`,
                duration: Number(item.duration) || 0,
                available: true,
              });
              if (results.length >= 16) break;
            }
          })
          .catch(() => warnings.push("Audius search timed out"))
      );
    }

    if (want === "all" || want === "youtube") {
      const pipedHosts = ["https://pipedapi.kavin.rocks", "https://pipedapi.adminforge.de"];
      jobs.push(
        (async () => {
          for (const host of pipedHosts) {
            try {
              const r = await fetchWithTimeout(`${host}/search?q=${encodeURIComponent(q)}&filter=music_songs`, 4500);
              if (!r.ok) continue;
              const d = await r.json();
              const items = (d && d.items) || [];
              if (items.length > 0) {
                for (const it of items.slice(0, 8)) {
                  const m = String(it.url || "").match(/[?&]v=([a-zA-Z0-9_-]{11})/);
                  if (!m) continue;
                  const vid = m[1];
                  results.push({
                    id: `yt_video_${vid}`,
                    provider: "youtube",
                    sourceLabel: "YouTube IFrame",
                    discoverySource: "Piped Static",
                    kind: "video",
                    mediaId: vid,
                    title: it.title || "YouTube Video",
                    artist: it.uploaderName || "YouTube",
                    album: "YouTube",
                    thumbnail: it.thumbnail || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
                    externalUrl: `https://www.youtube.com/watch?v=${vid}`,
                    embedUrl: `https://www.youtube.com/embed/${vid}?enablejsapi=1`,
                    duration: Number(it.duration) || 0,
                    available: true,
                    restrictedReason: "",
                  });
                }
                return;
              }
            } catch (_) {}
          }
          warnings.push("YouTube search mirrors busy — paste any YouTube link directly or search Audius/iTunes.");
        })()
      );
    }

    if (want === "all" || want === "itunes") {
      jobs.push(
        fetchWithTimeout(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=6`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            for (const item of (d && d.results) || []) {
              if (!item.previewUrl) continue;
              results.push({
                id: `itunes_${item.trackId}`,
                provider: "itunes_preview",
                sourceLabel: "iTunes 30s Preview",
                kind: "audio",
                mediaId: String(item.trackId),
                title: item.trackName || "Preview Track",
                artist: item.artistName || "Artist",
                album: item.collectionName || "Single",
                thumbnail: (item.artworkUrl100 || "").replace("100x100", "400x400"),
                streamUrl: item.previewUrl,
                externalUrl: item.trackViewUrl || "",
                duration: 30,
                isPreview: true,
                available: true,
              });
            }
          })
          .catch(() => {})
      );
    }

    await Promise.allSettled(jobs);
    return { results, warnings };
  }

  async function resolveStaticExternalUrl(rawUrl) {
    const url = String(rawUrl || "").trim();
    if (!url) throw new Error("Empty URL");

    const ytMatch = url.match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|live\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    const plMatch = url.match(/[?&]list=([a-zA-Z0-9_-]+)/);
    if (ytMatch || plMatch) {
      if (plMatch && !ytMatch) {
        return {
          id: `yt_pl_${plMatch[1]}`,
          provider: "youtube",
          sourceLabel: "YouTube Playlist",
          kind: "playlist",
          mediaId: plMatch[1],
          title: "YouTube Playlist",
          artist: "YouTube",
          thumbnail: "",
          externalUrl: url,
          embedUrl: `https://www.youtube.com/embed/videoseries?list=${plMatch[1]}&enablejsapi=1`,
          available: true,
        };
      }
      const vid = ytMatch[1];
      let title = "YouTube Track";
      let author = "YouTube";
      let thumb = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      try {
        const meta = await fetchWithTimeout(`https://noembed.com/embed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}`, 4000);
        if (meta.ok) {
          const j = await meta.json();
          if (j.title) title = j.title;
          if (j.author_name) author = j.author_name;
          if (j.thumbnail_url) thumb = j.thumbnail_url;
        }
      } catch (_) {}
      return {
        id: `yt_video_${vid}`,
        provider: "youtube",
        sourceLabel: "YouTube IFrame",
        kind: "video",
        mediaId: vid,
        title,
        artist: author,
        album: "YouTube",
        thumbnail: thumb,
        externalUrl: url,
        embedUrl: `https://www.youtube.com/embed/${vid}?enablejsapi=1`,
        duration: 0,
        available: true,
        restrictedReason: "",
      };
    }

    const spMatch = url.match(/open\.spotify\.com\/(track|album|playlist)\/([a-zA-Z0-9]+)/);
    if (spMatch) {
      return {
        id: `sp_${spMatch[1]}_${spMatch[2]}`,
        provider: "spotify",
        sourceLabel: "Spotify Embed",
        kind: spMatch[1],
        mediaId: spMatch[2],
        title: `Spotify ${spMatch[1]}`,
        artist: "Spotify",
        thumbnail: "",
        externalUrl: url,
        embedUrl: `https://open.spotify.com/embed/${spMatch[1]}/${spMatch[2]}`,
        available: true,
      };
    }

    if (/\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)(\?|$)/i.test(url)) {
      return {
        id: `direct_${btoa(url).slice(0, 16)}`,
        provider: "direct",
        sourceLabel: "Direct Audio Stream",
        kind: "audio",
        mediaId: url,
        title: decodeURIComponent(url.split("/").pop().split("?")[0] || "Audio Stream"),
        artist: "Direct URL",
        streamUrl: url,
        externalUrl: url,
        available: true,
      };
    }

    throw new Error("Unsupported link format. Paste a YouTube, Spotify, or direct MP3/WAV/OGG link.");
  }

  global.fetch = async function patchedStaticFetch(input, init) {
    const rawUrl = typeof input === "string" ? input : (input && input.url) || "";
    let urlObj;
    try {
      urlObj = new URL(rawUrl, global.location.origin);
    } catch (_) {
      return nativeFetch(input, init);
    }
    const path = urlObj.pathname;
    if (path !== "/healthz" && !path.startsWith("/api/")) {
      return nativeFetch(input, init);
    }

    if (path === "/healthz") {
      return jsonResponse({ ok: true, mode: "static_pages", static_host: true, ffmpeg: false });
    }

    if (path === "/api/upload") {
      const fd = init && init.body;
      const file = fd && typeof fd.get === "function" ? fd.get("image") : null;
      if (!file) return jsonResponse({ error: "No image uploaded" }, 400);
      const objUrl = URL.createObjectURL(file);
      const img = await loadImageFromUrl(objUrl);
      const token = `static_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
      uploadedImages.set(token, { url: objUrl, w: img.naturalWidth, h: img.naturalHeight });
      return jsonResponse({ image_id: token, width: img.naturalWidth, height: img.naturalHeight });
    }

    if (path === "/api/generate") {
      try {
        const params = init && init.body ? JSON.parse(init.body) : {};
        const payload = await buildPortraitClient(params);
        return jsonResponse(payload);
      } catch (err) {
        return jsonResponse({ error: err.message || "Portrait generation failed" }, 400);
      }
    }

    if (path === "/api/export/txt" || path === "/api/export/html" || path === "/api/export/png") {
      const params = init && init.body ? JSON.parse(init.body) : {};
      const payload = await buildPortraitClient(params);
      if (path === "/api/export/txt") {
        return blobResponse(new Blob([payload.lines.join("\n")], { type: "text/plain;charset=utf-8" }), "text/plain; charset=utf-8", "ascii_portrait.txt");
      }
      if (path === "/api/export/html") {
        return blobResponse(renderPortraitHtmlBlob(payload), "text/html; charset=utf-8", "ascii_portrait.html");
      }
      const pngBlob = await renderPortraitPngBlob(payload, params);
      return blobResponse(pngBlob, "image/png", "ascii_portrait.png");
    }

    if (path === "/api/export/video") {
      return jsonResponse(
        { error: "MP4 server encoding requires ffmpeg (run local python3 main.py). Live ASCII Video playback works directly here!" },
        400
      );
    }

    if (path === "/api/music/providers") {
      return jsonResponse({
        providers: {
          youtube_search: true,
          youtube_quota_free: true,
          spotify_search: false,
          youtube_embed: true,
          spotify_embed: true,
          soundcloud_embed: true,
          audius_stream: true,
          internet_archive: true,
          deezer_preview: false,
          itunes_preview: true,
          direct_audio: true,
          local_upload: true,
          custom_url: true,
        },
      });
    }

    if (path === "/api/music/search") {
      const q = urlObj.searchParams.get("q") || "";
      const provider = urlObj.searchParams.get("provider") || "all";
      const out = await searchStaticMusic(q, provider);
      return jsonResponse(out);
    }

    if (path === "/api/music/resolve") {
      try {
        const body = init && init.body ? JSON.parse(init.body) : {};
        const track = await resolveStaticExternalUrl(body.url || "");
        return jsonResponse({ track });
      } catch (err) {
        return jsonResponse({ error: err.message || "Failed to resolve URL" }, 400);
      }
    }

    if (path === "/api/music/resolve-fallback") {
      const rawTitle = urlObj.searchParams.get("title") || "";
      const artist = urlObj.searchParams.get("artist") || "";
      const core = cleanSongTokens(rawTitle);
      const q = [core, artist].filter(Boolean).join(" ").trim() || rawTitle;
      const out = await searchStaticMusic(q, "all");
      const full = [];
      const previews = [];
      const coreWords = core.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
      for (const cand of out.results) {
        const hay = `${cand.title} ${cand.artist}`.toLowerCase();
        const matches = coreWords.length === 0 || coreWords.every((w) => hay.includes(w));
        if (!matches) continue;
        if (cand.isPreview || (cand.duration > 0 && cand.duration <= 35)) previews.push(cand);
        else full.push(cand);
      }
      return jsonResponse({ alternatives: full, previews, rejected: [], warnings: out.warnings });
    }

    if (path.startsWith("/api/youtube/oauth/")) {
      return jsonResponse({
        configured: false,
        connected: false,
        static_host: true,
        error: "Personal YouTube OAuth requires the local Python backend (run: python3 main.py).",
      });
    }

    return jsonResponse({ error: "Unavailable on static GitHub Pages" }, 404);
  };
})(window);
