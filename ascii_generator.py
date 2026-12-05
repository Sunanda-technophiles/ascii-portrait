"""ASCII character mapping, high-resolution PNG rendering, and TXT/HTML export."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

from image_processor import ProcessedImage


CHARSETS: Dict[str, str] = {
    "standard": "@#%&*+=-:.",
    "detailed": "@$B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'.",
    "minimal": "@#*+=-:.",
    "editorial": "#WMB8&%*o+=-:.",
    "binary": "10+=-:.",
    "blocks": "█▓▒░#*+=-:.",
}


@dataclass
class AsciiPortrait:
    """Generated ASCII portrait matrix and shading metadata."""

    columns: int
    rows: int
    charset_name: str
    charset: str
    polarity: str
    lines: List[str]
    intensities: List[List[int]]
    edges: List[List[int]]

    @property
    def text(self) -> str:
        """Return newline-joined plain-text ASCII artwork."""
        return "\n".join(self.lines)

    def to_payload(self) -> dict:
        """Serialize portrait grid for browser canvas animation."""
        return {
            "columns": self.columns,
            "rows": self.rows,
            "charset_name": self.charset_name,
            "polarity": self.polarity,
            "lines": self.lines,
            "intensities": self.intensities,
            "edges": self.edges,
            "text": self.text,
        }


def resolve_charset(charset_name: str = "standard", custom_charset: str = "") -> tuple[str, str]:
    """Return (resolved_name, normalized_dense_to_light_ramp)."""
    cleaned = "".join(ch for ch in (custom_charset or "") if ch not in "\r\n\t")
    if len(cleaned) >= 2:
        return "custom", cleaned
    key = (charset_name or "standard").strip().lower()
    if key in CHARSETS:
        return key, CHARSETS[key]
    return "standard", CHARSETS["standard"]


def map_brightness_to_char(
    brightness: int,
    charset: str,
    dark_to_dense: bool = True,
) -> str:
    """Map a 0..255 grayscale brightness value to an ASCII character.

    When dark_to_dense is True (default), darker pixels map to denser
    characters at the start of `charset` (e.g. '@') and brighter pixels map
    to lighter characters at the end (e.g. '.').
    """
    ramp = charset if len(charset) >= 2 else CHARSETS["standard"]
    norm = max(0.0, min(1.0, brightness / 255.0))
    if not dark_to_dense:
        norm = 1.0 - norm
    idx = min(len(ramp) - 1, max(0, int(round(norm * (len(ramp) - 1)))))
    return ramp[idx]


def generate_ascii_portrait(
    processed: ProcessedImage,
    charset_name: str = "standard",
    custom_charset: str = "",
    polarity: str = "terminal_glow",
    detail_boost: float = 0.35,
) -> AsciiPortrait:
    """Convert a ProcessedImage into an AsciiPortrait grid."""
    resolved_name, ramp = resolve_charset(charset_name, custom_charset)
    mode = polarity if polarity in ("terminal_glow", "dark_to_dense") else "terminal_glow"

    lines: List[str] = []
    intensities: List[List[int]] = []
    edge_grid: List[List[int]] = []

    for y in range(processed.rows):
        row_chars: List[str] = []
        row_int: List[int] = []
        row_edges: List[int] = []

        for x in range(processed.columns):
            m = processed.mask[y][x]
            if m < 0.08:
                row_chars.append(" ")
                row_int.append(0)
                row_edges.append(0)
                continue

            raw_lum = processed.luminance[y][x]
            edge_val = processed.edges[y][x]
            row_edges.append(int(min(255, round(edge_val))))
            fade = m * m if m < 0.95 else m

            if mode == "dark_to_dense":
                ch = map_brightness_to_char(raw_lum, ramp, dark_to_dense=True)
                vis = int(min(255, max(38, (36 + 0.86 * raw_lum) * fade)))
                row_chars.append(ch)
                row_int.append(vis)
            else:
                if raw_lum < 42:
                    effective_lum = max(14.0, raw_lum * 0.85) * fade
                else:
                    boost = min(38.0, edge_val * detail_boost)
                    effective_lum = min(255.0, raw_lum + boost) * fade

                gamma_norm = max(0.0, min(1.0, (effective_lum / 255.0) ** 0.86))
                scaled_lum = int(round(gamma_norm * 255.0))
                ch = map_brightness_to_char(scaled_lum, ramp, dark_to_dense=False)
                if ch == " " and m > 0.45:
                    ch = ramp[-1]
                vis = int(min(255, max(28, (26 + gamma_norm * 229) * fade)))
                row_chars.append(ch)
                row_int.append(vis)

        lines.append("".join(row_chars))
        intensities.append(row_int)
        edge_grid.append(row_edges)

    return AsciiPortrait(
        columns=processed.columns,
        rows=processed.rows,
        charset_name=resolved_name,
        charset=ramp,
        polarity=mode,
        lines=lines,
        intensities=intensities,
        edges=edge_grid,
    )


def _find_font(candidates: List[str], size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    """Load the first available TrueType/OpenType font at the requested size."""
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def render_high_res_png(
    portrait: AsciiPortrait,
    output_path: Optional[Path] = None,
    scale: int = 2,
    overlay_text: str = "TRINA",
    overlay_position: str = "center",
    overlay_opacity: float = 0.85,
    glow: bool = True,
) -> Image.Image:
    """Render the ASCII portrait onto a pure black high-resolution PNG canvas."""
    mono_candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
        "/usr/share/fonts/truetype/noto/NotoSansMono-Regular.ttf",
    ]
    serif_candidates = [
        "/usr/share/fonts/opentype/urw-base35/NimbusRoman-Regular.otf",
        "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
    ]

    font_size = max(10, int(11 * max(1, min(4, scale))))
    mono_font = _find_font(mono_candidates, font_size)
    bbox = mono_font.getbbox("M")
    cw = max(6, bbox[2] - bbox[0])
    ch = max(10, int(round(cw / 0.56)))

    pad_x = cw * 4
    pad_y = ch * 3
    img_w = portrait.columns * cw + pad_x * 2
    img_h = portrait.rows * ch + pad_y * 2

    base = Image.new("RGB", (img_w, img_h), (0, 0, 0))
    draw = ImageDraw.Draw(base)

    for y, line in enumerate(portrait.lines):
        row_int = portrait.intensities[y]
        py = pad_y + y * ch
        for x, ch_glyph in enumerate(line):
            if ch_glyph == " ":
                continue
            val = row_int[x]
            if val <= 0:
                continue
            draw.text((pad_x + x * cw, py), ch_glyph, font=mono_font, fill=(val, val, val))

    if glow:
        bloom = base.filter(ImageFilter.GaussianBlur(radius=max(1.5, scale * 1.4)))
        bloom = bloom.point(lambda p: int(p * 0.42))
        base = ImageChops.lighter(base, bloom)

    clean_text = (overlay_text or "").strip()
    if clean_text and overlay_position != "hidden" and overlay_opacity > 0.02:
        rgba_base = base.convert("RGBA")
        overlay_layer = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
        odraw = ImageDraw.Draw(overlay_layer)

        title_size = max(36, int(img_w * 0.13))
        if len(clean_text) > 6:
            title_size = max(28, int(title_size * (6.0 / len(clean_text))))
        serif_font = _find_font(serif_candidates, title_size)

        spaced_text = " ".join(list(clean_text)) if len(clean_text) <= 8 else clean_text
        tb = odraw.textbbox((0, 0), spaced_text, font=serif_font)
        tw = tb[2] - tb[0]
        th = tb[3] - tb[1]

        tx = (img_w - tw) // 2 - tb[0]
        if overlay_position == "top":
            ty = int(img_h * 0.08) - tb[1]
        elif overlay_position == "bottom":
            ty = int(img_h * 0.84) - th // 2 - tb[1]
        else:
            ty = int(img_h * 0.56) - th // 2 - tb[1]

        alpha = int(max(0, min(255, round(overlay_opacity * 255))))
        odraw.text((tx, ty), spaced_text, font=serif_font, fill=(0, 0, 0, int(alpha * 0.65)))
        overlay_layer = overlay_layer.filter(ImageFilter.GaussianBlur(radius=max(2, scale * 2)))
        odraw = ImageDraw.Draw(overlay_layer)
        odraw.text((tx, ty), spaced_text, font=serif_font, fill=(255, 255, 255, alpha))
        base = Image.alpha_composite(rgba_base, overlay_layer).convert("RGB")

    if output_path is not None:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        base.save(output_path, format="PNG", optimize=True)

    return base


def save_txt(portrait: AsciiPortrait, output_path: Path) -> Path:
    """Save the ASCII artwork to a UTF-8 plain text file."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(portrait.text + "\n", encoding="utf-8")
    return output_path
