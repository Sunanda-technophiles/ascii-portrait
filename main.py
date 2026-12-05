"""ASCII Portrait Generator — Fantasy & Bioluminescent Studio Server & CLI."""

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
from pathlib import Path
import threading
import uuid

from PIL import Image

from animation import (
    ANIMATION_MODES,
    AnimationSettings,
    OverlaySettings,
    build_standalone_html,
    compute_reveal_delays,
)
from ascii_generator import (
    FANTASY_PALETTES,
    AsciiPortrait,
    generate_ascii_portrait,
    render_high_res_png,
    save_txt,
)
from image_processor import process_image


BASE_DIR = Path(__file__).resolve().parent
TEMPLATES_DIR = BASE_DIR / "templates"
STATIC_DIR = BASE_DIR / "static"
OUTPUT_DIR = BASE_DIR / "output"
DEFAULT_PORTRAIT = STATIC_DIR / "samples" / "default_portrait.jpg"

MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB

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
    """Run image processing and fantasy ASCII generation from request parameters."""
    source = _resolve_source(str(params.get("image_id", "default")))

    columns = int(params.get("columns", 160))
    brightness = float(params.get("brightness", 1.0))
    contrast = float(params.get("contrast", 1.35))
    sharpness = float(params.get("sharpness", 1.35))
    rim_light = float(params.get("rim_light", 0.45))
    remove_bg = bool(params.get("remove_background", True))
    charset_name = str(params.get("charset", "standard"))
    custom_charset = str(params.get("custom_charset", ""))
    polarity = str(params.get("polarity", "terminal_glow"))

    palette_name = str(params.get("palette", "celestial_gold"))
    custom_mid = str(params.get("custom_mid", "#6d28d9"))
    custom_high = str(params.get("custom_high", "#fde68a"))

    anim_raw = params.get("animation") if isinstance(params.get("animation"), dict) else {}
    mode_val = anim_raw.get("animation_mode") or params.get("animation_mode") or params.get("reveal_style") or "radial_astral"
    bloom_val = anim_raw.get("bloom_intensity", anim_raw.get("glow_intensity", params.get("bloom_intensity", 0.85)))

    anim_cfg = AnimationSettings(
        speed=float(anim_raw.get("speed", 1.0)),
        animation_mode=str(mode_val),
        bloom_intensity=float(bloom_val),
        scanline=bool(anim_raw.get("scanline", True)),
        particles=bool(anim_raw.get("particles", True)),
        shimmer=bool(anim_raw.get("shimmer", True)),
        cursor_magicka=bool(anim_raw.get("cursor_magicka", True)),
    ).normalized()

    ov_raw = params.get("overlay") if isinstance(params.get("overlay"), dict) else {}
    overlay_cfg = OverlaySettings(
        text=str(ov_raw.get("text", "TRINA")),
        position=str(ov_raw.get("position", "bottom")),
        size=float(ov_raw.get("size", 1.0)),
        opacity=float(ov_raw.get("opacity", 0.9)),
    ).normalized()

    processed = process_image(
        source=source,
        columns=columns,
        char_aspect=0.56,
        brightness=brightness,
        contrast=contrast,
        sharpness=sharpness,
        remove_background=remove_bg,
    )
    portrait = generate_ascii_portrait(
        processed=processed,
        charset_name=charset_name,
        custom_charset=custom_charset,
        polarity=polarity,
        rim_light_boost=rim_light,
        palette_name=palette_name,
        custom_mid=custom_mid,
        custom_high=custom_high,
    )
    return portrait, anim_cfg, overlay_cfg


def _parse_multipart_image(content_type: str, body: bytes) -> bytes:
    """Extract uploaded image bytes from multipart/form-data (Python 3.13+ safe)."""
    header_bytes = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8")
    msg = BytesParser(policy=email_policy).parsebytes(header_bytes + body)
    if not msg.is_multipart():
        raise ValueError("Expected multipart form data")

    for part in msg.iter_parts():
        disp = part.get_content_disposition()
        name = part.get_param("name", header="content-disposition")
        if disp == "form-data" and name == "image":
            payload = part.get_payload(decode=True)
            if payload:
                return payload
    raise ValueError("Missing 'image' file field in upload")


class AsciiPortraitHandler(BaseHTTPRequestHandler):
    """HTTP request handler serving the Studio UI and Fantasy ASCII portrait APIs."""

    server_version = "FantasyAsciiStudio/2.0"

    def log_message(self, format: str, *args) -> None:
        print(f"[{self.log_date_time_string()}] {format % args}")

    def _send_bytes(
        self,
        data: bytes,
        status: int = HTTPStatus.OK,
        content_type: str = "application/octet-stream",
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def _send_json(self, obj: dict, status: int = HTTPStatus.OK) -> None:
        raw = json.dumps(obj).encode("utf-8")
        self._send_bytes(raw, status=status, content_type="application/json; charset=utf-8")

    def _read_body(self) -> bytes:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return b""
        if length > MAX_UPLOAD_BYTES:
            raise ValueError("Payload exceeds 20 MB limit")
        return self.rfile.read(length)

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]

        if path == "/" or path == "/index.html":
            index_file = TEMPLATES_DIR / "index.html"
            if not index_file.exists():
                self._send_json({"error": "index.html missing"}, HTTPStatus.NOT_FOUND)
                return
            self._send_bytes(index_file.read_bytes(), content_type="text/html; charset=utf-8")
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
                out_file = OUTPUT_DIR / f"ascii_portrait_{stamp}_4k.png"
                render_high_res_png(
                    portrait=portrait,
                    output_path=out_file,
                    scale=4,
                    overlay_text=overlay_cfg.text,
                    overlay_position=overlay_cfg.position,
                    overlay_opacity=overlay_cfg.opacity,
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
    """Generate TXT, standalone fantasy HTML, and 4K PNG portraits from the CLI."""
    src = Path(args.cli).expanduser().resolve()
    if not src.exists():
        raise FileNotFoundError(f"Input image not found: {src}")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    stem = src.stem

    processed = process_image(
        source=src,
        columns=args.columns,
        brightness=args.brightness,
        contrast=args.contrast,
        remove_background=not args.keep_bg,
    )
    portrait = generate_ascii_portrait(
        processed=processed,
        charset_name=args.charset,
        polarity=args.polarity,
        rim_light_boost=args.rim_light,
        palette_name=args.palette,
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

    print(f"Generated Fantasy ASCII portrait ({portrait.columns}x{portrait.rows}, palette={portrait.palette_name}):")
    print(f"  TXT : {txt_out}")
    print(f"  HTML: {html_out}")
    print(f"  PNG : {png_out}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Fantasy & Bioluminescent ASCII Portrait Studio")
    parser.add_argument("--host", default="127.0.0.1", help="Server bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="Server port (default: 8000)")
    parser.add_argument("--cli", metavar="IMAGE_PATH", help="Run headless export on an image file")
    parser.add_argument("--columns", type=int, default=160, help="ASCII grid width in characters")
    parser.add_argument("--contrast", type=float, default=1.35, help="Contrast multiplier")
    parser.add_argument("--brightness", type=float, default=1.0, help="Brightness multiplier")
    parser.add_argument("--charset", default="standard", help="Character set name")
    parser.add_argument("--polarity", default="terminal_glow", choices=["terminal_glow", "dark_to_dense"])
    parser.add_argument("--palette", default="celestial_gold", choices=list(FANTASY_PALETTES.keys()))
    parser.add_argument("--mode", default="radial_astral", choices=list(ANIMATION_MODES.keys()))
    parser.add_argument("--rim-light", type=float, default=0.45, help="Rim-light contour boost (0.0-1.5)")
    parser.add_argument("--bloom", type=float, default=0.85, help="Optical bloom intensity (0.0-1.5)")
    parser.add_argument("--overlay", default="TRINA", help="Overlay typography text")
    parser.add_argument("--keep-bg", action="store_true", help="Disable background isolation")

    args = parser.parse_args()

    if args.cli:
        run_cli(args)
        return

    server = ThreadingHTTPServer((args.host, args.port), AsciiPortraitHandler)
    print(f"Fantasy ASCII Portrait Studio running at http://{args.host}:{args.port}")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
