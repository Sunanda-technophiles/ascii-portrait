/**
 * Single-Source Studio Workspace Controller
 *
 * Manages:
 *  - Single Editor Toolbar (Undo / Redo / Reset + Ctrl+Z / Ctrl+Y)
 *  - Single Source Section state (active media status + conditional Try Demo)
 *  - Quick Rendering Quality & Magic Light Effect synchronization
 *  - Lightweight Side-by-Side Original vs ASCII Comparison modal
 *  - Smart Tooltips & Optional First-Time Onboarding Walkthrough
 */
(function (global) {
  "use strict";

  const ONBOARD_KEY = "ascii_studio_onboarded_v1";

  const ONBOARD_STEPS = [
    {
      title: "Choose Your Media Source",
      body: "Open Controls and use the Source section to upload a photo, drop a video with sound, enable your live camera, or try the demo portrait.",
    },
    {
      title: "Tune Visuals & Compare Live",
      body: "Switch between Quick Create and Advanced Studio in the Controls panel. Adjust Black & White, Full Colour, density, contrast, or open Side-by-Side Compare.",
    },
    {
      title: "Customize Atmosphere & Typography",
      body: "Pick Classic, Cinema, Astral, or Cyber presets, switch Galaxy/Saturn/Earth/Moon scenes, trigger Magic light effects, and style typography.",
    },
    {
      title: "Export From One Studio Section",
      body: "Scroll to Export Studio inside Controls to download PNG images, interactive HTML, TXT grids, or MP4 video (when running python3 main.py locally with ffmpeg).",
    },
  ];

  function initGuidedStudio(bridge) {
    if (!bridge) return;

    // Single Editor Toolbar controls
    const undoBtn = document.getElementById("drawerUndoBtn");
    const redoBtn = document.getElementById("drawerRedoBtn");
    const resetSettingsBtn = document.getElementById("drawerResetBtn");

    // Single Source Section elements
    const tryDemoBtn = document.getElementById("resetPhotoBtn");
    const useCameraBtn = document.getElementById("useCameraBtn");
    const sourceReplaceConfirm = document.getElementById("sourceReplaceConfirm");
    const sourceReplaceName = document.getElementById("sourceReplaceName");
    const sourceReplaceYesBtn = document.getElementById("sourceReplaceYesBtn");
    const sourceReplaceNoBtn = document.getElementById("sourceReplaceNoBtn");
    const sourceStatusBadge = document.getElementById("sourceStatusBadge");
    const sourceStatusName = document.getElementById("sourceStatusName");
    const sourceProgressWrap = document.getElementById("sourceProgressWrap");
    const sourceProgressBar = document.getElementById("sourceProgressBar");
    const sourceProgressText = document.getElementById("sourceProgressText");

    // Quick quality + Magic helpers inside single Studio Controls
    const quickQualitySelect = document.getElementById("quickQualitySelect");
    const quickMagicToggle = document.getElementById("quickMagicToggle");
    const quickRenderSpinner = document.getElementById("quickRenderSpinner");

    // Side-by-Side Comparison Modal (view-only, zero duplicate controls)
    const compareOverlay = document.getElementById("compareOverlay");
    const compareCloseBtn = document.getElementById("compareCloseBtn");
    const compareEditBtn = document.getElementById("compareEditBtn");
    const compareOrigCanvas = document.getElementById("compareOrigCanvas");
    const compareAsciiCanvas = document.getElementById("compareAsciiCanvas");
    const compareMeta = document.getElementById("compareMeta");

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

    let customMediaLoaded = false;
    let origPreviewImg = new Image();
    let origPreviewReady = false;
    origPreviewImg.onload = () => {
      origPreviewReady = true;
    };
    origPreviewImg.src = "static/samples/default_portrait.jpg";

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
      return bridge.getSettingsSnapshot();
    }

    function syncUndoRedoButtons() {
      const canUndo = undoStack.length > 1;
      const canRedo = redoStack.length > 0;
      if (undoBtn) {
        undoBtn.disabled = !canUndo;
        undoBtn.title = canUndo ? "Undo last setting change (Ctrl+Z)" : "Nothing to undo yet";
      }
      if (redoBtn) {
        redoBtn.disabled = !canRedo;
        redoBtn.title = canRedo ? "Redo setting change (Ctrl+Y)" : "Nothing to redo";
      }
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

    function setProgress(visible, pct = 0, text = "") {
      if (!sourceProgressWrap) return;
      sourceProgressWrap.classList.toggle("visible", Boolean(visible));
      if (sourceProgressBar) sourceProgressBar.style.width = `${Math.max(6, Math.min(100, pct))}%`;
      if (sourceProgressText && text) sourceProgressText.textContent = text;
    }

    function setRenderingBusy(busy) {
      if (quickRenderSpinner) quickRenderSpinner.classList.toggle("visible", Boolean(busy));
    }

    function setSourceState(info) {
      sourceInfo = { ...sourceInfo, ...info };
      customMediaLoaded = sourceInfo.kind !== "demo";
      if (sourceReplaceConfirm) sourceReplaceConfirm.classList.remove("visible");

      if (sourceInfo.previewUrl && sourceInfo.kind !== "video" && sourceInfo.kind !== "camera") {
        origPreviewReady = false;
        origPreviewImg = new Image();
        origPreviewImg.onload = () => {
          origPreviewReady = true;
        };
        origPreviewImg.src = sourceInfo.previewUrl;
      }

      if (sourceStatusBadge) {
        sourceStatusBadge.textContent =
          sourceInfo.kind === "camera"
            ? "LIVE CAMERA"
            : sourceInfo.kind === "video"
            ? "VIDEO + AUDIO"
            : sourceInfo.kind === "image"
            ? "UPLOADED IMAGE"
            : "DEMO PORTRAIT";
      }
      if (sourceStatusName) {
        sourceStatusName.textContent = sourceInfo.name;
      }
      // Show Try Demo ONLY when no custom user source is active
      if (tryDemoBtn) {
        tryDemoBtn.style.display = customMediaLoaded ? "none" : "";
      }
    }

    function syncGuidedControls() {
      const snap = bridge.getSettingsSnapshot();
      if (quickQualitySelect) {
        const sh = Number(snap.sharpness);
        if (snap.colorMode === "true_color_vivid" || sh >= 1.75) quickQualitySelect.value = "ultra";
        else if (sh >= 1.2) quickQualitySelect.value = "sharp";
        else quickQualitySelect.value = "standard";
      }
      if (quickMagicToggle) quickMagicToggle.checked = Boolean(bridge.isMagicActive());

      const vState = bridge.getVideoState();
      if (useCameraBtn) {
        const isCam = Boolean(vState && vState.active && vState.isLiveStream);
        useCameraBtn.textContent = isCam ? "Stop Camera" : "Use Camera";
        useCameraBtn.classList.toggle("active", isCam);
      }
      if (compareMeta) {
        compareMeta.textContent = bridge.getGridMetaText();
      }
    }

    // Side-by-Side Comparison live rendering (only when #compareOverlay is open)
    function blitCroppedAscii(destCanvas) {
      if (!destCanvas) return;
      const src = bridge.getAsciiCanvas();
      if (!src || src.width === 0 || src.height === 0) return;
      const box = destCanvas.parentElement;
      const w = Math.max(240, Math.round((box ? box.clientWidth : 420) * 1.2));
      const h = Math.max(180, Math.round((box ? box.clientHeight : 320) * 1.2));
      if (destCanvas.width !== w || destCanvas.height !== h) {
        destCanvas.width = w;
        destCanvas.height = h;
      }
      const ctx = destCanvas.getContext("2d");
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#040712";
      ctx.fillRect(0, 0, w, h);

      const dims = bridge.getGridDims();
      const padX = Math.round(src.width * 0.04);
      const padY = Math.round(src.height * 0.04);
      const availW = Math.max(64, src.width - padX * 2);
      const availH = Math.max(64, src.height - padY * 2);
      const pAspect = (dims.cols * 0.62) / Math.max(1, dims.rows);
      let sw = availH * pAspect;
      let sh = availH;
      if (sw > availW) {
        sw = availW;
        sh = availW / Math.max(0.1, pAspect);
      }
      sw = Math.min(src.width, sw + 28);
      sh = Math.min(src.height, sh + 28);
      const sx = Math.max(0, (src.width - sw) * 0.5);
      const sy = Math.max(0, (src.height - sh) * 0.5);
      const drawAspect = sw / Math.max(1, sh);
      const boxAspect = w / Math.max(1, h);
      let dw = w;
      let dh = h;
      let dx = 0;
      let dy = 0;
      if (drawAspect > boxAspect) {
        dh = w / drawAspect;
        dy = (h - dh) * 0.5;
      } else {
        dw = h * drawAspect;
        dx = (w - dw) * 0.5;
      }
      ctx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
    }

    function blitOriginalMedia(destCanvas) {
      if (!destCanvas) return;
      const box = destCanvas.parentElement;
      const cw = Math.max(240, Math.round((box ? box.clientWidth : 420) * 1.2));
      const ch = Math.max(180, Math.round((box ? box.clientHeight : 320) * 1.2));
      if (destCanvas.width !== cw || destCanvas.height !== ch) {
        destCanvas.width = cw;
        destCanvas.height = ch;
      }
      const ctx = destCanvas.getContext("2d");
      ctx.clearRect(0, 0, cw, ch);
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
      if (origPreviewReady && origPreviewImg.naturalWidth > 0) {
        const iw = origPreviewImg.naturalWidth;
        const ih = origPreviewImg.naturalHeight;
        const scale = Math.min(cw / iw, ch / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        ctx.drawImage(origPreviewImg, (cw - dw) * 0.5, (ch - dh) * 0.5, dw, dh);
      }
    }

    function openCompareModal(open = true) {
      if (!compareOverlay) return;
      const isOpen = Boolean(open);
      compareOverlay.classList.toggle("open", isOpen);
      compareOverlay.setAttribute("aria-hidden", String(!isOpen));
      if (isOpen && compareMeta) compareMeta.textContent = bridge.getGridMetaText();
    }

    function renderCompareLoop() {
      if (compareOverlay && compareOverlay.classList.contains("open")) {
        blitOriginalMedia(compareOrigCanvas);
        blitCroppedAscii(compareAsciiCanvas);
      }
      requestAnimationFrame(renderCompareLoop);
    }
    requestAnimationFrame(renderCompareLoop);

    if (compareCloseBtn) compareCloseBtn.addEventListener("click", () => openCompareModal(false));
    if (compareOverlay) {
      compareOverlay.addEventListener("click", (e) => {
        if (e.target === compareOverlay) openCompareModal(false);
      });
    }
    if (compareEditBtn) {
      compareEditBtn.addEventListener("click", () => {
        openCompareModal(false);
        bridge.openVisualControls();
      });
    }

    // Editor Toolbar Undo / Redo / Reset bindings
    if (undoBtn) undoBtn.addEventListener("click", undo);
    if (redoBtn) redoBtn.addEventListener("click", redo);
    if (resetSettingsBtn) {
      resetSettingsBtn.addEventListener("click", async () => {
        await bridge.resetSettingsPreserveMedia();
        syncGuidedControls();
        recordHistoryCheckpoint();
        bridge.showToast("Settings reset cleanly (media preserved)");
      });
    }

    // Conditional Try Demo (visible only when no custom source is loaded)
    if (tryDemoBtn) {
      tryDemoBtn.addEventListener("click", async () => {
        if (customMediaLoaded && sourceReplaceConfirm) {
          if (sourceReplaceName) sourceReplaceName.textContent = sourceInfo.name;
          sourceReplaceConfirm.classList.add("visible");
          return;
        }
        await bridge.cycleDemoMedia();
        syncGuidedControls();
      });
    }
    if (sourceReplaceYesBtn) {
      sourceReplaceYesBtn.addEventListener("click", async () => {
        if (sourceReplaceConfirm) sourceReplaceConfirm.classList.remove("visible");
        await bridge.cycleDemoMedia();
        syncGuidedControls();
      });
    }
    if (sourceReplaceNoBtn) {
      sourceReplaceNoBtn.addEventListener("click", () => {
        if (sourceReplaceConfirm) sourceReplaceConfirm.classList.remove("visible");
      });
    }

    // Rendering Quality selector inside single Visual Controls section
    if (quickQualitySelect) {
      quickQualitySelect.addEventListener("change", async () => {
        const q = quickQualitySelect.value;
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
    if (quickMagicToggle) {
      quickMagicToggle.addEventListener("change", () => {
        bridge.setMagicActive(quickMagicToggle.checked);
      });
    }

    // Keyboard Undo / Redo & Escape for Compare modal
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && compareOverlay && compareOverlay.classList.contains("open")) {
        openCompareModal(false);
        return;
      }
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

    function closeOnboarding(openSourceDrawer = false) {
      if (!onboardOverlay) return;
      onboardOverlay.classList.remove("open");
      onboardOverlay.setAttribute("aria-hidden", "true");
      try {
        localStorage.setItem(ONBOARD_KEY, "1");
      } catch (_) {}
      if (openSourceDrawer) {
        bridge.openSourceControls();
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
    if (onboardOverlay) {
      onboardOverlay.addEventListener("click", (e) => {
        if (e.target === onboardOverlay) closeOnboarding(false);
      });
    }

    // Track control mutations cleanly into Undo/Redo history
    [
      "densityInput",
      "brightnessInput",
      "contrastInput",
      "sharpnessInput",
      "saturationInput",
      "shadowCutoffInput",
      "rimLightInput",
      "bloomInput",
      "colorModeSelect",
      "cosmicEnvSelect",
      "overlayTextInput",
      "overlayFontSelect",
      "overlayAlignSelect",
      "overlayPosSelect",
      "overlayColorInput",
      "overlaySizeInput",
      "overlayOpacityInput",
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const evt = el.tagName === "SELECT" || el.type === "color" ? "change" : "input";
      el.addEventListener(evt, scheduleHistoryCheckpoint);
    });
    document.querySelectorAll("#drawerBwBtn, #drawerColorBtn, .preset-pill").forEach((b) => {
      b.addEventListener("click", () => setTimeout(recordHistoryCheckpoint, 140));
    });

    // Seed initial baseline snapshot and show first-visit walkthrough once
    recordHistoryCheckpoint();
    syncGuidedControls();
    setSourceState(sourceInfo);
    try {
      if (!localStorage.getItem(ONBOARD_KEY)) {
        setTimeout(() => openOnboarding(0), 650);
      }
    } catch (_) {}

    return {
      setStep: () => {},
      setProgress,
      setRenderingBusy,
      setSourceState,
      syncGuidedControls,
      recordHistoryCheckpoint,
      openCompareModal,
      openOnboarding,
      closeOnboarding,
      undo,
      redo,
    };
  }

  global.initGuidedStudio = initGuidedStudio;
})(window);
