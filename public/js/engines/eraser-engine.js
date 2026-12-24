import { state } from '../core/state.js';
import { els } from '../core/dom.js';
import { redrawSketchAndEngraveFromGray, renderEngravePreview } from './sketch-engine.js';
import { renderStampPreview } from './stamp-engine.js';

let isErasing = false;
let lastErasePt = null;

function createOverlayCanvas(targetCanvas) {
    const wrap = targetCanvas.parentElement;
    wrap.style.position = 'relative';
    const ov = document.createElement('canvas');
    Object.assign(ov.style, { position: 'absolute', pointerEvents: 'none', zIndex: '50' });
    wrap.appendChild(ov);
    return ov;
}

const sketchOverlay = createOverlayCanvas(els.sketchCanvas);
const engraveOverlay = createOverlayCanvas(els.engraveCanvas);
const stampOverlay = createOverlayCanvas(els.stampCanvas);

const loupe = document.createElement('canvas');
loupe.width = loupe.height = 240;
loupe.setAttribute('aria-hidden', 'true');
Object.assign(loupe.style, {
    position: 'fixed', display: 'none', pointerEvents: 'none', zIndex: '1000',
    width: '120px', height: '120px', maxHeight: 'none', borderRadius: '50%',
    background: 'white', boxShadow: '0 0 0 2px white, 0 3px 12px #0006'
});
document.body.appendChild(loupe);

function showTouchLoupe(canvas, pt, diameter) {
    const ctx = loupe.getContext('2d');
    const span = Math.max(48, diameter * 1.5);
    const radius = diameter * 120 / span;
    ctx.clearRect(0, 0, 240, 240);
    ctx.drawImage(canvas, pt.x - span / 2, pt.y - span / 2, span, span, 0, 0, 240, 240);
    ctx.beginPath();
    ctx.arc(120, 120, radius, 0, Math.PI * 2);
    for (const [width, color] of [[6, 'white'], [3, '#dc2626']]) {
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        ctx.stroke();
    }
    const left = Math.max(6, Math.min(window.innerWidth - 126, pt.clientX - 60));
    const top = pt.clientY >= 166 ? pt.clientY - 160 : pt.clientY + 48;
    loupe.style.left = left + 'px';
    loupe.style.top = Math.min(top, window.innerHeight - 126) + 'px';
    loupe.style.display = 'block';
}

export function clearAllOverlays() {
    loupe.style.display = 'none';
    [sketchOverlay, engraveOverlay, stampOverlay].forEach((ov) => {
        if (ov && ov.width > 0) ov.getContext('2d').clearRect(0, 0, ov.width, ov.height);
    });
}

export function syncEraserSizeByTab() {
    const sz = (state.currentSlide === 3) ? state.stampEraserSize : state.sketchEraserSize;
    els.eraserSizeRange.value = String(sz);
    els.eraserSizeVal.textContent = sz + 'px';
}

export function drawPaintEraserGuide(pt) {
    clearAllOverlays();
    if (!state.eraserMode || state.currentSlide === 0 || !pt) return;

    const tCvs = state.currentSlide === 1 ? els.sketchCanvas : (state.currentSlide === 2 ? els.engraveCanvas : els.stampCanvas);
    const oCvs = state.currentSlide === 1 ? sketchOverlay : (state.currentSlide === 2 ? engraveOverlay : stampOverlay);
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
    const half = (parseInt(els.eraserSizeRange.value, 10) || 12) / 2;

    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, half, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = Math.max(1.5, tCvs.width / 400);
    ctx.strokeStyle = '#000';
    ctx.stroke();

    ctx.lineWidth = Math.max(1, tCvs.width / 700);
    ctx.strokeStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, Math.max(1, half - 1), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    if (pt.touch) showTouchLoupe(tCvs, pt, half * 2);
}

function getActiveCanvasCoords(clientX, clientY, touch) {
    const tCvs = state.currentSlide === 1 ? els.sketchCanvas : (state.currentSlide === 2 ? els.engraveCanvas : els.stampCanvas);
    if (!tCvs || !tCvs.width) return null;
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
    if (!state.lastSketchGray) return;
    const w = els.sketchCanvas.width;
    const h = els.sketchCanvas.height;
    const rawSize = parseInt(els.eraserSizeRange.value, 10) || 12;

    if (state.currentSlide === 3) {
        if (!state.stampGray || !state.stampMeta) return;
        const meta = state.stampMeta;
        const sx1 = ((p1.x - meta.dx) / meta.dw) * w, sy1 = ((p1.y - meta.dy) / meta.dh) * h;
        const sx2 = ((p2.x - meta.dx) / meta.dw) * w, sy2 = ((p2.y - meta.dy) / meta.dh) * h;
        const r = Math.max(1, (rawSize / 2) * (w / meta.dw));
        const rSq = r * r;
        const steps = Math.max(1, Math.ceil(Math.hypot(sx2 - sx1, sy2 - sy1) / Math.max(1, r * 0.4)));

        for (let s = 0; s <= steps; s++) {
            const t = s / steps, cx = sx1 + (sx2 - sx1) * t, cy = sy1 + (sy2 - sy1) * t;
            for (let yy = Math.max(0, Math.floor(cy - r)); yy <= Math.min(h - 1, Math.ceil(cy + r)); yy++) {
                for (let xx = Math.max(0, Math.floor(cx - r)); xx <= Math.min(w - 1, Math.ceil(cx + r)); xx++) {
                    const dx = xx - cx, dy = yy - cy;
                    if (dx * dx + dy * dy <= rSq) state.stampGray[yy * w + xx] = 255;
                }
            }
        }
        renderStampPreview();
        return;
    }

    const stageGray = state.currentSlide === 2 ? state.engraveGray : state.lastSketchGray;
    if (!stageGray) return;

    const r = Math.max(1, rawSize / 2);
    const rSq = r * r;
    const steps = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / Math.max(1, r * 0.4)));

    for (let s = 0; s <= steps; s++) {
        const t = s / steps, cx = p1.x + (p2.x - p1.x) * t, cy = p1.y + (p2.y - p1.y) * t;
        for (let yy = Math.max(0, Math.floor(cy - r)); yy <= Math.min(h - 1, Math.ceil(cy + r)); yy++) {
            for (let xx = Math.max(0, Math.floor(cx - r)); xx <= Math.min(w - 1, Math.ceil(cx + r)); xx++) {
                const dx = xx - cx, dy = yy - cy;
                if (dx * dx + dy * dy <= rSq) stageGray[yy * w + xx] = 255;
            }
        }
    }

    if (state.currentSlide === 2) {
        renderEngravePreview(true, () => renderStampPreview());
    } else {
        redrawSketchAndEngraveFromGray(() => renderStampPreview());
    }
}

export function startEraseAt(clientX, clientY, touch = false) {
    if (!state.eraserMode || !state.lastSketchGray || state.currentSlide === 0) return false;
    const pt = getActiveCanvasCoords(clientX, clientY, touch);
    if (!pt) return false;

    const gray = state.currentSlide === 3 ? state.stampGray : (state.currentSlide === 2 ? state.engraveGray : state.lastSketchGray);
    const history = state.currentSlide === 3 ? state.stampEraseHistory : (state.currentSlide === 2 ? state.engraveEraseHistory : state.sketchEraseHistory);
    if (!gray) return false;

    if (history.length >= 15) history.shift();
    history.push(new Uint8ClampedArray(gray));

    isErasing = true;
    lastErasePt = pt;
    eraseStrokeBetween(pt, pt);
    drawPaintEraserGuide(pt);
    return true;
}

export function moveEraseAt(clientX, clientY) {
    if (!state.eraserMode || state.currentSlide === 0) return;
    const pt = getActiveCanvasCoords(clientX, clientY, lastErasePt?.touch);
    if (!pt) return;
    if (isErasing && lastErasePt) {
        eraseStrokeBetween(lastErasePt, pt);
        lastErasePt = pt;
    }
    drawPaintEraserGuide(pt);
}

export function endErase() {
    isErasing = false;
    lastErasePt = null;
}

export function getIsErasing() {
    return isErasing;
}

export function undoErase() {
    if (state.currentSlide === 3) {
        if (state.stampGray && state.stampEraseHistory.length) {
            state.stampGray = state.stampEraseHistory.pop();
            renderStampPreview();
        }
        return;
    }
    if (state.currentSlide === 2) {
        if (state.engraveEraseHistory.length) {
            state.engraveGray = state.engraveEraseHistory.pop();
            renderEngravePreview(true, () => renderStampPreview());
        }
        return;
    }
    if (state.currentSlide === 1 && state.sketchEraseHistory.length) {
        state.lastSketchGray = state.sketchEraseHistory.pop();
        redrawSketchAndEngraveFromGray(() => renderStampPreview());
    }
}
