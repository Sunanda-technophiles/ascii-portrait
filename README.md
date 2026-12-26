# True-Color ASCII Portrait Studio

A photorealistic Python + HTML5 Canvas ASCII Portrait, ASCII Video, Cosmic Space Visualizer, and Universal Music Studio web application.

## Key Features

- **True-Color ASCII Portrait & Live Video**: Renders uploaded photos and videos (`.mp4`, `.webm`, `.mov`, `.m4v`) in crisp true RGB ASCII with real-time browser playback, audio routing, and `.mp4` / `.png` / `.html` / `.txt` export.
- **Animation Studio & Cosmic Universe**: 60 FPS optical bloom, orbital rings, seasonal atmosphere, interactive Magic Mode cursor spells, and selectable 3D planetary environments (Moon, Earth, Saturn, Deep Space, Galaxy).
- **Universal Music Studio**: Floating luminous Moon disc player paired with quota-free YouTube search, Spotify/SoundCloud embeds, Audius/Internet Archive/Deezer resolution, direct audio streams, and optional YouTube OAuth 2.0 integration.

## Live Demo on GitHub Pages

This project automatically deploys as a static site to **GitHub Pages** via [.github/workflows/pages.yml](.github/workflows/pages.yml) (`https://sunanda-technophiles.github.io/ascii-portrait/`), using [static_pages_shim.js](static/js/static_pages_shim.js) for client-side Photo/Video ASCII rendering, PNG/TXT/HTML export, and CORS-enabled public music search without any external server.

> Note: Server-side `ffmpeg` MP4 transcoding and personal YouTube OAuth account sync are available when running `python3 main.py` locally.

## Local Installation & Running

**System prerequisites:** Python 3.11+ and `ffmpeg` (optional `yt-dlp` for expanded YouTube search).

```bash
cd ascii-portrait
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # Optional: add API / OAuth keys
python3 main.py
```

Open `http://127.0.0.1:8000` in your browser.

### Headless CLI Portrait Export

```bash
python3 main.py --cli static/samples/default_portrait.jpg --columns 220 --color-mode true_color --overlay LOVE
```

## Free Deployment (Render Docker — $0/month)

1. Push this repository cleanly to GitHub (`.env` and `.oauth_tokens*.json` are gitignored).
2. Create a free account at **Render** and select **New → Blueprint** (uses [render.yaml](render.yaml)) or **New → Web Service** (Runtime: **Docker**).
3. Connect this GitHub repo — Render builds the [Dockerfile](Dockerfile) (installing Python, `Pillow`, `Jinja2`, `ffmpeg`, and `yt-dlp`) and listens on `0.0.0.0:$PORT`.
4. *(Optional)* Add `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, or `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` (`https://<your-app>.onrender.com/api/youtube/oauth/callback`) under **Environment** in Render.

> **Free-tier note:** Render's `$0` Hobby instance uses 512 MB RAM / 0.1 CPU and sleeps after 15 minutes of inactivity (~50–60s cold start on wake). Live ASCII video playback runs smoothly in the visitor's browser, while server-side `ffmpeg` MP4 exports run slower under free CPU limits.

## Keyboard Shortcuts (Web UI)

- `F` — Toggle Fullscreen
- `C` — Open / Close Studio Controls
- `R` — Replay Character Construction Animation
