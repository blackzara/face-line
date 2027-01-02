import { els } from '../core/dom.js';
import { state } from '../core/state.js';
import { createStampExportCanvas, drawStampFillPage, getStampPreset } from '../engines/stamp-engine.js';

function drawPreviewImage(ctx, image) {
    if (!image?.complete || !image.naturalWidth || image.hidden) return;
    const { left, top, width, height } = image.getBoundingClientRect();
    if (!width || !height) return;
    ctx.save();
    ctx.globalAlpha = Number(getComputedStyle(image).opacity);
    ctx.drawImage(image, left, top, width, height);
    ctx.restore();
}

function drawPreviewCanvas(ctx, canvas) {
    if (!canvas?.width || !canvas.height) return;
    const { left, top, width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const scale = Math.min(width / canvas.width, height / canvas.height);
    const drawWidth = canvas.width * scale;
    const drawHeight = canvas.height * scale;
    ctx.drawImage(canvas, left + (width - drawWidth) / 2, top + (height - drawHeight) / 2, drawWidth, drawHeight);
}

export function createPrintPreview(paper, dpi) {
    const track = els.sliderTrack;
    const slide = track.querySelector('[data-active-slide]');
    const wrap = slide?.querySelector('.canvas-wrap');
    const page = track.getBoundingClientRect();
    if (!wrap || !page.width || !page.height) return null;

    const sheet = document.createElement('canvas');
    const pixelsPerMm = dpi / 25.4;
    sheet.width = Math.round(paper.width * pixelsPerMm);
    sheet.height = Math.round(paper.height * pixelsPerMm);
    const ctx = sheet.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.imageSmoothingQuality = 'high';
    const preset = state.currentTab === 'stamp' ? getStampPreset() : null;
    const fillStamp = state.currentTab === 'stamp' && state.stampFill;
    if (fillStamp) {
        drawStampFillPage(ctx, paper);
    } else if (preset) {
        const width = preset.width / paper.width * sheet.width;
        const height = preset.height / paper.height * sheet.height;
        ctx.drawImage(createStampExportCanvas(), (sheet.width - width) / 2, (sheet.height - height) / 2, width, height);
    }
    ctx.scale(sheet.width / page.width, sheet.height / page.height);
    ctx.translate(-page.left, -page.top);

    const bounds = wrap.getBoundingClientRect();
    ctx.save();
    ctx.beginPath();
    ctx.rect(bounds.left, bounds.top, bounds.width, bounds.height);
    ctx.clip();
    if (!preset && !fillStamp) drawPreviewCanvas(ctx, wrap.querySelector('#regionEditorPhoto:not([hidden])') ?? wrap.querySelector('canvas:first-child'));
    ctx.restore();

    const worksheet = slide.querySelector('.worksheet-overlay:not([hidden])');
    if (worksheet) {
        drawPreviewImage(ctx, worksheet.querySelector('.worksheet-watermark'));
        drawPreviewCanvas(ctx, worksheet.querySelector('.worksheet-reference:not([hidden]) canvas'));
    }
    drawPreviewImage(ctx, els.sliderViewport.querySelector('.preview-watermark'));
    return sheet;
}
