import { els } from '../core/dom.js';
import { state } from '../core/state.js';
import { initWorksheetReference } from './worksheet-reference.js';

const templateFiles = {
    portrait: 'images/faceline-coloring-a4-portrait.png',
    landscape: 'images/faceline-coloring-a4-landscape.png'
};

export function initWorksheetWatermarks(getPaper) {
    const overlays = [els.coloringCanvas, els.engraveCanvas].map((canvas) => {
        const slide = canvas.closest('.slide-item');
        const overlay = slide.querySelector('.worksheet-overlay');
        const watermark = overlay.querySelector('.worksheet-watermark');
        const original = overlay.querySelector('.worksheet-reference');
        const showOriginal = initWorksheetReference(overlay, original);
        return { slide, overlay, watermark, original, showOriginal };
    });

    return ({ showWorksheet, showOriginal: includeOriginal }) => {
        const photo = state.sourceCanvasSafe;
        const paper = getPaper();
        const direction = paper.width > paper.height ? 'landscape' : 'portrait';
        for (const { slide, overlay, watermark, original, showOriginal } of overlays) {
            overlay.hidden = !photo || !showWorksheet;
            original.hidden = overlay.hidden || !includeOriginal;
            if (overlay.hidden) {
                delete slide.dataset.worksheet;
                continue;
            }

            const file = templateFiles[direction];
            if (watermark.getAttribute('src') !== file) {
                watermark.src = file;
            }
            slide.dataset.worksheet = direction;
            if (!original.hidden) showOriginal(photo, direction);
        }
    };
}
