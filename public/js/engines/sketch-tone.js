import { state } from '../core/state.js';
import { LM_POLYGONS, getMarionettePolygons, getUpperLipSkinPolygons } from '../config/parts-config.js';
import { boxBlurGray, getCachedPartMask, getCachedPolyGroupMask } from './mask-engine.js';

const {
    faceOval, glabella, nasolabialL, nasolabialR, chin, eyesL, eyesR, eyebrowsL, eyebrowsR, mouth, nose,
    underEyeL, underEyeR, cheeksL, cheeksR
} = LM_POLYGONS;
const noseBridge = [168, 417, 351, 419, 248, 197, 195, 3, 196, 122, 193];
const noseBase = [49, 64, 98, 97, 2, 326, 327, 294, 279, 440, 4, 220];
const noseTipBand = [
    [-0.43, -0.26], [-0.32, -0.96], [0, -1.5], [0.32, -0.96],
    [0.43, -0.26], [0.24, 0.1], [0, 0.22], [-0.24, 0.1]
];
const lowerCheekL = [234, 93, 132, 58, 172, 136, 150, 149, 176, 140, 32, 194, 204, 202, 216, 206, 203, 50, 117];
const lowerCheekR = [454, 323, 361, 288, 397, 365, 379, 378, 400, 369, 262, 418, 424, 422, 436, 426, 423, 280, 346];
const regions = [
    { part: 'eyebrows', id: 'glabella', polygons: [glabella], strength: 0.76 },
    { part: 'eyes', id: 'underEyes', polygons: [underEyeL, underEyeR], strength: 0.84 },
    { part: 'nose', id: 'nasolabial', polygons: [nasolabialL, nasolabialR], strength: 0.86 },
    { part: 'nose', id: 'noseBridge', polygons: [noseBridge], strength: 0.69 },
    { part: 'mouth', id: 'marionette', polygons: getMarionettePolygons, strength: 0.86 },
    { part: 'mouth', id: 'upperLip', polygons: getUpperLipSkinPolygons, strength: 0.9 },
    { part: 'chin', id: 'chin', polygons: [chin], strength: 0.82 },
    { part: 'cheeks', id: 'cheeks', polygons: [cheeksL, cheeksR, lowerCheekL, lowerCheekR], strength: 0.82 }
];
const facialHairControls = {
    mustacheDots: { part: 'mouth', polygons: getUpperLipSkinPolygons },
    beardDots: { part: 'chin', polygons: [chin] }
};

function getSketchFaceMasks(w, h, sourceWidth) {
    const oval = getCachedPolyGroupMask('sk_ai_oval', [faceOval], w, h, Math.max(2, Math.round(sourceWidth * 0.011)));
    const features = getCachedPolyGroupMask('sk_ai_features', [eyesL, eyesR, eyebrowsL, eyebrowsR, mouth, noseBase],
        w, h, Math.max(2, Math.round(sourceWidth * 0.006)));
    return { oval, features };
}

function getNoseTipMask(w, h, sourceWidth) {
    if (!state.partEnabled.nose) return null;
    return getCachedPolyGroupMask('sk_ai_nose_tip', (landmarks, width, height) => {
        const [base, tip, left, right] = [2, 4, 49, 279].map((index) => landmarks[index]);
        return [noseTipBand.map(([across, down]) => ({
            x: (tip.x + across * (right.x - left.x) + down * (base.x - tip.x)) * width,
            y: (tip.y + across * (right.y - left.y) + down * (base.y - tip.y)) * height
        }))];
    }, w, h, Math.max(1, Math.round(sourceWidth * 0.003)));
}

function faceInteriorWeight(oval, features, i, noseTip, forehead) {
    const inside = Math.max(0, (oval[i] - 210) / 45);
    const tipWeight = (noseTip?.[i] ?? 0) / 255;
    // Let the tip blend while the nostrils and the outer nose contour keep their protection.
    const protect = 1 - Math.min(1, features[i] / 50) * (1 - tipWeight);
    return Math.max(inside, (forehead?.[i] ?? 0) / 255) * protect;
}

export function getOptimizedSketchSkinMask(w, h, excluded, forehead = getCachedPartMask('forehead', w, h, 'sketch')) {
    const sourceWidth = state.sourceCanvasSafe?.width ?? w;
    const { oval, features } = getSketchFaceMasks(w, h, sourceWidth);
    const noseTip = getNoseTipMask(w, h, sourceWidth);
    return oval.map((_, i) => 255 * faceInteriorWeight(oval, features, i, noseTip, forehead) * (1 - (excluded?.[i] ?? 0) / 255));
}

export function isSketchFacialHairControl(key) {
    return Object.hasOwn(facialHairControls, key);
}

export function getSketchFacialHairMask(key, w, h) {
    const sourceWidth = state.sourceCanvasSafe?.width ?? w;
    const feather = Math.max(1, Math.round(sourceWidth * 0.004));
    const mask = getCachedPolyGroupMask(key, facialHairControls[key].polygons, w, h, feather, 'sketch');
    const { oval, features } = getSketchFaceMasks(w, h, sourceWidth);
    return mask.map((alpha, i) => alpha * faceInteriorWeight(oval, features, i));
}

export function cleanSketchFacialHair(gray, w, h) {
    if (!state.detectedFaces?.length) return;
    const active = Object.entries(facialHairControls).filter(([key, { part }]) =>
        state.partEnabled[part] && state.partConfigs[part][key] > 0);
    if (!active.length) return;

    const radius = Math.max(2, Math.round((state.sourceCanvasSafe?.width ?? w) * 0.006));
    const nearbyTone = boxBlurGray(gray, w, h, radius);
    for (const [key, { part }] of active) {
        const strength = state.partConfigs[part][key] / 100;
        const mask = getSketchFacialHairMask(key, w, h);
        for (let i = 0; i < gray.length; i++) {
            if (!mask[i]) continue;
            // Reduce fine dark texture while leaving the surrounding shading in place.
            gray[i] += Math.max(0, nearbyTone[i] - gray[i]) * strength * mask[i] / 255;
        }
    }
}

export function cleanSketchStrands(gray, w, h, part, detailPct = 0, spacingPct = 0) {
    if (!state.partEnabled[part] || (!detailPct && !spacingPct)) return;

    const mask = getCachedPartMask(part, w, h, 'sketch');
    if (!mask.some(Boolean)) return;
    const scale = Math.min(w, h);
    const detail = detailPct ? boxBlurGray(gray, w, h, Math.max(1, Math.round(scale * 0.004))) : null;
    const source = spacingPct ? gray.slice() : gray;
    const reach = Math.max(1, Math.min(4, Math.round(scale * 0.003)));
    const detailStrength = detailPct / 100;
    const spacingStrength = spacingPct / 100;
    const lighterStrandTone = (value, index) => mask[index] >= 128 ? Math.max(value, source[index]) : value;

    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            const weight = Math.max(0, (mask[i] - 80) / 175);
            if (!weight || source[i] === 255) continue;
            let tone = source[i];
            if (detail) tone += Math.min(85, Math.max(0, detail[i] - tone) * 1.25) * detailStrength;
            if (spacingStrength) {
                let nearbyLight = tone;
                for (let step = 1; step <= reach; step++) {
                    if (x >= step) nearbyLight = lighterStrandTone(nearbyLight, i - step);
                    if (x + step < w) nearbyLight = lighterStrandTone(nearbyLight, i + step);
                    if (y >= step) nearbyLight = lighterStrandTone(nearbyLight, i - step * w);
                    if (y + step < h) nearbyLight = lighterStrandTone(nearbyLight, i + step * w);
                }
                // Expose the space beside narrow strokes without turning the result into binary ink.
                tone += (nearbyLight - tone) * spacingStrength * 0.82;
            }
            gray[i] += (tone - gray[i]) * weight;
        }
    }
}

export function cleanOptimizedSketchTones(gray, w, h, excluded) {
    if (!state.detectedFaces?.length) return;
    const sourceWidth = state.sourceCanvasSafe?.width ?? w;
    const enabled = regions.filter(({ part }) => state.partEnabled[part]);
    const faceStrength = state.partEnabled.face ? 0.48 : 0;
    const neck = state.partEnabled.neck && state.segMaskRaw ? getCachedPartMask('neck', w, h) : null;
    if (!enabled.length && !faceStrength && !neck) return;
    const noseTip = getNoseTipMask(w, h, sourceWidth);
    const { oval, features } = getSketchFaceMasks(w, h, sourceWidth);
    const forehead = faceStrength ? getCachedPartMask('forehead', w, h, 'sketch') : null;
    if (faceStrength || neck || noseTip) {
        const noseSkin = noseTip ? getCachedPolyGroupMask('sk_ai_nose_skin', [nose], w, h,
            Math.max(2, Math.round(sourceWidth * 0.006))) : null;
        softenSkinHighlights(gray, w, h, sourceWidth, { oval, features, noseTip, noseSkin, neck, forehead }, excluded);
    }
    if (enabled.length || faceStrength) {
        const feather = Math.max(2, Math.round(sourceWidth * 0.011));
        const regionMasks = enabled.map(({ id, polygons, strength }) => ({
            mask: getCachedPolyGroupMask(`sk_ai_${id}`, polygons, w, h, feather),
            strength
        }));
        if (noseTip) regionMasks.push({ mask: noseTip, strength: 0.68 });
        const radius = Math.max(2, Math.round(sourceWidth * 0.014));
        softenSketchTone(gray, w, h, radius, regionMasks, oval, features, excluded, faceStrength, noseTip, forehead);
    }
    if (neck) softenNeckTones(gray, w, h, sourceWidth, neck, excluded);
}

function softenSkinHighlights(gray, w, h, sourceWidth, { oval, features, noseTip, noseSkin, neck, forehead }, excluded) {
    const support = new Uint8ClampedArray(gray.length);
    const darkness = new Float32Array(gray.length);
    const highlight = new Float32Array(gray.length);
    const includeFace = state.partEnabled.face;
    let hasHighlights = false;
    for (let i = 0; i < gray.length; i++) {
        const face = includeFace ? faceInteriorWeight(oval, features, i, noseTip, forehead) : 0;
        const noseWeight = Math.max((noseTip?.[i] ?? 0) / 255, ((noseSkin?.[i] ?? 0) - 200) / 55);
        const weight = Math.max(face, noseWeight, (neck?.[i] ?? 0) / 255) * (1 - (excluded?.[i] ?? 0) / 255);
        if (!weight) continue;

        // Estimate the skin tone from nearby midtones without sampling ink or glare.
        const sample = weight * Math.min(1, Math.max(0, (gray[i] - 125) / 60), Math.max(0, (246 - gray[i]) / 22));
        support[i] = 255 * sample;
        darkness[i] = (255 - gray[i]) * sample;
        if (gray[i] > 214) {
            highlight[i] = weight * (0.62 + 0.23 * noseWeight) * Math.min(1, (gray[i] - 214) / 33);
            hasHighlights = true;
        }
    }
    if (!hasHighlights) return;

    const radius = Math.max(3, Math.round(sourceWidth * 0.042));
    const localSupport = boxBlurGray(support, w, h, radius);
    const localDarkness = boxBlurGray(darkness, w, h, radius);
    for (let i = 0; i < gray.length; i++) {
        if (!highlight[i] || localSupport[i] <= 12) continue;
        const reference = 255 - Math.min(255, 255 * localDarkness[i] / localSupport[i]);
        const excess = Math.max(0, gray[i] - (reference + 12));
        const confidence = Math.min(1, (localSupport[i] - 12) / 45);
        gray[i] -= excess * highlight[i] * confidence;
    }
}

function softenNeckTones(gray, w, h, sourceWidth, neck, excluded) {
    if (!neck.some(Boolean)) return;

    const { oval, features } = getSketchFaceMasks(w, h, sourceWidth);
    const lowerFace = getCachedPolyGroupMask('sk_ai_neck_reference', [chin, lowerCheekL, lowerCheekR],
        w, h, Math.max(2, Math.round(sourceWidth * 0.011)));
    const support = new Uint8ClampedArray(gray.length);
    const darkness = new Float32Array(gray.length);
    const faceSupport = new Uint8ClampedArray(gray.length);
    const faceDarkness = new Float32Array(gray.length);
    for (let i = 0; i < gray.length; i++) {
        if (!neck[i] && !lowerFace[i]) continue;
        // Deep pencil strokes at the jaw and collar stay out of the tone average.
        const tone = Math.max(0, Math.min(1, (gray[i] - 95) / 85));
        const weight = tone * (1 - (excluded?.[i] ?? 0) / 255);
        const neckWeight = weight * neck[i] / 255;
        const faceWeight = weight * lowerFace[i] / 255 * faceInteriorWeight(oval, features, i);
        support[i] = 255 * neckWeight;
        darkness[i] = (255 - gray[i]) * neckWeight;
        faceSupport[i] = 255 * faceWeight;
        faceDarkness[i] = (255 - gray[i]) * faceWeight;
    }

    const radius = Math.max(2, Math.round(sourceWidth * 0.015));
    const nearbySupport = boxBlurGray(support, w, h, radius);
    const nearbyDarkness = boxBlurGray(darkness, w, h, radius);
    const referenceRadius = Math.max(radius, Math.round(sourceWidth * 0.075));
    const nearbyFaceSupport = boxBlurGray(faceSupport, w, h, referenceRadius);
    const nearbyFaceDarkness = boxBlurGray(faceDarkness, w, h, referenceRadius);
    for (let i = 0; i < gray.length; i++) {
        if (!support[i] || nearbySupport[i] < 24) continue;
        const localTone = 255 - 0.85 * Math.min(255, 255 * nearbyDarkness[i] / nearbySupport[i]);
        let target = localTone;
        if (nearbyFaceSupport[i] > 12) {
            const faceTone = 255 - Math.min(255, 255 * nearbyFaceDarkness[i] / nearbyFaceSupport[i]);
            const match = Math.min(0.65, (nearbyFaceSupport[i] - 12) / 64);
            const offset = Math.max(-24, Math.min(24, (faceTone - localTone) * match));
            target += offset;
        }
        gray[i] += (target - gray[i]) * (support[i] / 255) * 0.72;
    }
}

export function softenSketchTone(gray, w, h, radius, regionMasks, oval, features, excluded, faceStrength = 0, noseTip = null, forehead = null) {
    const support = new Uint8ClampedArray(gray.length);
    const darkness = new Float32Array(gray.length);
    const amount = new Float32Array(gray.length);
    for (let i = 0; i < gray.length; i++) {
        // Keep deep graphite strokes out of both the adjustment and the tone samples.
        const inkGuard = Math.min(1, Math.max(0, (gray[i] - 70) / 90));
        const weight = faceInteriorWeight(oval, features, i, noseTip, forehead) * inkGuard * (1 - (excluded?.[i] ?? 0) / 255);
        if (!weight) continue;
        support[i] = 255 * weight;
        darkness[i] = (255 - gray[i]) * weight;
        amount[i] = weight * faceStrength;
        for (const { mask, strength } of regionMasks) {
            amount[i] = Math.max(amount[i], weight * strength * mask[i] / 255);
        }
    }

    const blendedSupport = boxBlurGray(support, w, h, radius);
    const blendedDarkness = boxBlurGray(darkness, w, h, radius);
    for (let i = 0; i < gray.length; i++) {
        if (!amount[i] || blendedSupport[i] < 24) continue;
        const softDarkness = Math.min(255, 255 * blendedDarkness[i] / blendedSupport[i]);
        // Blend light flecks and dark specks toward the same lifted skin tone.
        const nearbyTone = 255 - softDarkness * 0.54;
        gray[i] += (nearbyTone - gray[i]) * amount[i];
    }
}
