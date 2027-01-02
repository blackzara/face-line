import { state, initSketchConfigs, initPhotoConfigs, initEngraveConfigs, invalidateImageCaches, isColoringPreview } from './core/state.js';
import { els, setupCarouselControls } from './core/dom.js';
import { TAB_BY_IDX, TAB_CONFIG } from './config/tab-config.js';
import { PHOTO_SLIDERS_BY_PART, SKETCH_SLIDERS, ENGRAVE_SLIDER, ENGRAVE_SLIDERS_BY_PART } from './config/sliders-config.js';
import { createControlCard } from './ui/slider-factory.js';
import { initAI, runAiDetection } from './engines/ai-engine.js';
import { clearAiOptimizations, isAiOptimized, recordManualSetting, setAiOptimization } from './engines/optimization.js';
import { scheduleProcessImage, hasPendingSketch, deferScheduledImageProcessing, pauseSketchPreparation, prepareSketchWhileIdle, syncPendingSketchIfNeeded, processImage, renderEngravePreview, scheduleEngravePreview, syncPendingEngravePreview } from './engines/sketch-engine.js';
import { ensureImageStampLayer, getStampPreset, hasStandaloneStamp, renderStampPreview } from './engines/stamp-engine.js';
import { clearAllOverlays, endErase, syncEraserSizeByTab, syncInkEraseHistoryButtons, updateEraserSize, undoErase, redoInkErase, resetInkErase } from './engines/eraser-engine.js';
import { canZoomViewport, initViewportEvents, resetCanvasZoom, switchViewportZoom, syncImageZoomTransform, updateZoomBadge, updateDimensionDisplay } from './ui/viewport-ui.js';
import { renderStampLayerRows, initStampUIEvents } from './ui/stamp-ui.js';
import { initExportEvents, syncExportButtons } from './exporter.js';
import { getVisibleAccessoryMask, hasFaceAccessoryCandidate } from './engines/face-accessory.js';
import { initRegionEditor } from './ui/region-editor.js';
import { prepareIllustrationBackground } from './engines/illustration-background.js';
import { initPartMaskPreview } from './ui/part-mask-preview.js';
import { resetControlMaskSizes } from './engines/control-mask-size.js';
import { renderColoringPage } from './engines/coloring-page.js';
import { initColoringPalette } from './ui/coloring-palette.js';
import { initTemporaryColors } from './ui/temporary-colors.js';
import { convertHeicToJpeg, isHeicFile } from './engines/heic-converter.js';
import { choosePhotoArea } from './ui/photo-crop.js';
import { initPreviewWatermark } from './ui/preview-watermark.js';
const faceAccessoryLabel = document.getElementById('faceAccessoryLabel');
const regionEditorPanel = document.getElementById('regionEditor');
const coloringRefreshBtn = document.getElementById('coloringRefreshBtn');
const stampFillBtn = document.getElementById('stampFillBtn');
const photoTab = document.querySelector('.slide-tab[data-tab="photo"]');
const pairedTabs = [...document.querySelectorAll('.slide-tab-modes')].map((button) => {
    const modes = [...button.querySelectorAll('[data-mode]')];
    return {
        button,
        modes,
        label: modes.map((mode) => mode.textContent).join(' | '),
        lastTab: modes[0].dataset.mode
    };
});
const previewStatus = document.getElementById('previewStatus');
const photoControlGroups = document.querySelectorAll('[data-photo-controls]');
const adjustmentTools = document.querySelector('.adjustment-tools');
const editorControls = els.appContainer.querySelector('.editor-controls');
const partChips = [...els.partBar.querySelectorAll('.part-chip')];
const coloringToolPicker = document.getElementById('coloringToolPicker');
const inkColorPalette = document.getElementById('inkColorPalette');
const inkSwatches = inkColorPalette.querySelectorAll('.swatch-btn');
const inkTemporaryColors = {
    engrave: initTemporaryColors(document.getElementById('engraveCustomColors'), els.svgColorPicker, setInkColor,
        () => state.currentTab === 'engrave'),
    stamp: initTemporaryColors(document.getElementById('stampCustomColors'), els.svgColorPicker, setInkColor,
        () => state.currentTab === 'stamp')
};

function syncImageControlAvailability() {
    const hasPhoto = Boolean(state.sourceCanvasSafe);
    const isStamp = state.currentTab === 'stamp';
    const hasContent = hasPhoto || (isStamp && hasStandaloneStamp());
    stampFillBtn.disabled = !isStamp || !hasContent;
    if (isStamp && !hasContent) setStampFill(false);
    els.eraserToggleBtn.disabled = isStamp && state.stampFill;
    els.appContainer.dataset.hasPhoto = String(hasPhoto);
    for (const group of photoControlGroups) group.disabled = !hasPhoto;
    adjustmentTools.inert = !hasPhoto;
    coloringToolPicker.inert = !hasPhoto;
    inkColorPalette.disabled = !hasPhoto && !isStamp;
    syncInkEraseHistoryButtons();
    els.aiOptimize.disabled = els.reset.disabled = coloringRefreshBtn.disabled = !hasPhoto;
    els.unitToggleBtn.disabled = els.dimWInput.disabled = els.dimHInput.disabled = !hasContent;
    els.dimWInput.readOnly = els.dimHInput.readOnly = isStamp && Boolean(getStampPreset());
    const canZoom = canZoomViewport();
    els.zoomPctText.disabled = !canZoom;
    if (!canZoom && state.zoomScale !== 1) resetCanvasZoom();
    syncExportButtons();
}

function syncBackgroundCheckboxAvailability() {
    const editing = !regionEditorPanel.hidden;
    els.bgRemoveChk.disabled = editing || !state.sourceCanvasSafe;
}

function syncFaceAccessoryControl() {
    const detected = hasFaceAccessoryCandidate();
    faceAccessoryLabel.classList.toggle('active', !state.showFaceAccessories);
    faceAccessoryLabel.title = detected ? '감지된 보정 제외 영역을 편집해요' : '보정에서 제외할 영역을 직접 지정할 수 있어요';
}

const refreshPartDots = setupCarouselControls(els.partBar, els.partPrevBtn, els.partNextBtn, els.partDots, 8);
const refreshCtrlDots = setupCarouselControls(els.controlsSlider, els.ctrlPrevBtn, els.ctrlNextBtn, els.ctrlDots, 8);
const partMaskPreview = initPartMaskPreview(() => {
    if (state.currentTab === 'engrave') scheduleEngravePreview(processCallbacks.onStampUpdate);
    else scheduleProcessImage(processCallbacks);
});
let coloringDirty = true;

const processCallbacks = {
    onStampUpdate: () => {
        ensureImageStampLayer();
        if (state.currentTab === 'stamp' && els.appContainer.dataset.tab === 'stamp' && previewStatus.hidden) {
            renderStampPreview(updateDimensionDisplay);
        }
    },
    onDimensionUpdate: () => {
        updateDimensionDisplay();
        partMaskPreview.sync();
    }
};

function syncColoringPreview() {
    if (!isColoringPreview() || !coloringDirty || !state.lastSketchGray) return true;
    const { width, height } = els.sketchCanvas;
    const refreshed = renderColoringPage({ gray: state.lastSketchGray, width, height }, els.coloringCanvas, state.sourceCanvasSafe, {
        angle: state.photoPartConfigs.all.angle || 0,
        excluded: getVisibleAccessoryMask(width, height),
        confirmRefresh: () => window.confirm(
            '새 윤곽선을 적용하면 기존 채우기 색이 지워집니다. 브러시로 칠한 부분은 유지됩니다. 적용할까요?'
        )
    });
    coloringDirty = false;
    coloringRefreshBtn.hidden = refreshed;
    return refreshed;
}

coloringRefreshBtn.addEventListener('click', () => {
    coloringDirty = true;
    syncColoringPreview();
    updateDimensionDisplay();
});

els.sketchCanvas.addEventListener('faceline:sketch-redrawn', () => {
    coloringDirty = true;
    if (isColoringPreview()) {
        syncColoringPreview();
        updateDimensionDisplay();
    }
});

/**
 * 현재 탭과 보정 목록에 맞는 제어 슬라이더 배열을 동적 렌더링
 */
const savedCtrlPages = {};
let lastCtrlKey = '';

function renderDynamicControlSliders() {
    if (!els.controlsSlider) return;
    partMaskPreview.clearSelection();

    if (lastCtrlKey && typeof refreshCtrlDots.getPage === 'function') {
        savedCtrlPages[lastCtrlKey] = refreshCtrlDots.getPage();
    }
    const nextKey = `${state.currentTab}:${state.currentPart}`;
    const targetPage = Object.prototype.hasOwnProperty.call(savedCtrlPages, nextKey) ? savedCtrlPages[nextKey] : 0;
    lastCtrlKey = nextKey;

    els.controlsSlider.textContent = '';

    const { currentTab: tab, currentPart: part } = state;
    if (tab === 'engrave' && part === 'engrave') {
        const card = createControlCard(ENGRAVE_SLIDER, state.svgThresh, (value) => {
            state.svgThresh = value;
            recordManualSetting('engrave', 'all', 'svgThresh');
            if (state.sourceCanvasSafe) scheduleEngravePreview(processCallbacks.onStampUpdate);
        });
        els.controlsSlider.appendChild(card);
        refreshCtrlDots(0);
        return;
    }

    const enabled = currentPartToggles();
    let schema = [];
    let configs;
    if (tab === 'sketch') {
        schema = SKETCH_SLIDERS.filter((item) => !item.visibleParts || item.visibleParts.includes(part));
        configs = state.partConfigs;
    } else if (tab === 'engrave') {
        schema = ENGRAVE_SLIDERS_BY_PART[part] ?? [];
        configs = state.engravePartConfigs;
    } else if (tab === 'photo') {
        schema = PHOTO_SLIDERS_BY_PART[part] ?? [];
        configs = state.photoPartConfigs;
    }

    for (const item of schema) {
        const isPhotoAll = item.store === 'photoAll';
        const settings = isPhotoAll ? state.photoPartConfigs.all : configs[part];
        const label = item.partLabels?.[part] || item.label;
        const card = createControlCard({ ...item, label }, settings[item.key], (value) => {
            settings[item.key] = value;
            recordManualSetting(isPhotoAll ? 'photo' : tab, isPhotoAll ? 'all' : part, item.key);
            if (!isPhotoAll && part !== 'all' && !enabled[part]) {
                enabled[part] = true;
                const checkbox = els.partBar.querySelector(`.part-enable[data-part="${part}"]`);
                if (checkbox) checkbox.checked = true;
            }
            if (!state.sourceCanvasSafe) return;
            if (tab === 'engrave') scheduleEngravePreview(processCallbacks.onStampUpdate);
            else scheduleProcessImage(processCallbacks);
        });
        partMaskPreview.attachControl(card, item.key);
        els.controlsSlider.appendChild(card);
    }
    if (configs) refreshCtrlDots(targetPage);
}

function updatePartPages(showEngrave) {
    const visibleChips = partChips.filter((chip) => showEngrave || chip.dataset.part !== 'engrave');
    const pages = [];
    for (let index = 0; index < visibleChips.length; index += 3) {
        const page = document.createElement('div');
        page.className = 'part-page';
        page.append(...visibleChips.slice(index, index + 3));
        pages.push(page);
    }
    els.partBar.replaceChildren(...pages);
    return pages.findIndex((page) => page.querySelector(`.part-chip[data-part="${state.currentPart}"]`));
}

function syncUIWithCurrentPart() {
    els.appContainer.dataset.part = state.currentPart;
    partChips.forEach((chip) => {
        chip.classList.toggle('active', chip.dataset.part === state.currentPart);
    });
    renderDynamicControlSliders();
}

function currentPartToggles() {
    if (state.currentTab === 'photo') return state.photoPartEnabled;
    if (state.currentTab === 'engrave') return state.engravePartEnabled;
    return state.partEnabled;
}

function syncPartToggles() {
    const enabled = currentPartToggles();
    document.querySelectorAll('.part-enable').forEach((checkbox) => {
        checkbox.checked = Boolean(enabled[checkbox.dataset.part]);
    });
}

function syncInkColor(color) {
    if (els.svgColorPicker.value !== color) els.svgColorPicker.value = color;
    els.svgColorHex.textContent = color;
    const hasTemporarySelection = inkTemporaryColors[state.currentTab]?.hasSelection;
    inkSwatches.forEach((btn) => {
        const selected = !hasTemporarySelection && btn.dataset.col === color;
        btn.setAttribute('aria-pressed', String(selected));
    });
}

function setInkColor(hex, rebuildEngrave = false) {
    const color = hex.toLowerCase();
    const isStamp = state.currentTab === 'stamp';
    const key = isStamp ? 'stampColor' : 'engraveColor';
    const changed = state[key] !== color;
    state[key] = color;
    syncInkColor(color);
    if (isStamp && changed) renderStampPreview(updateDimensionDisplay);
    else if (!isStamp && (changed || rebuildEngrave)) renderEngravePreview(rebuildEngrave);
}

/**
 * 탭 전환 (사진 탭에서 변경된 내용이 있으면 다른 탭 이동 시 즉시 동기화)
 */
let pendingTabFrame = null;

function syncTabPreview() {
    const { currentTab: tab } = state;
    if (tab === 'photo') prepareSketchWhileIdle();
    else syncPendingSketchIfNeeded(processCallbacks);
    if (tab === 'engrave' || tab === 'stamp') syncPendingEngravePreview();
    syncUIWithCurrentPart();
    if (tab === 'stamp') renderStampPreview();
    syncColoringPreview();
    updateZoomBadge();
}

function setPreviewBusy(busy) {
    els.sliderTrack.setAttribute('aria-busy', String(busy));
    previewStatus.hidden = !busy;
}

function goToSlide(idx) {
    const clampedIdx = Math.max(0, Math.min(TAB_BY_IDX.length - 1, idx));
    const tabCfg = TAB_BY_IDX.at(clampedIdx);
    const interruptedPreview = pendingTabFrame !== null;
    const deferPreview = tabCfg.id !== 'photo' &&
        (state.currentTab === 'photo' || interruptedPreview) && hasPendingSketch();
    if (pendingTabFrame !== null) {
        cancelAnimationFrame(pendingTabFrame);
        pendingTabFrame = null;
    }
    const previousTab = state.currentTab;
    switchViewportZoom(tabCfg.id);
    state.currentSlide = clampedIdx;
    state.currentTab = tabCfg.id;
    const isEngrave = tabCfg.id === 'engrave';
    if (!isEngrave && state.currentPart === 'engrave') state.currentPart = 'all';
    if (tabCfg.id !== 'photo') pauseSketchPreparation();

    els.appContainer.dataset.tab = tabCfg.id;
    els.appContainer.toggleAttribute('data-slide-controls', Boolean(tabCfg.slideControls));
    if (tabCfg.slideControls) editorControls.tabIndex = 0;
    else editorControls.removeAttribute('tabindex');
    if (tabCfg.id === 'stamp' && tabCfg.slideControls) els.stampLayerList.tabIndex = 0;
    else els.stampLayerList.removeAttribute('tabindex');
    syncAiButton();
    els.appContainer.dataset.showParts = String(tabCfg.showAdjustList);
    const hideEraser = !tabCfg.showEraser || (tabCfg.id === 'coloring' && !state.sourceCanvasSafe);
    els.appContainer.dataset.showEraser = String(!hideEraser);
    if (tabCfg.id === 'coloring') {
        const enableEraser = !hideEraser && state.coloringTool === 'eraser';
        if (state.eraserMode !== enableEraser) setEraserMode(enableEraser);
    } else if (state.eraserMode && (hideEraser || previousTab === 'coloring')) setEraserMode(false);

    Array.from(els.sliderTrack.children).forEach((slide, index) => {
        slide.toggleAttribute('data-active-slide', index === clampedIdx);
    });
    syncImageZoomTransform();
    if (previousTab !== tabCfg.id) clearAllOverlays();

    photoTab.classList.toggle('active', tabCfg.id === 'photo');
    for (const group of pairedTabs) {
        const { button, modes, label } = group;
        const selected = modes.find((mode) => mode.dataset.mode === tabCfg.id);
        if (selected) group.lastTab = tabCfg.id;
        const target = selected ? modes.find((mode) => mode !== selected).dataset.mode : group.lastTab;
        button.dataset.idx = TAB_CONFIG[target].idx;
        button.classList.toggle('active', Boolean(selected));
        for (const mode of modes) mode.classList.toggle('active-mode', mode === selected);
        const current = selected ? `${tabCfg.label} 선택됨. ` : '';
        button.setAttribute('aria-label', `${label}. ${current}${TAB_CONFIG[target].label} 열기`);
    }
    document.querySelectorAll('.dot').forEach((d) => d.classList.toggle('active', Number(d.dataset.idx) === clampedIdx));

    const partPage = (previousTab === 'engrave') !== isEngrave ? updatePartPages(isEngrave) : null;
    if (tabCfg.showAdjustList) refreshPartDots(partPage);
    if (deferPreview) syncUIWithCurrentPart();
    renderStampLayerRows();
    syncImageControlAvailability();
    syncEraserSizeByTab();

    syncPartToggles();

    const activeColor = tabCfg.id === 'stamp' ? state.stampColor : state.engraveColor;
    syncInkColor(activeColor);

    setPreviewBusy(deferPreview);
    if (!deferPreview) {
        if (interruptedPreview && tabCfg.id === 'photo' && hasPendingSketch()) processImage(processCallbacks);
        syncTabPreview();
        return;
    }

    deferScheduledImageProcessing();
    // Allow the selected tab and its status to paint before rendering its first image.
    pendingTabFrame = requestAnimationFrame(() => {
        pendingTabFrame = requestAnimationFrame(() => {
            pendingTabFrame = null;
            try {
                syncTabPreview();
            } finally {
                setPreviewBusy(false);
            }
        });
    });
}
// ==========================================
// 파일 업로드 및 모바일 안전 디코딩 파이프라인
// ==========================================
function loadImageViaObjectUrl(blob) {
    return new Promise((resolve, reject) => {
        const objUrl = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(objUrl); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(objUrl); reject(new Error('decode')); };
        img.src = objUrl;
    });
}

async function decodePhoto(file) {
    if (window.createImageBitmap) {
        try {
            return await createImageBitmap(file);
        } catch {
            // 브라우저의 이미지 요소와 HEIC 변환을 이어서 시도한다.
        }
    }
    try {
        return await loadImageViaObjectUrl(file);
    } catch (error) {
        if (!isHeicFile(file)) throw error;
        return loadImageViaObjectUrl(await convertHeicToJpeg(file));
    }
}

async function preparePhoto(file, maxDim) {
    const image = await decodePhoto(file);
    try {
        const width = image.naturalWidth || image.width;
        const height = image.naturalHeight || image.height;
        if (!width || !height) throw new Error('이미지 크기를 읽을 수 없습니다.');
        const crop = await choosePhotoArea(image, width, height);
        if (!crop) return null;

        const scale = Math.min(1, maxDim / Math.max(crop.width, crop.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(crop.width * scale));
        canvas.height = Math.max(1, Math.round(crop.height * scale));
        canvas.getContext('2d').drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
        return canvas;
    } finally {
        image.close?.();
    }
}

async function loadSelectedFile(file) {
    if (!state.aiReady) return alert('AI 모델이 아직 로딩 중입니다. 잠시 후 다시 시도해 주세요.');

    // 사진 로딩 시작
    els.fileText.textContent = '사진 로딩중...';
    els.input.disabled = true;
    els.fileLabel.classList.add('disabled');

    try {
        const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;
        const safeCvs = await preparePhoto(file, isMobile ? 800 : 1100);
        if (!safeCvs) return;

        // 업로드 직후에는 AI 좌표만 추출하고 보정 값은 모두 초기 상태(0)로 유지
        state.sourceCanvasSafe = safeCvs;
        state.showFaceAccessories = true;
        faceAccessoryLabel.classList.remove('active');
        clearAiOptimizations();
        coloringRefreshBtn.hidden = true;
        coloringDirty = true;
        state.lastSketchGray = state.engraveGray = state.engraveInk = state.stampGray = state.stampLayoutGray = null;
        invalidateImageCaches();
        initPhotoConfigs();
        initSketchConfigs();
        initEngraveConfigs();
        els.bgRemoveChk.checked = false;
        els.bgRemoveLabel.classList.remove('active');
        state.svgThresh = ENGRAVE_SLIDER.defaultValue;
        state.currentPart = 'all';
        state.sketchEraseHistory = Array.of();
        clearAllOverlays();
        resetCanvasZoom({ allViews: true });
        refreshPartDots(0);

        goToSlide(0); // 사진 탭으로 이동

        // 1. AI 분석 전에 선택한 사진 영역을 먼저 표시
        els.origCanvas.width = safeCvs.width;
        els.origCanvas.height = safeCvs.height;

        const previewCtx = els.origCanvas.getContext('2d');
        previewCtx.drawImage(safeCvs, 0, 0);
        els.origCanvas.dispatchEvent(new Event('faceline:photo-redrawn'));

        updateDimensionDisplay();

        // 2. AI 분석중 문구 표시
        els.fileText.textContent = 'AI 분석중...';

        // 3. 사진과 버튼 문구가 화면에 표시될 시간을 확보
        await new Promise(resolve => {
            requestAnimationFrame(() => {
                requestAnimationFrame(resolve);
            });
        });

        // 4. 기존 AI 분석 및 이미지 처리
        runAiDetection();
        syncFaceAccessoryControl();
        regionEditor.sync();
        syncUIWithCurrentPart();
        processImage(processCallbacks);
        goToSlide(state.currentSlide);

    } catch (err) {
        alert('사진을 불러오지 못했습니다. (' + (err && err.message ? err.message : '알 수 없는 오류') + ')');
    } finally {
        // 5. 성공 또는 오류 발생 시 버튼 원상복구
        els.fileText.textContent = '사진 선택';
        els.input.disabled = false;
        els.fileLabel.classList.remove('disabled');
    }
}

// ==========================================
// 이벤트 바인딩 및 앱 초기화
// ==========================================
els.input.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files.item(0);
    if (f) loadSelectedFile(f);
    e.target.value = '';
});

function refreshBackgroundRemoval() {
    els.bgRemoveLabel.classList.toggle('active', els.bgRemoveChk.checked);
    const photo = state.sourceCanvasSafe;
    if (!photo) return;
    const pending = els.bgRemoveChk.checked && prepareIllustrationBackground();
    if (!pending) {
        scheduleProcessImage(processCallbacks);
        return;
    }
    els.bgRemoveLabel.setAttribute('aria-busy', 'true');
    pending.then(() => {
        els.bgRemoveLabel.removeAttribute('aria-busy');
        if (photo === state.sourceCanvasSafe && els.bgRemoveChk.checked) scheduleProcessImage(processCallbacks);
    });
}

els.bgRemoveChk.addEventListener('change', refreshBackgroundRemoval);

document.querySelectorAll('.slide-tab, .dot').forEach((btn) => {
    btn.addEventListener('click', () => {
        if (state.eraserMode && !isColoringPreview()) return;
        goToSlide(Number(btn.dataset.idx));
    });
});

partChips.forEach((chip) => {
    chip.addEventListener('click', (e) => {
        if (e.target.tagName === 'INPUT') return;
        state.currentPart = chip.dataset.part;
        syncUIWithCurrentPart();
    });
});

document.querySelectorAll('.part-enable').forEach((chk) => {
    chk.addEventListener('change', () => {
        const enabledMap = currentPartToggles();
        enabledMap[chk.dataset.part] = chk.checked;
        state.currentPart = chk.dataset.part;
        syncUIWithCurrentPart();
        if (!state.sourceCanvasSafe) return;
        if (state.currentTab === 'engrave') scheduleEngravePreview(processCallbacks.onStampUpdate);
        else processImage(processCallbacks);
    });
});

inkSwatches.forEach((btn) => {
    btn.addEventListener('click', () => {
        inkTemporaryColors[state.currentTab]?.clearSelection();
        setInkColor(btn.dataset.col);
    });
});

function setEraserMode(enabled) {
    state.eraserMode = enabled;
    els.eraserToggleBtn.classList.toggle('active', enabled);
    els.eraserToggleBtn.setAttribute('aria-pressed', String(enabled));
    els.sliderViewport.style.cursor = enabled ? 'none' : '';
    els.appContainer.dataset.eraserActive = String(enabled);
    document.querySelectorAll('.slide-tab, .dot').forEach((tabButton) => {
        tabButton.disabled = enabled && !isColoringPreview();
    });
    if (!enabled) {
        endErase();
        clearAllOverlays();
    }
    updateZoomBadge();
}

function setStampFill(enabled) {
    state.stampFill = enabled;
    stampFillBtn.classList.toggle('active', enabled);
    stampFillBtn.setAttribute('aria-pressed', String(enabled));
    els.appContainer.toggleAttribute('data-stamp-fill', enabled);
}

stampFillBtn.addEventListener('click', () => {
    if (state.eraserMode) setEraserMode(false);
    setStampFill(!state.stampFill);
    els.eraserToggleBtn.disabled = state.stampFill;
    renderStampPreview(updateDimensionDisplay);
});

els.eraserToggleBtn.addEventListener('click', () => {
    if (els.appContainer.dataset.showEraser === 'true') setEraserMode(!state.eraserMode);
});

Array.of('mousedown', 'touchstart', 'pointerdown').forEach((ev) => {
    els.eraserSizeRange.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
});
els.eraserSizeRange.addEventListener('input', () => updateEraserSize(parseInt(els.eraserSizeRange.value, 10) || 12));
document.querySelectorAll('#eraserSection .step-tri-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const dir = Number(btn.dataset.dir) || 0;
        updateEraserSize((parseInt(els.eraserSizeRange.value, 10) || 12) + dir);
    });
});
els.eraserUndoBtn.addEventListener('click', undoErase);
els.eraserRedoBtn.addEventListener('click', redoInkErase);
els.eraserResetBtn.addEventListener('click', resetInkErase);
els.engraveCanvas.addEventListener('faceline:engrave-redrawn', syncInkEraseHistoryButtons);
els.stampCanvas.addEventListener('faceline:stamp-redrawn', syncInkEraseHistoryButtons);

function syncAiButton() {
    const enabled = isAiOptimized(state.currentTab);
    els.aiOptimize.classList.toggle('active', enabled);
    els.aiOptimize.setAttribute('aria-pressed', String(enabled));
}

function setColoringOptimization(enabled) {
    const previous = isAiOptimized('coloring');
    const wasPending = !coloringRefreshBtn.hidden;
    setAiOptimization('coloring', enabled);
    coloringDirty = true;
    if (syncColoringPreview()) return true;
    setAiOptimization('coloring', previous);
    coloringRefreshBtn.hidden = !wasPending;
    return false;
}

els.aiOptimize.addEventListener('click', () => {
    if (!state.sourceCanvasSafe) return alert('먼저 사진을 선택해 주세요.');

    const tab = state.currentTab;
    const enabled = !isAiOptimized(tab);
    if (tab === 'coloring') {
        setColoringOptimization(enabled);
        syncAiButton();
        updateDimensionDisplay();
        return;
    }

    setAiOptimization(tab, enabled);
    if (tab === 'stamp') {
        renderStampPreview(updateDimensionDisplay);
    } else if (tab === 'engrave') {
        syncPendingSketchIfNeeded(processCallbacks);
        renderEngravePreview(true, processCallbacks.onStampUpdate);
        syncUIWithCurrentPart();
    } else {
        processImage({ ...processCallbacks, forceFullPipeline: true });
        syncUIWithCurrentPart();
    }
    syncAiButton();
});

// 기본값 초기화 (모든 탭에서 즉각 원본/기본값으로 복원 및 전체 파이프라인 갱신)
els.reset.addEventListener('click', () => {
    if (state.currentTab === 'coloring') {
        if (setColoringOptimization(false)) resetCanvasZoom();
        syncAiButton();
        updateDimensionDisplay();
        return;
    }

    partMaskPreview.clearSelection();
    resetControlMaskSizes(state.currentTab);
    clearAiOptimizations(state.currentTab);
    syncAiButton();
    clearAllOverlays();
    resetCanvasZoom();

    if (state.currentTab === 'stamp') {
        state.stampErased = null;
        state.stampEraseHistory = [];
        state.stampEraseRedo = [];
        state.stampLayers = Array.of();
        state.stampTextPlacementIndex = 0;
        ensureImageStampLayer();
        state.activeStampLayerId = state.stampLayers.at(0).id;
        state.stampInvert = false;
        els.stampInvertBtn.classList.remove('active');
        state.stampColor = '#000000';
        inkTemporaryColors.stamp.clearSelection();
        renderStampLayerRows();
        renderStampPreview(updateDimensionDisplay);
        return;
    }

    if (state.currentTab === 'engrave') {
        initEngraveConfigs();
        state.svgThresh = ENGRAVE_SLIDER.defaultValue;
        state.engraveErased = null;
        state.engraveEraseHistory = [];
        state.engraveEraseRedo = [];
        syncPartToggles();
        syncUIWithCurrentPart();
        inkTemporaryColors.engrave.clearSelection();
        setInkColor('#000000', true);
        return;
    }

    state.currentPart = 'all';
    if (state.currentTab === 'photo') {
        initPhotoConfigs();
        state.showFaceAccessories = true;
        syncFaceAccessoryControl();
        regionEditor.sync();
        els.bgRemoveChk.checked = false;
        els.bgRemoveLabel.classList.remove('active');
        document.querySelectorAll('.part-enable').forEach((c) => {
            c.checked = Boolean(state.photoPartEnabled[c.dataset.part]);
        });
    } else {
        initSketchConfigs();
        document.querySelectorAll('.part-enable').forEach((c) => {
            c.checked = Boolean(state.partEnabled[c.dataset.part]);
        });
    }
    syncUIWithCurrentPart();
    if (state.sourceCanvasSafe) {
        processImage({ ...processCallbacks, forceFullPipeline: true });
    }
});

function refreshAccessoryVisibility() {
    syncFaceAccessoryControl();
    scheduleProcessImage(processCallbacks);
}

const regionEditor = initRegionEditor({
    onVisibilityChange: syncBackgroundCheckboxAvailability,
    onApply(kind) {
        if (kind === 'background') {
            els.bgRemoveChk.checked = true;
            refreshBackgroundRemoval();
        } else {
            refreshAccessoryVisibility();
        }
    },
    onDraftChange(kind) {
        if (kind === 'accessory' && !state.showFaceAccessories) {
            regionEditor.commitDraft(kind);
            refreshAccessoryVisibility();
        }
    }
});
regionEditor.sync();

// 하위 UI 모듈 이벤트 연결 및 초기 실행
initViewportEvents({ onRenderStampRows: renderStampLayerRows });
initPreviewWatermark(updateDimensionDisplay);
initStampUIEvents();
els.stampLayerList.addEventListener('faceline:stamp-layers-changed', syncImageControlAvailability);
initExportEvents();
initColoringPalette((tool) => {
    const enableEraser = tool === 'eraser' && Boolean(state.sourceCanvasSafe);
    if (state.eraserMode !== enableEraser) setEraserMode(enableEraser);
});
goToSlide(state.currentSlide);
initAI();
