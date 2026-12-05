# ASCII Portrait Studio

A cinematic Python + HTML5 Canvas ASCII face portrait generator that transforms real photographs into luminous monochrome character artwork on a pure black background.

## Features

- **Real Portrait Conversion**: Preserves facial structure, proportions (monospace aspect-ratio calibrated), hairstyle, glasses, bindi, pose, and fine textures using Pillow grayscale enhancement, edge preservation, and optional border-connected studio backdrop isolation.
- **Multiple Character Sets & Custom Ramps**: Includes Standard (`@#%&*+=-:.`), Detailed (70-level), Minimal, Editorial, Binary, Blocks, and custom ramps.
- **Polarity Modes**: Supports **Terminal Glow** (optimized for pure black background) and **Classic Density** (`@` for darkest areas to `.` for brightest areas).
- **Cinematic Animations**: Gradual face-out radial / luminance / scanline / matrix reveal, soft offscreen phosphor bloom, subtle scanline beam, floating terminal particles, and subtle character shimmer.
- **Editorial Overlay Typography**: Large serif overlay initially displaying `TRINA`, customizable in text, position, size, and opacity.
- **Exports**: Download and save standalone animated `.html`, plain-text `.txt`, and high-resolution `.png` files into `output/`.

## Project Structure

```text
ascii-portrait/
├── main.py
├── image_processor.py
├── ascii_generator.py
├── animation.py
├── requirements.txt
├── README.md
├── templates/
│   └── index.html
├── static/
│   ├── css/
│   │   └── style.css
│   ├── js/
│   │   └── animation.js
│   └── samples/
│       └── default_portrait.jpg
└── output/
```

## Installation & Running (Linux)

```bash
cd ascii-portrait
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python3 main.py
```

Then open `http://127.0.0.1:8000` in your browser.

### Headless CLI Export

```bash
python3 main.py --cli static/samples/default_portrait.jpg --columns 160 --overlay TRINA
```

## Keyboard Shortcuts (Web UI)

- `F` — Toggle Fullscreen
- `C` — Open / Close Studio Controls
- `R` — Replay Character Construction Animation
