import { state } from '../core/state.js';
import { LM_POLYGONS } from '../config/parts-config.js';
import { resizeControlMask } from './control-mask-size.js';

let cachedPolyMasks = {};
const FACE_SKIN_CATEGORY = 3;
const upperForeheadLandmarks = new Set(LM_POLYGONS.foreheadUpper);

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

    const columnSums = new Float64Array(w);
    for (let i = -r; i <= r; i++) {
        const row = Math.max(0, Math.min(h - 1, i)) * w;
        for (let x = 0; x < w; x++) columnSums[x] += tmp[row + x];
    }
    for (let y = 0; y < h; y++) {
        const row = y * w;
        const add = Math.min(h - 1, y + r + 1) * w;
        const subtract = Math.max(0, y - r) * w;
        for (let x = 0; x < w; x++) {
            dst[row + x] = (columnSums[x] * invWin + 0.5) | 0;
            columnSums[x] += tmp[add + x] - tmp[subtract + x];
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

function mapSkinCategory(w, h, category) {
    const { segMaskRaw, segMaskW, segMaskH, sourceCanvasSafe } = state;
    if (!segMaskRaw || !segMaskW || !segMaskH || !sourceCanvasSafe) {
        return null;
    }

    const skinSource = document.createElement('canvas');
    skinSource.width = segMaskW;
    skinSource.height = segMaskH;
    const sourceCtx = skinSource.getContext('2d');
    const skinPixels = sourceCtx.createImageData(segMaskW, segMaskH);
    for (let i = 0; i < segMaskRaw.length; i++) {
        if (segMaskRaw[i] === category) skinPixels.data[i * 4 + 3] = 255;
    }
    sourceCtx.putImageData(skinPixels, 0, 0);

    const mappedSkin = document.createElement('canvas');
    mappedSkin.width = w;
    mappedSkin.height = h;
    const mappedCtx = mappedSkin.getContext('2d');
    mappedCtx.imageSmoothingEnabled = false;
    applyCanvasRotation(mappedCtx, w, h);
    mappedCtx.drawImage(skinSource, 0, 0, sourceCanvasSafe.width, sourceCanvasSafe.height);

    return mappedCtx.getImageData(0, 0, w, h).data;
}

function limitMaskToSkinCategory(alpha, w, h, radius, category) {
    const mapped = mapSkinCategory(w, h, category);
    if (!mapped) return new Uint8ClampedArray(w * h);
    for (let i = 0; i < alpha.length; i++) {
        if (mapped[i * 4 + 3] < 128) alpha[i] = 0;
    }

    const softened = boxBlurGray(alpha, w, h, radius);
    // 흐림이 피부 밖으로 번지지 않도록 분할 경계를 다시 적용한다.
    for (let i = 0; i < softened.length; i++) {
        if (mapped[i * 4 + 3] < 128) softened[i] = 0;
    }
    return softened;
}

function drawLandmarkPolygon(ctx, landmarks, indices, width, height, extendForehead = false) {
    const top = landmarks[10], chin = landmarks[152];
    const upX = extendForehead ? (top.x - chin.x) * width * 0.35 : 0;
    const upY = extendForehead ? (top.y - chin.y) * height * 0.35 : 0;
    let started = false;
    const append = (x, y) => {
        if (started) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        started = true;
    };
    ctx.beginPath();
    indices.forEach((index, i) => {
        const x = landmarks[index].x * width, y = landmarks[index].y * height;
        if (!extendForehead || !upperForeheadLandmarks.has(index)) {
            append(x, y);
            return;
        }
        // Put the extended arc and its two side edges in the same fill to avoid an antialiasing seam.
        if (!upperForeheadLandmarks.has(indices.at(i - 1))) append(x, y);
        append(x + upX, y + upY);
        if (!upperForeheadLandmarks.has(indices[(i + 1) % indices.length])) append(x, y);
    });
    ctx.closePath();
    ctx.fill();
}

function buildFaceSkinMask(w, h) {
    const category = mapSkinCategory(w, h, FACE_SKIN_CATEGORY);
    const faces = state.detectedFaces;
    const alpha = new Uint8ClampedArray(w * h);
    if (!faces?.length) {
        if (category) {
            for (let i = 0; i < alpha.length; i++) alpha[i] = category[i * 4 + 3] >= 128 ? 255 : 0;
        }
        return alpha;
    }

    const { width, height } = state.sourceCanvasSafe;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    applyCanvasRotation(ctx, w, h);
    for (const face of faces) {
        drawLandmarkPolygon(ctx, face, LM_POLYGONS.faceOval, width, height, Boolean(category));
    }
    ctx.globalCompositeOperation = 'destination-out';

    const { eyebrowsL, eyebrowsR, eyesL, eyesR, mouth } = LM_POLYGONS;
    for (const face of faces) {
        for (const indices of [eyebrowsL, eyebrowsR, eyesL, eyesR, mouth]) {
            drawLandmarkPolygon(ctx, face, indices, width, height);
        }
    }
    const drawn = ctx.getImageData(0, 0, w, h).data;
    for (let i = 0; i < alpha.length; i++) {
        const offset = i * 4 + 3;
        alpha[i] = category && category[offset] < 128 ? 0 : drawn[offset];
    }
    return alpha;
}

function buildSinglePartMask(part, w, h) {
    if (part === 'hair') return buildHairMask(w, h);
    if (!state.detectedFaces || !state.detectedFaces.length) return new Uint8ClampedArray(w * h);

    const origW = state.sourceCanvasSafe ? state.sourceCanvasSafe.width : w;
    const origH = state.sourceCanvasSafe ? state.sourceCanvasSafe.height : h;
    const expandForehead = part === 'forehead' && state.segMaskRaw?.includes(FACE_SKIN_CATEGORY);
    const mCvs = document.createElement('canvas');
    mCvs.width = w;
    mCvs.height = h;
    const ctx = mCvs.getContext('2d');
    ctx.fillStyle = '#ffffff';

    ctx.save();
    applyCanvasRotation(ctx, w, h);

    const drawPoly = (lm, indices) => drawLandmarkPolygon(ctx, lm, indices, origW, origH);

    const drawCircle = (cx, cy, rx, ry, rot) => {
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(4, rx), Math.max(4, ry), rot, 0, Math.PI * 2);
        ctx.fill();
    };

    const drawJawlineBand = (lm, indices, faceW) => {
        const center = lm.at(1);
        const centerX = center.x * origW;
        const centerY = center.y * origH;
        const inset = Math.max(3, faceW * 0.045);
        const inner = indices.map((idx) => {
            const point = lm.at(idx);
            const x = point.x * origW;
            const y = point.y * origH;
            const dx = centerX - x;
            const dy = centerY - y;
            const distance = Math.hypot(dx, dy) || 1;
            return { x: x + (dx / distance) * inset, y: y + (dy / distance) * inset };
        });

        ctx.beginPath();
        indices.forEach((idx, i) => {
            const point = lm.at(idx);
            const x = point.x * origW;
            const y = point.y * origH;
            i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        });
        inner.reverse().forEach((point) => ctx.lineTo(point.x, point.y));
        ctx.closePath();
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
        } else if (part === 'chinJawline') {
            drawPoly(lm, LM_POLYGONS.chin);
            drawJawlineBand(lm, LM_POLYGONS.jawlineL, faceW);
            drawJawlineBand(lm, LM_POLYGONS.jawlineR, faceW);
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
            drawLandmarkPolygon(ctx, lm, LM_POLYGONS.forehead, origW, origH, expandForehead);
        }
    });

    ctx.restore();

    const isFine = ['eyebrows', 'eyes'].includes(part);
    const radius = isFine ? Math.max(3, Math.round(origW * 0.007)) : Math.max(5, Math.round(origW * 0.015));
    const rawAlpha = new Uint8ClampedArray(w * h);
    const d = ctx.getImageData(0, 0, w, h).data;
    for (let i = 0; i < w * h; i++) rawAlpha[i] = d[i * 4 + 3];
    if (part === 'neck') return limitMaskToSkinCategory(rawAlpha, w, h, radius, 2);
    if (expandForehead) return limitMaskToSkinCategory(rawAlpha, w, h, radius, FACE_SKIN_CATEGORY);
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

export function getCachedPartMask(part, w, h, tab) {
    ensureMaskCacheKey(w, h);
    if (part === 'face') {
        if (!state.cachedPartMasks.face) {
            const skin = buildFaceSkinMask(w, h);
            const radius = Math.max(2, Math.round((state.sourceCanvasSafe?.width ?? w) * 0.007));
            const softened = boxBlurGray(skin, w, h, radius);
            for (let i = 0; i < softened.length; i++) softened[i] = Math.min(softened[i], skin[i]);
            state.cachedPartMasks.face = softened;
            state.cachedPartMasks.faceSkinLimit = skin;
        }
        const { face, faceSkinLimit } = state.cachedPartMasks;
        return tab ? resizeControlMask(face, w, h, `${tab}:face`, faceSkinLimit) : face;
    }
    if (part === 'forehead' && tab === 'sketch') {
        const skin = getCachedPartMask('face', w, h);
        if (!state.cachedPartMasks.sketchForehead) {
            const radius = Math.max(3, Math.round((state.sourceCanvasSafe?.width ?? w) * 0.018));
            const area = boxBlurGray(getCachedPartMask('forehead', w, h), w, h, radius);
            const skinCoverage = boxBlurGray(skin, w, h, radius);
            state.cachedPartMasks.sketchForehead = area.map((value, i) => {
                const fade = Math.max(0, Math.min(1, (skinCoverage[i] - 128) / 92));
                return Math.min(skin[i], value * fade);
            });
        }
        return resizeControlMask(state.cachedPartMasks.sketchForehead, w, h, 'sketch:forehead', skin);
    }
    if (!state.cachedPartMasks[part]) {
        state.cachedPartMasks[part] = buildSinglePartMask(part, w, h);
    }
    const mask = state.cachedPartMasks[part];
    return tab ? resizeControlMask(mask, w, h, `${tab}:${part}`) : mask;
}

export function getCachedFgMask(w, h) {
    ensureMaskCacheKey(w, h);
    if (!state.cachedFgMask) {
        state.cachedFgMask = buildForegroundMask(w, h);
    }
    return state.cachedFgMask;
}

/**
 * 랜드마크 번호 목록 또는 얼굴별 픽셀 폴리곤 생성 함수에서 마스크를 만든다.
 */
export function getCachedPolyGroupMask(cacheId, polys, w, h, blurRadius, tab) {
    const mask = getPolyGroupMask(cacheId, polys, w, h, blurRadius);
    return tab ? resizeControlMask(mask, w, h, `${tab}:${cacheId}`) : mask;
}

function getPolyGroupMask(cacheId, polys, w, h, blurRadius) {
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
        const pixelPolygons = typeof polys === 'function' ? polys(lm, origW, origH) :
            polys.map((poly) => poly.map((idx) => ({ x: lm[idx].x * origW, y: lm[idx].y * origH })));
        pixelPolygons.forEach((poly) => {
            mCtx.beginPath();
            poly.forEach((pt, k) => {
                k === 0 ? mCtx.moveTo(pt.x, pt.y) : mCtx.lineTo(pt.x, pt.y);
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

export function getCachedUnderEyeMask(w, h) {
    const origW = state.sourceCanvasSafe ? state.sourceCanvasSafe.width : w;
    return getCachedPolyGroupMask('underEyeDc', [LM_POLYGONS.underEyeL, LM_POLYGONS.underEyeR], w, h,
        Math.max(5, Math.round(origW * 0.012)), 'photo');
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
