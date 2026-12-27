import { state } from '../core/state.js';
import { LM_POLYGONS, getMarionettePolygons } from '../config/parts-config.js';
import { boxBlurGray, getCachedPolyGroupMask } from './mask-engine.js';

const {
    faceOval, glabella, nasolabialL, nasolabialR, chin, eyesL, eyesR, eyebrowsL, eyebrowsR, mouth
} = LM_POLYGONS;
const noseBridge = [168, 417, 351, 419, 248, 197, 195, 3, 196, 122, 193];
const noseBase = [49, 64, 98, 97, 2, 326, 327, 294, 279, 440, 4, 220];
const lowerCheekL = [234, 93, 132, 58, 172, 136, 150, 149, 176, 140, 32, 194, 204, 202, 216, 206, 203, 50, 117];
const lowerCheekR = [454, 323, 361, 288, 397, 365, 379, 378, 400, 369, 262, 418, 424, 422, 436, 426, 423, 280, 346];
const regions = [
    { part: 'eyebrows', id: 'glabella', polygons: [glabella], strength: 0.76 },
    { part: 'nose', id: 'nasolabial', polygons: [nasolabialL, nasolabialR], strength: 0.86 },
    { part: 'nose', id: 'noseBridge', polygons: [noseBridge], strength: 0.69 },
    { part: 'mouth', id: 'marionette', polygons: getMarionettePolygons, strength: 0.86 },
    { part: 'chin', id: 'chin', polygons: [chin], strength: 0.82 },
    { part: 'cheeks', id: 'lowerCheeks', polygons: [lowerCheekL, lowerCheekR], strength: 0.82 }
];

export function cleanOptimizedSketchTones(gray, w, h, excluded) {
    if (!state.detectedFaces?.length) return;
    const enabled = regions.filter(({ part }) => state.partEnabled[part]);
    if (!enabled.length) return;

    const sourceWidth = state.sourceCanvasSafe?.width ?? w;
    const feather = Math.max(2, Math.round(sourceWidth * 0.011));
    const regionMasks = enabled.map(({ id, polygons, strength }) => ({
        mask: getCachedPolyGroupMask(`sk_ai_${id}`, polygons, w, h, feather),
        strength
    }));
    const oval = getCachedPolyGroupMask('sk_ai_oval', [faceOval], w, h, feather);
    const features = getCachedPolyGroupMask('sk_ai_features', [eyesL, eyesR, eyebrowsL, eyebrowsR, mouth, noseBase],
        w, h, Math.max(2, Math.round(sourceWidth * 0.006)));
    const radius = Math.max(2, Math.round(sourceWidth * 0.008));
    softenSketchTone(gray, w, h, radius, regionMasks, oval, features, excluded);
}

export function softenSketchTone(gray, w, h, radius, regionMasks, oval, features, excluded) {
    const support = new Uint8ClampedArray(gray.length);
    const darkness = new Float32Array(gray.length);
    const amount = new Float32Array(gray.length);
    for (let i = 0; i < gray.length; i++) {
        // Restrict the pass to the interior and keep strong feature lines out of the blur samples.
        const inside = Math.max(0, (oval[i] - 210) / 45);
        const protect = 1 - Math.min(1, features[i] / 50);
        const weight = inside * protect * (1 - (excluded?.[i] ?? 0) / 255);
        if (!weight) continue;
        support[i] = 255 * weight;
        darkness[i] = (255 - gray[i]) * weight;
        for (const { mask, strength } of regionMasks) {
            amount[i] = Math.max(amount[i], weight * strength * mask[i] / 255);
        }
    }

    const blendedSupport = boxBlurGray(support, w, h, radius);
    const blendedDarkness = boxBlurGray(darkness, w, h, radius);
    for (let i = 0; i < gray.length; i++) {
        if (!amount[i] || blendedSupport[i] < 24) continue;
        const softDarkness = Math.min(255, 255 * blendedDarkness[i] / blendedSupport[i]);
        const lightened = 255 - softDarkness * (1 - 0.45 * amount[i]);
        gray[i] += (lightened - gray[i]) * amount[i];
    }
}
