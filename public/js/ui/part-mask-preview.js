import { els } from '../core/dom.js';
import { state } from '../core/state.js';
import { LM_POLYGONS, getMarionettePolygons } from '../config/parts-config.js';
import { ENGRAVE_SLIDERS_BY_PART, SKETCH_LINE_CONTROLS_BY_PART } from '../config/sliders-config.js';
import { getCachedPartMask, getCachedPolyGroupMask, getCachedUnderEyeMask } from '../engines/mask-engine.js';
import { getPhotoWarpMask } from '../engines/photo-engine.js';
import { traceMaskContour } from '../engines/photo-vector.js';
import { getSketchPupilMask } from '../engines/sketch-engine.js';
import { getSketchFacialHairMask, isSketchFacialHairControl } from '../engines/sketch-tone.js';
import { getControlMaskSize, setControlMaskSize } from '../engines/control-mask-size.js';
import { getVisibleAccessoryMask } from '../engines/face-accessory.js';
import { getEngraveMaskName, getEngraveMask } from '../engines/engrave-controls.js';
import { engraveOutlinePath, getEngraveOutlines } from '../engines/engrave-outlines.js';
import { MASK_PREVIEW_COLOR } from './mask-preview-style.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MASK_EDGE_ALPHA = 52;

const wrinkleRegions = {
    eyebrows: { key: 'glabellaWrinkle', photo: 'glabella', sketch: 'sk_glabella', polygons: [LM_POLYGONS.glabella], excludeEyes: true },
    eyes: {
        key: 'eyeWrinkle', photo: 'eyeWrinkle', sketch: 'sk_eyes', excludeEyes: true,
        polygons: [LM_POLYGONS.crowFeetL, LM_POLYGONS.crowFeetR, LM_POLYGONS.underEyeL, LM_POLYGONS.underEyeR]
    },
    nose: { key: 'nasolabialSmooth', photo: 'nasolabial', sketch: 'sk_nose', polygons: [LM_POLYGONS.nasolabialL, LM_POLYGONS.nasolabialR] },
    mouth: { key: 'marionetteSmooth', photo: 'marionette', sketch: 'sk_mouth', polygons: getMarionettePolygons }
};

function getMaskName(tab, part, key, wrinkleRegion) {
    if (wrinkleRegion) return wrinkleRegion[tab];
    if (part === 'chin') return 'chinJawline';
    if (tab === 'photo' && part === 'eyes' && key === 'toneup') return 'underEyeDc';
    if (key === 'smile' || key === 'eyeCorner' || key === 'mouthWidth' || key === 'pupilSharp') return key;
    return part;
}

function getControlMask(tab, name, width, height, wrinkleRegion) {
    if (wrinkleRegion) {
        const origW = state.sourceCanvasSafe.width;
        const radius = tab === 'photo' ? Math.max(3, Math.round(origW * 0.007))
            : Math.max(4, Math.round(origW * 0.01));
        return getCachedPolyGroupMask(name, wrinkleRegion.polygons, width, height, radius, tab);
    }
    if (name === 'smile' || name === 'eyeCorner' || name === 'mouthWidth') return getPhotoWarpMask(name, width, height, tab);
    if (name === 'underEyeDc') return getCachedUnderEyeMask(width, height);
    if (name === 'pupilSharp') return getSketchPupilMask(width, height);
    return getCachedPartMask(name, width, height, tab);
}

function findOutwardDirection(alpha, width, height, point, reach) {
    const inside = (x, y) => x >= 0 && x < width && y >= 0 && y < height && alpha[y * width + x] >= MASK_EDGE_ALPHA;
    const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let closest;
    let best = Infinity;
    for (let y = Math.max(0, Math.floor(point.y - reach)); y <= Math.min(height - 1, Math.ceil(point.y + reach)); y++) {
        for (let x = Math.max(0, Math.floor(point.x - reach)); x <= Math.min(width - 1, Math.ceil(point.x + reach)); x++) {
            if (!inside(x, y)) continue;
            for (const [dx, dy] of directions) {
                if (inside(x + dx, y + dy)) continue;
                const distance = (point.x - (x + 0.5 + dx / 2)) ** 2 + (point.y - (y + 0.5 + dy / 2)) ** 2;
                if (distance < best) {
                    best = distance;
                    closest = { x, y, dx, dy };
                }
            }
        }
    }
    if (!closest) return null;

    // 픽셀 경계의 계단 모양 대신 주변 윤곽의 방향을 따라 움직인다.
    let normalX = 0;
    let normalY = 0;
    for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
            if (!inside(closest.x + dx, closest.y + dy)) continue;
            normalX -= dx;
            normalY -= dy;
        }
    }
    const length = Math.hypot(normalX, normalY);
    return length ? { x: normalX / length, y: normalY / length } : { x: closest.dx, y: closest.dy };
}

export function initPartMaskPreview(onResize) {
    const button = document.getElementById('partMaskToggle');
    const overlay = document.createElementNS(SVG_NS, 'svg');
    overlay.classList.add('part-mask-preview');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.setAttribute('hidden', '');
    const contour = document.createElementNS(SVG_NS, 'path');
    contour.setAttribute('stroke', MASK_PREVIEW_COLOR);
    contour.setAttribute('vector-effect', 'non-scaling-stroke');
    const handle = document.createElementNS(SVG_NS, 'path');
    handle.classList.add('part-mask-handle');
    handle.setAttribute('vector-effect', 'non-scaling-stroke');
    overlay.append(contour, handle);
    let enabled = false;
    let activeCard = null;
    let lastRender;
    let drag;
    let frame = 0;
    function sync() {
        const { currentTab: tab, currentPart: part, sourceCanvasSafe, detectedFaces, segMaskRaw } = state;
        const target = tab === 'photo' ? els.origCanvas : tab === 'sketch' ? els.sketchCanvas :
            tab === 'engrave' ? els.engraveCanvas : null;
        const available = part === 'all' || detectedFaces?.length > 0 || ((part === 'hair' || part === 'face') && segMaskRaw);
        button.disabled = !sourceCanvasSafe || !target || part === 'engrave';
        button.setAttribute('aria-pressed', String(enabled));
        button.title = enabled ? '제어를 눌러 영역을 표시하거나 숨깁니다' : '제어별 보정 영역 보기 켜기';
        const controlKey = activeCard?.dataset.controlKey;
        overlay.toggleAttribute('hidden', button.disabled || !enabled || !controlKey || !available);
        if (overlay.hasAttribute('hidden')) return;

        const { width, height } = target;
        if (overlay.parentElement !== target.parentElement) target.parentElement.append(overlay);
        overlay.style.width = `${target.offsetWidth}px`;
        overlay.style.height = `${target.offsetHeight}px`;
        overlay.setAttribute('viewBox', `0 0 ${width} ${height}`);
        const angle = state.photoPartConfigs.all.angle || 0;
        const region = wrinkleRegions[part];
        const wrinkleRegion = tab !== 'engrave' && region && controlKey === (tab === 'photo' ? region.key : 'wrinkleFade') ? region : null;
        const facialHair = tab === 'sketch' && isSketchFacialHairControl(controlKey);
        const lineControls = tab === 'engrave' ? ENGRAVE_SLIDERS_BY_PART[part] :
            tab === 'sketch' ? SKETCH_LINE_CONTROLS_BY_PART[part] : null;
        const lineControl = lineControls?.find(({ key }) => key === controlKey);
        const name = facialHair ? controlKey : lineControl ? getEngraveMaskName(part, controlKey) :
            getMaskName(tab, part, controlKey, wrinkleRegion);
        const id = `${tab}:${name}`;
        const size = getControlMaskSize(id);
        const mouthWarp = controlKey === 'mouthWidth' || controlKey === 'smile';
        let warpAmount = controlKey === 'eyeCorner' ? state.photoPartConfigs.eyes.eyeCorner : 0;
        if (mouthWarp) {
            const configs = tab === 'sketch' ? state.partConfigs : tab === 'engrave' ? state.engravePartConfigs : state.photoPartConfigs;
            const { smile, mouthWidth } = configs.mouth;
            const otherSize = getControlMaskSize(`${tab}:${controlKey === 'smile' ? 'mouthWidth' : 'smile'}`);
            warpAmount = `${smile}:${mouthWidth}:${otherSize}`;
        }
        const isOutline = lineControl?.effect === 'outline' || lineControl?.effect === 'outlineWidth';
        const outlines = isOutline ? getEngraveOutlines(part, width, height) : null;
        const excluded = facialHair || mouthWarp || part === 'face' || (lineControl && (part !== 'all' || isOutline)) ?
            getVisibleAccessoryMask(width, height) : null;
        const renderKey = `${tab}:${part}:${controlKey}:${width}x${height}:${angle}:${warpAmount}:${size}`;
        if (lastRender?.key === renderKey && lastRender.source === sourceCanvasSafe &&
            lastRender.faces === detectedFaces && lastRender.segmentation === segMaskRaw &&
            lastRender.excluded === excluded && lastRender.outlines === outlines) return;

        if (isOutline) {
            contour.removeAttribute('transform');
            contour.setAttribute('d', engraveOutlinePath(outlines, width, excluded));
            handle.removeAttribute('d');
            lastRender = { key: renderKey, source: sourceCanvasSafe, faces: detectedFaces, segmentation: segMaskRaw, excluded, outlines };
            return;
        }

        if (part === 'all') {
            const { width: sourceW, height: sourceH } = sourceCanvasSafe;
            const inset = 1.5 / (Math.min(target.clientWidth / width, target.clientHeight / height) || 1);
            const x = Math.max(0, sourceW / 2 - inset), y = Math.max(0, sourceH / 2 - inset);
            contour.setAttribute('transform', `translate(${width / 2} ${height / 2}) rotate(${angle})`);
            contour.setAttribute('d', `M${-x} ${-y}H${x}V${y}H${-x}Z`);
            handle.removeAttribute('d');
            lastRender = null;
            return;
        }

        const mask = facialHair ? getSketchFacialHairMask(name, width, height) :
            lineControl ? getEngraveMask(name, width, height, tab) : getControlMask(tab, name, width, height, wrinkleRegion);
        const eyeMask = tab === 'photo' && wrinkleRegion?.excludeEyes && getCachedPartMask('eyes', width, height);
        const excludedMask = excluded ?? eyeMask;
        const alpha = excludedMask ? mask.map((value, i) => value * (1 - excludedMask[i] / 255)) : mask;
        const path = traceMaskContour(alpha, width, height, MASK_EDGE_ALPHA);
        contour.removeAttribute('transform');
        contour.setAttribute('d', path);
        if (tab === 'engrave' && name === 'pupilSharp') handle.removeAttribute('d');
        else handle.setAttribute('d', path);
        lastRender = { key: renderKey, source: sourceCanvasSafe, faces: detectedFaces, segmentation: segMaskRaw, excluded, outlines, id, alpha, width, height };
    }

    function toImagePoint(event) {
        const transform = overlay.getScreenCTM();
        return transform && new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
    }

    function moveBoundary(point) {
        if (!drag || !point || drag.source !== state.sourceCanvasSafe) return;
        const delta = (point.x - drag.start.x) * drag.normal.x + (point.y - drag.start.y) * drag.normal.y;
        const limit = Math.max(1, Math.round(Math.min(drag.source.width, drag.source.height) * 0.15));
        const size = Math.max(-limit, Math.min(limit, Math.round(drag.size + delta)));
        const previous = getControlMaskSize(drag.key);
        if (previous === size) return;
        setControlMaskSize(drag.key, size);
        sync();
        if (!handle.getAttribute('d')) {
            setControlMaskSize(drag.key, previous);
            sync();
        }
    }

    function finishDrag(commit) {
        if (!drag) return;
        const { key, size, pointer, source } = drag;
        drag = null;
        cancelAnimationFrame(frame);
        frame = 0;
        handle.classList.remove('dragging');
        if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
        if (source !== state.sourceCanvasSafe || getControlMaskSize(key) === size) return;
        if (commit) onResize();
        else {
            setControlMaskSize(key, size);
            sync();
        }
    }

    handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || drag || !lastRender) return;
        const start = toImagePoint(event);
        if (!start) return;
        const { alpha, width, height, id, source } = lastRender;
        const reach = 8 * Math.max(1, width / overlay.getBoundingClientRect().width, height / overlay.getBoundingClientRect().height);
        const normal = findOutwardDirection(alpha, width, height, start, reach);
        if (!normal) return;
        event.preventDefault();
        drag = { start, normal, source, key: id, size: getControlMaskSize(id), pointer: event.pointerId };
        handle.setPointerCapture(event.pointerId);
        handle.classList.add('dragging');
    });
    handle.addEventListener('pointermove', (event) => {
        if (drag?.pointer !== event.pointerId) return;
        const point = toImagePoint(event);
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => moveBoundary(point));
    });
    handle.addEventListener('pointerup', (event) => {
        if (drag?.pointer !== event.pointerId) return;
        moveBoundary(toImagePoint(event));
        finishDrag(true);
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
        handle.addEventListener(type, (event) => {
            if (drag?.pointer === event.pointerId) finishDrag(false);
        });
    }
    const boundsObserver = new ResizeObserver(sync);
    boundsObserver.observe(els.origCanvas);
    boundsObserver.observe(els.sketchCanvas);
    boundsObserver.observe(els.engraveCanvas);

    button.addEventListener('click', () => {
        enabled = !enabled;
        finishDrag(false);
        if (enabled) clearActiveCard();
        sync();
    });

    function attachControl(card, key) {
        card.dataset.controlKey = key;
        const label = card.querySelector('.control-header > span:first-child');
        const select = document.createElement('button');
        select.type = 'button';
        select.className = 'control-label';
        select.textContent = label.textContent;
        select.setAttribute('aria-pressed', 'false');
        label.replaceWith(select);
    }

    function showForControl(event) {
        const card = event.target.closest('[data-control-key]');
        if (!card) return;
        const selectionClick = event.type === 'click' && !event.target.closest('input, select, button:not(.control-label)');
        if (enabled && activeCard === card && selectionClick) {
            clearSelection();
            return;
        }
        if (activeCard !== card) {
            finishDrag(false);
            clearActiveCard();
            activeCard = card;
            card.classList.add('active');
            card.setAttribute('aria-current', 'true');
            card.querySelector('.control-label').setAttribute('aria-pressed', 'true');
        }
        sync();
    }

    els.controlsSlider.addEventListener('pointerdown', (event) => {
        if (event.target.matches('input[type="range"]')) showForControl(event);
    }, true);
    for (const type of ['click', 'input', 'change']) {
        els.controlsSlider.addEventListener(type, showForControl);
    }
    els.controlsSlider.addEventListener('focusin', (event) => {
        if (event.target.matches(':focus-visible:not(.control-label)')) showForControl(event);
    });

    function clearActiveCard() {
        if (!activeCard) return;
        activeCard.classList.remove('active');
        activeCard.removeAttribute('aria-current');
        activeCard.querySelector('.control-label').setAttribute('aria-pressed', 'false');
        activeCard = null;
    }

    function clearSelection() {
        finishDrag(false);
        clearActiveCard();
        sync();
    }
    return { sync, clearSelection, attachControl };
}
