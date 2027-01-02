import { state } from '../core/state.js';
import { els } from '../core/dom.js';
import { redrawSketchAndEngraveFromGray, renderEngravePreview } from './sketch-engine.js';
import { invalidateStampRaster, getStampPreviewPlacement, getStampViewTransform, renderStampPreview } from './stamp-engine.js';
import { beginColoringStroke, eraseColoringStroke, finishColoringStroke, undoColoringStroke } from './coloring-page.js';
import { hideTouchLoupe, showTouchLoupe } from '../ui/touch-loupe.js';

let isErasing = false;
let lastErasePt = null;
let coloringStroke = null;

function createOverlayCanvas(targetCanvas) {
    const wrap = targetCanvas.parentElement;
    wrap.style.position = 'relative';
    const ov = document.createElement('canvas');
    Object.assign(ov.style, { position: 'absolute', pointerEvents: 'none', zIndex: '50' });
    wrap.appendChild(ov);
    return ov;
}

const eraserCanvases = {
    sketch: els.sketchCanvas,
    coloring: els.coloringCanvas,
    engrave: els.engraveCanvas,
    stamp: els.stampCanvas
};
const eraserOverlays = Object.fromEntries(Object.entries(eraserCanvases).map(([tab, canvas]) => [
    tab, canvas ? createOverlayCanvas(canvas) : null
]));
const coloringEraserPointer = document.createElement('span');
coloringEraserPointer.className = 'coloring-pointer-icon coloring-eraser-pointer';
coloringEraserPointer.setAttribute('aria-hidden', 'true');
coloringEraserPointer.hidden = true;
coloringEraserPointer.append(document.querySelector('#coloringTools [data-tool="eraser"] svg').cloneNode(true));
els.sliderViewport.append(coloringEraserPointer);

export function clearAllOverlays() {
    hideTouchLoupe();
    coloringEraserPointer.hidden = true;
    Object.values(eraserOverlays).forEach((ov) => {
        if (ov && ov.width > 0) ov.getContext('2d').clearRect(0, 0, ov.width, ov.height);
    });
}

function eraserSizeKey() {
    if (state.currentTab === 'stamp') return 'stampEraserSize';
    if (state.currentTab === 'coloring') return 'coloringEraserSize';
    return 'sketchEraserSize';
}

export function syncEraserSizeByTab() {
    const sz = state[eraserSizeKey()];
    els.eraserSizeRange.value = String(sz);
    els.eraserSizeVal.textContent = sz + 'px';
}

export function updateEraserSize(nextSize) {
    state[eraserSizeKey()] = Math.max(1, Math.min(50, Math.round(nextSize)));
    syncEraserSizeByTab();
}

export function drawPaintEraserGuide(pt) {
    clearAllOverlays();
    if (!state.eraserMode || state.currentTab === 'photo' || !pt) return;

    const tCvs = eraserCanvases[state.currentTab];
    const oCvs = eraserOverlays[state.currentTab];
    if (!tCvs || !oCvs || !tCvs.width) return;

    if (oCvs.width !== tCvs.width || oCvs.height !== tCvs.height) {
        oCvs.width = tCvs.width;
        oCvs.height = tCvs.height;
    }
    oCvs.style.width = tCvs.offsetWidth + 'px';
    oCvs.style.height = tCvs.offsetHeight + 'px';
    oCvs.style.left = tCvs.offsetLeft + 'px';
    oCvs.style.top = tCvs.offsetTop + 'px';

    const ctx = oCvs.getContext('2d');
    const stampZoom = state.currentTab === 'stamp' ? getStampViewTransform().scale : 1;
    const half = (parseInt(els.eraserSizeRange.value, 10) || 12) * stampZoom / 2;

    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, half, 0, Math.PI * 2);
    ctx.fill();

    const rect = tCvs.getBoundingClientRect();
    const scale = Math.min(rect.width / tCvs.width, rect.height / tCvs.height);
    const lineWidth = scale > 0 ? 1 / scale : 1;
    ctx.lineWidth = lineWidth * 2;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
    ctx.restore();
    if (pt.touch) showTouchLoupe(tCvs, pt, half * 2);
    else if (state.currentTab === 'coloring' && pt.x >= 0 && pt.x < tCvs.width && pt.y >= 0 && pt.y < tCvs.height) {
        const viewport = els.sliderViewport;
        const bounds = viewport.getBoundingClientRect();
        coloringEraserPointer.style.left = `${pt.clientX - bounds.left - viewport.clientLeft}px`;
        coloringEraserPointer.style.top = `${pt.clientY - bounds.top - viewport.clientTop}px`;
        coloringEraserPointer.hidden = false;
    }
}

function getActiveCanvasCoords(clientX, clientY, touch) {
    const tCvs = eraserCanvases[state.currentTab];
    if (!tCvs?.width || tCvs.parentElement.classList.contains('region-editing')) return null;
    const rect = tCvs.getBoundingClientRect();
    // object-fit: contain으로 생기는 양쪽 또는 위아래 여백 제외
    const scale = Math.min(rect.width / tCvs.width, rect.height / tCvs.height);
    if (!(scale > 0)) return null;
    return {
        x: (clientX - rect.left - rect.width / 2) / scale + tCvs.width / 2,
        y: (clientY - rect.top - rect.height / 2) / scale + tCvs.height / 2,
        clientX, clientY, touch
    };
}

function eraseStrokeBetween(p1, p2) {
    const tab = state.currentTab;
    const rawSize = parseInt(els.eraserSizeRange.value, 10) || 12;
    if (tab === 'coloring') {
        eraseColoringStroke(els.coloringCanvas, coloringStroke, p1, p2, Math.max(1, rawSize / 2));
        return;
    }
    if (!state.lastSketchGray) return;
    const w = els.sketchCanvas.width;
    const h = els.sketchCanvas.height;

    if (tab === 'stamp') {
        if (!state.stampGray || !state.stampMeta) return;
        const meta = getStampPreviewPlacement();
        const sx1 = ((p1.x - meta.dx) / meta.dw) * w, sy1 = ((p1.y - meta.dy) / meta.dh) * h;
        const sx2 = ((p2.x - meta.dx) / meta.dw) * w, sy2 = ((p2.y - meta.dy) / meta.dh) * h;
        const r = Math.max(1, (rawSize / 2) * (w / state.stampMeta.dw));
        const rSq = r * r;
        const steps = Math.max(1, Math.ceil(Math.hypot(sx2 - sx1, sy2 - sy1) / Math.max(1, r * 0.4)));
        const erased = state.stampErased ??= new Uint8Array(w * h);

        for (let s = 0; s <= steps; s++) {
            const t = s / steps, cx = sx1 + (sx2 - sx1) * t, cy = sy1 + (sy2 - sy1) * t;
            for (let yy = Math.max(0, Math.floor(cy - r)); yy <= Math.min(h - 1, Math.ceil(cy + r)); yy++) {
                for (let xx = Math.max(0, Math.floor(cx - r)); xx <= Math.min(w - 1, Math.ceil(cx + r)); xx++) {
                    const dx = xx - cx, dy = yy - cy;
                    if (dx * dx + dy * dy <= rSq) {
                        const i = yy * w + xx;
                        erased[i] = 1;
                        state.stampGray[i] = state.stampLayoutGray[i] = 255;
                    }
                }
            }
        }
        invalidateStampRaster();
        renderStampPreview();
        return;
    }

    const stageGray = tab === 'engrave' ? state.engraveGray : state.lastSketchGray;
    if (!stageGray) return;
    const erased = tab === 'engrave' ? (state.engraveErased ??= new Uint8Array(w * h)) : null;

    const r = Math.max(1, rawSize / 2);
    const rSq = r * r;
    const steps = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / Math.max(1, r * 0.4)));

    for (let s = 0; s <= steps; s++) {
        const t = s / steps, cx = p1.x + (p2.x - p1.x) * t, cy = p1.y + (p2.y - p1.y) * t;
        for (let yy = Math.max(0, Math.floor(cy - r)); yy <= Math.min(h - 1, Math.ceil(cy + r)); yy++) {
            for (let xx = Math.max(0, Math.floor(cx - r)); xx <= Math.min(w - 1, Math.ceil(cx + r)); xx++) {
                const dx = xx - cx, dy = yy - cy;
                if (dx * dx + dy * dy <= rSq) {
                    const i = yy * w + xx;
                    stageGray[i] = 255;
                    if (erased) erased[i] = 1;
                }
            }
        }
    }

    if (tab === 'engrave') {
        renderEngravePreview(true, () => renderStampPreview());
    } else {
        redrawSketchAndEngraveFromGray(() => renderStampPreview());
    }
}

export function startEraseAt(clientX, clientY, touch = false) {
    const tab = state.currentTab;
    if (!state.eraserMode || !state.lastSketchGray || tab === 'photo') return false;
    const pt = getActiveCanvasCoords(clientX, clientY, touch);
    if (!pt) return false;

    if (tab === 'coloring') {
        coloringStroke = beginColoringStroke(els.coloringCanvas, touch);
        if (!coloringStroke) return false;
    } else {
        const gray = tab === 'stamp' ? state.stampGray : (tab === 'engrave' ? state.engraveGray : state.lastSketchGray);
        if (!gray || (tab === 'stamp' && !state.stampMeta)) return false;

        const inkHistory = getInkEraseHistory(tab);
        const history = inkHistory?.undo ?? state.sketchEraseHistory;
        if (history.length >= 15) history.shift();
        history.push(inkHistory ? captureInkErase(tab) : gray.slice());
        if (inkHistory) inkHistory.redo.length = 0;
    }

    isErasing = true;
    lastErasePt = pt;
    eraseStrokeBetween(pt, pt);
    drawPaintEraserGuide(pt);
    return true;
}

export function moveEraseAt(clientX, clientY) {
    if (!state.eraserMode || state.currentTab === 'photo') return;
    const pt = getActiveCanvasCoords(clientX, clientY, lastErasePt?.touch);
    if (!pt) return;
    if (isErasing && lastErasePt) {
        eraseStrokeBetween(lastErasePt, pt);
        lastErasePt = pt;
    }
    drawPaintEraserGuide(pt);
}

export function endErase(cancelColoring = false) {
    isErasing = false;
    lastErasePt = null;
    finishColoringStroke(els.coloringCanvas, coloringStroke, cancelColoring);
    coloringStroke = null;
}

export function getIsErasing() {
    return isErasing;
}

function getInkEraseHistory(tab) {
    if (tab === 'engrave') return { undo: state.engraveEraseHistory, redo: state.engraveEraseRedo, erased: state.engraveErased };
    if (tab === 'stamp') return { undo: state.stampEraseHistory, redo: state.stampEraseRedo, erased: state.stampErased };
    return null;
}

export function syncInkEraseHistoryButtons() {
    const history = getInkEraseHistory(state.currentTab);
    const available = Boolean(state.sourceCanvasSafe && history);
    els.eraserUndoBtn.disabled = !available || !history.undo.length;
    els.eraserRedoBtn.disabled = !available || !history.redo.length;
    els.eraserResetBtn.disabled = !available || !(history.erased || history.undo.length || history.redo.length);
}

function captureInkErase(tab) {
    return tab === 'stamp'
        ? { erased: state.stampErased?.slice() ?? null }
        : { gray: state.engraveGray.slice(), erased: state.engraveErased?.slice() ?? null };
}

function restoreInkErase(tab, { gray, erased }) {
    if (tab === 'stamp') {
        state.stampErased = erased;
        renderStampPreview();
    } else {
        state.engraveGray = gray;
        state.engraveErased = erased;
        renderEngravePreview(true, () => renderStampPreview());
    }
    syncInkEraseHistoryButtons();
}

function stepInkErase(tab, from, to) {
    if (!from.length) return;
    endErase();
    to.push(captureInkErase(tab));
    restoreInkErase(tab, from.pop());
}

export function resetInkErase() {
    const tab = state.currentTab;
    const history = getInkEraseHistory(tab);
    if (!history || !state.sourceCanvasSafe) return;
    endErase();
    history.undo.length = history.redo.length = 0;
    const gray = tab === 'engrave' ? state.lastSketchGray?.slice() ?? null : null;
    restoreInkErase(tab, { gray, erased: null });
}

export function redoInkErase() {
    const tab = state.currentTab;
    const history = getInkEraseHistory(tab);
    if (history) stepInkErase(tab, history.redo, history.undo);
}

export function undoErase() {
    const tab = state.currentTab;
    if (tab === 'coloring') {
        undoColoringStroke(els.coloringCanvas);
        return;
    }
    const history = getInkEraseHistory(tab);
    if (history) {
        stepInkErase(tab, history.undo, history.redo);
        return;
    }
    if (tab === 'sketch' && state.sketchEraseHistory.length) {
        state.lastSketchGray = state.sketchEraseHistory.pop();
        redrawSketchAndEngraveFromGray(() => renderStampPreview());
    }
}
