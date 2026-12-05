"""ASCII character mapping, 256-step fantasy color LUTs, 4K optical-bloom PNG, and TXT export."""

from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path
import re
from typing import Dict, List, Optional, Tuple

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

# Multi-stop luminance gradients: (position [0..1], hex_color)
# Index 0 is strictly pure obsidian (#000000) so black space stays completely dark.
FANTASY_PALETTES: Dict[str, dict] = {
    "silver": {
        "label": "Monochrome Silver",
        "stops": [
            (0.00, "#000000"),
            (0.20, "#242428"),
            (0.48, "#7c7e85"),
            (0.78, "#d4d6dc"),
            (1.00, "#ffffff"),
        ],
    },
    "celestial_gold": {
        "label": "Celestial Gold",
        "stops": [
            (0.00, "#000000"),
            (0.18, "#160f3d"),
            (0.42, "#5b2a86"),
            (0.72, "#e58d26"),
            (0.90, "#ffd980"),
            (1.00, "#fffaf0"),
        ],
    },
    "cyber_arcane": {
        "label": "Cyber-Arcane",
        "stops": [
            (0.00, "#000000"),
            (0.18, "#081c3a"),
            (0.44, "#7b2cbf"),
            (0.72, "#00d4ff"),
            (0.90, "#99f3ff"),
            (1.00, "#f2fdff"),
        ],
    },
    "bioluminescent": {
        "label": "Bioluminescent Spirit",
        "stops": [
            (0.00, "#000000"),
            (0.18, "#07261b"),
            (0.45, "#0d9f6e"),
            (0.74, "#5ef2bd"),
            (0.92, "#bfffdf"),
            (1.00, "#f4fff9"),
        ],
    },
    "phoenix_ember": {
        "label": "Phoenix Ember",
        "stops": [
            (0.00, "#000000"),
            (0.18, "#260909"),
            (0.44, "#a61c1c"),
            (0.72, "#ff6b1a"),
            (0.90, "#ffd25a"),
            (1.00, "#fff8db"),
        ],
    },
}

_HEX_RE = re.compile(r"^#?[0-9a-fA-F]{6}$")


def parse_hex_color(hex_str: str, fallback: str = "#ffffff") -> Tuple[int, int, int]:
    """Parse a #RRGGBB string safely into an (R, G, B) tuple."""
    candidate = (hex_str or "").strip()
    if not _HEX_RE.match(candidate):
        candidate = fallback
    clean = candidate.lstrip("#")
    return (int(clean[0:2], 16), int(clean[2:4], 16), int(clean[4:6], 16))


def _lerp_rgb(c0: Tuple[int, int, int], c1: Tuple[int, int, int], t: float) -> Tuple[int, int, int]:
    # Smoothstep easing gives richer transitions between fantasy stops.
    s = t * t * (3.0 - 2.0 * t)
    return (
        int(round(c0[0] + (c1[0] - c0[0]) * s)),
        int(round(c0[1] + (c1[1] - c0[1]) * s)),
        int(round(c0[2] + (c1[2] - c0[2]) * s)),
    )


def build_palette_lut(
    palette_name: str = "celestial_gold",
    custom_mid: str = "#6d28d9",
    custom_high: str = "#fde68a",
) -> List[List[int]]:
    """Precompute a 256-step RGB lookup table [[r, g, b], ...] for 60 FPS rendering."""
    key = (palette_name or "celestial_gold").strip().lower()

    if key == "custom":
        mid_rgb = parse_hex_color(custom_mid, "#6d28d9")
        high_rgb = parse_hex_color(custom_high, "#fde68a")
        deep_rgb = (max(0, mid_rgb[0] // 5), max(0, mid_rgb[1] // 5), max(0, mid_rgb[2] // 5))
        tip_rgb = (
            min(255, int(high_rgb[0] * 0.45 + 255 * 0.55)),
            min(255, int(high_rgb[1] * 0.45 + 255 * 0.55)),
            min(255, int(high_rgb[2] * 0.45 + 255 * 0.55)),
        )
        stops = [
            (0.00, (0, 0, 0)),
            (0.18, deep_rgb),
            (0.48, mid_rgb),
            (0.82, high_rgb),
            (1.00, tip_rgb),
        ]
    else:
        spec = FANTASY_PALETTES.get(key, FANTASY_PALETTES["celestial_gold"])
        stops = [(pos, parse_hex_color(hx)) for pos, hx in spec["stops"]]

    lut: List[List[int]] = []
    for i in range(256):
        if i == 0:
            lut.append([0, 0, 0])
            continue
        t = i / 255.0
        left_pos, left_col = stops[0]
        right_pos, right_col = stops[-1]
        for idx in range(len(stops) - 1):
            if stops[idx][0] <= t <= stops[idx + 1][0]:
                left_pos, left_col = stops[idx]
                right_pos, right_col = stops[idx + 1]
                break
        span = max(1e-6, right_pos - left_pos)
        local_t = max(0.0, min(1.0, (t - left_pos) / span))
        r, g, b = _lerp_rgb(left_col, right_col, local_t)
        lut.append([r, g, b])
    return lut


@dataclass
class AsciiPortrait:
    """Generated ASCII portrait matrix, intensity map, and active fantasy LUT."""

    columns: int
    rows: int
    charset_name: str
    charset: str
    polarity: str
    palette_name: str
    lut: List[List[int]]
    lines: List[str]
    intensities: List[List[int]]
    edges: List[List[int]]

    @property
    def text(self) -> str:
        """Return newline-joined plain-text ASCII artwork."""
        return "\n".join(self.lines)

    def to_payload(self) -> dict:
        """Serialize portrait grid and precomputed 256-step LUT for browser canvas."""
        return {
            "columns": self.columns,
            "rows": self.rows,
            "charset_name": self.charset_name,
            "polarity": self.polarity,
            "palette_name": self.palette_name,
            "lut": self.lut,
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

    When dark_to_dense is True, darker pixels map to denser characters at the
    start of `charset` (e.g. '@') and brighter pixels map to lighter ones ('.').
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
    rim_light_boost: float = 0.45,
    palette_name: str = "celestial_gold",
    custom_mid: str = "#6d28d9",
    custom_high: str = "#fde68a",
) -> AsciiPortrait:
    """Convert a ProcessedImage into an AsciiPortrait grid with fantasy color LUT."""
    resolved_name, ramp = resolve_charset(charset_name, custom_charset)
    mode = polarity if polarity in ("terminal_glow", "dark_to_dense") else "terminal_glow"
    rim_strength = max(0.0, min(1.5, float(rim_light_boost)))
    lut = build_palette_lut(palette_name, custom_mid=custom_mid, custom_high=custom_high)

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
            rim_val = processed.rim_light[y][x] if processed.rim_light else 0.0
            row_edges.append(int(min(255, round(edge_val))))
            fade = m * m if m < 0.95 else m

            rim_addition = rim_val * rim_strength * 108.0

            if mode == "dark_to_dense":
                ch = map_brightness_to_char(raw_lum, ramp, dark_to_dense=True)
                vis = int(min(255, max(38, (36 + 0.86 * raw_lum + rim_addition * 0.6) * fade)))
                row_chars.append(ch)
                row_int.append(vis)
            else:
                if raw_lum < 42:
                    # Keep dark interior landmarks crisp while allowing outer hair rim to catch light.
                    effective_lum = max(14.0, raw_lum * 0.85 + rim_addition * 0.72) * fade
                else:
                    boost = min(38.0, edge_val * detail_boost) + rim_addition * 0.85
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
        palette_name=(palette_name or "celestial_gold").strip().lower(),
        lut=lut,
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
    scale: int = 4,
    overlay_text: str = "TRINA",
    overlay_position: str = "bottom",
    overlay_opacity: float = 0.9,
    glow: bool = True,
    bloom_intensity: float = 0.85,
) -> Image.Image:
    """Render the ASCII portrait onto a pure-black 4K-capable PNG with fantasy LUT & optical bloom."""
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

    # Scale >= 4 targets crisp 4K UHD (~3840px wide) output at 160+ columns.
    clamped_scale = max(1, min(5, int(scale)))
    font_size = max(12, int(round(3840 / max(80, portrait.columns) * 1.42))) if clamped_scale >= 4 else max(10, int(11 * clamped_scale))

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
    lut = portrait.lut if len(portrait.lut) == 256 else build_palette_lut(portrait.palette_name)

    for y, line in enumerate(portrait.lines):
        row_int = portrait.intensities[y]
        py = pad_y + y * ch
        for x, ch_glyph in enumerate(line):
            if ch_glyph == " ":
                continue
            val = row_int[x]
            if val <= 0:
                continue
            r, g, b = lut[min(255, max(0, val))]
            draw.text((pad_x + x * cw, py), ch_glyph, font=mono_font, fill=(r, g, b))

    bloom_strength = max(0.0, min(1.5, float(bloom_intensity))) if glow else 0.0
    if bloom_strength > 0.02:
        # Two-stage optical bloom: tight inner highlight aura + wide atmospheric halo.
        r_inner = max(2.0, cw * 0.42)
        r_outer = max(5.0, cw * 1.25)
        inner_bloom = base.filter(ImageFilter.GaussianBlur(radius=r_inner))
        outer_bloom = base.filter(ImageFilter.GaussianBlur(radius=r_outer))

        inner_gain = min(0.75, 0.36 * bloom_strength)
        outer_gain = min(0.65, 0.28 * bloom_strength)
        inner_bloom = inner_bloom.point(lambda p: min(255, int(p * inner_gain)))
        outer_bloom = outer_bloom.point(lambda p: min(255, int(p * outer_gain)))

        base = ImageChops.lighter(base, inner_bloom)
        base = ImageChops.lighter(base, outer_bloom)

    clean_text = (overlay_text or "").strip()
    if clean_text and overlay_position != "hidden" and overlay_opacity > 0.02:
        rgba_base = base.convert("RGBA")
        overlay_layer = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
        odraw = ImageDraw.Draw(overlay_layer)

        title_size = max(48, int(img_w * 0.125))
        if len(clean_text) > 6:
            title_size = max(32, int(title_size * (6.0 / len(clean_text))))
        serif_font = _find_font(serif_candidates, title_size)

        spaced_text = " ".join(list(clean_text)) if len(clean_text) <= 8 else clean_text
        tb = odraw.textbbox((0, 0), spaced_text, font=serif_font)
        tw = tb[2] - tb[0]
        th = tb[3] - tb[1]

        tx = (img_w - tw) // 2 - tb[0]
        if overlay_position == "top":
            ty = int(img_h * 0.08) - tb[1]
        elif overlay_position == "bottom":
            ty = int(img_h * 0.85) - th // 2 - tb[1]
        else:
            ty = int(img_h * 0.56) - th // 2 - tb[1]

        alpha = int(max(0, min(255, round(overlay_opacity * 255))))
        hi_r, hi_g, hi_b = lut[235]
        # Soft obsidian backing + subtle palette-tinted aura.
        odraw.text((tx, ty), spaced_text, font=serif_font, fill=(0, 0, 0, int(alpha * 0.72)))
        overlay_layer = overlay_layer.filter(ImageFilter.GaussianBlur(radius=max(3, cw * 0.45)))

        glow_layer = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
        gdraw = ImageDraw.Draw(glow_layer)
        gdraw.text((tx, ty), spaced_text, font=serif_font, fill=(hi_r, hi_g, hi_b, int(alpha * 0.45)))
        glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(radius=max(2, cw * 0.25)))

        odraw = ImageDraw.Draw(overlay_layer)
        odraw.text((tx, ty), spaced_text, font=serif_font, fill=(255, 255, 255, alpha))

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
