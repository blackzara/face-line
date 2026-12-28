import { createControlCard } from './slider-factory.js';
import { els } from '../core/dom.js';
import { state } from '../core/state.js';
import { createFilledAccessoryPhoto, getAutomaticAccessoryRegion } from '../engines/face-accessory.js';
import { applyCanvasRotation } from '../engines/mask-engine.js';
import { buildFilteredSourceCanvas } from '../engines/photo-engine.js';
import { getStampPreviewPlacement } from '../engines/stamp-engine.js';
import { MASK_PREVIEW_COLOR, writeMaskPreviewPixels } from './mask-preview-style.js';
import { getEditedRegion, saveEditedRegion } from '../engines/region-edits.js';
import { canSelectIllustrationSubject, detectIllustrationSubject, getBackgroundRegionWithFallback,
    prepareIllustrationBackground } from '../engines/illustration-background.js';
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
    const maskAnchor = document.createElement('div');
    maskAnchor.className = 'region-editor-layer region-mask-anchor';
    const maskView = document.createElement('div');
    maskView.className = 'region-mask-view';
    viewport.append(maskView);
    const brushOutline = document.createElement('div');
    brushOutline.className = 'region-brush-outline';
    brushOutline.setAttribute('aria-hidden', 'true');
    brushOutline.hidden = true;
    viewport.append(brushOutline);
    const add = document.getElementById('regionEditorAdd');
    const remove = document.getElementById('regionEditorRemove');
    const undo = document.getElementById('regionEditorUndo');
    const redo = document.getElementById('regionEditorRedo');
    const apply = document.getElementById('regionEditorApply');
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
    const subjectButton = document.getElementById('regionEditorSubject');
    const subjectRemoveButton = document.getElementById('regionEditorSubjectRemove');
    const subjectStatus = document.getElementById('regionEditorSubjectStatus');
    const editButtons = [...document.querySelectorAll('[data-edit-region]')];
    const backgroundButton = editButtons.find((button) => button.dataset.editRegion === 'background');
    const backgroundButtonLabel = backgroundButton.textContent;
    const photoCtx = photo.getContext('2d');
    const overlayCtx = overlay.getContext('2d');

    let source;
    let kind;
    let adding = true;
    let stroke;
    let fillPreview;
    let toSource;
    let brushPosition;
    let placementFrame;
    let subjectMode = null;
    let subjectRequest;
    let openingBackground;
    const touches = new Set();
    const drafts = new Map();
    const histories = new Map();
    const committedHistories = new Map();
    const subjectSelections = new WeakSet();

    function setMode(next) {
        setSubjectMode(null);
        adding = next;
        add.setAttribute('aria-pressed', String(next));
        remove.setAttribute('aria-pressed', String(!next));
        showBrushSize();
    }

    function showSubjectStatus(message = '') {
        subjectStatus.textContent = message;
        subjectStatus.hidden = !message;
    }

    function setSubjectMode(mode) {
        subjectMode = mode;
        subjectRequest = null;
        apply.disabled = false;
        subjectButton.setAttribute('aria-pressed', String(mode === 'add'));
        subjectRemoveButton.setAttribute('aria-pressed', String(mode === 'remove'));
        overlay.classList.toggle('region-subject-picking', Boolean(mode));
        add.setAttribute('aria-pressed', String(!mode && adding));
        remove.setAttribute('aria-pressed', String(!mode && !adding));
        showSubjectStatus();
        renderBrush();
    }

    function automaticRegion() {
        return kind === 'background' ? getBackgroundRegionWithFallback() : getAutomaticAccessoryRegion();
    }

    function applyPreviewPlacement(ctx) {
        const { width, height } = photoCanvas;
        const scale = Math.min(canvas.width / width, canvas.height / height);
        const dw = width * scale;
        const dh = height * scale;
        // 도장은 원본에서 만든 도안이 별도의 크기와 위치로 배치된다.
        const stampPlacement = canvas === els.stampCanvas ? getStampPreviewPlacement() : null;
        const bounds = stampPlacement ?? { dx: (canvas.width - dw) / 2, dy: (canvas.height - dh) / 2, dw, dh };
        ctx.translate(bounds.dx, bounds.dy);
        ctx.scale(bounds.dw / width, bounds.dh / height);
    }

    function applyRegionTransform(ctx) {
        applyPreviewPlacement(ctx);
        const { width, height } = photoCanvas;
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

    function renderBrush(imageRect) {
        const rect = kind && !subjectMode && brushPosition && !overlay.hidden ?
            imageRect ?? overlay.getBoundingClientRect() : null;
        const { x, y } = brushPosition ?? {};
        brushOutline.hidden = !rect?.width || !rect.height || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
        if (brushOutline.hidden) {
            maskView.style.removeProperty('--region-brush-cutout');
            return;
        }

        const view = viewport.getBoundingClientRect();
        const left = x - view.left - viewport.clientLeft;
        const top = y - view.top - viewport.clientTop;
        brushOutline.style.width = `${brushSize}px`;
        brushOutline.style.height = `${brushSize}px`;
        brushOutline.style.left = `${left}px`;
        brushOutline.style.top = `${top}px`;

        if (kind === 'accessory') {
            const radius = brushSize / 2;
            maskView.style.setProperty('--region-brush-cutout',
                `radial-gradient(circle at ${left}px ${top}px, transparent ${radius}px, #000 ${radius}px)`);
        }
        brushOutline.hidden = false;
    }

    function syncMaskPlacement() {
        if (kind === 'accessory') {
            const rect = maskAnchor.getBoundingClientRect();
            const view = viewport.getBoundingClientRect();
            overlay.style.left = `${rect.left - view.left - viewport.clientLeft}px`;
            overlay.style.top = `${rect.top - view.top - viewport.clientTop}px`;
            overlay.style.width = `${rect.width}px`;
            overlay.style.height = `${rect.height}px`;
        }
        renderBrush();
    }

    function followSlideTransition() {
        placementFrame = undefined;
        if (kind !== 'accessory') return;
        syncMaskPlacement();
        if (els.sliderTrack.getAnimations().length) placementFrame = requestAnimationFrame(followSlideTransition);
    }

    function scheduleSlidePlacement() {
        if (kind === 'accessory' && placementFrame === undefined) {
            placementFrame = requestAnimationFrame(followSlideTransition);
        }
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
            brushPosition = { x: (left + right) / 2, y: (top + bottom) / 2 };
        }
        renderBrush();
    }

    function sizeView() {
        if (!kind) return;
        const scale = Math.min(canvas.offsetWidth / canvas.width, canvas.offsetHeight / canvas.height);
        for (const layer of [photo, kind === 'accessory' ? maskAnchor : overlay]) {
            layer.style.width = `${canvas.width * scale}px`;
            layer.style.height = `${canvas.height * scale}px`;
        }
        syncMaskPlacement();
    }

    function redrawView() {
        if (!kind || source !== state.sourceCanvasSafe) return;
        overlay.width = canvas.width;
        overlay.height = canvas.height;
        if (fillPreview) {
            photo.width = canvas.width;
            photo.height = canvas.height;
            photoCtx.save();
            if (kind === 'background') applyPreviewPlacement(photoCtx);
            else applyRegionTransform(photoCtx);
            photoCtx.drawImage(fillPreview.canvas, 0, 0);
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
        updateHistoryButtons();
        fillPreviewButton.hidden = !visible;
        subjectButton.hidden = subjectRemoveButton.hidden = !visible || kind !== 'background' || !canSelectIllustrationSubject();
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
        if (placementFrame !== undefined) cancelAnimationFrame(placementFrame);
        placementFrame = undefined;
        stroke = null;
        touches.clear();
        hideTouchLoupe();
        fillPreview = null;
        brushPosition = null;
        kind = null;
        setSubjectMode(null);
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
        if (openingBackground && (openingBackground.source !== source || openingBackground.tab !== app.dataset.tab)) {
            openingBackground = null;
        }
        for (const button of editButtons) {
            button.disabled = !source || !canEditOnTab(button.dataset.editRegion) ||
                Boolean(button === backgroundButton && openingBackground);
        }
        backgroundButton.textContent = openingBackground ? '배경 분석 중' : backgroundButtonLabel;
        if (kind && (!canEditOnTab(kind) || canvas !== activeCanvas())) close();
    }

    function open(nextKind) {
        sync();
        if (!source || !canEditOnTab(nextKind)) return;
        if (kind === nextKind) return close();
        close();
        kind = nextKind;
        canvas = activeCanvas();
        if (kind === 'accessory') {
            canvas.parentElement.append(photo, maskAnchor);
            maskView.append(overlay);
        } else {
            overlay.style.left = '';
            overlay.style.top = '';
            canvas.parentElement.append(photo, overlay);
        }
        if (!drafts.has(kind)) {
            const saved = getEditedRegion(kind);
            const draft = createDraftCanvas(source, saved ?? automaticRegion());
            if (subjectSelections.has(saved)) subjectSelections.add(draft);
            drafts.set(kind, draft);
        }
        setMode(true);
        setVisibility(true);
        redrawView();
        showBrushSize();
        scheduleSlidePlacement();
    }

    async function openWithBackgroundDetection(button) {
        const nextKind = button.dataset.editRegion;
        sync();
        if (nextKind !== 'background') {
            openingBackground = null;
            open(nextKind);
            return;
        }
        if (!source || openingBackground?.source === source) return;
        const pending = kind !== nextKind && !drafts.has(nextKind) &&
            !getEditedRegion(nextKind) && prepareIllustrationBackground();
        if (!pending) return open(nextKind);

        const request = { source, tab: app.dataset.tab };
        openingBackground = request;
        sync();
        await pending;
        if (openingBackground !== request) return;
        openingBackground = null;
        sync();
        if (source === request.source && app.dataset.tab === request.tab) open(nextKind);
    }

    function showBrushAt(event) {
        const rect = overlay.getBoundingClientRect();
        const x = (event.clientX - rect.left) / rect.width;
        const y = (event.clientY - rect.top) / rect.height;
        brushPosition = { x: event.clientX, y: event.clientY };
        renderBrush(rect);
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

    function updateHistoryButtons() {
        const history = histories.get(kind);
        undo.disabled = !history?.undo.length;
        redo.disabled = !history?.redo.length;
    }

    function snapshotDraft(draft) {
        return { alpha: canvasAlpha(draft), hasSubjectSelection: subjectSelections.has(draft) };
    }

    function recordChange(before) {
        const draft = drafts.get(kind);
        const after = canvasAlpha(draft);
        if (before.hasSubjectSelection === subjectSelections.has(draft) &&
            !after.some((alpha, index) => alpha !== before.alpha[index])) return;
        const history = histories.get(kind) ?? { undo: [], redo: [] };
        if (history.undo.length >= MAX_REGION_UNDO) history.undo.shift();
        history.undo.push(before);
        history.redo.length = 0;
        histories.set(kind, history);
        updateHistoryButtons();
        onDraftChange(kind);
    }

    function finishStroke() {
        const before = stroke?.before;
        stroke = null;
        if (before) recordChange(before);
    }

    function paint(from, to) {
        const draft = drafts.get(kind);
        stroke.before ??= snapshotDraft(draft);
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

    function replaceDraft(region, subjectAction) {
        const current = drafts.get(kind);
        const before = snapshotDraft(current);
        const next = createDraftCanvas(source, region);
        if (subjectAction) {
            subjectSelections.add(next);
            const ctx = next.getContext('2d');
            // The overlay stores background, so removing a subject adds its silhouette to the overlay.
            if (subjectAction === 'remove') {
                ctx.globalCompositeOperation = 'source-out';
                ctx.fillStyle = MASK_PREVIEW_COLOR;
                ctx.fillRect(0, 0, next.width, next.height);
                ctx.globalCompositeOperation = 'source-over';
                ctx.drawImage(current, 0, 0);
            } else if (before.hasSubjectSelection) {
                ctx.globalCompositeOperation = 'destination-in';
                ctx.drawImage(current, 0, 0);
                ctx.globalCompositeOperation = 'source-over';
            }
        }
        drafts.set(kind, next);
        redrawDraft();
        recordChange(before);
    }

    async function pickSubject(event, action) {
        if (subjectRequest) return;
        const rect = overlay.getBoundingClientRect();
        const position = point({
            x: (event.clientX - rect.left) / rect.width,
            y: (event.clientY - rect.top) / rect.height,
            scale: 1
        });
        const photo = source;
        if (position.x < 0 || position.y < 0 || position.x >= photo.width || position.y >= photo.height) return;
        if (action === 'remove') {
            const ctx = drafts.get(kind).getContext('2d');
            const alpha = ctx.getImageData(Math.floor(position.x), Math.floor(position.y), 1, 1).data[3];
            if (alpha >= 128) return showSubjectStatus('현재 남아 있는 피사체를 선택하세요.');
        }
        const request = {};
        subjectRequest = request;
        apply.disabled = true;
        showSubjectStatus('피사체를 찾는 중…');
        let region;
        try {
            region = await detectIllustrationSubject(photo, { x: position.x / photo.width, y: position.y / photo.height });
        } catch (error) {
            console.warn('피사체 지정 실패', error);
        }
        if (subjectRequest !== request || source !== state.sourceCanvasSafe) return;
        subjectRequest = null;
        apply.disabled = false;
        if (!region) return showSubjectStatus('피사체를 찾지 못했습니다. 다른 지점을 누르세요.');
        replaceDraft(region, action);
        showSubjectStatus();
    }

    overlay.addEventListener('pointerdown', (event) => {
        if (!kind || event.button !== 0) return;
        event.stopPropagation();
        if (subjectMode) {
            event.preventDefault();
            pickSubject(event, subjectMode);
            return;
        }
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
        if (!kind || subjectMode || touches.size > 1) return;
        const position = showBrushAt(event);
        if (stroke?.id !== event.pointerId) return;
        const next = point(position);
        const distance = Math.hypot(next.x - stroke.previous.x, next.y - stroke.previous.y);
        if (!stroke.before && distance < 3 * next.scale) return;
        paint(stroke.previous, next);
        stroke.previous = next;
    });
    overlay.addEventListener('pointerenter', (event) => {
        if (kind && !subjectMode && event.pointerType !== 'touch') showBrushAt(event);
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
        const region = (targetKind === kind ? fillPreview?.region : null) ?? readDraftRegion(targetKind);
        if (subjectSelections.has(drafts.get(targetKind))) subjectSelections.add(region);
        saveEditedRegion(source, targetKind, region);
        const history = histories.get(targetKind);
        if (history) committedHistories.set(targetKind, { undo: [...history.undo], redo: [...history.redo] });
        else committedHistories.delete(targetKind);
    }

    function createPreview() {
        const region = readDraftRegion();
        if (kind === 'accessory') return { region, canvas: createFilledAccessoryPhoto(source, region) };

        const canvas = buildFilteredSourceCanvas();
        const ctx = canvas.getContext('2d');
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        applyCanvasRotation(ctx, canvas.width, canvas.height);
        ctx.drawImage(createDraftCanvas(source, region), 0, 0);
        ctx.restore();
        return { region, canvas };
    }

    function redrawDraft() {
        if (fillPreview) {
            fillPreview = createPreview();
            redrawView();
        } else redrawMask();
    }

    function setFillPreview(preview) {
        fillPreview = preview;
        setVisibility(true);
        redrawView();
        if (!preview) showBrushSize();
    }

    fillPreviewButton.addEventListener('click', () => {
        if (!kind || source !== state.sourceCanvasSafe || subjectRequest) return;
        if (fillPreview) return setFillPreview(null);
        setSubjectMode(null);
        setFillPreview(createPreview());
    });

    subjectButton.addEventListener('click', () => {
        if (fillPreview) setFillPreview(null);
        if (kind === 'background') setSubjectMode(subjectMode === 'add' ? null : 'add');
    });
    subjectRemoveButton.addEventListener('click', () => {
        if (fillPreview) setFillPreview(null);
        if (kind === 'background') setSubjectMode(subjectMode === 'remove' ? null : 'remove');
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
        setSubjectMode(null);
        drafts.set(kind, createDraftCanvas(source, automaticRegion()));
        histories.delete(kind);
        redrawDraft();
        updateHistoryButtons();
        onDraftChange(kind);
    });
    function restoreHistory(from, to) {
        const history = histories.get(kind);
        const before = history?.[from].pop();
        if (!before) return;
        setSubjectMode(subjectMode);
        const draft = drafts.get(kind);
        history[to].push(snapshotDraft(draft));
        if (before.hasSubjectSelection) subjectSelections.add(draft);
        else subjectSelections.delete(draft);
        const ctx = draft.getContext('2d');
        const pixels = ctx.createImageData(draft.width, draft.height);
        writeMaskPreviewPixels(pixels, before.alpha);
        ctx.putImageData(pixels, 0, 0);
        redrawDraft();
        updateHistoryButtons();
        onDraftChange(kind);
    }

    undo.addEventListener('click', () => restoreHistory('undo', 'redo'));
    redo.addEventListener('click', () => restoreHistory('redo', 'undo'));
    document.getElementById('regionEditorCancel').addEventListener('click', () => {
        drafts.delete(kind);
        const committed = committedHistories.get(kind);
        if (committed) histories.set(kind, { undo: [...committed.undo], redo: [...committed.redo] });
        else histories.delete(kind);
        close();
    });

    apply.addEventListener('click', () => {
        if (!kind || source !== state.sourceCanvasSafe) return close();
        const appliedKind = kind;
        commitDraft(kind);
        drafts.delete(kind);
        close();
        onApply(appliedKind);
    });

    for (const button of editButtons) {
        button.addEventListener('click', () => openWithBackgroundDetection(button));
    }
    const sizeObserver = new ResizeObserver(sizeView);
    const canvasObserver = new MutationObserver(redrawView);
    const zoomObserver = new MutationObserver(syncMaskPlacement);
    for (const target of Object.values(canvases)) {
        sizeObserver.observe(target);
        canvasObserver.observe(target, { attributeFilter: ['width', 'height'] });
        zoomObserver.observe(target.parentElement, { attributeFilter: ['style'] });
    }
    zoomObserver.observe(els.sliderTrack, { attributeFilter: ['style'] });
    els.sliderTrack.addEventListener('transitionrun', scheduleSlidePlacement);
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
