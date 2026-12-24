import { state } from '../core/state.js';
import { LM_POLYGONS } from '../config/parts-config.js';

let cachedPolyMasks = {};

/**
 * 고속 O(1) 슬라이딩 윈도우 박스 블러
 */
export function boxBlurGray(src, w, h, radius) {
    const r = Math.max(1, Math.round(radius));
    const tmp = new Float32Array(w * h);
    const dst = new Uint8ClampedArray(w * h);
    const invWin = 1 / (r * 2 + 1);

    for (let y = 0; y < h; y++) {
        const row = y * w;
        let sum = 0;
        for (let i = -r; i <= r; i++) {
            sum += src[row + (i < 0 ? 0 : (i >= w ? w - 1 : i))];
        }
        for (let x = 0; x < w; x++) {
            tmp[row + x] = sum * invWin;
            const addIdx = x + r + 1 < w ? x + r + 1 : w - 1;
            const subIdx = x - r > 0 ? x - r : 0;
            sum += src[row + addIdx] - src[row + subIdx];
        }
    }

    for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let i = -r; i <= r; i++) {
            sum += tmp[(i < 0 ? 0 : (i >= h ? h - 1 : i)) * w + x];
        }
        for (let y = 0; y < h; y++) {
            dst[y * w + x] = (sum * invWin + 0.5) | 0;
            const addY = y + r + 1 < h ? y + r + 1 : h - 1;
            const subY = y - r > 0 ? y - r : 0;
            sum += tmp[addY * w + x] - tmp[subY * w + x];
        }
    }
    return dst;
}

/**
 * 원본 이미지 좌표(origW, origH)를 확장·회전된 캔버스(w, h)에 정확히 매핑
 */
export function applyCanvasRotation(ctx, w, h) {
    const origW = state.sourceCanvasSafe ? state.sourceCanvasSafe.width : w;
    const origH = state.sourceCanvasSafe ? state.sourceCanvasSafe.height : h;
    const angle = (state.photoPartConfigs && state.photoPartConfigs.all) ? (state.photoPartConfigs.all.angle || 0) : 0;

    ctx.translate(w / 2, h / 2);
    if (angle !== 0) {
        ctx.rotate((angle * Math.PI) / 180);
    }
    ctx.translate(-origW / 2, -origH / 2);
}

function buildForegroundMask(w, h) {
    const origW = state.sourceCanvasSafe ? state.sourceCanvasSafe.width : w;
    const origH = state.sourceCanvasSafe ? state.sourceCanvasSafe.height : h;
    const mCvs = document.createElement('canvas');
    mCvs.width = w;
    mCvs.height = h;
    const ctx = mCvs.getContext('2d');

    ctx.save();
    applyCanvasRotation(ctx, w, h);

    if (state.segMaskRaw && state.segMaskW > 0 && state.segMaskH > 0) {
        const tmp = document.createElement('canvas');
        tmp.width = state.segMaskW;
        tmp.height = state.segMaskH;
        const tCtx = tmp.getContext('2d');
        const imgData = tCtx.createImageData(state.segMaskW, state.segMaskH);
        for (let i = 0; i < state.segMaskRaw.length; i++) {
            if (state.segMaskRaw[i] !== 0) {
                const idx = i * 4;
                imgData.data[idx] = 255;
                imgData.data[idx + 1] = 255;
                imgData.data[idx + 2] = 255;
                imgData.data[idx + 3] = 255;
            }
        }
        tCtx.putImageData(imgData, 0, 0);
        ctx.drawImage(tmp, 0, 0, origW, origH);
    } else if (state.detectedFaces) {
        ctx.fillStyle = '#ffffff';
        state.detectedFaces.forEach((lm) => {
            const p234 = lm.at(234), p454 = lm.at(454), p10 = lm.at(10), p152 = lm.at(152);
            ctx.beginPath();
            ctx.ellipse(
                ((p234.x + p454.x) * 0.5) * origW,
                ((p10.y + p152.y) * 0.5) * origH,
                Math.max(15, Math.hypot((p454.x - p234.x) * origW, (p454.y - p234.y) * origH) * 0.85),
                Math.max(15, Math.hypot((p152.x - p10.x) * origW, (p152.y - p10.y) * origH) * 0.95),
                0, 0, Math.PI * 2
            );
            ctx.fill();
        });
    } else {
        ctx.restore();
        const full = new Uint8ClampedArray(w * h);
        full.fill(255);
        return full;
    }

    ctx.restore();

    const rawAlpha = new Uint8ClampedArray(w * h);
    const d = ctx.getImageData(0, 0, w, h).data;
    for (let i = 0; i < w * h; i++) rawAlpha[i] = d[i * 4 + 3];
    return boxBlurGray(rawAlpha, w, h, Math.max(2, Math.round(origW * 0.005)));
}

function buildHairMask(w, h) {
    const origW = state.sourceCanvasSafe ? state.sourceCanvasSafe.width : w;
    const origH = state.sourceCanvasSafe ? state.sourceCanvasSafe.height : h;
    const mCvs = document.createElement('canvas');
    mCvs.width = w;
    mCvs.height = h;
    const ctx = mCvs.getContext('2d');

    ctx.save();
    applyCanvasRotation(ctx, w, h);

    if (state.segMaskRaw && state.segMaskW > 0 && state.segMaskH > 0) {
        const tmp = document.createElement('canvas');
        tmp.width = state.segMaskW;
        tmp.height = state.segMaskH;
        const tCtx = tmp.getContext('2d');
        const imgData = tCtx.createImageData(state.segMaskW, state.segMaskH);
        for (let i = 0; i < state.segMaskRaw.length; i++) {
            if (state.segMaskRaw[i] === 1) {
                const idx = i * 4;
                imgData.data[idx] = 255;
                imgData.data[idx + 1] = 255;
                imgData.data[idx + 2] = 255;
                imgData.data[idx + 3] = 255;
            }
        }
        tCtx.putImageData(imgData, 0, 0);
        ctx.drawImage(tmp, 0, 0, origW, origH);
    } else if (state.detectedFaces) {
        ctx.fillStyle = '#ffffff';
        state.detectedFaces.forEach((lm) => {
            const p234 = lm.at(234), p454 = lm.at(454), p10 = lm.at(10), p152 = lm.at(152);
            const rx = Math.hypot((p454.x - p234.x) * origW, (p454.y - p234.y) * origH) * 0.65;
            const ry = Math.hypot((p152.x - p10.x) * origW, (p152.y - p10.y) * origH) * 0.45;
            ctx.beginPath();
            ctx.ellipse(((p234.x + p454.x) * 0.5) * origW, p10.y * origH - ry * 0.25, Math.max(10, rx), Math.max(10, ry), 0, Math.PI, Math.PI * 2);
            ctx.fill();
        });
    }

    ctx.restore();

    const rawAlpha = new Uint8ClampedArray(w * h);
    const d = ctx.getImageData(0, 0, w, h).data;
    for (let i = 0; i < w * h; i++) rawAlpha[i] = d[i * 4 + 3];
    return boxBlurGray(rawAlpha, w, h, Math.max(4, Math.round(origW * 0.01)));
}

function buildSinglePartMask(part, w, h) {
    if (part === 'hair') return buildHairMask(w, h);
    if (!state.detectedFaces || !state.detectedFaces.length) return new Uint8ClampedArray(w * h);

    const origW = state.sourceCanvasSafe ? state.sourceCanvasSafe.width : w;
    const origH = state.sourceCanvasSafe ? state.sourceCanvasSafe.height : h;
    const mCvs = document.createElement('canvas');
    mCvs.width = w;
    mCvs.height = h;
    const ctx = mCvs.getContext('2d');
    ctx.fillStyle = '#ffffff';

    ctx.save();
    applyCanvasRotation(ctx, w, h);

    const drawPoly = (lm, indices) => {
        ctx.beginPath();
        indices.forEach((idx, i) => {
            const pt = lm.at(idx);
            i === 0 ? ctx.moveTo(pt.x * origW, pt.y * origH) : ctx.lineTo(pt.x * origW, pt.y * origH);
        });
        ctx.closePath();
        ctx.fill();
    };

    const drawCircle = (cx, cy, rx, ry, rot) => {
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(4, rx), Math.max(4, ry), rot, 0, Math.PI * 2);
        ctx.fill();
    };

    state.detectedFaces.forEach((lm) => {
        const p234 = lm.at(234), p454 = lm.at(454), p10 = lm.at(10), p152 = lm.at(152);
        const faceW = Math.hypot((p454.x - p234.x) * origW, (p454.y - p234.y) * origH);
        const faceH = Math.hypot((p152.x - p10.x) * origW, (p152.y - p10.y) * origH);
        const angle = Math.atan2((p454.y - p234.y) * origH, (p454.x - p234.x) * origW);

        if (part === 'eyebrows') {
            drawPoly(lm, LM_POLYGONS.eyebrowsL);
            drawPoly(lm, LM_POLYGONS.eyebrowsR);
        } else if (part === 'eyes') {
            drawPoly(lm, LM_POLYGONS.eyesL);
            drawPoly(lm, LM_POLYGONS.eyesR);
        } else if (part === 'nose') {
            drawPoly(lm, LM_POLYGONS.nose);
        } else if (part === 'mouth') {
            drawPoly(lm, LM_POLYGONS.mouth);
            drawPoly(lm, LM_POLYGONS.mouthCornerL);
            drawPoly(lm, LM_POLYGONS.mouthCornerR);
        } else if (part === 'ears') {
            const erx = faceW * 0.12, ery = faceH * 0.20;
            drawCircle(p234.x * origW - Math.cos(angle) * erx * 0.7, p234.y * origH - Math.sin(angle) * erx * 0.7 + faceH * 0.04, erx, ery, angle);
            drawCircle(p454.x * origW + Math.cos(angle) * erx * 0.7, p454.y * origH + Math.sin(angle) * erx * 0.7 + faceH * 0.04, erx, ery, angle);
        } else if (part === 'cheeks') {
            drawPoly(lm, LM_POLYGONS.cheeksL);
            drawPoly(lm, LM_POLYGONS.cheeksR);
        } else if (part === 'chin') {
            drawPoly(lm, LM_POLYGONS.chin);
        } else if (part === 'neck') {
            const p172 = lm.at(172), p397 = lm.at(397);
            const dx = -Math.sin(angle), dy = Math.cos(angle);
            const nl = faceH * 0.75;
            const sx = Math.cos(angle) * faceW * 0.12, sy = Math.sin(angle) * faceW * 0.12;
            ctx.beginPath();
            ctx.moveTo(p172.x * origW + dx * faceH * 0.05, p172.y * origH + dy * faceH * 0.05);
            ctx.lineTo(p152.x * origW + dx * faceH * 0.03, p152.y * origH + dy * faceH * 0.03);
            ctx.lineTo(p397.x * origW + dx * faceH * 0.05, p397.y * origH + dy * faceH * 0.05);
            ctx.lineTo(p397.x * origW + dx * (faceH * 0.05 + nl) + sx, p397.y * origH + dy * (faceH * 0.05 + nl) + sy);
            ctx.lineTo(p172.x * origW + dx * (faceH * 0.05 + nl) - sx, p172.y * origH + dy * (faceH * 0.05 + nl) - sy);
            ctx.closePath();
            ctx.fill();
        } else if (part === 'forehead') {
            drawPoly(lm, LM_POLYGONS.forehead);
        }
    });

    ctx.restore();

    const isFine = ['eyebrows', 'eyes'].includes(part);
    const radius = isFine ? Math.max(3, Math.round(origW * 0.007)) : Math.max(5, Math.round(origW * 0.015));
    const rawAlpha = new Uint8ClampedArray(w * h);
    const d = ctx.getImageData(0, 0, w, h).data;
    for (let i = 0; i < w * h; i++) rawAlpha[i] = d[i * 4 + 3];
    return boxBlurGray(rawAlpha, w, h, radius);
}

function ensureMaskCacheKey(w, h) {
    const angle = (state.photoPartConfigs && state.photoPartConfigs.all) ? (state.photoPartConfigs.all.angle || 0) : 0;
    const key = `${w}x${h}_${angle}_${state.detectedFaces ? state.detectedFaces.length : 0}_${state.segMaskW}`;
    if (state.cachedMaskKey !== key) {
        state.cachedPartMasks = {};
        state.cachedFgMask = null;
        cachedPolyMasks = {};
        state.cachedMaskKey = key;
    }
}

export function getCachedPartMask(part, w, h) {
    ensureMaskCacheKey(w, h);
    if (!state.cachedPartMasks[part]) {
        state.cachedPartMasks[part] = buildSinglePartMask(part, w, h);
    }
    return state.cachedPartMasks[part];
}

export function getCachedFgMask(w, h) {
    ensureMaskCacheKey(w, h);
    if (!state.cachedFgMask) {
        state.cachedFgMask = buildForegroundMask(w, h);
    }
    return state.cachedFgMask;
}

/**
 * 주름 등 커스텀 폴리곤 그룹 마스크 사전 캐싱 (슬라이더 조작 속도 대폭 향상)
 */
export function getCachedPolyGroupMask(cacheId, polys, w, h, blurRadius) {
    ensureMaskCacheKey(w, h);
    if (cachedPolyMasks[cacheId]) return cachedPolyMasks[cacheId];
    if (!state.detectedFaces || !state.detectedFaces.length) return new Uint8ClampedArray(w * h);

    const origW = state.sourceCanvasSafe ? state.sourceCanvasSafe.width : w;
    const origH = state.sourceCanvasSafe ? state.sourceCanvasSafe.height : h;
    const mCvs = document.createElement('canvas');
    mCvs.width = w;
    mCvs.height = h;
    const mCtx = mCvs.getContext('2d');
    mCtx.fillStyle = '#ffffff';

    mCtx.save();
    applyCanvasRotation(mCtx, w, h);

    state.detectedFaces.forEach((lm) => {
        polys.forEach((poly) => {
            mCtx.beginPath();
            poly.forEach((idx, k) => {
                const pt = lm.at(idx);
                k === 0 ? mCtx.moveTo(pt.x * origW, pt.y * origH) : mCtx.lineTo(pt.x * origW, pt.y * origH);
            });
            mCtx.closePath();
            mCtx.fill();
        });
    });

    mCtx.restore();

    const rawA = new Uint8ClampedArray(w * h);
    const md = mCtx.getImageData(0, 0, w, h).data;
    for (let i = 0; i < w * h; i++) rawA[i] = md[i * 4 + 3];
    cachedPolyMasks[cacheId] = boxBlurGray(rawA, w, h, blurRadius);
    return cachedPolyMasks[cacheId];
}

export function getMaskBounds(mask, w, h, pad) {
    let minX = w, maxX = -1, minY = h, maxY = -1;
    for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
            if (mask[row + x] > 0) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }
    if (maxX < minX || maxY < minY) return null;
    return {
        x0: Math.max(0, minX - pad),
        y0: Math.max(0, minY - pad),
        x1: Math.min(w - 1, maxX + pad),
        y1: Math.min(h - 1, maxY + pad)
    };
}
