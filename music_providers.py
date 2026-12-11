"""External music metadata resolution and official API search providers.

Strictly uses official YouTube Data API v3 / YouTube oEmbed, official Spotify Web API /
Spotify oEmbed, and safe HTTP HEAD validation for public MP3/WAV/OGG streams.
Never downloads audio files or extracts third-party media streams.
"""

from __future__ import annotations

import base64
import html as html_lib
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import ssl
import time
from typing import Any, Dict, List, Optional, Tuple
import urllib.error
import urllib.parse
import urllib.request

BASE_DIR = Path(__file__).resolve().parent
ENV_FILE = BASE_DIR / ".env"

ALLOWED_DIRECT_EXTS = {".mp3", ".wav", ".ogg"}
ALLOWED_AUDIO_MIMES = (
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/wave",
    "audio/x-wav",
    "audio/ogg",
    "application/ogg",
)

_SPOTIFY_TOKEN_CACHE: Dict[str, Any] = {"token": "", "expires_at": 0.0}


def _read_dotenv() -> Dict[str, str]:
    """Read optional local .env key=value config without mutating process env."""
    values: Dict[str, str] = {}
    if not ENV_FILE.is_file():
        return values
    try:
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            k, v = stripped.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k:
                values[k] = v
    except OSError:
        pass
    return values


def get_secret(name: str) -> str:
    """Return provider API secret from environment or local .env (server-side only)."""
    env_val = os.environ.get(name, "").strip()
    if env_val:
        return env_val
    return _read_dotenv().get(name, "").strip()


def get_provider_capabilities() -> Dict[str, bool]:
    """Report which external providers have live search credentials configured."""
    yt_key = bool(get_secret("YOUTUBE_API_KEY"))
    sp_ok = bool(get_secret("SPOTIFY_CLIENT_ID") and get_secret("SPOTIFY_CLIENT_SECRET"))
    return {
        "youtube_search": yt_key,
        "spotify_search": sp_ok,
        "youtube_embed": True,
        "spotify_embed": True,
        "direct_audio": True,
        "custom_url": True,
    }


def _parse_iso_duration(iso_dur: str) -> int:
    """Convert YouTube ISO-8601 duration like PT3M45S to integer seconds."""
    if not iso_dur:
        return 0
    m = re.match(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$", iso_dur)
    if not m:
        return 0
    h = int(m.group(1) or 0)
    mins = int(m.group(2) or 0)
    secs = int(m.group(3) or 0)
    return h * 3600 + mins * 60 + secs


def _is_safe_public_http_url(raw_url: str) -> Tuple[bool, str]:
    """Validate HTTP(S) URL and block loopback/private SSRF targets cleanly."""
    try:
        parsed = urllib.parse.urlparse(raw_url.strip())
    except Exception:
        return False, "Malformed URL"

    if parsed.scheme not in ("http", "https"):
        return False, "Only HTTP/HTTPS links are supported"
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return False, "Missing hostname"
    if host in ("localhost", "127.0.0.1", "::1", "0.0.0.0") or host.endswith(".local"):
        return False, "Local/internal hosts are blocked for external stream lookups"

    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False, "Private network IP addresses are not permitted"
    except ValueError:
        try:
            addr_info = socket.getaddrinfo(host, None)
            for _, _, _, _, sockaddr in addr_info:
                ip_str = sockaddr[0]
                ip = ipaddress.ip_address(ip_str)
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                    return False, "Resolved host points to a non-public address"
        except OSError:
            # Allow unresolved host handling smoothly later if offline or DNS blocked
            pass
    return True, ""


_SSL_CTX = None


def _get_ssl_context() -> ssl.SSLContext:
    """Return an SSL context honoring system CA certs when the venv lacks default CAs."""
    global _SSL_CTX
    if _SSL_CTX is not None:
        return _SSL_CTX
    ca_candidates = (
        os.environ.get("SSL_CERT_FILE", ""),
        "/etc/ssl/certs/ca-certificates.crt",
        "/etc/pki/tls/certs/ca-bundle.crt",
        "/etc/ssl/cert.pem",
    )
    for ca in ca_candidates:
        if ca and Path(ca).is_file():
            _SSL_CTX = ssl.create_default_context(cafile=ca)
            return _SSL_CTX
    _SSL_CTX = ssl.create_default_context()
    return _SSL_CTX


def _http_json(
    url: str,
    headers: Optional[Dict[str, str]] = None,
    data: Optional[bytes] = None,
    timeout: float = 6.0,
) -> Dict[str, Any]:
    req_headers = {"User-Agent": "TrueColorAsciiMusicStudio/1.0"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data, headers=req_headers, method="POST" if data is not None else "GET")
    with urllib.request.urlopen(req, timeout=timeout, context=_get_ssl_context()) as resp:
        return json.loads(resp.read().decode("utf-8"))


def parse_music_url(raw_url: str) -> Optional[Dict[str, Any]]:
    """Parse YouTube, Spotify, or Direct Audio (MP3/WAV/OGG) URL cleanly without fetching."""
    text = (raw_url or "").strip()
    if not text:
        return None

    # 1. Spotify URI format: spotify:track:<id> / album / playlist
    m_uri = re.match(r"^spotify:(track|album|playlist):([A-Za-z0-9]{10,40})$", text)
    if m_uri:
        kind, item_id = m_uri.group(1), m_uri.group(2)
        return {
            "provider": "spotify",
            "kind": kind,
            "media_id": item_id,
            "canonical_url": f"https://open.spotify.com/{kind}/{item_id}",
            "embed_url": f"https://open.spotify.com/embed/{kind}/{item_id}?utm_source=generator&theme=0",
        }

    # Normalize bare domain links such as youtube.com/... or open.spotify.com/...
    if "://" not in text and re.match(r"^(www\.|m\.|music\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com|open\.spotify\.com)(/|$)", text, re.I):
        text = "https://" + text

    try:
        parsed = urllib.parse.urlparse(text)
    except Exception:
        return None

    if parsed.scheme not in ("http", "https"):
        return None
    host = (parsed.hostname or "").lower()
    qs = urllib.parse.parse_qs(parsed.query)
    path_clean = (parsed.path or "").rstrip("/")

    # 2. YouTube links (watch, youtu.be, embed, live, shorts, music.youtube, playlist)
    if host in ("youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtube-nocookie.com"):
        video_id = ""
        list_id = (qs.get("list") or [""])[0].strip()
        if host == "youtu.be":
            video_id = parsed.path.lstrip("/").split("/")[0].strip()
        elif path_clean == "/watch":
            video_id = (qs.get("v") or [""])[0].strip()
        elif path_clean.startswith("/embed/") or path_clean.startswith("/shorts/") or path_clean.startswith("/live/"):
            parts = [p for p in parsed.path.split("/") if p]
            if len(parts) >= 2:
                video_id = parts[1].strip()

        valid_list = list_id if re.match(r"^[A-Za-z0-9_-]{6,80}$", list_id) else ""

        if path_clean == "/playlist" and valid_list:
            return {
                "provider": "youtube",
                "kind": "playlist",
                "media_id": valid_list,
                "playlist_id": valid_list,
                "canonical_url": f"https://www.youtube.com/playlist?list={valid_list}",
                "embed_url": f"https://www.youtube.com/embed/videoseries?list={valid_list}&enablejsapi=1",
                "thumbnail": "",
            }

        if video_id and re.match(r"^[A-Za-z0-9_-]{6,20}$", video_id):
            embed = f"https://www.youtube.com/embed/{video_id}?enablejsapi=1"
            if valid_list:
                embed += f"&list={valid_list}"
            return {
                "provider": "youtube",
                "kind": "video",
                "media_id": video_id,
                "playlist_id": valid_list,
                "canonical_url": f"https://www.youtube.com/watch?v={video_id}" + (f"&list={valid_list}" if valid_list else ""),
                "embed_url": embed,
                "thumbnail": f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
            }

        # Fallback: watch URL containing a valid list= even without v=
        if valid_list:
            return {
                "provider": "youtube",
                "kind": "playlist",
                "media_id": valid_list,
                "playlist_id": valid_list,
                "canonical_url": f"https://www.youtube.com/playlist?list={valid_list}",
                "embed_url": f"https://www.youtube.com/embed/videoseries?list={valid_list}&enablejsapi=1",
                "thumbnail": "",
            }

        raise ValueError("Invalid YouTube URL. Include a valid video ID (v=...) or playlist ID (list=...).")

    # 3. Spotify Web links: open.spotify.com/(intl-xx/)?(track|album|playlist)/<id>
    if host == "open.spotify.com":
        parts = [p for p in parsed.path.split("/") if p]
        if parts and parts[0].startswith("intl-") and len(parts) >= 3:
            parts = parts[1:]
        if len(parts) >= 2 and parts[0] in ("track", "album", "playlist"):
            kind, item_id = parts[0], parts[1]
            if re.match(r"^[A-Za-z0-9]{10,40}$", item_id):
                return {
                    "provider": "spotify",
                    "kind": kind,
                    "media_id": item_id,
                    "canonical_url": f"https://open.spotify.com/{kind}/{item_id}",
                    "embed_url": f"https://open.spotify.com/embed/{kind}/{item_id}?utm_source=generator&theme=0",
                }
        raise ValueError("Invalid Spotify link. Supported: track, album, or playlist URLs.")

    # 4. Direct Audio stream URLs (.mp3, .wav, .ogg or explicitly resolved as direct audio)
    ext = Path(parsed.path).suffix.lower()
    if ext in ALLOWED_DIRECT_EXTS:
        return {
            "provider": "direct",
            "kind": "stream",
            "media_id": text,
            "canonical_url": text,
            "embed_url": text,
            "extension": ext.lstrip("."),
        }

    return {
        "provider": "direct_probe",
        "kind": "stream",
        "media_id": text,
        "canonical_url": text,
        "embed_url": text,
    }


def _get_spotify_access_token() -> str:
    """Obtain Client Credentials OAuth token cleanly if configured."""
    cid = get_secret("SPOTIFY_CLIENT_ID")
    csec = get_secret("SPOTIFY_CLIENT_SECRET")
    if not cid or not csec:
        return ""
    now = time.time()
    if _SPOTIFY_TOKEN_CACHE["token"] and now < _SPOTIFY_TOKEN_CACHE["expires_at"] - 30:
        return str(_SPOTIFY_TOKEN_CACHE["token"])

    auth_b64 = base64.b64encode(f"{cid}:{csec}".encode("utf-8")).decode("ascii")
    payload = urllib.parse.urlencode({"grant_type": "client_credentials"}).encode("utf-8")
    res = _http_json(
        "https://accounts.spotify.com/api/token",
        headers={
            "Authorization": f"Basic {auth_b64}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        data=payload,
        timeout=6.0,
    )
    tok = res.get("access_token", "")
    expires_in = int(res.get("expires_in", 3600))
    if tok:
        _SPOTIFY_TOKEN_CACHE["token"] = tok
        _SPOTIFY_TOKEN_CACHE["expires_at"] = now + expires_in
    return tok


def resolve_external_url(raw_url: str) -> Dict[str, Any]:
    """Resolve YouTube, Spotify, or Direct Audio URL into a normalized track reference."""
    info = parse_music_url(raw_url)
    if not info:
        raise ValueError("Unsupported link format. Paste a YouTube, Spotify, or direct MP3/WAV/OGG URL.")

    provider = info["provider"]
    canonical = info["canonical_url"]

    if provider != "spotify" or canonical.startswith("http"):
        ok, reason = _is_safe_public_http_url(canonical)
        if not ok:
            raise ValueError(reason)

    # 1. YouTube resolution via official YouTube oEmbed + optional YouTube Data API v3
    if provider == "youtube":
        track: Dict[str, Any] = {
            "id": f"yt_{info['kind']}_{info['media_id']}",
            "provider": "youtube",
            "sourceLabel": "YouTube Playlist" if info["kind"] == "playlist" else "YouTube IFrame",
            "kind": info["kind"],
            "mediaId": info["media_id"],
            "playlistId": info.get("playlist_id", ""),
            "title": "YouTube Track" if info["kind"] == "video" else "YouTube Playlist",
            "artist": "YouTube Playlist" if info["kind"] == "playlist" else "YouTube",
            "album": "YouTube Stream",
            "thumbnail": info.get("thumbnail", ""),
            "externalUrl": canonical,
            "embedUrl": info["embed_url"],
            "duration": 0,
            "available": True,
            "restrictedReason": "",
        }
        try:
            oembed_url = "https://www.youtube.com/oembed?" + urllib.parse.urlencode({"url": canonical, "format": "json"})
            oem = _http_json(oembed_url, timeout=5.0)
            oem_title = (oem.get("title") or "").strip()
            if not oem_title and isinstance(oem.get("html"), str):
                m_t = re.search(r'\btitle="([^"]+)"', oem["html"])
                if m_t:
                    oem_title = html_lib.unescape(m_t.group(1)).strip()
            track["title"] = oem_title or track["title"]
            track["artist"] = oem.get("author_name") or track["artist"]
            if oem.get("thumbnail_url"):
                track["thumbnail"] = oem["thumbnail_url"]
        except urllib.error.HTTPError as exc:
            # Playlists / mixes sometimes return 400/404 from oEmbed even when YT IFrame plays them.
            # Only fail fast for individual videos returning 401/403 (private/disabled) or 404.
            if info["kind"] == "video" and exc.code in (401, 403, 404):
                track["available"] = False
                track["restrictedReason"] = (
                    "Video not found or private on YouTube (HTTP 404)"
                    if exc.code == 404
                    else f"Embedding disabled or video private (HTTP {exc.code})"
                )
        except Exception:
            pass

        yt_key = get_secret("YOUTUBE_API_KEY")
        if yt_key and info["kind"] == "playlist":
            try:
                pl_url = "https://www.googleapis.com/youtube/v3/playlists?" + urllib.parse.urlencode({
                    "part": "snippet",
                    "id": info["media_id"],
                    "key": yt_key,
                })
                pl_res = _http_json(pl_url, timeout=6.0)
                items = pl_res.get("items") or []
                if items:
                    snip = items[0].get("snippet") or {}
                    track["title"] = snip.get("title") or track["title"]
                    track["artist"] = snip.get("channelTitle") or track["artist"]
                    thumbs = snip.get("thumbnails") or {}
                    for tk in ("high", "medium", "default"):
                        if thumbs.get(tk, {}).get("url"):
                            track["thumbnail"] = thumbs[tk]["url"]
                            break
            except Exception:
                pass

        if yt_key and info["kind"] == "video":
            try:
                api_url = "https://www.googleapis.com/youtube/v3/videos?" + urllib.parse.urlencode({
                    "part": "snippet,contentDetails,status",
                    "id": info["media_id"],
                    "key": yt_key,
                })
                res = _http_json(api_url, timeout=6.0)
                items = res.get("items") or []
                if not items:
                    track["available"] = False
                    track["restrictedReason"] = "Video not found or unavailable via YouTube API"
                else:
                    it = items[0]
                    snip = it.get("snippet") or {}
                    stat = it.get("status") or {}
                    det = it.get("contentDetails") or {}
                    track["title"] = snip.get("title") or track["title"]
                    track["artist"] = snip.get("channelTitle") or track["artist"]
                    thumbs = snip.get("thumbnails") or {}
                    for tk in ("high", "medium", "default"):
                        if thumbs.get(tk, {}).get("url"):
                            track["thumbnail"] = thumbs[tk]["url"]
                            break
                    track["duration"] = _parse_iso_duration(det.get("duration", ""))
                    if stat.get("embeddable") is False:
                        track["available"] = False
                        track["restrictedReason"] = "Embedding disabled by video owner"
                    elif det.get("regionRestriction"):
                        blocked = det["regionRestriction"].get("blocked") or []
                        if blocked:
                            track["restrictedReason"] = f"Regional restrictions apply ({len(blocked)} regions)"
            except Exception:
                pass

        return track

    # 2. Spotify resolution via official Spotify oEmbed + optional Spotify Web API
    if provider == "spotify":
        track = {
            "id": f"sp_{info['kind']}_{info['media_id']}",
            "provider": "spotify",
            "sourceLabel": f"Spotify {info['kind'].title()}",
            "kind": info["kind"],
            "mediaId": info["media_id"],
            "title": f"Spotify {info['kind'].title()}",
            "artist": "Spotify",
            "album": info["kind"].title(),
            "thumbnail": "",
            "externalUrl": canonical,
            "embedUrl": info["embed_url"],
            "duration": 0,
            "available": True,
            "restrictedReason": "",
        }
        try:
            oembed_url = "https://open.spotify.com/oembed?" + urllib.parse.urlencode({"url": canonical})
            oem = _http_json(oembed_url, timeout=5.0)
            track["title"] = oem.get("title") or track["title"]
            if oem.get("thumbnail_url"):
                track["thumbnail"] = oem["thumbnail_url"]
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403, 404):
                track["available"] = False
                track["restrictedReason"] = f"Spotify resource unavailable (HTTP {exc.code})"
        except Exception:
            pass

        try:
            tok = _get_spotify_access_token()
            if tok:
                endpoint = {
                    "track": f"https://api.spotify.com/v1/tracks/{info['media_id']}",
                    "album": f"https://api.spotify.com/v1/albums/{info['media_id']}",
                    "playlist": f"https://api.spotify.com/v1/playlists/{info['media_id']}",
                }[info["kind"]]
                meta = _http_json(endpoint, headers={"Authorization": f"Bearer {tok}"}, timeout=6.0)
                track["title"] = meta.get("name") or track["title"]
                if info["kind"] == "track":
                    artists = [a.get("name", "") for a in (meta.get("artists") or []) if a.get("name")]
                    track["artist"] = ", ".join(artists) or track["artist"]
                    track["album"] = (meta.get("album") or {}).get("name") or track["album"]
                    imgs = (meta.get("album") or {}).get("images") or []
                    if imgs:
                        track["thumbnail"] = imgs[0].get("url", track["thumbnail"])
                    track["duration"] = int(round((meta.get("duration_ms") or 0) / 1000))
                elif info["kind"] == "album":
                    artists = [a.get("name", "") for a in (meta.get("artists") or []) if a.get("name")]
                    track["artist"] = ", ".join(artists) or track["artist"]
                    imgs = meta.get("images") or []
                    if imgs:
                        track["thumbnail"] = imgs[0].get("url", track["thumbnail"])
                elif info["kind"] == "playlist":
                    owner = (meta.get("owner") or {}).get("display_name") or "Spotify"
                    track["artist"] = f"Curated by {owner}"
                    imgs = meta.get("images") or []
                    if imgs:
                        track["thumbnail"] = imgs[0].get("url", track["thumbnail"])
        except Exception:
            pass

        return track

    # 3. Direct Audio URL (MP3, WAV, OGG stream verification via HEAD only — zero file download!)
    parsed = urllib.parse.urlparse(canonical)
    ext = Path(parsed.path).suffix.lower()
    raw_name = urllib.parse.unquote(Path(parsed.path).name or "Audio Stream")
    stem = re.sub(r"\.(mp3|wav|ogg)$", "", raw_name, flags=re.I).replace("_", " ").replace("-", " - ").strip()
    title = stem or parsed.hostname or "Audio Stream"
    artist = parsed.hostname or "Direct Stream"
    if " - " in stem:
        parts = [p.strip() for p in stem.split(" - ", 1)]
        if parts[0] and parts[1]:
            artist, title = parts[0], parts[1]

    available = True
    restricted = ""
    detected_mime = ""
    if provider == "direct_probe":
        ssl_ctx = _get_ssl_context()
        try:
            req = urllib.request.Request(canonical, headers={"User-Agent": "TrueColorAsciiMusicStudio/1.0"}, method="HEAD")
            with urllib.request.urlopen(req, timeout=3.0, context=ssl_ctx) as resp:
                ctype = (resp.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
                detected_mime = ctype
                if ctype not in ALLOWED_AUDIO_MIMES and not ctype.startswith("audio/"):
                    raise ValueError(f"URL returned '{ctype or 'unknown'}' rather than an MP3/WAV/OGG audio stream")
        except ValueError:
            raise
        except urllib.error.HTTPError as exc:
            if exc.code in (405, 501):
                # Some audio CDNs reject HEAD; verify headers only with 1-byte Range request.
                try:
                    greq = urllib.request.Request(
                        canonical,
                        headers={"User-Agent": "TrueColorAsciiMusicStudio/1.0", "Range": "bytes=0-0"},
                        method="GET",
                    )
                    with urllib.request.urlopen(greq, timeout=3.0, context=ssl_ctx) as gresp:
                        ctype = (gresp.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
                        detected_mime = ctype
                        if ctype not in ALLOWED_AUDIO_MIMES and not ctype.startswith("audio/"):
                            raise ValueError(f"URL returned '{ctype or 'unknown'}' rather than an MP3/WAV/OGG audio stream")
                except ValueError:
                    raise
                except Exception:
                    raise ValueError("Could not verify direct MP3/WAV/OGG audio stream at this URL")
            elif exc.code in (401, 403, 404, 410, 451):
                available = False
                restricted = f"Stream returned HTTP {exc.code}"
        except Exception:
            raise ValueError("Could not verify direct MP3/WAV/OGG audio stream at this URL")

        if ext not in ALLOWED_DIRECT_EXTS and not detected_mime.startswith("audio/") and detected_mime != "application/ogg":
            raise ValueError("Unsupported custom URL. Paste a YouTube link, Spotify link, or direct MP3/WAV/OGG stream.")

    fmt_label = (ext.lstrip(".") or detected_mime.split("/")[-1] or "AUDIO").upper()
    return {
        "id": f"dir_{base64.urlsafe_b64encode(canonical.encode('utf-8')).decode('ascii')[:24]}",
        "provider": "direct",
        "sourceLabel": f"Direct {fmt_label}",
        "kind": "stream",
        "mediaId": canonical,
        "title": title,
        "artist": artist,
        "album": parsed.hostname or "Direct Audio Stream",
        "thumbnail": "",
        "externalUrl": canonical,
        "embedUrl": canonical,
        "duration": 0,
        "available": available,
        "restrictedReason": restricted,
    }


def search_external_music(query: str, provider: str = "all", limit: int = 12) -> Dict[str, Any]:
    """Search external YouTube & Spotify APIs cleanly using server-side credentials."""
    clean_q = (query or "").strip()
    caps = get_provider_capabilities()
    results: List[Dict[str, Any]] = []
    warnings: List[str] = []

    if not clean_q:
        return {"results": [], "provider_status": caps, "warnings": []}

    want_yt = provider in ("all", "youtube")
    want_sp = provider in ("all", "spotify")

    # 1. Official YouTube Data API v3 Search
    if want_yt:
        yt_key = get_secret("YOUTUBE_API_KEY")
        if not yt_key:
            warnings.append("YouTube search requires YOUTUBE_API_KEY in server env / .env (direct YouTube URLs work without a key).")
        else:
            try:
                per_yt = max(4, min(12, limit if provider == "youtube" else limit // 2))
                s_url = "https://www.googleapis.com/youtube/v3/search?" + urllib.parse.urlencode({
                    "part": "snippet",
                    "type": "video",
                    "videoEmbeddable": "true",
                    "q": clean_q,
                    "maxResults": per_yt,
                    "key": yt_key,
                })
                s_data = _http_json(s_url, timeout=6.0)
                items = s_data.get("items") or []
                vid_ids = [it.get("id", {}).get("videoId") for it in items if it.get("id", {}).get("videoId")]
                dur_map: Dict[str, Tuple[int, bool, str]] = {}
                if vid_ids:
                    v_url = "https://www.googleapis.com/youtube/v3/videos?" + urllib.parse.urlencode({
                        "part": "contentDetails,status",
                        "id": ",".join(vid_ids),
                        "key": yt_key,
                    })
                    v_data = _http_json(v_url, timeout=6.0)
                    for vit in v_data.get("items") or []:
                        vid = vit.get("id", "")
                        det = vit.get("contentDetails") or {}
                        stat = vit.get("status") or {}
                        emb = stat.get("embeddable", True) is not False
                        restr = ""
                        if not emb:
                            restr = "Embedding disabled by creator"
                        elif (det.get("regionRestriction") or {}).get("blocked"):
                            restr = "Regional restrictions apply"
                        dur_map[vid] = (_parse_iso_duration(det.get("duration", "")), emb, restr)

                for it in items:
                    vid = (it.get("id") or {}).get("videoId")
                    if not vid:
                        continue
                    snip = it.get("snippet") or {}
                    thumbs = snip.get("thumbnails") or {}
                    thumb = ""
                    for tk in ("high", "medium", "default"):
                        if thumbs.get(tk, {}).get("url"):
                            thumb = thumbs[tk]["url"]
                            break
                    dur_s, emb_ok, restr = dur_map.get(vid, (0, True, ""))
                    results.append({
                        "id": f"yt_video_{vid}",
                        "provider": "youtube",
                        "sourceLabel": "YouTube IFrame",
                        "kind": "video",
                        "mediaId": vid,
                        "title": snip.get("title") or "YouTube Video",
                        "artist": snip.get("channelTitle") or "YouTube",
                        "album": "YouTube",
                        "thumbnail": thumb or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                        "externalUrl": f"https://www.youtube.com/watch?v={vid}",
                        "embedUrl": f"https://www.youtube.com/embed/{vid}?enablejsapi=1",
                        "duration": dur_s,
                        "available": emb_ok,
                        "restrictedReason": restr,
                    })
            except urllib.error.HTTPError as exc:
                warnings.append(f"YouTube search returned HTTP {exc.code}.")
            except Exception as exc:
                warnings.append(f"YouTube search unavailable: {exc}")

    # 2. Official Spotify Web API Search
    if want_sp:
        if not caps["spotify_search"]:
            warnings.append("Spotify search requires SPOTIFY_CLIENT_ID & SPOTIFY_CLIENT_SECRET in server env / .env (Spotify URLs work via embed without keys).")
        else:
            try:
                tok = _get_spotify_access_token()
                if tok:
                    per_sp = max(4, min(10, limit if provider == "spotify" else limit // 2))
                    sp_url = "https://api.spotify.com/v1/search?" + urllib.parse.urlencode({
                        "q": clean_q,
                        "type": "track,album,playlist",
                        "limit": per_sp,
                    })
                    sp_data = _http_json(sp_url, headers={"Authorization": f"Bearer {tok}"}, timeout=6.0)
                    for item in ((sp_data.get("tracks") or {}).get("items") or []):
                        tid = item.get("id")
                        if not tid:
                            continue
                        artists = ", ".join(a.get("name", "") for a in (item.get("artists") or []) if a.get("name"))
                        imgs = ((item.get("album") or {}).get("images") or [])
                        results.append({
                            "id": f"sp_track_{tid}",
                            "provider": "spotify",
                            "sourceLabel": "Spotify Track",
                            "kind": "track",
                            "mediaId": tid,
                            "title": item.get("name") or "Spotify Track",
                            "artist": artists or "Spotify Artist",
                            "album": (item.get("album") or {}).get("name") or "Spotify",
                            "thumbnail": imgs[0].get("url", "") if imgs else "",
                            "externalUrl": f"https://open.spotify.com/track/{tid}",
                            "embedUrl": f"https://open.spotify.com/embed/track/{tid}?utm_source=generator&theme=0",
                            "duration": int(round((item.get("duration_ms") or 0) / 1000)),
                            "available": True,
                            "restrictedReason": "",
                        })
                    for item in ((sp_data.get("albums") or {}).get("items") or [])[:2]:
                        aid = item.get("id")
                        if not aid:
                            continue
                        artists = ", ".join(a.get("name", "") for a in (item.get("artists") or []) if a.get("name"))
                        imgs = item.get("images") or []
                        results.append({
                            "id": f"sp_album_{aid}",
                            "provider": "spotify",
                            "sourceLabel": "Spotify Album",
                            "kind": "album",
                            "mediaId": aid,
                            "title": item.get("name") or "Spotify Album",
                            "artist": artists or "Spotify Artist",
                            "album": "Album Embed",
                            "thumbnail": imgs[0].get("url", "") if imgs else "",
                            "externalUrl": f"https://open.spotify.com/album/{aid}",
                            "embedUrl": f"https://open.spotify.com/embed/album/{aid}?utm_source=generator&theme=0",
                            "duration": 0,
                            "available": True,
                            "restrictedReason": "",
                        })
            except urllib.error.HTTPError as exc:
                warnings.append(f"Spotify search returned HTTP {exc.code}.")
            except Exception as exc:
                warnings.append(f"Spotify search unavailable: {exc}")

    return {
        "results": results,
        "provider_status": caps,
        "warnings": warnings,
    }
