import { state, initSketchConfigs, initPhotoConfigs, initEngraveConfigs, invalidateImageCaches, isColoringPreview } from './core/state.js';
import { els, setupCarouselControls } from './core/dom.js';
import { TAB_BY_IDX } from './config/tab-config.js';
import { PHOTO_SLIDERS_BY_PART, SKETCH_SLIDERS, ENGRAVE_SLIDER, ENGRAVE_SLIDERS_BY_PART } from './config/sliders-config.js';
import { createControlCard, renderSingleBoxSlider } from './ui/slider-factory.js';
import { initAI, runAiDetection } from './engines/ai-engine.js';
import { clearAiOptimizations, isAiOptimized, recordManualSetting, setAiOptimization } from './engines/optimization.js';
import { scheduleProcessImage, syncPendingSketchIfNeeded, processImage, renderEngravePreview, scheduleEngravePreview, syncPendingEngravePreview } from './engines/sketch-engine.js';
import { ensureImageStampLayer, renderStampPreview } from './engines/stamp-engine.js';
import { clearAllOverlays, endErase, syncEraserSizeByTab, updateEraserSize, undoErase } from './engines/eraser-engine.js';
import { initViewportEvents, resetCanvasZoom, updateZoomBadge, updateDimensionDisplay } from './ui/viewport-ui.js';
import { renderStampLayerRows, initStampUIEvents } from './ui/stamp-ui.js';
import { initExportEvents, syncExportButtons } from './exporter.js';
import { getVisibleAccessoryMask, hasFaceAccessoryCandidate } from './engines/face-accessory.js';
import { initRegionEditor } from './ui/region-editor.js';
import { initPartMaskPreview } from './ui/part-mask-preview.js';
import { resetControlMaskSizes } from './engines/control-mask-size.js';
import { renderColoringPage } from './engines/coloring-page.js';
import { initColoringPalette } from './ui/coloring-palette.js';
import { choosePhotoArea } from './ui/photo-crop.js';
const faceAccessoryLabel = document.getElementById('faceAccessoryLabel');
const regionEditorPanel = document.getElementById('regionEditor');
const coloringRefreshBtn = document.getElementById('coloringRefreshBtn');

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
        renderStampPreview(updateDimensionDisplay);
    },
    onDimensionUpdate: () => {
        updateDimensionDisplay();
        partMaskPreview.sync();
    }
};

function syncColoringPreview() {
    if (!isColoringPreview() || !coloringDirty || !state.engraveInk) return true;
    const { width, height } = els.engraveCanvas;
    const refreshed = renderColoringPage(els.engraveCanvas, els.coloringCanvas, state.sourceCanvasSafe, {
        angle: state.photoPartConfigs.all.angle || 0,
        excluded: isAiOptimized('coloring') ? getVisibleAccessoryMask(width, height) : null,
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

els.engraveCanvas.addEventListener('faceline:engrave-redrawn', () => {
    coloringDirty = true;
    if (isColoringPreview()) {
        syncColoringPreview();
        updateDimensionDisplay();
    }
});

/**
 * 현재 탭(사진 / 연필 스케치)과 보정 목록에 맞는 제어 슬라이더 배열을 동적 렌더링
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

    if (state.currentTab === 'photo' || state.currentTab === 'engrave') {
        const engrave = state.currentTab === 'engrave';
        const layouts = engrave ? ENGRAVE_SLIDERS_BY_PART : PHOTO_SLIDERS_BY_PART;
        const configs = engrave ? state.engravePartConfigs : state.photoPartConfigs;
        const enabled = currentPartToggles();
        const schema = layouts[state.currentPart] ?? [];
        schema.forEach((item) => {
            const curVal = configs[state.currentPart][item.key];
            const card = createControlCard(item, curVal, (newVal) => {
                configs[state.currentPart][item.key] = newVal;
                recordManualSetting(state.currentTab, state.currentPart, item.key);
                if (state.currentPart !== 'all' && !enabled[state.currentPart]) {
                    enabled[state.currentPart] = true;
                    const chk = document.querySelector(`.part-enable[data-part="${state.currentPart}"]`);
                    if (chk) chk.checked = true;
                }
                if (!state.sourceCanvasSafe) return;
                if (engrave) scheduleEngravePreview(processCallbacks.onStampUpdate);
                else scheduleProcessImage(processCallbacks);
            });
            partMaskPreview.attachControl(card, item.key);
            els.controlsSlider.appendChild(card);
        });
        refreshCtrlDots(targetPage);
        return;
    }

    // 2. 연필 스케치 탭 제어 슬라이더
    if (state.currentTab === 'sketch') {
        SKETCH_SLIDERS.forEach((item) => {
            if (item.visibleParts && !item.visibleParts.includes(state.currentPart)) return;
            const resolvedItem = item.partLabels
                ? { ...item, label: item.partLabels[state.currentPart] || item.label }
                : item;

            const isPhotoAll = item.store === 'photoAll';
            const curVal = isPhotoAll
                ? state.photoPartConfigs.all[item.key]
                : state.partConfigs[state.currentPart][item.key];

            const card = createControlCard(resolvedItem, curVal, (newVal) => {
                if (isPhotoAll) {
                    state.photoPartConfigs.all[item.key] = newVal;
                    recordManualSetting('photo', 'all', item.key);
                } else {
                    state.partConfigs[state.currentPart][item.key] = newVal;
                    recordManualSetting('sketch', state.currentPart, item.key);
                    if (state.currentPart !== 'all' && !state.partEnabled[state.currentPart]) {
                        state.partEnabled[state.currentPart] = true;
                        const chk = document.querySelector(`.part-enable[data-part="${state.currentPart}"]`);
                        if (chk) chk.checked = true;
                    }
                }
                if (state.sourceCanvasSafe) scheduleProcessImage(processCallbacks);
            });
            partMaskPreview.attachControl(card, item.key);
            els.controlsSlider.appendChild(card);
        });
        refreshCtrlDots(targetPage);
    }
}

// function renderDynamicControlSliders() {
//     if (!els.controlsSlider) return;
//     els.controlsSlider.textContent = '';

//     // 1. 사진 탭 제어 슬라이더
//     if (state.currentTab === 'photo') {
//         const schema = PHOTO_SLIDERS_BY_PART[state.currentPart] || Array.of();
//         schema.forEach((item) => {
//             const curVal = state.photoPartConfigs[state.currentPart][item.key];
//             const card = createControlCard(item, curVal, (newVal) => {
//                 state.photoPartConfigs[state.currentPart][item.key] = newVal;
//                 if (state.currentPart !== 'all' && !state.photoPartEnabled[state.currentPart]) {
//                     state.photoPartEnabled[state.currentPart] = true;
//                     const chk = document.querySelector(`.part-enable[data-part="${state.currentPart}"]`);
//                     if (chk) chk.checked = true;
//                 }
//                 if (state.sourceCanvasSafe) scheduleProcessImage(processCallbacks);
//             });
//             els.controlsSlider.appendChild(card);
//         });
//         refreshCtrlDots(true);
//         return;
//     }

//     // 2. 연필 스케치 탭 제어 슬라이더
//     if (state.currentTab === 'sketch') {
//         SKETCH_SLIDERS.forEach((item) => {
//             if (item.visibleParts && !item.visibleParts.includes(state.currentPart)) return;
//             const resolvedItem = item.partLabels
//                 ? { ...item, label: item.partLabels[state.currentPart] || item.label }
//                 : item;

//             const isPhotoAll = item.store === 'photoAll';
//             const curVal = isPhotoAll
//                 ? state.photoPartConfigs.all[item.key]
//                 : state.partConfigs[state.currentPart][item.key];

//             const card = createControlCard(resolvedItem, curVal, (newVal) => {
//                 if (isPhotoAll) {
//                     state.photoPartConfigs.all[item.key] = newVal;
//                 } else {
//                     state.partConfigs[state.currentPart][item.key] = newVal;
//                     if (state.currentPart !== 'all' && !state.partEnabled[state.currentPart]) {
//                         state.partEnabled[state.currentPart] = true;
//                         const chk = document.querySelector(`.part-enable[data-part="${state.currentPart}"]`);
//                         if (chk) chk.checked = true;
//                     }
//                 }
//                 if (state.sourceCanvasSafe) scheduleProcessImage(processCallbacks);
//             });
//             els.controlsSlider.appendChild(card);
//         });
//         refreshCtrlDots(true);
//     }
// }

function renderEngraveThreshSlider() {
    renderSingleBoxSlider(els.svgThreshBox, ENGRAVE_SLIDER, state.svgThresh, (newVal) => {
        state.svgThresh = newVal;
        recordManualSetting('engrave', 'all', 'svgThresh');
        renderEngravePreview(true, processCallbacks.onStampUpdate);
    });
}

function syncUIWithCurrentPart() {
    els.appContainer.dataset.part = state.currentPart;
    document.querySelectorAll('.part-chip').forEach((chip) => {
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

function setInkColor(hex) {
    const color = hex.toLowerCase();
    if (state.currentTab === 'stamp') {
        state.stampColor = color;
    } else {
        state.engraveColor = color;
        renderEngravePreview(false);
    }
    els.svgColorPicker.value = color;
    els.svgColorHex.textContent = color;
    document.querySelectorAll('.swatch-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.col.toLowerCase() === color);
    });
    renderStampPreview(updateDimensionDisplay);
}

/**
 * 탭 전환 (사진 탭에서 변경된 내용이 있으면 다른 탭 이동 시 즉시 동기화)
 */
function goToSlide(idx) {
    const clampedIdx = Math.max(0, Math.min(TAB_BY_IDX.length - 1, idx));
    const tabCfg = TAB_BY_IDX.at(clampedIdx);
    state.currentSlide = clampedIdx;
    state.currentTab = tabCfg.id;

    if (tabCfg.id !== 'photo') {
        syncPendingSketchIfNeeded(processCallbacks);
    }
    syncPendingEngravePreview();

    els.appContainer.dataset.tab = tabCfg.id;
    syncAiButton();
    syncExportButtons();
    els.appContainer.dataset.showParts = String(tabCfg.showAdjustList);
    const hideEraser = !tabCfg.showEraser || ((tabCfg.id === 'stamp' || tabCfg.id === 'coloring') && !state.sourceCanvasSafe);
    els.appContainer.dataset.showEraser = String(!hideEraser);
    if (hideEraser && state.eraserMode) setEraserMode(false);

    els.sliderTrack.style.transition = 'transform 0.28s cubic-bezier(0.25, 0.8, 0.25, 1)';
    els.sliderTrack.style.transform = `translateX(-${clampedIdx * 100}%)`;

    document.querySelectorAll('.slide-tab').forEach((t) => t.classList.toggle('active', Number(t.dataset.idx) === clampedIdx));
    document.querySelectorAll('.dot').forEach((d) => d.classList.toggle('active', Number(d.dataset.idx) === clampedIdx));

    if (tabCfg.showAdjustList) refreshPartDots();
    renderDynamicControlSliders();
    if (tabCfg.id === 'engrave') renderEngraveThreshSlider();

    renderStampLayerRows();
    syncEraserSizeByTab();

    syncPartToggles();

    const activeColor = tabCfg.id === 'stamp' ? state.stampColor : state.engraveColor;
    els.svgColorPicker.value = activeColor;
    els.svgColorHex.textContent = activeColor;
    document.querySelectorAll('.swatch-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.col.toLowerCase() === activeColor);
    });

    if (tabCfg.id === 'stamp') renderStampPreview(updateDimensionDisplay);
    syncColoringPreview();
    updateZoomBadge();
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
        const isHeic = /heic|heif/i.test(file.type || '') || /\.(heic|heif)$/i.test(file.name || '');
        if (!isHeic) throw error;
        if (!window.heic2any) {
            await new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = './dist/heic2any.min.js';
                script.onload = resolve;
                script.onerror = reject;
                document.head.appendChild(script);
            });
        }
        const converted = await window.heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 });
        return loadImageViaObjectUrl(Array.isArray(converted) ? converted.at(0) : converted);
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
        resetCanvasZoom();
        refreshPartDots(0);

        goToSlide(0); // 사진 탭으로 이동

        // 1. AI 분석 전에 선택한 사진 영역을 먼저 표시
        els.origCanvas.width = safeCvs.width;
        els.origCanvas.height = safeCvs.height;

        const previewCtx = els.origCanvas.getContext('2d');
        previewCtx.drawImage(safeCvs, 0, 0);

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
    if (state.sourceCanvasSafe) scheduleProcessImage(processCallbacks);
}

els.bgRemoveChk.addEventListener('change', refreshBackgroundRemoval);

document.querySelectorAll('.slide-tab, .dot').forEach((btn) => {
    btn.addEventListener('click', () => {
        if (state.eraserMode) return;
        resetCanvasZoom();
        goToSlide(Number(btn.dataset.idx));
    });
});

document.querySelectorAll('.part-chip').forEach((chip) => {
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

document.querySelectorAll('.swatch-btn').forEach((btn) => {
    btn.addEventListener('click', () => setInkColor(btn.dataset.col));
});
els.svgColorPicker.addEventListener('input', (e) => setInkColor(e.target.value));

function setEraserMode(enabled) {
    state.eraserMode = enabled;
    els.eraserToggleBtn.classList.toggle('active', enabled);
    els.sliderViewport.style.cursor = enabled ? 'none' : '';
    els.appContainer.dataset.eraserActive = String(enabled);
    document.querySelectorAll('.slide-tab, .dot').forEach((tabButton) => {
        tabButton.disabled = enabled;
    });
    if (!enabled) {
        endErase();
        clearAllOverlays();
    }
    updateZoomBadge();
}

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

function syncAiButton() {
    const enabled = isAiOptimized(state.currentTab);
    els.aiOptimize.classList.toggle('active', enabled);
    els.aiOptimize.setAttribute('aria-pressed', String(enabled));
}

els.aiOptimize.addEventListener('click', () => {
    if (!state.sourceCanvasSafe) return alert('먼저 사진을 선택해 주세요.');

    const tab = state.currentTab;
    const enabled = !isAiOptimized(tab);
    setAiOptimization(tab, enabled);
    if (tab === 'coloring') {
        const wasPending = !coloringRefreshBtn.hidden;
        coloringDirty = true;
        if (!syncColoringPreview()) {
            setAiOptimization(tab, !enabled);
            coloringRefreshBtn.hidden = !wasPending;
        }
        updateDimensionDisplay();
    } else if (tab === 'stamp') {
        renderStampPreview(updateDimensionDisplay);
    } else if (tab === 'engrave') {
        syncPendingSketchIfNeeded(processCallbacks);
        syncPendingEngravePreview();
        renderEngravePreview(true, processCallbacks.onStampUpdate);
        syncUIWithCurrentPart();
        renderEngraveThreshSlider();
    } else {
        processImage({ ...processCallbacks, forceFullPipeline: true });
        syncUIWithCurrentPart();
    }
    syncAiButton();
});

// 기본값 초기화 (모든 탭에서 즉각 원본/기본값으로 복원 및 전체 파이프라인 갱신)
els.reset.addEventListener('click', () => {
    partMaskPreview.clearSelection();
    resetControlMaskSizes(state.currentTab);
    clearAiOptimizations(state.currentTab);
    syncAiButton();
    clearAllOverlays();
    resetCanvasZoom();

    if (state.currentTab === 'stamp') {
        state.stampErased = null;
        state.stampEraseHistory = [];
        state.stampLayers = Array.of();
        ensureImageStampLayer();
        state.activeStampLayerId = state.stampLayers.at(0).id;
        state.stampInvert = false;
        els.stampInvertBtn.classList.remove('active');
        state.stampColor = '#000000';
        renderStampLayerRows();
        renderStampPreview(updateDimensionDisplay);
        return;
    }

    if (state.currentTab === 'engrave') {
        initEngraveConfigs();
        state.svgThresh = ENGRAVE_SLIDER.defaultValue;
        state.engraveErased = null;
        state.engraveEraseHistory = [];
        syncPartToggles();
        syncUIWithCurrentPart();
        renderEngraveThreshSlider();
        setInkColor('#000000');
        if (state.sourceCanvasSafe) {
            renderEngravePreview(true, processCallbacks.onStampUpdate);
        }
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
initViewportEvents({ onGoToSlide: goToSlide, onRenderStampRows: renderStampLayerRows });
initStampUIEvents();
initExportEvents();
initColoringPalette(() => {
    if (state.eraserMode) setEraserMode(false);
});
goToSlide(state.currentSlide);
initAI();
