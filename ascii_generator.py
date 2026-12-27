"""ASCII character mapping, edge-aware glyph selection, true-color payloads, 4K PNG, and TXT export."""

from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

from image_processor import ProcessedImage


CHARSETS: Dict[str, str] = {
    "living_code": "087?+=*:-.",
    "standard": "@#%&*+=-:.",
    "detailed": "@$B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'.",
    "minimal": "@#*+=-:.",
    "editorial": "#WMB8&%*o+=-:.",
    "binary": "10+=-:.",
    "blocks": "█▓▒░#*+=-:.",
}

COLOR_MODES: Dict[str, str] = {
    "true_color": "Full Colour",
    "true_color_vivid": "Full Colour (Vivid)",
    "monochrome": "Black & White",
}

_COLOR_MODE_ALIASES: Dict[str, str] = {
    "bw": "monochrome",
    "black_and_white": "monochrome",
    "black_white": "monochrome",
    "monochrome": "monochrome",
    "colour": "true_color",
    "color": "true_color",
    "full_colour": "true_color",
    "full_color": "true_color",
    "true_color": "true_color",
    "true_color_vivid": "true_color_vivid",
    "vivid": "true_color_vivid",
}

_DIRECTIONAL_CHARSETS = {"standard", "detailed", "minimal", "editorial"}

_SERIF_CANDIDATES = [
    "/usr/share/fonts/opentype/urw-base35/NimbusRoman-Regular.otf",
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
]

_SANS_CANDIDATES = [
    "/usr/share/fonts/opentype/urw-base35/NimbusSans-Bold.otf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
]

_ITALIC_SERIF_CANDIDATES = [
    "/usr/share/fonts/opentype/urw-base35/NimbusRoman-Italic.otf",
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Italic.ttf",
]

_MONO_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansMono-Regular.ttf",
]


@dataclass
class AsciiPortrait:
    """Generated ASCII portrait matrix, per-cell RGB colors, and luminance metadata."""

    columns: int
    rows: int
    charset_name: str
    charset: str
    polarity: str
    color_mode: str
    lines: List[str]
    intensities: List[List[int]]
    colors: List[List[List[int]]]
    edges: List[List[int]]
    palette_samples: List[List[int]]

    @property
    def text(self) -> str:
        """Return newline-joined plain-text ASCII artwork."""
        return "\n".join(self.lines)

    def to_payload(self) -> dict:
        """Serialize compact ASCII + RGB grid for 60 FPS browser canvas rendering."""
        return {
            "columns": self.columns,
            "rows": self.rows,
            "charset_name": self.charset_name,
            "polarity": self.polarity,
            "color_mode": self.color_mode,
            "lines": self.lines,
            "intensities": self.intensities,
            "colors": self.colors,
            "edges": self.edges,
            "palette_samples": self.palette_samples,
            "text": self.text,
        }


def resolve_charset(charset_name: str = "living_code", custom_charset: str = "") -> tuple[str, str]:
    """Return (resolved_name, normalized_dense_to_light_ramp)."""
    cleaned = "".join(ch for ch in (custom_charset or "") if ch not in "\r\n\t")
    if len(cleaned) >= 2:
        return "custom", cleaned
    key = (charset_name or "living_code").strip().lower()
    if key in CHARSETS:
        return key, CHARSETS[key]
    return "living_code", CHARSETS["living_code"]


def map_brightness_to_char(
    brightness: int,
    charset: str,
    dark_to_dense: bool = True,
) -> str:
    """Map a 0..255 grayscale brightness value to an ASCII character."""
    ramp = charset if len(charset) >= 2 else CHARSETS["standard"]
    norm = max(0.0, min(1.0, brightness / 255.0))
    if not dark_to_dense:
        norm = 1.0 - norm
    idx = min(len(ramp) - 1, max(0, int(round(norm * (len(ramp) - 1)))))
    return ramp[idx]


def _edge_tangent_glyph(angle_rad: float) -> str:
    """Map Sobel gradient angle (radians) to the perpendicular contour character."""
    # Gradient points across the edge; contour tangent is rotated by pi/2.
    tangent = (angle_rad + math.pi * 0.5) % math.pi
    deg = math.degrees(tangent)
    if deg < 22.5 or deg >= 157.5:
        return "-"
    if deg < 67.5:
        return "\\"
    if deg < 112.5:
        return "|"
    return "/"


def _foreground_tone_bounds(processed: ProcessedImage) -> tuple[float, float]:
    """Compute [p2, p98] foreground luminance bounds to maximize dynamic char density."""
    samples: List[int] = []
    for y in range(processed.rows):
        for x in range(processed.columns):
            if processed.mask[y][x] >= 0.25:
                samples.append(processed.luminance[y][x])
    if len(samples) < 20:
        return 0.0, 255.0
    samples.sort()
    lo = float(samples[int(len(samples) * 0.02)])
    hi = float(samples[min(len(samples) - 1, int(len(samples) * 0.985))])
    if hi - lo < 48.0:
        return 0.0, 255.0
    return lo, hi


def _apply_vivid_grade(r: int, g: int, b: int) -> Tuple[int, int, int]:
    """Boost studio color richness & highlight pop without clipping hue ratios."""
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    if lum <= 1.0:
        return (0, 0, 0)
    sat_boost = 1.28
    nr = lum + (r - lum) * sat_boost
    ng = lum + (g - lum) * sat_boost
    nb = lum + (b - lum) * sat_boost
    norm = min(1.0, lum / 255.0)
    gain = 1.06 + 0.12 * (1.0 - abs(norm * 2.0 - 1.0))
    return (
        max(0, min(255, int(round(nr * gain)))),
        max(0, min(255, int(round(ng * gain)))),
        max(0, min(255, int(round(nb * gain)))),
    )


def _sample_portrait_palette(colors: List[List[List[int]]], max_samples: int = 36) -> List[List[int]]:
    """Sample representative non-black colors from the portrait for ambient motes."""
    rows = len(colors)
    cols = len(colors[0]) if rows else 0
    if rows == 0 or cols == 0:
        return [[255, 255, 255]]

    step_y = max(1, rows // 10)
    step_x = max(1, cols // 10)
    candidates: List[List[int]] = []

    for y in range(0, rows, step_y):
        for x in range(0, cols, step_x):
            rgb = colors[y][x]
            if rgb[0] + rgb[1] + rgb[2] >= 90:
                candidates.append(rgb)

    if not candidates:
        return [[230, 230, 230]]

    stride = max(1, len(candidates) // max_samples)
    return candidates[::stride][:max_samples]


def generate_ascii_portrait(
    processed: ProcessedImage,
    charset_name: str = "living_code",
    custom_charset: str = "",
    polarity: str = "terminal_glow",
    color_mode: str = "true_color",
    detail_boost: float = 0.35,
    rim_light_boost: float = 0.0,
    edge_aware: bool = True,
) -> AsciiPortrait:
    """Convert a ProcessedImage into an edge-aware, true-color RGB AsciiPortrait grid."""
    resolved_name, ramp = resolve_charset(charset_name, custom_charset)
    mode = polarity if polarity in ("terminal_glow", "dark_to_dense") else "terminal_glow"
    c_key = (color_mode or "true_color").strip().lower()
    c_mode = _COLOR_MODE_ALIASES.get(c_key, "true_color")
    rim_strength = max(0.0, min(1.5, float(rim_light_boost)))
    use_directional_edges = bool(edge_aware and resolved_name in _DIRECTIONAL_CHARSETS)

    tone_lo, tone_hi = _foreground_tone_bounds(processed)
    tone_span = max(1.0, tone_hi - tone_lo)

    lines: List[str] = []
    intensities: List[List[int]] = []
    rgb_grid: List[List[List[int]]] = []
    edge_grid: List[List[int]] = []

    has_angles = bool(getattr(processed, "edge_angles", None))

    for y in range(processed.rows):
        row_chars: List[str] = []
        row_int: List[int] = []
        row_rgb: List[List[int]] = []
        row_edges: List[int] = []

        for x in range(processed.columns):
            m = processed.mask[y][x]
            src_rgb = processed.colors[y][x]
            if m < 0.08 or (src_rgb[0] == 0 and src_rgb[1] == 0 and src_rgb[2] == 0 and c_mode != "monochrome"):
                row_chars.append(" ")
                row_int.append(0)
                row_rgb.append([0, 0, 0])
                row_edges.append(0)
                continue

            raw_lum = processed.luminance[y][x]
            edge_val = processed.edges[y][x]
            edge_norm = min(1.0, edge_val / 58.0)
            rim_val = processed.rim_light[y][x] if processed.rim_light else 0.0
            row_edges.append(int(min(255, round(edge_val))))
            fade = m * m if m < 0.95 else m

            # Percentile-normalized tone keeps eyes/shadows deep and skin highlights luminous.
            norm_lum = max(0.0, min(1.0, (raw_lum - tone_lo) / tone_span)) * 255.0
            rim_addition = rim_val * rim_strength * 92.0

            if mode == "dark_to_dense":
                ch = map_brightness_to_char(int(round(norm_lum)), ramp, dark_to_dense=True)
                vis = int(min(255, max(32, (32 + 0.88 * norm_lum + rim_addition * 0.55) * fade)))
            else:
                if norm_lum < 42.0:
                    # Preserve dark pupils, eyelashes, and crease shadows against surrounding skin.
                    effective_lum = max(12.0, norm_lum * 0.84 + rim_addition * 0.65) * fade
                else:
                    boost = min(38.0, edge_val * detail_boost) + rim_addition * 0.78
                    effective_lum = min(255.0, norm_lum + boost) * fade

                gamma_norm = max(0.0, min(1.0, (effective_lum / 255.0) ** 0.86))
                scaled_lum = int(round(gamma_norm * 255.0))
                ch = map_brightness_to_char(scaled_lum, ramp, dark_to_dense=False)
                if ch == " " and m > 0.45:
                    ch = ramp[-1]
                vis = int(min(255, max(26, (24 + gamma_norm * 231) * fade)))

            # Edge-aware directional glyph substitution on sharp facial boundaries.
            if use_directional_edges and has_angles and edge_norm >= 0.64 and 24.0 < norm_lum < 215.0:
                ch = _edge_tangent_glyph(processed.edge_angles[y][x])

            if c_mode == "monochrome":
                cell_rgb = [vis, vis, vis]
            else:
                # Use the exact original sampled pixel's RGB values directly.
                r, g, b = src_rgb
                if c_mode == "true_color_vivid":
                    r, g, b = _apply_vivid_grade(r, g, b)

                max_ch = max(r, g, b)
                if rim_strength > 0.01 and rim_addition > 4.0 and max_ch > 0:
                    gain = min(1.32, 1.0 + (rim_addition / 255.0) * 0.42, 255.0 / max_ch)
                    r = min(255, int(round(r * gain)))
                    g = min(255, int(round(g * gain)))
                    b = min(255, int(round(b * gain)))

                cell_rgb = [r, g, b]

            row_chars.append(ch)
            row_int.append(vis)
            row_rgb.append(cell_rgb)

        lines.append("".join(row_chars))
        intensities.append(row_int)
        rgb_grid.append(row_rgb)
        edge_grid.append(row_edges)

    palette_samples = (
        [[235, 235, 235]]
        if c_mode == "monochrome"
        else _sample_portrait_palette(rgb_grid)
    )

    return AsciiPortrait(
        columns=processed.columns,
        rows=processed.rows,
        charset_name=resolved_name,
        charset=ramp,
        polarity=mode,
        color_mode=c_mode,
        lines=lines,
        intensities=intensities,
        colors=rgb_grid,
        edges=edge_grid,
        palette_samples=palette_samples,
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
    scale: int = 4,
    overlay_text: str = "LOVE",
    overlay_position: str = "bottom",
    overlay_opacity: float = 0.9,
    overlay_size: float = 1.0,
    overlay_font: str = "serif",
    overlay_color: str = "#ffffff",
    overlay_align: str = "center",
    glow: bool = True,
    bloom_intensity: float = 0.85,
) -> Image.Image:
    """Render the true-color ASCII portrait onto a 4K pure-black PNG with optical bloom."""
    clamped_scale = max(1, min(5, int(scale)))
    font_size = (
        max(8, int(round(3840 / max(80, portrait.columns) * 1.42)))
        if clamped_scale >= 4
        else max(8, int(11 * clamped_scale))
    )

    mono_font = _find_font(_MONO_CANDIDATES, font_size)
    bbox = mono_font.getbbox("0")
    cw = max(4, bbox[2] - bbox[0])
    ch = max(7, int(round(cw / 0.62)))

    pad_x = cw * 4
    pad_y = ch * 3
    img_w = portrait.columns * cw + pad_x * 2
    img_h = portrait.rows * ch + pad_y * 2

    base = Image.new("RGB", (img_w, img_h), (0, 0, 0))
    draw = ImageDraw.Draw(base)

    for y, line in enumerate(portrait.lines):
        row_colors = portrait.colors[y]
        py = pad_y + y * ch
        for x, ch_glyph in enumerate(line):
            if ch_glyph == " ":
                continue
            r, g, b = row_colors[x]
            if r <= 0 and g <= 0 and b <= 0:
                continue
            draw.text((pad_x + x * cw, py), ch_glyph, font=mono_font, fill=(r, g, b))

    bloom_strength = max(0.0, min(1.5, float(bloom_intensity))) if glow else 0.0
    if bloom_strength > 0.02:
        r_inner = max(2.0, cw * 0.44)
        r_outer = max(5.0, cw * 1.3)
        inner_bloom = base.filter(ImageFilter.GaussianBlur(radius=r_inner))
        outer_bloom = base.filter(ImageFilter.GaussianBlur(radius=r_outer))

        inner_gain = min(0.78, 0.38 * bloom_strength)
        outer_gain = min(0.66, 0.28 * bloom_strength)
        inner_bloom = inner_bloom.point(lambda p: min(255, int(p * inner_gain)))
        outer_bloom = outer_bloom.point(lambda p: min(255, int(p * outer_gain)))

        base = ImageChops.lighter(base, inner_bloom)
        base = ImageChops.lighter(base, outer_bloom)

    clean_text = (overlay_text or "").strip()
    if clean_text and overlay_position != "hidden" and overlay_opacity > 0.02:
        rgba_base = base.convert("RGBA")
        overlay_layer = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
        odraw = ImageDraw.Draw(overlay_layer)

        size_mul = max(0.5, min(1.8, float(overlay_size or 1.0)))
        title_size = max(40, int(img_w * 0.125 * size_mul))
        if len(clean_text) > 6:
            title_size = max(28, int(title_size * (6.0 / len(clean_text))))
        font_map = {
            "sans": _SANS_CANDIDATES,
            "italic": _ITALIC_SERIF_CANDIDATES,
            "mono": _MONO_CANDIDATES,
            "serif": _SERIF_CANDIDATES,
        }
        serif_font = _find_font(font_map.get(overlay_font, _SERIF_CANDIDATES), title_size)

        spaced_text = " ".join(list(clean_text)) if len(clean_text) <= 8 else clean_text
        tb = odraw.textbbox((0, 0), spaced_text, font=serif_font)
        tw = tb[2] - tb[0]
        th = tb[3] - tb[1]

        if overlay_align == "left":
            tx = pad_x + int(img_w * 0.04) - tb[0]
        elif overlay_align == "right":
            tx = img_w - pad_x - int(img_w * 0.04) - tw - tb[0]
        else:
            tx = (img_w - tw) // 2 - tb[0]
        if overlay_position == "top":
            ty = int(img_h * 0.08) - tb[1]
        elif overlay_position == "bottom":
            ty = int(img_h * 0.85) - th // 2 - tb[1]
        else:
            ty = int(img_h * 0.56) - th // 2 - tb[1]

        hex_c = (overlay_color or "#ffffff").strip().lstrip("#")
        text_rgb = (255, 255, 255)
        if len(hex_c) == 6:
            try:
                text_rgb = (int(hex_c[0:2], 16), int(hex_c[2:4], 16), int(hex_c[4:6], 16))
            except ValueError:
                text_rgb = (255, 255, 255)

        alpha = int(max(0, min(255, round(overlay_opacity * 255))))
        samples = portrait.palette_samples or [[255, 255, 255]]
        hi_r, hi_g, hi_b = samples[len(samples) // 2]

        odraw.text((tx, ty), spaced_text, font=serif_font, fill=(0, 0, 0, int(alpha * 0.76)))
        overlay_layer = overlay_layer.filter(ImageFilter.GaussianBlur(radius=max(3, cw * 0.45)))

        glow_layer = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
        gdraw = ImageDraw.Draw(glow_layer)
        gdraw.text((tx, ty), spaced_text, font=serif_font, fill=(hi_r, hi_g, hi_b, int(alpha * 0.40)))
        glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(radius=max(2, cw * 0.25)))

        odraw = ImageDraw.Draw(overlay_layer)
        odraw.text((tx, ty), spaced_text, font=serif_font, fill=(text_rgb[0], text_rgb[1], text_rgb[2], alpha))

        rgba_base = Image.alpha_composite(rgba_base, glow_layer)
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
