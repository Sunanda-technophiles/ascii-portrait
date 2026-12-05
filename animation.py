"""Fantasy animation modes, reveal choreography, and standalone HTML exporter."""

from __future__ import annotations

import html
import json
import math
from dataclasses import asdict, dataclass
from typing import Dict, List

from ascii_generator import AsciiPortrait


ANIMATION_MODES: Dict[str, str] = {
    "radial_astral": "Radial Astral Pulse",
    "arcane_rune": "Arcane Rune Decode",
    "cursor_magicka": "Interactive Cursor Lantern",
    "stardust_embers": "Floating Stardust & Embers",
    "luminance": "Luminance Build",
    "scanline": "Terminal Sweep",
    "instant": "Instant Reveal",
}


@dataclass
class AnimationSettings:
    """Configuration for browser fantasy ASCII portrait animations."""

    speed: float = 1.0
    animation_mode: str = "radial_astral"
    bloom_intensity: float = 0.85
    scanline: bool = True
    particles: bool = True
    shimmer: bool = True
    cursor_magicka: bool = True

    def normalized(self) -> "AnimationSettings":
        mode = self.animation_mode
        # Support legacy aliases gracefully
        if mode == "radial":
            mode = "radial_astral"
        elif mode == "rain":
            mode = "arcane_rune"
        if mode not in ANIMATION_MODES:
            mode = "radial_astral"

        return AnimationSettings(
            speed=max(0.2, min(3.0, float(self.speed))),
            animation_mode=mode,
            bloom_intensity=max(0.0, min(1.5, float(self.bloom_intensity))),
            scanline=bool(self.scanline),
            particles=bool(self.particles),
            shimmer=bool(self.shimmer),
            cursor_magicka=bool(self.cursor_magicka),
        )

    def to_dict(self) -> dict:
        return asdict(self.normalized())


@dataclass
class OverlaySettings:
    """Configuration for the large editorial typography overlay."""

    text: str = "TRINA"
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


def compute_reveal_delays(portrait: AsciiPortrait, animation_mode: str = "radial_astral") -> List[List[float]]:
    """Compute normalized [0.0 .. 1.0] per-cell reveal timings.

    Timings control only when/how glyphs materialize and never mutate the resting
    facial coordinates, keeping identity, glasses, and bindi 100% faithful.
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
                # Concentric + top-down mystical decode order favoring bright landmarks first.
                dist = math.hypot(x - cx, (y - cy) * 1.15) / max_dist
                d = dist * 0.55 + (1.0 - lum) * 0.28 + jitter * 0.17
            elif animation_mode == "stardust_embers":
                # Bottom-to-top rising ember reveal
                d = (1.0 - y / max(1, rows - 1)) * 0.78 + jitter * 0.22
            else:
                # radial_astral & cursor_magicka: smooth face-center outward reveal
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
    """Create a self-contained pure-black animated HTML export with fantasy LUTs & cursor magicka."""
    anim = anim_settings.normalized()
    overlay = overlay_settings.normalized()
    payload = portrait.to_payload()
    payload["delays"] = compute_reveal_delays(portrait, anim.animation_mode)

    data_json = json.dumps(payload, separators=(",", ":"))
    anim_json = json.dumps(anim.to_dict(), separators=(",", ":"))
    overlay_json = json.dumps(overlay.to_dict(), separators=(",", ":"))
    safe_title = html.escape(overlay.text.strip() or "ASCII Portrait")

    # Subtle typography glow matches the highlight stop of the active fantasy LUT.
    lut = portrait.lut
    hi = lut[235] if len(lut) == 256 else [255, 255, 255]
    glow_rgb = f"rgba({hi[0]}, {hi[1]}, {hi[2]}, 0.35)"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{safe_title} — Fantasy ASCII Portrait</title>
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
      const canvas = document.getElementById('asciiCanvas');
      const renderer = new AsciiPortraitAnimator(canvas, animConfig);
      renderer.setPortrait(portraitData);

      const overlayEl = document.getElementById('overlayTitle');
      function applyOverlay(cfg) {{
        overlayEl.textContent = cfg.text || '';
        overlayEl.className = 'typography-overlay pos-' + (cfg.position || 'bottom');
        overlayEl.style.opacity = cfg.position === 'hidden' ? '0' : String(cfg.opacity ?? 0.9);
        const baseVw = Math.min(window.innerWidth * 0.075, 86);
        overlayEl.style.fontSize = Math.max(22, Math.round(baseVw * (cfg.size || 1))) + 'px';
      }}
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
