"""ASCII Portrait Generator — True-Color Photorealistic Studio Server & CLI."""

from __future__ import annotations

import argparse
from datetime import datetime
from email.parser import BytesParser
from email.policy import default as email_policy
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
import urllib.parse
import uuid

from PIL import Image

from animation import (
    ANIMATION_MODES,
    AnimationSettings,
    OverlaySettings,
    build_standalone_html,
    compute_reveal_delays,
    extract_portrait_contours,
    extract_portrait_eyes,
)
from ascii_generator import (
    COLOR_MODES,
    AsciiPortrait,
    generate_ascii_portrait,
    render_high_res_png,
    save_txt,
)
from image_processor import process_image
from music_providers import (
    find_alternative_sources,
    get_provider_capabilities,
    resolve_external_url,
    search_external_music,
)
from youtube_oauth import (
    disconnect_oauth,
    fetch_playlist_tracks,
    fetch_user_playlists,
    get_oauth_status,
    handle_oauth_callback,
    render_oauth_callback_html,
    start_oauth_flow,
)


BASE_DIR = Path(__file__).resolve().parent
TEMPLATES_DIR = BASE_DIR / "templates"
STATIC_DIR = BASE_DIR / "static"
OUTPUT_DIR = BASE_DIR / "output"
DEFAULT_PORTRAIT = STATIC_DIR / "samples" / "default_portrait.jpg"

MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB
MAX_VIDEO_EXPORT_BYTES = 120 * 1024 * 1024  # 120 MB

_UPLOAD_LOCK = threading.Lock()
_UPLOAD_STORE: dict[str, bytes] = {}


def _resolve_source(image_id: str) -> Path | bytes:
    """Resolve 'default' or an uploaded UUID token to image path or bytes."""
    if not image_id or image_id == "default":
        if not DEFAULT_PORTRAIT.exists():
            raise FileNotFoundError(f"Default portrait not found at {DEFAULT_PORTRAIT}")
        return DEFAULT_PORTRAIT

    with _UPLOAD_LOCK:
        data = _UPLOAD_STORE.get(image_id)
    if data is None:
        raise KeyError("Uploaded image session expired or not found")
    return data


def _build_portrait_from_params(params: dict) -> tuple[AsciiPortrait, AnimationSettings, OverlaySettings]:
    """Run image processing and true-color ASCII generation from request parameters."""
    source = _resolve_source(str(params.get("image_id", "default")))

    columns = max(32, min(400, int(params.get("columns", 180))))
    brightness = float(params.get("brightness", 1.0))
    contrast = float(params.get("contrast", 1.25))
    sharpness = float(params.get("sharpness", 1.4))
    saturation = float(params.get("saturation", 1.0))
    shadow_cutoff = int(params.get("shadow_cutoff", 0))
    rim_light = float(params.get("rim_light", 0.0))
    remove_bg = bool(params.get("remove_background", False))
    charset_name = str(params.get("charset", "living_code"))
    custom_charset = str(params.get("custom_charset", ""))
    polarity = str(params.get("polarity", "terminal_glow"))
    color_mode = str(params.get("color_mode", "true_color"))

    anim_raw = params.get("animation") if isinstance(params.get("animation"), dict) else {}
    mode_val = anim_raw.get("animation_mode") or params.get("animation_mode") or params.get("reveal_style") or "firefly_contour"
    bloom_val = anim_raw.get("bloom_intensity", anim_raw.get("glow_intensity", params.get("bloom_intensity", 0.85)))

    anim_cfg = AnimationSettings(
        speed=float(anim_raw.get("speed", 1.0)),
        effect_intensity=float(anim_raw.get("effect_intensity", 1.0)),
        animation_mode=str(mode_val),
        bloom_intensity=float(bloom_val),
        scanline=bool(anim_raw.get("scanline", True)),
        particles=bool(anim_raw.get("particles", True)),
        shimmer=bool(anim_raw.get("shimmer", True)),
        cursor_magicka=bool(anim_raw.get("cursor_magicka", True)),
        live_mode=bool(anim_raw.get("live_mode", params.get("live_mode", False))),
        studio_effects=anim_raw.get("studio_effects"),
        seasonal_settings=anim_raw.get("seasonal_settings"),
        seasonal_effects=anim_raw.get("seasonal_effects"),
        intro_config=anim_raw.get("intro_config") if isinstance(anim_raw.get("intro_config"), dict) else {},
    ).normalized()

    ov_raw = params.get("overlay") if isinstance(params.get("overlay"), dict) else {}
    overlay_cfg = OverlaySettings(
        text=str(ov_raw.get("text", params.get("overlay_text", "LOVE"))),
        position=str(ov_raw.get("position", "bottom")),
        size=float(ov_raw.get("size", 1.0)),
        opacity=float(ov_raw.get("opacity", 0.9)),
    ).normalized()

    processed = process_image(
        source=source,
        columns=columns,
        char_aspect=0.62,
        brightness=brightness,
        contrast=contrast,
        sharpness=sharpness,
        saturation=saturation,
        shadow_cutoff=shadow_cutoff,
        remove_background=remove_bg,
    )
    portrait = generate_ascii_portrait(
        processed=processed,
        charset_name=charset_name,
        custom_charset=custom_charset,
        polarity=polarity,
        color_mode=color_mode,
        rim_light_boost=rim_light,
    )
    return portrait, anim_cfg, overlay_cfg


def _parse_multipart_optional(content_type: str, body: bytes, field_name: str) -> bytes | None:
    """Extract an optional uploaded file field from multipart/form-data."""
    header_bytes = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8")
    msg = BytesParser(policy=email_policy).parsebytes(header_bytes + body)
    if not msg.is_multipart():
        raise ValueError("Expected multipart form data")

    for part in msg.iter_parts():
        disp = part.get_content_disposition()
        name = part.get_param("name", header="content-disposition")
        if disp == "form-data" and name == field_name:
            payload = part.get_payload(decode=True)
            if payload:
                return payload
    return None


def _parse_multipart_field(content_type: str, body: bytes, field_name: str = "image") -> bytes:
    """Extract a required uploaded file field from multipart/form-data (Python 3.13+ safe)."""
    payload = _parse_multipart_optional(content_type, body, field_name)
    if payload:
        return payload
    raise ValueError(f"Missing '{field_name}' file field in upload")


def _parse_multipart_image(content_type: str, body: bytes) -> bytes:
    """Extract uploaded image bytes from multipart/form-data (Python 3.13+ safe)."""
    return _parse_multipart_field(content_type, body, field_name="image")


class AsciiPortraitHandler(BaseHTTPRequestHandler):
    """HTTP request handler serving the Studio UI and True-Color ASCII portrait APIs."""

    server_version = "TrueColorAsciiStudio/3.0"

    def log_message(self, format: str, *args) -> None:
        line = format % args
        line = re.sub(r"((?:code|state|token|access_token|refresh_token|client_secret)=)([^&\s]+)", r"\1[REDACTED]", line, flags=re.I)
        print(f"[{self.log_date_time_string()}] {line}")

    def _send_bytes(
        self,
        data: bytes,
        status: int = HTTPStatus.OK,
        content_type: str = "application/octet-stream",
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if content_type.startswith("text/html"):
                self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_json(self, obj: dict, status: int = HTTPStatus.OK) -> None:
        raw = json.dumps(obj).encode("utf-8")
        self._send_bytes(raw, status=status, content_type="application/json; charset=utf-8")

    def _read_body(self, max_bytes: int = MAX_UPLOAD_BYTES) -> bytes:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return b""
        if length > max_bytes:
            mb = max_bytes // (1024 * 1024)
            raise ValueError(f"Payload exceeds {mb} MB limit")
        return self.rfile.read(length)

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]

        if path == "/healthz":
            self._send_json({"ok": True, "ffmpeg": bool(shutil.which("ffmpeg"))})
            return

        if path == "/" or path == "/index.html":
            index_file = TEMPLATES_DIR / "index.html"
            if not index_file.exists():
                self._send_json({"error": "index.html missing"}, HTTPStatus.NOT_FOUND)
                return
            self._send_bytes(index_file.read_bytes(), content_type="text/html; charset=utf-8")
            return

        if path == "/api/music/providers":
            self._send_json({"providers": get_provider_capabilities()})
            return

        if path == "/api/youtube/oauth/status":
            self._send_json(get_oauth_status(self.headers.get("Host", "")))
            return

        if path == "/api/youtube/oauth/start":
            try:
                ref = self.headers.get("Referer", "")
                opener_origin = ""
                if ref:
                    pr = urllib.parse.urlparse(ref)
                    if pr.scheme and pr.netloc:
                        opener_origin = f"{pr.scheme}://{pr.netloc}"
                auth_url = start_oauth_flow(self.headers.get("Host", ""), opener_origin=opener_origin)
                self.send_response(HTTPStatus.FOUND)
                self.send_header("Location", auth_url)
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
            except Exception as exc:
                body = render_oauth_callback_html(False, str(exc))
                self._send_bytes(body, status=HTTPStatus.BAD_REQUEST, content_type="text/html; charset=utf-8")
            return

        if path == "/api/youtube/oauth/callback":
            qs = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            try:
                res = handle_oauth_callback(qs, self.headers.get("Host", ""))
                acct = res.get("account") or {}
                label = acct.get("title") or "YouTube Account"
                body = render_oauth_callback_html(
                    True,
                    f"Signed in as {label}. Returning to Music Studio...",
                    acct,
                    target_origin=res.get("target_origin", ""),
                )
                self._send_bytes(body, content_type="text/html; charset=utf-8")
            except Exception as exc:
                body = render_oauth_callback_html(False, str(exc))
                self._send_bytes(body, status=HTTPStatus.BAD_REQUEST, content_type="text/html; charset=utf-8")
            return

        if path == "/api/youtube/library/playlists":
            qs = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            refresh = (qs.get("refresh") or ["0"])[0] == "1"
            try:
                self._send_json(fetch_user_playlists(force_refresh=refresh))
            except PermissionError as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.UNAUTHORIZED)
            except Exception as exc:
                self._send_json({"error": f"Failed to load YouTube playlists: {exc}"}, HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/youtube/library/playlist-items":
            qs = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            pid = (qs.get("playlistId") or [""])[0]
            page_token = (qs.get("pageToken") or [""])[0]
            refresh = (qs.get("refresh") or ["0"])[0] == "1"
            try:
                self._send_json(fetch_playlist_tracks(pid, page_token=page_token, force_refresh=refresh))
            except PermissionError as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.UNAUTHORIZED)
            except Exception as exc:
                self._send_json({"error": f"Failed to load playlist items: {exc}"}, HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/music/search":
            qs = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            q = (qs.get("q") or [""])[0]
            provider = (qs.get("provider") or ["all"])[0]
            playable_only = (qs.get("playable_only") or ["0"])[0] == "1"
            try:
                res = search_external_music(query=q, provider=provider, limit=12, playable_only=playable_only)
                self._send_json(res)
            except Exception as exc:
                self._send_json({"error": f"External search failed: {exc}"}, HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/music/resolve-fallback":
            qs = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            title = (qs.get("title") or [""])[0]
            artist = (qs.get("artist") or [""])[0]
            exclude = (qs.get("exclude") or [""])[0]
            try:
                dur_val = int(float((qs.get("duration") or ["0"])[0] or 0))
            except (TypeError, ValueError):
                dur_val = 0
            try:
                self._send_json(
                    find_alternative_sources(title=title, artist=artist, exclude_media_id=exclude, duration=dur_val)
                )
            except Exception as exc:
                self._send_json({"alternatives": [], "error": str(exc)}, HTTPStatus.BAD_REQUEST)
            return

        if path.startswith("/static/"):
            rel = path[len("/static/"):]
            target = (STATIC_DIR / rel).resolve()
            if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
                self._send_json({"error": "Static asset not found"}, HTTPStatus.NOT_FOUND)
                return
            mime, _ = mimetypes.guess_type(str(target))
            self._send_bytes(target.read_bytes(), content_type=mime or "application/octet-stream")
            return

        self._send_json({"error": "Not found"}, HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]

        if path == "/api/youtube/oauth/disconnect":
            self._send_json(disconnect_oauth())
            return

        if path == "/api/music/resolve":
            try:
                body = self._read_body()
                params = json.loads(body.decode("utf-8")) if body else {}
                raw_url = str(params.get("url", "")).strip()
                track = resolve_external_url(raw_url)
                self._send_json({"track": track})
            except ValueError as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"error": f"Could not resolve music URL: {exc}"}, HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/upload":
            try:
                content_type = self.headers.get("Content-Type", "")
                body = self._read_body()
                img_bytes = _parse_multipart_image(content_type, body)
                with Image.open(BytesIO(img_bytes)) as img:
                    img.verify()
                with Image.open(BytesIO(img_bytes)) as img:
                    w, h = img.size

                token = uuid.uuid4().hex
                with _UPLOAD_LOCK:
                    if len(_UPLOAD_STORE) > 25:
                        oldest_key = next(iter(_UPLOAD_STORE))
                        _UPLOAD_STORE.pop(oldest_key, None)
                    _UPLOAD_STORE[token] = img_bytes

                self._send_json({"image_id": token, "width": w, "height": h})
            except Exception as exc:
                self._send_json({"error": f"Invalid image upload: {exc}"}, HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/export/video":
            tmp_webm: Path | None = None
            tmp_audio_src: Path | None = None
            try:
                ffmpeg_bin = shutil.which("ffmpeg")
                if not ffmpeg_bin:
                    raise RuntimeError("ffmpeg is not installed on this system")

                content_type = self.headers.get("Content-Type", "")
                body = self._read_body(max_bytes=MAX_VIDEO_EXPORT_BYTES)
                video_bytes = _parse_multipart_field(content_type, body, field_name="video")
                audio_src_bytes = _parse_multipart_optional(content_type, body, field_name="audio_source")

                OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
                stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
                out_file = OUTPUT_DIR / f"ascii_video_{stamp}.mp4"

                with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as tf:
                    tf.write(video_bytes)
                    tmp_webm = Path(tf.name)

                cmd = [ffmpeg_bin, "-y", "-i", str(tmp_webm)]
                if audio_src_bytes:
                    with tempfile.NamedTemporaryFile(suffix=".src", delete=False) as af:
                        af.write(audio_src_bytes)
                        tmp_audio_src = Path(af.name)
                    cmd.extend(
                        [
                            "-i",
                            str(tmp_audio_src),
                            "-map",
                            "0:v:0",
                            "-map",
                            "1:a:0?",
                            "-c:a",
                            "aac",
                            "-b:a",
                            "192k",
                            "-shortest",
                        ]
                    )

                cmd.extend(
                    [
                        "-vf",
                        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                        "-c:v",
                        "libx264",
                        "-preset",
                        "fast",
                        "-crf",
                        "20",
                        "-pix_fmt",
                        "yuv420p",
                        "-movflags",
                        "+faststart",
                        str(out_file),
                    ]
                )

                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
                if proc.returncode != 0 or not out_file.exists():
                    raise RuntimeError(proc.stderr[-300:] if proc.stderr else "ffmpeg conversion failed")

                mp4_bytes = out_file.read_bytes()
                self._send_bytes(
                    mp4_bytes,
                    content_type="video/mp4",
                    extra_headers={
                        "Content-Disposition": f'attachment; filename="{out_file.name}"',
                        "X-Saved-Path": f"output/{out_file.name}",
                    },
                )
            except Exception as exc:
                self._send_json({"error": f"Video export failed: {exc}"}, HTTPStatus.BAD_REQUEST)
            finally:
                for tfp in (tmp_webm, tmp_audio_src):
                    if tfp is not None and tfp.exists():
                        try:
                            tfp.unlink()
                        except OSError:
                            pass
            return

        if path in ("/api/generate", "/api/export/txt", "/api/export/html", "/api/export/png"):
            try:
                body = self._read_body()
                params = json.loads(body.decode("utf-8")) if body else {}
                portrait, anim_cfg, overlay_cfg = _build_portrait_from_params(params)
            except Exception as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
                return

            if path == "/api/generate":
                payload = portrait.to_payload()
                payload["delays"] = compute_reveal_delays(portrait, anim_cfg.animation_mode)
                payload["contours"] = extract_portrait_contours(portrait)
                payload["eyes"] = extract_portrait_eyes(portrait)
                self._send_json(payload)
                return

            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

            if path == "/api/export/txt":
                out_file = OUTPUT_DIR / f"ascii_portrait_{stamp}.txt"
                save_txt(portrait, out_file)
                data = out_file.read_bytes()
                self._send_bytes(
                    data,
                    content_type="text/plain; charset=utf-8",
                    extra_headers={
                        "Content-Disposition": f'attachment; filename="{out_file.name}"',
                        "X-Saved-Path": f"output/{out_file.name}",
                    },
                )
                return

            if path == "/api/export/html":
                js_path = STATIC_DIR / "js" / "animation.js"
                anim_js = js_path.read_text(encoding="utf-8")
                html_str = build_standalone_html(portrait, anim_cfg, overlay_cfg, anim_js)
                out_file = OUTPUT_DIR / f"ascii_portrait_{stamp}.html"
                out_file.write_text(html_str, encoding="utf-8")
                data = html_str.encode("utf-8")
                self._send_bytes(
                    data,
                    content_type="text/html; charset=utf-8",
                    extra_headers={
                        "Content-Disposition": f'attachment; filename="{out_file.name}"',
                        "X-Saved-Path": f"output/{out_file.name}",
                    },
                )
                return

            if path == "/api/export/png":
                ov_raw = params.get("overlay") if isinstance(params.get("overlay"), dict) else {}
                export_scale = max(1, min(5, int(params.get("export_scale", 4) or 4)))
                out_file = OUTPUT_DIR / f"ascii_portrait_{stamp}_{export_scale}x.png"
                render_high_res_png(
                    portrait=portrait,
                    output_path=out_file,
                    scale=export_scale,
                    overlay_text=overlay_cfg.text,
                    overlay_position=overlay_cfg.position,
                    overlay_opacity=overlay_cfg.opacity,
                    overlay_size=overlay_cfg.size,
                    overlay_font=str(ov_raw.get("font_style", "serif")),
                    overlay_color=str(ov_raw.get("color", "#ffffff")),
                    overlay_align=str(ov_raw.get("align", "center")),
                    glow=anim_cfg.bloom_intensity > 0.02,
                    bloom_intensity=anim_cfg.bloom_intensity,
                )
                data = out_file.read_bytes()
                self._send_bytes(
                    data,
                    content_type="image/png",
                    extra_headers={
                        "Content-Disposition": f'attachment; filename="{out_file.name}"',
                        "X-Saved-Path": f"output/{out_file.name}",
                    },
                )
                return

        self._send_json({"error": "Endpoint not found"}, HTTPStatus.NOT_FOUND)


def run_cli(args: argparse.Namespace) -> None:
    """Generate TXT, standalone true-color HTML, and 4K PNG portraits from the CLI."""
    src = Path(args.cli).expanduser().resolve()
    if not src.exists():
        raise FileNotFoundError(f"Input image not found: {src}")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    stem = src.stem

    processed = process_image(
        source=src,
        columns=args.columns,
        char_aspect=0.62,
        brightness=args.brightness,
        contrast=args.contrast,
        saturation=args.saturation,
        shadow_cutoff=args.shadow_cutoff,
        remove_background=args.isolate_bg,
    )
    portrait = generate_ascii_portrait(
        processed=processed,
        charset_name=args.charset,
        polarity=args.polarity,
        color_mode=args.color_mode,
        rim_light_boost=args.rim_light,
    )

    anim_cfg = AnimationSettings(
        animation_mode=args.mode,
        bloom_intensity=args.bloom,
    ).normalized()
    overlay_cfg = OverlaySettings(text=args.overlay).normalized()

    txt_out = OUTPUT_DIR / f"{stem}_ascii.txt"
    html_out = OUTPUT_DIR / f"{stem}_ascii.html"
    png_out = OUTPUT_DIR / f"{stem}_ascii.png"

    save_txt(portrait, txt_out)
    anim_js = (STATIC_DIR / "js" / "animation.js").read_text(encoding="utf-8")
    html_out.write_text(
        build_standalone_html(portrait, anim_cfg, overlay_cfg, anim_js),
        encoding="utf-8",
    )
    render_high_res_png(
        portrait=portrait,
        output_path=png_out,
        scale=4,
        overlay_text=overlay_cfg.text,
        overlay_position=overlay_cfg.position,
        overlay_opacity=overlay_cfg.opacity,
        glow=anim_cfg.bloom_intensity > 0.02,
        bloom_intensity=anim_cfg.bloom_intensity,
    )

    print(f"Generated True-Color ASCII portrait ({portrait.columns}x{portrait.rows}, mode={portrait.color_mode}):")
    print(f"  TXT : {txt_out}")
    print(f"  HTML: {html_out}")
    print(f"  PNG : {png_out}")


def main() -> None:
    env_port = os.environ.get("PORT", "").strip()
    default_port = int(env_port) if env_port.isdigit() else 8000
    default_host = os.environ.get("HOST", "").strip() or ("0.0.0.0" if env_port else "127.0.0.1")

    parser = argparse.ArgumentParser(description="True-Color Photorealistic ASCII Portrait Studio")
    parser.add_argument("--host", default=default_host, help="Server bind host (default: 127.0.0.1, or 0.0.0.0 when PORT is set)")
    parser.add_argument("--port", type=int, default=default_port, help="Server port (default: 8000 or $PORT)")
    parser.add_argument("--cli", metavar="IMAGE_PATH", help="Run headless export on an image file")
    parser.add_argument("--columns", type=int, default=180, help="ASCII grid width in characters (up to 400)")
    parser.add_argument("--contrast", type=float, default=1.25, help="Contrast multiplier")
    parser.add_argument("--brightness", type=float, default=1.0, help="Brightness multiplier")
    parser.add_argument("--saturation", type=float, default=1.0, help="Color vibrance / saturation (0.0-2.0)")
    parser.add_argument("--shadow-cutoff", type=int, default=0, help="Background black threshold (0-120)")
    parser.add_argument("--charset", default="living_code", help="Character set name")
    parser.add_argument("--polarity", default="terminal_glow", choices=["terminal_glow", "dark_to_dense"])
    parser.add_argument("--color-mode", default="true_color", choices=list(COLOR_MODES.keys()))
    parser.add_argument("--mode", default="firefly_contour", choices=list(ANIMATION_MODES.keys()))
    parser.add_argument("--rim-light", type=float, default=0.0, help="Rim-light contour boost (0.0-1.5)")
    parser.add_argument("--bloom", type=float, default=0.85, help="Optical bloom intensity (0.0-1.5)")
    parser.add_argument("--overlay", default="LOVE", help="Overlay typography text")
    parser.add_argument("--isolate-bg", action="store_true", help="Isolate uniform backdrop to black")

    args = parser.parse_args()

    if args.cli:
        run_cli(args)
        return

    server = ThreadingHTTPServer((args.host, args.port), AsciiPortraitHandler)
    print(f"True-Color ASCII Portrait Studio running at http://{args.host}:{args.port}")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
