import { state } from '../core/state.js';
import { applyCanvasRotation } from './mask-engine.js';
import { getAutomaticBackgroundRegion, getEditedRegion, getForegroundMask } from './region-edits.js';

const MAX_MASK_SIDE = 512;
const EDGE_COLOR_DISTANCE = 52;
const edgeRegions = new WeakMap();
const subjectRegions = new WeakMap();
const automaticSeeds = [{ x: 0.5, y: 0.5 }, { x: 0.57, y: 0.645 }, { x: 0.43, y: 0.62 }];
const aiDirectory = new URL('../../ai/', import.meta.url);
let segmenterPromise;

function needsEdgeFallback(faces, categories, maskWidth, maskHeight) {
    if (!categories?.length || !maskWidth || !maskHeight) return !faces?.length;
    let foregroundCount = 0;
    for (const category of categories) foregroundCount += Number(category !== 0);
    const foregroundShare = foregroundCount / categories.length;
    return foregroundShare < 0.05 || (!faces?.length && foregroundShare > 0.95);
}

function getEdgeRegion() {
    const { sourceCanvasSafe: photo, detectedFaces: faces, segMaskRaw: categories, segMaskW, segMaskH } = state;
    if (!photo) return null;
    const cached = edgeRegions.get(photo);
    if (cached && cached.faces === faces && cached.categories === categories &&
        cached.segMaskW === segMaskW && cached.segMaskH === segMaskH) return cached.region;
    const region = needsEdgeFallback(faces, categories, segMaskW, segMaskH) ? detectEdgeBackground(photo) : null;
    edgeRegions.set(photo, { faces, categories, segMaskW, segMaskH, region });
    return region;
}

export function getIllustrationBackgroundRegion() {
    return subjectRegions.get(state.sourceCanvasSafe)?.region ?? getEdgeRegion();
}

export function getBackgroundRegionWithFallback() {
    return getIllustrationBackgroundRegion() ?? getAutomaticBackgroundRegion();
}

export function getForegroundMaskWithFallback(width, height) {
    if (getEditedRegion('background')) return getForegroundMask(width, height);
    const region = getIllustrationBackgroundRegion();
    if (!region) return getForegroundMask(width, height);
    const key = `${width}:${height}:${state.photoPartConfigs.all.angle}`;
    if (region.foreground?.key === key) return region.foreground.alpha;

    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = region.maskWidth;
    maskCanvas.height = region.maskHeight;
    const maskContext = maskCanvas.getContext('2d');
    const pixels = maskContext.createImageData(region.maskWidth, region.maskHeight);
    for (let i = 0; i < region.mask.length; i++) pixels.data[i * 4 + 3] = region.mask[i] ? 0 : 255;
    maskContext.putImageData(pixels, 0, 0);

    const target = document.createElement('canvas');
    target.width = width;
    target.height = height;
    const context = target.getContext('2d');
    applyCanvasRotation(context, width, height);
    const photo = state.sourceCanvasSafe;
    context.drawImage(maskCanvas, 0, 0, photo.width, photo.height);
    const data = context.getImageData(0, 0, width, height).data;
    const alpha = new Uint8ClampedArray(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
    region.foreground = { key, alpha };
    return alpha;
}

export function canSelectIllustrationSubject() {
    return Boolean(state.sourceCanvasSafe && !state.detectedFaces?.length);
}

function getSubjectSegmenter() {
    segmenterPromise ??= (async () => {
        const { FilesetResolver, InteractiveSegmenter } = await import(new URL('vision_bundle.mjs', aiDirectory));
        const vision = await FilesetResolver.forVisionTasks(aiDirectory.href.replace(/\/$/, ''));
        return InteractiveSegmenter.createFromOptions(vision, {
            baseOptions: { modelAssetPath: new URL('magic_touch.tflite', aiDirectory).href, delegate: 'CPU' },
            outputCategoryMask: true,
            outputConfidenceMasks: false
        });
    })().catch((error) => {
        segmenterPromise = undefined;
        throw error;
    });
    return segmenterPromise;
}

function subjectAt(segmenter, photo, point) {
    const result = segmenter.segment(photo, { keypoint: point });
    try {
        const category = result.categoryMask;
        if (!category) return null;
        const { width: maskWidth, height: maskHeight } = category;
        // MediaPipe's interactive segmenter encodes selected pixels as category value 0.
        const mask = Uint8Array.from(category.getAsUint8Array(), (value) => Number(value !== 0));
        let foregroundCount = 0;
        for (const selected of mask) foregroundCount += 1 - selected;
        const x = Math.min(maskWidth - 1, Math.floor(point.x * maskWidth));
        const y = Math.min(maskHeight - 1, Math.floor(point.y * maskHeight));
        if (mask[y * maskWidth + x] || foregroundCount < mask.length * 0.015 ||
            foregroundCount > mask.length * 0.9) return null;
        return { mask, maskWidth, maskHeight, foregroundCount };
    } finally {
        result.close();
    }
}

export async function detectIllustrationSubject(photo, point) {
    if (!(point.x >= 0 && point.y >= 0 && point.x < 1 && point.y < 1)) return null;
    const segmenter = await getSubjectSegmenter();
    if (photo !== state.sourceCanvasSafe) return null;
    return removeSubjectSpecks(subjectAt(segmenter, photo, point));
}

function removeSubjectSpecks(region) {
    if (!region) return null;
    const { mask, maskWidth: width, maskHeight: height } = region;
    const visited = new Uint8Array(mask.length);
    const queue = new Int32Array(mask.length);
    const minimumSize = Math.max(8, Math.round(mask.length * 0.00025));
    for (let i = 0; i < mask.length; i++) {
        if (mask[i] || visited[i]) continue;
        let end = 0;
        function visit(index) {
            if (mask[index] || visited[index]) return;
            visited[index] = 1;
            queue[end++] = index;
        }
        visit(i);
        for (let start = 0; start < end; start++) {
            const index = queue[start];
            const x = index % width;
            const y = Math.floor(index / width);
            for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
                for (let column = Math.max(0, x - 1); column <= Math.min(width - 1, x + 1); column++) {
                    visit(row * width + column);
                }
            }
        }
        if (end < minimumSize) {
            for (let index = 0; index < end; index++) mask[queue[index]] = 1;
        }
    }
    return region;
}

function extendsSubject(base, candidate) {
    if (!candidate || base.maskWidth !== candidate.maskWidth || base.maskHeight !== candidate.maskHeight ||
        candidate.foregroundCount > base.foregroundCount * 1.42 ||
        candidate.foregroundCount <= base.foregroundCount) return false;
    let overlap = 0;
    for (let i = 0; i < base.mask.length; i++) overlap += Number(!base.mask[i] && !candidate.mask[i]);
    return overlap >= base.foregroundCount * 0.86;
}

async function detectAutomaticSubject(photo) {
    const segmenter = await getSubjectSegmenter();
    // Let the interface paint before each pass through the synchronous browser model.
    const nextPass = () => new Promise((resolve) => setTimeout(resolve, 0));
    let base;
    let best;
    for (const point of automaticSeeds) {
        await nextPass();
        if (photo !== state.sourceCanvasSafe || getEditedRegion('background')) return null;
        const candidate = subjectAt(segmenter, photo, point);
        if (!base) base = best = candidate;
        else if (extendsSubject(base, candidate) && candidate.foregroundCount > best.foregroundCount) best = candidate;
    }
    // A tiny automatic selection can be a detail of a character. Leave it for an explicit click.
    return best && best.foregroundCount >= best.mask.length * 0.08 ? removeSubjectSpecks(best) : null;
}

function coversImageBorder(region) {
    if (!region) return false;
    const { mask, maskWidth: width, maskHeight: height } = region;
    let count = 0;
    for (let x = 0; x < width; x++) count += mask[x] + mask[(height - 1) * width + x];
    for (let y = 1; y < height - 1; y++) count += mask[y * width] + mask[y * width + width - 1];
    return count >= (2 * width + 2 * height - 4) * 0.65;
}

// A null return keeps the synchronous path for portraits, flat backgrounds and cached results.
export function prepareIllustrationBackground() {
    const photo = state.sourceCanvasSafe;
    if (!canSelectIllustrationSubject() || getEditedRegion('background') || coversImageBorder(getEdgeRegion())) return null;
    const previous = subjectRegions.get(photo);
    if (previous) return previous.pending;
    const entry = { region: null, pending: null };
    subjectRegions.set(photo, entry);
    entry.pending = detectAutomaticSubject(photo).then((region) => {
        entry.region = region;
        entry.pending = null;
        return region;
    }).catch((error) => {
        subjectRegions.delete(photo);
        console.warn('일러스트 배경 분리 실패', error);
        return null;
    });
    return entry.pending;
}

function colorDistanceSq(pixels, offset, color) {
    return (pixels[offset] - color[0]) ** 2 + (pixels[offset + 1] - color[1]) ** 2 +
        (pixels[offset + 2] - color[2]) ** 2;
}

export function detectEdgeBackground(photo) {
    const factor = Math.min(1, MAX_MASK_SIDE / Math.max(photo.width, photo.height));
    const width = Math.max(1, Math.round(photo.width * factor));
    const height = Math.max(1, Math.round(photo.height * factor));
    const shortSide = Math.min(width, height);
    if (shortSide < 8) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(photo, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;

    // Ignore very thin frames when choosing a background color.
    const inset = Math.max(1, Math.min(4, Math.floor(shortSide * 0.008)));
    const right = width - 1 - inset;
    const bottom = height - 1 - inset;
    const edges = [];
    for (let x = inset; x <= right; x++) edges.push(inset * width + x, bottom * width + x);
    for (let y = inset + 1; y < bottom; y++) edges.push(y * width + inset, y * width + right);
    const opaqueEdges = edges.filter((i) => pixels[i * 4 + 3] >= 128);
    if (opaqueEdges.length < edges.length * 0.8) return null;

    const medianIndex = Math.floor(opaqueEdges.length / 2);
    const color = [0, 1, 2].map((channel) => opaqueEdges
        .map((i) => pixels[i * 4 + channel]).sort((a, b) => a - b)[medianIndex]);
    const distances = opaqueEdges.map((i) => colorDistanceSq(pixels, i * 4, color))
        .filter((distance) => distance <= EDGE_COLOR_DISTANCE ** 2).sort((a, b) => a - b);
    if (distances.length < opaqueEdges.length * 0.60) return null;

    const typicalDistance = Math.sqrt(distances[Math.floor((distances.length - 1) * 0.85)]);
    const limit = Math.min(EDGE_COLOR_DISTANCE, Math.max(24, typicalDistance + 14)) ** 2;
    const mask = new Uint8Array(width * height);
    const queue = new Int32Array(mask.length);
    let end = 0;
    function visit(i) {
        if (mask[i] || colorDistanceSq(pixels, i * 4, color) > limit) return;
        mask[i] = 1;
        queue[end++] = i;
    }

    for (const i of opaqueEdges) visit(i);
    // Only remove pixels connected to the image border, even if the subject has the same color inside.
    for (let start = 0; start < end; start++) {
        const i = queue[start];
        const x = i % width;
        if (x > 0) visit(i - 1);
        if (x < width - 1) visit(i + 1);
        if (i >= width) visit(i - width);
        if (i < mask.length - width) visit(i + width);
    }

    if (end < mask.length * 0.05 || end > mask.length * 0.95) return null;
    for (let y = 0; y < height; y++) {
        const innerY = Math.min(bottom, Math.max(inset, y));
        for (let x = 0; x < width; x++) {
            const innerX = Math.min(right, Math.max(inset, x));
            if (innerX !== x || innerY !== y) mask[y * width + x] = mask[innerY * width + innerX];
        }
    }
    return { mask, maskWidth: width, maskHeight: height };
}
