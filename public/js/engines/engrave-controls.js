import { state } from '../core/state.js';
import { LM_POLYGONS } from '../config/parts-config.js';
import { ENGRAVE_SLIDERS_BY_PART } from '../config/sliders-config.js';
import { boxBlurGray, getCachedPartMask, getCachedPolyGroupMask } from './mask-engine.js';
import { getVisibleAccessoryMask } from './face-accessory.js';
import { applyEngraveOutlines, getEngraveOutlines } from './engrave-outlines.js';
import { refineEngraveEyes } from './engrave-eyes.js';

const { eyesL, eyesR, underEyeL, underEyeR, nasolabialL, nasolabialR, jawlineL, jawlineR } = LM_POLYGONS;
const lipSeam = [61, 78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 291,
    324, 318, 402, 317, 14, 87, 178, 88, 95];

function eyelidBands(landmarks, width, height) {
    const radius = Math.max(1.5, Math.min(width, height) * 0.004);
    return [eyesL, eyesR].flatMap((ring) => ring.map((index, i) => {
        const start = landmarks[index], end = landmarks[ring[(i + 1) % ring.length]];
        const x = start.x * width, y = start.y * height;
        const endX = end.x * width, endY = end.y * height;
        const length = Math.hypot(endX - x, endY - y) || 1;
        const dx = (y - endY) * radius / length, dy = (endX - x) * radius / length;
        return [{ x: x + dx, y: y + dy }, { x: endX + dx, y: endY + dy },
            { x: endX - dx, y: endY - dy }, { x: x - dx, y: y - dy }];
    }));
}

function underChinBand(landmarks, width, height) {
    const top = landmarks[10], chin = landmarks[152];
    const dx = (chin.x - top.x) * width * 0.15, dy = (chin.y - top.y) * height * 0.15;
    const jaw = [...jawlineL, ...jawlineR.slice(1)].map((index) => ({
        x: landmarks[index].x * width, y: landmarks[index].y * height
    }));
    return [[...jaw, ...jaw.slice().reverse().map(({ x, y }) => ({ x: x + dx, y: y + dy }))]];
}

const featureMasks = {
    eyelidLine: eyelidBands,
    underEye: [underEyeL, underEyeR],
    nostrils: [[49, 64, 98, 97, 2, 326, 327, 294, 279, 440, 4, 220]],
    lipLine: [lipSeam],
    nasolabial: [nasolabialL, nasolabialR],
    underChin: underChinBand
};

export function getEngraveMaskName(part, key) {
    return ENGRAVE_SLIDERS_BY_PART[part].find((control) => control.key === key)?.area ??
        (part === 'chin' ? 'chinJawline' : part);
}

export function getEngraveMask(name, width, height) {
    const feature = featureMasks[name];
    if (!feature) return getCachedPartMask(name, width, height, 'engrave');
    const radius = Math.max(1, Math.round((state.sourceCanvasSafe?.width ?? width) * 0.003));
    return getCachedPolyGroupMask(name, feature, width, height, radius, 'engrave');
}

function activeControls(width, height) {
    const active = [];
    const masks = new Map();
    for (const [part, controls] of Object.entries(ENGRAVE_SLIDERS_BY_PART)) {
        if (!state.engravePartEnabled[part]) continue;
        for (const { key, effect } of controls) {
            const amount = state.engravePartConfigs[part][key] / 100;
            if (!amount) continue;
            if (effect === 'outline') {
                const outlines = getEngraveOutlines(part, width, height);
                if (outlines.length) active.push({ effect, amount, outlines });
                continue;
            }
            const name = getEngraveMaskName(part, key);
            if (part !== 'all' && !masks.has(name)) masks.set(name, getEngraveMask(name, width, height));
            active.push({ effect, amount, mask: masks.get(name) });
        }
    }
    return active;
}

function maskWeight(mask, excluded, i) {
    return ((mask?.[i] ?? 255) / 255) * (1 - (excluded?.[i] ?? 0) / 255);
}

function adjustShading(gray, width, height, threshold, active, excluded) {
    const scale = Math.min(width, height);
    const detail = active.some(({ effect }) => effect === 'detail') && boxBlurGray(gray, width, height, Math.max(1, Math.round(scale * 0.004)));
    const shade = active.some(({ effect }) => effect === 'shadow') && boxBlurGray(gray, width, height, Math.max(2, Math.round(scale * 0.015)));
    const adjusted = new Float32Array(gray);
    const erased = state.engraveErased;
    for (const { effect, amount, mask } of active) {
        if (effect !== 'detail' && effect !== 'shadow' && effect !== 'density') continue;
        for (let i = 0; i < gray.length; i++) {
            if (erased?.[i] || gray[i] === 255) continue;
            const weight = maskWeight(mask, excluded, i) * amount;
            if (!weight) continue;
            let shift;
            if (effect === 'detail') {
                shift = Math.min(85, Math.max(0, detail[i] - gray[i]) * 1.4);
            } else if (effect === 'shadow') {
                // 넓게 어두운 곳을 밝히고 주변보다 훨씬 진한 윤곽은 보호한다.
                const area = Math.max(0, Math.min(1, (threshold + 35 - shade[i]) / 80));
                const contour = Math.max(0, 1 - Math.max(0, shade[i] - gray[i]) / 60);
                shift = (Math.max(0, threshold - gray[i]) + 24) * area * contour;
            } else {
                shift = -85 * Math.min(1, (255 - gray[i]) / 55);
            }
            adjusted[i] += shift * weight;
        }
    }
    return adjusted;
}

function applyStrokeWidth(ink, width, height, control, excluded, original) {
    const { effect, amount, mask } = control;
    const radius = Math.max(1, Math.min(4, Math.round(Math.min(width, height) * 0.005 * Math.abs(amount))));
    const grows = effect !== 'spacing' && amount > 0;
    const source = ink.slice();
    const erased = state.engraveErased;
    const thin = effect === 'minimum' ? new Uint8Array(ink.length) : null;
    if (thin) {
        for (let y = 1; y < height - 1; y++) {
            for (let x = 1; x < width - 1; x++) {
                const i = y * width + x;
                if (!source[i] && !excluded?.[i]) {
                    const across = source[i - 1] && source[i + 1];
                    const vertical = source[i - width] && source[i + width];
                    if (Boolean(across) !== Boolean(vertical)) thin[i] = 1;
                }
            }
        }
    }

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            if (Boolean(source[i]) !== grows || erased?.[i] || maskWeight(mask, excluded, i) < 0.33) continue;
            if (grows && original && original[i * 4 + 3] < 128) continue;
            // 네 방향으로부터의 거리를 사용해 모서리를 각지게 넓히는 것을 줄인다.
            let found = false;
            for (let dy = -radius; dy <= radius && !found; dy++) {
                const reach = radius - Math.abs(dy);
                for (let dx = -reach; dx <= reach; dx++) {
                    const nx = x + dx, ny = y + dy;
                    if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
                    const neighbor = ny * width + nx;
                    if (thin ? thin[neighbor] : Boolean(source[neighbor]) !== grows && !excluded?.[neighbor]) {
                        found = true;
                        break;
                    }
                }
            }
            if (found) ink[i] = grows ? 0 : 255;
        }
    }
}

function removeSmallDots(ink, width, height, controls, excluded) {
    const limits = new Uint16Array(ink.length);
    const maxArea = Math.max(16, Math.round((Math.min(width, height) * 0.014) ** 2));
    for (const { amount, mask } of controls) {
        for (let i = 0; i < limits.length; i++) {
            const area = Math.round(maxArea * amount * maskWeight(mask, excluded, i));
            if (area > limits[i]) limits[i] = area;
        }
    }

    removeIsolatedInk(ink, width, height, (i) => limits[i]);
}

export function removeIsolatedInk(ink, width, height, limitAt) {
    const visited = new Uint8Array(ink.length);
    const queue = new Uint32Array(ink.length);
    for (let i = 0; i < ink.length; i++) {
        if (ink[i] || visited[i]) continue;
        let size = 1;
        let allowed = limitAt(i);
        queue[0] = i;
        visited[i] = 1;
        for (let head = 0; head < size; head++) {
            const index = queue[head];
            allowed = Math.min(allowed, limitAt(index));
            const x = index % width, y = Math.floor(index / width);
            for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
                for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
                    const next = ny * width + nx;
                    if (ink[next] || visited[next]) continue;
                    visited[next] = 1;
                    queue[size++] = next;
                }
            }
        }
        if (size <= allowed) {
            for (let j = 0; j < size; j++) ink[queue[j]] = 255;
        }
    }
}

export function buildEngraveInk(gray, width, height, threshold, getSourcePixels, optimizeEyes = false) {
    const active = activeControls(width, height);
    const refineEyes = optimizeEyes && state.engravePartEnabled.eyes &&
        state.detectedFaces?.some((face) => face.length >= 478);
    const excluded = active.length || refineEyes ? getVisibleAccessoryMask(width, height) : null;
    const hasShading = active.some(({ effect }) => effect === 'detail' || effect === 'shadow' || effect === 'density');
    const shaded = hasShading ? adjustShading(gray, width, height, threshold, active, excluded) : gray;
    const ink = Uint8ClampedArray.from(shaded, (value) => value < threshold ? 0 : 255);
    const strokes = active.filter(({ effect }) => effect === 'stroke' || effect === 'spacing' || effect === 'minimum');
    const grows = strokes.some(({ effect, amount }) => effect !== 'spacing' && amount > 0);
    const outlines = active.filter(({ effect }) => effect === 'outline');
    const original = grows || outlines.length || refineEyes ? getSourcePixels() : null;
    for (const control of strokes) applyStrokeWidth(ink, width, height, control, excluded, original);
    const dots = active.filter(({ effect }) => effect === 'spots');
    if (dots.length) removeSmallDots(ink, width, height, dots, excluded);
    for (const control of outlines) {
        applyEngraveOutlines(ink, gray, width, height, control.outlines, control.amount, excluded, original);
    }
    if (refineEyes) {
        const source = state.sourceCanvasSafe;
        refineEngraveEyes(ink, original, width, height, {
            faces: state.detectedFaces,
            sourceWidth: source?.width ?? width,
            sourceHeight: source?.height ?? height,
            angle: state.photoPartConfigs.all.angle || 0,
            excluded,
            erased: state.engraveErased
        });
    }
    if (state.engraveErased) {
        for (let i = 0; i < ink.length; i++) {
            if (state.engraveErased[i]) ink[i] = 255;
        }
    }
    return ink;
}
