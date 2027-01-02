import { state, isColoringPreview } from '../core/state.js';
import { els } from '../core/dom.js';
import { getActiveStampLayer, getImageStampLayer, getStampArtworkScale, getStampPreset, renderStampPreview } from '../engines/stamp-engine.js';
import { clearAllOverlays, startEraseAt, moveEraseAt, endErase, getIsErasing } from '../engines/eraser-engine.js';
import { TAB_LIST } from '../config/tab-config.js';
import { clampStampImageScale, STAMP_PRINT_DPI } from '../config/stamp-config.js';
import { ENGRAVE_SLIDER } from '../config/sliders-config.js';
import { createControlCard } from './slider-factory.js';
import { getPreviewDimensionsWithWatermark, updatePreviewWatermark } from './preview-watermark.js';
import { getPreviewPaper, initPreviewSettings } from './preview-settings.js';
import { getPaperSize } from '../engines/paper-export.js';

export const SIZE_UNITS = ['px', 'mm', 'cm'];

let isZoomPanning = false, panStartX = 0, panStartY = 0, panOriginX = 0, panOriginY = 0, isSpacePressed = false;
let draggingStampLayer = null, stampDragStartX = 0, stampDragStartY = 0;
let pinchStartDist = 0, pinchStartScale = 1, isTouchPanning = false;
let pinchMidX = 0, pinchMidY = 0;
let displayedDimensions = { w: 0, h: 0 };
const initialZoom = { zoomScale: 1, zoomPanX: 0, zoomPanY: 0 };
const savedZoom = { image: initialZoom, stamp: initialZoom };

function getStampZoomLayer() {
    const layer = getActiveStampLayer();
    return state.eraserMode || layer?.type === 'text' ? null : layer;
}

export function canZoomViewport() {
    return Boolean(state.sourceCanvasSafe) ||
        (state.currentTab === 'stamp' && state.stampLayers.some((layer) => layer.type === 'border'));
}

function isColoringBrushActive() {
    return isColoringPreview() && !state.eraserMode && state.coloringTool !== 'fill' && state.coloringTool !== 'eraser';
}

function formatDimension(value, unit) {
    if (unit === 'px') return String(Math.round(value));
    if (unit === 'mm') return value.toFixed(value >= 100 ? 0 : 1);
    return value.toFixed(value >= 10 ? 1 : 2);
}

function getPaperImageSize(canvas, image, unit) {
    const { clientWidth, clientHeight } = els.sliderViewport;
    if (!canvas?.width || !canvas.height || !image || !clientWidth || !clientHeight) return { w: 0, h: 0 };

    const paper = getPreviewPaper();
    const unitScale = unit === 'px' ? STAMP_PRINT_DPI / 25.4 : unit === 'cm' ? 0.1 : 1;
    let scaleX = canvas.clientWidth / canvas.width;
    let scaleY = canvas.clientHeight / canvas.height;
    if (canvas !== els.stampCanvas) scaleX = scaleY = Math.min(scaleX, scaleY);
    return {
        w: image.dw * scaleX * state.zoomScale / clientWidth * paper.width * unitScale,
        h: image.dh * scaleY * state.zoomScale / clientHeight * paper.height * unitScale
    };
}

export function updateDimensionDisplay() {
    if (!els.dimWInput || !els.dimHInput) return;
    const stampPreset = state.currentTab === 'stamp' ? getStampPreset() : null;
    if (stampPreset) {
        const unit = SIZE_UNITS[state.sizeUnitIdx];
        const pixelsPerMm = STAMP_PRINT_DPI / 25.4;
        const unitScale = unit === 'px' ? pixelsPerMm : unit === 'cm' ? 0.1 : 1;
        state.lastDimPx = { w: stampPreset.width * pixelsPerMm, h: stampPreset.height * pixelsPerMm };
        displayedDimensions = { w: stampPreset.width * unitScale, h: stampPreset.height * unitScale };
        els.dimWInput.value = formatDimension(displayedDimensions.w, unit);
        els.dimHInput.value = formatDimension(displayedDimensions.h, unit);
        return;
    }
    let wPx = 0, hPx = 0;
    let canvas, image, visibleImage;

    if (state.currentSlide === 4 && els.stampCanvas && els.stampCanvas.width > 0) {
        canvas = els.stampCanvas;
        let x = 0, y = 0;
        const borderLayers = state.stampLayers.filter((l) => l.type === 'border');
        if (borderLayers.length > 0) {
            const outer = borderLayers.slice().sort((a, b) => b.size - a.size)[0];
            const side = Math.min(canvas.width, canvas.height);
            const maxR = Math.max(20, (side / 2) - (outer.thick || 6) - 12);
            const pct = (outer.size || 95) / 100;
            let rx = maxR * pct, ry = maxR * pct;
            if (outer.shape === 'ovalH') ry *= 0.72;
            else if (outer.shape === 'ovalV') rx *= 0.72;
            wPx = rx * 2;
            hPx = ry * 2;
            x = canvas.width / 2 - rx;
            y = canvas.height / 2 - ry;
        } else if (state.stampMeta && state.stampMeta.dw > 0) {
            ({ dx: x, dy: y, dw: wPx, dh: hPx } = state.stampMeta);
            visibleImage = state.stampMeta.inkBounds;
        } else {
            wPx = canvas.width;
            hPx = canvas.height;
        }
        image = { dx: x, dy: y, dw: wPx, dh: hPx };
        ({ width: wPx, height: hPx } = getPreviewDimensionsWithWatermark(canvas, image));
    } else {
        canvas = isColoringPreview() ? els.coloringCanvas :
            state.currentSlide === 0 ? els.origCanvas : state.currentSlide === 1 ? els.sketchCanvas : els.engraveCanvas;
        if (canvas?.width > 0) {
            image = { dx: 0, dy: 0, dw: canvas.width, dh: canvas.height };
            const { width, height } = getPreviewDimensionsWithWatermark(canvas, image);
            wPx = width * state.zoomScale;
            hPx = height * state.zoomScale;
        }
    }

    state.lastDimPx = { w: wPx, h: hPx };
    const unit = SIZE_UNITS[state.sizeUnitIdx];
    displayedDimensions = getPaperImageSize(canvas, visibleImage ?? image, unit);
    if (document.activeElement !== els.dimWInput) els.dimWInput.value = formatDimension(displayedDimensions.w, unit);
    if (document.activeElement !== els.dimHInput) els.dimHInput.value = formatDimension(displayedDimensions.h, unit);
}

export function updateZoomBadge() {
    if (els.zoomPctText && document.activeElement !== els.zoomPctText) {
        if (state.currentSlide === 4) {
            const active = getStampZoomLayer();
            if (active && active.type === 'image') {
                els.zoomPctText.value = (active.scalePct || 100) + '%';
                updateDimensionDisplay();
                return;
            }
            if (active && active.type === 'border') {
                els.zoomPctText.value = (active.size || 95) + '%';
                updateDimensionDisplay();
                return;
            }
        }
        els.zoomPctText.value = Math.round(state.zoomScale * 100) + '%';
    }
    updateDimensionDisplay();
}

function getActiveCanvasWrap() {
    return els.sliderViewport.querySelectorAll('.slide-item')[state.currentSlide]?.querySelector('.canvas-wrap');
}

function getZoomedCanvasBounds(wrap, canvas) {
    const scale = state.zoomScale;
    const width = (canvas?.offsetWidth || wrap.offsetWidth) * scale;
    const height = (canvas?.offsetHeight || wrap.offsetHeight) * scale;
    return {
        width,
        height,
        left: (wrap.clientWidth * scale - width) / 2,
        top: (wrap.clientHeight * scale - height) / 2
    };
}

function clampZoomPan() {
    if (Math.abs(state.zoomScale - 1) < 0.001) {
        state.zoomScale = 1;
        state.zoomPanX = 0;
        state.zoomPanY = 0;
        return;
    }
    const curWrap = getActiveCanvasWrap();
    if (!curWrap) return;

    const ac = curWrap.querySelector('canvas');
    if (state.currentSlide === 4 && ac?.width && ac.height) {
        const viewScale = Math.min(ac.clientWidth / ac.width, ac.clientHeight / ac.height);
        const overflow = Math.max(0, state.zoomScale - 1) * viewScale / 2;
        const maxX = ac.width * overflow, maxY = ac.height * overflow;
        state.zoomPanX = Math.max(-maxX, Math.min(maxX, state.zoomPanX));
        state.zoomPanY = Math.max(-maxY, Math.min(maxY, state.zoomPanY));
        return;
    }
    const { clientWidth, clientHeight } = els.sliderViewport;
    const { width, height, left, top } = getZoomedCanvasBounds(curWrap, ac);

    state.zoomPanX = width <= clientWidth
        ? (clientWidth - width) / 2 - left
        : Math.max(clientWidth - width - left, Math.min(-left, state.zoomPanX));
    state.zoomPanY = height <= clientHeight
        ? (clientHeight - height) / 2 - top
        : Math.max(clientHeight - height - top, Math.min(-top, state.zoomPanY));
}

export function syncImageZoomTransform() {
    const { currentTab, currentSlide, zoomScale, zoomPanX, zoomPanY } = state;
    const transform = currentTab === 'stamp' || zoomScale === 1 ? '' :
        `translate(${zoomPanX}px, ${zoomPanY}px) scale(${zoomScale})`;
    els.sliderTrack.querySelectorAll('.canvas-wrap').forEach((wrap, index) => {
        const value = index === currentSlide ? transform : '';
        wrap.style.transformOrigin = value ? '0 0' : '';
        wrap.style.transform = value;
    });
}

export function applyCanvasZoomTransform() {
    clampZoomPan();
    syncImageZoomTransform();
    clearAllOverlays();
    if (state.currentSlide === 4) renderStampPreview(updateDimensionDisplay);
    else updatePreviewWatermark();
}

export function switchViewportZoom(nextTab) {
    const previous = state.currentTab === 'stamp' ? 'stamp' : 'image';
    const next = nextTab === 'stamp' ? 'stamp' : 'image';
    if (previous === next) return;
    const { zoomScale, zoomPanX, zoomPanY } = state;
    savedZoom[previous] = { zoomScale, zoomPanX, zoomPanY };
    Object.assign(state, savedZoom[next]);
}

export function resetCanvasZoom({ allViews = false } = {}) {
    if (allViews) savedZoom.image = savedZoom.stamp = initialZoom;
    Object.assign(state, initialZoom);
    applyCanvasZoomTransform();
    updateZoomBadge();
}

function setCenteredImageZoom(scale) {
    const wrap = getActiveCanvasWrap();
    if (!wrap) return;
    state.zoomScale = scale;
    const { clientWidth, clientHeight } = els.sliderViewport;
    const { width, height, left, top } = getZoomedCanvasBounds(wrap, wrap.querySelector('canvas'));
    state.zoomPanX = (clientWidth - width) / 2 - left;
    state.zoomPanY = (clientHeight - height) / 2 - top;
    applyCanvasZoomTransform();
}

function zoomStampView(nextScale, x, y, previousX = x, previousY = y) {
    const rect = els.stampCanvas.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2, centerY = rect.top + rect.height / 2;
    const ratio = nextScale / state.zoomScale;
    state.zoomPanX = x - centerX - (previousX - centerX - state.zoomPanX) * ratio;
    state.zoomPanY = y - centerY - (previousY - centerY - state.zoomPanY) * ratio;
    state.zoomScale = nextScale;
    applyCanvasZoomTransform();
    updateZoomBadge();
}

function tryStartStampLayerDrag(clientX, clientY) {
    if (state.currentSlide !== 4 || state.eraserMode || !els.stampCanvas ||
        els.stampCanvas.parentElement.classList.contains('region-editing')) return false;
    const activeLayer = getActiveStampLayer();
    if (!activeLayer || activeLayer.locked) return false;

    if ((activeLayer.type === 'text' && (activeLayer.text || '').trim()) || activeLayer.type === 'image') {
        draggingStampLayer = activeLayer;
        stampDragStartX = clientX;
        stampDragStartY = clientY;
        activeLayer._origOffX = activeLayer.offX || 0;
        activeLayer._origOffY = activeLayer.offY || 0;
        return true;
    }
    return false;
}

function moveStampLayerDrag(clientX, clientY) {
    const layer = draggingStampLayer;
    if (!layer || !els.stampCanvas) return false;
    const rect = els.stampCanvas.getBoundingClientRect();
    const viewScale = Math.min(rect.width / els.stampCanvas.width, rect.height / els.stampCanvas.height);
    const ds = viewScale > 0 ? 1 / (viewScale * state.zoomScale * getStampArtworkScale()) : 1;
    const direction = layer.type === 'text' ? layer.textDir || 'horizontal' : null;
    const nextX = direction === 'horizontal' ? 0 : layer._origOffX + (clientX - stampDragStartX) * ds;
    const nextY = direction === 'vertical' ? 0 : layer._origOffY + (clientY - stampDragStartY) * ds;

    if (layer.offX === nextX && layer.offY === nextY) return true;
    layer.offX = nextX;
    layer.offY = nextY;

    renderStampPreview(updateDimensionDisplay);
    return true;
}

function measureEditorLayout(app, imagePanel, previewArea, width, includeStamp) {
    const layout = document.createElement('div');
    layout.className = app.className;
    layout.inert = true;
    Object.assign(layout.style, { position: 'absolute', top: '0', visibility: 'hidden', width: `${width}px` });

    const panel = imagePanel.cloneNode(false);
    const emptyPreviewArea = previewArea.cloneNode(false);
    emptyPreviewArea.style.height = '0';
    const dimensions = imagePanel.querySelector('.slide-dots-row').cloneNode(true);
    panel.append(imagePanel.querySelector('.slide-header').cloneNode(true), emptyPreviewArea, dimensions);

    const actions = app.querySelector('.photo-action-buttons').cloneNode(true);
    const controls = app.querySelector('.editor-controls').cloneNode(true);
    // Measure the standard controls even when the current tab has not rendered them.
    const noop = () => {};
    controls.querySelector('#controlsSlider').replaceChildren(createControlCard(ENGRAVE_SLIDER, state.svgThresh, noop));
    controls.querySelector('#coloringRefreshBtn').hidden = true;
    if (includeStamp) {
        // On touch layouts, budget for the image row without reserving space for user-added layers.
        const stampRows = controls.querySelector('#stampLayerList');
        while (stampRows.children.length > 1) stampRows.lastElementChild.remove();
    }
    actions.querySelectorAll('[aria-expanded]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
    layout.append(panel, actions, controls);
    document.body.append(layout);

    const top = layout.getBoundingClientRect().top;
    let height = 0;
    for (const tab of TAB_LIST) {
        if (!includeStamp && tab.id === 'stamp') continue;
        layout.dataset.tab = tab.id;
        layout.toggleAttribute('data-slide-controls', Boolean(tab.slideControls));
        layout.dataset.showParts = String(tab.showAdjustList);
        layout.dataset.showEraser = String(tab.showEraser);
        height = Math.max(height, controls.getBoundingClientRect().bottom - top);
    }
    layout.remove();
    return Math.ceil(height + app.getBoundingClientRect().top + window.scrollY);
}

function fitImageViewport() {
    const { appContainer: app, sliderViewport: viewport } = els;
    const previewArea = viewport.parentElement;
    const imagePanel = previewArea.parentElement;
    const actions = app.querySelector('.photo-action-buttons');
    const controls = app.querySelector('.editor-controls');
    const exportArea = app.querySelector('.export-area');
    let controlsHeight;
    let measuredWidth;
    let measuredCompactLayout;
    let measuredFitExport;
    let previewAreaHeight;
    let previewHeight;
    let previewWidth;
    const minPreviewHeight = 120;
    let frame;
    const compactLayout = window.matchMedia('(max-height: 700px)');

    function updateHeight() {
        frame = null;
        const width = app.clientWidth;
        const appStyle = getComputedStyle(app);
        const fitExportPanel = appStyle.getPropertyValue('--fit-export-panel').trim() === '1';
        const fitSettingsPanel = appStyle.getPropertyValue('--fit-settings-panel').trim() === '1';
        if (!fitSettingsPanel && (measuredWidth !== width || measuredCompactLayout !== compactLayout.matches || measuredFitExport !== fitExportPanel)) {
            controlsHeight = measureEditorLayout(app, imagePanel, previewArea, width, !fitExportPanel);
            measuredWidth = width;
            measuredCompactLayout = compactLayout.matches;
            measuredFitExport = fitExportPanel;
        }
        const screenHeight = window.visualViewport?.scale === 1 ? window.visualViewport.height : window.innerHeight;
        const panelGap = parseFloat(appStyle.getPropertyValue('--panel-gap'));
        const exportHeight = fitExportPanel
            ? exportArea.getBoundingClientRect().height + parseFloat(getComputedStyle(document.body).paddingBottom)
            : 0;
        const reservedExportHeight = fitExportPanel ? exportHeight + panelGap : 0;
        const previewBorders = previewArea.offsetHeight - previewArea.clientHeight;
        const reservedPanelHeight = fitSettingsPanel
            ? actions.getBoundingClientRect().bottom + window.scrollY - previewArea.offsetHeight
            : controlsHeight;
        const availableHeight = Math.max(minPreviewHeight, Math.floor(screenHeight - reservedPanelHeight - reservedExportHeight - previewBorders));
        if (previewAreaHeight !== availableHeight) {
            previewAreaHeight = availableHeight;
            previewArea.style.setProperty('--photo-preview-height', `${availableHeight}px`);
        }
        const paper = getPreviewPaper();
        const horizontalBorders = viewport.offsetWidth - viewport.clientWidth;
        const verticalBorders = viewport.offsetHeight - viewport.clientHeight;
        const referencePaper = getPaperSize('a4', 'auto', paper);
        const scale = Math.min(
            (previewArea.clientWidth - horizontalBorders) / Math.max(paper.width, referencePaper.width),
            (availableHeight - verticalBorders) / Math.max(paper.height, referencePaper.height)
        );
        const paperWidth = paper.width * scale + horizontalBorders;
        const height = paper.height * scale;
        const section = els.svgSection;
        if (appStyle.getPropertyValue('--fit-stamp-panel').trim() === '1' && section.getClientRects().length) {
            const fixedHeight = controls.getBoundingClientRect().bottom + window.scrollY - section.getBoundingClientRect().height;
            const availablePanelHeight = Math.floor(screenHeight - fixedHeight - exportHeight - panelGap);
            const panelMinHeight = `${Math.max(0, availablePanelHeight)}px`;
            if (app.style.getPropertyValue('--stamp-desktop-panel-min-height') !== panelMinHeight) {
                app.style.setProperty('--stamp-desktop-panel-min-height', panelMinHeight);
            }
        }
        if (previewHeight === height && previewWidth === paperWidth) return;
        previewHeight = height;
        previewWidth = paperWidth;
        viewport.style.setProperty('--preview-paper-width', `${paperWidth}px`);
        viewport.style.setProperty('--image-view-height', `${height}px`);
        if (state.currentTab === 'stamp' || state.zoomScale !== 1) applyCanvasZoomTransform();
    }
    function scheduleHeight() {
        if (frame == null) frame = requestAnimationFrame(updateHeight);
    }
    window.addEventListener('resize', scheduleHeight);
    window.visualViewport?.addEventListener('resize', scheduleHeight);
    const panelSizes = new ResizeObserver(scheduleHeight);
    panelSizes.observe(exportArea, { box: 'border-box' });
    panelSizes.observe(actions, { box: 'border-box' });
    panelSizes.observe(controls, { box: 'border-box' });
    new MutationObserver(scheduleHeight).observe(app, { attributeFilter: ['data-tab'] });
    scheduleHeight();
    return scheduleHeight;
}

function initDotSwipe() {
    const dots = els.appContainer.querySelector('.slide-dots');
    let start;
    let suppressClick = false;

    dots.addEventListener('pointerdown', (event) => {
        suppressClick = false;
        start = event.isPrimary && event.button === 0
            ? { id: event.pointerId, x: event.clientX, y: event.clientY }
            : undefined;
    });

    window.addEventListener('pointerup', (event) => {
        if (start?.id !== event.pointerId) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        start = undefined;
        if (Math.abs(dx) < 24 || Math.abs(dx) <= Math.abs(dy)) return;

        suppressClick = true;
        const current = dots.querySelector('.dot.active');
        const next = dx < 0 ? current?.nextElementSibling : current?.previousElementSibling;
        next?.click();
    });

    window.addEventListener('pointercancel', (event) => {
        if (start?.id === event.pointerId) start = undefined;
    });

    dots.addEventListener('click', (event) => {
        if (!suppressClick || event.detail === 0) return;
        suppressClick = false;
        event.stopPropagation();
    }, { capture: true });
}

function initControlPanelSwipe() {
    const app = els.appContainer;
    const scroller = app.querySelector('.editor-controls');
    const first = scroller.querySelector('#inkControlPanel');
    const secondByTab = {
        engrave: scroller.querySelector('#engraveAdjustmentPanel'),
        stamp: els.svgSection
    };
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let start;

    function showPanel(next, moveFocus = false) {
        const second = secondByTab[state.currentTab];
        if (!second || !app.hasAttribute('data-slide-controls')) return;
        const panel = next ? second : first;
        if (!panel.getClientRects().length) return;
        if (moveFocus) {
            const arrow = next ? second.querySelector('.control-panel-prev') : first.querySelector(`[aria-controls="${second.id}"]`);
            arrow.focus({ preventScroll: true });
        }
        scroller.scrollTo({ top: panel.offsetTop, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    }

    scroller.addEventListener('click', (event) => {
        const arrow = event.target.closest('.control-panel-arrow');
        if (arrow) showPanel(arrow.classList.contains('control-panel-next'), true);
    });

    scroller.addEventListener('pointerdown', (event) => {
        if (!app.hasAttribute('data-slide-controls') || event.pointerType !== 'mouse' || event.button !== 0 ||
            event.target.closest('button, input, select, label, .part-chip, .stamp-layer-list')) return;
        start = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });

    window.addEventListener('pointerup', (event) => {
        if (start?.id !== event.pointerId) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        start = undefined;
        if (Math.abs(dy) >= 24 && Math.abs(dy) > Math.abs(dx)) showPanel(dy < 0);
    });

    window.addEventListener('pointercancel', (event) => {
        if (start?.id === event.pointerId) start = undefined;
    });

    scroller.addEventListener('keydown', (event) => {
        if (!app.hasAttribute('data-slide-controls') || event.target !== scroller) return;
        if (!['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(event.key)) return;
        event.preventDefault();
        showPanel(event.key === 'ArrowDown' || event.key === 'PageDown');
    });
}

export function initViewportEvents({ onRenderStampRows }) {
    initPreviewSettings(fitImageViewport(), (presetChanged) => {
        const imageLayer = getImageStampLayer();
        if (presetChanged && getStampPreset() && imageLayer) {
            Object.assign(imageLayer, { scalePct: 100, offX: 0, offY: 0 });
        }
        applyCanvasZoomTransform();
        onRenderStampRows?.();
        updateZoomBadge();
    });
    initDotSwipe();
    initControlPanelSwipe();
    const applyManualDimensionInput = (changedAxis) => {
        if (!state.sourceCanvasSafe && state.currentSlide !== 4) return;
        const inp = changedAxis === 'w' ? els.dimWInput : els.dimHInput;
        const target = Number(inp.value);
        const current = displayedDimensions[changedAxis];
        if (!(target > 0) || !(current > 0)) {
            updateDimensionDisplay();
            return;
        }
        const ratio = target / current;
        if (state.currentSlide === 4) {
            const borderLayers = state.stampLayers.filter((l) => l.type === 'border');
            if (borderLayers.length > 0) {
                borderLayers.forEach((b) => {
                    if (!b.locked) b.size = Math.max(10, Math.min(10000, Math.round((b.size || 95) * ratio)));
                });
            } else {
                const imgL = getImageStampLayer();
                if (imgL && !imgL.locked) imgL.scalePct = clampStampImageScale((imgL.scalePct || 100) * ratio);
            }
            if (onRenderStampRows) onRenderStampRows();
            renderStampPreview(updateDimensionDisplay);
            updateZoomBadge();
        } else {
            setCenteredImageZoom(Math.max(0.1, Math.min(100, state.zoomScale * ratio)));
            updateZoomBadge();
        }
    };

    const dimInputs = [els.dimWInput, els.dimHInput];
    dimInputs.forEach((inp, idx) => {
        if (!inp) return;
        const nextField = idx === 0 ? els.dimHInput : els.zoomPctText;
        let originalValue;

        inp.addEventListener('focus', () => {
            originalValue = inp.value;
            inp.select();
        });
        inp.addEventListener('input', () => {
            inp.value = inp.value.replace(/[^0-9.]/g, '').slice(0, inp.maxLength);
        });
        inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                e.preventDefault();
                if (nextField) nextField.focus();
                else inp.blur();
            }
        });
        inp.addEventListener('blur', () => {
            if (inp.value !== originalValue) applyManualDimensionInput(idx === 0 ? 'w' : 'h');
            else updateDimensionDisplay();
        });
    });

    if (els.unitToggleBtn) {
        els.unitToggleBtn.addEventListener('click', () => {
            state.sizeUnitIdx = (state.sizeUnitIdx + 1) % SIZE_UNITS.length;
            els.unitToggleBtn.textContent = SIZE_UNITS[state.sizeUnitIdx];
            updateDimensionDisplay();
        });
    }

    if (els.zoomPctText) {
        let originalValue;
        els.zoomPctText.addEventListener('focus', () => {
            els.zoomPctText.value = els.zoomPctText.value.replace(/[^0-9]/g, '');
            originalValue = els.zoomPctText.value;
            els.zoomPctText.select();
        });
        els.zoomPctText.addEventListener('input', () => {
            els.zoomPctText.value = els.zoomPctText.value.replace(/[^0-9]/g, '').slice(0, 5);
        });

        els.zoomPctText.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                els.zoomPctText.blur();
            }
        });

        els.zoomPctText.addEventListener('blur', () => {
            if (!canZoomViewport()) {
                updateZoomBadge();
                return;
            }
            const rawNum = parseInt(els.zoomPctText.value.replace(/[^0-9]/g, ''), 10);
            if (!isNaN(rawNum) && rawNum > 0) {
                if (state.currentSlide === 4) {
                    const active = getStampZoomLayer();
                    if (active && !active.locked) {
                        if (active.type === 'image') active.scalePct = clampStampImageScale(rawNum);
                        else if (active.type === 'border') active.size = Math.max(10, Math.min(10000, rawNum));
                        if (onRenderStampRows) onRenderStampRows();
                        renderStampPreview(updateDimensionDisplay);
                    } else if (!active) {
                        state.zoomScale = Math.max(10, Math.min(10000, rawNum)) / 100;
                        applyCanvasZoomTransform();
                    }
                } else if (els.zoomPctText.value !== originalValue) {
                    const clampedPct = Math.max(10, Math.min(10000, rawNum));
                    setCenteredImageZoom(clampedPct / 100);
                }
            }
            updateZoomBadge();
        });
    }

    els.sliderViewport.addEventListener('wheel', (e) => {
        if (state.currentTab === 'stamp' && state.stampFill) return;
        if (!canZoomViewport() || !e.deltaY) return;
        e.preventDefault();
        e.stopPropagation();
        const zf = e.deltaY < 0 ? 1.18 : 1 / 1.18;

        if (state.currentSlide === 4) {
            const active = getStampZoomLayer();
            if (active && active.locked) return;
            if (active && active.type === 'image') {
                active.scalePct = clampStampImageScale((active.scalePct || 100) * zf);
                if (onRenderStampRows) onRenderStampRows();
                renderStampPreview(updateDimensionDisplay);
                updateZoomBadge();
                return;
            }
            if (active && active.type === 'border') {
                active.size = Math.max(10, Math.min(10000, Math.round((active.size || 95) * zf)));
                if (onRenderStampRows) onRenderStampRows();
                renderStampPreview(updateDimensionDisplay);
                updateZoomBadge();
                return;
            }
            const nextScale = Math.max(0.1, Math.min(100, state.zoomScale * zf));
            if (nextScale !== state.zoomScale) zoomStampView(nextScale, e.clientX, e.clientY);
            if (state.eraserMode) moveEraseAt(e.clientX, e.clientY);
            return;
        }

        const curItem = els.sliderViewport.querySelectorAll('.slide-item')[state.currentSlide];
        const curWrap = curItem ? curItem.querySelector('.canvas-wrap') : null;
        if (!curWrap) return;

        const wRect = curWrap.getBoundingClientRect();
        const lx = (e.clientX - wRect.left) / state.zoomScale;
        const ly = (e.clientY - wRect.top) / state.zoomScale;
        const nextScale = Math.max(1, Math.min(100, state.zoomScale * zf));
        if (Math.abs(nextScale - state.zoomScale) < 0.0001) return;

        state.zoomPanX = e.clientX - (wRect.left - state.zoomPanX) - lx * nextScale;
        state.zoomPanY = e.clientY - (wRect.top - state.zoomPanY) - ly * nextScale;
        state.zoomScale = nextScale;
        applyCanvasZoomTransform();
        updateZoomBadge();
        if (state.eraserMode) moveEraseAt(e.clientX, e.clientY);
    }, { passive: false, capture: true });

    els.sliderViewport.addEventListener('contextmenu', (e) => {
        if (state.eraserMode || state.zoomScale !== 1 || state.currentSlide === 4) e.preventDefault();
    });

    window.addEventListener('mousedown', (e) => {
        if (state.currentTab === 'stamp' && state.stampFill) return;
        if (e.target.closest?.('dialog[open], .worksheet-reference')) return;
        if (e.button === 0 && e.target.matches?.('#regionEditorOverlay, .part-mask-handle')) return;
        if (e.button === 0 && isColoringBrushActive()) return;
        const r = els.sliderViewport.getBoundingClientRect();
        if (!(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)) return;
        const isPanBtn = (e.button === 2 || e.button === 1 || (e.button === 0 && (!state.eraserMode || isSpacePressed)));

        if (e.button === 0 && !isSpacePressed && tryStartStampLayerDrag(e.clientX, e.clientY)) {
            e.stopPropagation();
            e.preventDefault();
            return;
        }
        const canPan = state.currentSlide === 4 ? state.zoomScale > 1 : state.zoomScale !== 1;
        if (canPan && isPanBtn) {
            endErase();
            clearAllOverlays();
            isZoomPanning = true;
            els.sliderViewport.style.cursor = 'grabbing';
            panStartX = e.clientX;
            panStartY = e.clientY;
            panOriginX = state.zoomPanX;
            panOriginY = state.zoomPanY;
            e.stopPropagation();
            e.preventDefault();
            return;
        }
        if (state.eraserMode && e.button === 0 && startEraseAt(e.clientX, e.clientY)) {
            e.stopPropagation();
            e.preventDefault();
        }
    }, { capture: true });

    window.addEventListener('mousemove', (e) => {
        if (moveStampLayerDrag(e.clientX, e.clientY)) { e.stopPropagation(); return; }
        if (isZoomPanning) {
            state.zoomPanX = panOriginX + (e.clientX - panStartX);
            state.zoomPanY = panOriginY + (e.clientY - panStartY);
            applyCanvasZoomTransform();
            e.stopPropagation();
            return;
        }
        if (state.eraserMode && state.currentSlide > 0) {
            const r = els.sliderViewport.getBoundingClientRect();
            if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
                moveEraseAt(e.clientX, e.clientY);
            } else {
                clearAllOverlays();
            }
        }
    }, { capture: true });

    window.addEventListener('mouseup', () => {
        draggingStampLayer = null;
        if (isZoomPanning) els.sliderViewport.style.cursor = state.eraserMode ? 'none' : '';
        isZoomPanning = false;
        endErase();
    }, { capture: true });

    window.addEventListener('keydown', (e) => { if (e.code === 'Space' && document.activeElement.tagName !== 'INPUT') isSpacePressed = true; });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') isSpacePressed = false; });

    els.sliderViewport.addEventListener('touchstart', (e) => {
        if (state.currentTab === 'stamp' && state.stampFill) return;
        if (e.touches.length === 1 && e.target.closest?.('#regionEditorOverlay, .part-mask-handle, .worksheet-reference')) return;
        if (e.touches.length === 2) {
            endErase(true);
            clearAllOverlays();
            isTouchPanning = false;
            draggingStampLayer = null;
            if (!canZoomViewport()) {
                pinchStartDist = 0;
                return;
            }
            const t1 = e.touches[0], t2 = e.touches[1];
            pinchStartDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
            pinchMidX = (t1.clientX + t2.clientX) * 0.5;
            pinchMidY = (t1.clientY + t2.clientY) * 0.5;
            if (state.currentSlide === 4) {
                const active = getStampZoomLayer();
                pinchStartScale = active?.type === 'image' ? (active.scalePct || 100) :
                    active?.type === 'border' ? (active.size || 95) : state.zoomScale;
            } else {
                pinchStartScale = state.zoomScale;
            }
            e.preventDefault();
            return;
        }
        if (e.touches.length !== 1) return;
        if (isColoringBrushActive()) return;
        const t = e.touches[0];
        if (state.eraserMode && startEraseAt(t.clientX, t.clientY, true)) { e.preventDefault(); return; }
        if (tryStartStampLayerDrag(t.clientX, t.clientY)) { e.stopPropagation(); return; }
        if (state.zoomScale > 1.01) {
            isTouchPanning = true;
            panStartX = t.clientX;
            panStartY = t.clientY;
            panOriginX = state.zoomPanX;
            panOriginY = state.zoomPanY;
            e.stopPropagation();
        }
    }, { passive: false, capture: true });

    els.sliderViewport.addEventListener('touchmove', (e) => {
        if (e.touches.length === 2 && pinchStartDist > 0 && canZoomViewport()) {
            const t1 = e.touches[0], t2 = e.touches[1];
            const ratio = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) / pinchStartDist;
            if (state.currentSlide === 4) {
                const active = getStampZoomLayer();
                if (!active) {
                    const midX = (t1.clientX + t2.clientX) * 0.5, midY = (t1.clientY + t2.clientY) * 0.5;
                    const nextScale = Math.max(0.1, Math.min(100, pinchStartScale * ratio));
                    zoomStampView(nextScale, midX, midY, pinchMidX, pinchMidY);
                    pinchMidX = midX;
                    pinchMidY = midY;
                } else if (!active.locked) {
                    if (active.type === 'image') active.scalePct = clampStampImageScale(pinchStartScale * ratio);
                    else if (active.type === 'border') active.size = Math.max(10, Math.min(10000, Math.round(pinchStartScale * ratio)));
                    if (onRenderStampRows) onRenderStampRows();
                    renderStampPreview(updateDimensionDisplay);
                    updateZoomBadge();
                }
                e.preventDefault();
                return;
            }
            const midX = (t1.clientX + t2.clientX) * 0.5, midY = (t1.clientY + t2.clientY) * 0.5;
            const curItem = els.sliderViewport.querySelectorAll('.slide-item')[state.currentSlide];
            const curWrap = curItem ? curItem.querySelector('.canvas-wrap') : null;
            if (curWrap) {
                const wRect = curWrap.getBoundingClientRect();
                // 직전 두 손가락의 중심 아래에 있던 사진 지점이 새 중심을 따라가도록 한다.
                const lx = (pinchMidX - wRect.left) / state.zoomScale;
                const ly = (pinchMidY - wRect.top) / state.zoomScale;
                const nextScale = Math.max(1, Math.min(100, pinchStartScale * ratio));
                state.zoomPanX = midX - (wRect.left - state.zoomPanX) - lx * nextScale;
                state.zoomPanY = midY - (wRect.top - state.zoomPanY) - ly * nextScale;
                pinchMidX = midX;
                pinchMidY = midY;
                state.zoomScale = nextScale;
                applyCanvasZoomTransform();
                updateZoomBadge();
            }
            e.preventDefault();
            return;
        }
        if (!e.touches.length) return;
        const t = e.touches[0];
        if (getIsErasing()) { moveEraseAt(t.clientX, t.clientY); e.preventDefault(); return; }
        if (moveStampLayerDrag(t.clientX, t.clientY)) { e.preventDefault(); e.stopPropagation(); return; }
        if (isTouchPanning && state.zoomScale > 1.01) {
            state.zoomPanX = panOriginX + (t.clientX - panStartX);
            state.zoomPanY = panOriginY + (t.clientY - panStartY);
            applyCanvasZoomTransform();
            e.preventDefault();
            e.stopPropagation();
        }
    }, { passive: false, capture: true });

    const finishTouch = (event) => {
        clearAllOverlays();
        draggingStampLayer = null;
        endErase(event.type === 'touchcancel');
        pinchStartDist = 0;
        isTouchPanning = false;
    };
    els.sliderViewport.addEventListener('touchend', finishTouch, { capture: true });
    els.sliderViewport.addEventListener('touchcancel', finishTouch, { capture: true });
}
