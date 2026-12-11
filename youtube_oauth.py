"""Official Google OAuth 2.0 & YouTube Data API v3 Account Integration.

Implements:
- Official Google OAuth 2.0 Authorization Code flow with PKCE (S256) and CSRF state validation.
- Secure server-side token persistence in gitignored .oauth_tokens.json (chmod 600).
- Token refresh & official revocation on disconnect.
- YouTube Data API v3 channel, playlist, liked videos, and video restriction inspection
  (private, deleted, age-restricted, region-restricted, embedding disabled).
- Short-lived TTL cache to respect YouTube Data API quotas.

Strictly read-only (https://www.googleapis.com/auth/youtube.readonly); never requests or stores
user passwords, scrapes cookies, or bypasses embedding/playback restrictions.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import html as html_lib
import json
import os
from pathlib import Path
import secrets
import threading
import time
from typing import Any, Dict, List, Optional, Tuple
import urllib.error
import urllib.parse
import urllib.request

from music_providers import _get_ssl_context, _parse_iso_duration, get_secret

BASE_DIR = Path(__file__).resolve().parent
TOKEN_FILE = BASE_DIR / ".oauth_tokens.json"

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"
YT_API_BASE = "https://www.googleapis.com/youtube/v3"

YOUTUBE_READONLY_SCOPE = "https://www.googleapis.com/auth/youtube.readonly"
CALLBACK_PATH = "/api/youtube/oauth/callback"

_OAUTH_LOCK = threading.Lock()
# Maps state -> {"verifier": str, "redirect_uri": str, "created_at": float}
_PENDING_STATES: Dict[str, Dict[str, Any]] = {}
# Short TTL cache to protect YouTube Data API v3 quota
_API_CACHE: Dict[str, Tuple[float, Any]] = {}


def _cache_get(key: str, max_age: float = 120.0) -> Optional[Any]:
    with _OAUTH_LOCK:
        entry = _API_CACHE.get(key)
        if not entry:
            return None
        ts, val = entry
        if time.time() - ts > max_age:
            _API_CACHE.pop(key, None)
            return None
        return val


def _cache_set(key: str, val: Any) -> None:
    with _OAUTH_LOCK:
        if len(_API_CACHE) > 40:
            oldest = min(_API_CACHE.items(), key=lambda kv: kv[1][0])[0]
            _API_CACHE.pop(oldest, None)
        _API_CACHE[key] = (time.time(), val)


def _clear_cache() -> None:
    with _OAUTH_LOCK:
        _API_CACHE.clear()


def _oauth_http_json(
    url: str,
    headers: Optional[Dict[str, str]] = None,
    form_data: Optional[Dict[str, str]] = None,
    timeout: float = 7.0,
) -> Dict[str, Any]:
    req_headers = {"User-Agent": "TrueColorAsciiMusicStudio/1.0"}
    if headers:
        req_headers.update(headers)
    body: Optional[bytes] = None
    method = "GET"
    if form_data is not None:
        method = "POST"
        body = urllib.parse.urlencode(form_data).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/x-www-form-urlencoded")
    req = urllib.request.Request(url, data=body, headers=req_headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout, context=_get_ssl_context()) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _get_google_creds() -> Tuple[str, str]:
    """Read Google OAuth client credentials from env / .env (never returned to browser)."""
    cid = get_secret("GOOGLE_CLIENT_ID")
    csec = get_secret("GOOGLE_CLIENT_SECRET")
    return cid, csec


def resolve_redirect_uri(request_host: str = "") -> Tuple[str, str]:
    """Compute canonical Authorized Origin and OAuth Callback Redirect URI."""
    override = get_secret("GOOGLE_REDIRECT_URI") or get_secret("GOOGLE_OAUTH_REDIRECT_URI")
    host = (request_host or "127.0.0.1:8000").strip()
    if host.startswith("http://") or host.startswith("https://"):
        parsed = urllib.parse.urlparse(host)
        origin = f"{parsed.scheme}://{parsed.netloc}"
    else:
        scheme = "http" if host.startswith(("127.0.0.1", "localhost", "[::1]")) else "https"
        origin = f"{scheme}://{host}"
    if override:
        p = urllib.parse.urlparse(override)
        ovr_origin = f"{p.scheme}://{p.netloc}" if p.scheme and p.netloc else origin
        return ovr_origin, override
    return origin, f"{origin}{CALLBACK_PATH}"


def _extract_oauth_http_error(exc: urllib.error.HTTPError) -> Tuple[str, str]:
    """Safely extract Google OAuth error code & description without leaking credentials."""
    try:
        raw = exc.read().decode("utf-8", "ignore")
        data = json.loads(raw) if raw else {}
        if isinstance(data, dict):
            err_code = str(data.get("error") or "").strip()
            err_desc = str(data.get("error_description") or "").strip()
            return err_code, err_desc
    except Exception:
        pass
    return "", ""


def _safe_opener_origin(candidate: str, redirect_origin: str) -> str:
    """Allow postMessage target only for redirect_origin or its matching-port loopback sibling."""
    if not candidate:
        return redirect_origin
    try:
        pc = urllib.parse.urlparse(candidate)
        pr = urllib.parse.urlparse(redirect_origin)
        if pc.scheme == pr.scheme and pc.port == pr.port:
            if pc.hostname in ("127.0.0.1", "localhost") and pr.hostname in ("127.0.0.1", "localhost"):
                return f"{pc.scheme}://{pc.netloc}"
            if pc.netloc == pr.netloc:
                return f"{pc.scheme}://{pc.netloc}"
    except Exception:
        pass
    return redirect_origin


def _read_tokens() -> Dict[str, Any]:
    if not TOKEN_FILE.is_file():
        return {}
    try:
        data = json.loads(TOKEN_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _write_tokens(payload: Dict[str, Any]) -> None:
    raw = json.dumps(payload, indent=2).encode("utf-8")
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
    fd = os.open(str(TOKEN_FILE), flags, 0o600)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(raw)
    finally:
        try:
            os.chmod(TOKEN_FILE, 0o600)
        except OSError:
            pass


def _delete_tokens_unlocked() -> None:
    try:
        if TOKEN_FILE.exists():
            TOKEN_FILE.unlink()
    except OSError:
        pass
    _API_CACHE.clear()


def _delete_tokens() -> None:
    with _OAUTH_LOCK:
        _delete_tokens_unlocked()


def _pkce_pair() -> Tuple[str, str]:
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii").rstrip("=")
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return verifier, challenge


def get_oauth_status(request_host: str = "") -> Dict[str, Any]:
    """Return safe YouTube OAuth connection & configuration status (zero secrets/tokens)."""
    cid, csec = _get_google_creds()
    origin, redirect_uri = resolve_redirect_uri(request_host)
    tokens = _read_tokens()
    has_refresh = bool(tokens.get("refresh_token"))
    has_access = bool(tokens.get("access_token"))
    expires_at = float(tokens.get("expires_at") or 0)
    connected = has_refresh or (has_access and time.time() < expires_at - 15)
    return {
        "configured": bool(cid and csec),
        "has_client_id": bool(cid),
        "has_client_secret": bool(csec),
        "connected": connected,
        "authorized_origin": origin,
        "redirect_uri": redirect_uri,
        "scopes": tokens.get("scope", YOUTUBE_READONLY_SCOPE).split() if connected else [],
        "account": tokens.get("account") if connected else None,
        "expires_at": int(expires_at) if connected else 0,
        "quota_note": "Uses official YouTube Data API v3 (youtube.readonly) with 2m metadata cache.",
    }


def start_oauth_flow(request_host: str = "", opener_origin: str = "") -> str:
    """Create CSRF state + PKCE challenge and return official Google OAuth 2.0 URL."""
    cid, csec = _get_google_creds()
    if not cid or not csec:
        _, redirect_uri = resolve_redirect_uri(request_host)
        raise ValueError(
            "Google OAuth credentials missing. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env "
            f"with authorized redirect URI: {redirect_uri}"
        )

    origin, redirect_uri = resolve_redirect_uri(request_host)
    safe_opener = _safe_opener_origin(opener_origin, origin)
    state = secrets.token_urlsafe(24)
    verifier, challenge = _pkce_pair()

    now = time.time()
    with _OAUTH_LOCK:
        # Prune stale OAuth states older than 15 minutes
        stale = [k for k, v in _PENDING_STATES.items() if now - float(v.get("created_at", 0)) > 900]
        for k in stale:
            _PENDING_STATES.pop(k, None)
        _PENDING_STATES[state] = {
            "verifier": verifier,
            "redirect_uri": redirect_uri,
            "origin": safe_opener,
            "created_at": now,
        }

    params = {
        "client_id": cid,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": YOUTUBE_READONLY_SCOPE,
        "access_type": "offline",
        "include_granted_scopes": "true",
        "prompt": "consent",
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    return f"{GOOGLE_AUTH_URL}?{urllib.parse.urlencode(params)}"


def _yt_api_get(endpoint: str, params: Dict[str, Any], access_token: str) -> Dict[str, Any]:
    url = f"{YT_API_BASE}/{endpoint.lstrip('/')}?{urllib.parse.urlencode(params)}"
    return _oauth_http_json(
        url,
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=7.0,
    )


def _fetch_channel_profile(access_token: str) -> Optional[Dict[str, Any]]:
    data = _yt_api_get(
        "channels",
        {"part": "snippet,contentDetails,statistics", "mine": "true"},
        access_token,
    )
    items = data.get("items") or []
    if not items:
        return None
    ch = items[0]
    snip = ch.get("snippet") or {}
    thumbs = snip.get("thumbnails") or {}
    avatar = ""
    for tk in ("medium", "default", "high"):
        if thumbs.get(tk, {}).get("url"):
            avatar = thumbs[tk]["url"]
            break
    rel = (ch.get("contentDetails") or {}).get("relatedPlaylists") or {}
    return {
        "channelId": ch.get("id", ""),
        "title": snip.get("title") or "YouTube Account",
        "customUrl": snip.get("customUrl") or "",
        "thumbnail": avatar,
        "likesPlaylistId": rel.get("likes") or "",
        "uploadsPlaylistId": rel.get("uploads") or "",
    }


def handle_oauth_callback(query_params: Dict[str, List[str]], request_host: str = "") -> Dict[str, Any]:
    """Verify OAuth state, exchange authorization code, fetch YouTube channel & store tokens."""
    err = (query_params.get("error") or [""])[0].strip()
    if err:
        desc = (query_params.get("error_description") or [err])[0].strip()
        raise ValueError(f"Google authorization failed: {desc}")

    state = (query_params.get("state") or [""])[0].strip()
    code = (query_params.get("code") or [""])[0].strip()
    if not state or not code:
        raise ValueError("Missing authorization code or state in Google OAuth callback.")

    with _OAUTH_LOCK:
        pending = None
        for k in list(_PENDING_STATES.keys()):
            if hmac.compare_digest(k, state):
                pending = _PENDING_STATES.pop(k)
                break
    if not pending:
        raise ValueError("Invalid or expired OAuth state. Please click Connect YouTube again.")

    cid, csec = _get_google_creds()
    if not cid or not csec:
        raise ValueError("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set on the server.")

    redirect_uri = pending.get("redirect_uri") or resolve_redirect_uri(request_host)[1]
    try:
        token_res = _oauth_http_json(
            GOOGLE_TOKEN_URL,
            form_data={
                "code": code,
                "client_id": cid,
                "client_secret": csec,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
                "code_verifier": pending.get("verifier", ""),
            },
            timeout=8.0,
        )
    except urllib.error.HTTPError as exc:
        err_code, err_desc = _extract_oauth_http_error(exc)
        if err_code == "redirect_uri_mismatch":
            raise ValueError(
                f"Redirect URI mismatch ({redirect_uri}). Add this exact URI under Authorized Redirect URIs in Google Cloud Console."
            )
        if err_code == "invalid_grant":
            raise ValueError("Authorization code expired or already used. Please click Connect YouTube again.")
        if err_code == "invalid_client":
            raise ValueError("Invalid Google OAuth client credentials. Verify GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.")
        detail = f": {err_desc or err_code}" if (err_desc or err_code) else ""
        raise ValueError(f"Google OAuth token exchange failed (HTTP {exc.code}{detail}).")

    access_token = (token_res.get("access_token") or "").strip()
    if not access_token:
        raise ValueError("Google token exchange succeeded without an access_token.")

    expires_in = int(token_res.get("expires_in") or 3600)
    prev = _read_tokens()
    refresh_token = (token_res.get("refresh_token") or prev.get("refresh_token") or "").strip()
    scope = (token_res.get("scope") or YOUTUBE_READONLY_SCOPE).strip()

    account = None
    try:
        account = _fetch_channel_profile(access_token)
    except urllib.error.HTTPError as exc:
        raise ValueError(f"Connected Google account has no accessible YouTube profile or permission (HTTP {exc.code}).")

    saved = {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "expires_at": time.time() + expires_in,
        "scope": scope,
        "account": account or {"channelId": "", "title": "YouTube Account", "thumbnail": "", "likesPlaylistId": ""},
        "connected_at": int(time.time()),
    }
    _write_tokens(saved)
    _clear_cache()
    return {
        **saved,
        "target_origin": pending.get("origin") or "",
    }


def _get_valid_access_token() -> str:
    """Return active OAuth access token, refreshing automatically in a thread-safe lock when needed."""
    with _OAUTH_LOCK:
        tokens = _read_tokens()
        if not tokens:
            raise PermissionError("YouTube account is not connected.")

        access_token = str(tokens.get("access_token") or "")
        expires_at = float(tokens.get("expires_at") or 0)
        refresh_token = str(tokens.get("refresh_token") or "")

        if access_token and time.time() < expires_at - 60:
            return access_token

        if not refresh_token:
            _delete_tokens_unlocked()
            raise PermissionError("YouTube session expired. Please reconnect your YouTube account.")

        cid, csec = _get_google_creds()
        if not cid or not csec:
            raise PermissionError("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not configured.")

        try:
            refreshed = _oauth_http_json(
                GOOGLE_TOKEN_URL,
                form_data={
                    "client_id": cid,
                    "client_secret": csec,
                    "refresh_token": refresh_token,
                    "grant_type": "refresh_token",
                },
                timeout=8.0,
            )
        except urllib.error.HTTPError as exc:
            err_code, _ = _extract_oauth_http_error(exc)
            if exc.code in (400, 401, 403) or err_code == "invalid_grant":
                _delete_tokens_unlocked()
                raise PermissionError(f"YouTube authorization expired or revoked (HTTP {exc.code}). Reconnect account.")
            raise PermissionError(f"Temporary error refreshing YouTube access token (HTTP {exc.code}). Try again.")
        except Exception as exc:
            raise PermissionError(f"Network error refreshing YouTube access token: {exc}")

        new_access = str(refreshed.get("access_token") or "")
        if not new_access:
            _delete_tokens_unlocked()
            raise PermissionError("Failed to refresh YouTube access token. Reconnect account.")

        tokens["access_token"] = new_access
        tokens["expires_at"] = time.time() + int(refreshed.get("expires_in") or 3600)
        if refreshed.get("refresh_token"):
            tokens["refresh_token"] = str(refreshed["refresh_token"]).strip()
        if refreshed.get("scope"):
            tokens["scope"] = refreshed["scope"]
        _write_tokens(tokens)
        return new_access


def disconnect_oauth() -> Dict[str, Any]:
    """Revoke token via POST body at Google OAuth endpoint best-effort and delete local token storage."""
    tokens = _read_tokens()
    tok = str(tokens.get("refresh_token") or tokens.get("access_token") or "")
    if tok:
        try:
            _oauth_http_json(
                GOOGLE_REVOKE_URL,
                form_data={"token": tok},
                timeout=4.0,
            )
        except Exception:
            pass
    _delete_tokens()
    return {"connected": False}


def _best_thumb(snip: Dict[str, Any], vid: str = "") -> str:
    thumbs = snip.get("thumbnails") or {}
    for tk in ("high", "medium", "standard", "default"):
        if thumbs.get(tk, {}).get("url"):
            return str(thumbs[tk]["url"])
    return f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg" if vid else ""


def _evaluate_video_restrictions(
    vid: str,
    snip: Dict[str, Any],
    det: Optional[Dict[str, Any]],
    stat: Optional[Dict[str, Any]],
    playlist_privacy: str = "",
) -> Tuple[bool, str]:
    """Accurately detect private, deleted, embedding-disabled, age-restricted, and region blocks."""
    title_l = (snip.get("title") or "").strip().lower()
    if title_l in ("private video", "deleted video") or playlist_privacy == "private":
        return False, "Video is private or deleted by its uploader (unavailable for playback)."
    if not vid:
        return False, "Video metadata unavailable."

    if stat is None or det is None:
        return False, "Video is private, deleted, or unavailable via YouTube Data API."

    priv = (stat.get("privacyStatus") or "").lower()
    upload_stat = (stat.get("uploadStatus") or "").lower()
    if priv == "private" or upload_stat in ("deleted", "rejected", "failed"):
        return False, "Private or removed video — unavailable in embedded player."
    if stat.get("embeddable") is False:
        return False, "Embedding disabled by creator (will search playable version or skip)."

    rating = ((det.get("contentRating") or {}).get("ytRating") or "").strip()
    if rating == "ytAgeRestricted":
        return False, "Age-restricted video — blocked in embedded players (will search playable version or skip)."

    reg = det.get("regionRestriction") or {}
    allowed = reg.get("allowed")
    if isinstance(allowed, list) and len(allowed) == 0:
        return False, "Video is region-restricted with no allowed playback regions."
    if reg.get("blocked") and len(reg["blocked"]) > 0:
        return True, f"Regional restrictions apply in {len(reg['blocked'])} regions (may fail depending on location)."

    return True, ""


def _hydrate_video_items(raw_items: List[Dict[str, Any]], access_token: str, is_liked: bool = False) -> List[Dict[str, Any]]:
    """Enrich playlist/liked items with batched videos?part=contentDetails,status restriction info."""
    if is_liked:
        out: List[Dict[str, Any]] = []
        for it in raw_items:
            vid = str(it.get("id") or "")
            snip = it.get("snippet") or {}
            det = it.get("contentDetails") or {}
            stat = it.get("status") or {}
            ok, reason = _evaluate_video_restrictions(vid, snip, det, stat)
            out.append({
                "id": f"yt_video_{vid}" if vid else f"yt_unavail_{len(out)}",
                "provider": "youtube",
                "sourceLabel": "YouTube Liked",
                "kind": "video",
                "mediaId": vid,
                "title": snip.get("title") or "YouTube Video",
                "artist": snip.get("channelTitle") or "YouTube",
                "album": "Liked Videos",
                "thumbnail": _best_thumb(snip, vid),
                "externalUrl": f"https://www.youtube.com/watch?v={vid}" if vid else "https://www.youtube.com/playlist?list=LL",
                "embedUrl": f"https://www.youtube.com/embed/{vid}?enablejsapi=1" if vid else "",
                "duration": _parse_iso_duration(det.get("duration", "")),
                "available": ok,
                "restrictedReason": reason,
            })
        return out

    vid_ids: List[str] = []
    for it in raw_items:
        snip = it.get("snippet") or {}
        vid = str((snip.get("resourceId") or {}).get("videoId") or (it.get("contentDetails") or {}).get("videoId") or "")
        if vid:
            vid_ids.append(vid)

    video_map: Dict[str, Dict[str, Any]] = {}
    if vid_ids:
        # 1 API quota unit for up to 50 video IDs cleanly
        for start in range(0, len(vid_ids), 50):
            batch = vid_ids[start:start + 50]
            v_data = _yt_api_get(
                "videos",
                {"part": "snippet,contentDetails,status", "id": ",".join(batch)},
                access_token,
            )
            for vit in v_data.get("items") or []:
                video_map[str(vit.get("id") or "")] = vit

    out = []
    for idx, it in enumerate(raw_items):
        snip = it.get("snippet") or {}
        pl_stat = (it.get("status") or {}).get("privacyStatus") or ""
        vid = str((snip.get("resourceId") or {}).get("videoId") or (it.get("contentDetails") or {}).get("videoId") or "")
        v_obj = video_map.get(vid)
        v_snip = (v_obj.get("snippet") if v_obj else None) or snip
        v_det = v_obj.get("contentDetails") if v_obj else None
        v_stat = v_obj.get("status") if v_obj else None

        ok, reason = _evaluate_video_restrictions(vid, snip, v_det, v_stat, playlist_privacy=pl_stat)
        out.append({
            "id": f"yt_video_{vid}" if vid else f"yt_unavail_{idx}",
            "provider": "youtube",
            "sourceLabel": "YouTube Account",
            "kind": "video",
            "mediaId": vid,
            "title": (v_snip.get("title") or snip.get("title") or "Unavailable Video"),
            "artist": (v_snip.get("channelTitle") or snip.get("videoOwnerChannelTitle") or "YouTube"),
            "album": "YouTube Playlist",
            "thumbnail": _best_thumb(v_snip, vid) or _best_thumb(snip, vid),
            "externalUrl": f"https://www.youtube.com/watch?v={vid}" if vid else "https://www.youtube.com",
            "embedUrl": f"https://www.youtube.com/embed/{vid}?enablejsapi=1" if vid else "",
            "duration": _parse_iso_duration((v_det or {}).get("duration", "")),
            "available": ok,
            "restrictedReason": reason,
        })
    return out


def fetch_user_playlists(force_refresh: bool = False) -> Dict[str, Any]:
    """Retrieve authenticated user's playlists and Liked Videos collection via YouTube Data API v3."""
    access_token = _get_valid_access_token()
    cache_key = f"playlists:{hashlib.sha256(access_token.encode()).hexdigest()[:12]}"
    if not force_refresh:
        cached = _cache_get(cache_key, max_age=120.0)
        if cached is not None:
            return cached

    profile = _fetch_channel_profile(access_token)
    tokens = _read_tokens()
    if profile and tokens:
        tokens["account"] = profile
        _write_tokens(tokens)

    collections: List[Dict[str, Any]] = []

    # 1. Special Liked Videos collection (using official videos?myRating=like)
    likes_id = (profile or {}).get("likesPlaylistId") or "LL"
    collections.append({
        "id": f"yt_col_liked",
        "playlistId": "__LIKED__",
        "realPlaylistId": likes_id,
        "provider": "youtube",
        "sourceLabel": "Liked Videos",
        "kind": "collection",
        "collectionType": "likes",
        "title": "Liked Videos",
        "artist": (profile or {}).get("title") or "Your YouTube Account",
        "itemCount": None,
        "privacyStatus": "private",
        "thumbnail": (profile or {}).get("thumbnail") or "",
        "externalUrl": "https://www.youtube.com/playlist?list=LL",
        "playableAsIframePlaylist": False,  # Personal 'LL' is fetched via API and queued individually
    })

    # 2. User Created & Saved Playlists via official playlists?mine=true
    try:
        pl_res = _yt_api_get(
            "playlists",
            {
                "part": "snippet,contentDetails,status",
                "mine": "true",
                "maxResults": 50,
            },
            access_token,
        )
        for pl in pl_res.get("items") or []:
            pid = str(pl.get("id") or "")
            if not pid:
                continue
            snip = pl.get("snippet") or {}
            det = pl.get("contentDetails") or {}
            stat = pl.get("status") or {}
            priv = str(stat.get("privacyStatus") or "public").lower()
            collections.append({
                "id": f"yt_playlist_{pid}",
                "playlistId": pid,
                "realPlaylistId": pid,
                "provider": "youtube",
                "sourceLabel": "YouTube Playlist",
                "kind": "playlist",
                "mediaId": pid,
                "collectionType": "playlist",
                "title": snip.get("title") or "Untitled Playlist",
                "artist": snip.get("channelTitle") or ((profile or {}).get("title") or "YouTube"),
                "itemCount": int(det.get("itemCount") or 0),
                "privacyStatus": priv,
                "thumbnail": _best_thumb(snip),
                "externalUrl": f"https://www.youtube.com/playlist?list={pid}",
                "embedUrl": f"https://www.youtube.com/embed/videoseries?list={pid}&enablejsapi=1",
                "playableAsIframePlaylist": priv != "private",
            })
    except urllib.error.HTTPError as exc:
        if exc.code == 403:
            raise PermissionError("YouTube Data API permission or quota error while reading playlists (HTTP 403).")
        raise

    result = {
        "account": profile,
        "playlists": collections,
        "cached": False,
    }
    _cache_set(cache_key, {**result, "cached": True})
    return result


def fetch_playlist_tracks(playlist_id: str, page_token: str = "", force_refresh: bool = False) -> Dict[str, Any]:
    """Retrieve tracks inside a user's YouTube playlist or Liked Videos with real restriction detection."""
    clean_pid = (playlist_id or "").strip()
    if not clean_pid:
        raise ValueError("Missing playlistId")

    access_token = _get_valid_access_token()
    cache_key = f"items:{clean_pid}:{page_token}:{hashlib.sha256(access_token.encode()).hexdigest()[:12]}"
    if not force_refresh:
        cached = _cache_get(cache_key, max_age=120.0)
        if cached is not None:
            return cached

    if clean_pid == "__LIKED__" or clean_pid == "LL":
        params: Dict[str, Any] = {
            "part": "snippet,contentDetails,status",
            "myRating": "like",
            "maxResults": 25,
        }
        if page_token:
            params["pageToken"] = page_token
        res = _yt_api_get("videos", params, access_token)
        tracks = _hydrate_video_items(res.get("items") or [], access_token, is_liked=True)
    else:
        params = {
            "part": "snippet,contentDetails,status",
            "playlistId": clean_pid,
            "maxResults": 25,
        }
        if page_token:
            params["pageToken"] = page_token
        res = _yt_api_get("playlistItems", params, access_token)
        tracks = _hydrate_video_items(res.get("items") or [], access_token, is_liked=False)

    out = {
        "playlistId": clean_pid,
        "tracks": tracks,
        "nextPageToken": res.get("nextPageToken") or "",
        "totalResults": int(((res.get("pageInfo") or {}).get("totalResults")) or len(tracks)),
    }
    _cache_set(cache_key, out)
    return out


def render_oauth_callback_html(
    ok: bool,
    message: str,
    account: Optional[Dict[str, Any]] = None,
    target_origin: str = "",
) -> bytes:
    """Return a clean minimal HTML popup responder sending postMessage back to opener."""
    payload_json = json.dumps({
        "type": "ascii:yt-oauth",
        "ok": bool(ok),
        "message": message,
        "account": account,
    })
    safe_msg = html_lib.escape(message)
    target_origin_json = json.dumps(target_origin or "")
    title = "YouTube Connected" if ok else "YouTube Connection Issue"
    html_str = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>{title}</title>
  <style>
    body {{ font-family: system-ui, sans-serif; background: #070a14; color: #eef2ff; display: grid; place-items: center; min-height: 100vh; margin: 0; text-align: center; padding: 24px; }}
    .card {{ max-width: 420px; background: rgba(16, 22, 42, 0.9); border: 1px solid rgba(190, 200, 255, 0.22); border-radius: 16px; padding: 22px; }}
    h2 {{ margin: 0 0 8px; font-size: 18px; }}
    p {{ margin: 0 0 14px; font-size: 13px; color: #b8c2e2; line-height: 1.45; }}
    button {{ background: #6b52ff; color: #fff; border: 0; border-radius: 999px; padding: 8px 18px; cursor: pointer; font-weight: 600; }}
  </style>
</head>
<body>
  <div class="card">
    <h2>{title}</h2>
    <p>{safe_msg}</p>
    <button type="button" onclick="window.close()">Close Window</button>
  </div>
  <script>
    (function () {{
      var data = {payload_json};
      var destOrigin = {target_origin_json} || window.location.origin;
      try {{
        if (window.opener && !window.opener.closed) {{
          window.opener.postMessage(data, destOrigin);
          setTimeout(function () {{ window.close(); }}, 550);
          return;
        }}
      }} catch (_) {{}}
      if (data.ok) {{
        setTimeout(function () {{ window.location.href = "/"; }}, 1200);
      }}
    }})();
  </script>
</body>
</html>"""
    return html_str.encode("utf-8")
