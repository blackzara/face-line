const PREVIEW_MAX_SIDE = 1000;
const PHOTO_FIT = 0.9;

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export function choosePhotoArea(image, width, height) {
    const dialog = document.getElementById('photoCropDialog');
    const preview = document.getElementById('photoCropPreview');
    const size = document.getElementById('photoCropSize');
    let selection = { x: 0, y: 0, width, height };
    let drag = null;

    // 미리보기만 작게 그려 두고 선택 좌표는 원본 픽셀 기준으로 유지한다.
    const ratio = Math.min(1, PREVIEW_MAX_SIDE / Math.max(width, height));
    preview.width = Math.max(1, Math.ceil(width * ratio));
    preview.height = Math.max(1, Math.ceil(height * ratio));
    const scale = PHOTO_FIT * Math.max(preview.width, preview.height) / Math.max(width, height);
    const photoWidth = width * scale, photoHeight = height * scale;
    const photoLeft = (preview.width - photoWidth) / 2, photoTop = (preview.height - photoHeight) / 2;
    const photoRight = photoLeft + photoWidth, photoBottom = photoTop + photoHeight;
    const thumbnail = document.createElement('canvas');
    thumbnail.width = Math.max(1, Math.round(photoWidth));
    thumbnail.height = Math.max(1, Math.round(photoHeight));
    thumbnail.getContext('2d').drawImage(image, 0, 0, thumbnail.width, thumbnail.height);
    const ctx = preview.getContext('2d');

    function renderSelection() {
        ctx.clearRect(0, 0, preview.width, preview.height);
        ctx.drawImage(thumbnail, photoLeft, photoTop, photoWidth, photoHeight);
        const left = photoLeft + selection.x * scale, top = photoTop + selection.y * scale;
        const right = photoLeft + (selection.x + selection.width) * scale;
        const bottom = photoTop + (selection.y + selection.height) * scale;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.6)';
        ctx.fillRect(photoLeft, photoTop, photoWidth, top - photoTop);
        ctx.fillRect(photoLeft, bottom, photoWidth, photoBottom - bottom);
        ctx.fillRect(photoLeft, top, left - photoLeft, bottom - top);
        ctx.fillRect(right, top, photoRight - right, bottom - top);
        const pixelsPerCssPixel = Math.max(1, preview.width / (preview.clientWidth || preview.width));
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = pixelsPerCssPixel * 2;
        ctx.strokeRect(left, top, right - left, bottom - top);
        const handleSize = Math.min(8 * pixelsPerCssPixel, preview.width, preview.height);
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = pixelsPerCssPixel;
        const centerX = (left + right) / 2, centerY = (top + bottom) / 2;
        const handles = [[left, top], [centerX, top], [right, top], [right, centerY],
            [right, bottom], [centerX, bottom], [left, bottom], [left, centerY]];
        for (const [x, y] of handles) {
            const handleX = clamp(x - handleSize / 2, 0, preview.width - handleSize);
            const handleY = clamp(y - handleSize / 2, 0, preview.height - handleSize);
            ctx.fillRect(handleX, handleY, handleSize, handleSize);
            ctx.strokeRect(handleX, handleY, handleSize, handleSize);
        }
        size.value = `${selection.width} × ${selection.height} px`;
    }

    function displayedPhotoBounds() {
        const bounds = preview.getBoundingClientRect();
        const scaleX = bounds.width / preview.width, scaleY = bounds.height / preview.height;
        return {
            left: bounds.left + photoLeft * scaleX,
            top: bounds.top + photoTop * scaleY,
            width: photoWidth * scaleX,
            height: photoHeight * scaleY
        };
    }

    function dragMode(event) {
        const bounds = displayedPhotoBounds();
        if (!bounds.width || !bounds.height) return null;
        const scaleW = bounds.width / width, scaleH = bounds.height / height;
        const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
        const left = selection.x * scaleW, top = selection.y * scaleH;
        const right = (selection.x + selection.width) * scaleW;
        const bottom = (selection.y + selection.height) * scaleH;
        const reach = event.pointerType === 'touch' ? 20 : 12;
        const hitX = Math.min(reach, (right - left) / 3);
        const hitY = Math.min(reach, (bottom - top) / 3);
        if (x < left - hitX || x > right + hitX || y < top - hitY || y > bottom + hitY) return null;
        const horizontal = Math.abs(x - left) <= hitX ? -1 : Math.abs(x - right) <= hitX ? 1 : 0;
        const vertical = Math.abs(y - top) <= hitY ? -1 : Math.abs(y - bottom) <= hitY ? 1 : 0;
        return { horizontal, vertical };
    }

    function updateCursor(mode) {
        if (!mode) {
            preview.style.cursor = '';
            return;
        }
        const { horizontal, vertical } = mode;
        if (horizontal && vertical) preview.style.cursor = horizontal === vertical ? 'nwse-resize' : 'nesw-resize';
        else if (horizontal) preview.style.cursor = 'ew-resize';
        else if (vertical) preview.style.cursor = 'ns-resize';
        else preview.style.cursor = drag ? 'grabbing' : 'grab';
    }

    function point(event) {
        const bounds = displayedPhotoBounds();
        return {
            x: clamp(Math.round((event.clientX - bounds.left) * width / bounds.width), 0, width),
            y: clamp(Math.round((event.clientY - bounds.top) * height / bounds.height), 0, height)
        };
    }

    function adjustSelection(event) {
        if (!drag) {
            updateCursor(dragMode(event));
            return;
        }
        if (drag.id !== event.pointerId) return;
        const end = point(event);
        const dx = end.x - drag.start.x, dy = end.y - drag.start.y;
        const { x, y, width: w, height: h } = drag.previous;
        const { horizontal, vertical } = drag.mode;
        if (!horizontal && !vertical) {
            selection = { x: clamp(x + dx, 0, width - w), y: clamp(y + dy, 0, height - h), width: w, height: h };
        } else {
            const left = horizontal < 0 ? clamp(x + dx, 0, x + w - 1) : x;
            const right = horizontal > 0 ? clamp(x + w + dx, x + 1, width) : x + w;
            const top = vertical < 0 ? clamp(y + dy, 0, y + h - 1) : y;
            const bottom = vertical > 0 ? clamp(y + h + dy, y + 1, height) : y + h;
            selection = { x: left, y: top, width: right - left, height: bottom - top };
        }
        renderSelection();
    }

    const controller = new AbortController();
    const { signal } = controller;
    preview.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || drag) return;
        const mode = dragMode(event);
        if (!mode) return;
        event.preventDefault();
        preview.focus({ preventScroll: true });
        drag = { id: event.pointerId, start: point(event), previous: selection, mode };
        preview.setPointerCapture(event.pointerId);
        updateCursor(mode);
    }, { signal });
    preview.addEventListener('pointermove', adjustSelection, { signal });
    preview.addEventListener('pointerup', (event) => {
        if (drag?.id !== event.pointerId) return;
        adjustSelection(event);
        drag = null;
        updateCursor(dragMode(event));
    }, { signal });
    function cancelDrag(event) {
        if (drag?.id !== event.pointerId) return;
        selection = drag.previous;
        drag = null;
        updateCursor(null);
        renderSelection();
    }
    preview.addEventListener('pointercancel', cancelDrag, { signal });
    preview.addEventListener('lostpointercapture', cancelDrag, { signal });
    preview.addEventListener('keydown', (event) => {
        if (drag || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const step = event.altKey ? 1 : Math.max(1, Math.round(Math.max(width, height) / 100));
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        const next = { ...selection };
        if (event.shiftKey) {
            next.width = clamp(next.width + dx, 1, width - next.x);
            next.height = clamp(next.height + dy, 1, height - next.y);
        } else {
            next.x = clamp(next.x + dx, 0, width - next.width);
            next.y = clamp(next.y + dy, 0, height - next.height);
        }
        selection = next;
        renderSelection();
    }, { signal });

    return new Promise((resolve, reject) => {
        dialog.returnValue = '';
        dialog.addEventListener('close', () => {
            controller.abort();
            const choice = dialog.returnValue;
            preview.width = preview.height = 1;
            updateCursor(null);
            resolve(choice === 'crop' ? selection : null);
        }, { once: true, signal });
        try {
            dialog.showModal();
            renderSelection();
        } catch (error) {
            controller.abort();
            if (dialog.open) dialog.close();
            reject(error);
        }
    });
}
