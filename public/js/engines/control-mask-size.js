import { state } from '../core/state.js';

const sizesByPhoto = new WeakMap();
const resizedMasks = new WeakMap();

export function getControlMaskSize(id) {
    const photo = state.sourceCanvasSafe;
    return photo ? sizesByPhoto.get(photo)?.get(id) ?? 0 : 0;
}

export function getControlMaskSettings(tab) {
    const sizes = sizesByPhoto.get(state.sourceCanvasSafe);
    return sizes ? Array.from(sizes).filter(([id]) => id.startsWith(`${tab}:`)) : [];
}

export function setControlMaskSize(id, size) {
    const photo = state.sourceCanvasSafe;
    if (!photo) return;
    const sizes = sizesByPhoto.get(photo) ?? new Map();
    sizesByPhoto.set(photo, sizes);
    if (size) sizes.set(id, size);
    else sizes.delete(id);
}

export function resetControlMaskSizes(tab) {
    const photo = state.sourceCanvasSafe;
    const sizes = photo && sizesByPhoto.get(photo);
    if (!sizes) return;
    for (const id of sizes.keys()) {
        if (id.startsWith(`${tab}:`)) sizes.delete(id);
    }
}

// 최대값 필터는 경계를 바깥으로, 최소값 필터는 안쪽으로 옮긴다.
function resizeMaskAxis(source, output, lines, length, lineStride, pixelStride, radius, expand) {
    const queue = new Int32Array(length);
    for (let line = 0; line < lines; line++) {
        const start = line * lineStride;
        let head = 0;
        let tail = 0;
        let next = 0;
        for (let pixel = 0; pixel < length; pixel++) {
            while (head < tail && queue[head] < pixel - radius) head++;
            const last = Math.min(length - 1, pixel + radius);
            while (next <= last) {
                const value = source[start + next * pixelStride];
                while (head < tail) {
                    const previous = source[start + queue[tail - 1] * pixelStride];
                    if (expand ? previous > value : previous < value) break;
                    tail--;
                }
                queue[tail++] = next++;
            }
            output[start + pixel * pixelStride] = !expand && (pixel < radius || pixel + radius >= length)
                ? 0 : source[start + queue[head] * pixelStride];
        }
    }
}

export function resizeControlMask(mask, width, height, id, limit) {
    const size = getControlMaskSize(id);
    if (!size) return mask;
    const cache = resizedMasks.get(mask) ?? new Map();
    if (cache.get(id)?.size === size) return cache.get(id).mask;

    const radius = Math.abs(size);
    const temporary = new Uint8ClampedArray(mask.length);
    const resized = new Uint8ClampedArray(mask.length);
    resizeMaskAxis(mask, temporary, height, width, width, 1, radius, size > 0);
    resizeMaskAxis(temporary, resized, width, height, 1, width, radius, size > 0);
    if (limit) {
        for (let i = 0; i < resized.length; i++) resized[i] = Math.min(resized[i], limit[i]);
    }
    cache.set(id, { size, mask: resized });
    resizedMasks.set(mask, cache);
    return resized;
}
