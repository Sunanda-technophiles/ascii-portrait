"""Animation modes, facial contour extraction, reveal choreography, and standalone HTML exporter."""

from __future__ import annotations

from collections import deque
from dataclasses import asdict, dataclass, field
import html
import json
import math
from typing import Any, Dict, List, Tuple

from PIL import Image

from ascii_generator import AsciiPortrait


ANIMATION_MODES: Dict[str, str] = {
    "firefly_contour": "Firefly Contour Reveal",
    "radial_astral": "Radial Astral Pulse",
    "arcane_rune": "Arcane Rune Decode",
    "cursor_magicka": "Interactive Cursor Lantern",
    "stardust_embers": "Floating Stardust & Motes",
    "luminance": "Luminance Build",
    "scanline": "Terminal Sweep",
    "instant": "Instant Reveal",
}


DEFAULT_STUDIO_EFFECTS: Dict[str, Dict[str, Any]] = {
    "scanning_effect": {"enabled": True, "intensity": 1.0, "speed": 1.0},
    "magical_particle_bloom": {"enabled": True, "intensity": 1.0, "speed": 1.0},
    "aurora_flow": {"enabled": False, "intensity": 0.85, "speed": 1.0},
    "energy_outline": {"enabled": True, "intensity": 0.90, "speed": 1.0},
    "liquid_light": {"enabled": False, "intensity": 0.90, "speed": 1.0},
    "stardust": {"enabled": True, "intensity": 1.0, "speed": 1.0},
    "cinematic_light_rays": {"enabled": False, "intensity": 0.85, "speed": 1.0},
    "orbital_magic": {"enabled": False, "intensity": 0.90, "speed": 1.0},
    "digital_glitch": {"enabled": False, "intensity": 0.80, "speed": 1.0},
    "floating_embers": {"enabled": True, "intensity": 1.0, "speed": 1.0},
    "living_portrait": {"enabled": False, "intensity": 1.0, "speed": 1.0},
}

DEFAULT_SEASONAL_EFFECTS: Dict[str, Dict[str, Any]] = {
    "autumn_fall": {"enabled": False, "intensity": 1.0, "speed": 1.0},
    "winter_snowfall": {"enabled": False, "intensity": 1.0, "speed": 1.0},
    "spring_blossom": {"enabled": False, "intensity": 1.0, "speed": 1.0},
    "summer_golden_hour": {"enabled": False, "intensity": 1.0, "speed": 1.0},
    "monsoon_rain": {"enabled": False, "intensity": 1.0, "speed": 1.0},
    "firefly_night": {"enabled": False, "intensity": 1.0, "speed": 1.0},
    "blossom_storm": {"enabled": False, "intensity": 1.0, "speed": 1.0},
    "winter_blizzard": {"enabled": False, "intensity": 1.0, "speed": 1.0},
    "autumn_breeze": {"enabled": False, "intensity": 1.0, "speed": 1.0},
    "enchanted_nature": {"enabled": False, "intensity": 1.0, "speed": 1.0},
}


def normalize_seasonal_settings(raw: Any = None) -> Dict[str, float]:
    """Normalize shared seasonal wind strength, particle density, and speed."""
    src = raw if isinstance(raw, dict) else {}
    return {
        "wind": round(max(0.0, min(2.5, float(src.get("wind", 1.0)))), 3),
        "density": round(max(0.25, min(2.0, float(src.get("density", 1.0)))), 3),
        "speed": round(max(0.2, min(3.0, float(src.get("speed", 1.0)))), 3),
    }


def normalize_seasonal_effects(raw: Any = None) -> Dict[str, Dict[str, Any]]:
    """Normalize per-effect seasonal toggles, intensities, and speeds."""
    src = raw if isinstance(raw, dict) else {}
    normalized: Dict[str, Dict[str, Any]] = {}
    for key, defaults in DEFAULT_SEASONAL_EFFECTS.items():
        entry = src.get(key) if isinstance(src.get(key), dict) else {}
        normalized[key] = {
            "enabled": bool(entry.get("enabled", defaults["enabled"])),
            "intensity": round(max(0.0, min(2.0, float(entry.get("intensity", defaults["intensity"])))), 3),
            "speed": round(max(0.2, min(3.0, float(entry.get("speed", defaults["speed"])))), 3),
        }
    return normalized


def normalize_studio_effects(raw: Any = None, scanline: bool = True, particles: bool = True, live_mode: bool = False) -> Dict[str, Dict[str, Any]]:
    """Normalize per-effect studio toggles, intensities, and speeds."""
    src = raw if isinstance(raw, dict) else {}
    normalized: Dict[str, Dict[str, Any]] = {}
    for key, defaults in DEFAULT_STUDIO_EFFECTS.items():
        entry = src.get(key) if isinstance(src.get(key), dict) else {}
        default_enabled = defaults["enabled"]
        if key == "scanning_effect" and "enabled" not in entry:
            default_enabled = bool(scanline)
        elif key in ("stardust", "floating_embers", "magical_particle_bloom") and "enabled" not in entry:
            default_enabled = bool(particles)
        elif key == "living_portrait" and "enabled" not in entry:
            default_enabled = bool(live_mode)

        enabled = bool(entry.get("enabled", default_enabled))
        intensity = max(0.0, min(2.0, float(entry.get("intensity", defaults["intensity"]))))
        fx_speed = max(0.2, min(3.0, float(entry.get("speed", defaults["speed"]))))
        normalized[key] = {
            "enabled": enabled,
            "intensity": round(intensity, 3),
            "speed": round(fx_speed, 3),
        }
    return normalized


@dataclass
class AnimationSettings:
    """Configuration for browser true-color ASCII portrait animations."""

    speed: float = 1.0
    effect_intensity: float = 1.0
    animation_mode: str = "firefly_contour"
    bloom_intensity: float = 0.85
    scanline: bool = True
    particles: bool = True
    shimmer: bool = True
    cursor_magicka: bool = True
    live_mode: bool = False
    studio_effects: Dict[str, Dict[str, Any]] = field(default_factory=lambda: normalize_studio_effects())
    seasonal_settings: Dict[str, float] = field(default_factory=lambda: normalize_seasonal_settings())
    seasonal_effects: Dict[str, Dict[str, Any]] = field(default_factory=lambda: normalize_seasonal_effects())
    intro_config: Dict[str, Any] = field(default_factory=dict)

    def normalized(self) -> "AnimationSettings":
        mode = self.animation_mode
        if mode == "radial":
            mode = "radial_astral"
        elif mode == "rain":
            mode = "arcane_rune"
        elif mode == "firefly":
            mode = "firefly_contour"
        if mode not in ANIMATION_MODES:
            mode = "firefly_contour"

        live_flag = bool(self.live_mode)
        scan_flag = bool(self.scanline)
        part_flag = bool(self.particles)
        effects = normalize_studio_effects(
            self.studio_effects,
            scanline=scan_flag,
            particles=part_flag,
            live_mode=live_flag,
        )
        # Keep top-level living_portrait and live_mode consistent when exported.
        effects["living_portrait"]["enabled"] = bool(effects["living_portrait"]["enabled"] or live_flag)

        return AnimationSettings(
            speed=max(0.2, min(3.0, float(self.speed))),
            effect_intensity=max(0.0, min(2.0, float(self.effect_intensity))),
            animation_mode=mode,
            bloom_intensity=max(0.0, min(1.5, float(self.bloom_intensity))),
            scanline=bool(effects["scanning_effect"]["enabled"]),
            particles=bool(effects["stardust"]["enabled"] or effects["floating_embers"]["enabled"]),
            shimmer=bool(self.shimmer),
            cursor_magicka=bool(self.cursor_magicka),
            live_mode=bool(effects["living_portrait"]["enabled"]),
            studio_effects=effects,
            seasonal_settings=normalize_seasonal_settings(self.seasonal_settings),
            seasonal_effects=normalize_seasonal_effects(self.seasonal_effects),
            intro_config=dict(self.intro_config) if isinstance(self.intro_config, dict) else {},
        )

    def to_dict(self) -> dict:
        return asdict(self.normalized())


@dataclass
class OverlaySettings:
    """Configuration for the large editorial typography overlay."""

    text: str = "LOVE"
    position: str = "bottom"
    size: float = 1.0
    opacity: float = 0.9

    def normalized(self) -> "OverlaySettings":
        pos = self.position if self.position in ("center", "bottom", "top", "hidden") else "bottom"
        return OverlaySettings(
            text=(self.text or "")[:36],
            position=pos,
            size=max(0.5, min(1.8, float(self.size))),
            opacity=max(0.0, min(1.0, float(self.opacity))),
        )

    def to_dict(self) -> dict:
        return asdict(self.normalized())


def extract_portrait_contours(
    portrait: AsciiPortrait,
    max_paths: int = 24,
    max_points_per_path: int = 80,
) -> List[List[List[float]]]:
    """Extract crisp, ordered 1-pixel skeletal contour paths from the actual photo.

    Uses Sobel gradient orientation + Non-Maximum Suppression (NMS) on the
    portrait's luminance/edge grids, followed by bidirectional ridge chaining,
    so fireflies trace the real hair, eyes, eyebrows, nose, lips, jawline,
    glasses, and shoulders of whichever photograph was uploaded.
    """
    rows = portrait.rows
    cols = portrait.columns
    if rows < 6 or cols < 6 or not portrait.intensities:
        return []

    lum = portrait.intensities
    cols_rgb = portrait.colors

    # 1. Compute color-aware 3x3 Sobel magnitude & orientation on foreground cells.
    # Including RGB channel gradients captures dark hair / coloured clothing boundaries
    # even where grayscale luminance contrast is subtle.
    mag = [[0.0] * cols for _ in range(rows)]
    ang = [[0.0] * cols for _ in range(rows)]
    nonzero_mags: List[float] = []

    for y in range(1, rows - 1):
        row_m1 = lum[y - 1]
        row_0 = lum[y]
        row_p1 = lum[y + 1]
        line = portrait.lines[y]
        has_rgb = bool(cols_rgb and y + 1 < len(cols_rgb))
        for x in range(1, cols - 1):
            if line[x] == " ":
                continue
            gx = (
                (row_m1[x + 1] + 2 * row_0[x + 1] + row_p1[x + 1])
                - (row_m1[x - 1] + 2 * row_0[x - 1] + row_p1[x - 1])
            )
            gy = (
                (row_p1[x - 1] + 2 * row_p1[x] + row_p1[x + 1])
                - (row_m1[x - 1] + 2 * row_m1[x] + row_m1[x + 1])
            )
            m = 0.25 * math.hypot(gx, gy)
            if has_rgb:
                c_l = cols_rgb[y][x - 1]
                c_r = cols_rgb[y][x + 1]
                c_u = cols_rgb[y - 1][x]
                c_d = cols_rgb[y + 1][x]
                cgx = max(abs(c_r[0] - c_l[0]), abs(c_r[1] - c_l[1]), abs(c_r[2] - c_l[2])) * 0.5
                cgy = max(abs(c_d[0] - c_u[0]), abs(c_d[1] - c_u[1]), abs(c_d[2] - c_u[2])) * 0.5
                m = max(m, math.hypot(cgx, cgy) * 0.85)
            if portrait.edges and y < len(portrait.edges) and x < len(portrait.edges[y]):
                m = max(m, float(portrait.edges[y][x]))
            mag[y][x] = m
            ang[y][x] = math.atan2(gy, gx)
            if m > 4.0:
                nonzero_mags.append(m)

    if len(nonzero_mags) < 20:
        return []

    nonzero_mags.sort()
    low_thresh = max(7.0, nonzero_mags[int(len(nonzero_mags) * 0.38)])

    # 2. Non-Maximum Suppression (NMS) along gradient direction -> 1px skeletal edges.
    ridge = [[0.0] * cols for _ in range(rows)]
    ridge_pts: List[Tuple[float, int, int]] = []

    for y in range(1, rows - 1):
        for x in range(1, cols - 1):
            m = mag[y][x]
            if m < low_thresh:
                continue
            deg = (math.degrees(ang[y][x]) + 180.0) % 180.0
            if deg < 22.5 or deg >= 157.5:
                n1, n2 = mag[y][x - 1], mag[y][x + 1]
            elif deg < 67.5:
                n1, n2 = mag[y - 1][x + 1], mag[y + 1][x - 1]
            elif deg < 112.5:
                n1, n2 = mag[y - 1][x], mag[y + 1][x]
            else:
                n1, n2 = mag[y - 1][x - 1], mag[y + 1][x + 1]

            if m >= n1 and m >= n2:
                ridge[y][x] = m
                ridge_pts.append((m, x, y))

    if len(ridge_pts) < 12:
        return []

    # 3. Bidirectional ridge chaining (8-connected + small 2px gap bridging).
    ridge_pts.sort(key=lambda item: item[0], reverse=True)
    visited = [[False] * cols for _ in range(rows)]
    chains: List[Tuple[float, List[Tuple[int, int]]]] = []

    def step_chain(start_x: int, start_y: int, init_dx: float, init_dy: float, max_steps: int) -> List[Tuple[int, int]]:
        pts: List[Tuple[int, int]] = []
        cx, cy = start_x, start_y
        dx_dir, dy_dir = init_dx, init_dy

        for _ in range(max_steps):
            best_score = -1e9
            best_xy: Tuple[int, int] | None = None

            # Search radius 1 first (tight 8-connected), fall back to radius 2 for tiny breaks.
            for radius in (1, 2):
                for ny in range(max(1, cy - radius), min(rows - 1, cy + radius + 1)):
                    for nx in range(max(1, cx - radius), min(cols - 1, cx + radius + 1)):
                        if nx == cx and ny == cy:
                            continue
                        if visited[ny][nx]:
                            continue
                        rm = ridge[ny][nx]
                        if rm <= 0.0:
                            continue
                        vx, vy = nx - cx, ny - cy
                        dist = math.hypot(vx, vy)
                        score = rm - dist * 6.0
                        if dx_dir != 0.0 or dy_dir != 0.0:
                            dot = (vx * dx_dir + vy * dy_dir) / dist
                            if dot < 0.15:
                                continue  # follow smooth natural edges, avoid noisy foliage loops
                            score += dot * 16.0
                        if score > best_score:
                            best_score = score
                            best_xy = (nx, ny)
                if best_xy is not None:
                    break

            if best_xy is None:
                break

            nx, ny = best_xy
            vx, vy = nx - cx, ny - cy
            d = math.hypot(vx, vy) or 1.0
            dx_dir, dy_dir = vx / d, vy / d
            visited[ny][nx] = True
            pts.append((nx, ny))
            cx, cy = nx, ny

        return pts

    for _, sx, sy in ridge_pts:
        if visited[sy][sx]:
            continue
        visited[sy][sx] = True

        # Determine initial tangent perpendicular to Sobel gradient.
        tx = -math.sin(ang[sy][sx])
        ty = math.cos(ang[sy][sx])

        fwd = step_chain(sx, sy, tx, ty, max_points_per_path // 2)
        bwd = step_chain(sx, sy, -tx, -ty, max_points_per_path // 2)
        full_chain = list(reversed(bwd)) + [(sx, sy)] + fwd

        if len(full_chain) >= 6:
            # Score continuous structural contours higher than isolated corner speckles.
            energy = sum(ridge[py][px] for px, py in full_chain)
            avg_x = sum(px for px, _ in full_chain) / (len(full_chain) * cols)
            avg_y = sum(py for _, py in full_chain) / (len(full_chain) * rows)
            corner_dist = math.hypot(avg_x - 0.5, avg_y - 0.48)
            spatial_weight = 1.15 - min(0.45, corner_dist * 0.55)
            chains.append((energy * (1.0 + 0.03 * len(full_chain)) * spatial_weight, full_chain))

    chains.sort(key=lambda item: item[0], reverse=True)
    chosen = [c for _, c in chains[:max_paths]]

    smooth_paths: List[List[List[float]]] = []
    for chain in chosen:
        smoothed: List[List[float]] = []
        n = len(chain)
        for i in range(n):
            if i == 0 or i == n - 1:
                sx, sy = float(chain[i][0]), float(chain[i][1])
            else:
                p0, p1, p2 = chain[i - 1], chain[i], chain[i + 1]
                sx = (p0[0] + 2.0 * p1[0] + p2[0]) * 0.25
                sy = (p0[1] + 2.0 * p1[1] + p2[1]) * 0.25
            smoothed.append([
                round((sx + 0.5) / cols, 4),
                round((sy + 0.5) / rows, 4),
            ])
        smooth_paths.append(smoothed)

    return smooth_paths


def extract_portrait_eyes(portrait: AsciiPortrait) -> List[dict]:
    """Locate the subject's eye pair and sample local eyelid/lash colors.

    Returns up to two normalized eye descriptors ([{cx, cy, rx, ry, angle,
    lidColor, lashColor}, ...]) in [0..1] grid coordinates. Returns [] when
    no high-confidence human eye pair is found.
    """
    src_rows = portrait.rows
    src_cols = portrait.columns
    if src_rows < 24 or src_cols < 36:
        return []

    # Upsample low-resolution ASCII grids to canonical ~160 cols for consistent eye scale.
    if src_cols < 145:
        scale = 160.0 / src_cols
        C = 160
        R = max(32, int(round(src_rows * scale)))
        lum_img = Image.new("L", (src_cols, src_rows))
        edge_img = Image.new("L", (src_cols, src_rows))
        lp = lum_img.load()
        ep = edge_img.load()
        for yy in range(src_rows):
            for xx in range(src_cols):
                lp[xx, yy] = max(0, min(255, int(portrait.intensities[yy][xx])))
                ep[xx, yy] = max(0, min(255, int(round(portrait.edges[yy][xx]))))
        lum_rs = lum_img.resize((C, R), Image.Resampling.BILINEAR)
        edge_rs = edge_img.resize((C, R), Image.Resampling.BILINEAR)
        lp2 = lum_rs.load()
        ep2 = edge_rs.load()
        lum = [[int(lp2[xx, yy]) for xx in range(C)] for yy in range(R)]
        edges = [[float(ep2[xx, yy]) for xx in range(C)] for yy in range(R)]
    else:
        R, C = src_rows, src_cols
        lum = portrait.intensities
        edges = portrait.edges

    # Lightweight flood mask ONLY for bright uniform studio borders (avoids leaking through dark hair).
    bg = [[False] * C for _ in range(R)]
    border_vals = (
        [lum[0][x] for x in range(C)]
        + [lum[y][0] for y in range(R)]
        + [lum[y][C - 1] for y in range(R)]
    )
    if border_vals and sum(1 for v in border_vals if v > 205) > len(border_vals) * 0.35:
        q = deque()
        for x in range(C):
            for y in (0, R - 1):
                if lum[y][x] > 195 and edges[y][x] < 24 and not bg[y][x]:
                    bg[y][x] = True
                    q.append((x, y))
        for y in range(R):
            for x in (0, C - 1):
                if lum[y][x] > 195 and edges[y][x] < 24 and not bg[y][x]:
                    bg[y][x] = True
                    q.append((x, y))
        while q:
            cx, cy = q.popleft()
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                nx, ny = cx + dx, cy + dy
                if 0 <= nx < C and 0 <= ny < R and not bg[ny][nx]:
                    if lum[ny][nx] > 195 and edges[ny][nx] < 24:
                        bg[ny][nx] = True
                        q.append((nx, ny))

    ps_l = [[0] * (C + 1) for _ in range(R + 1)]
    ps_e = [[0.0] * (C + 1) for _ in range(R + 1)]
    ps_bg = [[0] * (C + 1) for _ in range(R + 1)]
    for y in range(R):
        al = 0
        ae = 0.0
        ab = 0
        rl = ps_l[y + 1]
        re_ = ps_e[y + 1]
        rb = ps_bg[y + 1]
        pl = ps_l[y]
        pe = ps_e[y]
        pb = ps_bg[y]
        lum_row = lum[y]
        edge_row = edges[y]
        bg_row = bg[y]
        for x in range(C):
            al += lum_row[x]
            ae += edge_row[x]
            ab += 1 if bg_row[x] else 0
            rl[x + 1] = pl[x + 1] + al
            re_[x + 1] = pe[x + 1] + ae
            rb[x + 1] = pb[x + 1] + ab

    def box_mean(ps, x0: int, y0: int, x1: int, y1: int) -> float:
        x0 = max(0, min(C, x0))
        x1 = max(0, min(C, x1))
        y0 = max(0, min(R, y0))
        y1 = max(0, min(R, y1))
        if x1 <= x0 or y1 <= y0:
            return 0.0
        return (ps[y1][x1] - ps[y0][x1] - ps[y1][x0] + ps[y0][x0]) / ((x1 - x0) * (y1 - y0))

    iris_rx = max(1, round(C * 0.014))
    iris_ry = max(1, round(R * 0.012))
    scl_in = max(2, round(C * 0.014))
    scl_out = max(4, round(C * 0.048))
    eye_ry = max(2, round(R * 0.022))
    imin_limit = 68 if src_cols < 145 else 52

    cands: List[Tuple[float, int, int]] = []
    for y in range(max(4, int(R * 0.25)), min(R - 5, int(R * 0.52))):
        for x in range(max(8, int(C * 0.28)), min(C - 8, int(C * 0.80))):
            if box_mean(ps_bg, x - scl_out * 2, y - eye_ry * 2, x + scl_out * 2 + 1, y + eye_ry * 2 + 1) > 0.20:
                continue

            iris_mean = box_mean(ps_l, x - iris_rx, y - iris_ry, x + iris_rx + 1, y + iris_ry + 1)
            if iris_mean > 118:
                continue

            imin = 255
            dark_cnt = 0
            total_iris = 0
            for yy in range(y - iris_ry, y + iris_ry + 1):
                lrow = lum[yy]
                for xx in range(x - iris_rx, x + iris_rx + 1):
                    v = lrow[xx]
                    total_iris += 1
                    if v < imin:
                        imin = v
                    if v < imin_limit + 12:
                        dark_cnt += 1
            if imin > imin_limit or dark_cnt < max(1, round(total_iris * 0.20)):
                continue

            peak_l = 0.0
            peak_r = 0.0
            for yy in range(y - 1, y + 2):
                lrow = lum[yy]
                for xx in range(max(1, x - scl_out), x - scl_in + 1):
                    v = (lrow[xx] + lrow[xx - 1]) * 0.5
                    if v > peak_l:
                        peak_l = v
                for xx in range(x + scl_in, min(C - 1, x + scl_out + 1)):
                    v = (lrow[xx] + lrow[xx + 1]) * 0.5
                    if v > peak_r:
                        peak_r = v
            bi_peak = min(peak_l, peak_r)
            if bi_peak < 95:
                continue

            cheek_tight = box_mean(
                ps_l,
                x - round(scl_out * 0.7),
                y + eye_ry + 1,
                x + round(scl_out * 0.7) + 1,
                y + eye_ry * 3 + 1,
            )
            if cheek_tight < 85:
                continue

            upper_lid = box_mean(ps_l, x - iris_rx - 1, y - eye_ry - 1, x + iris_rx + 2, y - 1)
            if upper_lid > 190:
                continue

            e_box = box_mean(ps_e, x - scl_out, y - eye_ry, x + scl_out + 1, y + eye_ry + 1)
            sclera_prom = (
                max(0.0, bi_peak - iris_mean) * 1.35
                + max(0.0, 0.5 * (peak_l + peak_r) - iris_mean) * 0.55
            )
            iris_depth = max(0.0, 110.0 - iris_mean) * 1.15
            cheek_sup = max(0.0, cheek_tight - iris_mean) * 0.65 + max(0.0, cheek_tight - upper_lid) * 0.45
            score = sclera_prom + iris_depth + cheek_sup + min(45.0, e_box) * 0.75
            cands.append((score, x, y))

    nms: List[Tuple[float, int, int]] = []
    srx, sry = max(4, round(C * 0.052)), max(3, round(R * 0.045))
    for s, x, y in sorted(cands, reverse=True):
        if any(abs(x - ox) < srx and abs(y - oy) < sry for _, ox, oy in nms):
            continue
        nms.append((s, x, y))
        if len(nms) >= 16:
            break

    best_pair = None
    best_ps = -1.0
    for i in range(len(nms)):
        for j in range(i + 1, len(nms)):
            s1, x1, y1 = nms[i]
            s2, x2, y2 = nms[j]
            lx, ly, ls = (x1, y1, s1) if x1 < x2 else (x2, y2, s2)
            rx_, ry_, rs = (x2, y2, s2) if x1 < x2 else (x1, y1, s1)
            dx = (rx_ - lx) / C
            dy = (ry_ - ly) / R
            if dx < 0.11 or dx > 0.28 or abs(dy) / dx > 0.30:
                continue
            mid_x_i = (lx + rx_) // 2
            mid_y_i = (ly + ry_) // 2
            bridge = box_mean(
                ps_l,
                mid_x_i - max(2, round(C * 0.015)),
                mid_y_i - max(1, round(R * 0.02)),
                mid_x_i + max(3, round(C * 0.02)),
                mid_y_i + max(2, round(R * 0.03)),
            )
            if bridge < 90:
                continue
            bal = min(ls, rs) / max(1e-6, max(ls, rs))
            ps = (
                (ls + rs)
                * (0.65 + 0.35 * bal)
                * (1.0 - abs(dy) / dx * 0.5)
                * (1.0 - 0.4 * abs(mid_y_i / R - 0.39))
            )
            if ps > best_ps:
                best_ps = ps
                best_pair = ((lx, ly), (rx_, ry_))

    if best_pair is None:
        return []

    (lx, ly), (rx_, ry_) = best_pair
    dx_n = (rx_ - lx) / C
    dy_n = (ry_ - ly) / R
    # Aspect-corrected radius around each iris
    eye_rx_n = max(0.036, min(0.068, dx_n * 0.27))
    eye_ry_n = max(0.022, min(0.044, eye_rx_n * 0.58))
    angle = math.atan2(dy_n, max(1e-4, dx_n))

    def sample_lid_tone(nx_val: float, ny_val: float) -> Tuple[List[int], List[int]]:
        sx = max(0, min(src_cols - 1, int(round(nx_val * src_cols))))
        sy = max(0, min(src_rows - 1, int(round(ny_val * src_rows))))
        skin_rgb = [0, 0, 0]
        skin_cnt = 0
        for yy in range(max(0, sy + 2), min(src_rows, sy + max(4, round(src_rows * 0.055)))):
            for xx in range(max(0, sx - 3), min(src_cols, sx + 4)):
                rgb = portrait.colors[yy][xx]
                ll = int(0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2])
                if 95 <= ll <= 235:
                    skin_rgb[0] += rgb[0]
                    skin_rgb[1] += rgb[1]
                    skin_rgb[2] += rgb[2]
                    skin_cnt += 1
        if skin_cnt > 0:
            lid_rgb = [max(85, min(225, int(round(c / skin_cnt * 0.90)))) for c in skin_rgb]
        else:
            lid_rgb = [165, 138, 124]
        lash_rgb = [
            max(14, min(58, int(lid_rgb[0] * 0.20))),
            max(12, min(48, int(lid_rgb[1] * 0.17))),
            max(12, min(46, int(lid_rgb[2] * 0.16))),
        ]
        return lid_rgb, lash_rgb

    out_eyes: List[dict] = []
    for ex, ey in ((lx, ly), (rx_, ry_)):
        cx_n = (ex + 0.5) / C
        cy_n = (ey + 0.5) / R
        lid_rgb, lash_rgb = sample_lid_tone(cx_n, cy_n)
        out_eyes.append({
            "cx": round(cx_n, 4),
            "cy": round(cy_n, 4),
            "rx": round(eye_rx_n, 4),
            "ry": round(eye_ry_n, 4),
            "angle": round(angle, 4),
            "lidColor": lid_rgb,
            "lashColor": lash_rgb,
        })
    return out_eyes


def compute_reveal_delays(portrait: AsciiPortrait, animation_mode: str = "firefly_contour") -> List[List[float]]:
    """Compute normalized [0.0 .. 1.0] per-cell reveal timings.

    Timings control only when glyphs materialize and never alter resting
    facial coordinates, preserving identity, glasses, and bindi.
    """
    rows = portrait.rows
    cols = portrait.columns
    cx = cols * 0.5
    cy = rows * 0.44
    max_dist = math.hypot(max(cx, cols - cx), max(cy, rows - cy)) or 1.0

    delays: List[List[float]] = []
    for y in range(rows):
        row_delays: List[float] = []
        for x in range(cols):
            ch = portrait.lines[y][x]
            if ch == " ":
                row_delays.append(0.0)
                continue

            lum = portrait.intensities[y][x] / 255.0
            jitter = (((x * 73856093) ^ (y * 19349663)) & 255) / 255.0

            if animation_mode == "instant":
                d = 0.0
            elif animation_mode == "scanline":
                d = (y / max(1, rows - 1)) * 0.85 + jitter * 0.15
            elif animation_mode == "luminance":
                d = (1.0 - lum) * 0.82 + jitter * 0.18
            elif animation_mode == "arcane_rune":
                dist = math.hypot(x - cx, (y - cy) * 1.15) / max_dist
                d = dist * 0.55 + (1.0 - lum) * 0.28 + jitter * 0.17
            elif animation_mode == "stardust_embers":
                d = (1.0 - y / max(1, rows - 1)) * 0.78 + jitter * 0.22
            elif animation_mode == "firefly_contour":
                # Radial facial wave sweeping outward after contour tracing completes.
                dist = math.hypot(x - cx, (y - cy) * 1.12) / max_dist
                d = dist * 0.82 + jitter * 0.18
            else:
                dist = math.hypot(x - cx, (y - cy) * 1.15) / max_dist
                d = dist * 0.84 + jitter * 0.16

            row_delays.append(round(max(0.0, min(1.0, d)), 4))
        delays.append(row_delays)

    return delays


def build_standalone_html(
    portrait: AsciiPortrait,
    anim_settings: AnimationSettings,
    overlay_settings: OverlaySettings,
    animation_js: str,
) -> str:
    """Create a self-contained pure-black animated HTML export with contours & firefly reveal."""
    anim = anim_settings.normalized()
    overlay = overlay_settings.normalized()
    payload = portrait.to_payload()
    payload["delays"] = compute_reveal_delays(portrait, anim.animation_mode)
    payload["contours"] = extract_portrait_contours(portrait)
    payload["eyes"] = extract_portrait_eyes(portrait)

    data_json = json.dumps(payload, separators=(",", ":")).replace("</", "<\\/")
    anim_json = json.dumps(anim.to_dict(), separators=(",", ":"))
    overlay_json = json.dumps(overlay.to_dict(), separators=(",", ":")).replace("</", "<\\/")
    safe_title = html.escape(overlay.text.strip() or "ASCII Portrait")

    samples = portrait.palette_samples or [[255, 255, 255]]
    hi = samples[len(samples) // 2]
    glow_rgb = f"rgba({hi[0]}, {hi[1]}, {hi[2]}, 0.34)"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{safe_title} — True-Color ASCII Portrait</title>
  <style>
    *, *::before, *::after {{ box-sizing: border-box; margin: 0; padding: 0; }}
    html, body {{
      width: 100%;
      height: 100%;
      background: #000000;
      color: #f5f5f5;
      overflow: hidden;
      font-family: 'Courier New', Courier, monospace;
    }}
    .stage {{
      position: relative;
      width: 100vw;
      height: 100vh;
      background: #000000;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }}
    canvas {{
      display: block;
      width: 100%;
      height: 100%;
      cursor: crosshair;
    }}
    .typography-overlay {{
      position: absolute;
      left: 50%;
      transform: translateX(-50%);
      pointer-events: none;
      font-family: "Nimbus Roman", "Liberation Serif", Georgia, "Times New Roman", serif;
      font-weight: 400;
      letter-spacing: 0.36em;
      text-indent: 0.36em;
      color: rgba(255, 255, 255, 0.94);
      text-shadow: 0 2px 30px rgba(0, 0, 0, 0.96), 0 0 24px {glow_rgb};
      white-space: nowrap;
      user-select: none;
      transition: opacity 0.8s ease;
    }}
    .typography-overlay.pos-center {{ top: 55%; transform: translate(-50%, -50%); }}
    .typography-overlay.pos-bottom {{ bottom: 5.5vh; }}
    .typography-overlay.pos-top {{ top: 5.5vh; }}
    .typography-overlay.pos-hidden {{ opacity: 0 !important; }}
    .fs-hint {{
      position: fixed;
      bottom: 14px;
      right: 16px;
      background: rgba(18, 18, 18, 0.55);
      color: rgba(255, 255, 255, 0.6);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 999px;
      padding: 6px 12px;
      font-size: 11px;
      letter-spacing: 0.08em;
      cursor: pointer;
      backdrop-filter: blur(8px);
      opacity: 0.45;
      transition: opacity 0.25s ease;
    }}
    .fs-hint:hover {{ opacity: 1; color: #fff; }}
  </style>
</head>
<body>
  <div class="stage" id="stage">
    <canvas id="asciiCanvas"></canvas>
    <div id="overlayTitle" class="typography-overlay pos-{overlay.position}">{html.escape(overlay.text)}</div>
    <button class="fs-hint" id="fsBtn" title="Toggle Fullscreen (F)">FULLSCREEN</button>
  </div>
  <script>
{animation_js}
  </script>
  <script>
    (function () {{
      const portraitData = {data_json};
      const animConfig = {anim_json};
      const overlayConfig = {overlay_json};
      const overlayEl = document.getElementById('overlayTitle');
      let overlayGate = 1.0;
      function applyOverlay(cfg) {{
        overlayEl.textContent = cfg.text || '';
        overlayEl.className = 'typography-overlay pos-' + (cfg.position || 'bottom');
        const baseOp = cfg.position === 'hidden' ? 0 : (cfg.opacity ?? 0.9);
        overlayEl.style.opacity = String(baseOp * overlayGate);
        const baseVw = Math.min(window.innerWidth * 0.075, 86);
        overlayEl.style.fontSize = Math.max(22, Math.round(baseVw * (cfg.size || 1))) + 'px';
      }}
      const canvas = document.getElementById('asciiCanvas');
      const renderer = new AsciiPortraitAnimator(canvas, {{
        ...animConfig,
        onRevealProgress: (alpha) => {{
          if (Math.abs(overlayGate - alpha) > 0.015) {{
            overlayGate = alpha;
            const baseOp = overlayConfig.position === 'hidden' ? 0 : (overlayConfig.opacity ?? 0.9);
            overlayEl.style.opacity = String(baseOp * alpha);
          }}
        }},
      }});
      renderer.setPortrait(portraitData);
      applyOverlay(overlayConfig);
      window.addEventListener('resize', () => applyOverlay(overlayConfig));

      document.getElementById('fsBtn').addEventListener('click', () => {{
        if (!document.fullscreenElement) {{
          document.documentElement.requestFullscreen().catch(() => {{}});
        }} else {{
          document.exitFullscreen().catch(() => {{}});
        }}
      }});
      document.addEventListener('keydown', (e) => {{
        if (e.key === 'f' || e.key === 'F') {{
          document.getElementById('fsBtn').click();
        }}
      }});
    }})();
  </script>
</body>
</html>
"""
