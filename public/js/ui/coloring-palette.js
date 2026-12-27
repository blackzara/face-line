import { els } from '../core/dom.js';
import { isColoringPreview, state } from '../core/state.js';
import { fillColoringRegion } from '../engines/coloring-page.js';
import { drawColoringBrush, getColoringBrushDiameter, startColoringBrush } from '../engines/coloring-brush.js';
import { hideTouchLoupe, showTouchLoupe } from './touch-loupe.js';

export function initColoringPalette(onSelectTool) {
    const swatches = document.getElementById('coloringSwatches');
    const picker = document.getElementById('coloringColor');
    const colorHex = document.getElementById('coloringColorHex');
    const tool = document.getElementById('coloringTool');
    const size = document.getElementById('coloringBrushSize');
    const opacity = document.getElementById('coloringBrushOpacity');
    const sizeValue = document.getElementById('coloringBrushSizeValue');
    const opacityValue = document.getElementById('coloringBrushOpacityValue');
    const { coloringCanvas: canvas } = els;
    const surface = canvas.parentElement;
    const viewport = els.sliderViewport;
    const guide = document.createElement('div');
    guide.className = 'coloring-brush-guide';
    guide.setAttribute('aria-hidden', 'true');
    guide.hidden = true;
    viewport.append(guide);
    let color = picker.value;
    let tap;
    let stroke;

    function selectColor(next) {
        color = next.toLowerCase();
        picker.value = color;
        for (const swatch of swatches.children) {
            swatch.setAttribute('aria-pressed', String(swatch.dataset.color === color));
        }
        colorHex.textContent = color;
    }

    document.querySelectorAll('.svg-color-box .swatch-btn').forEach((sourceSwatch) => {
        const value = sourceSwatch.dataset.col.toLowerCase();
        const swatch = document.createElement('button');
        swatch.type = 'button';
        swatch.className = 'coloring-swatch';
        swatch.dataset.color = value;
        swatch.style.backgroundColor = value;
        swatch.setAttribute('aria-label', sourceSwatch.title);
        swatch.title = sourceSwatch.title;
        swatch.addEventListener('click', () => selectColor(value));
        swatches.append(swatch);
    });
    selectColor(color);
    picker.addEventListener('input', () => selectColor(picker.value));

    function syncBrushTools() {
        state.coloringTool = tool.value;
        const isBrush = tool.value !== 'fill';
        els.appContainer.dataset.coloringBrush = String(isBrush);
        size.disabled = opacity.disabled = !isBrush;
    }

    function finishBrush() {
        guide.hidden = true;
        if (!stroke) return;
        const { id } = stroke;
        stroke = null;
        hideTouchLoupe();
        if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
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

    function canDrawWithBrush() {
        return isColoringPreview() && !state.eraserMode && state.coloringTool !== 'fill' &&
            !surface.classList.contains('region-editing');
    }

    function showBrushGuide(event, point) {
        const inside = point && point.x >= 0 && point.y >= 0 && point.x < canvas.width && point.y < canvas.height;
        const touch = event.pointerType === 'touch';
        if (!inside || !canDrawWithBrush() || (event.buttons & 6) || (touch && !stroke)) {
            guide.hidden = true;
            if (touch && stroke) hideTouchLoupe();
            return;
        }
        const diameter = getColoringBrushDiameter(state.coloringTool, Number(size.value), point.pressure);
        const bounds = viewport.getBoundingClientRect();
        guide.style.left = `${point.clientX - bounds.left - viewport.clientLeft}px`;
        guide.style.top = `${point.clientY - bounds.top - viewport.clientTop}px`;
        guide.style.width = guide.style.height = `${Math.max(3, diameter * point.scale)}px`;
        guide.hidden = false;
        if (touch) showTouchLoupe(canvas, point, diameter);
    }

    tool.addEventListener('change', () => {
        finishBrush();
        syncBrushTools();
        onSelectTool();
    });
    size.addEventListener('input', () => { sizeValue.value = `${size.value}px`; });
    opacity.addEventListener('input', () => { opacityValue.value = `${opacity.value}%`; });
    syncBrushTools();
    new MutationObserver(() => {
        if (!canDrawWithBrush()) finishBrush();
    }).observe(els.appContainer, { attributeFilter: ['data-tab', 'data-eraser-active'] });
    viewport.addEventListener('wheel', () => { guide.hidden = true; }, { capture: true, passive: true });
    surface.addEventListener('pointerleave', () => { guide.hidden = true; });

    surface.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'touch' && !event.isPrimary) finishBrush();
        if (!isColoringPreview() || state.eraserMode || !event.isPrimary || event.button !== 0) {
            tap = null;
            guide.hidden = true;
            return;
        }
        if (state.coloringTool !== 'fill') {
            if (!canDrawWithBrush()) return;
            const point = imagePoint(event);
            if (!point || point.x < 0 || point.y < 0 || point.x >= canvas.width || point.y >= canvas.height) return;
            const brush = startColoringBrush(canvas, state.coloringTool, color, Number(size.value), Number(opacity.value));
            if (!brush) return;
            event.preventDefault();
            stroke = { id: event.pointerId, brush };
            surface.setPointerCapture(stroke.id);
            drawColoringBrush(canvas, brush, point);
            showBrushGuide(event, point);
            return;
        }
        tap = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });

    surface.addEventListener('pointermove', (event) => {
        if (stroke?.id === event.pointerId) {
            if (!canDrawWithBrush()) {
                finishBrush();
                return;
            }
            const point = imagePoint(event);
            if (point) drawColoringBrush(canvas, stroke.brush, point);
            showBrushGuide(event, point);
            return;
        }
        if (canDrawWithBrush() && event.pointerType !== 'touch') showBrushGuide(event, imagePoint(event));
        else guide.hidden = true;
        if (tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 7) tap = null;
    });

    for (const eventName of ['pointercancel', 'lostpointercapture']) {
        surface.addEventListener(eventName, (event) => {
            if (tap?.id === event.pointerId) tap = null;
            if (stroke?.id === event.pointerId) finishBrush();
        });
    }

    surface.addEventListener('pointerup', (event) => {
        if (stroke?.id === event.pointerId) {
            const point = imagePoint(event);
            if (point && canDrawWithBrush()) drawColoringBrush(canvas, stroke.brush, point);
            finishBrush();
            if (event.pointerType !== 'touch') showBrushGuide(event, point);
            return;
        }
        if (!isColoringPreview() || state.eraserMode || tap?.id !== event.pointerId) return;
        const distance = Math.hypot(event.clientX - tap.x, event.clientY - tap.y);
        tap = null;
        if (distance > 7) return;

        const point = imagePoint(event);
        if (point) fillColoringRegion(canvas, Math.floor(point.x), Math.floor(point.y), color);
    });
}
