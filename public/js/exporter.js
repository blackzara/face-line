import { state, isColoringPreview } from './core/state.js';
import { els } from './core/dom.js';
import { createStampExportCanvas } from './engines/stamp-engine.js';
import { createColoringVector, createPhotoVector } from './engines/photo-vector.js';
import { syncPendingSketchIfNeeded, syncPendingEngravePreview } from './engines/sketch-engine.js';
import { DEFAULT_PAPER_IMAGE_SCALE, encodePaperPng, fitImageOnPage, getPaperSize, makePaperCanvas } from './engines/paper-export.js';
import { SIZE_UNITS, STAMP_PRINT_DPI } from './ui/viewport-ui.js';

function triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

function canSaveStampAlone() {
    return state.currentSlide === 4 && state.stampLayers.some((l) => l.type !== 'image');
}

function getSvgPhysicalAttrs(wPx, hPx) {
    const unit = SIZE_UNITS[state.sizeUnitIdx];
    if (unit === 'px') return { width: String(Math.round(wPx)), height: String(Math.round(hPx)) };
    const mmW = (wPx / STAMP_PRINT_DPI) * 25.4;
    const mmH = (hPx / STAMP_PRINT_DPI) * 25.4;
    if (unit === 'mm') return { width: mmW.toFixed(1) + 'mm', height: mmH.toFixed(1) + 'mm' };
    return { width: (mmW / 10).toFixed(2) + 'cm', height: (mmH / 10).toFixed(2) + 'cm' };
}

function buildRleSvg(width, height, fillColor, isInkPixel) {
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
    svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);

    const pathEl = document.createElementNS(ns, 'path');
    pathEl.setAttribute('d', paths.join(''));
    pathEl.setAttribute('fill', fillColor);
    pathEl.setAttribute('shape-rendering', 'crispEdges');
    svgEl.appendChild(pathEl);

    return svgEl;
}

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    triggerDownload(url, filename);
    URL.revokeObjectURL(url);
}

function exportSvg(svg, source, paper, filename) {
    const namespace = 'http://www.w3.org/2000/svg';
    const phys = paper ? { width: paper.width + 'mm', height: paper.height + 'mm' } :
        getSvgPhysicalAttrs(state.lastDimPx.w || source.width, state.lastDimPx.h || source.height);
    if (paper) {
        const page = document.createElementNS(namespace, 'svg');
        page.setAttribute('viewBox', '0 0 ' + paper.width + ' ' + paper.height);
        const placement = fitImageOnPage(source, paper.width, paper.height, paper.scalePercent);
        for (const [key, value] of Object.entries(placement)) svg.setAttribute(key, value.toFixed(4));
        page.append(svg);
        svg = page;
    }
    svg.setAttribute('xmlns', namespace);
    svg.setAttribute('width', phys.width);
    svg.setAttribute('height', phys.height);
    const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' });
    downloadBlob(blob, filename);
}

function getExportCanvas() {
    syncPendingSketchIfNeeded(undefined, state.currentTab !== 'photo');
    if (state.currentTab === 'engrave' || state.currentTab === 'stamp') syncPendingEngravePreview();
    if (state.currentTab === 'photo') return state.sourceCanvasSafe ? els.origCanvas : null;
    if (!state.lastSketchGray && !canSaveStampAlone()) return null;
    if (state.currentTab === 'stamp') return createStampExportCanvas();
    if (isColoringPreview()) return els.coloringCanvas;
    return state.currentTab === 'engrave' ? els.engraveCanvas : els.sketchCanvas;
}

const PNG_NAMES = {
    photo: ['photo_retouched_white.png', 'photo_retouched.png'],
    sketch: ['pencil_sketch_white.png', 'pencil_sketch_transparent.png'],
    stamp: ['stamp_white.png', 'stamp_transparent.png'],
    coloring: ['coloring_page.png', 'coloring_page_transparent.png']
};

const VECTOR_EXPORTS = {
    photo: { create: createPhotoVector, filename: 'photo_retouched.svg' },
    sketch: { create: createPhotoVector, filename: 'pencil_sketch.svg' },
    coloring: { create: createColoringVector, filename: 'coloring_page.svg' }
};

export function syncExportButtons() {
    els.savePng.disabled = !PNG_NAMES[state.currentTab];
}

export function initExportEvents() {
    const paperSelect = document.getElementById('exportPaper');
    const orientation = document.getElementById('exportOrientation');
    const imageScale = document.getElementById('exportImageScale');
    const printStyle = document.createElement('style');
    let printSheet;

    paperSelect.addEventListener('change', () => {
        orientation.disabled = imageScale.disabled = paperSelect.value === 'original';
    });
    function readImageScale() {
        const value = imageScale.valueAsNumber;
        return Number.isFinite(value) ? Math.max(1, Math.min(100, Math.round(value))) : DEFAULT_PAPER_IMAGE_SCALE;
    }
    imageScale.addEventListener('change', () => { imageScale.value = String(readImageScale()); });

    function selectedPaper(source, printFallback = false) {
        const paper = getPaperSize(paperSelect.value, orientation.value, source) ??
            (printFallback ? getPaperSize('a4', 'auto', source) : null);
        return paper && { ...paper, scalePercent: readImageScale() };
    }

    async function exportPng(whiteBackground) {
        const filenames = PNG_NAMES[state.currentTab];
        if (!filenames) return;
        const source = getExportCanvas();
        if (!source) return alert('먼저 사진을 선택하거나 도장 테두리·문구를 추가해 주세요.');
        const filename = filenames[whiteBackground ? 0 : 1];
        const paper = selectedPaper(source);
        if (paper) {
            try {
                const page = makePaperCanvas(source, paper, STAMP_PRINT_DPI, whiteBackground);
                downloadBlob(await encodePaperPng(page, STAMP_PRINT_DPI), filename);
            } catch (error) {
                console.error('용지 크기의 PNG 저장 실패', error);
                alert('용지 크기에 맞춘 PNG를 저장하지 못했습니다.');
            }
            return;
        }
        if (!whiteBackground) {
            triggerDownload(source.toDataURL('image/png'), filename);
            return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = source.width;
        canvas.height = source.height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(source, 0, 0);
        triggerDownload(canvas.toDataURL('image/png'), filename);
    }

    els.savePng.addEventListener('click', () => {
        if (!els.savePng.disabled) els.pngSaveDialog.showModal();
    });
    els.pngSaveDialog.addEventListener('submit', (event) => {
        const background = event.submitter?.value;
        if (background !== 'white' && background !== 'transparent') return;
        event.preventDefault();
        els.pngSaveDialog.close();
        exportPng(background === 'white');
    });
    els.saveEngraveSvg.addEventListener('click', () => {
        setTimeout(() => {
            const canvas = getExportCanvas();
            if (!canvas) {
                return alert('먼저 사진을 선택하거나 도장 테두리·문구를 추가해 주세요.');
            }
            const vector = VECTOR_EXPORTS[state.currentTab];
            if (vector) {
                exportSvg(vector.create(canvas), canvas, selectedPaper(canvas), vector.filename);
                return;
            }
            const { width: w, height: h } = canvas;
            if (state.currentTab === 'stamp') {
                const { data } = canvas.getContext('2d').getImageData(0, 0, w, h);
                const svg = buildRleSvg(w, h, state.stampColor, (x, y) => data[(y * w + x) * 4 + 3] > 128);
                exportSvg(svg, canvas, selectedPaper(canvas), 'stamp_engraving.svg');
                return;
            }
            const svg = buildRleSvg(w, h, state.engraveColor, (x, y) => state.engraveInk[y * w + x] === 0);
            exportSvg(svg, canvas, selectedPaper(canvas), 'pencil_sketch_engraving.svg');
        }, 20);
    });

    function clearPrintSheet() {
        printSheet?.remove();
        printSheet = null;
        printStyle.remove();
        document.body.classList.remove('printing-face-line');
    }

    window.addEventListener('beforeprint', () => {
        clearPrintSheet();
        const source = getExportCanvas();
        if (!source) return;
        const paper = selectedPaper(source, true);
        printSheet = makePaperCanvas(source, paper, STAMP_PRINT_DPI, true);
        printSheet.id = 'printSheet';
        printSheet.style.width = paper.width + 'mm';
        printSheet.style.height = paper.height + 'mm';
        printStyle.textContent = '@page { size: ' + paper.width + 'mm ' + paper.height + 'mm; margin: 0; }';
        document.head.append(printStyle);
        document.body.append(printSheet);
        document.body.classList.add('printing-face-line');
    });
    window.addEventListener('afterprint', clearPrintSheet);
}
