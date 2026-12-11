"""External music metadata resolution and quota-free multi-provider search engine.

Uses quota-free YouTube search (yt-dlp ytsearch, Invidious API, Piped API), official
YouTube oEmbed / IFrame Player API, Audius API, Internet Archive, Deezer API, iTunes
Previews, official Spotify Web API / oEmbed, SoundCloud oEmbed, and safe HTTP HEAD
validation for public direct audio streams.
Never uses YouTube Data API v3 /search, never downloads audio files, and never
extracts or bypasses third-party media stream restrictions.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import base64
import html as html_lib
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import socket
import ssl
import subprocess
import time
from typing import Any, Dict, List, Optional, Tuple
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

BASE_DIR = Path(__file__).resolve().parent
ENV_FILE = BASE_DIR / ".env"

ALLOWED_DIRECT_EXTS = {".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".webm", ".opus"}
ALLOWED_AUDIO_MIMES = (
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/wave",
    "audio/x-wav",
    "audio/ogg",
    "audio/opus",
    "application/ogg",
    "audio/mp4",
    "audio/x-m4a",
    "audio/x-m4p",
    "audio/aac",
    "audio/aacp",
    "audio/flac",
    "audio/x-flac",
    "application/x-flac",
    "audio/webm",
)

_SPOTIFY_TOKEN_CACHE: Dict[str, Any] = {"token": "", "expires_at": 0.0}
_YT_SEARCH_CACHE: Dict[Tuple[str, int], Tuple[float, List[Dict[str, Any]]]] = {}
_YT_OEMBED_CACHE: Dict[str, Tuple[float, Tuple[bool, str, str, str]]] = {}
_INVIDIOUS_DYNAMIC_CACHE: Dict[str, Any] = {"urls": [], "fetched_at": 0.0}
_INSTANCE_HEALTH: Dict[str, Dict[str, Any]] = {}

_YTDLP_BIN: str = shutil.which("yt-dlp") or ("/usr/bin/yt-dlp" if Path("/usr/bin/yt-dlp").is_file() else "")
_DEFAULT_INVIDIOUS_INSTANCES: Tuple[str, ...] = (
    "https://yt.chocolatemoo53.com",
    "https://inv.nadeko.net",
    "https://yewtu.be",
    "https://invidious.nerdvpn.de",
    "https://invidious.f5.si",
    "https://invidious.privacyredirect.com",
)
_DEFAULT_PIPED_INSTANCES: Tuple[str, ...] = (
    "https://api.piped.private.coffee",
    "https://pipedapi.kavin.rocks",
    "https://pipedapi.moomoo.me",
    "https://pipedapi.adminforge.de",
    "https://pipedapi.tokhmi.xyz",
)


def _read_dotenv() -> Dict[str, str]:
    """Read optional .env key=value config from project or workspace root without mutating process env."""
    values: Dict[str, str] = {}
    for env_path in (BASE_DIR.parent / ".env", ENV_FILE):
        if not env_path.is_file():
            continue
        try:
            for line in env_path.read_text(encoding="utf-8").splitlines():
                stripped = line.strip()
                if stripped.startswith("export "):
                    stripped = stripped[len("export "):].strip()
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
    """Report external provider readiness (YouTube search works quota-free without API keys)."""
    sp_ok = bool(get_secret("SPOTIFY_CLIENT_ID") and get_secret("SPOTIFY_CLIENT_SECRET"))
    return {
        "youtube_search": True,
        "youtube_quota_free": True,
        "spotify_search": sp_ok,
        "youtube_embed": True,
        "spotify_embed": True,
        "soundcloud_embed": True,
        "audius_stream": True,
        "internet_archive": True,
        "deezer_preview": True,
        "itunes_preview": True,
        "direct_audio": True,
        "local_upload": True,
        "custom_url": True,
    }


def _youtube_auth_params_or_headers() -> Tuple[Optional[str], Dict[str, str]]:
    """Return (api_key, headers) using YOUTUBE_API_KEY or connected OAuth bearer token."""
    yt_key = get_secret("YOUTUBE_API_KEY")
    if yt_key:
        return yt_key, {}
    try:
        import youtube_oauth
        tok = youtube_oauth._get_valid_access_token()
        if tok:
            return None, {"Authorization": f"Bearer {tok}"}
    except Exception:
        pass
    return None, {}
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

    # Normalize bare domain links such as youtube.com/..., open.spotify.com/..., or soundcloud.com/...
    if "://" not in text and re.match(r"^(www\.|m\.|music\.|on\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com|open\.spotify\.com|soundcloud\.com)(/|$)", text, re.I):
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

        # Treat auto-generated YouTube Mixes (list=RD...) as individual tracks so universal fallback works cleanly
        is_yt_mix = bool(re.match(r"^RD", list_id, re.I))
        valid_list = list_id if (not is_yt_mix and re.match(r"^[A-Za-z0-9_-]{6,80}$", list_id)) else ""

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

    # 3b. SoundCloud tracks / sets / shortlinks: soundcloud.com/<user>/<track-or-set> or on.soundcloud.com/...
    if host in ("soundcloud.com", "www.soundcloud.com", "m.soundcloud.com", "on.soundcloud.com"):
        parts = [p for p in parsed.path.split("/") if p]
        if len(parts) >= 1:
            if host != "on.soundcloud.com" and len(parts) < 2:
                raise ValueError("Invalid SoundCloud link. Paste a track or playlist URL.")
            kind = "playlist" if "sets" in parts else "track"
            canonical = f"https://{host}/{'/'.join(parts[:4])}" if host == "on.soundcloud.com" else f"https://soundcloud.com/{'/'.join(parts[:4])}"
            widget_url = (
                "https://w.soundcloud.com/player/?"
                + urllib.parse.urlencode({
                    "url": canonical,
                    "color": "#9a7eff",
                    "auto_play": "true",
                    "hide_related": "true",
                    "show_comments": "false",
                    "show_user": "true",
                    "show_reposts": "false",
                    "show_teaser": "false",
                    "visual": "true",
                })
            )
            return {
                "provider": "soundcloud",
                "kind": kind,
                "media_id": canonical,
                "canonical_url": canonical,
                "embed_url": widget_url,
            }
        raise ValueError("Invalid SoundCloud link. Paste a track or playlist URL.")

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

        yt_key, yt_headers = _youtube_auth_params_or_headers()
        if (yt_key or yt_headers) and info["kind"] == "playlist":
            try:
                pl_qs = {"part": "snippet", "id": info["media_id"]}
                if yt_key:
                    pl_qs["key"] = yt_key
                pl_url = "https://www.googleapis.com/youtube/v3/playlists?" + urllib.parse.urlencode(pl_qs)
                pl_res = _http_json(pl_url, headers=yt_headers, timeout=6.0)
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

        if (yt_key or yt_headers) and info["kind"] == "video":
            try:
                v_qs = {"part": "snippet,contentDetails,status", "id": info["media_id"]}
                if yt_key:
                    v_qs["key"] = yt_key
                api_url = "https://www.googleapis.com/youtube/v3/videos?" + urllib.parse.urlencode(v_qs)
                res = _http_json(api_url, headers=yt_headers, timeout=6.0)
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
                    upload_stat = str(stat.get("uploadStatus") or "").lower()
                    priv_stat = str(stat.get("privacyStatus") or "").lower()
                    if priv_stat == "private" or upload_stat in ("deleted", "rejected", "failed"):
                        track["available"] = False
                        track["restrictedReason"] = "Video is private or unavailable on YouTube."
                    elif stat.get("embeddable") is False:
                        track["available"] = False
                        track["restrictedReason"] = "Embedding disabled by video owner"
                    elif ((det.get("contentRating") or {}).get("ytRating") or "") == "ytAgeRestricted":
                        track["available"] = False
                        track["restrictedReason"] = "Age-restricted video cannot be embedded in external players"
                    elif det.get("regionRestriction"):
                        reg = det["regionRestriction"]
                        blocked = reg.get("blocked") or []
                        allowed = reg.get("allowed")
                        if isinstance(allowed, list) and len(allowed) == 0:
                            track["available"] = False
                            track["restrictedReason"] = "Video is region-restricted in all regions"
                        elif blocked:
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

    # 2b. SoundCloud resolution via official SoundCloud oEmbed + Widget Player
    if provider == "soundcloud":
        slug = urllib.parse.unquote(canonical.rstrip("/").split("/")[-1]).replace("-", " ").strip()
        track = {
            "id": f"sc_{hash(canonical) & 0xffffffff:08x}",
            "provider": "soundcloud",
            "sourceLabel": "SoundCloud Widget",
            "kind": info["kind"],
            "mediaId": canonical,
            "title": slug.title() or "SoundCloud Track",
            "artist": "SoundCloud",
            "album": "SoundCloud Stream",
            "thumbnail": "",
            "externalUrl": canonical,
            "embedUrl": info["embed_url"],
            "duration": 0,
            "available": True,
            "restrictedReason": "",
        }
        try:
            oem_url = "https://soundcloud.com/oembed?" + urllib.parse.urlencode({"format": "json", "url": canonical})
            oem = _http_json(oem_url, timeout=5.0)
            raw_title = (oem.get("title") or "").strip()
            author = (oem.get("author_name") or "").strip()
            if raw_title and author and raw_title.lower().endswith(f" by {author.lower()}"):
                raw_title = raw_title[: -(len(author) + 4)].strip()
            track["title"] = raw_title or track["title"]
            track["artist"] = author or track["artist"]
            if oem.get("thumbnail_url"):
                track["thumbnail"] = oem["thumbnail_url"]
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403, 404):
                track["available"] = False
                track["restrictedReason"] = f"SoundCloud track unavailable or private (HTTP {exc.code})"
        except Exception:
            pass
        return track

    # 3. Direct Audio URL (MP3, WAV, OGG, M4A, AAC, FLAC, WEBM, OPUS stream)
    parsed = urllib.parse.urlparse(canonical)
    ext = Path(parsed.path).suffix.lower()
    raw_name = urllib.parse.unquote(Path(parsed.path).name or "Audio Stream")
    stem = re.sub(r"\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$", "", raw_name, flags=re.I).replace("_", " ").replace("-", " - ").strip()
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


def _record_instance_failure(base: str, status_code: int = 0) -> None:
    """Place failing Invidious/Piped instances on temporary cooldown so searches rotate cleanly."""
    now = time.time()
    entry = _INSTANCE_HEALTH.get(base) or {"failures": 0, "cooldown_until": 0.0}
    failures = int(entry.get("failures", 0)) + 1
    cooldown = 480.0 if status_code in (403, 410, 429) else min(600.0, 120.0 * failures)
    _INSTANCE_HEALTH[base] = {"failures": failures, "cooldown_until": now + cooldown}


def _record_instance_success(base: str) -> None:
    _INSTANCE_HEALTH[base] = {"failures": 0, "cooldown_until": 0.0}


def _healthy_instances(defaults: Tuple[str, ...], refresh_invidious: bool = False) -> List[str]:
    """Return operational non-cooled instances, optionally refreshing Invidious health registry."""
    now = time.time()
    pool: List[str] = list(defaults)
    if refresh_invidious:
        cached_urls = _INVIDIOUS_DYNAMIC_CACHE.get("urls") or []
        if not cached_urls or (now - float(_INVIDIOUS_DYNAMIC_CACHE.get("fetched_at") or 0.0)) > 1800.0:
            try:
                data = _http_json("https://api.invidious.io/instances.json?sort_by=health", timeout=2.8)
                discovered = []
                if isinstance(data, list):
                    for row in data:
                        if isinstance(row, list) and len(row) > 1 and isinstance(row[1], dict):
                            info = row[1]
                            uri = str(info.get("uri") or "").rstrip("/")
                            if uri.startswith("https://") and info.get("api") and uri not in discovered:
                                discovered.append(uri)
                _INVIDIOUS_DYNAMIC_CACHE["urls"] = discovered[:10]
                _INVIDIOUS_DYNAMIC_CACHE["fetched_at"] = now
            except Exception:
                _INVIDIOUS_DYNAMIC_CACHE["fetched_at"] = now - 1500.0
        for u in (_INVIDIOUS_DYNAMIC_CACHE.get("urls") or []):
            if u not in pool:
                pool.append(u)
    active = [u for u in pool if float((_INSTANCE_HEALTH.get(u) or {}).get("cooldown_until") or 0.0) <= now]
    return active or pool[:2]


def _resolve_youtube_oembed(video_id: str) -> Tuple[bool, str, str, str]:
    """Fetch canonical English title/author and embed availability via quota-free YouTube oEmbed."""
    now = time.time()
    cached = _YT_OEMBED_CACHE.get(video_id)
    if cached and (now - cached[0]) < 1800.0:
        return cached[1]
    url = "https://www.youtube.com/oembed?" + urllib.parse.urlencode({
        "url": f"https://www.youtube.com/watch?v={video_id}",
        "format": "json",
    })
    try:
        oem = _http_json(
            url,
            headers={"Accept-Language": "en-US,en;q=0.9", "User-Agent": "Mozilla/5.0"},
            timeout=2.6,
        )
        title = html_lib.unescape(str(oem.get("title") or "")).strip()
        if not title and isinstance(oem.get("html"), str):
            m_t = re.search(r'\btitle="([^"]+)"', oem["html"])
            if m_t:
                title = html_lib.unescape(m_t.group(1)).strip()
        author = html_lib.unescape(str(oem.get("author_name") or "")).strip()
        thumb = str(oem.get("thumbnail_url") or "").strip()
        val = (True, title, author, thumb)
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403, 404):
            val = (False, "", "", "")
        else:
            val = (True, "", "", "")
    except Exception:
        val = (True, "", "", "")
    if len(_YT_OEMBED_CACHE) > 250:
        _YT_OEMBED_CACHE.clear()
    _YT_OEMBED_CACHE[video_id] = (now, val)
    return val


def _make_yt_track(
    video_id: str,
    title: str,
    artist: str,
    duration: int = 0,
    thumbnail: str = "",
    discovery: str = "Quota-Free",
) -> Dict[str, Any]:
    vid = (video_id or "").strip()
    return {
        "id": f"yt_video_{vid}",
        "provider": "youtube",
        "sourceLabel": "YouTube IFrame",
        "discoverySource": discovery,
        "kind": "video",
        "mediaId": vid,
        "title": html_lib.unescape(str(title or "YouTube Video")).strip(),
        "artist": html_lib.unescape(str(artist or "YouTube")).strip() or "YouTube",
        "album": "YouTube",
        "thumbnail": thumbnail or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
        "externalUrl": f"https://www.youtube.com/watch?v={vid}",
        "embedUrl": f"https://www.youtube.com/embed/{vid}?enablejsapi=1",
        "duration": max(0, int(duration or 0)),
        "available": True,
        "restrictedReason": "",
    }


def _search_youtube_ytdlp(query: str, limit: int = 8) -> Tuple[List[Dict[str, Any]], str]:
    """Search YouTube without API quota using yt-dlp metadata-only ytsearch flat playlist."""
    if not _YTDLP_BIN:
        return [], "yt-dlp binary not installed"
    count = max(4, min(15, int(limit or 8)))
    cmd = [
        _YTDLP_BIN,
        "--dump-single-json",
        "--flat-playlist",
        "--no-warnings",
        "--ignore-errors",
        "--extractor-args",
        "youtube:lang=en",
        f"ytsearch{count}:{query}",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=7.5, check=False)
        if not proc.stdout:
            return [], f"yt-dlp returned rc={proc.returncode}"
        payload = json.loads(proc.stdout)
        out: List[Dict[str, Any]] = []
        for ent in (payload.get("entries") or []):
            if not isinstance(ent, dict):
                continue
            vid = str(ent.get("id") or "").strip()
            if not re.match(r"^[A-Za-z0-9_-]{11}$", vid):
                continue
            dur_val = ent.get("duration")
            try:
                dur_int = int(round(float(dur_val))) if dur_val else 0
            except (TypeError, ValueError):
                dur_int = 0
            ch = ent.get("channel") or ent.get("uploader") or ""
            thumbs = ent.get("thumbnails") or []
            thumb = ""
            if isinstance(thumbs, list) and thumbs:
                thumb = str((thumbs[-1] or {}).get("url") or "")
            out.append(_make_yt_track(vid, ent.get("title") or "", ch, dur_int, thumb, discovery="yt-dlp"))
        return out, ""
    except subprocess.TimeoutExpired:
        return [], "yt-dlp search timed out"
    except Exception as exc:
        return [], f"yt-dlp search unavailable: {exc}"


def _search_youtube_invidious(query: str, limit: int = 8) -> Tuple[List[Dict[str, Any]], str]:
    """Search YouTube via rotating public Invidious instances."""
    candidates = _healthy_instances(_DEFAULT_INVIDIOUS_INSTANCES, refresh_invidious=True)[:2]
    last_err = "no Invidious instances available"
    for base in candidates:
        try:
            u = f"{base}/api/v1/search?" + urllib.parse.urlencode({"q": query, "type": "video"})
            data = _http_json(u, headers={"User-Agent": "Mozilla/5.0"}, timeout=2.5)
            if not isinstance(data, list):
                _record_instance_failure(base)
                last_err = f"{base} returned unexpected payload"
                continue
            out: List[Dict[str, Any]] = []
            for item in data[:max(4, min(15, limit))]:
                if not isinstance(item, dict):
                    continue
                if item.get("type") and item.get("type") != "video":
                    continue
                vid = str(item.get("videoId") or "").strip()
                if not re.match(r"^[A-Za-z0-9_-]{11}$", vid):
                    continue
                thumbs = item.get("videoThumbnails") or []
                thumb = ""
                if isinstance(thumbs, list) and thumbs:
                    thumb = str((thumbs[0] or {}).get("url") or "")
                    if thumb.startswith("/"):
                        thumb = f"{base}{thumb}"
                out.append(
                    _make_yt_track(
                        vid,
                        item.get("title") or "",
                        item.get("author") or "",
                        int(item.get("lengthSeconds") or 0),
                        thumb,
                        discovery="Invidious",
                    )
                )
            _record_instance_success(base)
            return out, ""
        except urllib.error.HTTPError as exc:
            _record_instance_failure(base, exc.code)
            last_err = f"{base} HTTP {exc.code}"
        except Exception as exc:
            _record_instance_failure(base)
            last_err = f"{base}: {exc}"
    return [], last_err


def _search_youtube_piped(query: str, limit: int = 8) -> Tuple[List[Dict[str, Any]], str]:
    """Search YouTube via rotating public Piped API instances."""
    candidates = _healthy_instances(_DEFAULT_PIPED_INSTANCES, refresh_invidious=False)[:2]
    last_err = "no Piped instances available"
    for base in candidates:
        try:
            u = f"{base}/search?" + urllib.parse.urlencode({"q": query, "filter": "videos"})
            data = _http_json(u, headers={"User-Agent": "Mozilla/5.0"}, timeout=2.5)
            items = data.get("items") if isinstance(data, dict) else None
            if not isinstance(items, list):
                _record_instance_failure(base)
                last_err = f"{base} returned unexpected payload"
                continue
            out: List[Dict[str, Any]] = []
            for item in items[:max(4, min(15, limit))]:
                if not isinstance(item, dict):
                    continue
                raw_url = str(item.get("url") or "")
                m_vid = re.search(r"[?&]v=([A-Za-z0-9_-]{11})", raw_url)
                vid = m_vid.group(1) if m_vid else ""
                if not vid:
                    continue
                out.append(
                    _make_yt_track(
                        vid,
                        item.get("title") or "",
                        item.get("uploaderName") or "",
                        int(item.get("duration") or 0),
                        str(item.get("thumbnail") or ""),
                        discovery="Piped",
                    )
                )
            _record_instance_success(base)
            return out, ""
        except urllib.error.HTTPError as exc:
            _record_instance_failure(base, exc.code)
            last_err = f"{base} HTTP {exc.code}"
        except Exception as exc:
            _record_instance_failure(base)
            last_err = f"{base}: {exc}"
    return [], last_err


def _enrich_yt_candidates_oembed(
    items: List[Dict[str, Any]],
    max_check: int = 12,
    force_non_ascii_or_missing_author: bool = True,
) -> List[Dict[str, Any]]:
    """Use quota-free YouTube oEmbed to drop 401/403/404 unembeddable IDs and resolve English/channel metadata."""
    targets: List[Tuple[int, str]] = []
    for idx, it in enumerate(items[:max_check]):
        vid = str(it.get("mediaId") or "")
        if not vid:
            continue
        title = str(it.get("title") or "")
        artist = str(it.get("artist") or "")
        has_non_ascii = bool(re.search(r"[^\x00-\x7f]", title))
        missing_artist = artist.lower() in ("", "none", "youtube", "youtube stream")
        if (not force_non_ascii_or_missing_author) or has_non_ascii or missing_artist:
            targets.append((idx, vid))

    if not targets:
        return items

    resolved: Dict[int, Tuple[bool, str, str, str]] = {}
    with ThreadPoolExecutor(max_workers=min(8, len(targets))) as pool:
        futs = {pool.submit(_resolve_youtube_oembed, vid): idx for idx, vid in targets}
        for fut, idx in futs.items():
            try:
                resolved[idx] = fut.result(timeout=2.8)
            except Exception:
                pass

    cleaned: List[Dict[str, Any]] = []
    for idx, it in enumerate(items):
        if idx in resolved:
            ok_emb, oe_title, oe_author, oe_thumb = resolved[idx]
            if not ok_emb:
                continue
            updated = dict(it)
            if oe_title:
                if updated.get("title") and updated["title"] != oe_title:
                    updated["altTitle"] = updated["title"]
                updated["title"] = oe_title
            if oe_author:
                updated["artist"] = oe_author
            if oe_thumb and not updated.get("thumbnail"):
                updated["thumbnail"] = oe_thumb
            cleaned.append(updated)
        else:
            cleaned.append(it)
    return cleaned


def _search_youtube_quota_free(
    query: str,
    limit: int = 10,
    verify_oembed: bool = True,
) -> Tuple[List[Dict[str, Any]], List[str]]:
    """Search YouTube in parallel via yt-dlp, Invidious, and Piped without YouTube Data API Search."""
    clean_q = (query or "").strip()
    if not clean_q:
        return [], []
    now = time.time()
    cache_k = (clean_q.lower(), int(limit))
    cached = _YT_SEARCH_CACHE.get(cache_k)
    if cached and (now - cached[0]) < 900.0:
        return [dict(item) for item in cached[1]], []

    warnings: List[str] = []
    provider_lists: Dict[str, List[Dict[str, Any]]] = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        futs = {
            "ytdlp": pool.submit(_search_youtube_ytdlp, clean_q, max(6, limit)),
            "piped": pool.submit(_search_youtube_piped, clean_q, max(6, limit)),
            "invidious": pool.submit(_search_youtube_invidious, clean_q, max(6, limit)),
        }
        for name, fut in futs.items():
            try:
                rows, err = fut.result(timeout=8.0)
                provider_lists[name] = rows
                if err and not rows:
                    warnings.append(f"{name}: {err}")
            except Exception as exc:
                provider_lists[name] = []
                warnings.append(f"{name}: {exc}")

    by_vid: Dict[str, Dict[str, Any]] = {}
    for source_name in ("ytdlp", "piped", "invidious"):
        for item in provider_lists.get(source_name, []):
            vid = item.get("mediaId") or ""
            if not vid:
                continue
            existing = by_vid.get(vid)
            if not existing:
                by_vid[vid] = dict(item)
            else:
                if (existing.get("duration") or 0) <= 0 and (item.get("duration") or 0) > 0:
                    existing["duration"] = item["duration"]
                if existing.get("artist", "").lower() in ("", "none", "youtube") and item.get("artist", "").lower() not in ("", "none", "youtube"):
                    existing["artist"] = item["artist"]

    merged = list(by_vid.values())[:max(limit, 12)]
    if verify_oembed and merged:
        merged = _enrich_yt_candidates_oembed(
            merged,
            max_check=min(12, len(merged)),
            force_non_ascii_or_missing_author=True,
        )

    final_rows = merged[:max(1, limit)]
    # Only surface warnings if EVERY YouTube search backend failed to return results
    out_warnings = warnings[:2] if not final_rows else []
    if final_rows:
        if len(_YT_SEARCH_CACHE) > 120:
            _YT_SEARCH_CACHE.clear()
        _YT_SEARCH_CACHE[cache_k] = (now, [dict(x) for x in final_rows])
    return final_rows, out_warnings


def search_external_music(
    query: str,
    provider: str = "all",
    limit: int = 12,
    playable_only: bool = False,
) -> Dict[str, Any]:
    """Search quota-free YouTube (yt-dlp/Invidious/Piped), Audius, Archive, Deezer, iTunes, and optional Spotify."""
    clean_q = (query or "").strip()
    caps = get_provider_capabilities()
    results: List[Dict[str, Any]] = []
    warnings: List[str] = []

    if not clean_q:
        return {"results": [], "provider_status": caps, "warnings": []}

    want_yt = provider in ("all", "youtube")
    want_sp = provider in ("all", "spotify")
    want_aud = provider in ("all", "audius", "authorized")
    want_ia = provider in ("all", "archive", "authorized")
    want_dz = provider in ("all", "deezer", "authorized")
    want_it = provider in ("all", "itunes", "authorized")

    def _run_yt_search() -> Tuple[List[Dict[str, Any]], List[str]]:
        per_yt = max(6, min(15, limit if provider == "youtube" else max(8, limit // 2)))
        return _search_youtube_quota_free(clean_q, limit=per_yt, verify_oembed=playable_only or provider == "youtube")

    def _run_sp_search() -> Tuple[List[Dict[str, Any]], List[str]]:
        if not caps["spotify_search"]:
            if provider == "spotify":
                return [], ["Spotify search requires SPOTIFY_CLIENT_ID & SPOTIFY_CLIENT_SECRET in server env / .env (Spotify URLs work via embed without keys)."]
            return [], []
        out_sp: List[Dict[str, Any]] = []
        try:
            tok = _get_spotify_access_token()
            if tok:
                per_sp = max(4, min(10, limit if provider == "spotify" else limit // 2))
                sp_url = "https://api.spotify.com/v1/search?" + urllib.parse.urlencode({
                    "q": clean_q,
                    "type": "track,album,playlist",
                    "limit": per_sp,
                })
                sp_data = _http_json(sp_url, headers={"Authorization": f"Bearer {tok}"}, timeout=5.0)
                for item in ((sp_data.get("tracks") or {}).get("items") or []):
                    tid = item.get("id")
                    if not tid:
                        continue
                    artists = ", ".join(a.get("name", "") for a in (item.get("artists") or []) if a.get("name"))
                    imgs = ((item.get("album") or {}).get("images") or [])
                    out_sp.append({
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
                    out_sp.append({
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
            return [], [f"Spotify search returned HTTP {exc.code}."]
        except Exception as exc:
            return [], [f"Spotify search unavailable: {exc}"]
        return out_sp, []

    tasks: Dict[str, Any] = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        if want_yt:
            tasks["yt"] = pool.submit(_run_yt_search)
        if want_sp:
            tasks["sp"] = pool.submit(_run_sp_search)
        if want_aud:
            tasks["aud"] = pool.submit(_search_audius_tracks, clean_q, 6 if provider == "audius" else 4)
        if want_ia:
            tasks["ia"] = pool.submit(_search_archive_tracks, clean_q, 3)
        if want_dz:
            tasks["dz"] = pool.submit(_search_deezer_tracks, clean_q, 5 if provider == "deezer" else 3)
        if want_it:
            tasks["it"] = pool.submit(_search_itunes_tracks, clean_q, 6 if provider == "itunes" else 4)

        for key in ("yt", "sp", "aud", "ia", "dz", "it"):
            fut = tasks.get(key)
            if not fut:
                continue
            try:
                res = fut.result(timeout=9.0)
                if isinstance(res, tuple) and len(res) == 2:
                    results.extend(res[0] or [])
                    warnings.extend(res[1] or [])
                elif isinstance(res, list):
                    results.extend(res)
            except Exception as exc:
                warnings.append(f"{key} search failed: {exc}")

    return {
        "results": results,
        "provider_status": caps,
        "warnings": warnings,
    }


_NOISE_SEGMENTS_RE = re.compile(
    r"\b(acoustic\s+karaoke|karaoke|with\s+(?:english|hindi|urdu)?\s*(?:lyrics?|subtitles?|subs)|"
    r"official\s+(?:music\s+)?(?:lyrical\s+)?(?:video|audio)|"
    r"full\s+(?:uncut\s+)?(?:lyric(?:al)?|music|audio|video)?\s*(?:song|video|audio|track)|"
    r"uncut\s+(?:full\s+)?(?:song|video|audio)?|uncut|"
    r"(?:lyrical|lyric|music|audio|video)\s+(?:video|song|track|version)|"
    r"title\s+track|title\s+song|theme\s+(?:song|track)|main\s+title|soundtrack|original\s+soundtrack|\bost\b|"
    r"lyrical|lyrics|guitar\s+chords|"
    r"(?:new|latest|superhit|evergreen|trending)\s+(?:hindi|bollywood|punjabi|bengali|tamil)?\s*(?:song|video|track)|"
    r"out\s+now|motion\s+poster|teaser|promo|trailer|jukebox|"
    r"full\s*hd|ultra\s*hd|\buhd\b|\bhq\b|\bhd\b|\b8k\b|\b4k\b|\b2k\b|1080p|720p|480p|"
    r"visualizer|whatsapp\s+status|status\s+video|8d\s+audio|3d\s+audio|dolby\s+atmos|spatial\s+audio|"
    r"remastered?(?:\s+\d{4})?|slowed\s*[\+×x]?\s*reverb|slowed|reverb|unplugged|cover)\b",
    re.I,
)
_INDIC_NOISE_RE = re.compile(
    r"(टाइटल\s*(?:गीत|ट्रैक|सॉन्ग)|वीडियो\s*गीत\s*के\s*बोल\s*के\s*साथ|बोल\s*के\s*साथ|पूरा\s*(?:गीत|गाना)|नया\s*वीडियो|ऑफिशियल\s*(?:वीडियो|ऑडियो)|लिरिकल\s*वीडियो|लिरिक्स|वीडियो|ऑडियो|"
    r"টাইটেল\s*(?:গান|ট্র্যাক)|লিরিকাল\s*ভিডিও|সম্পূর্ণ\s*গান|অফিসিয়াল\s*ভিডিও|লিরিক্স|ভিডিও|অডিও)"
)
_GENERIC_TITLES = {"", "youtube track", "youtube video", "youtube playlist", "spotify track", "untitled track"}
_GENERIC_ARTISTS = {"", "youtube", "youtube stream", "youtube playlist", "external artist", "spotify", "soundcloud", "various artists"}
_CHANNEL_NOISE_RE = re.compile(
    r"(karaoke|lyrics|lyrical|chords|vevo|official|records|record\s*label|"
    r"entertainment|entertainments|way\s+of\s+entertainment|films|pictures|cinema|studios?|productions?|media|creation|creations|"
    r"television|\btv\b|\bseries\b|sony\s*music|t-?series|zee\s*music|saregama|tips\s+(?:official|music)|yrf|eros|speed\s*records|"
    r"venus|ishtar|coke\s*studio|music\s*(?:unplugged|box|world|junction|factory|adda|zone|club|x)|"
    r"nocopyrightsounds|\bncs\b|monstercat|bam\s*hindi|beats|vibes|hub|status|tunes|melod(?:y|ies)|jukebox|sangeet|geet|worldwide|network|channel)",
    re.I,
)


def _norm_dashes(text: str) -> str:
    return re.sub(r"[\u2012\u2013\u2014\u2015\u2212]", "-", unicodedata.normalize("NFKC", str(text or "")))


_DEV_VOWELS_INDEP = {
    "\u0905": "a", "\u0906": "a", "\u0907": "i", "\u0908": "i", "\u0909": "u", "\u090a": "u",
    "\u090b": "ri", "\u090f": "e", "\u0910": "ai", "\u0913": "o", "\u0914": "au", "\u090d": "e", "\u0911": "o",
}
_DEV_CONS = {
    "\u0915": "k", "\u0916": "kh", "\u0917": "g", "\u0918": "gh", "\u0919": "ng",
    "\u091a": "ch", "\u091b": "chh", "\u091c": "j", "\u091d": "jh", "\u091e": "ny",
    "\u091f": "t", "\u0920": "th", "\u0921": "d", "\u0922": "dh", "\u0923": "n",
    "\u0924": "t", "\u0925": "th", "\u0926": "d", "\u0927": "dh", "\u0928": "n",
    "\u092a": "p", "\u092b": "ph", "\u092c": "b", "\u092d": "bh", "\u092e": "m",
    "\u092f": "y", "\u0930": "r", "\u0932": "l", "\u0935": "v", "\u0936": "sh",
    "\u0937": "sh", "\u0938": "s", "\u0939": "h",
    "\u0958": "q", "\u0959": "kh", "\u095a": "gh", "\u095b": "z", "\u095c": "r", "\u095d": "rh", "\u095e": "f", "\u095f": "y",
}
_DEV_MATRAS = {
    "\u093e": "a", "\u093f": "i", "\u0940": "i", "\u0941": "u", "\u0942": "u", "\u0943": "ri",
    "\u0947": "e", "\u0948": "ai", "\u094b": "o", "\u094c": "au", "\u0945": "e", "\u0949": "o",
}
_BEN_VOWELS_INDEP = {
    "\u0985": "a", "\u0986": "a", "\u0987": "i", "\u0988": "i", "\u0989": "u", "\u098a": "u",
    "\u098b": "ri", "\u098f": "e", "\u0990": "oi", "\u0993": "o", "\u0994": "ou",
}
_BEN_CONS = {
    "\u0995": "k", "\u0996": "kh", "\u0997": "g", "\u0998": "gh", "\u0999": "ng",
    "\u099a": "ch", "\u099b": "chh", "\u099c": "j", "\u099d": "jh", "\u099e": "ny",
    "\u099f": "t", "\u09a0": "th", "\u09a1": "d", "\u09a2": "dh", "\u09a3": "n",
    "\u09a4": "t", "\u09a5": "th", "\u09a6": "d", "\u09a7": "dh", "\u09a8": "n",
    "\u09aa": "p", "\u09ab": "ph", "\u09ac": "b", "\u09ad": "bh", "\u09ae": "m",
    "\u09af": "j", "\u09b0": "r", "\u09b2": "l", "\u09b6": "sh", "\u09b7": "sh",
    "\u09b8": "s", "\u09b9": "h", "\u09dc": "r", "\u09dd": "rh", "\u09df": "y",
}
_BEN_MATRAS = {
    "\u09be": "a", "\u09bf": "i", "\u09c0": "i", "\u09c1": "u", "\u09c2": "u", "\u09c3": "ri",
    "\u09c7": "e", "\u09c8": "oi", "\u09cb": "o", "\u09cc": "ou",
}


def _indic_to_latin(word: str) -> str:
    """Lightweight Devanagari/Bengali -> Latin phonetic transliterator for cross-script track matching."""
    out: List[str] = []
    i = 0
    n = len(word)
    while i < n:
        ch = word[i]
        # Handle Nukta composition where supported
        nxt = word[i + 1] if i + 1 < n else ""
        if ch in _DEV_VOWELS_INDEP:
            out.append(_DEV_VOWELS_INDEP[ch])
            i += 1
        elif ch in _BEN_VOWELS_INDEP:
            out.append(_BEN_VOWELS_INDEP[ch])
            i += 1
        elif ch in _DEV_CONS or ch in _BEN_CONS:
            cons = _DEV_CONS.get(ch) or _BEN_CONS.get(ch, "")
            # Consume Nukta (\u093c / \u09bc) and map common nukta sounds
            if nxt in ("\u093c", "\u09bc"):
                if ch == "\u092b":
                    cons = "f"
                elif ch == "\u091c":
                    cons = "z"
                elif ch == "\u0916":
                    cons = "kh"
                elif ch in ("\u0921", "\u09a1"):
                    cons = "r"
                i += 1
                nxt = word[i + 1] if i + 1 < n else ""
            out.append(cons)
            if nxt == "\u094d" or nxt == "\u09cd":  # halant / hasanta
                i += 2
            elif nxt in _DEV_MATRAS:
                out.append(_DEV_MATRAS[nxt])
                i += 2
            elif nxt in _BEN_MATRAS:
                out.append(_BEN_MATRAS[nxt])
                i += 2
            else:
                # Add inherent vowel 'a' only mid-word before another consonant (approximate schwa deletion)
                if i + 1 < n and word[i + 1] not in ("\u0902", "\u0901", "\u0982", "\u0981"):
                    out.append("a")
                i += 1
        elif ch in ("\u0902", "\u0901", "\u0982", "\u0981"):
            out.append("n")
            i += 1
        elif ch in ("\u0903", "\u0983"):
            out.append("h")
            i += 1
        elif "0" <= ch <= "9":
            out.append(ch)
            i += 1
        elif "\u0966" <= ch <= "\u096f":
            out.append(str(ord(ch) - 0x0966))
            i += 1
        elif "\u09e6" <= ch <= "\u09ef":
            out.append(str(ord(ch) - 0x09E6))
            i += 1
        else:
            out.append(ch)
            i += 1
    roman = "".join(out)
    # Normalize common Indic-Roman spelling variations (aa/ee/oo/iy/ph->f)
    roman = re.sub(r"aa+", "a", roman)
    roman = re.sub(r"(?:ee|ii)+", "i", roman)
    roman = re.sub(r"(?:oo|uu)+", "u", roman)
    return roman


def _fold_latin_accents(word: str) -> str:
    if all(ord(c) < 0x0250 for c in word):
        nfkd = unicodedata.normalize("NFKD", word)
        return "".join(c for c in nfkd if not unicodedata.combining(c))
    return word


def _extract_unicode_words(text: str) -> List[str]:
    norm = _norm_dashes(text)
    words: List[str] = []
    cur: List[str] = []
    for ch in norm:
        cat = unicodedata.category(ch)
        if ch.isalnum() or cat in ("Mn", "Mc"):
            cur.append(ch)
        else:
            if cur:
                words.append("".join(cur).lower())
                cur.clear()
    if cur:
        words.append("".join(cur).lower())
    return words


_MULTILINGUAL_STOP_WORDS = {
    "the", "and", "feat", "with", "song", "audio", "official", "video", "remix", "karaoke",
    "lyrics", "lyric", "lyrical", "acoustic", "full", "live", "title", "track", "theme", "ost",
    "uncut", "version", "edit", "hd", "uhd", "hq", "4k", "2k", "new",
    "गीत", "गाना", "वीडियो", "लिरिक्स", "लिरिकल", "ऑडियो", "बोल", "साथ", "पूरा", "नया", "टाइटल",
    "গান", "ভিডিও", "লিরিক্স", "লিরিকাল", "অডিও", "সম্পূর্ণ", "টাইটেল",
}


def _strip_brackets_and_noise(text: str) -> str:
    t = _norm_dashes(text)
    t = re.sub(r"https?://\S+", " ", t)
    t = re.sub(r"#[\w\u0900-\u09ff-]+", " ", t)
    t = re.sub(r"[\U00010000-\U0010ffff\u2600-\u27bf]", " ", t)
    bracket_noise = (
        r"(official|video|audio|lyric|lyrical|karaoke|hd|uhd|4k|2k|8k|1080p|720p|visualizer|"
        r"remaster|album\s*version|radio\s*edit|live|full\s*(?:song|audio|video)|uncut|cover|"
        r"unplugged|release|ncs|copyright\s*free|slowed|reverb|lofi|edit\s*audio|promo|"
        r"title\s*track|title\s*song|from\s+[\"'].+?[\"'])"
    )
    t = re.sub(rf"\([^)]*{bracket_noise}[^)]*\)", " ", t, flags=re.I)
    t = re.sub(rf"\[[^\]]*{bracket_noise}[^\]]*\]", " ", t, flags=re.I)
    t = _NOISE_SEGMENTS_RE.sub(" ", t)
    t = _INDIC_NOISE_RE.sub(" ", t)
    t = re.sub(r"\(\s*\)|\[\s*\]", " ", t)
    return re.sub(r"\s+", " ", t).strip(" -|·:/")


def _extract_song_identity(title: str, artist: str = "") -> Dict[str, Any]:
    """Universally parse noisy music/YouTube titles into core song title, real artist/singer, and clean multi-provider queries."""
    raw_t = _norm_dashes(title or "").strip()
    if raw_t.lower() in _GENERIC_TITLES:
        raw_t = ""

    raw_a = re.sub(r"\s*-\s*Topic$", "", _norm_dashes(artist or ""), flags=re.I)
    raw_a = re.sub(r"\b(VEVO|Official)\b", "", raw_a, flags=re.I).strip()
    clean_artist = "" if raw_a.lower() in _GENERIC_ARTISTS else raw_a

    raw_segments = [s.strip() for s in re.split(r"\s*[|•//]\s*", raw_t) if s.strip()] if raw_t else []
    cleaned_segments = [_strip_brackets_and_noise(seg) for seg in raw_segments]
    cleaned_segments = [seg for seg in cleaned_segments if seg and len(_title_tokens(seg)) > 0]

    # Detect uploader/channel names: regex match, multi-part tagline ("Name - The Way of..."), or matches trailing title badge
    trailing_seg = raw_segments[-1].lower() if len(raw_segments) >= 2 else ""
    artist_is_channel = bool(
        clean_artist
        and (
            _CHANNEL_NOISE_RE.search(clean_artist)
            or (" - " in raw_a and len(raw_a.split(" - ", 1)[1].split()) >= 2)
            or (trailing_seg and len(trailing_seg) >= 3 and (trailing_seg == clean_artist.lower() or clean_artist.lower().startswith(trailing_seg + " ") or clean_artist.lower().startswith(trailing_seg + "-")))
        )
    )

    # Filter out trailing/channel-badge segments from cleaned_segments so channel tags don't pollute artist matching
    raw_a_prefix = re.split(r"\s+-\s+|\s+\|\s+", raw_a.lower())[0].strip() if raw_a else ""
    if len(cleaned_segments) > 1:
        cleaned_segments = [
            seg for idx, seg in enumerate(cleaned_segments)
            if idx == 0 or (
                not _CHANNEL_NOISE_RE.search(seg)
                and seg.lower() != raw_a.lower()
                and (not raw_a_prefix or seg.lower() != raw_a_prefix)
            )
        ]

    extracted_inline_artist = ""
    if cleaned_segments:
        m_by = re.match(r"^(.+?)\s+(?:by|ft\.?|feat\.?)\s+([^-|•]+)$", cleaned_segments[0], re.I)
        if m_by and len(_title_tokens(m_by.group(1))) >= 1 and len(_title_tokens(m_by.group(2))) >= 1:
            cleaned_segments[0] = m_by.group(1).strip(" -|·:/")
            extracted_inline_artist = m_by.group(2).strip(" -|·:/")
            if extracted_inline_artist not in cleaned_segments[1:]:
                cleaned_segments.insert(1, extracted_inline_artist)

    core_title = cleaned_segments[0] if cleaned_segments else _strip_brackets_and_noise(raw_t)
    # Handle dash-separated metadata cleanly ('Artist - Song' or 'Song - Artist | Movie')
    if " - " in core_title:
        parts = [p.strip() for p in core_title.split(" - ") if p.strip() and len(_title_tokens(p)) > 0]
        if len(parts) >= 2:
            a_toks_raw = _title_tokens(clean_artist) if (clean_artist and not artist_is_channel) else set()
            p0_toks = _title_tokens(parts[0])
            p1_toks = _title_tokens(parts[1])
            if a_toks_raw and p0_toks and (p0_toks & a_toks_raw) and not (p1_toks & a_toks_raw):
                core_title = parts[1]
                cleaned_segments = [parts[1], parts[0]] + cleaned_segments[1:]
            elif a_toks_raw and p1_toks and (p1_toks & a_toks_raw) and not (p0_toks & a_toks_raw):
                core_title = parts[0]
                cleaned_segments = parts + cleaned_segments[1:]
            elif (len(raw_segments) > 1 or re.search(r"[&,]", parts[1])) and len(p0_toks) >= 1:
                core_title = parts[0]
                cleaned_segments = parts + cleaned_segments[1:]
        elif len(parts) == 1:
            core_title = parts[0]

    # Do not let fan uploaders or labels block official recordings as the expected singer
    effective_artist = "" if artist_is_channel else clean_artist
    if extracted_inline_artist and effective_artist and not (_title_tokens(extracted_inline_artist) & _title_tokens(effective_artist)):
        effective_artist = ""
    if not effective_artist and extracted_inline_artist:
        effective_artist = extracted_inline_artist

    core_toks = _title_tokens(core_title)
    extra_segments: List[str] = []
    seen_seg_keys: set[str] = {core_title.lower()}
    for seg in (cleaned_segments[1:] if len(cleaned_segments) > 1 else []):
        seg_key = seg.strip().lower()
        seg_toks = _title_tokens(seg)
        if not seg_toks or seg_key in seen_seg_keys or seg_toks == core_toks:
            continue
        seen_seg_keys.add(seg_key)
        extra_segments.append(seg)

    # Rank single/duet artist or movie segments ahead of multi-comma actor cast lists
    primary_hints = [s for s in extra_segments if s.count(",") < 2]
    secondary_hints = [s for s in extra_segments if s.count(",") >= 2]
    ordered_hints = primary_hints + secondary_hints
    context_text = " ".join(ordered_hints).strip()

    queries: List[str] = []
    if core_title:
        if effective_artist and effective_artist.lower() not in core_title.lower():
            primary_q = f"{core_title} {effective_artist}"
            queries.append(primary_q)
        for seg in ordered_hints[:3]:
            seg_words = re.split(r"[&,]+", seg)
            first_seg = seg_words[0].strip() if seg_words else seg.strip()
            if first_seg and len(_title_tokens(first_seg)) > 0 and not _CHANNEL_NOISE_RE.search(first_seg):
                cand_q = f"{core_title} {first_seg}".strip()
                if cand_q not in queries:
                    queries.append(cand_q)
        if core_title not in queries:
            queries.append(core_title)

    search_query = queries[0] if queries else core_title
    return {
        "core_title": core_title,
        "clean_artist": effective_artist,
        "raw_artist": raw_a,
        "context_text": context_text,
        "extra_segments": ordered_hints,
        "queries": queries[:4],
        "search_query": re.sub(r"\s+", " ", search_query).strip(),
    }


def _clean_song_query(title: str, artist: str = "") -> str:
    """Return clean search query extracted from noisy titles and artists."""
    return _extract_song_identity(title, artist)["search_query"]


def _title_tokens(text: str) -> set[str]:
    words = _extract_unicode_words(text)
    out: set[str] = set()
    for w in words:
        w = _fold_latin_accents(w)
        if w in _MULTILINGUAL_STOP_WORDS:
            continue
        # Keep words >= 2 chars, or CJK/Hangul single ideographs
        if len(w) >= 2 or (len(w) == 1 and ord(w) >= 0x3040):
            out.add(w)
    return out


def _phonetic_tokens(text: str) -> set[str]:
    """Transliterate Indic/accented words into ASCII phonetic tokens for cross-script matching."""
    out: set[str] = set()
    for w in _title_tokens(text):
        has_indic = any(("\u0900" <= c <= "\u09ff") for c in w)
        if has_indic:
            rom = _indic_to_latin(w)
            if len(rom) >= 2:
                out.add(rom)
        else:
            out.add(w)
    return out


def _token_overlap(toks_a: set[str], toks_b: set[str], phon_a: set[str], phon_b: set[str]) -> Tuple[int, bool]:
    direct = len(toks_a & toks_b)
    phon = len(phon_a & phon_b)
    if phon > direct:
        return phon, True
    return direct, False


_VARIANT_WORDS = {"karaoke", "instrumental", "acoustic", "cover", "lofi", "remix", "unplugged", "slowed", "reverb", "mashup", "ringtone", "ai"}
_DERIVATIVE_VARIANTS = {"karaoke", "instrumental", "cover", "lofi", "remix", "slowed", "reverb", "mashup", "ringtone", "ai"}
_NON_MUSIC_MONTAGE_RE = re.compile(r"\b(skills?|goals?|football|soccer|cricket|highlights?|montage|gameplay|pubg|bgmi|free\s*fire|valorant|fortnite|tiktok\s*compilation|reels?\s*compilation)\b", re.I)


def _extract_variants(text: str) -> set[str]:
    low = _norm_dashes(text or "").lower()
    return {w for w in _VARIANT_WORDS if re.search(rf"\b{w}\b", low)}


def _extract_cand_core_title(
    cand_raw_title: str,
    target_toks: Optional[set[str]] = None,
    hint_toks: Optional[set[str]] = None,
    target_phon: Optional[set[str]] = None,
    cand_artist: str = "",
) -> str:
    """Universally extract the primary song title from a candidate's YouTube/streaming title."""
    raw = _norm_dashes(cand_raw_title or "").strip()
    segs = [s.strip() for s in re.split(r"\s*[|•//]\s*", raw) if s.strip()]
    cleaned = [_strip_brackets_and_noise(seg) for seg in segs]
    cleaned = [seg for seg in cleaned if seg and len(_title_tokens(seg)) > 0]
    if not cleaned:
        return _strip_brackets_and_noise(raw)

    t_toks = target_toks or set()
    t_phon = target_phon or t_toks
    h_toks = hint_toks or set()
    c_art_toks = _title_tokens(cand_artist)

    def _best_dash_part(seg: str, allow_prefix_swap: bool = False) -> str:
        m_by = re.match(r"^(.+?)\s+(?:by|ft\.?|feat\.?)\s+([^-|•]+)$", seg, re.I)
        base = m_by.group(1).strip(" -|·:/") if (m_by and len(_title_tokens(m_by.group(1))) >= 1) else seg
        if " - " not in base:
            return base
        parts = [p.strip() for p in base.split(" - ") if p.strip() and len(_title_tokens(p)) > 0]
        if len(parts) < 2:
            return parts[0] if parts else base
        p0_t = _title_tokens(parts[0])
        p0_p = _phonetic_tokens(parts[0])
        p0_is_artist = allow_prefix_swap or bool(
            (h_toks & p0_t) or (c_art_toks & p0_t) or (h_toks & p0_p) or _CHANNEL_NOISE_RE.search(parts[0])
        )
        if t_toks and p0_is_artist:
            p0_c, _ = _token_overlap(t_toks, p0_t, t_phon, p0_p)
            p1_c, _ = _token_overlap(t_toks, _title_tokens(parts[1]), t_phon, _phonetic_tokens(parts[1]))
            if p1_c > p0_c and p0_c == 0 and len(_title_tokens(parts[1])) >= 1:
                return parts[1]
        if len(p0_t) >= 1:
            return parts[0]
        return base

    seg0_best = _best_dash_part(cleaned[0], allow_prefix_swap=False)
    # If seg[0] is clearly an artist/channel/label prefix (matches artist hints and 0 title overlap), inspect later segments
    if len(cleaned) > 1 and t_toks:
        s0_t = _title_tokens(seg0_best)
        s0_p = _phonetic_tokens(seg0_best)
        ov0, _ = _token_overlap(t_toks, s0_t, t_phon, s0_p)
        s0_is_artist = bool((h_toks & s0_t) or (c_art_toks & s0_t) or (h_toks & s0_p) or _CHANNEL_NOISE_RE.search(cleaned[0]))
        if ov0 == 0 and s0_is_artist:
            for seg in cleaned[1:]:
                cand_part = _best_dash_part(seg, allow_prefix_swap=True)
                ov_s, _ = _token_overlap(t_toks, _title_tokens(cand_part), t_phon, _phonetic_tokens(cand_part))
                if ov_s > 0:
                    return cand_part
    return seg0_best


def _score_alternative_track(
    identity: Dict[str, Any],
    cand: Dict[str, Any],
    target_duration: int = 0,
    target_title_raw: str = "",
) -> Tuple[float, bool, str]:
    """Strictly yet flexibly validate candidate track across formatting, scripts, artist extraction, and variants."""
    core_title = identity.get("core_title") or ""
    cand_raw_title = str(cand.get("title") or "")
    t_toks = _title_tokens(core_title)
    t_phon = _phonetic_tokens(core_title)
    clean_artist = identity.get("clean_artist") or ""
    ctx_text = identity.get("context_text") or ""
    hint_toks = _title_tokens(f"{clean_artist} {ctx_text}")

    cand_artist = str(cand.get("artist") or "")
    cand_core = _extract_cand_core_title(
        cand_raw_title,
        target_toks=t_toks,
        hint_toks=hint_toks,
        target_phon=t_phon,
        cand_artist=cand_artist,
    )
    c_toks = _title_tokens(cand_core or cand_raw_title)
    c_phon = _phonetic_tokens(cand_core or cand_raw_title)
    if not t_toks or not c_toks:
        return 0.0, False, "empty_title_tokens"

    common, used_phon = _token_overlap(t_toks, c_toks, t_phon, c_phon)
    if common == 0:
        return 0.0, False, "no_core_title_overlap"

    t_eval = t_phon if used_phon else t_toks
    c_eval = c_phon if used_phon else c_toks

    cand_album = str(cand.get("album") or "")
    cand_meta_str = f"{cand_artist} {cand_album} {cand_raw_title}"
    cand_meta_toks = _title_tokens(cand_meta_str)
    cand_meta_phon = _phonetic_tokens(cand_meta_str)

    # Check artist / context verification first so flexible title matching can safely allow shorter/unseparated titles
    artist_matched = False
    if clean_artist:
        a_toks = _title_tokens(clean_artist)
        a_phon = _phonetic_tokens(clean_artist)
        c_art_toks = _title_tokens(cand_artist)
        c_art_phon = _phonetic_tokens(cand_artist)
        art_ov, _ = _token_overlap(a_toks, c_art_toks, a_phon, c_art_phon)
        meta_ov, _ = _token_overlap(a_toks, cand_meta_toks, a_phon, cand_meta_phon)
        if a_toks and art_ov > 0:
            artist_matched = True
        elif a_toks and meta_ov > 0:
            artist_matched = True

    ctx_toks = _title_tokens(ctx_text)
    ctx_phon = _phonetic_tokens(ctx_text)
    ctx_overlap = 0
    if ctx_toks and cand_meta_toks:
        ctx_overlap, _ = _token_overlap(ctx_toks, cand_meta_toks, ctx_phon, cand_meta_phon)
        if ctx_overlap > 0:
            artist_matched = True

    has_artist_or_ctx = bool(clean_artist or ctx_toks)
    if has_artist_or_ctx and not artist_matched:
        return 0.3, False, "artist_or_album_mismatch"

    # Explain away artist/context tokens that appear in cand_core when title lacks '-' or '|' separators
    explain_toks = (_title_tokens(clean_artist) | ctx_toks) if not used_phon else (_phonetic_tokens(clean_artist) | ctx_phon)
    extra_c = c_eval - t_eval
    c_title_only = c_eval - (extra_c & explain_toks)
    if not c_title_only:
        c_title_only = c_eval

    recall = common / max(1, len(t_eval))
    precision = common / max(1, len(c_title_only))
    f1 = (2 * recall * precision) / max(1e-6, recall + precision)
    exact_phrase = _norm_dashes(core_title).lower() in _norm_dashes(cand_core).lower()
    is_subset_short = c_eval.issubset(t_eval) and len(c_eval) >= 1 and recall >= 0.50 and artist_matched

    title_ok = (recall >= 0.72 and f1 >= 0.60) or (exact_phrase and precision >= 0.45 and artist_matched) or is_subset_short
    if not title_ok:
        return f1, False, f"title_mismatch(recall={recall:.2f},f1={f1:.2f})"

    score = f1 + (0.25 if exact_phrase else 0.0)
    if clean_artist and artist_matched:
        score += 0.42
    if ctx_overlap > 0:
        score += min(0.50, ctx_overlap * 0.22)

    # Separate variant validation: reject conflicting karaoke/cover/lofi/remix variants and non-music montages
    target_vars = _extract_variants(target_title_raw or core_title)
    cand_vars = _extract_variants(f"{cand_raw_title} {cand_artist}")
    unsolicited_deriv = (cand_vars & _DERIVATIVE_VARIANTS) - target_vars
    if unsolicited_deriv:
        return score, False, f"unsolicited_variant({','.join(sorted(unsolicited_deriv))})"
    if _NON_MUSIC_MONTAGE_RE.search(f"{cand_raw_title} {cand_artist}") and not _NON_MUSIC_MONTAGE_RE.search(target_title_raw or core_title):
        return score, False, "non_music_montage"
    if (cand_vars & {"karaoke", "cover"}) and clean_artist:
        c_art_toks = _title_tokens(cand_artist)
        a_toks = _title_tokens(clean_artist)
        if not (a_toks & c_art_toks) and _CHANNEL_NOISE_RE.search(cand_artist):
            return score, False, "third_party_karaoke_channel"

    # Reject short teaser clips (<45s) and giant jukeboxes; prefer closer durations without dropping shortened official MVs
    c_dur = int(cand.get("duration") or 0)
    if target_duration > 40 and c_dur > 0 and not cand.get("isPreview"):
        diff = abs(c_dur - target_duration)
        if c_dur < max(55, int(target_duration * 0.28)) or c_dur > max(int(target_duration * 2.5) + 120, 900):
            return score - 0.5, False, f"duration_mismatch(target={target_duration},cand={c_dur})"
        if diff <= max(25, int(target_duration * 0.2)):
            score += 0.16
        elif diff > max(90, int(target_duration * 0.55)):
            score -= 0.08

    # Boost original recordings and Topic / Audio uploads (more reliably embeddable) slightly cleanly
    if not (cand_vars & _DERIVATIVE_VARIANTS):
        score += 0.08
    if "topic" in cand_artist.lower() or cand.get("provider") == "direct":
        score += 0.06

    if f1 < 0.65 and not exact_phrase and not is_subset_short:
        return score, False, f"low_f1({f1:.2f})"

    return score, True, "matched"


def _match_score(target_title: str, cand_title: str, target_artist: str = "", cand_artist: str = "") -> float:
    ident = _extract_song_identity(target_title, target_artist)
    score, ok, _ = _score_alternative_track(ident, {"title": cand_title, "artist": cand_artist}, target_title_raw=target_title)
    return score if ok else 0.0


def _search_audius_tracks(query: str, limit: int = 4) -> List[Dict[str, Any]]:
    """Search Audius open streaming catalog via unified api.audius.co gateway."""
    out: List[Dict[str, Any]] = []
    for base in ("https://api.audius.co", "https://discoveryprovider.audius.co"):
        try:
            url = f"{base}/v1/tracks/search?" + urllib.parse.urlencode({
                "query": query,
                "app_name": "AsciiMusicStudio",
            })
            data = _http_json(url, timeout=4.0)
            items = data.get("data") or []
            for it in items[:max(1, min(10, limit))]:
                tid = str(it.get("id") or "").strip()
                if not tid or it.get("is_streamable") is False:
                    continue
                art_obj = it.get("artwork") or {}
                thumb = art_obj.get("480x480") or art_obj.get("150x150") or ""
                stream_url = f"{base}/v1/tracks/{tid}/stream?app_name=AsciiMusicStudio"
                out.append({
                    "id": f"au_track_{tid}",
                    "provider": "direct",
                    "sourceLabel": "Audius Stream",
                    "kind": "stream",
                    "mediaId": tid,
                    "title": str(it.get("title") or "Audius Track"),
                    "artist": str(((it.get("user") or {}).get("name")) or "Audius Artist"),
                    "album": str(it.get("genre") or "Audius"),
                    "thumbnail": thumb,
                    "externalUrl": stream_url,
                    "embedUrl": stream_url,
                    "duration": int(it.get("duration") or 0),
                    "available": True,
                    "restrictedReason": "",
                    "isPreview": False,
                })
            if items:
                break
        except Exception:
            continue
    return out


def _search_deezer_tracks(query: str, limit: int = 5) -> List[Dict[str, Any]]:
    """Search Deezer public track catalog where legally accessible in region."""
    out: List[Dict[str, Any]] = []
    try:
        url = "https://api.deezer.com/search?" + urllib.parse.urlencode({"q": query, "limit": max(1, min(10, limit))})
        data = _http_json(url, timeout=3.5)
        for it in (data.get("data") or []):
            prev = str(it.get("preview") or "").strip()
            tid = str(it.get("id") or "").strip()
            if not prev or not tid:
                continue
            alb = it.get("album") or {}
            art = alb.get("cover_xl") or alb.get("cover_big") or alb.get("cover_medium") or ""
            out.append({
                "id": f"dz_prev_{tid}",
                "provider": "direct",
                "sourceLabel": "Deezer 30s Preview (Promo)",
                "kind": "stream",
                "mediaId": prev,
                "title": str(it.get("title_short") or it.get("title") or "Deezer Track"),
                "artist": str(((it.get("artist") or {}).get("name")) or "Artist"),
                "album": str(alb.get("title") or "Deezer"),
                "thumbnail": art,
                "externalUrl": prev,
                "embedUrl": prev,
                "duration": 30,
                "available": True,
                "restrictedReason": "",
                "isPreview": True,
            })
    except Exception:
        pass
    return out


def _search_archive_tracks(query: str, limit: int = 3) -> List[Dict[str, Any]]:
    """Search Internet Archive open audio items and resolve direct MP3/OGG stream URLs."""
    out: List[Dict[str, Any]] = []
    toks = [w for w in re.findall(r"[A-Za-z0-9]{2,}", query or "") if w.lower() not in {"the", "and", "song", "audio"}][:4]
    if not toks:
        return out
    try:
        q_expr = f'mediatype:audio AND ({" AND ".join(toks)})'
        search_url = "https://archive.org/advancedsearch.php?" + urllib.parse.urlencode({
            "q": q_expr,
            "fl[]": "identifier,title,creator",
            "rows": max(1, min(5, limit)),
            "output": "json",
        }, doseq=True)
        res = _http_json(search_url, timeout=3.5)
        docs = ((res.get("response") or {}).get("docs")) or []
        for doc in docs[:2]:
            ident = str(doc.get("identifier") or "").strip()
            if not ident:
                continue
            meta = _http_json(f"https://archive.org/metadata/{urllib.parse.quote(ident)}/files", timeout=3.0)
            files = meta.get("result") or []
            audio_f = next(
                (f for f in files if isinstance(f, dict) and str(f.get("name") or "").lower().endswith((".mp3", ".ogg", ".m4a"))),
                None,
            )
            if not audio_f:
                continue
            fname = str(audio_f.get("name") or "")
            stream_url = f"https://archive.org/download/{urllib.parse.quote(ident)}/{urllib.parse.quote(fname)}"
            raw_title = doc.get("title")
            if isinstance(raw_title, list):
                raw_title = raw_title[0] if raw_title else ident
            raw_creator = doc.get("creator")
            if isinstance(raw_creator, list):
                raw_creator = ", ".join(str(x) for x in raw_creator[:2])
            try:
                dur_sec = int(float(audio_f.get("length") or 0))
            except (TypeError, ValueError):
                dur_sec = 0
            out.append({
                "id": f"ia_{ident[:20]}",
                "provider": "direct",
                "sourceLabel": "Internet Archive",
                "kind": "stream",
                "mediaId": stream_url,
                "title": str(raw_title or ident),
                "artist": str(raw_creator or "Internet Archive"),
                "album": "Open Audio Archive",
                "thumbnail": f"https://archive.org/services/img/{urllib.parse.quote(ident)}",
                "externalUrl": stream_url,
                "embedUrl": stream_url,
                "duration": dur_sec,
                "available": True,
                "restrictedReason": "",
                "isPreview": False,
            })
    except Exception:
        pass
    return out


def _search_itunes_tracks(query: str, limit: int = 5) -> List[Dict[str, Any]]:
    """Search official Apple iTunes catalog for licensed CORS-enabled audio previews & album art."""
    out: List[Dict[str, Any]] = []
    try:
        url = "https://itunes.apple.com/search?" + urllib.parse.urlencode({
            "term": query,
            "media": "music",
            "entity": "song",
            "limit": max(1, min(10, limit)),
        })
        data = _http_json(url, timeout=4.0)
        for it in (data.get("results") or []):
            prev_url = str(it.get("previewUrl") or "").strip()
            tid = str(it.get("trackId") or "").strip()
            if not prev_url or not tid:
                continue
            art = str(it.get("artworkUrl100") or "").replace("100x100bb", "600x600bb")
            out.append({
                "id": f"it_prev_{tid}",
                "provider": "direct",
                "sourceLabel": "iTunes 30s Preview (Promo)",
                "kind": "stream",
                "mediaId": prev_url,
                "title": str(it.get("trackName") or "Audio Preview"),
                "artist": str(it.get("artistName") or "Artist"),
                "album": str(it.get("collectionName") or "Apple Music Preview"),
                "thumbnail": art,
                "externalUrl": prev_url,
                "embedUrl": prev_url,
                "duration": 30,
                "available": True,
                "restrictedReason": "",
                "isPreview": True,
                "corsLiveFft": True,
            })
    except Exception:
        pass
    return out


def find_alternative_sources(
    title: str,
    artist: str = "",
    exclude_media_id: str = "",
    duration: int = 0,
) -> Dict[str, Any]:
    """Resolve alternative authorized playable streams across quota-free YouTube (yt-dlp/Piped/Invidious), Audius, Archive, Deezer & iTunes in parallel."""
    identity = _extract_song_identity(title, artist)
    clean_q = identity["search_query"]
    if not clean_q:
        return {"alternatives": [], "previews": [], "warnings": [], "query_used": ""}

    seen_ids = {exclude_media_id} if exclude_media_id else set()
    has_sp = bool(get_secret("SPOTIFY_CLIENT_ID") and get_secret("SPOTIFY_CLIENT_SECRET"))

    yt_queries = (identity.get("queries") or [clean_q])[:3]
    core_q = identity.get("core_title") or clean_q

    yt_warnings: List[str] = []

    def _run_yt() -> List[Dict[str, Any]]:
        by_vid: Dict[str, Dict[str, Any]] = {}
        local_warns: List[str] = []
        with ThreadPoolExecutor(max_workers=min(3, len(yt_queries))) as qpool:
            qfuts = [qpool.submit(_search_youtube_quota_free, q_str, 10, False) for q_str in yt_queries]
            for qfut in qfuts:
                try:
                    rows, warns = qfut.result(timeout=8.5)
                    for w in warns:
                        if w not in local_warns:
                            local_warns.append(w)
                    for item in rows:
                        vid = str(item.get("mediaId") or "")
                        if not vid or vid in seen_ids:
                            continue
                        prev = by_vid.get(vid)
                        if not prev:
                            by_vid[vid] = dict(item)
                        else:
                            if (prev.get("duration") or 0) <= 0 and (item.get("duration") or 0) > 0:
                                prev["duration"] = item["duration"]
                            if prev.get("artist", "").lower() in ("", "none", "youtube") and item.get("artist", "").lower() not in ("", "none", "youtube"):
                                prev["artist"] = item["artist"]
                except Exception:
                    pass
        candidates = list(by_vid.values())
        if candidates:
            candidates = _enrich_yt_candidates_oembed(
                candidates,
                max_check=min(22, len(candidates)),
                force_non_ascii_or_missing_author=False,
            )
        else:
            yt_warnings.extend(local_warns[:2])
        return candidates

    def _run_aud() -> List[Dict[str, Any]]:
        return _search_audius_tracks(clean_q, limit=5)

    def _run_dz() -> List[Dict[str, Any]]:
        return _search_deezer_tracks(clean_q, limit=5)

    def _run_ia() -> List[Dict[str, Any]]:
        return _search_archive_tracks(core_q, limit=3)

    def _run_it() -> List[Dict[str, Any]]:
        return _search_itunes_tracks(clean_q, limit=5)

    def _run_sp() -> List[Dict[str, Any]]:
        if not has_sp:
            return []
        try:
            res = search_external_music(clean_q, provider="spotify", limit=4)
            return [t for t in (res.get("results") or []) if t.get("kind") == "track"]
        except Exception:
            return []

    buckets: Dict[str, List[Dict[str, Any]]] = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        futs = {
            "yt": pool.submit(_run_yt),
            "aud": pool.submit(_run_aud),
            "dz": pool.submit(_run_dz),
            "ia": pool.submit(_run_ia),
            "it": pool.submit(_run_it),
            "sp": pool.submit(_run_sp),
        }
        for key, fut in futs.items():
            try:
                buckets[key] = fut.result(timeout=10.5 if key == "yt" else 6.0)
            except Exception:
                buckets[key] = []

    embed_yt: List[Tuple[float, Dict[str, Any]]] = []
    direct_full: List[Tuple[float, Dict[str, Any]]] = []
    preview_alts: List[Tuple[float, Dict[str, Any]]] = []
    embed_sp: List[Tuple[float, Dict[str, Any]]] = []
    rejected_log: List[Dict[str, Any]] = []

    def _collect(
        items: List[Dict[str, Any]],
        bucket_target: List[Tuple[float, Dict[str, Any]]],
        max_keep: int = 6,
        full_length_only: bool = True,
    ) -> None:
        kept = 0
        for t in items:
            mid = t.get("mediaId")
            if not mid or mid in seen_ids:
                continue
            cand_dur = int(t.get("duration") or 0)
            if full_length_only and (t.get("isPreview") or (0 < cand_dur <= 35)):
                rejected_log.append({
                    "title": t.get("title", ""),
                    "artist": t.get("artist", ""),
                    "provider": t.get("sourceLabel") or t.get("provider", ""),
                    "reason": f"preview_or_short_clip_rejected_for_full_length(duration={cand_dur})",
                })
                continue
            sc, ok, reason = _score_alternative_track(identity, t, target_duration=duration, target_title_raw=title)
            if not ok:
                rejected_log.append({
                    "title": t.get("title", ""),
                    "artist": t.get("artist", ""),
                    "provider": t.get("sourceLabel") or t.get("provider", ""),
                    "reason": reason,
                })
                continue
            seen_ids.add(mid)
            bucket_target.append((sc, t))
            kept += 1
            if kept >= max_keep:
                break

    # Full-length tier ONLY: Quota-Free YouTube (>35s embeddable), Audius (>35s), Internet Archive (>35s)
    _collect(buckets.get("yt", []), embed_yt, max_keep=12, full_length_only=True)
    _collect(buckets.get("aud", []), direct_full, max_keep=4, full_length_only=True)
    _collect(buckets.get("ia", []), direct_full, max_keep=3, full_length_only=True)

    # Separate promotional 30s preview tier (explicitly labelled; never mixed into full-length alternatives)
    _collect(buckets.get("it", []), preview_alts, max_keep=3, full_length_only=False)
    _collect(buckets.get("dz", []), preview_alts, max_keep=2, full_length_only=False)
    _collect(buckets.get("sp", []), embed_sp, max_keep=2, full_length_only=False)

    embed_yt.sort(key=lambda pair: pair[0], reverse=True)
    direct_full.sort(key=lambda pair: pair[0], reverse=True)
    preview_alts.sort(key=lambda pair: pair[0], reverse=True)
    embed_sp.sort(key=lambda pair: pair[0], reverse=True)

    full_length_ordered = [t for _, t in embed_yt] + [t for _, t in direct_full]
    promo_previews = [t for _, t in preview_alts] + [
        {**t, "isPreview": True, "sourceLabel": f"{t.get('sourceLabel', 'Spotify Embed')} (Preview/Login)"}
        for _, t in embed_sp
    ]
    return {
        "alternatives": full_length_ordered[:15],
        "previews": promo_previews[:4],
        "rejected": rejected_log[:20],
        "warnings": yt_warnings,
        "queries_used": yt_queries,
        "core_title": core_q,
        "query_used": clean_q,
    }
