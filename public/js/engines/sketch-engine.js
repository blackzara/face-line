import { state } from '../core/state.js';
import { els } from '../core/dom.js';
import { SUB_PARTS, LM_POLYGONS, EYE_LANDMARKS, getMarionettePolygons } from '../config/parts-config.js';
import { boxBlurGray, getCachedPartMask, getCachedFgMask, getCachedPolyGroupMask, getMaskBounds, applyCanvasRotation } from './mask-engine.js';
import { buildFilteredSourceCanvas } from './photo-engine.js';
import { getEditedForegroundMask } from './region-edits.js';
import { getControlMaskSize } from './control-mask-size.js';
import { getVisibleAccessoryMask } from './face-accessory.js';
import { buildEngraveInk } from './engrave-controls.js';
import { isAiOptimized, updateEngraveOptimization, updateSketchOptimization } from './optimization.js';
import { cleanOptimizedSketchTones } from './sketch-tone.js';

let processRafId = null;
let isSketchDirty = false;
let engraveRafId = null;
let pendingStampUpdate;

export function scheduleProcessImage(callbacks) {
    if (processRafId !== null) return;
    processRafId = requestAnimationFrame(() => {
        processRafId = null;
        processImage(callbacks);
    });
}

export function syncPendingSketchIfNeeded(callbacks) {
    if ((isSketchDirty || processRafId !== null) && state.sourceCanvasSafe) {
        processImage({ ...callbacks, forceFullPipeline: true });
    }
}

function computeSketchGrayMap(grayOrig, w, h, cfg) {
    const smoothGray = cfg.skin > 0 ? boxBlurGray(grayOrig, w, h, cfg.skin) : grayOrig;
    const blurGray = boxBlurGray(smoothGray, w, h, cfg.blur);
    const resGray = new Uint8ClampedArray(w * h);

    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            const gBase = smoothGray[i];
            const gBlur = blurGray[i];
            let dodge = gBlur <= 1 ? 255 : Math.min(255, (gBase * 255) / gBlur);
            const shadeBase = (cfg.shade > 0 ? Math.max(1, gBase) : gBase) / 255;
            dodge *= Math.pow(shadeBase, -0.35 * cfg.shade);

            let edgeMag = 0;
            if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && cfg.edge > 0) {
                const tl = grayOrig[(y - 1) * w + (x - 1)], tc = grayOrig[(y - 1) * w + x], tr = grayOrig[(y - 1) * w + (x + 1)];
                const ml = grayOrig[y * w + (x - 1)], mr = grayOrig[y * w + (x + 1)];
                const bl = grayOrig[(y + 1) * w + (x - 1)], bc = grayOrig[(y + 1) * w + x], br = grayOrig[(y + 1) * w + (x + 1)];
                const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
                const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
                edgeMag = Math.min(255, Math.sqrt(gx * gx + gy * gy) * 0.25 * cfg.edge);
            }
            const val = 255 - (255 - (dodge - edgeMag)) * cfg.contrast;
            resGray[i] = Math.max(0, Math.min(255, val > 238 ? 255 : val));
        }
    }
    return resGray;
}

/**
 * 눈꺼풀 클리핑 및 하이라이트 빛점(Catchlight)을 포함한 눈동자 선명도 보강
 */
/**
 * 눈꺼풀 클리핑 및 하이라이트 빛점(Catchlight)을 포함한 눈동자 선명도 보강
 */
function buildPupilToneMap(w, h) {
    const origW = state.sourceCanvasSafe ? state.sourceCanvasSafe.width : w;
    const origH = state.sourceCanvasSafe ? state.sourceCanvasSafe.height : h;
    const size = getControlMaskSize('sketch:pupilSharp');

    const pCvs = document.createElement('canvas');
    pCvs.width = w;
    pCvs.height = h;
    const ctx = pCvs.getContext('2d');
    // 배경을 회색(128)으로 초기화하여 '그려진 검은 영역'과 '빛점 흰색 영역'을 명확히 구분
    ctx.fillStyle = 'rgb(128, 128, 128)';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    applyCanvasRotation(ctx, w, h);

    state.detectedFaces.forEach((lm) => {
        EYE_LANDMARKS.forEach((spec) => {
            const pIn = lm.at(spec.inner);
            const pOut = lm.at(spec.outer);
            const eyeW = Math.hypot((pOut.x - pIn.x) * origW, (pOut.y - pIn.y) * origH);
            if (eyeW < 8) return;

            let cx, cy, irisR;
            if (lm.length > 477) {
                const cPt = lm.at(spec.irisCenter);
                cx = cPt.x * origW;
                cy = cPt.y * origH;
                let rSum = 0;
                spec.irisEdges.forEach((idx) => {
                    const ep = lm.at(idx);
                    rSum += Math.hypot((ep.x - cPt.x) * origW, (ep.y - cPt.y) * origH);
                });
                irisR = Math.max(eyeW * 0.21, rSum / spec.irisEdges.length);
            } else {
                cx = ((pIn.x + pOut.x) * 0.5) * origW;
                cy = ((pIn.y + pOut.y) * 0.5) * origH;
                irisR = Math.max(3, eyeW * 0.23);
            }

            irisR = Math.max(1.5, irisR + size);
            ctx.save();
            // 눈꺼풀 윤곽선 안쪽으로 엄격 클리핑 (흰자 및 눈꺼풀 밖 침범 방지)
            ctx.beginPath();
            spec.poly.forEach((idx, k) => {
                const pt = lm.at(idx);
                k === 0 ? ctx.moveTo(pt.x * origW, pt.y * origH) : ctx.lineTo(pt.x * origW, pt.y * origH);
            });
            ctx.closePath();
            ctx.clip();

            // 1. 짙은 검정색 홍채 외곽 링 및 내부 채움
            const grad = ctx.createRadialGradient(cx, cy, irisR * 0.1, cx, cy, irisR);
            grad.addColorStop(0.0, 'rgb(0, 0, 0)');
            grad.addColorStop(0.65, 'rgb(20, 20, 20)');
            grad.addColorStop(0.88, 'rgb(5, 5, 5)');
            grad.addColorStop(1.0, 'rgb(128, 128, 128)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
            ctx.fill();

            // 2. 중심 검정 동공
            ctx.fillStyle = 'rgb(0, 0, 0)';
            ctx.beginPath();
            ctx.arc(cx, cy, Math.max(1.5, irisR * 0.48), 0, Math.PI * 2);
            ctx.fill();

            // 3. 하이라이트 빛점 (좌상단 10시 방향 순백색 캐치라이트)
            ctx.fillStyle = 'rgb(255, 255, 255)';
            ctx.beginPath();
            ctx.arc(cx - irisR * 0.34, cy - irisR * 0.34, Math.max(1.1, irisR * 0.22), 0, Math.PI * 2);
            ctx.fill();

            ctx.restore();
        });
    });

    ctx.restore();

    return ctx.getImageData(0, 0, w, h).data;
}

export function getSketchPupilMask(w, h) {
    const mask = new Uint8ClampedArray(w * h);
    if (!state.detectedFaces?.length) return mask;
    const pixels = buildPupilToneMap(w, h);
    for (let i = 0; i < mask.length; i++) {
        const value = pixels[i * 4];
        if (value < 120 || value > 140) mask[i] = Math.abs(128 - value) * 2;
    }
    return mask;
}

function enhancePupilsWithCatchlight(finalGray, w, h, strengthPct) {
    if (!strengthPct || strengthPct <= 0 || !state.detectedFaces?.length) return;
    const alpha = Math.min(1, strengthPct / 100);
    const pData = buildPupilToneMap(w, h);
    for (let i = 0; i < w * h; i++) {
        const val = pData[i * 4];
        if (val < 120) {
            // 검정색 홍채/동공 영역: 강도에 비례해 어둡게 합성 (각인용 SVG에서도 검정 잉크로 추출됨)
            const darkWeight = ((128 - val) / 128) * alpha;
            finalGray[i] = finalGray[i] * (1 - darkWeight);
        } else if (val > 140) {
            // 순백색 빛점(캐치라이트) 영역: 강도에 비례해 밝은 흰 점으로 보호
            const lightWeight = ((val - 128) / 127) * alpha;
            finalGray[i] = finalGray[i] * (1 - lightWeight) + 255 * lightWeight;
        }
    }
}

// function enhancePupilsWithCatchlight(finalGray, w, h, strengthPct) {
//     if (!strengthPct || strengthPct <= 0 || !state.detectedFaces || !state.detectedFaces.length) return;
//     const origW = state.sourceCanvasSafe ? state.sourceCanvasSafe.width : w;
//     const origH = state.sourceCanvasSafe ? state.sourceCanvasSafe.height : h;
//     const alpha = Math.min(1, strengthPct / 100);

//     const pCvs = document.createElement('canvas');
//     pCvs.width = w;
//     pCvs.height = h;
//     const ctx = pCvs.getContext('2d');
//     ctx.fillStyle = '#ffffff';
//     ctx.fillRect(0, 0, w, h);

//     ctx.save();
//     applyCanvasRotation(ctx, w, h);

//     const eyeSpecs = [
//         { poly: LM_POLYGONS.eyesL, irisCenter: 468, irisEdges: Array.of(469, 470, 471, 472), inner: 133, outer: 33 },
//         { poly: LM_POLYGONS.eyesR, irisCenter: 473, irisEdges: Array.of(474, 475, 476, 477), inner: 362, outer: 263 }
//     ];

//     state.detectedFaces.forEach((lm) => {
//         eyeSpecs.forEach((spec) => {
//             const pIn = lm.at(spec.inner);
//             const pOut = lm.at(spec.outer);
//             const eyeW = Math.hypot((pOut.x - pIn.x) * origW, (pOut.y - pIn.y) * origH);
//             if (eyeW < 8) return;

//             let cx, cy, irisR;
//             if (lm.length > 477) {
//                 const cPt = lm.at(spec.irisCenter);
//                 cx = cPt.x * origW;
//                 cy = cPt.y * origH;
//                 let rSum = 0;
//                 spec.irisEdges.forEach((idx) => {
//                     const ep = lm.at(idx);
//                     rSum += Math.hypot((ep.x - cPt.x) * origW, (ep.y - cPt.y) * origH);
//                 });
//                 irisR = Math.max(2.5, (rSum / spec.irisEdges.length) * 0.96);
//             } else {
//                 cx = ((pIn.x + pOut.x) * 0.5) * origW;
//                 cy = ((pIn.y + pOut.y) * 0.5) * origH;
//                 irisR = Math.max(2.5, eyeW * 0.23);
//             }

//             ctx.save();
//             // 눈꺼풀 윤곽선 안쪽으로 엄격 클리핑 (흰자 및 눈꺼풀 밖 침범 방지)
//             ctx.beginPath();
//             spec.poly.forEach((idx, k) => {
//                 const pt = lm.at(idx);
//                 k === 0 ? ctx.moveTo(pt.x * origW, pt.y * origH) : ctx.lineTo(pt.x * origW, pt.y * origH);
//             });
//             ctx.closePath();
//             ctx.clip();

//             // 홍채 그라데이션 & 부드러운 외곽 블렌딩
//             const grad = ctx.createRadialGradient(cx, cy, irisR * 0.15, cx, cy, irisR * 1.08);
//             grad.addColorStop(0.0, '#141418');
//             grad.addColorStop(0.55, '#3c3c44');
//             grad.addColorStop(0.86, '#24242a');
//             grad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
//             ctx.fillStyle = grad;
//             ctx.beginPath();
//             ctx.arc(cx, cy, irisR * 1.08, 0, Math.PI * 2);
//             ctx.fill();

//             // 중심 동공
//             ctx.fillStyle = '#0e0e12';
//             ctx.beginPath();
//             ctx.arc(cx, cy, irisR * 0.44, 0, Math.PI * 2);
//             ctx.fill();

//             // 하이라이트 빛점 (좌상단 10시 방향 캐치라이트)
//             ctx.fillStyle = '#ffffff';
//             ctx.beginPath();
//             ctx.arc(cx - irisR * 0.34, cy - irisR * 0.34, Math.max(1.2, irisR * 0.25), 0, Math.PI * 2);
//             ctx.fill();

//             ctx.restore();
//         });
//     });

//     ctx.restore();

//     const pData = pCvs.getContext('2d').getImageData(0, 0, w, h).data;
//     for (let i = 0; i < w * h; i++) {
//         const drawnVal = pData[i * 4];
//         if (drawnVal < 252) {
//             const targetVal = finalGray[i] * (1 - alpha) + drawnVal * alpha;
//             finalGray[i] = Math.min(finalGray[i], targetVal);
//         } else if (drawnVal === 255 && alpha > 0.35) {
//             // 빛점 영역은 흰색 반사광이 각인/스케치에서도 또렷이 남도록 보호
//             const distFromWhite = 255 - drawnVal;
//             if (distFromWhite === 0 && finalGray[i] < 245) {
//                 // 빛점 중심부 판별: 주변이 어두운 눈동자 내부인 경우만 밝힘
//                 const x = i % w, y = (i / w) | 0;
//                 if (x > 1 && x < w - 2 && y > 1 && y < h - 2) {
//                     const neighborAvg = (pData[(i - 2) * 4] + pData[(i + 2) * 4] + pData[(i - w * 2) * 4] + pData[(i + w * 2) * 4]) * 0.25;
//                     if (neighborAvg < 200) {
//                         finalGray[i] = Math.max(finalGray[i], 255 * alpha);
//                     }
//                 }
//             }
//         }
//     }
// }

export function scheduleEngravePreview(onStampUpdate) {
    pendingStampUpdate = onStampUpdate;
    if (engraveRafId === null) engraveRafId = requestAnimationFrame(syncPendingEngravePreview);
}

export function syncPendingEngravePreview() {
    if (engraveRafId === null) return;
    const onStampUpdate = pendingStampUpdate;
    cancelAnimationFrame(engraveRafId);
    engraveRafId = null;
    pendingStampUpdate = null;
    renderEngravePreview(true, onStampUpdate);
}

export function renderEngravePreview(refreshStampImage = true, onStampUpdate = null) {
    if (!state.engraveGray) return;
    updateEngraveOptimization(state.lastSketchGray);
    const w = els.sketchCanvas.width;
    const h = els.sketchCanvas.height;
    const threshold = state.svgThresh;

    const r = parseInt(state.engraveColor.slice(1, 3), 16);
    const g = parseInt(state.engraveColor.slice(3, 5), 16);
    const b = parseInt(state.engraveColor.slice(5, 7), 16);

    els.engraveCanvas.width = w;
    els.engraveCanvas.height = h;
    const ctx = els.engraveCanvas.getContext('2d');
    const image = ctx.createImageData(w, h);

    if (refreshStampImage || !state.engraveInk) {
        state.engraveInk = buildEngraveInk(state.engraveGray, w, h, threshold,
            () => els.origCanvas.getContext('2d').getImageData(0, 0, w, h).data, isAiOptimized('engrave'));
    }

    for (let i = 0; i < state.engraveInk.length; i++) {
        if (state.engraveInk[i]) continue;
        const idx = i * 4;
        image.data[idx] = r;
        image.data[idx + 1] = g;
        image.data[idx + 2] = b;
        image.data[idx + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    els.engraveCanvas.dispatchEvent(new Event('faceline:engrave-redrawn'));

    if (refreshStampImage) onStampUpdate?.();
}

let engraveGeometry;

export function redrawSketchAndEngraveFromGray(onStampUpdate = null) {
    if (!state.lastSketchGray) return;
    const w = els.sketchCanvas.width;
    const h = els.sketchCanvas.height;
    const outCtx = els.sketchCanvas.getContext('2d');
    const outImg = outCtx.createImageData(w, h);
    const out = outImg.data;

    for (let i = 0; i < w * h; i++) {
        const val = state.lastSketchGray[i];
        const idx = i * 4;
        out[idx] = 20;
        out[idx + 1] = 20;
        out[idx + 2] = 24;
        out[idx + 3] = 255 - val;
    }
    outCtx.putImageData(outImg, 0, 0);
    els.sketchCanvas.dispatchEvent(new Event('faceline:sketch-redrawn'));

    state.engraveGray = new Uint8ClampedArray(state.lastSketchGray);
    state.engraveEraseHistory = [];
    const angle = state.photoPartConfigs.all.angle;
    if (engraveGeometry?.photo !== state.sourceCanvasSafe || engraveGeometry.width !== w ||
        engraveGeometry.height !== h || engraveGeometry.angle !== angle) state.engraveErased = null;
    engraveGeometry = { photo: state.sourceCanvasSafe, width: w, height: h, angle };
    renderEngravePreview(true, onStampUpdate);
}

export function processImage({ onStampUpdate, onDimensionUpdate, forceFullPipeline = false } = {}) {
    if (!state.sourceCanvasSafe) return;
    if (processRafId !== null) {
        cancelAnimationFrame(processRafId);
        processRafId = null;
    }
    const filteredSrc = buildFilteredSourceCanvas();
    const w = filteredSrc.width;
    const h = filteredSrc.height;
    const origW = state.sourceCanvasSafe.width;

    els.origCanvas.width = w;
    els.origCanvas.height = h;
    const oCtx = els.origCanvas.getContext('2d');
    oCtx.clearRect(0, 0, w, h);
    oCtx.drawImage(filteredSrc, 0, 0, w, h);

    const imgObj = oCtx.getImageData(0, 0, w, h);
    const origData = imgObj.data;
    const grayOrig = new Uint8ClampedArray(w * h);
    const needSketchNow = forceFullPipeline || state.currentTab !== 'photo';
    const removeBackground = els.bgRemoveChk.checked;

    if (removeBackground) {
        const fgMask = getEditedForegroundMask(w, h) ?? getCachedFgMask(w, h);
        for (let i = 0; i < w * h; i++) {
            const idx = i * 4;
            const finalA = (fgMask[i] / 255) * (origData[idx + 3] / 255);
            origData[idx + 3] = Math.round(finalA * 255);
            if (needSketchNow) {
                grayOrig[i] = Math.round(
                    0.299 * (origData[idx] * finalA + 255 * (1 - finalA)) +
                    0.587 * (origData[idx + 1] * finalA + 255 * (1 - finalA)) +
                    0.114 * (origData[idx + 2] * finalA + 255 * (1 - finalA))
                );
            }
        }
        oCtx.putImageData(imgObj, 0, 0);
    } else if (needSketchNow) {
        for (let i = 0; i < w * h; i++) {
            const idx = i * 4;
            const srcA = origData[idx + 3] / 255;
            grayOrig[i] = Math.round(
                0.299 * (origData[idx] * srcA + 255 * (1 - srcA)) +
                0.587 * (origData[idx + 1] * srcA + 255 * (1 - srcA)) +
                0.114 * (origData[idx + 2] * srcA + 255 * (1 - srcA))
            );
        }
    }

    // 사진 탭 조작 중에는 무거운 스케치/SVG/도장 재계산을 지연시켜 반응 속도 극대화
    if (!needSketchNow) {
        isSketchDirty = true;
        if (onDimensionUpdate) onDimensionUpdate();
        return;
    }

    isSketchDirty = false;
    updateSketchOptimization(origData, grayOrig, w, h);
    const baseGray = computeSketchGrayMap(grayOrig, w, h, state.partConfigs.all);
    const finalGray = new Float32Array(baseGray);

    if (state.detectedFaces || state.segMaskRaw) {
        SUB_PARTS.forEach((part) => {
            if (!state.partEnabled[part]) return;
            const cfg = state.partConfigs[part];
            const pMask = getCachedPartMask(part === 'chin' ? 'chinJawline' : part, w, h, 'sketch');
            const b = getMaskBounds(pMask, w, h, Math.ceil((cfg.skin || 0) + (cfg.blur || 0)) + 2);
            if (!b) return;

            const cw = b.x1 - b.x0 + 1;
            const ch = b.y1 - b.y0 + 1;
            const subGray = new Uint8ClampedArray(cw * ch);
            for (let yy = 0; yy < ch; yy++) {
                subGray.set(grayOrig.subarray((b.y0 + yy) * w + b.x0, (b.y0 + yy) * w + b.x0 + cw), yy * cw);
            }
            const pSubGray = computeSketchGrayMap(subGray, cw, ch, cfg);
            for (let yy = 0; yy < ch; yy++) {
                const fullRow = (b.y0 + yy) * w + b.x0;
                const subRow = yy * cw;
                for (let xx = 0; xx < cw; xx++) {
                    const fullIdx = fullRow + xx;
                    const alpha = pMask[fullIdx] / 255;
                    if (alpha > 0) {
                        finalGray[fullIdx] = finalGray[fullIdx] * (1 - alpha) + pSubGray[subRow + xx] * alpha;
                    }
                }
            }
        });
    }

    const accessoryMask = getVisibleAccessoryMask(w, h);
    if (isAiOptimized('sketch')) cleanOptimizedSketchTones(finalGray, w, h, accessoryMask);

    if (state.detectedFaces) {
        const wBlurRad = Math.max(4, Math.round(origW * 0.01));
        const fadeWrinkleMask = (wMask, fadePct, softened) => {
            const amt = fadePct / 100;
            for (let i = 0; i < w * h; i++) {
                const m = (wMask[i] / 255) * amt;
                if (m > 0) finalGray[i] = finalGray[i] * (1 - m) + (softened?.[i] ?? 255) * m;
            }
        };

        const fadeSketchWrinkle = (cacheId, polys, fadePct) => {
            if (fadePct > 0) fadeWrinkleMask(getCachedPolyGroupMask(cacheId, polys, w, h, wBlurRad, 'sketch'), fadePct);
        };
        if (state.partEnabled.eyebrows) fadeSketchWrinkle('sk_glabella', [LM_POLYGONS.glabella], state.partConfigs.eyebrows.wrinkleFade);
        const foreheadFade = state.partConfigs.forehead.wrinkleFade;
        if (state.partEnabled.forehead && foreheadFade > 0) {
            // 이마의 넓은 명암은 살리고, 주름처럼 좁은 선 대비만 줄인다.
            const softened = boxBlurGray(finalGray, w, h, Math.max(2, Math.round(origW * 0.004)));
            fadeWrinkleMask(getCachedPartMask('forehead', w, h, 'sketch'), foreheadFade, softened);
        }
        if (state.partEnabled.eyes) {
            fadeSketchWrinkle('sk_eyes', [LM_POLYGONS.crowFeetL, LM_POLYGONS.crowFeetR, LM_POLYGONS.underEyeL, LM_POLYGONS.underEyeR], state.partConfigs.eyes.wrinkleFade);
            const pupilAmt = Math.max(state.partConfigs.eyes.pupilSharp || 0, state.partConfigs.all.pupilSharp || 0);
            if (pupilAmt > 0) enhancePupilsWithCatchlight(finalGray, w, h, pupilAmt);
        }
        if (state.partEnabled.nose) fadeSketchWrinkle('sk_nose', [LM_POLYGONS.nasolabialL, LM_POLYGONS.nasolabialR], state.partConfigs.nose.wrinkleFade);
        if (state.partEnabled.mouth) fadeSketchWrinkle('sk_mouth', getMarionettePolygons, state.partConfigs.mouth.wrinkleFade);
        const neckFade = state.partConfigs.neck.wrinkleFade;
        if (state.partEnabled.neck && neckFade > 0) fadeWrinkleMask(getCachedPartMask('neck', w, h, 'sketch'), neckFade);
    }

    // 장신구에는 공통 스케치 스타일만 적용하고 얼굴 부위별 보정은 제외한다.
    if (accessoryMask) {
        for (let i = 0; i < finalGray.length; i++) {
            finalGray[i] += (baseGray[i] - finalGray[i]) * (accessoryMask[i] / 255);
        }
    }

    if (removeBackground) {
        // 윤곽선 필터가 이미 삭제된 배경에 선을 다시 만들지 않게 한다.
        for (let i = 0; i < finalGray.length; i++) {
            if (origData[i * 4 + 3] === 0) finalGray[i] = 255;
        }
    }

    els.sketchCanvas.width = w;
    els.sketchCanvas.height = h;
    state.lastSketchGray = Uint8ClampedArray.from(finalGray);
    state.sketchEraseHistory = [];

    redrawSketchAndEngraveFromGray(onStampUpdate);
    if (onDimensionUpdate) onDimensionUpdate();
}
