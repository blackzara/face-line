import { els } from '../core/dom.js';
import { state } from '../core/state.js';
import { getPaperSize } from '../engines/paper-export.js';
import { getStampPreviewPlacement } from '../engines/stamp-engine.js';
import { getPreviewPaper } from './preview-settings.js';

const watermark = document.getElementById('previewWatermark');
const watermarkAspect = Number(watermark.getAttribute('height')) / Number(watermark.getAttribute('width'));
const watermarkGap = 0.08;
const { sliderViewport: viewport, origCanvas, sketchCanvas, coloringCanvas, engraveCanvas, stampCanvas } = els;
const canvases = {
    photo: origCanvas,
    sketch: sketchCanvas,
    coloring: coloringCanvas,
    engrave: engraveCanvas,
    stamp: stampCanvas
};

function canShowWatermark(canvas, placement) {
    return Boolean(state.sourceCanvasSafe && placement && placement.dw > 0 && placement.dh > 0 &&
        !viewport.hasAttribute('data-watermark-excluded') && !canvas.closest('.slide-item').hasAttribute('data-worksheet'));
}

export function getPreviewDimensionsWithWatermark(canvas, image) {
    const placement = canvas === stampCanvas ? state.stampMeta?.inkBounds ?? state.stampMeta : image;
    if (!canShowWatermark(canvas, placement)) return { width: image.dw, height: image.dh };

    const { width: paperWidth } = getPaperSize('a4', 'auto', state.sourceCanvasSafe);
    let width = Math.min(placement.dw * 45 / paperWidth, placement.dh * 0.25);
    if (canvas !== stampCanvas) {
        const fitScale = Math.min(canvas.clientWidth / canvas.width, canvas.clientHeight / canvas.height);
        if (fitScale > 0) {
            const remaining = Math.max(0, (viewport.clientHeight - placement.dh * fitScale) / 2 - 1);
            width = Math.min(width, remaining / (fitScale * watermarkAspect * (1 + watermarkGap)));
        }
    }
    const height = width * watermarkAspect;
    const right = placement.dx + placement.dw;
    const top = placement.dy + placement.dh + height * watermarkGap;
    return {
        width: Math.max(image.dx + image.dw, right) - Math.min(image.dx, right - width),
        height: Math.max(image.dy + image.dh, top + height) - Math.min(image.dy, top)
    };
}

export function updatePreviewWatermark() {
    const canvas = canvases[state.currentTab];
    const placement = canvas === stampCanvas
        ? getStampPreviewPlacement({ visibleInk: true })
        : { dx: 0, dy: 0, dw: canvas.width, dh: canvas.height };
    watermark.hidden = !canShowWatermark(canvas, placement);
    if (watermark.hidden) {
        viewport.style.removeProperty('--preview-watermark-space');
        return;
    }
    const { width: paperWidth } = getPreviewPaper();
    const width = viewport.clientWidth * Math.min(45 / paperWidth, 0.22);
    const margin = viewport.clientHeight * 0.01;
    viewport.style.setProperty('--preview-watermark-space', `${width * watermarkAspect + 2 * margin}px`);
    watermark.style.width = `${width}px`;
}

export function initPreviewWatermark(updateDimensions) {
    const syncLayout = () => {
        updatePreviewWatermark();
        updateDimensions();
    };
    const resizeObserver = new ResizeObserver(syncLayout);
    resizeObserver.observe(viewport);
    for (const canvas of Object.values(canvases)) resizeObserver.observe(canvas);

    const layoutObserver = new MutationObserver(syncLayout);
    layoutObserver.observe(els.appContainer, { attributeFilter: ['data-tab', 'data-has-photo'] });
    layoutObserver.observe(viewport, { attributeFilter: ['data-watermark-excluded'] });
    for (const canvas of [coloringCanvas, engraveCanvas]) {
        layoutObserver.observe(canvas.closest('.slide-item'), { attributeFilter: ['data-worksheet'] });
    }
    stampCanvas.addEventListener('faceline:stamp-redrawn', updatePreviewWatermark);
}
