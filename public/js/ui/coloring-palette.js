import { els } from '../core/dom.js';
import { isColoringPreview, state } from '../core/state.js';
import { fillColoringRegion, finishColoringStroke, getColoringHistoryAvailability, redoColoringStroke, resetColoringEdits, undoColoringStroke } from '../engines/coloring-page.js';
import { drawColoringBrush, drawColoringToolSample, getColoringBrushDiameter, startColoringBrush } from '../engines/coloring-brush.js';
import { updateEraserSize } from '../engines/eraser-engine.js';
import { hideTouchLoupe, showTouchLoupe } from './touch-loupe.js';
import { initTemporaryColors } from './temporary-colors.js';

export function initColoringPalette(onSelectTool) {
    const swatches = document.getElementById('coloringSwatches');
    const customColors = document.getElementById('coloringCustomColors');
    const currentColor = document.getElementById('coloringColor');
    const inkSwatches = document.querySelectorAll('#inkColorPalette .swatch-btn');
    const colorHex = document.getElementById('coloringColorHex');
    const toolPicker = document.getElementById('coloringToolPicker');
    const toolSummary = toolPicker.querySelector('summary');
    const toolIcon = document.getElementById('coloringToolIcon');
    const tools = document.getElementById('coloringTools');
    const toolButtons = tools.querySelectorAll('[data-tool]');
    const size = document.getElementById('coloringBrushSize');
    const transparency = document.getElementById('coloringBrushTransparency');
    const sizeValue = document.getElementById('coloringBrushSizeValue');
    const transparencyValue = document.getElementById('coloringBrushTransparencyValue');
    const stepButtons = document.querySelectorAll('#coloringBrushTools .step-tri-btn');
    const brushSizeMax = size.max;
    let brushSize = size.valueAsNumber;
    const resetButton = document.getElementById('coloringResetBtn');
    const undoButton = document.getElementById('coloringUndoBtn');
    const redoButton = document.getElementById('coloringRedoBtn');
    const { coloringCanvas: canvas } = els;
    const surface = canvas.parentElement;
    const viewport = els.sliderViewport;
    const guide = document.createElement('div');
    guide.className = 'coloring-brush-guide';
    guide.setAttribute('aria-hidden', 'true');
    guide.hidden = true;
    const pointerIcon = document.createElement('span');
    pointerIcon.className = 'coloring-pointer-icon';
    guide.append(pointerIcon);
    viewport.append(guide);
    let color = inkSwatches[0].dataset.col;
    let tap;
    let stroke;
    const temporaryColors = initTemporaryColors(customColors, currentColor, selectColor);

    function selectColor(next) {
        color = next.toLowerCase();
        if (currentColor.value !== color) currentColor.value = color;
        for (const swatch of swatches.children) {
            swatch.setAttribute('aria-pressed', String(!temporaryColors.hasSelection && swatch.dataset.color === color));
        }
        colorHex.textContent = color;
    }

    inkSwatches.forEach((sourceSwatch) => {
        const value = sourceSwatch.dataset.col.toLowerCase();
        const swatch = document.createElement('button');
        swatch.type = 'button';
        swatch.className = 'swatch-btn';
        swatch.dataset.color = value;
        swatch.style.backgroundColor = value;
        swatch.setAttribute('aria-label', sourceSwatch.title);
        swatch.title = sourceSwatch.title;
        swatch.addEventListener('click', () => {
            temporaryColors.clearSelection();
            selectColor(value);
        });
        swatches.append(swatch);
    });

    selectColor(color);
    resetButton.addEventListener('click', () => {
        finishBrush();
        tap = null;
        resetColoringEdits(canvas);
    });
    undoButton.addEventListener('click', () => undoColoringStroke(canvas));
    redoButton.addEventListener('click', () => redoColoringStroke(canvas));
    canvas.addEventListener('faceline:coloring-redrawn', () => {
        const { reset, undo, redo } = getColoringHistoryAvailability(canvas);
        resetButton.disabled = !reset;
        undoButton.disabled = !undo;
        redoButton.disabled = !redo;
    });

    function syncBrushTools() {
        const selected = tools.querySelector(`[data-tool="${state.coloringTool}"]`);
        for (const button of toolButtons) {
            button.setAttribute('aria-pressed', String(button === selected));
        }
        const icon = selected.querySelector('svg');
        toolIcon.replaceChildren(icon.cloneNode(true));
        pointerIcon.replaceChildren(icon.cloneNode(true));
        const [tipX, tipY] = selected.dataset.hotspot.split(' ').map(Number);
        const { width, height } = icon.viewBox.baseVal;
        pointerIcon.style.transform = `translate(${-tipX / width * 100}%, ${-tipY / height * 100}%)`;
        const name = selected.getAttribute('aria-label');
        toolSummary.setAttribute('aria-label', `색칠 도구 선택, 현재 도구 ${name}`);
        toolSummary.title = name;
        const isEraser = state.coloringTool === 'eraser';
        const isBrush = state.coloringTool !== 'fill' && !isEraser;
        guide.toggleAttribute('data-fill', !isBrush);
        els.appContainer.dataset.coloringBrush = String(isBrush);
        size.max = isEraser ? els.eraserSizeRange.max : brushSizeMax;
        size.value = isEraser ? state.coloringEraserSize : brushSize;
        size.disabled = !isBrush && !isEraser;
        transparency.disabled = !isBrush;
        syncSliderValues();
    }

    function syncSliderValues() {
        sizeValue.value = `${size.value}px`;
        transparencyValue.value = state.coloringTool === 'eraser' ? '—' : `${transparency.value}%`;
        for (const button of stepButtons) {
            const input = document.getElementById(button.dataset.target);
            const limit = button.dataset.dir === '1' ? input.max : input.min;
            button.disabled = input.disabled || input.value === limit;
        }
    }

    function finishBrush(cancel = false) {
        guide.hidden = true;
        if (!stroke) return;
        const { id, brush } = stroke;
        stroke = null;
        finishColoringStroke(canvas, brush.history, cancel);
        hideTouchLoupe();
        if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    }

    function drawActiveStroke(point) {
        if (stroke.start) {
            drawColoringBrush(canvas, stroke.brush, stroke.start);
            stroke.start = null;
        }
        drawColoringBrush(canvas, stroke.brush, point);
    }

    function imagePoint(event) {
        const bounds = canvas.getBoundingClientRect();
        const scale = Math.min(bounds.width / canvas.width, bounds.height / canvas.height);
        if (!(scale > 0)) return null;
        const left = bounds.left + (bounds.width - canvas.width * scale) / 2;
        const top = bounds.top + (bounds.height - canvas.height * scale) / 2;
        return { x: (event.clientX - left) / scale, y: (event.clientY - top) / scale,
            scale, clientX: event.clientX, clientY: event.clientY,
            pressure: event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : 1 };
    }

    function canUseColoringTool() {
        return isColoringPreview() && !state.eraserMode && state.coloringTool !== 'eraser' &&
            !surface.classList.contains('region-editing');
    }

    function showToolPointer(event, point) {
        const inside = point && point.x >= 0 && point.y >= 0 && point.x < canvas.width && point.y < canvas.height;
        const touch = event.pointerType === 'touch';
        const isBrush = state.coloringTool !== 'fill';
        if (!inside || !canUseColoringTool() || (event.buttons & 6) || (touch && !stroke)) {
            guide.hidden = true;
            if (touch && stroke) hideTouchLoupe();
            return;
        }
        const bounds = viewport.getBoundingClientRect();
        const x = point.clientX - bounds.left - viewport.clientLeft;
        const y = point.clientY - bounds.top - viewport.clientTop;
        guide.style.left = `${x}px`;
        guide.style.top = `${y}px`;
        pointerIcon.hidden = touch;
        if (isBrush) {
            const diameter = getColoringBrushDiameter(state.coloringTool, Number(size.value), point.pressure);
            guide.style.setProperty('--brush-guide-diameter', `${Math.max(3, diameter * point.scale)}px`);
            if (touch) showTouchLoupe(canvas, point, diameter);
        }
        guide.hidden = false;
    }

    tools.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-tool]');
        if (!button) return;
        finishBrush();
        tap = null;
        state.coloringTool = button.dataset.tool;
        syncBrushTools();
        toolPicker.open = false;
        toolSummary.focus();
        onSelectTool(state.coloringTool);
    });

    function positionToolMenu() {
        if (!toolPicker.open) return;
        const anchor = toolPicker.getBoundingClientRect();
        const height = tools.offsetHeight;
        const gap = 6;
        const edge = 8;
        const above = anchor.top - height - gap;
        const below = anchor.bottom + gap;
        const top = above >= edge ? above : Math.max(edge, Math.min(below, window.innerHeight - height - edge));
        tools.style.top = `${top - anchor.top}px`;
        tools.style.bottom = 'auto';
    }

    toolPicker.addEventListener('toggle', () => {
        if (!toolPicker.open) return;
        if (!tools.querySelector('canvas')) {
            for (const button of toolButtons) {
                const sample = document.createElement('canvas');
                sample.className = 'coloring-tool-sample';
                sample.width = 90;
                sample.height = 24;
                sample.setAttribute('aria-hidden', 'true');
                drawColoringToolSample(sample, button.dataset.tool);
                button.append(sample);
            }
        }
        positionToolMenu();
    });
    window.addEventListener('resize', positionToolMenu);
    window.addEventListener('scroll', positionToolMenu, { passive: true });
    toolPicker.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !toolPicker.open) return;
        event.stopPropagation();
        toolPicker.open = false;
        toolSummary.focus();
    });
    document.addEventListener('pointerdown', (event) => {
        if (toolPicker.open && !toolPicker.contains(event.target)) toolPicker.open = false;
    });
    size.addEventListener('input', () => {
        if (state.coloringTool === 'eraser') updateEraserSize(size.valueAsNumber);
        else brushSize = size.valueAsNumber;
        syncSliderValues();
    });
    transparency.addEventListener('input', syncSliderValues);
    for (const button of stepButtons) {
        button.addEventListener('click', () => {
            const input = document.getElementById(button.dataset.target);
            if (button.dataset.dir === '1') input.stepUp();
            else input.stepDown();
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    }
    syncBrushTools();
    new MutationObserver(() => {
        if (!isColoringPreview()) toolPicker.open = false;
        if (!canUseColoringTool()) finishBrush();
    }).observe(els.appContainer, { attributeFilter: ['data-tab', 'data-eraser-active'] });
    viewport.addEventListener('wheel', () => { guide.hidden = true; }, { capture: true, passive: true });
    viewport.addEventListener('touchstart', (event) => {
        if (event.touches.length < 2) return;
        tap = null;
        finishBrush(true);
    }, { capture: true, passive: true });
    surface.addEventListener('pointerenter', (event) => showToolPointer(event, imagePoint(event)));
    surface.addEventListener('pointerleave', () => { guide.hidden = true; });

    surface.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'touch' && !event.isPrimary) finishBrush(true);
        if (!canUseColoringTool() || !event.isPrimary || event.button !== 0) {
            tap = null;
            guide.hidden = true;
            return;
        }
        if (state.coloringTool !== 'fill') {
            const point = imagePoint(event);
            if (!point || point.x < 0 || point.y < 0 || point.x >= canvas.width || point.y >= canvas.height) return;
            const opacity = 100 - transparency.valueAsNumber;
            const touch = event.pointerType === 'touch';
            const brush = startColoringBrush(canvas, state.coloringTool, color, size.valueAsNumber, opacity, touch);
            if (!brush) return;
            event.preventDefault();
            stroke = { id: event.pointerId, brush, start: touch ? point : null };
            surface.setPointerCapture(stroke.id);
            if (!touch) drawActiveStroke(point);
            showToolPointer(event, point);
            return;
        }
        tap = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });

    surface.addEventListener('pointermove', (event) => {
        if (stroke?.id === event.pointerId) {
            if (!canUseColoringTool()) {
                finishBrush();
                return;
            }
            const point = imagePoint(event);
            if (point) drawActiveStroke(point);
            showToolPointer(event, point);
            return;
        }
        if (event.pointerType !== 'touch') showToolPointer(event, imagePoint(event));
        else guide.hidden = true;
        if (tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 7) tap = null;
    });

    for (const eventName of ['pointercancel', 'lostpointercapture']) {
        surface.addEventListener(eventName, (event) => {
            if (tap?.id === event.pointerId) tap = null;
            if (stroke?.id === event.pointerId) finishBrush(true);
        });
    }

    surface.addEventListener('pointerup', (event) => {
        if (stroke?.id === event.pointerId) {
            const point = imagePoint(event);
            if (point && canUseColoringTool()) drawActiveStroke(point);
            finishBrush();
            if (event.pointerType !== 'touch') showToolPointer(event, point);
            return;
        }
        if (!canUseColoringTool() || tap?.id !== event.pointerId) return;
        const distance = Math.hypot(event.clientX - tap.x, event.clientY - tap.y);
        tap = null;
        if (distance > 7) return;

        const point = imagePoint(event);
        if (point) fillColoringRegion(canvas, Math.floor(point.x), Math.floor(point.y), color);
    });
}
