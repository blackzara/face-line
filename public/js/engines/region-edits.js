import { state } from '../core/state.js';
import { applyCanvasRotation, getCachedFgMask } from './mask-engine.js';

const editsByPhoto = new WeakMap();

export function getEditedRegion(kind) {
    return editsByPhoto.get(state.sourceCanvasSafe)?.[kind] ?? null;
}

export function saveEditedRegion(source, kind, region) {
    const edits = editsByPhoto.get(source) ?? {};
    edits[kind] = region;
    editsByPhoto.set(source, edits);
}

export function getAutomaticBackgroundRegion() {
    const { segMaskRaw, segMaskW, segMaskH } = state;
    if (!segMaskRaw || !segMaskW || !segMaskH) return null;
    return {
        mask: Uint8Array.from(segMaskRaw, (category) => Number(category === 0)),
        maskWidth: segMaskW,
        maskHeight: segMaskH
    };
}

export function getEditedForegroundMask(width, height) {
    const region = getEditedRegion('background');
    if (!region) return null;
    const angle = state.photoPartConfigs.all.angle;
    const key = `${width}:${height}:${angle}`;
    if (region.foreground?.key === key) return region.foreground.alpha;

    const source = document.createElement('canvas');
    source.width = region.maskWidth;
    source.height = region.maskHeight;
    const sourceCtx = source.getContext('2d');
    const data = sourceCtx.createImageData(source.width, source.height);
    region.mask.forEach((selected, index) => { data.data[index * 4 + 3] = selected ? 0 : 255; });
    sourceCtx.putImageData(data, 0, 0);

    const target = document.createElement('canvas');
    target.width = width;
    target.height = height;
    const ctx = target.getContext('2d');
    applyCanvasRotation(ctx, width, height);
    ctx.drawImage(source, 0, 0, state.sourceCanvasSafe.width, state.sourceCanvasSafe.height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const alpha = new Uint8ClampedArray(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3];
    region.foreground = { key, alpha };
    return alpha;
}

export function getForegroundMask(width, height) {
    return getEditedForegroundMask(width, height) ?? getCachedFgMask(width, height);
}
