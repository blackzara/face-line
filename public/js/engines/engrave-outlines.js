import { state } from '../core/state.js';
import { LM_POLYGONS } from '../config/parts-config.js';
import { getCachedFgMask, getCachedPartMask } from './mask-engine.js';
import { getEditedForegroundMask } from './region-edits.js';
import { traceMaskContourPoints } from './photo-vector.js';

const { faceOval, eyesL, eyesR, mouth, nose } = LM_POLYGONS;
const landmarkLines = {
    face: { rings: [faceOval.slice(faceOval.indexOf(454), faceOval.indexOf(234) + 1)], closed: false },
    eyes: { rings: [eyesL, eyesR], closed: true },
    mouth: { rings: [mouth], closed: true },
    nose: { rings: [nose.slice(nose.indexOf(209), nose.indexOf(429) + 1)], closed: false }
};

let cache;

function signedArea(points) {
    return points.reduce((area, point, i) => {
        const next = points[(i + 1) % points.length];
        return area + point.x * next.y - next.x * point.y;
    }, 0) / 2;
}

function toOutlinePixels(points, closed, width, height, allowedAt, inset = 0) {
    const pixels = [];
    const segments = closed ? points.length : points.length - 1;
    for (let i = 0; i < segments; i++) {
        const start = points[i], end = points[(i + 1) % points.length];
        const dx = end.x - start.x, dy = end.y - start.y;
        const length = Math.hypot(dx, dy);
        if (!length) continue;
        const steps = Math.ceil(length * 2);
        for (let j = 0; j < steps; j++) {
            const t = (j + 0.5) / steps;
            const x = Math.floor(start.x + dx * t - dy * inset / length);
            const y = Math.floor(start.y + dy * t + dx * inset / length);
            const index = y * width + x;
            const allowed = x >= 0 && x < width && y >= 0 && y < height && allowedAt(x, y, index);
            const pixel = allowed ? index : -1;
            if (pixel !== pixels.at(-1)) pixels.push(pixel);
        }
    }
    if (closed && pixels[0] === pixels.at(-1)) pixels.pop();
    return { pixels, closed };
}

export function getEngraveOutlines(part, width, height) {
    const { sourceCanvasSafe: source, detectedFaces: faces, segMaskRaw } = state;
    if (!source) return [];
    const silhouette = part === 'all' || part === 'ears';
    if (part === 'ears' && !faces?.length) return [];
    const foreground = silhouette ? getEditedForegroundMask(width, height) ??
        (segMaskRaw ? getCachedFgMask(width, height) : null) : null;
    const angle = (state.photoPartConfigs.all.angle || 0) * Math.PI / 180;
    const key = `${width}:${height}:${angle}`;
    if (cache?.key !== key || cache.source !== source || cache.faces !== faces) {
        cache = { key, source, faces, foreground: null, paths: new Map(), silhouette: [] };
    }
    if (silhouette && foreground !== cache.foreground) {
        cache.foreground = foreground;
        // 시계 방향 외곽만 사용해 배경 속 구멍이나 분할 잡음을 따라 그리지 않는다.
        const minArea = Math.max(8, width * height * 0.0005);
        cache.silhouette = foreground ? traceMaskContourPoints(foreground, width, height, 128)
            .filter((points) => signedArea(points) >= minArea) : [];
        cache.paths.delete('all');
        cache.paths.delete('ears');
    }
    if (cache.paths.has(part)) return cache.paths.get(part);

    const cos = Math.cos(angle), sin = Math.sin(angle);
    const toCanvas = ({ x, y }) => {
        const dx = (x - 0.5) * source.width, dy = (y - 0.5) * source.height;
        return { x: width / 2 + dx * cos - dy * sin, y: height / 2 + dx * sin + dy * cos };
    };
    let paths;
    if (silhouette) {
        const ears = part === 'ears' ? getCachedPartMask('ears', width, height) : null;
        const allowedAt = (x, y, index) => {
            if (foreground[index] < 128 || (ears && ears[index] < 96)) return false;
            // 사진 가장자리에서 잘린 인물은 사진 테두리를 따라 그리지 않는다.
            const dx = x + 0.5 - width / 2, dy = y + 0.5 - height / 2;
            const sx = dx * cos + dy * sin, sy = -dx * sin + dy * cos;
            return Math.abs(sx) < source.width / 2 - 1 && Math.abs(sy) < source.height / 2 - 1;
        };
        paths = cache.silhouette.map((points) => toOutlinePixels(points, true, width, height, allowedAt, 0.75));
    } else {
        const { rings, closed } = landmarkLines[part];
        paths = (faces ?? []).flatMap((face) => rings.map((ring) =>
            toOutlinePixels(ring.map((index) => toCanvas(face[index])), closed, width, height, () => true)));
    }
    cache.paths.set(part, paths);
    return paths;
}

export function engraveOutlinePath(outlines, width, excluded) {
    let d = '';
    for (const { pixels, closed } of outlines) {
        let drawing = false;
        let canClose = closed;
        for (const pixel of pixels) {
            if (pixel < 0 || excluded?.[pixel] >= 128) {
                drawing = canClose = false;
                continue;
            }
            d += `${drawing ? 'L' : 'M'}${pixel % width + 0.5} ${Math.floor(pixel / width) + 0.5}`;
            drawing = true;
        }
        if (canClose && drawing) d += 'Z';
    }
    return d;
}

function nearestInk(ink, index, width, height, radius) {
    const x = index % width, y = Math.floor(index / width);
    let nearest = -1;
    let distance = radius + 1;
    for (let yy = Math.max(0, y - radius); yy <= Math.min(height - 1, y + radius); yy++) {
        const reach = radius - Math.abs(yy - y);
        for (let xx = Math.max(0, x - reach); xx <= Math.min(width - 1, x + reach); xx++) {
            const next = yy * width + xx;
            const delta = Math.abs(xx - x) + Math.abs(yy - y);
            if (ink[next] === 0 && delta < distance) {
                nearest = next;
                distance = delta;
            }
        }
    }
    return nearest;
}

function fillGap(ink, gray, gap, amount, gapSize, leftInk, rightInk) {
    const start = leftInk && rightInk ? 0.45 * Math.min(1, gap.length / gapSize) : leftInk || rightInk ? 0.35 : 0.6;
    if (amount <= start) return;
    const length = Math.ceil(gap.length * (amount - start) / (1 - start));
    let first;
    if (leftInk && rightInk) {
        const left = Math.ceil(length / 2);
        for (let i = 0; i < left; i++) ink[gap[i]] = 0;
        for (let i = gap.length - length + left; i < gap.length; i++) ink[gap[i]] = 0;
        return;
    }
    if (leftInk || rightInk) first = leftInk ? 0 : gap.length - length;
    else {
        let anchor = Math.floor(gap.length / 2);
        for (let i = 0; i < gap.length; i++) {
            if (gray[gap[i]] < gray[gap[anchor]]) anchor = i;
        }
        first = Math.max(0, Math.min(gap.length - length, anchor - Math.floor(length / 2)));
    }
    for (let i = first; i < first + length; i++) ink[gap[i]] = 0;
}

function joinToInk(ink, existing, index, width, height, radius, allowed) {
    if (ink[index] !== 0) return;
    const neighbor = nearestInk(existing, index, width, height, radius + 2);
    if (neighbor < 0) return;
    const x = index % width, y = Math.floor(index / width);
    const dx = neighbor % width - x, dy = Math.floor(neighbor / width) - y;
    const length = Math.max(Math.abs(dx), Math.abs(dy));
    const between = [];
    for (let i = 1; i < length; i++) {
        const pixel = Math.round(y + dy * i / length) * width + Math.round(x + dx * i / length);
        if (!allowed(pixel)) return;
        between.push(pixel);
    }
    for (const pixel of between) ink[pixel] = 0;
}

function reinforceStroke(ink, index, width, height, radius, allowed) {
    const x = index % width, y = Math.floor(index / width);
    for (let yy = Math.max(0, y - radius); yy <= Math.min(height - 1, y + radius); yy++) {
        const reach = Math.floor(Math.sqrt(radius ** 2 - (yy - y) ** 2));
        for (let xx = Math.max(0, x - reach); xx <= Math.min(width - 1, x + reach); xx++) {
            const pixel = yy * width + xx;
            if (allowed(pixel)) ink[pixel] = 0;
        }
    }
}

export function applyEngraveOutlines(ink, gray, width, height, outlines, amount, {
    excluded, sourcePixels, erased = state.engraveErased, reinforce = false
}) {
    if (!outlines.length) return;
    const existing = ink.slice();
    const scale = Math.min(width, height);
    const radius = Math.max(1, Math.round(scale * 0.003));
    const growth = reinforce ? Math.round(Math.max(1, scale * 0.0035) * amount) : 0;
    const gapSize = Math.max(8, Math.round(scale * 0.06));
    const allowed = (pixel) => pixel >= 0 && !erased?.[pixel] && !(excluded?.[pixel] >= 128) &&
        (!sourcePixels || sourcePixels[pixel * 4 + 3] >= 96);
    for (const { pixels, closed } of outlines) {
        const anchors = pixels.map((pixel) => allowed(pixel) ? nearestInk(existing, pixel, width, height, radius) : null);
        const flags = anchors.map((anchor) => anchor === null ? -1 : Number(anchor >= 0));
        const start = closed ? Math.max(0, flags.findIndex((flag) => flag !== 0)) : 0;
        let leftInk = closed && flags[start] === 1;
        let gap = [];
        for (let j = 0; j <= pixels.length; j++) {
            const i = (start + j) % pixels.length;
            const flag = j === pixels.length && !closed ? -1 : flags[i];
            if (flag === 0 && j < pixels.length) {
                gap.push(pixels[i]);
                continue;
            }
            if (gap.length) {
                fillGap(ink, gray, gap, amount, gapSize, leftInk, flag === 1);
                if (leftInk) joinToInk(ink, existing, gap[0], width, height, radius, allowed);
                if (flag === 1) joinToInk(ink, existing, gap.at(-1), width, height, radius, allowed);
            }
            gap = [];
            leftInk = flag === 1;
        }
        if (!growth) continue;
        const reinforced = new Set();
        for (let i = 0; i < pixels.length; i++) {
            if (anchors[i] === null) continue;
            const index = anchors[i] >= 0 ? anchors[i] : pixels[i];
            if (ink[index] === 0 && allowed(index)) reinforced.add(index);
        }
        for (const index of reinforced) reinforceStroke(ink, index, width, height, growth, allowed);
    }
}

export function normalizeEngraveOutlineWidth(ink, width, height, outlines, targetWidth, excluded, sourcePixels, erased = state.engraveErased) {
    if (targetWidth < 1) return;
    const scale = Math.min(width, height);
    const search = Math.max(3, Math.round(scale * 0.013));
    const limit = search + Math.max(targetWidth * 2, Math.round(scale * 0.022));
    const clear = new Set();
    const paint = new Set();
    const allowed = (pixel) => pixel >= 0 && !erased?.[pixel] && !(excluded?.[pixel] >= 128) &&
        (!sourcePixels || sourcePixels[pixel * 4 + 3] >= 128);

    for (const { pixels } of outlines) {
        for (let i = 0; i < pixels.length; i++) {
            const pixel = pixels[i];
            if (!allowed(pixel)) continue;
            const before = pixels[Math.max(0, i - 4)];
            const after = pixels[Math.min(pixels.length - 1, i + 4)];
            const start = before >= 0 ? before : pixel;
            const end = after >= 0 ? after : pixel;
            const dx = end % width - start % width;
            const dy = Math.floor(end / width) - Math.floor(start / width);
            const step = Math.max(Math.abs(dx), Math.abs(dy));
            if (!step) continue;
            const x = pixel % width, y = Math.floor(pixel / width);
            const sample = (offset) => {
                const xx = Math.round(x - dy * offset / step);
                const yy = Math.round(y + dx * offset / step);
                const index = yy * width + xx;
                return xx >= 0 && xx < width && yy >= 0 && yy < height && allowed(index) ? index : -1;
            };

            // Measure the existing stroke across the guide's normal and keep its center in place.
            let low = 0, high = 0;
            while (low > -search && sample(low - 1) >= 0) low--;
            while (high < search && sample(high + 1) >= 0) high++;
            let anchor = null;
            for (let offset = low; offset <= high; offset++) {
                if (ink[sample(offset)] === 0 && (anchor === null || Math.abs(offset) < Math.abs(anchor))) anchor = offset;
            }
            if (anchor === null) continue;
            let first = anchor, last = anchor;
            while (first > -limit && ink[sample(first - 1)] === 0) first--;
            while (last < limit && ink[sample(last + 1)] === 0) last++;
            if (ink[sample(first - 1)] !== 255 || ink[sample(last + 1)] !== 255) continue;

            const samples = Math.max(1, Math.round(targetWidth * step / Math.hypot(dx, dy)));
            const from = Math.floor((first + last - samples + 1) / 2);
            const to = from + samples - 1;
            const replacement = [];
            for (let offset = from; offset <= to; offset++) {
                const index = sample(offset);
                if (index < 0 || ((offset < first || offset > last) && ink[index] === 0)) break;
                replacement.push(index);
            }
            if (replacement.length !== samples) continue;
            for (let offset = first; offset <= last; offset++) clear.add(sample(offset));
            for (const index of replacement) paint.add(index);
        }
    }

    for (const index of clear) ink[index] = 255;
    for (const index of paint) ink[index] = 0;
}
