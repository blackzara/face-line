import { state } from '../core/state.js';
import { SUB_PARTS, LM_POLYGONS } from '../config/parts-config.js';
import { PHOTO_FILTERS } from '../config/sliders-config.js';
import { boxBlurGray, getCachedPartMask, getCachedPolyGroupMask } from './mask-engine.js';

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

    ctx.save();
    ctx.filter = `${presetCss}brightness(${allCfg.bright}%) contrast(${allCfg.contrast}%)`;
    ctx.translate(w / 2, h / 2);
    if (rad !== 0) ctx.rotate(rad);
    ctx.drawImage(state.sourceCanvasSafe, -origW / 2, -origH / 2, origW, origH);
    ctx.restore();

    // 1. 입꼬리 올림 (미소) 픽셀 워핑 (회전 각도 반영)
    if (state.photoPartEnabled.mouth && state.photoPartConfigs.mouth.smile > 0 && state.detectedFaces) {
        const srcData = ctx.getImageData(0, 0, w, h);
        const dstData = ctx.createImageData(w, h);
        dstData.data.set(srcData.data);
        const liftStrength = (state.photoPartConfigs.mouth.smile / 100) * Math.max(4, origW * 0.016);
        const upX = sin;
        const upY = -cos;

        state.detectedFaces.forEach((lm) => {
            [lm.at(61), lm.at(291)].forEach((rawPt) => {
                const pt = transformPointToRotatedCanvas(rawPt, origW, origH, w, h, cos, sin);
                const radW = Math.max(14, origW * 0.045);
                const x0 = Math.max(1, Math.floor(pt.x - radW));
                const x1 = Math.min(w - 2, Math.ceil(pt.x + radW));
                const y0 = Math.max(1, Math.floor(pt.y - radW));
                const y1 = Math.min(h - 2, Math.ceil(pt.y + radW));

                for (let yy = y0; yy <= y1; yy++) {
                    for (let xx = x0; xx <= x1; xx++) {
                        const dist = Math.hypot(xx - pt.x, yy - pt.y);
                        if (dist < radW) {
                            const shift = liftStrength * Math.pow(1 - dist / radW, 2);
                            const sx = Math.min(w - 1, Math.max(0, Math.round(xx - upX * shift)));
                            const sy = Math.min(h - 1, Math.max(0, Math.round(yy - upY * shift)));
                            const dIdx = (yy * w + xx) * 4;
                            const sIdx = (sy * w + sx) * 4;
                            dstData.data[dIdx] = srcData.data[sIdx];
                            dstData.data[dIdx + 1] = srcData.data[sIdx + 1];
                            dstData.data[dIdx + 2] = srcData.data[sIdx + 2];
                        }
                    }
                }
            });
        });
        ctx.putImageData(dstData, 0, 0);
    }

    // 2. 눈꼬리 내림/올림 쌍선형 보간 워핑 (회전·확장 캔버스 좌표 동기화)
    if (state.photoPartEnabled.eyes && state.photoPartConfigs.eyes.eyeCorner !== 0 && state.detectedFaces) {
        const srcData = ctx.getImageData(0, 0, w, h);
        const dstData = ctx.createImageData(w, h);
        dstData.data.set(srcData.data);

        state.detectedFaces.forEach((lm) => {
            const eyePairs = [
                { inner: lm.at(133), outer: lm.at(33) },
                { inner: lm.at(362), outer: lm.at(263) }
            ];
            eyePairs.forEach((pair) => {
                const { x: ix, y: iy } = transformPointToRotatedCanvas(pair.inner, origW, origH, w, h, cos, sin);
                const { x: ox, y: oy } = transformPointToRotatedCanvas(pair.outer, origW, origH, w, h, cos, sin);
                const dx = ox - ix, dy = oy - iy;
                const eyeW = Math.hypot(dx, dy);
                if (eyeW < 6) return;

                const ux = dx / eyeW, uy = dy / eyeW;
                const upSign = pair.outer.x < pair.inner.x ? -1 : 1;
                const upX = uy * upSign, upY = -ux * upSign;
                const maxShift = (state.photoPartConfigs.eyes.eyeCorner / 50) * eyeW * 0.10;
                const midX = (ix + ox) * 0.5, midY = (iy + oy) * 0.5;
                const radius = eyeW * 1.25;
                const x0 = Math.max(1, Math.floor(midX - radius));
                const x1 = Math.min(w - 2, Math.ceil(midX + radius));
                const y0 = Math.max(1, Math.floor(midY - radius));
                const y1 = Math.min(h - 2, Math.ceil(midY + radius));

                const smoothStep = (start, end, value) => {
                    const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
                    return t * t * (3 - 2 * t);
                };

                for (let yy = y0; yy <= y1; yy++) {
                    for (let xx = x0; xx <= x1; xx++) {
                        const rx = xx - ix, ry = yy - iy;
                        const along = (rx * ux + ry * uy) / eyeW;
                        const alongWeight = smoothStep(0.18, 0.95, along) * (1 - smoothStep(1.25, 1.60, along));
                        if (alongWeight <= 0.001) continue;

                        const offset = maxShift * alongWeight * 0.5;
                        const across = Math.abs(rx * upX + ry * upY - offset) / eyeW;
                        const weight = alongWeight * (1 - smoothStep(0.23, 0.55, across));
                        if (weight <= 0.001) continue;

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
                    }
                }
            });
        });
        ctx.putImageData(dstData, 0, 0);
    }

    // 3. 부위별 색감/피부결 및 통합 주름 보정
    const activeSubParts = SUB_PARTS.filter((p) => {
        if (!state.photoPartEnabled[p]) return false;
        const c = state.photoPartConfigs[p];
        return c.smooth > 0 || c.neckWrinkle > 0 || c.toneup > 0 || c.warmth !== 0 || c.blush > 0 || c.sharp > 0 || c.contrast !== 100 || c.bright !== 100 || c.tint > 0 || c.whiten > 0;
    });

    const hasPolyWrinkles =
        (state.photoPartEnabled.eyebrows && state.photoPartConfigs.eyebrows.glabellaWrinkle > 0) ||
        (state.photoPartEnabled.forehead && state.photoPartConfigs.forehead.foreheadWrinkle > 0) ||
        (state.photoPartEnabled.eyes && (state.photoPartConfigs.eyes.eyeWrinkle > 0 || state.photoPartConfigs.eyes.toneup > 0)) ||
        (state.photoPartEnabled.nose && state.photoPartConfigs.nose.nasolabialSmooth > 0) ||
        (state.photoPartEnabled.mouth && state.photoPartConfigs.mouth.marionetteSmooth > 0);

    if (allCfg.sharp === 0 && activeSubParts.length === 0 && !hasPolyWrinkles) return outCvs;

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

    if (allCfg.sharp > 0) {
        const sAmt = (allCfg.sharp / 100) * 1.2;
        for (let i = 0; i < totalPx; i++) {
            const idx = i * 4;
            d[idx] = Math.max(0, Math.min(255, Math.round(rPlane[i] + (rPlane[i] - blurR[i]) * sAmt)));
            d[idx + 1] = Math.max(0, Math.min(255, Math.round(gPlane[i] + (gPlane[i] - blurG[i]) * sAmt)));
            d[idx + 2] = Math.max(0, Math.min(255, Math.round(bPlane[i] + (bPlane[i] - blurB[i]) * sAmt)));
        }
    }

    activeSubParts.forEach((part) => {
        const mask = getCachedPartMask(part, w, h);
        const cfg = state.photoPartConfigs[part];
        for (let i = 0; i < totalPx; i++) {
            const m = mask[i] / 255;
            if (m <= 0) continue;
            const idx = i * 4;
            let r = d[idx], g = d[idx + 1], b = d[idx + 2];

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
            if (cfg.toneup > 0 && part !== 'eyes') {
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

        const applyPolyWrinkle = (cacheId, polys, amtPct, excludeEyes) => {
            if (!amtPct || amtPct <= 0) return;
            const wMask = getCachedPolyGroupMask(cacheId, polys, w, h, wBlurRad);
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

        if (state.photoPartEnabled.eyebrows) {
            applyPolyWrinkle('glabella', [LM_POLYGONS.glabella], state.photoPartConfigs.eyebrows.glabellaWrinkle, true);
        }
        if (state.photoPartEnabled.forehead) {
            applyPolyWrinkle('foreheadWrinkle', [LM_POLYGONS.foreheadWrinkle], state.photoPartConfigs.forehead.foreheadWrinkle, false);
        }
        if (state.photoPartEnabled.eyes) {
            applyPolyWrinkle(
                'eyeWrinkle',
                [LM_POLYGONS.crowFeetL, LM_POLYGONS.crowFeetR, LM_POLYGONS.underEyeL, LM_POLYGONS.underEyeR],
                state.photoPartConfigs.eyes.eyeWrinkle,
                true
            );
            const dcAmt = state.photoPartConfigs.eyes.toneup || 0;
            if (dcAmt > 0) {
                const dcMask = getCachedPolyGroupMask(
                    'underEyeDc',
                    [LM_POLYGONS.underEyeL, LM_POLYGONS.underEyeR],
                    w, h,
                    Math.max(5, Math.round(origW * 0.012))
                );
                const amt = dcAmt / 100;
                for (let i = 0; i < totalPx; i++) {
                    let m = (dcMask[i] / 255) * amt;
                    if (eyeMask[i] > 0) m *= (1 - eyeMask[i] / 255);
                    if (m <= 0) continue;
                    const idx = i * 4;
                    d[idx] = Math.min(255, Math.round(d[idx] + 24 * m));
                    d[idx + 1] = Math.min(255, Math.round(d[idx + 1] + 22 * m));
                    d[idx + 2] = Math.min(255, Math.round(d[idx + 2] + 18 * m));
                }
            }
        }
        if (state.photoPartEnabled.nose) {
            applyPolyWrinkle('nasolabial', [LM_POLYGONS.nasolabialL, LM_POLYGONS.nasolabialR], state.photoPartConfigs.nose.nasolabialSmooth, false);
        }
        if (state.photoPartEnabled.mouth) {
            applyPolyWrinkle('marionette', [LM_POLYGONS.marionetteL, LM_POLYGONS.marionetteR], state.photoPartConfigs.mouth.marionetteSmooth, false);
        }
    }

    ctx.putImageData(imgData, 0, 0);
    return outCvs;
}
