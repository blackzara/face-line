import { state } from '../core/state.js';
import { els } from '../core/dom.js';
import { getActiveStampLayer, getImageStampLayer, renderStampPreview } from '../engines/stamp-engine.js';
import { clearAllOverlays, startEraseAt, moveEraseAt, endErase, getIsErasing } from '../engines/eraser-engine.js';

export const SIZE_UNITS = ['px', 'mm', 'cm'];
export const STAMP_PRINT_DPI = 300;

let isZoomPanning = false, panStartX = 0, panStartY = 0, panOriginX = 0, panOriginY = 0, isSpacePressed = false;
let draggingStampLayer = null, stampDragStartX = 0, stampDragStartY = 0;
let pinchStartDist = 0, pinchStartScale = 1, isTouchPanning = false;
let dragStartX = 0, dragDeltaX = 0, isDragging = false;

export function pxToUnitStr(pxVal, unit) {
    if (unit === 'px') return String(Math.min(9999, Math.round(pxVal)));
    const mmVal = (pxVal / STAMP_PRINT_DPI) * 25.4;
    if (unit === 'mm') return mmVal >= 100 ? mmVal.toFixed(0) : mmVal.toFixed(1);
    const cmVal = mmVal / 10;
    return cmVal >= 10 ? cmVal.toFixed(1) : cmVal.toFixed(2);
}

export function unitStrToPx(valStr, unit) {
    const num = parseFloat(String(valStr).replace(/[^0-9.]/g, ''));
    if (isNaN(num) || num <= 0) return 0;
    if (unit === 'px') return num;
    if (unit === 'mm') return (num / 25.4) * STAMP_PRINT_DPI;
    return ((num * 10) / 25.4) * STAMP_PRINT_DPI;
}

export function updateDimensionDisplay() {
    if (!els.dimWInput || !els.dimHInput) return;
    let wPx = 0, hPx = 0;

    if (state.currentSlide === 3 && els.stampCanvas && els.stampCanvas.width > 0) {
        const borderLayers = state.stampLayers.filter((l) => l.type === 'border');
        if (borderLayers.length > 0) {
            const outer = borderLayers.slice().sort((a, b) => b.size - a.size)[0];
            const side = Math.min(els.stampCanvas.width, els.stampCanvas.height);
            const maxR = Math.max(20, (side / 2) - (outer.thick || 6) - 12);
            const pct = (outer.size || 95) / 100;
            let rx = maxR * pct, ry = maxR * pct;
            if (outer.shape === 'ovalH') ry *= 0.72;
            else if (outer.shape === 'ovalV') rx *= 0.72;
            wPx = rx * 2;
            hPx = ry * 2;
        } else if (state.stampMeta && state.stampMeta.dw > 0) {
            wPx = state.stampMeta.dw;
            hPx = state.stampMeta.dh;
        } else {
            wPx = els.stampCanvas.width;
            hPx = els.stampCanvas.height;
        }
    } else {
        const tCvs = state.currentSlide === 0 ? els.origCanvas : (state.currentSlide === 1 ? els.sketchCanvas : els.engraveCanvas);
        if (tCvs && tCvs.width > 0) {
            wPx = tCvs.width * state.zoomScale;
            hPx = tCvs.height * state.zoomScale;
        }
    }

    state.lastDimPx = { w: wPx, h: hPx };
    const unit = SIZE_UNITS[state.sizeUnitIdx];
    if (document.activeElement !== els.dimWInput) els.dimWInput.value = pxToUnitStr(wPx, unit);
    if (document.activeElement !== els.dimHInput) els.dimHInput.value = pxToUnitStr(hPx, unit);
}

export function updateZoomBadge() {
    if (els.zoomPctText && document.activeElement !== els.zoomPctText) {
        if (state.currentSlide === 3) {
            const active = getActiveStampLayer();
            if (active && active.type === 'image') {
                els.zoomPctText.value = (active.scalePct || 100) + '%';
                updateDimensionDisplay();
                return;
            }
            if (active && active.type === 'border') {
                els.zoomPctText.value = (active.size || 95) + '%';
                updateDimensionDisplay();
                return;
            }
        }
        els.zoomPctText.value = Math.round(state.zoomScale * 100) + '%';
    }
    updateDimensionDisplay();
}

function clampZoomPan() {
    if (Math.abs(state.zoomScale - 1) < 0.001) {
        state.zoomScale = 1;
        state.zoomPanX = 0;
        state.zoomPanY = 0;
        return;
    }
    const curItem = els.sliderViewport.querySelectorAll('.slide-item')[state.currentSlide];
    const curWrap = curItem ? curItem.querySelector('.canvas-wrap') : null;
    if (!curWrap) return;

    const vpRect = els.sliderViewport.getBoundingClientRect();
    const ac = curWrap.querySelector('canvas');
    const cW = (ac && ac.offsetWidth > 0 ? ac.offsetWidth : curWrap.offsetWidth) * state.zoomScale;
    const cH = (ac && ac.offsetHeight > 0 ? ac.offsetHeight : curWrap.offsetHeight) * state.zoomScale;
    const offX = ac ? ac.offsetLeft * state.zoomScale : 0;
    const offY = ac ? ac.offsetTop * state.zoomScale : 0;

    state.zoomPanX = cW <= vpRect.width
        ? (vpRect.width - cW) / 2 - offX
        : Math.max(vpRect.width - cW - offX, Math.min(-offX, state.zoomPanX));
    state.zoomPanY = cH <= vpRect.height
        ? (vpRect.height - cH) / 2 - offY
        : Math.max(vpRect.height - cH - offY, Math.min(-offY, state.zoomPanY));
}

export function applyCanvasZoomTransform() {
    clampZoomPan();
    document.querySelectorAll('.slide-item .canvas-wrap').forEach((w, idx) => {
        if (state.zoomScale === 1 || idx !== state.currentSlide) {
            w.style.transformOrigin = '';
            w.style.transform = '';
        } else {
            w.style.transformOrigin = '0 0';
            w.style.transform = `translate(${state.zoomPanX}px, ${state.zoomPanY}px) scale(${state.zoomScale})`;
        }
    });
    clearAllOverlays();
}

export function resetCanvasZoom() {
    state.zoomScale = 1;
    state.zoomPanX = 0;
    state.zoomPanY = 0;
    applyCanvasZoomTransform();
    if (state.currentSlide === 3) renderStampPreview(updateDimensionDisplay);
    updateZoomBadge();
}

function tryStartStampLayerDrag(clientX, clientY) {
    if (state.currentSlide !== 3 || state.eraserMode || !els.stampCanvas) return false;
    const activeLayer = getActiveStampLayer();
    if (!activeLayer || activeLayer.locked) return false;

    if ((activeLayer.type === 'text' && (activeLayer.text || '').trim()) || activeLayer.type === 'image') {
        draggingStampLayer = activeLayer;
        stampDragStartX = clientX;
        stampDragStartY = clientY;
        activeLayer._origOffX = activeLayer.offX || 0;
        activeLayer._origOffY = activeLayer.offY || 0;
        return true;
    }
    return false;
}

function moveStampLayerDrag(clientX, clientY) {
    if (!draggingStampLayer || !els.stampCanvas) return false;
    const rect = els.stampCanvas.getBoundingClientRect();
    const ds = rect.width > 0 ? els.stampCanvas.width / rect.width : 1;
    const dx = (clientX - stampDragStartX) * ds;
    const dy = (clientY - stampDragStartY) * ds;

    if (draggingStampLayer.type === 'image') {
        const visibleW = state.stampMeta ? state.stampMeta.visibleW : 0;
        const boundW = els.stampCanvas ? els.stampCanvas.width : 0;
        draggingStampLayer.offX = visibleW > boundW ? ((draggingStampLayer._origOffX || 0) + dx) : 0;
        draggingStampLayer.offY = (draggingStampLayer._origOffY || 0) + dy;
    } else if (draggingStampLayer.type === 'text') {
        draggingStampLayer.offX = (draggingStampLayer._origOffX || 0) + dx;
        draggingStampLayer.offY = (draggingStampLayer._origOffY || 0) + dy;
    }

    renderStampPreview(updateDimensionDisplay);
    return true;
}

export function initViewportEvents({ onGoToSlide, onRenderStampRows }) {
    const applyManualDimensionInput = (changedAxis) => {
        const unit = SIZE_UNITS[state.sizeUnitIdx];
        const inp = changedAxis === 'w' ? els.dimWInput : els.dimHInput;
        const targetPx = unitStrToPx(inp.value, unit);
        const origPx = changedAxis === 'w' ? state.lastDimPx.w : state.lastDimPx.h;
        if (targetPx <= 0 || origPx <= 0) {
            updateDimensionDisplay();
            return;
        }
        const ratio = targetPx / origPx;
        if (state.currentSlide === 3) {
            const borderLayers = state.stampLayers.filter((l) => l.type === 'border');
            if (borderLayers.length > 0) {
                borderLayers.forEach((b) => {
                    if (!b.locked) b.size = Math.max(10, Math.min(10000, Math.round((b.size || 95) * ratio)));
                });
            } else {
                const imgL = getImageStampLayer();
                if (imgL && !imgL.locked) imgL.scalePct = Math.max(10, Math.min(10000, Math.round((imgL.scalePct || 100) * ratio)));
            }
            if (onRenderStampRows) onRenderStampRows();
            renderStampPreview(updateDimensionDisplay);
            updateZoomBadge();
        } else {
            state.zoomScale = Math.max(0.1, Math.min(100, state.zoomScale * ratio));
            applyCanvasZoomTransform();
            updateZoomBadge();
        }
    };

    const dimInputs = [els.dimWInput, els.dimHInput];
    dimInputs.forEach((inp, idx) => {
        if (!inp) return;
        const nextField = idx === 0 ? els.dimHInput : els.zoomPctText;

        inp.addEventListener('focus', () => inp.select());
        inp.addEventListener('input', () => {
            inp.value = inp.value.replace(/[^0-9.]/g, '').slice(0, 4);
        });
        inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                e.preventDefault();
                if (nextField) nextField.focus();
                else inp.blur();
            }
        });
        inp.addEventListener('blur', () => applyManualDimensionInput(idx === 0 ? 'w' : 'h'));
    });

    if (els.unitToggleBtn) {
        els.unitToggleBtn.addEventListener('click', () => {
            state.sizeUnitIdx = (state.sizeUnitIdx + 1) % SIZE_UNITS.length;
            els.unitToggleBtn.textContent = SIZE_UNITS[state.sizeUnitIdx];
            updateDimensionDisplay();
        });
    }

    if (els.zoomPctText) {
        els.zoomPctText.addEventListener('focus', () => {
            els.zoomPctText.value = els.zoomPctText.value.replace(/[^0-9]/g, '');
            els.zoomPctText.select();
        });
        els.zoomPctText.addEventListener('input', () => {
            els.zoomPctText.value = els.zoomPctText.value.replace(/[^0-9]/g, '').slice(0, 5);
        });

        els.zoomPctText.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                els.zoomPctText.blur();
            }
        });

        els.zoomPctText.addEventListener('blur', () => {
            const rawNum = parseInt(els.zoomPctText.value.replace(/[^0-9]/g, ''), 10);
            if (!isNaN(rawNum) && rawNum > 0) {
                if (state.currentSlide === 3) {
                    const active = getActiveStampLayer();
                    if (active && !active.locked) {
                        const clamped = Math.max(10, Math.min(10000, rawNum));
                        if (active.type === 'image') active.scalePct = clamped;
                        else if (active.type === 'border') active.size = clamped;
                        if (onRenderStampRows) onRenderStampRows();
                        renderStampPreview(updateDimensionDisplay);
                    }
                } else {
                    const clampedPct = Math.max(10, Math.min(10000, rawNum));
                    state.zoomScale = clampedPct / 100;
                    applyCanvasZoomTransform();
                }
            }
            updateZoomBadge();
        });
    }

    els.sliderViewport.addEventListener('wheel', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const zf = e.deltaY < 0 ? 1.18 : 1 / 1.18;

        if (state.currentSlide === 3) {
            const active = getActiveStampLayer();
            if (active && active.locked) return;
            if (active && active.type === 'image') {
                active.scalePct = Math.max(10, Math.min(10000, Math.round((active.scalePct || 100) * zf)));
                if (onRenderStampRows) onRenderStampRows();
                renderStampPreview(updateDimensionDisplay);
                updateZoomBadge();
                return;
            }
            if (active && active.type === 'border') {
                active.size = Math.max(10, Math.min(10000, Math.round((active.size || 95) * zf)));
                if (onRenderStampRows) onRenderStampRows();
                renderStampPreview(updateDimensionDisplay);
                updateZoomBadge();
                return;
            }
        }

        const curItem = els.sliderViewport.querySelectorAll('.slide-item')[state.currentSlide];
        const curWrap = curItem ? curItem.querySelector('.canvas-wrap') : null;
        if (!curWrap) return;

        const wRect = curWrap.getBoundingClientRect();
        const lx = (e.clientX - wRect.left) / state.zoomScale;
        const ly = (e.clientY - wRect.top) / state.zoomScale;
        const minScale = (state.currentSlide === 3) ? 0.1 : 1;
        const nextScale = Math.max(minScale, Math.min(100, state.zoomScale * zf));
        if (Math.abs(nextScale - state.zoomScale) < 0.0001) return;

        state.zoomPanX = e.clientX - (wRect.left - state.zoomPanX) - lx * nextScale;
        state.zoomPanY = e.clientY - (wRect.top - state.zoomPanY) - ly * nextScale;
        state.zoomScale = nextScale;
        applyCanvasZoomTransform();
        updateZoomBadge();
        if (state.eraserMode) moveEraseAt(e.clientX, e.clientY);
    }, { passive: false, capture: true });

    els.sliderViewport.addEventListener('contextmenu', (e) => {
        if (state.zoomScale !== 1 || state.currentSlide === 3) e.preventDefault();
    });

    window.addEventListener('mousedown', (e) => {
        const r = els.sliderViewport.getBoundingClientRect();
        if (!(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)) return;
        const isPanBtn = (e.button === 2 || e.button === 1 || (e.button === 0 && (!state.eraserMode || isSpacePressed)));

        if (e.button === 0 && !isSpacePressed && tryStartStampLayerDrag(e.clientX, e.clientY)) {
            isDragging = false;
            e.stopPropagation();
            e.preventDefault();
            return;
        }
        if (state.zoomScale !== 1 && isPanBtn) {
            isZoomPanning = true;
            isDragging = false;
            panStartX = e.clientX;
            panStartY = e.clientY;
            panOriginX = state.zoomPanX;
            panOriginY = state.zoomPanY;
            e.stopPropagation();
            e.preventDefault();
            return;
        }
        if (state.eraserMode && e.button === 0 && startEraseAt(e.clientX, e.clientY)) {
            isDragging = false;
            e.stopPropagation();
            e.preventDefault();
        }
    }, { capture: true });

    window.addEventListener('mousemove', (e) => {
        if (moveStampLayerDrag(e.clientX, e.clientY)) { e.stopPropagation(); return; }
        if (isZoomPanning) {
            state.zoomPanX = panOriginX + (e.clientX - panStartX);
            state.zoomPanY = panOriginY + (e.clientY - panStartY);
            applyCanvasZoomTransform();
            e.stopPropagation();
            return;
        }
        if (state.eraserMode && state.currentSlide > 0) {
            const r = els.sliderViewport.getBoundingClientRect();
            if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
                moveEraseAt(e.clientX, e.clientY);
            } else {
                clearAllOverlays();
            }
        }
    }, { capture: true });

    window.addEventListener('mouseup', () => {
        draggingStampLayer = null;
        isZoomPanning = false;
        endErase();
    }, { capture: true });

    window.addEventListener('keydown', (e) => { if (e.code === 'Space' && document.activeElement.tagName !== 'INPUT') isSpacePressed = true; });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') isSpacePressed = false; });

    els.sliderViewport.addEventListener('touchstart', (e) => {
        if (e.touches.length === 2) {
            endErase();
            clearAllOverlays();
            isDragging = false;
            isTouchPanning = false;
            draggingStampLayer = null;
            const t1 = e.touches[0], t2 = e.touches[1];
            pinchStartDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
            if (state.currentSlide === 3) {
                const active = getActiveStampLayer();
                pinchStartScale = active ? (active.type === 'image' ? (active.scalePct || 100) : (active.size || 95)) : state.zoomScale;
            } else {
                pinchStartScale = state.zoomScale;
            }
            e.preventDefault();
            return;
        }
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        if (state.eraserMode && startEraseAt(t.clientX, t.clientY, true)) { isDragging = false; e.preventDefault(); return; }
        if (tryStartStampLayerDrag(t.clientX, t.clientY)) { isDragging = false; e.stopPropagation(); return; }
        if (state.zoomScale > 1.01) {
            isTouchPanning = true;
            isDragging = false;
            panStartX = t.clientX;
            panStartY = t.clientY;
            panOriginX = state.zoomPanX;
            panOriginY = state.zoomPanY;
            e.stopPropagation();
        }
    }, { passive: false, capture: true });

    els.sliderViewport.addEventListener('touchmove', (e) => {
        if (e.touches.length === 2 && pinchStartDist > 0) {
            const t1 = e.touches[0], t2 = e.touches[1];
            const ratio = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) / pinchStartDist;
            if (state.currentSlide === 3) {
                const active = getActiveStampLayer();
                if (active && !active.locked) {
                    if (active.type === 'image') active.scalePct = Math.max(10, Math.min(10000, Math.round(pinchStartScale * ratio)));
                    else if (active.type === 'border') active.size = Math.max(10, Math.min(10000, Math.round(pinchStartScale * ratio)));
                    if (onRenderStampRows) onRenderStampRows();
                    renderStampPreview(updateDimensionDisplay);
                    updateZoomBadge();
                }
                e.preventDefault();
                return;
            }
            const midX = (t1.clientX + t2.clientX) * 0.5, midY = (t1.clientY + t2.clientY) * 0.5;
            const curItem = els.sliderViewport.querySelectorAll('.slide-item')[state.currentSlide];
            const curWrap = curItem ? curItem.querySelector('.canvas-wrap') : null;
            if (curWrap) {
                const wRect = curWrap.getBoundingClientRect();
                const lx = (midX - wRect.left) / state.zoomScale, ly = (midY - wRect.top) / state.zoomScale;
                const nextScale = Math.max(1, Math.min(100, pinchStartScale * ratio));
                state.zoomPanX = midX - (wRect.left - state.zoomPanX) - lx * nextScale;
                state.zoomPanY = midY - (wRect.top - state.zoomPanY) - ly * nextScale;
                state.zoomScale = nextScale;
                applyCanvasZoomTransform();
                updateZoomBadge();
            }
            e.preventDefault();
            return;
        }
        if (!e.touches.length) return;
        const t = e.touches[0];
        if (getIsErasing()) { moveEraseAt(t.clientX, t.clientY); e.preventDefault(); return; }
        if (moveStampLayerDrag(t.clientX, t.clientY)) { e.preventDefault(); e.stopPropagation(); return; }
        if (isTouchPanning && state.zoomScale > 1.01) {
            state.zoomPanX = panOriginX + (t.clientX - panStartX);
            state.zoomPanY = panOriginY + (t.clientY - panStartY);
            applyCanvasZoomTransform();
            e.preventDefault();
            e.stopPropagation();
        }
    }, { passive: false, capture: true });

    const finishTouch = () => {
        clearAllOverlays();
        draggingStampLayer = null;
        endErase();
        pinchStartDist = 0;
        isTouchPanning = false;
    };
    els.sliderViewport.addEventListener('touchend', finishTouch, { capture: true });
    els.sliderViewport.addEventListener('touchcancel', finishTouch, { capture: true });

    const onDragStart = (x) => {
        // 지우개를 사용할 수 있는 탭에서는 빈 공간에서도 스와이프를 막는다.
        if (state.eraserMode && state.currentSlide !== 0) {
            isDragging = false;
            return;
        }
        isDragging = true;
        dragStartX = x;
        dragDeltaX = 0;
        els.sliderTrack.style.transition = 'none';
    };

    const onDragMove = (x) => {
        if (!isDragging) return;
        dragDeltaX = x - dragStartX;
        const vw = els.sliderViewport.offsetWidth || 1;
        els.sliderTrack.style.transform = `translateX(${-(state.currentSlide * 25) + (dragDeltaX / vw) * 25}%)`;
    };

    const onDragEnd = () => {
        if (!isDragging) return;
        isDragging = false;
        if (Math.abs(dragDeltaX) > 45) {
            onGoToSlide(dragDeltaX > 0 ? Math.max(0, state.currentSlide - 1) : Math.min(3, state.currentSlide + 1));
        } else {
            onGoToSlide(state.currentSlide);
        }
    };

    els.sliderViewport.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1 && state.zoomScale <= 1.01) onDragStart(e.touches[0].clientX);
    }, { passive: true });

    els.sliderViewport.addEventListener('touchmove', (e) => {
        if (e.touches.length === 1 && state.zoomScale <= 1.01) onDragMove(e.touches[0].clientX);
    }, { passive: true });

    els.sliderViewport.addEventListener('touchend', onDragEnd);
    els.sliderViewport.addEventListener('mousedown', (e) => onDragStart(e.clientX));
    window.addEventListener('mousemove', (e) => onDragMove(e.clientX));
    window.addEventListener('mouseup', onDragEnd);

    window.addEventListener('resize', () => {
        if (state.currentSlide === 3) renderStampPreview(updateDimensionDisplay);
    });
}
