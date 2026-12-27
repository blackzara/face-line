import { state } from '../core/state.js';
import { composeVisibleAccessories, getPhotoWithoutAccessories, getVisibleAccessoryMask } from './face-accessory.js';
import { SUB_PARTS, LM_POLYGONS, getMarionettePolygons } from '../config/parts-config.js';
import { PHOTO_FILTERS } from '../config/sliders-config.js';
import { boxBlurGray, getCachedPartMask, getCachedPolyGroupMask, getCachedUnderEyeMask } from './mask-engine.js';
import { getControlMaskSize } from './control-mask-size.js';

/**
 * 회전 각도(deg)에 따라 이미지 모서리가 잘리지 않는 확장 캔버스 크기 계산
 */
export function getRotatedCanvasSize(origW, origH, angleDeg) {
    if (!angleDeg || angleDeg === 0) return { w: origW, h: origH, rad: 0 };
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    return {
        w: Math.ceil(origW * cos + origH * sin),
        h: Math.ceil(origW * sin + origH * cos),
        rad
    };
}

/**
 * 원본 좌표(origW, origH)를 회전·확장된 캔버스(w, h) 좌표로 변환
 */
function transformPointToRotatedCanvas(pt, origW, origH, w, h, cos, sin) {
    const x = pt.x * origW - origW / 2;
    const y = pt.y * origH - origH / 2;
    return {
        x: w / 2 + x * cos - y * sin,
        y: h / 2 + x * sin + y * cos
    };
}

function smoothStep(start, end, value) {
    const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
    return t * t * (3 - 2 * t);
}

function visitEyeCornerPixels(w, h, cos, sin, amount, visit) {
    const { width: origW, height: origH } = state.sourceCanvasSafe;
    const size = getControlMaskSize('photo:eyeCorner');
    for (const lm of state.detectedFaces) {
        for (const [inner, outer] of [[133, 33], [362, 263]]) {
            const { x: ix, y: iy } = transformPointToRotatedCanvas(lm[inner], origW, origH, w, h, cos, sin);
            const { x: ox, y: oy } = transformPointToRotatedCanvas(lm[outer], origW, origH, w, h, cos, sin);
            const dx = ox - ix, dy = oy - iy;
            const eyeW = Math.hypot(dx, dy);
            if (eyeW < 6) continue;

            const ux = dx / eyeW, uy = dy / eyeW;
            const upSign = lm[outer].x < lm[inner].x ? -1 : 1;
            const upX = uy * upSign, upY = -ux * upSign;
            const maxShift = (amount / 50) * eyeW * 0.10;
            const scale = Math.max(0.25, 1 + size / (eyeW * 0.5));
            const midX = ox - dx * 0.5 * scale, midY = oy - dy * 0.5 * scale;
            const radius = eyeW * 1.25 * scale;
            const x0 = Math.max(1, Math.floor(midX - radius));
            const x1 = Math.min(w - 2, Math.ceil(midX + radius));
            const y0 = Math.max(1, Math.floor(midY - radius));
            const y1 = Math.min(h - 2, Math.ceil(midY + radius));

            for (let y = y0; y <= y1; y++) {
                for (let x = x0; x <= x1; x++) {
                    const rx = x - ix, ry = y - iy;
                    const along = 1 + ((rx * ux + ry * uy) / eyeW - 1) / scale;
                    const alongWeight = smoothStep(0.18, 0.95, along) * (1 - smoothStep(1.25, 1.60, along));
                    if (alongWeight <= 0.001) continue;
                    const offset = maxShift * alongWeight * 0.5;
                    const across = Math.abs(rx * upX + ry * upY - offset) / (eyeW * scale);
                    const weight = alongWeight * (1 - smoothStep(0.23, 0.55, across));
                    if (weight > 0.001) visit(x, y, weight, upX, upY, maxShift);
                }
            }
        }
    }
}

function visitMouthCornerPixels(w, h, angle, tab, { mouthWidth = 0, smile = 0 }, visit, previewKey) {
    const { width: origW, height: origH } = state.sourceCanvasSafe;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const widthSize = getControlMaskSize(`${tab}:mouthWidth`);
    const heightSize = getControlMaskSize(`${tab}:smile`);
    const horizontalSize = mouthWidth || (!smile && previewKey === 'mouthWidth') ? widthSize : heightSize;
    const verticalSize = smile || (!mouthWidth && previewKey === 'smile') ? heightSize : widthSize;
    const widthStrength = Math.max(-1, Math.min(1, mouthWidth / 100));
    const heightStrength = Math.max(-1, Math.min(1, smile / 100));
    const combinedStrength = Math.max(1, Math.hypot(widthStrength, heightStrength));
    for (const face of state.detectedFaces) {
        const left = transformPointToRotatedCanvas(face[61], origW, origH, w, h, cos, sin);
        const right = transformPointToRotatedCanvas(face[291], origW, origH, w, h, cos, sin);
        const axisX = right.x - left.x, axisY = right.y - left.y;
        const span = Math.hypot(axisX, axisY);
        if (span < 8) continue;
        const ax = axisX / span, ay = axisY / span;
        const widthScale = Math.max(0.7, Math.min(1.3, 1 + horizontalSize / (span * 0.2)));
        const heightScale = Math.max(0.7, Math.min(1.3, 1 + verticalSize / (span * 0.2)));
        const insideReach = span * 0.10 * widthScale;
        const outsideReach = span * 0.16 * widthScale;
        const heightReach = span * 0.10 * heightScale;
        const shift = widthStrength / combinedStrength * Math.min(span * 0.045, insideReach * 0.39);
        const lift = heightStrength / combinedStrength * Math.min(span * 0.045, heightReach * 0.39);

        for (const [corner, side] of [[left, -1], [right, 1]]) {
            const dx = side * ax * shift + ay * lift;
            const dy = side * ay * shift - ax * lift;
            const cx = corner.x + dx, cy = corner.y + dy;
            // Anchor the warp boundary to the original corner so the lip body stays in place.
            const inner = insideReach + shift, outer = outsideReach - shift;
            const upper = heightReach - lift, lower = heightReach + lift;
            const radius = Math.max(inner, outer, upper, lower);
            for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(h - 1, Math.ceil(cy + radius)); y++) {
                for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(w - 1, Math.ceil(cx + radius)); x++) {
                    const rx = x - cx, ry = y - cy;
                    const along = side * (rx * ax + ry * ay);
                    const across = ry * ax - rx * ay;
                    const distance = Math.hypot(along / (along < 0 ? inner : outer), across / (across < 0 ? upper : lower));
                    const weight = 1 - smoothStep(0, 1, distance);
                    if (weight > 0.001) visit(x, y, weight, dx, dy);
                }
            }
        }
    }
}

export function warpMouthCorners(pixels, w, h, tab, mouth, channels, excluded) {
    if ((!mouth.mouthWidth && !mouth.smile) || !state.detectedFaces?.length) return;
    const source = pixels.slice();
    const angle = (state.photoPartConfigs.all.angle || 0) * Math.PI / 180;
    visitMouthCornerPixels(w, h, angle, tab, mouth, (x, y, weight, dx, dy) => {
        const index = y * w + x;
        if (excluded?.[index] >= 128) return;
        const sx = Math.max(0, Math.min(w - 1, x - dx * weight));
        const sy = Math.max(0, Math.min(h - 1, y - dy * weight));
        const left = Math.floor(sx), top = Math.floor(sy);
        const right = Math.min(left + 1, w - 1), bottom = Math.min(top + 1, h - 1);
        const tl = top * w + left, tr = top * w + right;
        const bl = bottom * w + left, br = bottom * w + right;
        if (excluded && (excluded[tl] >= 128 || excluded[tr] >= 128 || excluded[bl] >= 128 || excluded[br] >= 128)) return;

        const fx = sx - left, fy = sy - top;
        for (let channel = 0; channel < channels; channel++) {
            const upper = source[tl * channels + channel] * (1 - fx) + source[tr * channels + channel] * fx;
            const lower = source[bl * channels + channel] * (1 - fx) + source[br * channels + channel] * fx;
            pixels[index * channels + channel] = upper * (1 - fy) + lower * fy;
        }
    });
}

export function getPhotoWarpMask(key, w, h, tab = 'photo') {
    const mask = new Uint8ClampedArray(w * h);
    if (!state.detectedFaces?.length) return mask;
    const rad = (state.photoPartConfigs.all.angle || 0) * Math.PI / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const recordWeight = (x, y, weight) => {
        const i = y * w + x;
        mask[i] = Math.max(mask[i], Math.ceil(weight * 255));
    };
    if (key === 'smile' || key === 'mouthWidth') {
        const configs = tab === 'sketch' ? state.partConfigs :
            tab === 'engrave' ? state.engravePartConfigs : state.photoPartConfigs;
        visitMouthCornerPixels(w, h, rad, tab, configs.mouth, recordWeight, key);
    } else visitEyeCornerPixels(w, h, cos, sin, state.photoPartConfigs.eyes.eyeCorner, recordWeight);
    return mask;
}

function finishPhoto(canvas, sharpness) {
    if (sharpness <= 0) return composeVisibleAccessories(canvas);
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d');
    const image = ctx.getImageData(0, 0, width, height);
    const source = new Uint8ClampedArray(width * height);
    const strength = (sharpness / 100) * 1.2;
    for (let channel = 0; channel < 3; channel++) {
        for (let i = 0; i < source.length; i++) source[i] = image.data[i * 4 + channel];
        const blurred = boxBlurGray(source, width, height, 4);
        for (let i = 0; i < source.length; i++) {
            image.data[i * 4 + channel] = Math.round(source[i] + (source[i] - blurred[i]) * strength);
        }
    }
    ctx.putImageData(image, 0, 0);
    return composeVisibleAccessories(canvas);
}

export function buildFilteredSourceCanvas() {
    const origW = state.sourceCanvasSafe.width;
    const origH = state.sourceCanvasSafe.height;
    const allCfg = state.photoPartConfigs.all;
    const { w, h, rad } = getRotatedCanvasSize(origW, origH, allCfg.angle);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const outCvs = document.createElement('canvas');
    outCvs.width = w;
    outCvs.height = h;
    const ctx = outCvs.getContext('2d');

    const preset = PHOTO_FILTERS.find((f) => f.id === allCfg.filter);
    const presetCss = (preset && preset.css) ? (preset.css + ' ') : '';
    const wholePhotoFilter = `${presetCss}brightness(${allCfg.bright}%) contrast(${allCfg.contrast}%)`;

    ctx.save();
    ctx.filter = wholePhotoFilter;
    ctx.translate(w / 2, h / 2);
    if (rad !== 0) ctx.rotate(rad);
    ctx.drawImage(getPhotoWithoutAccessories(), -origW / 2, -origH / 2, origW, origH);
    ctx.restore();

    // 1. 입꼬리 높이와 너비를 같은 좌표계에서 적용한다.
    const mouth = state.photoPartConfigs.mouth;
    if (state.photoPartEnabled.mouth && (mouth.smile || mouth.mouthWidth) && state.detectedFaces?.length) {
        const image = ctx.getImageData(0, 0, w, h);
        warpMouthCorners(image.data, w, h, 'photo', mouth, 4, getVisibleAccessoryMask(w, h));
        ctx.putImageData(image, 0, 0);
    }

    // 2. 눈꼬리 내림/올림 쌍선형 보간 워핑 (회전·확장 캔버스 좌표 동기화)
    if (state.photoPartEnabled.eyes && state.photoPartConfigs.eyes.eyeCorner !== 0 && state.detectedFaces) {
        const srcData = ctx.getImageData(0, 0, w, h);
        const dstData = ctx.createImageData(w, h);
        dstData.data.set(srcData.data);

        visitEyeCornerPixels(w, h, cos, sin, state.photoPartConfigs.eyes.eyeCorner, (xx, yy, weight, upX, upY, maxShift) => {
            const shift = maxShift * weight;
            const sx = Math.min(w - 1, Math.max(0, xx - upX * shift));
            const sy = Math.min(h - 1, Math.max(0, yy - upY * shift));
            const left = Math.floor(sx), top = Math.floor(sy);
            const right = Math.min(left + 1, w - 1), bottom = Math.min(top + 1, h - 1);
            const fx = sx - left, fy = sy - top;
            const tl = (top * w + left) * 4, tr = (top * w + right) * 4;
            const bl = (bottom * w + left) * 4, br = (bottom * w + right) * 4;
            const dIdx = (yy * w + xx) * 4;

            for (let channel = 0; channel < 4; channel++) {
                const upper = srcData.data[tl + channel] * (1 - fx) + srcData.data[tr + channel] * fx;
                const lower = srcData.data[bl + channel] * (1 - fx) + srcData.data[br + channel] * fx;
                dstData.data[dIdx + channel] = upper * (1 - fy) + lower * fy;
            }
        });
        ctx.putImageData(dstData, 0, 0);
    }

    // 3. 부위별 색감/피부결 및 통합 주름 보정
    const activeSubParts = SUB_PARTS.filter((p) => {
        if (!state.photoPartEnabled[p]) return false;
        const c = state.photoPartConfigs[p];
        return c.smooth > 0 || c.blemish > 0 || c.neckWrinkle > 0 || c.toneup !== 0 || c.warmth !== 0 || c.blush > 0 || c.sharp > 0 || c.contrast !== 100 || c.bright !== 100 || c.shade !== 0 || c.tint > 0 || c.whiten > 0;
    });

    const hasWrinkleAdjustments =
        (state.photoPartEnabled.eyebrows && state.photoPartConfigs.eyebrows.glabellaWrinkle > 0) ||
        (state.photoPartEnabled.forehead && state.photoPartConfigs.forehead.foreheadWrinkle > 0) ||
        (state.photoPartEnabled.eyes && (state.photoPartConfigs.eyes.eyeWrinkle > 0 || state.photoPartConfigs.eyes.toneup !== 0)) ||
        (state.photoPartEnabled.nose && state.photoPartConfigs.nose.nasolabialSmooth > 0) ||
        (state.photoPartEnabled.mouth && state.photoPartConfigs.mouth.marionetteSmooth > 0);

    if (activeSubParts.length === 0 && !hasWrinkleAdjustments) return finishPhoto(outCvs, allCfg.sharp);

    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const totalPx = w * h;

    // 고속 O(1) JS 박스 블러로 R, G, B 3채널 블러 맵을 메모리 내에서 즉시 계산 (GPU 병목 제거)
    const rPlane = new Uint8ClampedArray(totalPx);
    const gPlane = new Uint8ClampedArray(totalPx);
    const bPlane = new Uint8ClampedArray(totalPx);
    for (let i = 0; i < totalPx; i++) {
        const idx = i * 4;
        rPlane[i] = d[idx];
        gPlane[i] = d[idx + 1];
        bPlane[i] = d[idx + 2];
    }
    const blurR = boxBlurGray(rPlane, w, h, 4);
    const blurG = boxBlurGray(gPlane, w, h, 4);
    const blurB = boxBlurGray(bPlane, w, h, 4);
    const spotRadius = Math.max(2, Math.min(4, Math.round(origW * 0.004)));
    const spotRow = spotRadius * w;

    activeSubParts.forEach((part) => {
        const mask = getCachedPartMask(part === 'chin' ? 'chinJawline' : part, w, h, 'photo');
        const cfg = state.photoPartConfigs[part];
        const blemishStrength = (cfg.blemish || 0) / 100;
        for (let i = 0; i < totalPx; i++) {
            const m = mask[i] / 255;
            if (m <= 0) continue;
            const idx = i * 4;
            let r = d[idx], g = d[idx + 1], b = d[idx + 2];

            if (blemishStrength > 0 && i >= spotRow && i < totalPx - spotRow &&
                i % w >= spotRadius && i % w < w - spotRadius) {
                const left = i - spotRadius, right = i + spotRadius;
                const top = i - spotRow, bottom = i + spotRow;
                if (Math.min(mask[left], mask[right], mask[top], mask[bottom]) >= 128) {
                    // 주변 피부와 명암·붉은기가 다른 작은 점에 적용하고 이어진 윤곽선은 보호한다.
                    const darkSpot = blurG[i] - gPlane[i];
                    const redSpot = (rPlane[i] - gPlane[i]) - (blurR[i] - blurG[i]);
                    const edge = Math.max(Math.abs(gPlane[left] - gPlane[right]), Math.abs(gPlane[top] - gPlane[bottom]));
                    const spot = Math.max(darkSpot, redSpot);
                    const weight = 0.78 * blemishStrength * m * smoothStep(5, 22, spot) * (1 - smoothStep(10, 30, edge));
                    r += (blurR[i] - r) * weight;
                    g += (blurG[i] - g) * weight;
                    b += (blurB[i] - b) * weight;
                }
            }

            const smoothVal = Math.max(cfg.smooth || 0, cfg.neckWrinkle || 0);
            if (smoothVal > 0) {
                const sm = (smoothVal / 100) * m;
                const diff = (Math.abs(r - blurR[i]) + Math.abs(g - blurG[i]) + Math.abs(b - blurB[i])) / 3;
                const sigma = (cfg.neckWrinkle > 0) ? 36 : 26;
                const guard = Math.exp(-(diff * diff) / (2 * sigma * sigma));
                r = r * (1 - sm * guard) + blurR[i] * (sm * guard);
                g = g * (1 - sm * guard) + blurG[i] * (sm * guard);
                b = b * (1 - sm * guard) + blurB[i] * (sm * guard);
            }
            if (cfg.toneup !== 0 && part !== 'eyes') {
                const lift = (cfg.toneup / 100) * 26 * m;
                r += lift; g += lift; b += lift;
            }
            if (cfg.warmth !== 0) {
                const ws = (cfg.warmth / 50) * 16 * m;
                r += ws; b -= ws;
            }
            if (cfg.blush > 0) {
                const bl = (cfg.blush / 100) * 18 * m;
                r += bl; g -= bl * 0.25;
            }
            if (cfg.sharp > 0) {
                const es = (cfg.sharp / 100) * 1.4 * m;
                r += (r - blurR[i]) * es;
                g += (g - blurG[i]) * es;
                b += (b - blurB[i]) * es;
            }
            if (cfg.contrast !== 100) {
                const ec = 1 + ((cfg.contrast - 100) / 100) * m;
                r = (r - 128) * ec + 128;
                g = (g - 128) * ec + 128;
                b = (b - 128) * ec + 128;
            }
            if (cfg.bright !== 100) {
                const eb = (cfg.bright - 100) * 0.8 * m;
                r += eb; g += eb; b += eb;
            }
            if (cfg.shade !== 0) {
                const shade = (cfg.shade / 100) * 40 * m;
                r += shade; g += shade; b += shade;
            }
            if (part === 'mouth') {
                const luma = 0.299 * r + 0.587 * g + 0.114 * b;
                const redness = r - (g + b) * 0.5;
                if (cfg.whiten > 0 && luma > 135 && redness < 28) {
                    const wh = (cfg.whiten / 100) * m;
                    const tw = Math.min(255, luma + 26 * wh);
                    r = r * (1 - wh * 0.65) + tw * (wh * 0.65);
                    g = g * (1 - wh * 0.65) + tw * (wh * 0.65);
                    b = b * (1 - wh * 0.65) + tw * (wh * 0.65);
                }
                if (cfg.tint > 0 && redness >= 15) {
                    const tn = (cfg.tint / 100) * m;
                    r += 24 * tn; g -= 8 * tn; b -= 4 * tn;
                }
            }

            d[idx] = Math.max(0, Math.min(255, Math.round(r)));
            d[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
            d[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
        }
    });

    if (state.detectedFaces) {
        const wBlurRad = Math.max(3, Math.round(origW * 0.007));
        const eyeMask = getCachedPartMask('eyes', w, h);

        const applyWrinkleMask = (wMask, amtPct, excludeEyes = false) => {
            const amt = amtPct / 100;

            for (let i = 0; i < totalPx; i++) {
                let m = (wMask[i] / 255) * amt;
                if (excludeEyes && eyeMask[i] > 0) m *= (1 - eyeMask[i] / 255);
                if (m <= 0) continue;
                const idx = i * 4, lift = 12 * m;
                d[idx] = Math.max(0, Math.min(255, Math.round(d[idx] * (1 - m * 0.75) + blurR[i] * (m * 0.75) + lift)));
                d[idx + 1] = Math.max(0, Math.min(255, Math.round(d[idx + 1] * (1 - m * 0.75) + blurG[i] * (m * 0.75) + lift)));
                d[idx + 2] = Math.max(0, Math.min(255, Math.round(d[idx + 2] * (1 - m * 0.75) + blurB[i] * (m * 0.75) + lift)));
            }
        };

        const applyPolyWrinkle = (cacheId, polys, amtPct, excludeEyes) => {
            if (amtPct > 0) applyWrinkleMask(getCachedPolyGroupMask(cacheId, polys, w, h, wBlurRad, 'photo'), amtPct, excludeEyes);
        };

        if (state.photoPartEnabled.eyebrows) {
            applyPolyWrinkle('glabella', [LM_POLYGONS.glabella], state.photoPartConfigs.eyebrows.glabellaWrinkle, true);
        }
        const foreheadAmount = state.photoPartConfigs.forehead.foreheadWrinkle;
        if (state.photoPartEnabled.forehead && foreheadAmount > 0) {
            applyWrinkleMask(getCachedPartMask('forehead', w, h, 'photo'), foreheadAmount);
        }
        if (state.photoPartEnabled.eyes) {
            applyPolyWrinkle(
                'eyeWrinkle',
                [LM_POLYGONS.crowFeetL, LM_POLYGONS.crowFeetR, LM_POLYGONS.underEyeL, LM_POLYGONS.underEyeR],
                state.photoPartConfigs.eyes.eyeWrinkle,
                true
            );
            const dcAmt = state.photoPartConfigs.eyes.toneup || 0;
            if (dcAmt !== 0) {
                const dcMask = getCachedUnderEyeMask(w, h);
                const amt = Math.abs(dcAmt) / 100;
                const direction = Math.sign(dcAmt);
                for (let i = 0; i < totalPx; i++) {
                    let m = (dcMask[i] / 255) * amt;
                    if (eyeMask[i] > 0) m *= (1 - eyeMask[i] / 255);
                    if (m <= 0) continue;
                    const idx = i * 4;
                    d[idx] = Math.max(0, Math.min(255, Math.round(d[idx] + direction * 24 * m)));
                    d[idx + 1] = Math.max(0, Math.min(255, Math.round(d[idx + 1] + direction * 22 * m)));
                    d[idx + 2] = Math.max(0, Math.min(255, Math.round(d[idx + 2] + direction * 18 * m)));
                }
            }
        }
        if (state.photoPartEnabled.nose) {
            applyPolyWrinkle('nasolabial', [LM_POLYGONS.nasolabialL, LM_POLYGONS.nasolabialR], state.photoPartConfigs.nose.nasolabialSmooth, false);
        }
        if (state.photoPartEnabled.mouth) {
            applyPolyWrinkle('marionette', getMarionettePolygons, state.photoPartConfigs.mouth.marionetteSmooth, false);
        }
    }

    ctx.putImageData(imgData, 0, 0);
    return finishPhoto(outCvs, allCfg.sharp);
}
