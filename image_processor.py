"""Image loading, perceptual grayscale, Sobel edge extraction, and true-color RGB sampling."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from io import BytesIO
import math
from pathlib import Path
from typing import BinaryIO, List, Tuple, Union

from PIL import Image, ImageEnhance, ImageFilter, ImageOps


ImageSource = Union[str, Path, bytes, BinaryIO]

# ITU-R BT.709 perceptual luminance weights for RGB -> L conversion.
_BT709_MATRIX = (0.2126, 0.7152, 0.0722, 0.0)


@dataclass
class ProcessedImage:
    """Processed luminance, true RGB colors, Sobel edges, orientation, mask, and rim grids."""

    columns: int
    rows: int
    source_width: int
    source_height: int
    char_aspect: float
    luminance: List[List[int]]
    colors: List[List[List[int]]]
    edges: List[List[float]]
    edge_angles: List[List[float]]
    mask: List[List[float]]
    rim_light: List[List[float]]


def load_rgb_image(source: ImageSource) -> Image.Image:
    """Load an image from path, bytes, or stream, normalize EXIF orientation, and return RGB."""
    if isinstance(source, (str, Path)):
        img = Image.open(source)
    elif isinstance(source, (bytes, bytearray)):
        img = Image.open(BytesIO(source))
    else:
        img = Image.open(source)

    img = ImageOps.exif_transpose(img)

    # Composite transparent PNGs/WEBPs onto pure black so dark boundaries remain crisp.
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        black_bg = Image.new("RGBA", rgba.size, (0, 0, 0, 255))
        return Image.alpha_composite(black_bg, rgba).convert("RGB")

    return img.convert("RGB")


def load_grayscale_image(source: ImageSource) -> Image.Image:
    """Load an image and convert to perceptual BT.709 grayscale ('L')."""
    return load_rgb_image(source).convert("L", matrix=_BT709_MATRIX)


def compute_grid_dimensions(
    source_width: int,
    source_height: int,
    columns: int = 180,
    char_aspect: float = 0.62,
) -> tuple[int, int]:
    """Compute (columns, rows) corrected for monospace character aspect ratio."""
    cols = max(32, min(400, int(columns)))
    aspect = max(0.35, min(1.0, float(char_aspect)))
    rows = max(16, int(round(cols * (source_height / max(1, source_width)) * aspect)))
    return cols, rows


def _compute_sobel_grid(small_gray: Image.Image) -> tuple[List[List[float]], List[List[float]]]:
    """Compute 3x3 Sobel gradient magnitude and edge orientation (radians) in [-pi, pi]."""
    w, h = small_gray.size
    px = small_gray.load()
    mag: List[List[float]] = [[0.0] * w for _ in range(h)]
    angles: List[List[float]] = [[0.0] * w for _ in range(h)]

    for y in range(h):
        ym = max(0, y - 1)
        yp = min(h - 1, y + 1)
        for x in range(w):
            xm = max(0, x - 1)
            xp = min(w - 1, x + 1)

            tl = int(px[xm, ym])
            tc = int(px[x, ym])
            tr = int(px[xp, ym])
            ml = int(px[xm, y])
            mr = int(px[xp, y])
            bl = int(px[xm, yp])
            bc = int(px[x, yp])
            br = int(px[xp, yp])

            gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl)
            gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr)

            # Scale by 1/4 so magnitudes stay comparable to [0..255] contrast steps.
            m = 0.25 * math.hypot(gx, gy)
            mag[y][x] = m
            angles[y][x] = math.atan2(gy, gx)

    return mag, angles


def _sharpen_sampled_luminance(
    luminance: List[List[int]],
    edges: List[List[float]],
    sharpness: float,
) -> List[List[int]]:
    """Apply subtle edge-aware micro-sharpening on the final sampled character grid.

    Boosts local separation between bright and dark sides of eyes, lips, nostrils,
    and hair strands without introducing ringing in smooth skin regions.
    """
    rows = len(luminance)
    cols = len(luminance[0]) if rows else 0
    if rows < 3 or cols < 3 or sharpness <= 0.05:
        return luminance

    strength = min(0.55, 0.22 * sharpness)
    out: List[List[int]] = [[0] * cols for _ in range(rows)]

    for y in range(rows):
        ym = max(0, y - 1)
        yp = min(rows - 1, y + 1)
        for x in range(cols):
            xm = max(0, x - 1)
            xp = min(cols - 1, x + 1)
            center = luminance[y][x]
            local_avg = (
                luminance[ym][x]
                + luminance[yp][x]
                + luminance[y][xm]
                + luminance[y][xp]
            ) * 0.25
            detail = center - local_avg
            # Gate sharpening by edge magnitude to keep cheek gradients silky smooth.
            edge_gate = min(1.0, edges[y][x] / 28.0)
            sharpened = center + detail * strength * (0.35 + 0.65 * edge_gate)
            out[y][x] = max(0, min(255, int(round(sharpened))))

    return out


def _compute_background_mask(
    small_gray: Image.Image,
    grad: List[List[float]],
    tolerance: float = 28.0,
    edge_limit: float = 22.0,
) -> List[List[float]]:
    """Isolate uniform studio/backdrop regions connected to top/side borders."""
    w, h = small_gray.size
    px = small_gray.load()

    border_samples = (
        [int(px[x, 0]) for x in range(w)]
        + [int(px[0, y]) for y in range(max(1, h // 2))]
        + [int(px[w - 1, y]) for y in range(max(1, h // 2))]
    )
    sorted_samples = sorted(border_samples)
    bg_ref = sorted_samples[len(sorted_samples) // 2]

    mad = sum(abs(v - bg_ref) for v in sorted_samples) / max(1, len(sorted_samples))
    if mad > 35.0:
        return [[1.0] * w for _ in range(h)]

    is_bg = [[False] * w for _ in range(h)]
    visited = [[False] * w for _ in range(h)]
    queue: deque[tuple[int, int]] = deque()

    for x in range(w):
        queue.append((x, 0))
    for y in range(int(h * 0.72)):
        queue.append((0, y))
        queue.append((w - 1, y))

    while queue:
        x, y = queue.popleft()
        if visited[y][x]:
            continue
        visited[y][x] = True

        if abs(int(px[x, y]) - bg_ref) <= tolerance and grad[y][x] < edge_limit:
            is_bg[y][x] = True
            if x + 1 < w and not visited[y][x + 1]:
                queue.append((x + 1, y))
            if x - 1 >= 0 and not visited[y][x - 1]:
                queue.append((x - 1, y))
            if y + 1 < h and not visited[y + 1][x]:
                queue.append((x, y + 1))
            if y - 1 >= 0 and not visited[y - 1][x]:
                queue.append((x, y - 1))

    mask_img = Image.new("L", (w, h))
    mpx = mask_img.load()
    for y in range(h):
        for x in range(w):
            mpx[x, y] = 0 if is_bg[y][x] else 255

    feathered = mask_img.filter(ImageFilter.GaussianBlur(radius=0.95))
    fpx = feathered.load()
    return [[round(fpx[x, y] / 255.0, 4) for x in range(w)] for y in range(h)]


def _compute_rim_light_grid(
    luminance: List[List[int]],
    edges: List[List[float]],
    mask: List[List[float]],
) -> List[List[float]]:
    """Compute normalized [0.0..1.0] rim-light map along hair silhouettes and contours."""
    rows = len(luminance)
    cols = len(luminance[0]) if rows else 0
    rim: List[List[float]] = [[0.0] * cols for _ in range(rows)]

    for y in range(rows):
        ym = max(0, y - 1)
        yp = min(rows - 1, y + 1)
        for x in range(cols):
            m = mask[y][x]
            if m < 0.22:
                continue

            min_neighbor_m = min(
                mask[ym][x],
                mask[yp][x],
                mask[y][max(0, x - 1)],
                mask[y][min(cols - 1, x + 1)],
            )
            silhouette_band = max(0.0, min(1.0, (0.98 - min_neighbor_m) * 1.45)) * m

            edge_norm = min(1.0, edges[y][x] / 52.0)
            lum = luminance[y][x]
            if lum < 36 and silhouette_band < 0.25:
                contour_term = 0.0
            else:
                contour_term = edge_norm * 0.65 * m

            nx = (x / max(1, cols - 1)) * 2.0 - 1.0
            ny = (y / max(1, rows - 1)) * 2.0 - 1.0
            radial = min(1.0, (nx * nx + ny * ny) ** 0.5)
            halo_weight = 0.55 + 0.45 * radial

            val = max(silhouette_band * 0.95, contour_term) * halo_weight
            rim[y][x] = round(max(0.0, min(1.0, val)), 4)

    return rim


def _grade_rgb_pixel(
    r: int,
    g: int,
    b: int,
    lum: int,
    mask_val: float,
    shadow_cutoff: int,
) -> List[int]:
    """Apply smooth shadow cutoff and backdrop attenuation while preserving exact hue."""
    if mask_val < 0.08:
        return [0, 0, 0]

    cutoff = max(0, min(120, int(shadow_cutoff)))
    if cutoff > 0:
        if lum <= cutoff * 0.35:
            return [0, 0, 0]
        if lum < cutoff:
            t = (lum - cutoff * 0.35) / max(1.0, cutoff * 0.65)
            roll = t * t * (3.0 - 2.0 * t)
            scale = roll * mask_val
            return [
                max(0, min(255, int(round(r * scale)))),
                max(0, min(255, int(round(g * scale)))),
                max(0, min(255, int(round(b * scale)))),
            ]

    if mask_val < 0.99:
        fade = mask_val * mask_val if mask_val < 0.95 else mask_val
        return [
            max(0, min(255, int(round(r * fade)))),
            max(0, min(255, int(round(g * fade)))),
            max(0, min(255, int(round(b * fade)))),
        ]

    return [r, g, b]


def process_image(
    source: ImageSource,
    columns: int = 180,
    char_aspect: float = 0.62,
    brightness: float = 1.0,
    contrast: float = 1.25,
    sharpness: float = 1.4,
    saturation: float = 1.0,
    shadow_cutoff: int = 0,
    remove_background: bool = False,
    bg_tolerance: float = 28.0,
) -> ProcessedImage:
    """Process a photograph into perceptual luminance, Sobel edges, and exact sampled RGB grids."""
    rgb = load_rgb_image(source)
    src_w, src_h = rgb.size
    cols, rows = compute_grid_dimensions(
        src_w, src_h, columns=columns, char_aspect=char_aspect
    )

    # BT.709 perceptual grayscale preserves natural skin tone luminance relationships.
    gray = rgb.convert("L", matrix=_BT709_MATRIX)
    enhanced_gray = ImageOps.autocontrast(gray, cutoff=0.5)

    # Wide-radius local contrast enhancement reveals 3D facial contours and hair texture.
    local_radius = max(6.0, min(22.0, min(src_w, src_h) * 0.022))
    enhanced_gray = enhanced_gray.filter(
        ImageFilter.UnsharpMask(radius=local_radius, percent=42, threshold=2)
    )

    if abs(brightness - 1.0) > 1e-3:
        b_clamped = max(0.2, min(2.5, brightness))
        enhanced_gray = ImageEnhance.Brightness(enhanced_gray).enhance(b_clamped)
        rgb = ImageEnhance.Brightness(rgb).enhance(b_clamped)

    if abs(contrast - 1.0) > 1e-3:
        c_clamped = max(0.2, min(3.0, contrast))
        enhanced_gray = ImageEnhance.Contrast(enhanced_gray).enhance(c_clamped)

    sat_clamped = max(0.0, min(2.0, float(saturation)))
    if abs(sat_clamped - 1.0) > 1e-3:
        rgb = ImageEnhance.Color(rgb).enhance(sat_clamped)

    if sharpness > 0.05:
        enhanced_gray = enhanced_gray.filter(
            ImageFilter.UnsharpMask(
                radius=1.1,
                percent=int(min(300, max(20, 125 * sharpness))),
                threshold=1,
            )
        )

    # Multi-step antialiasing pyramid (reducing_gap=2.0) prevents aliasing on fine hair & eyes.
    small_orig_gray = gray.resize((cols, rows), Image.Resampling.LANCZOS, reducing_gap=2.0)
    small_enhanced_gray = enhanced_gray.resize((cols, rows), Image.Resampling.LANCZOS, reducing_gap=2.0)
    small_rgb = rgb.resize((cols, rows), Image.Resampling.LANCZOS, reducing_gap=2.0)

    edges, edge_angles = _compute_sobel_grid(small_enhanced_gray)
    if remove_background:
        mask = _compute_background_mask(
            small_orig_gray,
            edges,
            tolerance=max(8.0, min(65.0, float(bg_tolerance))),
        )
    else:
        mask = [[1.0] * cols for _ in range(rows)]

    epx = small_enhanced_gray.load()
    rpx = small_rgb.load()

    raw_luminance = [[int(epx[x, y]) for x in range(cols)] for y in range(rows)]
    luminance = _sharpen_sampled_luminance(raw_luminance, edges, sharpness)

    colors: List[List[List[int]]] = []
    for y in range(rows):
        col_row: List[List[int]] = []
        for x in range(cols):
            r, g, b = rpx[x, y]
            col_row.append(
                _grade_rgb_pixel(
                    r=int(r),
                    g=int(g),
                    b=int(b),
                    lum=luminance[y][x],
                    mask_val=mask[y][x],
                    shadow_cutoff=shadow_cutoff,
                )
            )
        colors.append(col_row)

    rim_light = _compute_rim_light_grid(luminance, edges, mask)

    return ProcessedImage(
        columns=cols,
        rows=rows,
        source_width=src_w,
        source_height=src_h,
        char_aspect=char_aspect,
        luminance=luminance,
        colors=colors,
        edges=edges,
        edge_angles=edge_angles,
        mask=mask,
        rim_light=rim_light,
    )
