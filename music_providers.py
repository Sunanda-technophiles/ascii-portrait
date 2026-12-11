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

ALLOWED_DIRECT_EXTS = {".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".webm"}
ALLOWED_AUDIO_MIMES = (
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/wave",
    "audio/x-wav",
    "audio/ogg",
    "application/ogg",
    "audio/mp4",
    "audio/x-m4a",
    "audio/x-m4p",
    "audio/aac",
    "audio/flac",
    "audio/webm",
)

_SPOTIFY_TOKEN_CACHE: Dict[str, Any] = {"token": "", "expires_at": 0.0}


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
    """Report which external providers have live search credentials configured."""
    yt_key, yt_hdr = _youtube_auth_params_or_headers()
    yt_ok = bool(yt_key or yt_hdr)
    sp_ok = bool(get_secret("SPOTIFY_CLIENT_ID") and get_secret("SPOTIFY_CLIENT_SECRET"))
    return {
        "youtube_search": yt_ok,
        "spotify_search": sp_ok,
        "youtube_embed": True,
        "spotify_embed": True,
        "soundcloud_embed": True,
        "audius_stream": True,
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
    if "://" not in text and re.match(r"^(www\.|m\.|music\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com|open\.spotify\.com|soundcloud\.com)(/|$)", text, re.I):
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

    # 3b. SoundCloud tracks / sets: soundcloud.com/<user>/<track-or-set>
    if host in ("soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"):
        parts = [p for p in parsed.path.split("/") if p]
        if len(parts) >= 2:
            kind = "playlist" if "sets" in parts else "track"
            canonical = f"https://soundcloud.com/{'/'.join(parts[:4])}"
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

    # 3. Direct Audio URL (MP3, WAV, OGG, M4A, AAC stream)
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


def search_external_music(
    query: str,
    provider: str = "all",
    limit: int = 12,
    playable_only: bool = False,
) -> Dict[str, Any]:
    """Search external YouTube & Spotify APIs cleanly using server-side credentials."""
    clean_q = (query or "").strip()
    caps = get_provider_capabilities()
    results: List[Dict[str, Any]] = []
    warnings: List[str] = []

    if not clean_q:
        return {"results": [], "provider_status": caps, "warnings": []}

    want_yt = provider in ("all", "youtube")
    want_sp = provider in ("all", "spotify")
    want_aud = provider in ("all", "audius", "authorized")
    want_it = provider in ("all", "itunes", "authorized")

    # 1. Official YouTube Data API v3 Search (filtered to embeddable playable videos)
    if want_yt:
        yt_key, yt_headers = _youtube_auth_params_or_headers()
        if not yt_key and not yt_headers:
            warnings.append("YouTube search requires YOUTUBE_API_KEY in .env or a connected YouTube account.")
        else:
            try:
                per_yt = max(6, min(18, limit if provider == "youtube" else max(8, limit // 2)))
                s_qs: Dict[str, Any] = {
                    "part": "snippet",
                    "type": "video",
                    "videoEmbeddable": "true",
                    "videoSyndicated": "true",
                    "q": clean_q,
                    "maxResults": per_yt,
                }
                if yt_key:
                    s_qs["key"] = yt_key
                s_url = "https://www.googleapis.com/youtube/v3/search?" + urllib.parse.urlencode(s_qs)
                s_data = _http_json(s_url, headers=yt_headers, timeout=6.0)
                items = s_data.get("items") or []
                vid_ids = [it.get("id", {}).get("videoId") for it in items if it.get("id", {}).get("videoId")]
                dur_map: Dict[str, Tuple[int, bool, str]] = {}
                if vid_ids:
                    v_qs: Dict[str, Any] = {
                        "part": "contentDetails,status",
                        "id": ",".join(vid_ids),
                    }
                    if yt_key:
                        v_qs["key"] = yt_key
                    v_url = "https://www.googleapis.com/youtube/v3/videos?" + urllib.parse.urlencode(v_qs)
                    v_data = _http_json(v_url, headers=yt_headers, timeout=6.0)
                    for vit in v_data.get("items") or []:
                        vid = vit.get("id", "")
                        det = vit.get("contentDetails") or {}
                        stat = vit.get("status") or {}
                        priv = (stat.get("privacyStatus") or "").lower()
                        rating = ((det.get("contentRating") or {}).get("ytRating") or "").strip()
                        emb = stat.get("embeddable", True) is not False and priv != "private" and rating != "ytAgeRestricted"
                        restr = ""
                        if stat.get("embeddable") is False:
                            restr = "Embedding disabled by creator"
                        elif priv == "private":
                            restr = "Video is private"
                        elif rating == "ytAgeRestricted":
                            restr = "Age-restricted video"
                        elif (det.get("regionRestriction") or {}).get("blocked"):
                            if playable_only:
                                emb = False
                            restr = "Regional restrictions apply"
                        dur_map[vid] = (_parse_iso_duration(det.get("duration", "")), emb, restr)

                for it in items:
                    vid = (it.get("id") or {}).get("videoId")
                    if not vid:
                        continue
                    dur_s, emb_ok, restr = dur_map.get(vid, (0, True, ""))
                    if not emb_ok:
                        # Exclude unembeddable/restricted videos so search returns playable music
                        continue
                    snip = it.get("snippet") or {}
                    thumbs = snip.get("thumbnails") or {}
                    thumb = ""
                    for tk in ("high", "medium", "default"):
                        if thumbs.get(tk, {}).get("url"):
                            thumb = thumbs[tk]["url"]
                            break
                    results.append({
                        "id": f"yt_video_{vid}",
                        "provider": "youtube",
                        "sourceLabel": "YouTube IFrame",
                        "kind": "video",
                        "mediaId": vid,
                        "title": html_lib.unescape(snip.get("title") or "YouTube Video"),
                        "artist": html_lib.unescape(snip.get("channelTitle") or "YouTube"),
                        "album": "YouTube",
                        "thumbnail": thumb or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                        "externalUrl": f"https://www.youtube.com/watch?v={vid}",
                        "embedUrl": f"https://www.youtube.com/embed/{vid}?enablejsapi=1",
                        "duration": dur_s,
                        "available": True,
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

    # 3. Official Audius Open Streaming API (full-length authorized creator/CC MP3 streams, zero API key)
    if want_aud:
        results.extend(_search_audius_tracks(clean_q, limit=6 if provider == "audius" else 4))

    # 4. Official Apple iTunes Music API (CORS-enabled authorized .m4a previews + 600x600 artwork, zero API key)
    if want_it:
        results.extend(_search_itunes_tracks(clean_q, limit=6 if provider == "itunes" else 4))

    return {
        "results": results,
        "provider_status": caps,
        "warnings": warnings,
    }


def _clean_song_query(title: str, artist: str = "") -> str:
    """Strip common YouTube noise markers so multi-provider search matches cleanly."""
    t = re.sub(r"\([^)]*(official|video|audio|lyric|hd|4k|visualizer|remaster|live|full song)[^)]*\)", " ", str(title or ""), flags=re.I)
    t = re.sub(r"\[[^\]]*(official|video|audio|lyric|hd|4k|visualizer|remaster|live)[^\]]*\]", " ", t, flags=re.I)
    t = re.sub(r"\b(official music video|official video|official audio|lyrical video|lyrics|full video)\b", " ", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip(" -|·")
    a = re.sub(r"\s*-\s*Topic$", "", str(artist or ""), flags=re.I)
    a = re.sub(r"\b(VEVO|Official)\b", "", a, flags=re.I).strip()
    generic_t = {"", "youtube track", "youtube video", "youtube playlist", "untitled track"}
    generic_a = {"", "youtube", "youtube stream", "youtube playlist", "external artist"}
    if t.lower() in generic_t:
        t = ""
    if a.lower() in generic_a:
        a = ""
    return f"{t} {a}".strip()


def _title_tokens(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]{2,}", (text or "").lower()) if w not in {"the", "and", "feat", "with", "song", "audio", "official", "video", "remix"}}


def _match_score(target_title: str, cand_title: str, target_artist: str = "", cand_artist: str = "") -> float:
    t_toks = _title_tokens(target_title)
    c_toks = _title_tokens(cand_title)
    if not t_toks or not c_toks:
        return 0.0
    overlap = len(t_toks & c_toks) / max(1, len(t_toks))
    if target_artist and cand_artist:
        a1 = _title_tokens(target_artist)
        a2 = _title_tokens(cand_artist)
        if a1 and a2 and (a1 & a2):
            overlap += 0.35
    return overlap


def _search_audius_tracks(query: str, limit: int = 4) -> List[Dict[str, Any]]:
    """Search Audius decentralized open music streaming catalog cleanly without keys."""
    out: List[Dict[str, Any]] = []
    try:
        url = "https://discoveryprovider.audius.co/v1/tracks/search?" + urllib.parse.urlencode({
            "query": query,
            "app_name": "AsciiMusicStudio",
        })
        data = _http_json(url, timeout=4.5)
        for it in (data.get("data") or [])[:max(1, min(10, limit))]:
            tid = str(it.get("id") or "").strip()
            if not tid or it.get("is_streamable") is False:
                continue
            art_obj = it.get("artwork") or {}
            thumb = art_obj.get("480x480") or art_obj.get("150x150") or ""
            stream_url = f"https://discoveryprovider.audius.co/v1/tracks/{tid}/stream?app_name=AsciiMusicStudio"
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
    except Exception:
        pass
    return out


def _search_itunes_tracks(query: str, limit: int = 4) -> List[Dict[str, Any]]:
    """Search official Apple iTunes catalog for licensed CORS-enabled audio previews & album art."""
    out: List[Dict[str, Any]] = []
    try:
        url = "https://itunes.apple.com/search?" + urllib.parse.urlencode({
            "term": query,
            "media": "music",
            "entity": "song",
            "limit": max(1, min(10, limit)),
        })
        data = _http_json(url, timeout=4.5)
        for it in (data.get("results") or []):
            prev_url = str(it.get("previewUrl") or "").strip()
            tid = str(it.get("trackId") or "").strip()
            if not prev_url or not tid:
                continue
            art = str(it.get("artworkUrl100") or "").replace("100x100bb", "600x600bb")
            out.append({
                "id": f"it_prev_{tid}",
                "provider": "direct",
                "sourceLabel": "iTunes Official Preview",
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
) -> Dict[str, Any]:
    """Resolve alternative authorized playable streams across YouTube, Audius, Spotify & iTunes."""
    title_q = _clean_song_query(title, "")
    clean_q = _clean_song_query(title, artist)
    if not clean_q:
        return {"alternatives": [], "query_used": ""}

    match_target = title_q or clean_q
    alternatives: List[Dict[str, Any]] = []
    seen_ids = {exclude_media_id} if exclude_media_id else set()

    # 1. Alternative Embeddable YouTube Video Search (if API key or OAuth connected)
    yt_key, yt_headers = _youtube_auth_params_or_headers()
    if yt_key or yt_headers:
        yt_res = search_external_music(clean_q, provider="youtube", limit=6, playable_only=True)
        for t in yt_res.get("results") or []:
            if t.get("mediaId") and t["mediaId"] not in seen_ids and _match_score(match_target, t.get("title", ""), artist, t.get("artist", "")) >= 0.3:
                seen_ids.add(t["mediaId"])
                alternatives.append(t)

    # 2. Audius Full-Length Authorized Creator Streams (only keep relevant matches!)
    for t in _search_audius_tracks(clean_q, limit=5):
        if t.get("mediaId") not in seen_ids and _match_score(match_target, t.get("title", ""), artist, t.get("artist", "")) >= 0.45:
            seen_ids.add(t["mediaId"])
            alternatives.append(t)

    # 3. Official Spotify Track Embed (if Spotify API configured)
    if get_secret("SPOTIFY_CLIENT_ID") and get_secret("SPOTIFY_CLIENT_SECRET"):
        sp_res = search_external_music(clean_q, provider="spotify", limit=4)
        for t in sp_res.get("results") or []:
            if t.get("kind") == "track" and t.get("mediaId") and t["mediaId"] not in seen_ids:
                seen_ids.add(t["mediaId"])
                alternatives.append(t)

    # 4. Apple iTunes Official CORS-Enabled Music Preview (30s high-quality + artwork + live FFT)
    for t in _search_itunes_tracks(clean_q, limit=5):
        if t.get("mediaId") not in seen_ids and _match_score(match_target, t.get("title", ""), artist, t.get("artist", "")) >= 0.4:
            seen_ids.add(t["mediaId"])
            alternatives.append(t)

    return {
        "alternatives": alternatives[:8],
        "query_used": clean_q,
    }
