/**
 * Guided 4-Step Workflow, Smart Tooltips, First-Time Onboarding,
 * Upload/Render Progress & Settings Undo/Redo Controller.
 *
 * Connects 100% directly to existing AsciiPortraitStudio DOM controls & engines.
 */
(function (global) {
  "use strict";

  const ONBOARD_KEY = "ascii_studio_onboarded_v1";

  const ONBOARD_STEPS = [
    {
      title: "Choose Your Media Source",
      body: "Start by uploading a photo, dropping a video with sound, opening your live webcam, or switching to a sample portrait in Step 1.",
      actionLabel: "Go to Step 1",
      step: 1,
    },
    {
      title: "Generate & Compare ASCII Art",
      body: "In Step 2, inspect your original photo side by side with the live ASCII output while tuning Black & White, Full Colour, density, and contrast.",
      actionLabel: "Preview Step 2",
      step: 2,
    },
    {
      title: "Customize With Visual Presets",
      body: "Pick Classic, Cinema, Astral, or Cyber presets in Step 3, choose a Galaxy or planetary backdrop, add typography, or open Advanced Studio.",
      actionLabel: "Preview Step 3",
      step: 3,
    },
    {
      title: "Export Your Finished Artwork",
      body: "Download crisp PNG images, standalone HTML, plain TXT character art, or server-muxed MP4 video (when running locally with ffmpeg).",
      actionLabel: "Preview Step 4",
      step: 4,
    },
  ];

  function initGuidedStudio(bridge) {
    if (!bridge) return;

    const guidedOverlay = document.getElementById("guidedOverlay");
    const stepButtons = [...document.querySelectorAll(".gw-step-pill[data-gw-step]")];
    const stepPanels = [...document.querySelectorAll(".gw-step-panel[data-gw-panel]")];
    const backBtn = document.getElementById("gwBackBtn");
    const nextBtn = document.getElementById("gwNextBtn");
    const undoBtn = document.getElementById("gwUndoBtn");
    const redoBtn = document.getElementById("gwRedoBtn");
    const resetSettingsBtn = document.getElementById("gwResetSettingsBtn");
    const viewCanvasBtn = document.getElementById("gwViewCanvasBtn");
    const openAdvancedBtn = document.getElementById("gwOpenAdvancedBtn");
    const replayTourBtn = document.getElementById("gwReplayTourBtn");

    // Step 1 Source UI
    const gwUploadImgBtn = document.getElementById("gwUploadImgBtn");
    const gwUploadVidBtn = document.getElementById("gwUploadVidBtn");
    const gwUseCamBtn = document.getElementById("gwUseCamBtn");
    const gwTryDemoBtn = document.getElementById("gwTryDemoBtn");
    const gwReplaceConfirm = document.getElementById("gwReplaceConfirm");
    const gwReplaceName = document.getElementById("gwReplaceName");
    const gwReplaceYesBtn = document.getElementById("gwReplaceYesBtn");
    const gwReplaceNoBtn = document.getElementById("gwReplaceNoBtn");
    const gwOrigThumbImg = document.getElementById("gwOrigThumbImg");
    const gwSourceBadge = document.getElementById("gwSourceBadge");
    const gwSourceTitle = document.getElementById("gwSourceTitle");
    const gwSourceMeta = document.getElementById("gwSourceMeta");
    const gwEmptyNotice = document.getElementById("gwEmptyNotice");
    const gwProgressWrap = document.getElementById("gwProgressWrap");
    const gwProgressBar = document.getElementById("gwProgressBar");
    const gwProgressText = document.getElementById("gwProgressText");

    // Step 2 Generate Controls & Side-by-Side Comparison
    const gwBwBtn = document.getElementById("gwBwBtn");
    const gwColorBtn = document.getElementById("gwColorBtn");
    const gwDensityInput = document.getElementById("gwDensityInput");
    const gwDensityVal = document.getElementById("gwDensityVal");
    const gwBrightnessInput = document.getElementById("gwBrightnessInput");
    const gwBrightnessVal = document.getElementById("gwBrightnessVal");
    const gwContrastInput = document.getElementById("gwContrastInput");
    const gwContrastVal = document.getElementById("gwContrastVal");
    const gwQualitySelect = document.getElementById("gwQualitySelect");
    const gwRenderSpinner = document.getElementById("gwRenderSpinner");
    const gwCompareOrigCanvas = document.getElementById("gwCompareOrigCanvas");
    const gwCompareAsciiCanvas = document.getElementById("gwCompareAsciiCanvas");
    const gwCompareMeta = document.getElementById("gwCompareMeta");

    // Step 3 Customize
    const gwPresetCards = [...document.querySelectorAll(".gw-preset-card[data-gw-preset]")];
    const gwEnvSelect = document.getElementById("gwEnvSelect");
    const gwOverlayWordInput = document.getElementById("gwOverlayWordInput");
    const gwBloomInput = document.getElementById("gwBloomInput");
    const gwBloomVal = document.getElementById("gwBloomVal");
    const gwMagicToggle = document.getElementById("gwMagicToggle");
    const gwCustomizePreviewCanvas = document.getElementById("gwCustomizePreviewCanvas");

    // Step 4 Export
    const gwExportPngBtn = document.getElementById("gwExportPngBtn");
    const gwExportVideoBtn = document.getElementById("gwExportVideoBtn");
    const gwExportHtmlBtn = document.getElementById("gwExportHtmlBtn");
    const gwExportTxtBtn = document.getElementById("gwExportTxtBtn");
    const gwExportPrereqHint = document.getElementById("gwExportPrereqHint");
    const gwExportPreviewCanvas = document.getElementById("gwExportPreviewCanvas");
    const gwExportSummary = document.getElementById("gwExportSummary");
    const gwExportProgress = document.getElementById("gwExportProgress");

    // Onboarding elements
    const onboardOverlay = document.getElementById("onboardingOverlay");
    const onboardStepBadge = document.getElementById("onboardStepBadge");
    const onboardTitle = document.getElementById("onboardTitle");
    const onboardBody = document.getElementById("onboardBody");
    const onboardDots = document.getElementById("onboardDots");
    const onboardSkipBtn = document.getElementById("onboardSkipBtn");
    const onboardBackBtn = document.getElementById("onboardBackBtn");
    const onboardNextBtn = document.getElementById("onboardNextBtn");

    // Tooltip popover
    const tooltipPopover = document.getElementById("smartTooltipPopover");

    let currentStep = 1;
    let activePreset = "";
    let serverSupportsMp4 = false;
    let isStaticHost = Boolean(global.__ASCII_STATIC_PAGES__);
    let customMediaLoaded = false;
    let sourceInfo = {
      kind: "demo", // demo | image | video | camera
      name: "Default Portrait (Demo)",
      meta: "180 × 168 · Sample Artwork",
      previewUrl: "static/samples/default_portrait.jpg",
    };

    // Undo / Redo Snapshot Stack
    const undoStack = [];
    const redoStack = [];
    let isRestoringHistory = false;
    let lastCommittedHash = "";

    function captureSnapshot() {
      const snap = bridge.getSettingsSnapshot();
      snap.preset = activePreset;
      return snap;
    }

    function syncUndoRedoButtons() {
      const canUndo = undoStack.length > 1;
      const canRedo = redoStack.length > 0;
      const dUndo = document.getElementById("drawerUndoBtn");
      const dRedo = document.getElementById("drawerRedoBtn");
      if (undoBtn) {
        undoBtn.disabled = !canUndo;
        undoBtn.title = canUndo ? "Undo last setting change (Ctrl+Z)" : "Nothing to undo yet";
      }
      if (redoBtn) {
        redoBtn.disabled = !canRedo;
        redoBtn.title = canRedo ? "Redo setting change (Ctrl+Y)" : "Nothing to redo";
      }
      if (dUndo) dUndo.disabled = !canUndo;
      if (dRedo) dRedo.disabled = !canRedo;
    }

    function recordHistoryCheckpoint() {
      if (isRestoringHistory) return;
      const snap = captureSnapshot();
      const hash = JSON.stringify(snap);
      if (hash === lastCommittedHash) return;
      lastCommittedHash = hash;
      undoStack.push(snap);
      if (undoStack.length > 30) undoStack.shift();
      redoStack.length = 0;
      syncUndoRedoButtons();
    }

    let historyTimer = null;
    function scheduleHistoryCheckpoint() {
      if (isRestoringHistory) return;
      clearTimeout(historyTimer);
      historyTimer = setTimeout(recordHistoryCheckpoint, 260);
    }

    async function applySnapshot(snap) {
      if (!snap) return;
      isRestoringHistory = true;
      try {
        activePreset = snap.preset || "";
        await bridge.applySettingsSnapshot(snap);
        lastCommittedHash = JSON.stringify(snap);
        syncGuidedControls();
      } finally {
        isRestoringHistory = false;
        syncUndoRedoButtons();
      }
    }

    async function undo() {
      if (undoStack.length <= 1) return;
      const current = undoStack.pop();
      redoStack.push(current);
      const prev = undoStack[undoStack.length - 1];
      await applySnapshot(prev);
      bridge.showToast("Undid last setting change");
    }

    async function redo() {
      if (redoStack.length === 0) return;
      const next = redoStack.pop();
      undoStack.push(next);
      await applySnapshot(next);
      bridge.showToast("Redid setting change");
    }

    // Check backend capabilities cleanly (/healthz exposes ffmpeg & host mode)
    fetch("/healthz", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : {}))
      .then((d) => {
        isStaticHost = Boolean(
          global.__ASCII_STATIC_PAGES__ || (d && (d.static_host || d.mode === "static_pages"))
        );
        serverSupportsMp4 = Boolean(d && d.ffmpeg && !isStaticHost);
        syncExportButtons();
      })
      .catch(() => {
        serverSupportsMp4 = false;
        syncExportButtons();
      });

    function setProgress(visible, pct = 0, text = "") {
      if (!gwProgressWrap) return;
      gwProgressWrap.classList.toggle("visible", Boolean(visible));
      if (gwProgressBar) gwProgressBar.style.width = `${Math.max(6, Math.min(100, pct))}%`;
      if (gwProgressText && text) gwProgressText.textContent = text;
    }

    function setRenderingBusy(busy) {
      if (gwRenderSpinner) gwRenderSpinner.classList.toggle("visible", Boolean(busy));
    }

    function setSourceState(info) {
      sourceInfo = { ...sourceInfo, ...info };
      customMediaLoaded = sourceInfo.kind !== "demo";
      if (gwReplaceConfirm) gwReplaceConfirm.classList.remove("visible");
      if (gwOrigThumbImg && sourceInfo.previewUrl && sourceInfo.kind !== "video" && sourceInfo.kind !== "camera") {
        gwOrigThumbImg.src = sourceInfo.previewUrl;
        gwOrigThumbImg.style.display = "block";
      } else if (gwOrigThumbImg && (sourceInfo.kind === "video" || sourceInfo.kind === "camera")) {
        gwOrigThumbImg.style.display = "none";
      }
      if (gwSourceBadge) {
        gwSourceBadge.textContent =
          sourceInfo.kind === "camera"
            ? "LIVE CAMERA"
            : sourceInfo.kind === "video"
            ? "VIDEO + AUDIO"
            : sourceInfo.kind === "image"
            ? "UPLOADED IMAGE"
            : "DEMO PORTRAIT";
      }
      if (gwSourceTitle) gwSourceTitle.textContent = sourceInfo.name;
      if (gwSourceMeta) gwSourceMeta.textContent = sourceInfo.meta;
      if (gwEmptyNotice) {
        gwEmptyNotice.style.display = customMediaLoaded ? "none" : "block";
      }
      syncExportButtons();
    }

    function syncGuidedControls() {
      const snap = bridge.getSettingsSnapshot();
      const isMono = snap.colorMode === "monochrome";
      if (gwBwBtn) gwBwBtn.classList.toggle("active", isMono);
      if (gwColorBtn) gwColorBtn.classList.toggle("active", !isMono);

      if (gwDensityInput && document.activeElement !== gwDensityInput) {
        gwDensityInput.value = String(snap.columns);
      }
      if (gwDensityVal) gwDensityVal.textContent = `${snap.columns} cols`;

      if (gwBrightnessInput && document.activeElement !== gwBrightnessInput) {
        gwBrightnessInput.value = String(snap.brightness);
      }
      if (gwBrightnessVal) gwBrightnessVal.textContent = Number(snap.brightness).toFixed(2);

      if (gwContrastInput && document.activeElement !== gwContrastInput) {
        gwContrastInput.value = String(snap.contrast);
      }
      if (gwContrastVal) gwContrastVal.textContent = Number(snap.contrast).toFixed(2);

      if (gwQualitySelect) {
        const sh = Number(snap.sharpness);
        if (snap.colorMode === "true_color_vivid" || sh >= 1.75) gwQualitySelect.value = "ultra";
        else if (sh >= 1.2) gwQualitySelect.value = "sharp";
        else gwQualitySelect.value = "standard";
      }

      if (gwEnvSelect) gwEnvSelect.value = snap.cosmicEnv || "galaxy";
      if (gwOverlayWordInput && document.activeElement !== gwOverlayWordInput) {
        gwOverlayWordInput.value = snap.overlayText;
      }
      if (gwBloomInput && document.activeElement !== gwBloomInput) {
        gwBloomInput.value = String(snap.bloom);
      }
      if (gwBloomVal) gwBloomVal.textContent = Number(snap.bloom).toFixed(2);
      if (gwMagicToggle) gwMagicToggle.checked = Boolean(bridge.isMagicActive());

      gwPresetCards.forEach((card) => {
        card.classList.toggle("active", card.getAttribute("data-gw-preset") === activePreset);
      });

      const vState = bridge.getVideoState();
      if (gwUseCamBtn) {
        const isCam = Boolean(vState && vState.active && vState.isLiveStream);
        gwUseCamBtn.textContent = isCam ? "Stop Camera" : "Use Camera";
        gwUseCamBtn.classList.toggle("active", isCam);
      }
      if (gwCompareMeta) {
        gwCompareMeta.textContent = bridge.getGridMetaText();
      }
      if (gwExportSummary) {
        gwExportSummary.textContent = `${bridge.getGridMetaText()} · ${isMono ? "Black & White" : "Full Colour"}`;
      }
      syncExportButtons();
    }

    function syncExportButtons() {
      const vState = bridge.getVideoState();
      const hasVideoClip = Boolean(vState && vState.active && !vState.isLiveStream);
      const isLiveCam = Boolean(vState && vState.active && vState.isLiveStream);
      const isPortrait = !vState || !vState.active;

      if (gwExportPngBtn) {
        gwExportPngBtn.disabled = isLiveCam;
        gwExportPngBtn.title = isLiveCam ? "Click Capture Photo in the camera bar first to export a PNG" : "Download high-resolution PNG artwork";
      }
      if (gwExportTxtBtn) {
        gwExportTxtBtn.disabled = !isPortrait;
        gwExportTxtBtn.title = isPortrait ? "Download plain ASCII character text file" : "TXT export requires a photo or captured camera portrait";
      }
      if (gwExportHtmlBtn) {
        gwExportHtmlBtn.disabled = !isPortrait;
        gwExportHtmlBtn.title = isPortrait ? "Download standalone color ASCII HTML file" : "HTML export requires a photo or captured camera portrait";
      }

      if (gwExportVideoBtn) {
        gwExportVideoBtn.style.display = "";
        const titleEl = gwExportVideoBtn.querySelector("strong");
        const descEl = gwExportVideoBtn.querySelector("span");
        if (!serverSupportsMp4) {
          gwExportVideoBtn.disabled = true;
          gwExportVideoBtn.classList.add("is-unavailable");
          if (titleEl) titleEl.textContent = "Export MP4 (Unavailable)";
          if (descEl) {
            descEl.textContent = isStaticHost
              ? "Requires local Python backend — run python3 main.py with ffmpeg"
              : "Requires ffmpeg installed locally with python3 main.py";
          }
          gwExportVideoBtn.title = isStaticHost
            ? "MP4 export requires the local Python backend (run: python3 main.py)"
            : "Install ffmpeg and restart python3 main.py to unlock MP4 export";
        } else {
          gwExportVideoBtn.classList.remove("is-unavailable");
          gwExportVideoBtn.disabled = !hasVideoClip;
          if (titleEl) titleEl.textContent = "Export MP4";
          if (descEl) descEl.textContent = "Animated ASCII video with audio track";
          gwExportVideoBtn.title = hasVideoClip
            ? "Render and download MP4 ASCII video with audio"
            : "Upload a video clip in Step 1 first to unlock MP4 export";
        }
      }

      if (gwExportPrereqHint) {
        if (isLiveCam) {
          gwExportPrereqHint.textContent = "Live Camera is running — click Capture Photo to freeze it into an exportable portrait.";
        } else if (!serverSupportsMp4) {
          const baseHint = isStaticHost
            ? "GitHub Pages Static Mode: PNG, animated HTML, and TXT exports work in your browser. MP4 video encoding and personal YouTube OAuth require running the local Python backend: clone the repo, install requirements + ffmpeg, and run `python3 main.py` (then open http://127.0.0.1:8000)."
            : "Local Python server detected without ffmpeg: PNG, HTML, and TXT exports work now. Install ffmpeg and restart `python3 main.py` to unlock MP4 video export.";
          gwExportPrereqHint.textContent = hasVideoClip
            ? `Video active — Download PNG captures the current ASCII frame. ${baseHint}`
            : baseHint;
        } else if (hasVideoClip) {
          gwExportPrereqHint.textContent =
            "Video active — Export MP4 renders the animated ASCII video with audio; Download PNG saves the current frame.";
        } else {
          gwExportPrereqHint.textContent = "All portrait exports ready. Upload a video in Step 1 to also unlock MP4 export.";
        }
      }
    }

    function setStep(stepNum) {
      const target = Math.max(1, Math.min(4, Number(stepNum) || 1));
      currentStep = target;
      stepButtons.forEach((b) => {
        const n = Number(b.getAttribute("data-gw-step"));
        b.classList.toggle("active", n === target);
        b.classList.toggle("done", n < target);
        b.setAttribute("aria-selected", String(n === target));
      });
      stepPanels.forEach((p) => {
        const n = Number(p.getAttribute("data-gw-panel"));
        p.classList.toggle("active", n === target);
      });
      if (backBtn) backBtn.disabled = target === 1;
      if (nextBtn) {
        nextBtn.textContent = target === 4 ? "Open Full Canvas" : "Continue →";
      }
      syncGuidedControls();
    }

    // Blit cropped live ASCII + original media previews smoothly when Guided Create is open
    function blitCroppedAscii(targetCanvas) {
      if (!targetCanvas) return;
      const src = bridge.getAsciiCanvas();
      if (!src || src.width <= 0 || src.height <= 0) return;
      const ctx = targetCanvas.getContext("2d");
      const box = targetCanvas.parentElement;
      const cw = Math.max(200, box ? box.clientWidth : 380);
      const ch = Math.max(200, box ? box.clientHeight : 340);
      if (targetCanvas.width !== cw || targetCanvas.height !== ch) {
        targetCanvas.width = cw;
        targetCanvas.height = ch;
      }
      ctx.fillStyle = "#040712";
      ctx.fillRect(0, 0, cw, ch);

      const dims = bridge.getGridDims();
      const aspect = (dims.cols * 0.62) / Math.max(1, dims.rows);
      let sw = src.height * aspect;
      let sh = src.height;
      if (sw > src.width) {
        sw = src.width;
        sh = src.width / Math.max(0.1, aspect);
      }
      sw = Math.min(src.width, sw + 20);
      sh = Math.min(src.height, sh + 20);
      const sx = Math.max(0, (src.width - sw) * 0.5);
      const sy = Math.max(0, (src.height - sh) * 0.5);

      const scale = Math.min(cw / Math.max(1, sw), ch / Math.max(1, sh));
      const dw = sw * scale;
      const dh = sh * scale;
      ctx.drawImage(src, sx, sy, sw, sh, (cw - dw) * 0.5, (ch - dh) * 0.5, dw, dh);
    }

    function blitOriginalMedia(targetCanvas) {
      if (!targetCanvas) return;
      const ctx = targetCanvas.getContext("2d");
      const box = targetCanvas.parentElement;
      const cw = Math.max(200, box ? box.clientWidth : 380);
      const ch = Math.max(200, box ? box.clientHeight : 340);
      if (targetCanvas.width !== cw || targetCanvas.height !== ch) {
        targetCanvas.width = cw;
        targetCanvas.height = ch;
      }
      ctx.fillStyle = "#040712";
      ctx.fillRect(0, 0, cw, ch);

      const vState = bridge.getVideoState();
      const vidEl = bridge.getVideoElement();
      if (vState && vState.active && vidEl && vidEl.readyState >= 2) {
        const vw = vidEl.videoWidth || 640;
        const vh = vidEl.videoHeight || 480;
        const scale = Math.min(cw / vw, ch / vh);
        const dw = vw * scale;
        const dh = vh * scale;
        ctx.save();
        if (vState.isLiveStream && vState.mirror) {
          ctx.translate(cw, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(vidEl, (cw - dw) * 0.5, (ch - dh) * 0.5, dw, dh);
        ctx.restore();
        return;
      }
      if (gwOrigThumbImg && gwOrigThumbImg.complete && gwOrigThumbImg.naturalWidth > 0) {
        const iw = gwOrigThumbImg.naturalWidth;
        const ih = gwOrigThumbImg.naturalHeight;
        const scale = Math.min(cw / iw, ch / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        ctx.drawImage(gwOrigThumbImg, (cw - dw) * 0.5, (ch - dh) * 0.5, dw, dh);
      }
    }

    function renderGuidedPreviewLoop() {
      if (document.body.classList.contains("view-create") && !document.body.classList.contains("canvas-inspect")) {
        if (currentStep === 2) {
          blitOriginalMedia(gwCompareOrigCanvas);
          blitCroppedAscii(gwCompareAsciiCanvas);
        } else if (currentStep === 3) {
          blitCroppedAscii(gwCustomizePreviewCanvas);
        } else if (currentStep === 4) {
          blitCroppedAscii(gwExportPreviewCanvas);
        }
      }
      requestAnimationFrame(renderGuidedPreviewLoop);
    }
    requestAnimationFrame(renderGuidedPreviewLoop);

    // Step navigation wiring
    stepButtons.forEach((b) => {
      b.addEventListener("click", () => setStep(Number(b.getAttribute("data-gw-step"))));
    });
    if (backBtn) backBtn.addEventListener("click", () => setStep(currentStep - 1));
    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        if (currentStep < 4) setStep(currentStep + 1);
        else {
          document.body.classList.add("canvas-inspect");
          bridge.showToast("Viewing full artwork stage — press Create anytime to reopen workflow");
        }
      });
    }
    if (viewCanvasBtn) {
      viewCanvasBtn.addEventListener("click", () => {
        const inspecting = document.body.classList.toggle("canvas-inspect");
        viewCanvasBtn.textContent = inspecting ? "Show Guided Steps" : "Full Canvas View";
      });
    }
    if (openAdvancedBtn) {
      openAdvancedBtn.addEventListener("click", () => bridge.openAdvancedStudio());
    }
    if (undoBtn) undoBtn.addEventListener("click", undo);
    if (redoBtn) redoBtn.addEventListener("click", redo);

    if (resetSettingsBtn) {
      resetSettingsBtn.addEventListener("click", async () => {
        activePreset = "";
        await bridge.resetSettingsPreserveMedia();
        syncGuidedControls();
        recordHistoryCheckpoint();
        bridge.showToast("Settings reset cleanly (uploaded media preserved)");
      });
    }

    // Step 1 real action bindings + accidental media-loss protection
    if (gwUploadImgBtn) gwUploadImgBtn.addEventListener("click", () => bridge.openPhotoPicker());
    if (gwUploadVidBtn) gwUploadVidBtn.addEventListener("click", () => bridge.openVideoPicker());
    if (gwUseCamBtn) gwUseCamBtn.addEventListener("click", () => bridge.toggleCamera());

    if (gwTryDemoBtn) {
      gwTryDemoBtn.addEventListener("click", async () => {
        if (customMediaLoaded && gwReplaceConfirm) {
          if (gwReplaceName) gwReplaceName.textContent = sourceInfo.name;
          gwReplaceConfirm.classList.add("visible");
          return;
        }
        await bridge.cycleDemoMedia();
        setStep(2);
      });
    }
    if (gwReplaceYesBtn) {
      gwReplaceYesBtn.addEventListener("click", async () => {
        if (gwReplaceConfirm) gwReplaceConfirm.classList.remove("visible");
        await bridge.cycleDemoMedia();
        setStep(2);
      });
    }
    if (gwReplaceNoBtn) {
      gwReplaceNoBtn.addEventListener("click", () => {
        if (gwReplaceConfirm) gwReplaceConfirm.classList.remove("visible");
      });
    }

    // Step 2 real generation bindings
    if (gwBwBtn) {
      gwBwBtn.addEventListener("click", async () => {
        await bridge.setColorMode("monochrome");
        syncGuidedControls();
        recordHistoryCheckpoint();
      });
    }
    if (gwColorBtn) {
      gwColorBtn.addEventListener("click", async () => {
        await bridge.setColorMode("true_color");
        syncGuidedControls();
        recordHistoryCheckpoint();
      });
    }
    if (gwDensityInput) {
      gwDensityInput.addEventListener("input", () => {
        if (gwDensityVal) gwDensityVal.textContent = `${gwDensityInput.value} cols`;
        bridge.setNumericControl("density", parseFloat(gwDensityInput.value));
        scheduleHistoryCheckpoint();
      });
    }
    if (gwBrightnessInput) {
      gwBrightnessInput.addEventListener("input", () => {
        if (gwBrightnessVal) gwBrightnessVal.textContent = parseFloat(gwBrightnessInput.value).toFixed(2);
        bridge.setNumericControl("brightness", parseFloat(gwBrightnessInput.value));
        scheduleHistoryCheckpoint();
      });
    }
    if (gwContrastInput) {
      gwContrastInput.addEventListener("input", () => {
        if (gwContrastVal) gwContrastVal.textContent = parseFloat(gwContrastInput.value).toFixed(2);
        bridge.setNumericControl("contrast", parseFloat(gwContrastInput.value));
        scheduleHistoryCheckpoint();
      });
    }
    if (gwQualitySelect) {
      gwQualitySelect.addEventListener("change", async () => {
        const q = gwQualitySelect.value;
        const curMode = bridge.getSettingsSnapshot().colorMode;
        if (q === "standard") {
          bridge.setNumericControl("sharpness", 0.9);
          if (curMode !== "monochrome") await bridge.setColorMode("true_color");
        } else if (q === "sharp") {
          bridge.setNumericControl("sharpness", 1.35);
          if (curMode !== "monochrome") await bridge.setColorMode("true_color");
        } else if (q === "ultra") {
          bridge.setNumericControl("sharpness", 1.85);
          if (curMode !== "monochrome") await bridge.setColorMode("true_color_vivid");
        }
        syncGuidedControls();
        recordHistoryCheckpoint();
      });
    }

    // Step 3 preset cards & environment customization
    gwPresetCards.forEach((card) => {
      card.addEventListener("click", () => {
        const name = card.getAttribute("data-gw-preset");
        activePreset = name;
        bridge.applyPreset(name);
        syncGuidedControls();
        recordHistoryCheckpoint();
      });
    });
    if (gwEnvSelect) {
      gwEnvSelect.addEventListener("change", () => {
        bridge.setCosmicEnv(gwEnvSelect.value);
        syncGuidedControls();
        recordHistoryCheckpoint();
      });
    }
    if (gwOverlayWordInput) {
      gwOverlayWordInput.addEventListener("input", () => {
        bridge.setOverlayText(gwOverlayWordInput.value);
        scheduleHistoryCheckpoint();
      });
    }
    if (gwBloomInput) {
      gwBloomInput.addEventListener("input", () => {
        if (gwBloomVal) gwBloomVal.textContent = parseFloat(gwBloomInput.value).toFixed(2);
        bridge.setNumericControl("bloom", parseFloat(gwBloomInput.value));
        scheduleHistoryCheckpoint();
      });
    }
    if (gwMagicToggle) {
      gwMagicToggle.addEventListener("change", () => {
        bridge.setMagicActive(gwMagicToggle.checked);
      });
    }

    // Step 4 real exports
    async function runExportWithFeedback(btn, label, fn) {
      if (!btn || btn.disabled) return;
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Preparing…";
      if (gwExportProgress) gwExportProgress.textContent = `Working on ${label}…`;
      try {
        await fn();
        if (gwExportProgress) gwExportProgress.textContent = `Completed: ${label}`;
      } catch (err) {
        if (gwExportProgress) gwExportProgress.textContent = err && err.message ? err.message : "Export failed";
      } finally {
        btn.textContent = orig;
        syncExportButtons();
      }
    }

    if (gwExportPngBtn) {
      gwExportPngBtn.addEventListener("click", () => runExportWithFeedback(gwExportPngBtn, "Download PNG", () => bridge.exportPng()));
    }
    if (gwExportVideoBtn) {
      gwExportVideoBtn.addEventListener("click", () => {
        if (!serverSupportsMp4) {
          bridge.showToast(
            isStaticHost
              ? "MP4 export requires local backend (run: python3 main.py)"
              : "Install ffmpeg and restart python3 main.py to unlock MP4 export"
          );
          return;
        }
        runExportWithFeedback(gwExportVideoBtn, "Export MP4", () => bridge.exportMp4());
      });
    }
    if (gwExportTxtBtn) {
      gwExportTxtBtn.addEventListener("click", () => runExportWithFeedback(gwExportTxtBtn, "Export TXT", () => bridge.exportTxt()));
    }
    if (gwExportHtmlBtn) {
      gwExportHtmlBtn.addEventListener("click", () => runExportWithFeedback(gwExportHtmlBtn, "Export HTML", () => bridge.exportHtml()));
    }

    // Keyboard Undo / Redo
    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))) {
        e.preventDefault();
        redo();
      }
    });

    // Smart Tooltips (? icons on hover/focus/click, viewport clamped)
    let activeTipBtn = null;
    let pinnedTipBtn = null;
    function showTooltipFor(btn) {
      if (!tooltipPopover || !btn) return;
      const text = btn.getAttribute("data-tip") || "";
      if (!text) return;
      activeTipBtn = btn;
      tooltipPopover.textContent = text;
      tooltipPopover.classList.add("visible");
      tooltipPopover.setAttribute("aria-hidden", "false");
      const rect = btn.getBoundingClientRect();
      const pw = Math.min(260, window.innerWidth - 24);
      tooltipPopover.style.maxWidth = `${pw}px`;
      const tipRect = tooltipPopover.getBoundingClientRect();
      let left = rect.left + rect.width * 0.5 - tipRect.width * 0.5;
      left = Math.max(12, Math.min(window.innerWidth - tipRect.width - 12, left));
      let top = rect.top - tipRect.height - 10;
      if (top < 12) top = rect.bottom + 10;
      tooltipPopover.style.left = `${Math.round(left)}px`;
      tooltipPopover.style.top = `${Math.round(top)}px`;
    }

    function hideTooltip(force = false) {
      if (!tooltipPopover) return;
      if (!force && pinnedTipBtn) return;
      activeTipBtn = null;
      if (force) pinnedTipBtn = null;
      tooltipPopover.classList.remove("visible");
      tooltipPopover.setAttribute("aria-hidden", "true");
    }

    document.addEventListener("mouseover", (e) => {
      const btn = e.target && e.target.closest && e.target.closest(".help-tip-btn");
      if (btn && !pinnedTipBtn) showTooltipFor(btn);
    });
    document.addEventListener("mouseout", (e) => {
      const btn = e.target && e.target.closest && e.target.closest(".help-tip-btn");
      if (btn && activeTipBtn === btn && pinnedTipBtn !== btn) hideTooltip();
    });
    document.addEventListener("focusin", (e) => {
      const btn = e.target && e.target.closest && e.target.closest(".help-tip-btn");
      if (btn && !pinnedTipBtn) showTooltipFor(btn);
    });
    document.addEventListener("focusout", (e) => {
      const btn = e.target && e.target.closest && e.target.closest(".help-tip-btn");
      if (btn && activeTipBtn === btn && pinnedTipBtn !== btn) hideTooltip();
    });
    document.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest && e.target.closest(".help-tip-btn");
      if (btn) {
        e.stopPropagation();
        if (pinnedTipBtn === btn) {
          hideTooltip(true);
        } else {
          pinnedTipBtn = btn;
          showTooltipFor(btn);
        }
      } else if (activeTipBtn || pinnedTipBtn) {
        hideTooltip(true);
      }
    });

    // Optional First-Time Onboarding Walkthrough
    let onboardIdx = 0;
    function renderOnboardingStep() {
      if (!onboardOverlay) return;
      const item = ONBOARD_STEPS[onboardIdx] || ONBOARD_STEPS[0];
      if (onboardStepBadge) onboardStepBadge.textContent = `${onboardIdx + 1} of ${ONBOARD_STEPS.length}`;
      if (onboardTitle) onboardTitle.textContent = item.title;
      if (onboardBody) onboardBody.textContent = item.body;
      if (onboardBackBtn) onboardBackBtn.disabled = onboardIdx === 0;
      if (onboardNextBtn) {
        onboardNextBtn.textContent = onboardIdx === ONBOARD_STEPS.length - 1 ? "Get Started" : "Next";
      }
      if (onboardDots) {
        onboardDots.innerHTML = ONBOARD_STEPS.map(
          (_, idx) => `<span class="onboard-dot ${idx === onboardIdx ? "active" : ""}"></span>`
        ).join("");
      }
    }

    function closeOnboarding(startGuided = false) {
      if (!onboardOverlay) return;
      onboardOverlay.classList.remove("open");
      onboardOverlay.setAttribute("aria-hidden", "true");
      try {
        localStorage.setItem(ONBOARD_KEY, "1");
      } catch (_) {}
      if (startGuided) {
        bridge.openCreateWorkflow(1);
      }
    }

    function openOnboarding(idx = 0) {
      if (!onboardOverlay) return;
      onboardIdx = idx;
      renderOnboardingStep();
      onboardOverlay.classList.add("open");
      onboardOverlay.setAttribute("aria-hidden", "false");
    }

    if (onboardSkipBtn) onboardSkipBtn.addEventListener("click", () => closeOnboarding(false));
    if (onboardBackBtn) {
      onboardBackBtn.addEventListener("click", () => {
        if (onboardIdx > 0) {
          onboardIdx -= 1;
          renderOnboardingStep();
        }
      });
    }
    if (onboardNextBtn) {
      onboardNextBtn.addEventListener("click", () => {
        if (onboardIdx < ONBOARD_STEPS.length - 1) {
          onboardIdx += 1;
          renderOnboardingStep();
        } else {
          closeOnboarding(true);
        }
      });
    }
    if (replayTourBtn) replayTourBtn.addEventListener("click", () => openOnboarding(0));

    // Seed initial undo checkpoint and show first-time walkthrough once per browser
    syncGuidedControls();
    recordHistoryCheckpoint();
    try {
      if (!localStorage.getItem(ONBOARD_KEY)) {
        setTimeout(() => openOnboarding(0), 650);
      }
    } catch (_) {}

    return {
      setStep,
      setProgress,
      setRenderingBusy,
      setSourceState,
      syncGuidedControls,
      recordHistoryCheckpoint,
      openOnboarding,
      closeOnboarding,
      undo,
      redo,
    };
  }

  global.initGuidedStudio = initGuidedStudio;
})(window);
