import { state } from '../core/state.js';
import { recommendPhotoSettings, recommendSketchSettings } from './ai-engine.js';
import { removeIsolatedInk } from './engrave-controls.js';

const configKeys = {
    photo: 'photoPartConfigs',
    sketch: 'partConfigs',
    engrave: 'engravePartConfigs'
};
const stages = new Map();

export function isAiOptimized(tab) {
    return stages.has(tab);
}

export function clearAiOptimizations(...tabs) {
    if (!tabs.length) stages.clear();
    else tabs.forEach((tab) => stages.delete(tab));
}

export function setAiOptimization(tab, enabled) {
    if (isAiOptimized(tab) === enabled) return;
    const key = configKeys[tab];
    if (!enabled) {
        const { configs, threshold } = stages.get(tab);
        stages.delete(tab);
        if (key) state[key] = configs;
        if (tab === 'engrave') state.svgThresh = threshold;
        return;
    }

    stages.set(tab, {
        configs: key ? structuredClone(state[key]) : null,
        threshold: state.svgThresh,
        manual: new Set(),
        input: null
    });
    if (tab === 'photo') applyRecommendations(tab, recommendPhotoSettings());
}

export function recordManualSetting(tab, part, key) {
    stages.get(tab)?.manual.add(`${part}:${key}`);
}

function applyRecommendations(tab, configs) {
    const { manual } = stages.get(tab);
    for (const [part, settings] of Object.entries(configs)) {
        for (const [key, value] of Object.entries(settings)) {
            if (!manual.has(`${part}:${key}`)) state[configKeys[tab]][part][key] = value;
        }
    }
}

export function updateSketchOptimization(data, gray, width, height) {
    const stage = stages.get('sketch');
    if (!stage || stage.inputData === data) return;
    stage.inputData = data;
    const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
    const angle = state.photoPartConfigs.all.angle;
    if (stage.width === width && stage.height === height && stage.angle === angle &&
        pixels.every((value, i) => value === stage.input[i])) return;
    stage.input = pixels.slice();
    Object.assign(stage, { width, height, angle });
    applyRecommendations('sketch', recommendSketchSettings(data, gray, width, height));
}

export function updateEngraveOptimization(gray) {
    const stage = stages.get('engrave');
    if (!stage || stage.input === gray) return;
    stage.input = gray;
    const histogram = new Uint32Array(256);
    for (const value of gray) histogram[value]++;
    const shaded = gray.length - histogram[255];
    let threshold = 185;
    let count = 0;
    if (shaded) {
        for (let value = 0; value < 255; value++) {
            count += histogram[value];
            if (count < shaded * 0.55) continue;
            // Keep the darker lines while leaving room for soft sketch shading.
            threshold = Math.max(95, Math.min(215, Math.round((value + 7) / 5) * 5));
            break;
        }
    }
    let dark = 0;
    for (let value = 0; value < threshold; value++) dark += histogram[value];
    const density = dark / gray.length;
    if (!stage.manual.has('all:svgThresh')) state.svgThresh = threshold;
    applyRecommendations('engrave', {
        all: { smallDots: density > 0.14 ? 25 : 15, minimumStroke: density < 0.08 ? 20 : 0 }
    });
}

const lineDirections = [[1, 0], [0, 1], [1, 1], [1, -1]];

export function optimizeColoringOutline(outline, width, height, excluded) {
    if (!isAiOptimized('coloring')) return outline;
    const ink = Uint8Array.from(outline, (value) => 255 - value);
    const minSide = Math.min(width, height);
    const spotLimit = Math.max(2, Math.round((minSide / 320) ** 2));
    const result = ink.slice();
    const maxGap = minSide >= 650 ? 2 : 1;
    const isInk = (x, y) => x >= 0 && y >= 0 && x < width && y < height && ink[y * width + x] === 0;

    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            const start = y * width + x;
            if (ink[start]) continue;
            for (const [dx, dy] of lineDirections) {
                if (!isInk(x - dx, y - dy) || isInk(x + dx, y + dy)) continue;
                for (let step = 1; step <= maxGap + 1; step++) {
                    const xx = x + dx * step, yy = y + dy * step;
                    if (xx < 0 || yy < 0 || xx >= width || yy >= height) break;
                    const index = yy * width + xx;
                    if (!ink[index]) {
                        if (isInk(xx + dx, yy + dy)) {
                            for (let gap = 1; gap < step; gap++) result[start + gap * (dx + dy * width)] = 0;
                        }
                        break;
                    }
                    if (excluded?.[index]) break;
                }
            }
        }
    }
    removeIsolatedInk(result, width, height, (i) => excluded?.[i] ? 0 : spotLimit);
    return Uint8Array.from(result, (value) => 255 - value);
}

export function optimizeStampInk(source, width, height, scalePct, { excluded, erased, foreground } = {}) {
    const ink = source.slice();
    if (!isAiOptimized('stamp')) return ink;
    const smallStamp = scalePct <= 80;
    const spotLimit = Math.max(2, Math.round((Math.min(width, height) / (smallStamp ? 210 : 300)) ** 2));
    removeIsolatedInk(ink, width, height, (i) => excluded?.[i] ? 0 : spotLimit);

    const canAddInk = (i) => !excluded?.[i] && !erased?.[i] && (!foreground || foreground[i] >= 128);
    const strokeAxes = [[1, width], [width, 1], [width + 1, 1], [1 - width, 1]];
    const connected = ink.slice();
    for (let y = 2; y < height - 2; y++) {
        for (let x = 2; x < width - 2; x++) {
            const i = y * width + x;
            if (!ink[i] || !canAddInk(i)) continue;
            const pinhole = !ink[i - 1] && !ink[i + 1] && !ink[i - width] && !ink[i + width];
            if (pinhole) {
                connected[i] = 0;
                continue;
            }
            for (const [along, cross] of strokeAxes) {
                if (ink[i - along] || ink[i + along] || ink[i - 2 * along] || ink[i + 2 * along]) continue;
                if ((!ink[i - along - cross] && !ink[i - along + cross]) ||
                    (!ink[i + along - cross] && !ink[i + along + cross])) continue;
                connected[i] = 0;
                break;
            }
        }
    }

    const result = connected.slice();
    for (let y = 3; y < height - 3; y++) {
        for (let x = 3; x < width - 3; x++) {
            const i = y * width + x;
            if (connected[i] || excluded?.[i]) continue;
            for (const [along, cross] of strokeAxes) {
                if (connected[i - along] || connected[i + along] || !connected[i - cross] || !connected[i + cross]) continue;
                // Preserve clearance between parallel strokes while reinforcing thin lines.
                if (connected[i - 2 * cross] && connected[i - 3 * cross] && canAddInk(i - cross)) result[i - cross] = 0;
                if (connected[i + 2 * cross] && connected[i + 3 * cross] && canAddInk(i + cross)) result[i + cross] = 0;
                break;
            }
        }
    }
    return result;
}
