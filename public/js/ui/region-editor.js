import { createControlCard } from './slider-factory.js';
import { els } from '../core/dom.js';
import { state } from '../core/state.js';
import { createFilledAccessoryPhoto, getAutomaticAccessoryRegion } from '../engines/face-accessory.js';
import { applyCanvasRotation } from '../engines/mask-engine.js';
import { getStampPreviewPlacement } from '../engines/stamp-engine.js';
import { MASK_PREVIEW_COLOR, writeMaskPreviewPixels } from './mask-preview-style.js';
import { getAutomaticBackgroundRegion, getEditedRegion, saveEditedRegion } from '../engines/region-edits.js';
import { hideTouchLoupe, showTouchLoupe } from './touch-loupe.js';

const MAX_REGION_UNDO = 15;

export function initRegionEditor({ onApply, onDraftChange, onVisibilityChange }) {
    const app = document.getElementById('appContainer');
    const editor = document.getElementById('regionEditor');
    const photoCanvas = els.origCanvas;
    const canvases = {
        photo: photoCanvas,
        sketch: els.sketchCanvas,
        engrave: els.engraveCanvas,
        coloring: els.coloringCanvas,
        stamp: els.stampCanvas
    };
    const viewport = document.getElementById('sliderViewport');
    let canvas = photoCanvas;
    const photo = document.getElementById('regionEditorPhoto');
    const overlay = document.getElementById('regionEditorOverlay');
    const brushLayer = document.createElement('div');
    brushLayer.className = 'region-editor-layer region-brush-preview';
    brushLayer.setAttribute('aria-hidden', 'true');
    brushLayer.hidden = true;
    const brushOutline = document.createElement('div');
    brushOutline.className = 'region-brush-outline';
    brushLayer.append(brushOutline);
    const add = document.getElementById('regionEditorAdd');
    const remove = document.getElementById('regionEditorRemove');
    const undo = document.getElementById('regionEditorUndo');
    let brushSize = 14;
    const brushControl = createControlCard(
        { label: '브러시 크기', min: 4, max: 60, step: 1, unit: 'px' },
        brushSize,
        (value) => {
            brushSize = value;
            showBrushSize();
        }
    );
    brushControl.querySelector('input').setAttribute('aria-label', '브러시 크기');
    const [decrease, increase] = brushControl.querySelectorAll('.step-tri-btn');
    decrease.setAttribute('aria-label', '브러시 크기 줄이기');
    increase.setAttribute('aria-label', '브러시 크기 늘리기');
    document.getElementById('regionEditorBrushControl').replaceWith(brushControl);
    const fillPreviewButton = document.getElementById('regionEditorFillPreview');
    const editButtons = [...document.querySelectorAll('[data-edit-region]')];
    const photoCtx = photo.getContext('2d');
    const overlayCtx = overlay.getContext('2d');

    let source;
    let kind;
    let adding = true;
    let stroke;
    let fillPreview;
    let toSource;
    let brushPosition;
    const touches = new Set();
    const drafts = new Map();
    const histories = new Map();
    const committedHistories = new Map();

    function setMode(next) {
        adding = next;
        brushOutline.classList.toggle('removing', !next);
        add.setAttribute('aria-pressed', String(next));
        remove.setAttribute('aria-pressed', String(!next));
        showBrushSize();
    }

    function automaticRegion() {
        return kind === 'background' ? getAutomaticBackgroundRegion() : getAutomaticAccessoryRegion();
    }

    function applyRegionTransform(ctx) {
        const { width, height } = photoCanvas;
        const scale = Math.min(canvas.width / width, canvas.height / height);
        const dw = width * scale;
        const dh = height * scale;
        // 도장은 원본에서 만든 도안이 별도의 크기와 위치로 배치된다.
        const stampPlacement = canvas === els.stampCanvas ? getStampPreviewPlacement() : null;
        const bounds = stampPlacement ?? { dx: (canvas.width - dw) / 2, dy: (canvas.height - dh) / 2, dw, dh };
        ctx.translate(bounds.dx, bounds.dy);
        ctx.scale(bounds.dw / width, bounds.dh / height);
        applyCanvasRotation(ctx, width, height);
    }

    function redrawMask() {
        overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
        overlayCtx.save();
        overlayCtx.imageSmoothingEnabled = false;
        applyRegionTransform(overlayCtx);
        toSource = overlayCtx.getTransform().inverse();
        overlayCtx.drawImage(drafts.get(kind), 0, 0);
        overlayCtx.restore();
    }

    function renderBrush() {
        const visible = Boolean(kind && brushPosition && !overlay.hidden);
        brushLayer.hidden = !visible;
        if (!visible) return;
        const rect = overlay.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const layoutWidth = parseFloat(overlay.style.width) || overlay.offsetWidth;
        const diameter = brushSize * layoutWidth / rect.width;
        brushOutline.style.width = `${diameter}px`;
        brushOutline.style.height = `${diameter}px`;
        brushOutline.style.left = `${brushPosition.x * 100}%`;
        brushOutline.style.top = `${brushPosition.y * 100}%`;
    }

    function showBrushSize() {
        if (!kind || overlay.hidden) return;
        if (!brushPosition) {
            const rect = overlay.getBoundingClientRect();
            const view = viewport.getBoundingClientRect();
            const left = Math.max(rect.left, view.left);
            const right = Math.min(rect.right, view.right);
            const top = Math.max(rect.top, view.top);
            const bottom = Math.min(rect.bottom, view.bottom);
            if (right <= left || bottom <= top) return;
            brushPosition = { x: ((left + right) / 2 - rect.left) / rect.width, y: ((top + bottom) / 2 - rect.top) / rect.height };
        }
        renderBrush();
    }

    function sizeView() {
        if (!kind) return;
        const scale = Math.min(canvas.offsetWidth / canvas.width, canvas.offsetHeight / canvas.height);
        for (const layer of [photo, overlay, brushLayer]) {
            layer.style.width = `${canvas.width * scale}px`;
            layer.style.height = `${canvas.height * scale}px`;
        }
        renderBrush();
    }

    function redrawView() {
        if (!kind || source !== state.sourceCanvasSafe) return;
        overlay.width = canvas.width;
        overlay.height = canvas.height;
        if (fillPreview) {
            photo.width = canvas.width;
            photo.height = canvas.height;
            photoCtx.save();
            applyRegionTransform(photoCtx);
            photoCtx.drawImage(fillPreview.filledCanvas, 0, 0);
            photoCtx.restore();
        }
        sizeView();
        redrawMask();
    }

    function setVisibility(visible) {
        editor.hidden = !visible;
        photo.hidden = !visible || !fillPreview;
        overlay.hidden = !visible || Boolean(fillPreview);
        renderBrush();
        updateUndoButton();
        fillPreviewButton.hidden = !visible || kind !== 'accessory';
        fillPreviewButton.setAttribute('aria-pressed', String(Boolean(fillPreview)));
        canvas.parentElement.classList.toggle('region-editing', visible);
        canvas.parentElement.classList.toggle('region-fill-preview', visible && Boolean(fillPreview));
        onVisibilityChange();
        for (const button of editButtons) {
            button.setAttribute('aria-expanded', String(visible && button.dataset.editRegion === kind));
        }
    }

    function close() {
        if (stroke && overlay.hasPointerCapture(stroke.id)) overlay.releasePointerCapture(stroke.id);
        stroke = null;
        touches.clear();
        hideTouchLoupe();
        fillPreview = null;
        brushPosition = null;
        kind = null;
        setVisibility(false);
    }

    function canEditOnTab(targetKind) {
        const tab = app.dataset.tab;
        return Boolean(canvases[tab]) && (targetKind === 'background' || tab === 'photo' || tab === 'sketch');
    }

    function activeCanvas() {
        return canvases[app.dataset.tab];
    }

    function sync() {
        if (source !== state.sourceCanvasSafe) {
            close();
            drafts.clear();
            histories.clear();
            committedHistories.clear();
            source = state.sourceCanvasSafe;
        }
        for (const button of editButtons) {
            button.disabled = !source || !canEditOnTab(button.dataset.editRegion);
        }
        if (kind && (!canEditOnTab(kind) || canvas !== activeCanvas())) close();
    }

    function open(nextKind) {
        sync();
        if (!source || !canEditOnTab(nextKind)) return;
        if (kind === nextKind) return close();
        close();
        kind = nextKind;
        canvas = activeCanvas();
        canvas.parentElement.append(photo, overlay, brushLayer);
        if (!drafts.has(kind)) {
            drafts.set(kind, createDraftCanvas(source, getEditedRegion(kind) ?? automaticRegion()));
        }
        setMode(true);
        setVisibility(true);
        redrawView();
        showBrushSize();
    }

    function showBrushAt(event) {
        const rect = overlay.getBoundingClientRect();
        const x = (event.clientX - rect.left) / rect.width;
        const y = (event.clientY - rect.top) / rect.height;
        brushPosition = { x, y };
        renderBrush();
        const position = { x, y, scale: overlay.width / rect.width };
        if (event.pointerType === 'touch') {
            showTouchLoupe(canvas, {
                x: x * canvas.width,
                y: y * canvas.height,
                clientX: event.clientX,
                clientY: event.clientY
            }, brushSize * position.scale, overlay);
        }
        return position;
    }

    function point(position) {
        const { x, y } = toSource.transformPoint({ x: position.x * overlay.width, y: position.y * overlay.height });
        return {
            x, y,
            scale: position.scale * Math.hypot(toSource.a, toSource.b)
        };
    }

    function canvasAlpha(draft) {
        const { width, height } = draft;
        const data = draft.getContext('2d').getImageData(0, 0, width, height).data;
        const alpha = new Uint8Array(width * height);
        for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
        return alpha;
    }

    function updateUndoButton() {
        undo.disabled = !histories.get(kind)?.length;
    }

    function recordChange(before) {
        const draft = drafts.get(kind);
        const after = canvasAlpha(draft);
        if (!after.some((alpha, index) => alpha !== before[index])) return;
        const history = histories.get(kind) ?? [];
        if (history.length >= MAX_REGION_UNDO) history.shift();
        history.push(before);
        histories.set(kind, history);
        updateUndoButton();
        onDraftChange(kind);
    }

    function finishStroke() {
        const before = stroke?.before;
        stroke = null;
        if (before) recordChange(before);
    }

    function paint(from, to) {
        const draft = drafts.get(kind);
        stroke.before ??= canvasAlpha(draft);
        const ctx = draft.getContext('2d');
        const radius = brushSize * to.scale / 2;
        ctx.save();
        ctx.globalCompositeOperation = adding ? 'source-over' : 'destination-out';
        ctx.fillStyle = ctx.strokeStyle = MASK_PREVIEW_COLOR;
        ctx.lineWidth = radius * 2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(to.x, to.y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        redrawMask();
    }

    overlay.addEventListener('pointerdown', (event) => {
        if (!kind || event.button !== 0) return;
        event.stopPropagation();
        if (event.pointerType === 'touch') {
            touches.add(event.pointerId);
            if (touches.size > 1) {
                finishStroke();
                brushPosition = null;
                renderBrush();
                hideTouchLoupe();
                return;
            }
        } else {
            event.preventDefault();
        }
        const start = point(showBrushAt(event));
        const mouseOrPen = event.pointerType !== 'touch';
        stroke = { id: event.pointerId, previous: start };
        overlay.setPointerCapture(event.pointerId);
        if (mouseOrPen) paint(start, start);
    });
    overlay.addEventListener('pointermove', (event) => {
        if (!kind || touches.size > 1) return;
        const position = showBrushAt(event);
        if (stroke?.id !== event.pointerId) return;
        const next = point(position);
        const distance = Math.hypot(next.x - stroke.previous.x, next.y - stroke.previous.y);
        if (!stroke.before && distance < 3 * next.scale) return;
        paint(stroke.previous, next);
        stroke.previous = next;
    });
    overlay.addEventListener('pointerenter', (event) => {
        if (kind && event.pointerType !== 'touch') showBrushAt(event);
    });
    overlay.addEventListener('pointerleave', (event) => {
        if (!stroke && event.pointerType !== 'touch') {
            brushPosition = null;
            renderBrush();
        }
    });
    overlay.addEventListener('pointerup', (event) => {
        if (stroke?.id === event.pointerId) {
            if (!stroke.before) paint(stroke.previous, point(showBrushAt(event)));
            finishStroke();
        }
        touches.delete(event.pointerId);
        if (event.pointerType === 'touch') hideTouchLoupe();
    });
    function cancelPointer(event) {
        if (stroke?.id === event.pointerId) finishStroke();
        touches.delete(event.pointerId);
        if (event.pointerType === 'touch') hideTouchLoupe();
    }
    overlay.addEventListener('pointercancel', cancelPointer);
    overlay.addEventListener('lostpointercapture', cancelPointer);
    overlay.addEventListener('mousedown', (event) => {
        if (event.button === 0) event.stopPropagation();
    });
    overlay.addEventListener('touchstart', (event) => {
        if (event.touches.length === 1) event.stopPropagation();
    }, { passive: true });

    function readDraftRegion(targetKind = kind) {
        const draft = drafts.get(targetKind);
        const pixels = draft.getContext('2d').getImageData(0, 0, draft.width, draft.height).data;
        const mask = Uint8Array.from({ length: draft.width * draft.height },
            (_, index) => Number(pixels[index * 4 + 3] >= 128));
        return { mask, maskWidth: draft.width, maskHeight: draft.height };
    }

    function commitDraft(targetKind) {
        if (source !== state.sourceCanvasSafe || !drafts.has(targetKind)) return;
        const region = (targetKind === kind ? fillPreview : null) ?? readDraftRegion(targetKind);
        saveEditedRegion(source, targetKind, region);
        committedHistories.set(targetKind, [...(histories.get(targetKind) ?? [])]);
    }

    function setFillPreview(region) {
        fillPreview = region;
        setVisibility(true);
        redrawView();
        if (!region) showBrushSize();
    }

    fillPreviewButton.addEventListener('click', () => {
        if (kind !== 'accessory' || source !== state.sourceCanvasSafe) return;
        if (fillPreview) return setFillPreview(null);
        const region = readDraftRegion();
        createFilledAccessoryPhoto(source, region);
        setFillPreview(region);
    });

    add.addEventListener('click', () => {
        if (fillPreview) setFillPreview(null);
        setMode(true);
    });
    remove.addEventListener('click', () => {
        if (fillPreview) setFillPreview(null);
        setMode(false);
    });
    document.getElementById('regionEditorAuto').addEventListener('click', () => {
        if (!kind) return;
        const before = canvasAlpha(drafts.get(kind));
        drafts.set(kind, createDraftCanvas(source, automaticRegion()));
        if (fillPreview) setFillPreview(null);
        else redrawMask();
        recordChange(before);
    });
    undo.addEventListener('click', () => {
        const history = histories.get(kind);
        const before = history?.pop();
        if (!before) return;
        const draft = drafts.get(kind);
        const ctx = draft.getContext('2d');
        const pixels = ctx.createImageData(draft.width, draft.height);
        writeMaskPreviewPixels(pixels, before);
        ctx.putImageData(pixels, 0, 0);
        if (fillPreview) setFillPreview(null);
        else redrawMask();
        updateUndoButton();
        onDraftChange(kind);
    });
    document.getElementById('regionEditorCancel').addEventListener('click', () => {
        drafts.delete(kind);
        histories.set(kind, [...(committedHistories.get(kind) ?? [])]);
        close();
    });

    document.getElementById('regionEditorApply').addEventListener('click', () => {
        if (!kind || source !== state.sourceCanvasSafe) return close();
        const appliedKind = kind;
        commitDraft(kind);
        drafts.delete(kind);
        close();
        onApply(appliedKind);
    });

    for (const button of editButtons) {
        button.addEventListener('click', () => open(button.dataset.editRegion));
    }
    const sizeObserver = new ResizeObserver(sizeView);
    const canvasObserver = new MutationObserver(redrawView);
    const zoomObserver = new MutationObserver(renderBrush);
    for (const target of Object.values(canvases)) {
        sizeObserver.observe(target);
        canvasObserver.observe(target, { attributeFilter: ['width', 'height'] });
        zoomObserver.observe(target.parentElement, { attributeFilter: ['style'] });
    }
    new MutationObserver(sync).observe(app, { attributeFilter: ['data-tab'] });
    return { sync, commitDraft };
}

// 편집 영역은 회전이나 확대를 적용하기 전 사진 좌표에 저장한다.
function createDraftCanvas(source, region) {
    const draft = document.createElement('canvas');
    draft.width = source.width;
    draft.height = source.height;
    if (!region) return draft;

    const temp = document.createElement('canvas');
    temp.width = region.maskWidth;
    temp.height = region.maskHeight;
    const tempCtx = temp.getContext('2d');
    const image = tempCtx.createImageData(temp.width, temp.height);
    writeMaskPreviewPixels(image, region.mask, true);
    tempCtx.putImageData(image, 0, 0);
    const ctx = draft.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(temp, 0, 0, draft.width, draft.height);
    return draft;
}
