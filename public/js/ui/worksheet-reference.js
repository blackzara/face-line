import { getPaperSize } from '../engines/paper-export.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function getHandle(element, event) {
    const { left, top, width, height } = element.getBoundingClientRect();
    const reach = event.pointerType === 'touch' ? 12 : 6;
    const x = event.clientX - left;
    const y = event.clientY - top;
    const edgeX = Math.min(reach, width / 3);
    const edgeY = Math.min(reach, height / 3);
    return {
        x: x <= edgeX ? -1 : x >= width - edgeX ? 1 : 0,
        y: y <= edgeY ? -1 : y >= height - edgeY ? 1 : 0
    };
}

function getCursor(handle, dragging = false) {
    if (handle.x && handle.y) return handle.x === handle.y ? 'nwse-resize' : 'nesw-resize';
    if (handle.x) return 'ew-resize';
    if (handle.y) return 'ns-resize';
    return dragging ? 'grabbing' : 'grab';
}

function moveBox(box, dx, dy, pageHeight) {
    return {
        ...box,
        x: clamp(box.x + dx, 0, 1 - box.width),
        y: clamp(box.y + dy, 0, pageHeight - box.height)
    };
}

function maxScale(anchor, fraction, size, limit) {
    return Math.min(
        fraction > 0 ? anchor / (size * fraction) : Infinity,
        fraction < 1 ? (limit - anchor) / (size * (1 - fraction)) : Infinity
    );
}

function resizeBox(box, handle, dx, dy, pageHeight) {
    // Keep the opposite edge or corner anchored and project the drag onto the photo's aspect ratio.
    const anchorX = (1 - handle.x) / 2;
    const anchorY = (1 - handle.y) / 2;
    const x = box.x + box.width * anchorX;
    const y = box.y + box.height * anchorY;
    const vx = box.width * handle.x;
    const vy = box.height * handle.y;
    const desired = 1 + (vx * dx + vy * dy) / (vx * vx + vy * vy);
    const max = Math.min(maxScale(x, anchorX, box.width, 1), maxScale(y, anchorY, box.height, pageHeight));
    const min = Math.min(max, 0.06 / Math.max(box.width, box.height));
    const scale = clamp(desired, min, max);
    const width = box.width * scale;
    const height = box.height * scale;
    return { x: x - width * anchorX, y: y - height * anchorY, width, height };
}

export function initWorksheetReference(overlay, reference) {
    const canvas = reference.querySelector('canvas');
    const positions = new Map();
    let source, direction, pageHeight, box, drag;

    function showBox(next) {
        box = next;
        positions.set(direction, box);
        reference.style.left = `${box.x * 100}%`;
        reference.style.top = `${box.y / pageHeight * 100}%`;
        reference.style.width = `${box.width * 100}%`;
        reference.style.height = `${box.height / pageHeight * 100}%`;
    }

    function endDrag(restore = false) {
        if (!drag) return;
        const { id, box: startBox } = drag;
        drag = undefined;
        if (restore) showBox(startBox);
        reference.removeAttribute('data-dragging');
        reference.style.cursor = '';
        if (reference.hasPointerCapture(id)) reference.releasePointerCapture(id);
    }

    reference.addEventListener('pointerdown', (event) => {
        if (!event.isPrimary || event.button !== 0 || drag) return;
        event.preventDefault();
        reference.focus({ preventScroll: true });
        const handle = getHandle(reference, event);
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, box, handle };
        reference.setPointerCapture(event.pointerId);
        reference.setAttribute('data-dragging', '');
        reference.style.cursor = getCursor(handle, true);
    });

    function movePointer(event) {
        if (drag?.id !== event.pointerId) return;
        const width = overlay.getBoundingClientRect().width;
        if (!(width > 0)) return;
        const dx = (event.clientX - drag.x) / width;
        const dy = (event.clientY - drag.y) / width;
        const { handle } = drag;
        showBox(handle.x || handle.y
            ? resizeBox(drag.box, handle, dx, dy, pageHeight)
            : moveBox(drag.box, dx, dy, pageHeight));
    }

    reference.addEventListener('pointermove', (event) => {
        if (drag) movePointer(event);
        else if (event.pointerType !== 'touch') reference.style.cursor = getCursor(getHandle(reference, event));
    });

    reference.addEventListener('pointerup', (event) => {
        if (drag?.id !== event.pointerId) return;
        movePointer(event);
        endDrag();
    });

    for (const name of ['pointercancel', 'lostpointercapture']) {
        reference.addEventListener(name, (event) => {
            if (drag?.id === event.pointerId) endDrag(true);
        });
    }
    overlay.closest('.slider-viewport').addEventListener('touchstart', (event) => {
        if (event.touches.length > 1) endDrag(true);
    }, { capture: true, passive: true });

    reference.addEventListener('keydown', (event) => {
        const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        const step = arrows[event.key];
        if (!step || drag) return;
        event.preventDefault();
        event.stopPropagation();
        const [x, y] = step;
        showBox(event.shiftKey
            ? resizeBox(box, { x: 1, y: 1 }, x * 0.01, y * 0.01, pageHeight)
            : moveBox(box, x * 0.01, y * 0.01, pageHeight));
    });

    return (photo, orientation) => {
        if (photo === source && orientation === direction) return;
        endDrag();
        if (source !== photo) {
            positions.clear();
            const scale = Math.min(1, 256 / Math.max(photo.width, photo.height));
            canvas.width = Math.max(1, Math.round(photo.width * scale));
            canvas.height = Math.max(1, Math.round(photo.height * scale));
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
            source = photo;
        }

        direction = orientation;
        const paper = getPaperSize('a4', orientation, photo);
        pageHeight = paper.height / paper.width;
        const width = Math.min(0.16, pageHeight * 0.20 * photo.width / photo.height);
        const height = width * photo.height / photo.width;
        showBox(positions.get(orientation) ?? { x: 0.97 - width, y: 26 / paper.width, width, height });
    };
}
