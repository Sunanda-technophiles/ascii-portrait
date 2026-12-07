# True-Color ASCII Portrait Studio

A photorealistic Python + HTML5 Canvas ASCII face portrait engine that renders every character in the true RGB color of the source photograph on a pure black background.

## Features

- **True-Color RGB Pixel Sampling**: Resamples the EXIF-corrected RGB photo with `LANCZOS` alongside calibrated luminance and unsharp masking, preserving natural skin tones, hair, eye color, glasses reflections, clothing colors, and colored bindis up to **320 columns**.
- **Color Grading & Modes**: Switch between **True Photo Color**, **Vivid Studio Color**, and **Monochrome Terminal**, with tunable **Color Vibrance / Saturation** (`0.0–2.0`) and **Background Black Threshold** (`0–90`).
- **60 FPS Optical Bloom & Cursor Magicka**: Offscreen 1/4-resolution true-color bloom, radial/rune/scanline reveal animations, palette-sampled stardust motes, and interactive spring-physics cursor lantern illumination.
- **Editorial Typography Overlay**: Large serif overlay initially displaying `LOVE`, customizable in text, position, size, and opacity.
- **Full Export Parity**: Export plain-text `.txt`, self-contained animated true-color `.html`, and 4K optical-bloom `.png` into `output/`.

## Installation & Running (Linux)

```bash
cd "/home/sunanda/picture frame/ascii-portrait"
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python3 main.py
```

Open `http://127.0.0.1:8000` in your browser.

### Headless CLI Export

```bash
python3 main.py --cli static/samples/default_portrait.jpg --columns 220 --color-mode true_color --overlay LOVE
```

## Keyboard Shortcuts (Web UI)

- `F` — Toggle Fullscreen
- `C` — Open / Close Studio Controls
- `R` — Replay Character Construction Animation
