"""Image loading, portrait enhancement, aspect-ratio calibration, and rim-light extraction."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import BinaryIO, List, Union

from PIL import Image, ImageEnhance, ImageFilter, ImageOps


ImageSource = Union[str, Path, bytes, BinaryIO]


@dataclass
class ProcessedImage:
    """Processed grayscale portrait grids ready for ASCII character mapping."""

    columns: int
    rows: int
    source_width: int
    source_height: int
    char_aspect: float
    luminance: List[List[int]]
    edges: List[List[float]]
    mask: List[List[float]]
    rim_light: List[List[float]]


def load_grayscale_image(source: ImageSource) -> Image.Image:
    """Load an image from path, bytes, or stream and convert cleanly to grayscale."""
    if isinstance(source, (str, Path)):
        img = Image.open(source)
    elif isinstance(source, (bytes, bytearray)):
        img = Image.open(BytesIO(source))
    else:
        img = Image.open(source)

    img = ImageOps.exif_transpose(img)

    # Composite transparent PNGs/WEBPs onto pure black so edges remain clean.
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        black_bg = Image.new("RGBA", rgba.size, (0, 0, 0, 255))
        img = Image.alpha_composite(black_bg, rgba).convert("RGB")

    return img.convert("L")


def compute_grid_dimensions(
    source_width: int,
    source_height: int,
    columns: int = 160,
    char_aspect: float = 0.56,
) -> tuple[int, int]:
    """Compute (columns, rows) corrected for monospace character aspect ratio."""
    cols = max(32, min(320, int(columns)))
    aspect = max(0.35, min(1.0, float(char_aspect)))
    rows = max(16, int(round(cols * (source_height / max(1, source_width)) * aspect)))
    return cols, rows


def _compute_gradient_grid(small_gray: Image.Image) -> List[List[float]]:
    """Compute central-difference gradient magnitude without border artifacts."""
    w, h = small_gray.size
    px = small_gray.load()
    grad: List[List[float]] = [[0.0] * w for _ in range(h)]

    for y in range(h):
        ym = max(0, y - 1)
        yp = min(h - 1, y + 1)
        for x in range(w):
            xm = max(0, x - 1)
            xp = min(w - 1, x + 1)
            gx = abs(int(px[xp, y]) - int(px[xm, y]))
            gy = abs(int(px[x, yp]) - int(px[x, ym]))
            grad[y][x] = 0.5 * (gx + gy)
    return grad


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
    """Compute normalized [0.0..1.0] rim-light map along hair silhouettes and contours.

    Highlights outer subject edges and strong facial boundaries while leaving
    deep dark interior landmarks (bindi, pupils, glasses frames) crisp.
    """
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

            # Detect proximity to silhouette boundary where background meets hair/shoulders.
            min_neighbor_m = min(
                mask[ym][x],
                mask[yp][x],
                mask[y][max(0, x - 1)],
                mask[y][min(cols - 1, x + 1)],
            )
            silhouette_band = max(0.0, min(1.0, (0.98 - min_neighbor_m) * 1.45)) * m

            # Contour rim: strong gradient on non-black interior surfaces (nose, glasses glint, folds).
            edge_norm = min(1.0, edges[y][x] / 52.0)
            lum = luminance[y][x]
            if lum < 36 and silhouette_band < 0.25:
                # Preserve bindi, pupils, and dark frames inside the face.
                contour_term = 0.0
            else:
                contour_term = edge_norm * 0.65 * m

            # Soft radial edge vignette boost towards upper/outer hair crown.
            nx = (x / max(1, cols - 1)) * 2.0 - 1.0
            ny = (y / max(1, rows - 1)) * 2.0 - 1.0
            radial = min(1.0, (nx * nx + ny * ny) ** 0.5)
            halo_weight = 0.55 + 0.45 * radial

            val = max(silhouette_band * 0.95, contour_term) * halo_weight
            rim[y][x] = round(max(0.0, min(1.0, val)), 4)

    return rim


def process_image(
    source: ImageSource,
    columns: int = 160,
    char_aspect: float = 0.56,
    brightness: float = 1.0,
    contrast: float = 1.35,
    sharpness: float = 1.35,
    remove_background: bool = True,
    bg_tolerance: float = 28.0,
) -> ProcessedImage:
    """Process a source photograph into calibrated luminance, edge, mask, and rim grids."""
    gray = load_grayscale_image(source)
    src_w, src_h = gray.size

    cols, rows = compute_grid_dimensions(
        src_w, src_h, columns=columns, char_aspect=char_aspect
    )

    enhanced = ImageOps.autocontrast(gray, cutoff=1)

    if abs(brightness - 1.0) > 1e-3:
        enhanced = ImageEnhance.Brightness(enhanced).enhance(max(0.2, min(2.5, brightness)))

    if abs(contrast - 1.0) > 1e-3:
        enhanced = ImageEnhance.Contrast(enhanced).enhance(max(0.2, min(3.0, contrast)))

    if sharpness > 0.05:
        enhanced = enhanced.filter(
            ImageFilter.UnsharpMask(
                radius=1.2,
                percent=int(min(280, max(20, 105 * sharpness))),
                threshold=2,
            )
        )

    small_orig = gray.resize((cols, rows), Image.Resampling.LANCZOS)
    small_enhanced = enhanced.resize((cols, rows), Image.Resampling.LANCZOS)

    edges = _compute_gradient_grid(small_orig)
    if remove_background:
        mask = _compute_background_mask(
            small_orig,
            edges,
            tolerance=max(8.0, min(65.0, float(bg_tolerance))),
        )
    else:
        mask = [[1.0] * cols for _ in range(rows)]

    epx = small_enhanced.load()
    luminance = [[int(epx[x, y]) for x in range(cols)] for y in range(rows)]
    rim_light = _compute_rim_light_grid(luminance, edges, mask)

    return ProcessedImage(
        columns=cols,
        rows=rows,
        source_width=src_w,
        source_height=src_h,
        char_aspect=char_aspect,
        luminance=luminance,
        edges=edges,
        mask=mask,
        rim_light=rim_light,
    )
