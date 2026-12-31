import { state } from '../core/state.js';
import { els } from '../core/dom.js';
import { SUB_PARTS, LM_POLYGONS, EYE_LANDMARKS, getMarionettePolygons } from '../config/parts-config.js';
import { boxBlurGray, getCachedPartMask, getCachedPolyGroupMask, getMaskBounds, applyCanvasRotation } from './mask-engine.js';
import { buildFilteredSourceCanvas, warpMouthCorners } from './photo-engine.js';
import { getEditedRegion } from './region-edits.js';
import { getForegroundMaskWithFallback, getIllustrationBackgroundRegion } from './illustration-background.js';
import { getControlMaskSize, getControlMaskSettings } from './control-mask-size.js';
import { getVisibleAccessoryMask } from './face-accessory.js';
import { applySketchLineControls, buildEngraveInk } from './engrave-controls.js';
import { isAiOptimized, updateEngraveOptimization, updateSketchOptimization } from './optimization.js';
import { cleanOptimizedSketchTones, cleanSketchFacialHair, cleanSketchStrands, getOptimizedSketchSkinMask } from './sketch-tone.js';

let processRafId = null;
let isSketchDirty = false;
let engraveRafId = null;
let pendingStampUpdate;
let engraveDirty = false;
let photoFrame;
let sketchInputs;
let sketchPreparation;
let preparationTimer;
let preparationIdle;

export function pauseSketchPreparation() {
    clearTimeout(preparationTimer);
    preparationTimer = undefined;
    if (preparationIdle !== undefined) {
        window.cancelIdleCallback(preparationIdle);
        preparationIdle = undefined;
    }
}

function discardSketchPreparation() {
    pauseSketchPreparation();
    sketchPreparation = undefined;
}

export function prepareSketchWhileIdle() {
    if (state.currentTab !== 'photo' || !isSketchDirty || !photoFrame ||
        photoFrame.source !== state.sourceCanvasSafe || sketchPreparation?.result ||
        preparationTimer !== undefined || preparationIdle !== undefined) return;

    function prepare(deadline) {
        preparationTimer = preparationIdle = undefined;
        if (state.currentTab !== 'photo' || document.hidden || processRafId !== null ||
            photoFrame.source !== state.sourceCanvasSafe) return;
        const work = sketchPreparation ??= { frame: photoFrame, steps: buildSketch(photoFrame) };
        do {
            const next = work.steps.next();
            if (next.done) {
                work.result = next.value;
                return;
            }
        } while (deadline?.timeRemaining() > 8);
        scheduleStep();
    }

    function scheduleStep() {
        if (window.requestIdleCallback) preparationIdle = window.requestIdleCallback(prepare);
        else preparationTimer = setTimeout(prepare, 16);
    }

    // Restart the quiet period after photo edits so preparation does not compete with sliders.
    preparationTimer = setTimeout(() => {
        preparationTimer = undefined;
        scheduleStep();
    }, 160);
}

export function scheduleProcessImage(callbacks) {
    discardSketchPreparation();
    if (processRafId !== null) return;
    processRafId = requestAnimationFrame(() => {
        processRafId = null;
        processImage(callbacks);
    });
}

export function hasPendingSketch() {
    return Boolean(state.sourceCanvasSafe && (isSketchDirty || processRafId !== null));
}

export function deferScheduledImageProcessing() {
    if (processRafId === null) return;
    cancelAnimationFrame(processRafId);
    processRafId = null;
    isSketchDirty = true;
}

export function syncPendingSketchIfNeeded(callbacks, forceFullPipeline = true) {
    if ((processRafId !== null || (forceFullPipeline && isSketchDirty)) && state.sourceCanvasSafe) {
        processImage({ ...callbacks, forceFullPipeline, reusePreparedSketch: forceFullPipeline });
    }
}

function computeSketchGrayMap(grayOrig, w, h, cfg, edgeGray = grayOrig, skinMask = null) {
    const smoothGray = cfg.skin > 0 ? boxBlurGray(grayOrig, w, h, cfg.skin) : grayOrig;
    const blurGray = boxBlurGray(smoothGray, w, h, cfg.blur);
    const resGray = new Uint8ClampedArray(w * h);
    const shadeFactors = Float64Array.from({ length: 256 }, (_, value) =>
        Math.pow((cfg.shade > 0 ? Math.max(1, value) : value) / 255, -0.35 * cfg.shade));

    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            const gBase = smoothGray[i];
            const gBlur = blurGray[i];
            let dodge = gBlur <= 1 ? 255 : Math.min(255, (gBase * 255) / gBlur);
            dodge *= shadeFactors[gBase];

            let edgeMag = 0;
            if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && cfg.edge > 0) {
                const tl = edgeGray[i - w - 1], tc = edgeGray[i - w], tr = edgeGray[i - w + 1];
                const ml = edgeGray[i - 1], mr = edgeGray[i + 1];
                const bl = edgeGray[i + w - 1], bc = edgeGray[i + w], br = edgeGray[i + w + 1];
                const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
                const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
                edgeMag = Math.min(255, Math.sqrt(gx * gx + gy * gy) * 0.25 * cfg.edge);
            }
            const val = 255 - (255 - (dodge - edgeMag)) * cfg.contrast;
            let tone = val > 238 ? 255 : val;
            if (val > 225 && skinMask?.[i]) {
                // Ease skin highlights into white without a step at the sketch cutoff.
                const highlight = Math.min(1, (val - 225) / 30);
                const soft = val + (255 - val) * highlight * highlight;
                tone += (soft - tone) * skinMask[i] / 255;
            }
            resGray[i] = tone;
        }
    }
    return resGray;
}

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

export function scheduleEngravePreview(onStampUpdate) {
    pendingStampUpdate = onStampUpdate;
    engraveDirty = true;
    if (engraveRafId === null) {
        engraveRafId = requestAnimationFrame(() => {
            engraveRafId = null;
            if (state.currentTab === 'engrave' || state.currentTab === 'stamp') syncPendingEngravePreview();
        });
    }
}

export function syncPendingEngravePreview() {
    if (engraveRafId === null && !engraveDirty) return;
    renderEngravePreview();
}

export function renderEngravePreview(refreshStampImage = true, onStampUpdate = null) {
    refreshStampImage ||= engraveDirty || engraveRafId !== null || !state.engraveInk;
    if (engraveRafId !== null) cancelAnimationFrame(engraveRafId);
    engraveRafId = null;
    onStampUpdate ??= pendingStampUpdate;
    pendingStampUpdate = null;
    engraveDirty = false;
    if (!state.engraveGray) return;
    updateEngraveOptimization(state.lastSketchGray);
    const w = els.sketchCanvas.width;
    const h = els.sketchCanvas.height;
    const threshold = state.svgThresh;

    const r = parseInt(state.engraveColor.slice(1, 3), 16);
    const g = parseInt(state.engraveColor.slice(3, 5), 16);
    const b = parseInt(state.engraveColor.slice(5, 7), 16);

    if (els.engraveCanvas.width !== w) els.engraveCanvas.width = w;
    if (els.engraveCanvas.height !== h) els.engraveCanvas.height = h;
    const ctx = els.engraveCanvas.getContext('2d');
    const image = ctx.createImageData(w, h);

    if (refreshStampImage) {
        state.engraveInk = buildEngraveInk(state.engraveGray, w, h, threshold,
            getEngraveSourcePixels, isAiOptimized('engrave'));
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
    state.engraveEraseRedo = [];
    const angle = state.photoPartConfigs.all.angle;
    if (engraveGeometry?.photo !== state.sourceCanvasSafe || engraveGeometry.width !== w ||
        engraveGeometry.height !== h || engraveGeometry.angle !== angle) state.engraveErased = null;
    engraveGeometry = { photo: state.sourceCanvasSafe, width: w, height: h, angle };
    engraveDirty = true;
    if (state.currentTab === 'engrave' || state.currentTab === 'stamp') renderEngravePreview(true, onStampUpdate);
}

function refreshPhotoFrame() {
    const source = state.sourceCanvasSafe;
    const removeBackground = els.bgRemoveChk.checked;
    const settings = JSON.stringify([
        source.width, source.height, state.segMaskW, state.segMaskH,
        state.photoPartConfigs, state.photoPartEnabled, getControlMaskSettings('photo'),
        state.showFaceAccessories, removeBackground
    ]);
    const inputs = [source, state.detectedFaces, state.segMaskRaw, getEditedRegion('accessory'),
        removeBackground ? getEditedRegion('background') ?? getIllustrationBackgroundRegion() : null, settings];
    if (photoFrame && inputs.every((value, i) => value === photoFrame.inputs[i])) return photoFrame;

    const filtered = buildFilteredSourceCanvas();
    const { width, height } = filtered;
    if (els.origCanvas.width !== width) els.origCanvas.width = width;
    if (els.origCanvas.height !== height) els.origCanvas.height = height;
    const ctx = els.origCanvas.getContext('2d');
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(filtered, 0, 0, width, height);
    photoFrame = { source, inputs, width, height, removeBackground, ctx };

    if (removeBackground) {
        readSketchSource(photoFrame, getForegroundMaskWithFallback(width, height));
        ctx.putImageData(photoFrame.image, 0, 0);
    }
    els.origCanvas.dispatchEvent(new Event('faceline:photo-redrawn'));
    return photoFrame;
}

function getEngraveSourcePixels() {
    const { ctx, width, height, removeBackground, image } = photoFrame;
    if (!removeBackground) return image.data;
    return photoFrame.compositedPixels ??= ctx.getImageData(0, 0, width, height).data;
}

function readSketchSource(frame, foreground = null) {
    if (frame.gray) return;
    const { width, height, ctx } = frame;
    const image = ctx.getImageData(0, 0, width, height);
    const gray = new Uint8ClampedArray(width * height);
    const { data } = image;
    for (let i = 0; i < gray.length; i++) {
        const idx = i * 4;
        const sourceAlpha = data[idx + 3] / 255;
        const alpha = foreground ? foreground[i] / 255 * sourceAlpha : sourceAlpha;
        if (foreground) data[idx + 3] = Math.round(alpha * 255);
        const white = 255 * (1 - alpha);
        gray[i] = Math.round(
            0.299 * (data[idx] * alpha + white) +
            0.587 * (data[idx + 1] * alpha + white) +
            0.114 * (data[idx + 2] * alpha + white)
        );
    }
    Object.assign(frame, { image, gray });
}

function getSketchInputs(gray, w, h, accessory, forehead, optimizeSkin) {
    const noseEnabled = state.partEnabled.nose;
    if (sketchInputs?.gray === gray && sketchInputs.accessory === accessory &&
        sketchInputs.forehead === forehead && sketchInputs.optimizeSkin === optimizeSkin &&
        sketchInputs.noseEnabled === noseEnabled) return sketchInputs;

    const skin = optimizeSkin ? getOptimizedSketchSkinMask(w, h, accessory, forehead) :
        forehead && accessory ? forehead.map((alpha, i) => alpha * (1 - accessory[i] / 255)) : forehead;
    let edges = gray;
    if (optimizeSkin) {
        const radius = Math.max(2, Math.round(state.sourceCanvasSafe.width * 0.0025));
        const smoothed = boxBlurGray(gray, w, h, radius);
        edges = gray.map((value, i) => value + (smoothed[i] - value) * skin[i] / 255);
    }
    sketchInputs = { gray, accessory, forehead, optimizeSkin, noseEnabled, skin, edges, maps: new WeakMap() };
    return sketchInputs;
}

const maskBounds = new WeakMap();

function getPartGrayMap(inputs, mask, w, h, cfg) {
    const { gray, edges, skin, maps } = inputs;
    const key = mask ?? gray;
    const settings = [cfg.skin, cfg.blur, cfg.contrast, cfg.shade, cfg.edge];
    const cached = maps.get(key);
    if (cached && settings.every((value, i) => value === cached.settings[i])) return cached;
    if (!mask) {
        const result = { settings, pixels: computeSketchGrayMap(gray, w, h, cfg, edges, skin) };
        maps.set(key, result);
        return result;
    }

    if (!maskBounds.has(mask)) maskBounds.set(mask, getMaskBounds(mask, w, h, 0));
    const bounds = maskBounds.get(mask);
    if (!bounds) return null;
    const pad = Math.ceil((cfg.skin || 0) + (cfg.blur || 0)) + 2;
    const x0 = Math.max(0, bounds.x0 - pad);
    const y0 = Math.max(0, bounds.y0 - pad);
    const cw = Math.min(w - 1, bounds.x1 + pad) - x0 + 1;
    const ch = Math.min(h - 1, bounds.y1 + pad) - y0 + 1;
    const subGray = new Uint8ClampedArray(cw * ch);
    const subEdges = edges === gray ? subGray : new Uint8ClampedArray(cw * ch);
    const subSkin = skin ? new Uint8ClampedArray(cw * ch) : null;
    for (let y = 0; y < ch; y++) {
        const start = (y0 + y) * w + x0;
        subGray.set(gray.subarray(start, start + cw), y * cw);
        if (subEdges !== subGray) subEdges.set(edges.subarray(start, start + cw), y * cw);
        if (subSkin) subSkin.set(skin.subarray(start, start + cw), y * cw);
    }
    const pixels = computeSketchGrayMap(subGray, cw, ch, cfg, subEdges, subSkin);
    const result = { settings, pixels, x0, y0, cw, ch };
    maps.set(key, result);
    return result;
}

function* buildSketch(frame) {
    const { width: w, height: h, removeBackground } = frame;
    const origW = state.sourceCanvasSafe.width;
    readSketchSource(frame);
    const { gray: grayOrig, image: { data: origData } } = frame;
    updateSketchOptimization(origData, grayOrig, w, h);
    yield;
    const accessoryMask = getVisibleAccessoryMask(w, h);
    const optimizeSketch = isAiOptimized('sketch');
    const forehead = state.detectedFaces?.length ? getCachedPartMask('forehead', w, h, 'sketch') : null;
    const optimizeSkin = optimizeSketch && state.partEnabled.face && Boolean(forehead);
    const inputs = getSketchInputs(grayOrig, w, h, accessoryMask, forehead, optimizeSkin);
    yield;
    const baseGray = getPartGrayMap(inputs, null, w, h, state.partConfigs.all).pixels;
    const finalGray = new Float32Array(baseGray);
    yield;

    if (state.detectedFaces || state.segMaskRaw) {
        for (const part of SUB_PARTS) {
            if (!state.partEnabled[part]) continue;
            const cfg = state.partConfigs[part];
            const pMask = getCachedPartMask(part === 'chin' ? 'chinJawline' : part, w, h, 'sketch');
            const map = getPartGrayMap(inputs, pMask, w, h, cfg);
            if (!map) continue;
            const { pixels: pSubGray, x0, y0, cw, ch } = map;
            for (let yy = 0; yy < ch; yy++) {
                const fullRow = (y0 + yy) * w + x0;
                const subRow = yy * cw;
                for (let xx = 0; xx < cw; xx++) {
                    const fullIdx = fullRow + xx;
                    const alpha = pMask[fullIdx] / 255;
                    if (alpha > 0) {
                        finalGray[fullIdx] = finalGray[fullIdx] * (1 - alpha) + pSubGray[subRow + xx] * alpha;
                    }
                }
            }
            yield;
        }
    }

    if (optimizeSketch) {
        cleanOptimizedSketchTones(finalGray, w, h, accessoryMask);
        yield;
    }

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

    const { hairDetail, hairSpacing } = state.partConfigs.hair;
    const { browDetail, browSpacing } = state.partConfigs.eyebrows;
    cleanSketchStrands(finalGray, w, h, 'hair', hairDetail, hairSpacing);
    cleanSketchStrands(finalGray, w, h, 'eyebrows', browDetail, browSpacing);
    cleanSketchFacialHair(finalGray, w, h);
    if (state.partEnabled.mouth) {
        warpMouthCorners(finalGray, w, h, 'sketch', state.partConfigs.mouth, 1, accessoryMask);
    }
    applySketchLineControls(finalGray, w, h, accessoryMask, origData);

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

    return new Uint8ClampedArray(finalGray);
}

export function processImage({
    onStampUpdate, onDimensionUpdate, forceFullPipeline = false, reusePreparedSketch = false
} = {}) {
    if (!state.sourceCanvasSafe) return;
    if (processRafId !== null) {
        cancelAnimationFrame(processRafId);
        processRafId = null;
    }
    pauseSketchPreparation();
    const frame = refreshPhotoFrame();
    if (!reusePreparedSketch || sketchPreparation?.frame !== frame) sketchPreparation = undefined;
    if (!forceFullPipeline && state.currentTab === 'photo') {
        isSketchDirty = true;
        prepareSketchWhileIdle();
        onDimensionUpdate?.();
        return;
    }

    const { width: w, height: h } = frame;
    const steps = sketchPreparation?.steps ?? buildSketch(frame);
    let gray = sketchPreparation?.result;
    if (!gray) {
        let next = steps.next();
        while (!next.done) next = steps.next();
        gray = next.value;
    }
    sketchPreparation = undefined;
    isSketchDirty = false;
    if (els.sketchCanvas.width !== w) els.sketchCanvas.width = w;
    if (els.sketchCanvas.height !== h) els.sketchCanvas.height = h;
    state.lastSketchGray = gray;
    state.sketchEraseHistory = [];

    redrawSketchAndEngraveFromGray(onStampUpdate);
    if (onDimensionUpdate) onDimensionUpdate();
}
