import { state, isColoringPreview } from './core/state.js';
import { els } from './core/dom.js';
import { createStampExportCanvas, getStampPreset, hasStandaloneStamp } from './engines/stamp-engine.js';
import { getForegroundMaskWithFallback, prepareIllustrationBackground } from './engines/illustration-background.js';
import { processImage, syncPendingSketchIfNeeded, syncPendingEngravePreview } from './engines/sketch-engine.js';
import { SIZE_UNITS } from './ui/viewport-ui.js';
import { STAMP_PRINT_DPI } from './config/stamp-config.js';
import { getPreviewPaper } from './ui/preview-settings.js';
import { createPrintPreview } from './ui/print-preview.js';

function triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

function canSaveStampAlone() {
    return state.currentSlide === 4 && hasStandaloneStamp();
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

function exportSvg(svg, source, filename) {
    const preset = state.currentTab === 'stamp' ? getStampPreset() : null;
    const phys = preset ? { width: `${preset.width}mm`, height: `${preset.height}mm` }
        : getSvgPhysicalAttrs(state.lastDimPx.w || source.width, state.lastDimPx.h || source.height);
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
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

function createTransparentPhoto(source) {
    const { width, height } = source;
    const foreground = getForegroundMaskWithFallback(width, height);
    const pixels = source.getContext('2d').getImageData(0, 0, width, height);
    for (let i = 0, alpha = 3; i < foreground.length; i++, alpha += 4) {
        pixels.data[alpha] = Math.round(pixels.data[alpha] * foreground[i] / 255);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').putImageData(pixels, 0, 0);
    return canvas;
}

const PNG_NAMES = {
    photo: ['photo_retouched_white.png', 'photo_retouched.png'],
    sketch: ['pencil_sketch_white.png', 'pencil_sketch_transparent.png'],
    engrave: ['engraving_white.png', 'engraving_transparent.png'],
    stamp: ['stamp_white.png', 'stamp_transparent.png'],
    coloring: ['coloring_page.png', 'coloring_page_transparent.png']
};

const FORMAT_SAVE_TITLES = { engrave: '각인 저장', stamp: '도장 저장' };

export function syncExportButtons() {
    const hasContent = Boolean(state.sourceCanvasSafe) || canSaveStampAlone();
    els.saveResult.disabled = els.printResult.disabled = !hasContent;
    const dialog = FORMAT_SAVE_TITLES[state.currentTab] ? els.formatSaveDialog : els.pngSaveDialog;
    els.saveResult.setAttribute('aria-controls', dialog.id);
}

export function initExportEvents() {
    const printStyle = document.createElement('style');
    let printSheet;

    async function exportPng(whiteBackground) {
        const tab = state.currentTab;
        const filenames = PNG_NAMES[tab];
        if (!filenames) return;
        if (tab === 'photo' && (!whiteBackground || els.bgRemoveChk.checked)) {
            const photo = state.sourceCanvasSafe;
            const pending = prepareIllustrationBackground();
            if (pending) {
                await pending;
                if (photo !== state.sourceCanvasSafe || tab !== state.currentTab) return;
                if (els.bgRemoveChk.checked) processImage();
            }
        }
        let source = getExportCanvas();
        if (!source) return alert('먼저 사진을 선택하거나 도장 테두리·문구를 추가해 주세요.');
        if (state.currentTab === 'photo' && !whiteBackground && !els.bgRemoveChk.checked) {
            source = createTransparentPhoto(source);
        }
        const filename = filenames[whiteBackground ? 0 : 1];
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

    const pngForm = els.pngSaveDialog.querySelector('form');
    const transparentBackground = pngForm.elements.namedItem('transparent');
    const formatForm = els.formatSaveDialog.querySelector('form');
    const formatTransparent = formatForm.elements.namedItem('transparent');
    const formatTitle = document.getElementById('formatSaveTitle');

    function openPngDialog() {
        pngForm.reset();
        els.pngSaveDialog.showModal();
    }

    function saveSvg() {
        const canvas = getExportCanvas();
        if (!canvas) return alert('먼저 사진을 선택하거나 도장 테두리·문구를 추가해 주세요.');
        const { width: w, height: h } = canvas;
        if (state.currentTab === 'stamp') {
            const { data } = canvas.getContext('2d').getImageData(0, 0, w, h);
            const svg = buildRleSvg(w, h, state.stampColor, (x, y) => data[(y * w + x) * 4 + 3] > 128);
            exportSvg(svg, canvas, 'stamp_engraving.svg');
            return;
        }
        const svg = buildRleSvg(w, h, state.engraveColor, (x, y) => state.engraveInk[y * w + x] === 0);
        exportSvg(svg, canvas, 'pencil_sketch_engraving.svg');
    }

    els.saveResult.addEventListener('click', () => {
        const title = FORMAT_SAVE_TITLES[state.currentTab];
        if (title) {
            formatTitle.textContent = title;
            formatForm.reset();
            els.formatSaveDialog.showModal();
        } else openPngDialog();
    });
    pngForm.querySelector('button[value="cancel"]').addEventListener('click', () => els.pngSaveDialog.close());
    pngForm.addEventListener('submit', (event) => {
        event.preventDefault();
        els.pngSaveDialog.close();
        exportPng(!transparentBackground.checked);
    });
    formatForm.addEventListener('submit', (event) => {
        const format = event.submitter?.value;
        if (format !== 'png' && format !== 'svg') return;
        event.preventDefault();
        els.formatSaveDialog.close();
        if (format === 'png') exportPng(!formatTransparent.checked);
        else saveSvg();
    });
    els.printResult.addEventListener('click', () => {
        clearPrintSheet();
        if (preparePrintSheet()) window.print();
    });

    function clearPrintSheet() {
        printSheet?.remove();
        printSheet = null;
        printStyle.remove();
        document.body.classList.remove('printing-face-line');
    }

    function preparePrintSheet() {
        if (!state.sourceCanvasSafe && !canSaveStampAlone()) return false;
        const paper = getPreviewPaper();
        printSheet = createPrintPreview(paper, STAMP_PRINT_DPI);
        if (!printSheet) return false;
        printSheet.id = 'printSheet';
        printSheet.style.width = paper.width + 'mm';
        printSheet.style.height = paper.height + 'mm';
        printStyle.textContent = '@page { size: ' + paper.width + 'mm ' + paper.height + 'mm; margin: 0; }';
        document.head.append(printStyle);
        document.body.append(printSheet);
        document.body.classList.add('printing-face-line');
        return true;
    }

    window.addEventListener('beforeprint', () => {
        if (!printSheet) preparePrintSheet();
    });
    window.addEventListener('afterprint', clearPrintSheet);
}
