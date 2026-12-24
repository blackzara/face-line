import { state } from './core/state.js';
import { els } from './core/dom.js';
import { renderStampPreview } from './engines/stamp-engine.js';
import { SIZE_UNITS, STAMP_PRINT_DPI, updateDimensionDisplay } from './ui/viewport-ui.js';

function triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

function canSaveStampAlone() {
    return state.currentSlide === 3 && state.stampLayers.some((l) => l.type !== 'image');
}

function getSvgPhysicalAttrs(wPx, hPx) {
    const unit = SIZE_UNITS[state.sizeUnitIdx];
    if (unit === 'px') return { width: String(Math.round(wPx)), height: String(Math.round(hPx)) };
    const mmW = (wPx / STAMP_PRINT_DPI) * 25.4;
    const mmH = (hPx / STAMP_PRINT_DPI) * 25.4;
    if (unit === 'mm') return { width: mmW.toFixed(1) + 'mm', height: mmH.toFixed(1) + 'mm' };
    return { width: (mmW / 10).toFixed(2) + 'cm', height: (mmH / 10).toFixed(2) + 'cm' };
}

function buildRleSvgBlob(width, height, physAttrs, fillColor, isInkPixel) {
    const paths = [];
    for (let y = 0; y < height; y++) {
        let rs = -1;
        for (let x = 0; x <= width; x++) {
            const ink = x < width && isInkPixel(x, y);
            if (ink && rs === -1) {
                rs = x;
            } else if (!ink && rs !== -1) {
                paths.push(`M${rs} ${y}h${x - rs}v1h-${x - rs}Z`);
                rs = -1;
            }
        }
    }

    const ns = 'http://www.w3.org/2000/svg';
    const svgEl = document.createElementNS(ns, 'svg');
    svgEl.setAttribute('xmlns', ns);
    svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svgEl.setAttribute('width', physAttrs.width);
    svgEl.setAttribute('height', physAttrs.height);

    const pathEl = document.createElementNS(ns, 'path');
    pathEl.setAttribute('d', paths.join(''));
    pathEl.setAttribute('fill', fillColor);
    pathEl.setAttribute('shape-rendering', 'crispEdges');
    svgEl.appendChild(pathEl);

    return new Blob(['\n' + new XMLSerializer().serializeToString(svgEl)], { type: 'image/svg+xml;charset=utf-8' });
}

function exportStampAsSvg() {
    renderStampPreview(updateDimensionDisplay);
    const w = els.stampCanvas.width;
    const h = els.stampCanvas.height;
    const imgData = els.stampCanvas.getContext('2d').getImageData(0, 0, w, h).data;
    const phys = getSvgPhysicalAttrs(state.lastDimPx.w || w, state.lastDimPx.h || h);

    const blob = buildRleSvgBlob(w, h, phys, state.stampColor, (x, y) => imgData[(y * w + x) * 4 + 3] > 128);
    const url = URL.createObjectURL(blob);
    triggerDownload(url, 'stamp_engraving.svg');
    URL.revokeObjectURL(url);
}

export function initExportEvents() {
    els.saveWhitePng.addEventListener('click', () => {
        if (state.currentSlide === 0) {
            if (!state.sourceCanvasSafe) return alert('먼저 사진을 선택해 주세요.');
            const t = document.createElement('canvas');
            t.width = els.origCanvas.width;
            t.height = els.origCanvas.height;
            const ctx = t.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, t.width, t.height);
            ctx.drawImage(els.origCanvas, 0, 0);
            triggerDownload(t.toDataURL('image/png'), 'photo_retouched_white.png');
            return;
        }
        if (!state.lastSketchGray && !canSaveStampAlone()) {
            return alert('먼저 사진을 선택하거나 도장 테두리·문구를 추가해 주세요.');
        }
        const src = state.currentSlide === 3 ? els.stampCanvas : els.sketchCanvas;
        if (state.currentSlide === 3) renderStampPreview(updateDimensionDisplay);
        const t = document.createElement('canvas');
        t.width = src.width;
        t.height = src.height;
        const ctx = t.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, t.width, t.height);
        ctx.drawImage(src, 0, 0);
        triggerDownload(t.toDataURL('image/png'), state.currentSlide === 3 ? 'stamp_white.png' : 'pencil_sketch_white.png');
    });

    els.saveTransPng.addEventListener('click', () => {
        if (state.currentSlide === 0) {
            if (!state.sourceCanvasSafe) return alert('먼저 사진을 선택해 주세요.');
            triggerDownload(els.origCanvas.toDataURL('image/png'), 'photo_retouched.png');
            return;
        }
        if (!state.lastSketchGray && !canSaveStampAlone()) {
            return alert('먼저 사진을 선택하거나 도장 테두리·문구를 추가해 주세요.');
        }
        if (state.currentSlide === 3) {
            renderStampPreview(updateDimensionDisplay);
            triggerDownload(els.stampCanvas.toDataURL('image/png'), 'stamp_transparent.png');
            return;
        }
        triggerDownload(els.sketchCanvas.toDataURL('image/png'), 'pencil_sketch_transparent.png');
    });

    els.saveEngraveSvg.addEventListener('click', () => {
        if (!state.lastSketchGray && !canSaveStampAlone()) {
            return alert('먼저 사진을 선택하거나 도장 테두리·문구를 추가해 주세요.');
        }
        setTimeout(() => {
            if (state.currentSlide === 3) {
                exportStampAsSvg();
                return;
            }
            const w = els.engraveCanvas.width;
            const h = els.engraveCanvas.height;
            const phys = getSvgPhysicalAttrs(w, h);
            const blob = buildRleSvgBlob(w, h, phys, state.engraveColor, (x, y) => state.engraveInk[y * w + x] === 0);
            const url = URL.createObjectURL(blob);
            triggerDownload(url, 'pencil_sketch_engraving.svg');
            URL.revokeObjectURL(url);
        }, 20);
    });
}
