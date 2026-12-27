import { state } from '../core/state.js';
import { getEditedRegion } from './region-edits.js';
import { blendEyeDonor, getEyeDonorPairs } from './landmark-fill.js';
import { applyCanvasRotation } from './mask-engine.js';

const OTHER_CATEGORY = 5;
let cachedDetection;

function getAccessoryDetection() {
    const { sourceCanvasSafe: source, detectedFaces: faces, segMaskRaw: categories,
        segMaskW: maskWidth, segMaskH: maskHeight } = state;
    if (!source || !faces?.length || !categories || !maskWidth || !maskHeight) return null;
    if (cachedDetection?.source === source && cachedDetection.categories === categories
        && cachedDetection.faces === faces) return cachedDetection;

    // '기타' 분류 중 얼굴과 귀 주변에 있는 부분으로 범위를 제한한다.
    const mask = new Uint8Array(maskWidth * maskHeight);
    let count = 0;
    for (const face of faces) {
        const [left, right, top, chin] = [234, 454, 10, 152].map((index) => face[index]);
        const faceWidth = Math.abs(right.x - left.x);
        const faceHeight = Math.abs(chin.y - top.y);
        const x0 = Math.max(0, Math.floor((Math.min(left.x, right.x) - faceWidth * 0.18) * maskWidth));
        const x1 = Math.min(maskWidth, Math.ceil((Math.max(left.x, right.x) + faceWidth * 0.18) * maskWidth));
        const y0 = Math.max(0, Math.floor((top.y + faceHeight * 0.20) * maskHeight));
        const y1 = Math.min(maskHeight, Math.ceil((chin.y + faceHeight * 0.06) * maskHeight));

        for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
                const index = y * maskWidth + x;
                if (categories[index] !== OTHER_CATEGORY || mask[index]) continue;
                mask[index] = 1;
                count++;
            }
        }
    }
    cachedDetection = { source, faces, categories, mask, maskWidth, maskHeight, count, filledCanvas: null };
    return cachedDetection;
}

export function getAutomaticAccessoryRegion() {
    return getAccessoryDetection();
}

function getActiveAccessoryRegion() {
    const edited = getEditedRegion('accessory');
    if (!edited) return getAccessoryDetection();
    edited.count ??= edited.mask.reduce((sum, selected) => sum + selected, 0);
    return edited;
}

export function hasFaceAccessoryCandidate() {
    return Boolean(getActiveAccessoryRegion()?.count);
}

function neighborsOf(index, width, height) {
    const x = index % width;
    const neighbors = [];
    if (x > 0) neighbors.push(index - 1);
    if (x < width - 1) neighbors.push(index + 1);
    if (index >= width) neighbors.push(index - width);
    if (index < width * (height - 1)) neighbors.push(index + width);
    return neighbors;
}

// 채울 픽셀을 경계에서 안쪽으로 순서대로 처리하고 원본의 투명도는 유지한다.
function fillAccessoryPixels(ctx, width, height, detection) {
    const { mask, maskWidth, maskHeight } = detection;
    const pending = new Uint8Array(width * height);
    const affected = [];
    for (let y = 0; y < height; y++) {
        const row = Math.floor(y * maskHeight / height) * maskWidth;
        for (let x = 0; x < width; x++) {
            if (!mask[row + Math.floor(x * maskWidth / width)]) continue;
            const index = y * width + x;
            pending[index] = 1;
            affected.push(index);
        }
    }

    const eyePairs = getEyeDonorPairs(state.detectedFaces, width, height);
    const selected = eyePairs.length ? pending.slice() : null;
    const data = ctx.getImageData(0, 0, width, height);
    const { data: rgba } = data;
    const queue = affected.filter((index) => neighborsOf(index, width, height)
        .some((neighbor) => !pending[neighbor] && rgba[neighbor * 4 + 3] > 0));
    for (const index of queue) pending[index] = 2;

    for (let i = 0; i < queue.length; i++) {
        const index = queue[i];
        const values = [0, 0, 0];
        let count = 0;
        for (const neighbor of neighborsOf(index, width, height)) {
            if (pending[neighbor] === 1) {
                pending[neighbor] = 2;
                queue.push(neighbor);
            }
            if (pending[neighbor] || !rgba[neighbor * 4 + 3]) continue;
            for (let channel = 0; channel < 3; channel++) values[channel] += rgba[neighbor * 4 + channel];
            count++;
        }
        if (count) {
            for (let channel = 0; channel < 3; channel++) rgba[index * 4 + channel] = values[channel] / count;
        }
        pending[index] = 0;
    }
    // 보간한 영역 안의 경계 흔적을 완화한다. 선택하지 않은 원본 픽셀은 고정한다.
    const smoothed = new Uint8ClampedArray(queue.length * 3);
    for (let pass = 0; pass < 4; pass++) {
        for (let i = 0; i < queue.length; i++) {
            const index = queue[i];
            const neighbors = neighborsOf(index, width, height)
                .filter((neighbor) => !pending[neighbor] && rgba[neighbor * 4 + 3] > 0);
            for (let channel = 0; channel < 3; channel++) {
                const value = rgba[index * 4 + channel];
                const sum = neighbors.reduce((total, neighbor) => total + rgba[neighbor * 4 + channel], value * 2);
                smoothed[i * 3 + channel] = sum / (neighbors.length + 2);
            }
        }
        for (let i = 0; i < queue.length; i++) {
            for (let channel = 0; channel < 3; channel++) rgba[queue[i] * 4 + channel] = smoothed[i * 3 + channel];
        }
    }
    if (selected) {
        for (const index of queue) blendEyeDonor(rgba, selected, width, height, index, eyePairs);
    }
    ctx.putImageData(data, 0, 0);
}

// 얼굴 보정은 원본 장신구를 덮기 전에 채워 둔 바탕에 적용한다.
export function getPhotoWithoutAccessories() {
    const source = state.sourceCanvasSafe;
    const detection = getActiveAccessoryRegion();
    if (!detection?.count) return source;
    return createFilledAccessoryPhoto(source, detection);
}

export function createFilledAccessoryPhoto(source, detection) {
    if (detection.filledCanvas) return detection.filledCanvas;

    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(source, 0, 0);
    fillAccessoryPixels(ctx, canvas.width, canvas.height, detection);
    detection.filledCanvas = canvas;
    return canvas;
}


function getAccessorySelectionCanvas(source, detection) {
    if (detection.selectionCanvas) return detection.selectionCanvas;
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(canvas.width, canvas.height);
    const { mask, maskWidth, maskHeight } = detection;
    for (let y = 0; y < canvas.height; y++) {
        const row = Math.floor(y * maskHeight / canvas.height) * maskWidth;
        for (let x = 0; x < canvas.width; x++) {
            if (mask[row + Math.floor(x * maskWidth / canvas.width)]) {
                image.data[(y * canvas.width + x) * 4 + 3] = 255;
            }
        }
    }
    ctx.putImageData(image, 0, 0);
    detection.selectionCanvas = canvas;
    return canvas;
}

export function getVisibleAccessoryMask(width, height) {
    if (!state.showFaceAccessories) return null;
    const detection = getActiveAccessoryRegion();
    if (!detection?.count) return null;
    const angle = state.photoPartConfigs.all.angle || 0;
    const key = `${width}:${height}:${angle}`;
    if (detection.sketchMask?.key === key) return detection.sketchMask.alpha;

    const selection = getAccessorySelectionCanvas(state.sourceCanvasSafe, detection);
    let ctx = selection.getContext('2d');
    if (angle || width !== selection.width || height !== selection.height) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        ctx = canvas.getContext('2d');
        applyCanvasRotation(ctx, width, height);
        ctx.drawImage(selection, 0, 0);
    }
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const alpha = new Uint8ClampedArray(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3];
    detection.sketchMask = { key, alpha };
    return alpha;
}

// 원본 장신구는 사진 보정이 끝난 뒤 같은 위치와 회전으로 다시 합친다.
export function composeVisibleAccessories(canvas) {
    if (!state.showFaceAccessories) return canvas;
    const detection = getActiveAccessoryRegion();
    if (!detection?.count) return canvas;

    const source = state.sourceCanvasSafe;
    const selection = getAccessorySelectionCanvas(source, detection);
    if (!detection.layerCanvas) {
        const layer = document.createElement('canvas');
        layer.width = source.width;
        layer.height = source.height;
        const layerCtx = layer.getContext('2d');
        layerCtx.drawImage(source, 0, 0);
        layerCtx.globalCompositeOperation = 'destination-in';
        layerCtx.drawImage(selection, 0, 0);
        detection.layerCanvas = layer;
    }

    const ctx = canvas.getContext('2d');
    ctx.save();
    applyCanvasRotation(ctx, canvas.width, canvas.height);
    // 반투명한 장신구도 보정된 픽셀과 겹치지 않도록 선택 영역을 먼저 비운다.
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(selection, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(detection.layerCanvas, 0, 0);
    ctx.restore();
    return canvas;
}
