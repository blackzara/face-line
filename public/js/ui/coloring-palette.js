import { els } from '../core/dom.js';
import { isColoringPreview, state } from '../core/state.js';
import { fillColoringRegion } from '../engines/coloring-page.js';

export function initColoringPalette() {
    const swatches = document.getElementById('coloringSwatches');
    const picker = document.getElementById('coloringColor');
    const colorHex = document.getElementById('coloringColorHex');
    const { coloringCanvas: canvas } = els;
    const surface = canvas.parentElement;
    let color = picker.value;
    let tap;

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

    surface.addEventListener('pointerdown', (event) => {
        if (!isColoringPreview() || state.eraserMode || !event.isPrimary || event.button !== 0) {
            tap = null;
            return;
        }
        tap = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });

    surface.addEventListener('pointermove', (event) => {
        if (tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 7) tap = null;
    });

    surface.addEventListener('pointercancel', () => { tap = null; });

    surface.addEventListener('pointerup', (event) => {
        if (!isColoringPreview() || state.eraserMode || tap?.id !== event.pointerId) return;
        const distance = Math.hypot(event.clientX - tap.x, event.clientY - tap.y);
        tap = null;
        if (distance > 7) return;

        const bounds = canvas.getBoundingClientRect();
        const scale = Math.min(bounds.width / canvas.width, bounds.height / canvas.height);
        if (!scale) return;
        const left = bounds.left + (bounds.width - canvas.width * scale) / 2;
        const top = bounds.top + (bounds.height - canvas.height * scale) / 2;
        const x = Math.floor((event.clientX - left) / scale);
        const y = Math.floor((event.clientY - top) / scale);
        fillColoringRegion(canvas, x, y, color);
    });
}
