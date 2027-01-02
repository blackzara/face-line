import { state } from '../core/state.js';
import { getVisibleIrisMask } from './engrave-eyes.js';
import { removeIsolatedInk } from './engrave-controls.js';
import { boxBlurGray, getCachedPartMask, getCachedPolyGroupMask } from './mask-engine.js';
import { isAiOptimized, optimizeColoringOutline } from './optimization.js';

const nostrilRegions = [
    [49, 64, 98, 97, 2, 4, 220],
    [2, 326, 327, 294, 279, 440, 4]
];

function isBoundary(mask, width, height, x, y, radius) {
    const i = y * width + x;
    for (let step = 1; step <= radius; step++) {
        if (x < step || x + step >= width || y < step || y + step >= height ||
            !mask[i - step] || !mask[i + step] || !mask[i - step * width] || !mask[i + step * width]) return true;
    }
    return false;
}

function traceFeature({ outline, shade, gray, width, height, excluded }, mask, rimOpacity, interiorOpacity = rimOpacity) {
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            if (mask[i] && !excluded?.[i]) {
                const rim = isBoundary(mask, width, height, x, y, 1);
                outline[i] = rim ? 255 : 0;
                // Keep the shape as a fill boundary, while drawing its tone from the sketch itself.
                const darkness = Math.max(0, (246 - gray[i]) / 246);
                shade[i] = (rim ? rimOpacity : interiorOpacity) * darkness ** 1.35;
            }
        }
    }
}

export function buildColoringBase(gray, width, height, { angle, excluded }) {
    const optimized = isAiOptimized('coloring');
    const scale = Math.min(width, height);
    const detail = boxBlurGray(gray, width, height, Math.max(1, Math.round(scale * 0.003)));
    const localTone = boxBlurGray(gray, width, height, Math.max(2, Math.round(scale * 0.009)));
    const hair = getCachedPartMask('hair', width, height);
    const brows = getCachedPartMask('eyebrows', width, height);
    const faceSkin = getCachedPartMask('face', width, height);
    const neckSkin = getCachedPartMask('neck', width, height);
    const dense = new Uint8Array(gray.length);
    const ink = new Uint8Array(gray.length).fill(255);
    const shade = new Uint8ClampedArray(gray.length);
    for (let i = 0; i < gray.length; i++) {
        const texture = excluded?.[i] ? 0 : Math.max(hair[i], brows[i]) / 255;
        const tone = gray[i] + (detail[i] - gray[i]) * texture * 0.87;
        const skin = Math.max(faceSkin[i], neckSkin[i]) / 255 * (1 - texture);
        const broadShade = Math.max(0, 251 - Math.max(gray[i], detail[i]));
        const fineShade = Math.max(0, detail[i] - gray[i]);
        const skinAndClothes = Math.min(76, broadShade * (0.23 + 0.24 * skin) + fineShade * 0.24);
        const strandShade = Math.max(0, 249 - Math.max(gray[i], localTone[i])) * 0.075 + fineShade * 0.19;
        let pencilShade = skinAndClothes + (strandShade - skinAndClothes) * texture;
        if (optimized && !excluded?.[i]) {
            // Reduce flat shading and weak strands while retaining the tone on stronger sketch edges.
            const edge = Math.max(0, Math.min(1, (localTone[i] - gray[i] - 8) / 72));
            const retained = (0.58 + 0.14 * skin) * (1 - 0.38 * texture);
            pencilShade *= retained + (1 - retained) * edge;
        }
        const protectedShade = Math.max(0, 250 - gray[i]) * 0.78;
        shade[i] = pencilShade + (Math.max(pencilShade, protectedShade) - pencilShade) * (excluded?.[i] ?? 0) / 255;
        const contrast = localTone[i] - tone;
        if (tone <= 108 - 18 * texture || (tone < 176 - 25 * texture && contrast > 17 + 6 * texture)) {
            dense[i] = 255;
        }
    }
    const radius = Math.max(1, Math.round(scale * 0.0018));
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            if (dense[i] && isBoundary(dense, width, height, x, y, radius)) ink[i] = 0;
        }
    }
    const spotLimit = Math.max(3, Math.round((scale / 220) ** 2));
    removeIsolatedInk(ink, width, height, (i) =>
        !excluded?.[i] && Math.max(hair[i], brows[i]) >= 128 ? spotLimit : 0);
    const outline = optimizeColoringOutline(Uint8Array.from(ink, (value) => 255 - value), width, height, excluded);
    for (let i = 0; i < outline.length; i++) {
        if (!outline[i]) continue;
        const texture = excluded?.[i] ? 0 : Math.max(hair[i], brows[i]) / 255;
        const darkness = Math.max(0, (135 - gray[i]) / 135);
        const contrast = Math.max(0, Math.min(1, (localTone[i] - gray[i]) / 85));
        const opacity = (16 + 145 * darkness * contrast) * (1 - 0.82 * texture);
        shade[i] = Math.max(shade[i], opacity);
    }

    if (state.detectedFaces?.length) {
        const iris = getVisibleIrisMask(width, height, {
            faces: state.detectedFaces, angle,
            sourceWidth: state.sourceCanvasSafe?.width, sourceHeight: state.sourceCanvasSafe?.height
        });
        const nose = getCachedPolyGroupMask('coloring_nostrils', nostrilRegions, width, height, 1);
        const nostrils = Uint8Array.from(nose, (weight, i) => weight >= 128 && gray[i] <= 135 ? 255 : 0);
        const feature = { outline, shade, gray, width, height, excluded };
        traceFeature(feature, iris, 76, optimized ? 32 : 42);
        traceFeature(feature, nostrils, 55, optimized ? 39 : 55);
    }
    return { outline, shade };
}
