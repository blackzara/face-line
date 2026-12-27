import { state, initSketchConfigs, initPhotoConfigs, invalidateImageCaches } from '../core/state.js';
import { els } from '../core/dom.js';
import { ALL_PARTS, SVG_PART_DEFAULTS, LM_POLYGONS, getMarionettePolygons } from '../config/parts-config.js';
import { getCachedPartMask, getCachedPolyGroupMask } from './mask-engine.js';

export async function initAI() {
    try {
        const localBase = new URL('./ai', document.baseURI).href;
        const mod = await import(localBase + '/vision_bundle.mjs');
        const vision = await mod.FilesetResolver.forVisionTasks(localBase);

        state.faceLandmarker = await mod.FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: localBase + '/face_landmarker.task',
                delegate: 'CPU'
            },
            runningMode: 'IMAGE',
            numFaces: 5
        });

        try {
            state.hairSegmenter = await mod.ImageSegmenter.createFromOptions(vision, {
                baseOptions: {
                    modelAssetPath: localBase + '/selfie_multiclass_256x256.tflite',
                    delegate: 'CPU'
                },
                runningMode: 'IMAGE',
                outputCategoryMask: true,
                outputConfidenceMasks: false
            });
        } catch (segErr) {
            console.warn('배경/헤어 분할 모델 로드 실패:', segErr);
        }

        state.aiReady = true;
        if (els.input) els.input.disabled = false;
        if (els.fileLabel) els.fileLabel.classList.remove('disabled');
        if (els.fileText) els.fileText.textContent = '사진 선택';
    } catch (e) {
        console.error('로컬 AI 로드 실패:', e);
        state.aiReady = false;
        if (els.fileText) els.fileText.textContent = 'AI 로드 실패 (로컬 서버 실행 필요)';
    }
}

/**
 * 사진 업로드 시 AI 좌표(얼굴 랜드마크 + 헤어/배경 마스크)만 추출 (보정값은 0으로 유지)
 */
export function runAiDetection() {
    state.detectedFaces = null;
    state.segMaskRaw = null;
    invalidateImageCaches();

    if (!state.sourceCanvasSafe) return;

    if (state.faceLandmarker) {
        try {
            const res = state.faceLandmarker.detect(state.sourceCanvasSafe);
            if (res && res.faceLandmarks && res.faceLandmarks.length) {
                state.detectedFaces = res.faceLandmarks;
            }
        } catch (e) {
            console.error('얼굴 랜드마크 감지 오류:', e);
        }
    }

    if (state.hairSegmenter) {
        try {
            const segRes = state.hairSegmenter.segment(state.sourceCanvasSafe);
            if (segRes && segRes.categoryMask) {
                state.segMaskW = segRes.categoryMask.width;
                state.segMaskH = segRes.categoryMask.height;
                state.segMaskRaw = new Uint8Array(segRes.categoryMask.getAsUint8Array());
            }
        } catch (e) {
            console.error('배경 분할 실행 오류:', e);
        }
    }
}

function getRegionStats(gray, data, w, h, lm, indices) {
    const points = indices.map((idx) => ({ x: lm[idx].x * w, y: lm[idx].y * h }));
    return getPixelRegionStats(gray, data, w, h, points);
}

function getPixelRegionStats(gray, data, w, h, points, mask) {
    let minX = points ? w : 0, maxX = points ? 0 : w - 1;
    let minY = points ? h : 0, maxY = points ? 0 : h - 1;
    points?.forEach((pt) => {
        const px = Math.round(pt.x), py = Math.round(pt.y);
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
    });
    minX = Math.max(1, minX); maxX = Math.min(w - 2, maxX);
    minY = Math.max(1, minY); maxY = Math.min(h - 2, maxY);

    let minV = 255, maxV = 0, sum = 0, texSum = 0, redSum = 0, cnt = 0;
    for (let yy = minY; yy <= maxY; yy++) {
        for (let xx = minX; xx <= maxX; xx++) {
            const i = yy * w + xx;
            if (mask && mask[i] < 128) continue;
            const v = gray[i];
            if (v < minV) minV = v;
            if (v > maxV) maxV = v;
            sum += v;
            texSum += Math.abs(4 * v - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w]);
            if (data) {
                const idx4 = i * 4;
                redSum += data[idx4] - (data[idx4 + 1] + data[idx4 + 2]) * 0.5;
            }
            cnt++;
        }
    }
    return cnt > 0
        ? { min: minV, max: maxV, avg: sum / cnt, contrast: maxV - minV, texture: texSum / cnt, redness: redSum / cnt }
        : null;
}

/**
 * 귀 영역의 헤어 가림 여부 및 노출 비율·홍조 진단 (피부색 + 헤어 마스크 교차 판별)
 */
function analyzeEarVisibilityAndRedness(data, w, h, lm, cheekRedness) {
    const p234 = lm.at(234), p454 = lm.at(454), p10 = lm.at(10), p152 = lm.at(152);
    const faceW = Math.hypot((p454.x - p234.x) * w, (p454.y - p234.y) * h);
    const faceH = Math.hypot((p152.x - p10.x) * w, (p152.y - p10.y) * h);
    const erx = Math.max(4, faceW * 0.11);
    const ery = Math.max(6, faceH * 0.18);

    const earCenters = Array.of(
        { cx: p234.x * w - erx * 0.7, cy: p234.y * h + faceH * 0.04 },
        { cx: p454.x * w + erx * 0.7, cy: p454.y * h + faceH * 0.04 }
    );

    let totalSamples = 0, visibleSkinSamples = 0, earRedSum = 0;

    earCenters.forEach((ec) => {
        const x0 = Math.max(0, Math.floor(ec.cx - erx));
        const x1 = Math.min(w - 1, Math.ceil(ec.cx + erx));
        const y0 = Math.max(0, Math.floor(ec.cy - ery));
        const y1 = Math.min(h - 1, Math.ceil(ec.cy + ery));

        for (let yy = y0; yy <= y1; yy++) {
            for (let xx = x0; xx <= x1; xx++) {
                const nx = (xx - ec.cx) / erx;
                const ny = (yy - ec.cy) / ery;
                if (nx * nx + ny * ny > 1) continue;
                totalSamples++;

                // 헤어 마스크(1)가 덮고 있으면 제외
                if (state.segMaskRaw && state.segMaskW > 0 && state.segMaskH > 0) {
                    const sx = Math.min(state.segMaskW - 1, Math.floor((xx / w) * state.segMaskW));
                    const sy = Math.min(state.segMaskH - 1, Math.floor((yy / h) * state.segMaskH));
                    if (state.segMaskRaw[sy * state.segMaskW + sx] === 1) continue;
                }

                const idx4 = (yy * w + xx) * 4;
                const r = data[idx4], g = data[idx4 + 1], b = data[idx4 + 2];
                // 피부톤 범위 판별 (YCbCr 근사)
                const isSkinTone = (r > 65 && g > 40 && b > 25 && r > g && r > b && Math.abs(r - g) > 10);
                if (isSkinTone) {
                    visibleSkinSamples++;
                    earRedSum += r - (g + b) * 0.5;
                }
            }
        }
    });

    const visibleRatio = totalSamples > 0 ? visibleSkinSamples / totalSamples : 0;
    const avgEarRed = visibleSkinSamples > 0 ? earRedSum / visibleSkinSamples : cheekRedness;
    return {
        isEarVisible: visibleRatio >= 0.28,
        visibleRatio,
        excessRedness: Math.max(0, avgEarRed - cheekRedness)
    };
}

/**
 * [2단계] 원본 사진(Color) 정밀 진단 -> 사진 탭 최적화
 */
export function applyRecommendedPhotoSettings() {
    if (!state.sourceCanvasSafe) return;
    initPhotoConfigs();

    const w = state.sourceCanvasSafe.width;
    const h = state.sourceCanvasSafe.height;
    const data = state.sourceCanvasSafe.getContext('2d').getImageData(0, 0, w, h).data;
    const gray = new Uint8ClampedArray(w * h);

    let sumLuma = 0;
    for (let i = 0; i < w * h; i++) {
        const idx4 = i * 4;
        const yVal = Math.round(0.299 * data[idx4] + 0.587 * data[idx4 + 1] + 0.114 * data[idx4 + 2]);
        gray[i] = yVal;
        sumLuma += yVal;
    }

    const avgLuma = sumLuma / Math.max(1, w * h);
    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
    const step5 = (v) => Math.round(v / 5) * 5;

    // 노출 상태에 따라 어두운 사진만 밝기를 보정하고, 이미 밝은 사진은 과노출 방지
    if (avgLuma < 138) {
        const darkFactor = clamp((138 - avgLuma) / 70, 0, 1);
        state.photoPartConfigs.all.filter = 'brightSoft';
        state.photoPartConfigs.all.bright = Math.round(102 + darkFactor * 18);
        state.photoPartConfigs.all.contrast = 104;
    } else {
        state.photoPartConfigs.all.filter = 'none';
        state.photoPartConfigs.all.bright = 100;
        state.photoPartConfigs.all.contrast = 102;
    }
    state.photoPartConfigs.all.sharp = 12;

    if (state.detectedFaces && state.detectedFaces.length > 0) {
        const lm = state.detectedFaces.at(0);
        const cheekStats = getRegionStats(gray, data, w, h, lm, LM_POLYGONS.cheeksL.concat(LM_POLYGONS.cheeksR));
        const foreheadStats = getPixelRegionStats(gray, data, w, h, null, getCachedPartMask('forehead', w, h));
        const glabellaStats = getRegionStats(gray, data, w, h, lm, LM_POLYGONS.glabella);
        const eyeWrinkleStats = getRegionStats(gray, data, w, h, lm, LM_POLYGONS.crowFeetL.concat(LM_POLYGONS.crowFeetR));
        const underEyeStats = getRegionStats(gray, data, w, h, lm, LM_POLYGONS.underEyeL.concat(LM_POLYGONS.underEyeR));
        const nasolabialStats = getRegionStats(gray, data, w, h, lm, LM_POLYGONS.nasolabialL.concat(LM_POLYGONS.nasolabialR));
        const marionetteMask = getCachedPolyGroupMask('marionette', getMarionettePolygons, w, h, Math.max(3, Math.round(w * 0.007)));
        const marionetteStats = getPixelRegionStats(gray, data, w, h, getMarionettePolygons(lm, w, h).flat(), marionetteMask);
        const chinStats = getPixelRegionStats(gray, data, w, h, null, getCachedPartMask('chinJawline', w, h, 'photo'));

        // 실제 피부 질감(texture)에 비례한 스무딩 & 톤업 (깨끗한 피부는 최소 보정)
        const skinTex = cheekStats ? cheekStats.texture : 8;
        const smoothAmt = step5(clamp(((skinTex - 4.5) / 12) * 45, 10, 45));
        const skinDarkness = cheekStats ? clamp((155 - cheekStats.avg) / 70, 0, 1) : 0.3;
        const toneAmt = step5(clamp(8 + skinDarkness * 22, 5, 30));

        Array.of('cheeks', 'forehead', 'chin', 'nose').forEach((p) => {
            state.photoPartConfigs[p].smooth = smoothAmt;
            state.photoPartConfigs[p].toneup = toneAmt;
        });

        // 주름 깊이(고주파 질감) 실측 기반 자동 완화
        const calcWrinkleAmt = (st) => st ? step5(clamp(((st.texture - 5.0) / 13) * 45, 0, 45)) : 15;
        state.photoPartConfigs.forehead.foreheadWrinkle = calcWrinkleAmt(foreheadStats);
        state.photoPartConfigs.eyebrows.glabellaWrinkle = calcWrinkleAmt(glabellaStats);
        state.photoPartConfigs.eyes.eyeWrinkle = calcWrinkleAmt(eyeWrinkleStats);
        state.photoPartConfigs.nose.nasolabialSmooth = calcWrinkleAmt(nasolabialStats);
        state.photoPartConfigs.mouth.marionetteSmooth = calcWrinkleAmt(marionetteStats);

        // 다크서클 완화 (볼 대비 눈밑 명도 차이 측정)
        if (cheekStats && underEyeStats) {
            const dcDiff = Math.max(0, cheekStats.avg - underEyeStats.avg);
            state.photoPartConfigs.eyes.toneup = step5(clamp((dcDiff / 32) * 35, 0, 35));
        }

        // 눈 · 눈썹 · 입 · 턱 · 목 · 머리
        state.photoPartConfigs.eyes.sharp = 22;
        state.photoPartConfigs.eyes.contrast = 110;
        state.photoPartConfigs.eyebrows.contrast = 108;
        state.photoPartConfigs.eyebrows.sharp = 15;

        state.photoPartConfigs.mouth.tint = 18;
        state.photoPartConfigs.mouth.whiten = 15;
        state.photoPartConfigs.mouth.smile = 10;

        if (chinStats && chinStats.contrast < 85) {
            state.photoPartConfigs.chin.shade = -15;
        }
        state.photoPartConfigs.neck.smooth = Math.max(10, smoothAmt - 5);
        state.photoPartConfigs.neck.neckWrinkle = 20;
        state.photoPartConfigs.neck.toneup = Math.max(5, toneAmt - 5);

        state.photoPartConfigs.hair.contrast = 110;
        state.photoPartConfigs.hair.sharp = 15;

        // 귀 노출 및 홍조 판별
        const earInfo = analyzeEarVisibilityAndRedness(data, w, h, lm, cheekStats ? cheekStats.redness : 20);
        if (earInfo.isEarVisible) {
            state.photoPartConfigs.ears.warmth = -step5(clamp((earInfo.excessRedness / 20) * 30, 0, 30));
            state.photoPartConfigs.ears.toneup = Math.max(5, toneAmt - 5);
        } else {
            state.photoPartConfigs.ears.warmth = 0;
            state.photoPartConfigs.ears.toneup = 0;
        }
    }
}

/**
 * [3단계] 연필 스케치 선(Line) 밀도 & 5대 핵심 부위(눈·코·입·귀·턱) + 눈동자 선명도 정밀 진단
 */
/**
 * [3단계] 연필 스케치 선(Line) 밀도 & 5대 핵심 부위(눈·코·입·귀·턱) + 눈동자 선명도 정밀 진단
 */
export function analyzeAndOptimizeConfigs() {
    if (!state.sourceCanvasSafe) return;
    const w = state.sourceCanvasSafe.width;
    const h = state.sourceCanvasSafe.height;
    const data = state.sourceCanvasSafe.getContext('2d').getImageData(0, 0, w, h).data;
    const gray = new Uint8ClampedArray(w * h);

    let sumLuma = 0;
    for (let i = 0; i < w * h; i++) {
        const idx4 = i * 4, a = data[idx4 + 3] / 255;
        const yVal = Math.round(
            0.299 * (data[idx4] * a + 255 * (1 - a)) +
            0.587 * (data[idx4 + 1] * a + 255 * (1 - a)) +
            0.114 * (data[idx4 + 2] * a + 255 * (1 - a))
        );
        gray[i] = yVal;
        sumLuma += yVal;
    }

    const avgLuma = sumLuma / (w * h);
    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
    const round1 = (v) => Math.round(v * 10) / 10;
    const roundHalf = (v) => Math.round(v * 2) / 2;

    const opt = {};
    ALL_PARTS.forEach((p) => { opt[p] = { ...SVG_PART_DEFAULTS[p] }; });

    let faceRatio = 0.45;
    if (state.detectedFaces && state.detectedFaces.length > 0) {
        const lm = state.detectedFaces.at(0);
        const p234 = lm.at(234), p454 = lm.at(454);
        faceRatio = Math.hypot((p454.x - p234.x) * w, (p454.y - p234.y) * h) / Math.max(1, w);
    }

    const sizeScale = clamp(faceRatio / 0.42, 0.55, 1.35);
    ALL_PARTS.forEach((p) => { opt[p].blur = Math.round(clamp(opt[p].blur * sizeScale, 2, 35)); });

    if (state.detectedFaces && state.detectedFaces.length > 0) {
        const lm = state.detectedFaces.at(0);
        const cheekStats = getRegionStats(gray, data, w, h, lm, LM_POLYGONS.cheeksL.concat(LM_POLYGONS.cheeksR));

        // 1. 눈 & 눈동자 선명도(빛점 보강) 정밀 판별
        const eyeStats = getRegionStats(gray, null, w, h, lm, LM_POLYGONS.eyesL.concat(LM_POLYGONS.eyesR));
        if (eyeStats) {
            const eyeOpenH = Math.abs(lm.at(145).y - lm.at(159).y) * h;
            const eyeW = Math.hypot((lm.at(33).x - lm.at(133).x) * w, (lm.at(33).y - lm.at(133).y) * h);
            const openRatio = eyeW > 0 ? eyeOpenH / eyeW : 0.25;
            const isClosedEye = openRatio < 0.04;
            const isNarrowEye = !isClosedEye && openRatio < 0.20;

            opt.eyes.blur = isNarrowEye ? 1 : (faceRatio < 0.35 ? 2 : 3);
            opt.eyes.skin = 0.0;
            const eyeNorm = clamp((eyeStats.avg - 65) / 85, 0, 1);
            const darkGuard = (eyeStats.min < 40 || isNarrowEye) ? 0.25 : 0;
            opt.eyes.shade = round1(0.5 - clamp(0.50 + eyeNorm * 0.25 - darkGuard * 0.5, 0.5, 0.95));
            opt.eyes.contrast = round1(clamp(1.00 + eyeNorm * 0.45 - darkGuard, 0.85, 1.8));
            opt.eyes.edge = round1(clamp(isNarrowEye ? 2.5 : (2.00 + eyeNorm * 0.70), 1.6, 3.0));

            if (!isClosedEye) {
                const irisIndices = lm.length > 473 ? Array.of(468, 473) : Array.of(159, 386);
                let irisSum = 0, irisCnt = 0;
                irisIndices.forEach((idx) => {
                    const pt = lm.at(idx);
                    const ix = clamp(Math.round(pt.x * w), 1, w - 2);
                    const iy = clamp(Math.round(pt.y * h), 1, h - 2);
                    irisSum += gray[iy * w + ix];
                    irisCnt++;
                });
                const avgIrisLuma = irisCnt > 0 ? irisSum / irisCnt : 128;
                opt.eyes.pupilSharp = (avgIrisLuma < 125 || eyeStats.contrast < 110) ? 75 : 40;
            } else {
                opt.eyes.pupilSharp = 0;
            }
        }

        // 2. 코 윤곽
        const noseStats = getRegionStats(gray, null, w, h, lm, LM_POLYGONS.nose);
        if (noseStats) {
            const noseNorm = clamp((noseStats.avg - 80) / 90, 0, 1);
            opt.nose.shade = round1(0.5 - clamp(0.60 + noseNorm * 0.30, 0.5, 1.2));
            opt.nose.contrast = round1(clamp(1.05 + noseNorm * 0.35, 0.9, 1.8));
            opt.nose.edge = round1(clamp(1.40 + noseNorm * 0.45, 1.0, 2.4));
        }

        // 3. 입 윤곽
        const mouthStats = getRegionStats(gray, null, w, h, lm, LM_POLYGONS.mouth);
        if (mouthStats) {
            const mouthNorm = clamp((mouthStats.avg - 75) / 85, 0, 1);
            const openGuard = mouthStats.min < 45 ? 0.1 : 0;
            opt.mouth.shade = round1(0.5 - clamp(0.55 + mouthNorm * 0.35 - openGuard, 0.5, 1.2));
            opt.mouth.contrast = round1(clamp(1.05 + mouthNorm * 0.40 - openGuard, 0.9, 1.9));
            opt.mouth.edge = round1(clamp(1.60 + mouthNorm * 0.45, 1.2, 2.5));
        }

        // 4. 턱선 외곽 윤곽 (전체 임계값은 건드리지 않고 턱 부위 마스크만 핀셋 강화)
        const chinStats = getPixelRegionStats(gray, null, w, h, null, getCachedPartMask('chinJawline', w, h, 'sketch'));
        if (chinStats) {
            const lowEdgeNorm = clamp((105 - chinStats.contrast) / 65, 0, 1);
            opt.chin.blur = 4;
            opt.chin.edge = round1(clamp(2.20 + lowEdgeNorm * 0.80, 2.1, 3.0));
            opt.chin.contrast = round1(clamp(1.50 + lowEdgeNorm * 0.35, 1.45, 1.85));
            opt.chin.shade = -0.55;
        }

        // 5. 귀 윤곽 (머리카락에 가려지지 않고 드러난 경우에만 선명화)
        const earInfo = analyzeEarVisibilityAndRedness(data, w, h, lm, cheekStats ? cheekStats.redness : 20);
        if (earInfo.isEarVisible) {
            opt.ears.edge = 2.0;
            opt.ears.contrast = 1.35;
            opt.ears.skin = 1.5;
        } else {
            opt.ears.edge = 1.2;
            opt.ears.contrast = 1.10;
            opt.ears.skin = 3.0;
        }

        // 피부 잡티(모공) 정돈
        if (cheekStats) {
            const texNorm = clamp((cheekStats.texture - 5) / 14, 0, 1);
            opt.all.skin = roundHalf(clamp(1.5 + texNorm * 4.0, 1.0, 7.0));
            opt.cheeks.skin = roundHalf(clamp(3.0 + texNorm * 5.5, 2.0, 10.0));
            opt.forehead.skin = roundHalf(clamp(3.0 + texNorm * 5.5, 2.0, 10.0));
            opt.chin.skin = roundHalf(clamp(2.0 + texNorm * 4.5, 1.5, 8.0));
        }
    }

    if (state.segMaskRaw && state.segMaskW > 0 && state.segMaskH > 0) {
        let hairSum = 0, hairCnt = 0;
        for (let i = 0; i < state.segMaskRaw.length; i++) {
            if (state.segMaskRaw[i] === 1) {
                const gy = Math.min(h - 1, Math.floor(Math.floor(i / state.segMaskW) * (h / state.segMaskH)));
                const gx = Math.min(w - 1, Math.floor((i % state.segMaskW) * (w / state.segMaskW)));
                hairSum += gray[gy * w + gx];
                hairCnt++;
            }
        }
        if (hairCnt > 20) {
            const hairNorm = clamp(((hairSum / hairCnt) - 35) / 115, 0, 1);
            opt.hair.shade = round1(0.5 - clamp(0.55 + hairNorm * 0.65, 0.5, 1.4));
            opt.hair.contrast = round1(clamp(1.00 + hairNorm * 0.75, 0.9, 2.0));
            opt.hair.edge = round1(clamp(2.10 + hairNorm * 0.40, 1.8, 2.8));
        }
    }

    // 전체 깔끔함을 유지하던 기존 임계값(약 185) 및 대비로 원복
    const lumaNorm = clamp((avgLuma - 80) / 110, 0, 1);
    state.aiRecommendedThresh = Math.round(clamp(162 + lumaNorm * 35, 150, 205) / 5) * 5;
    opt.all.contrast = round1(clamp(1.15 + lumaNorm * 0.35, 1.0, 1.8));
    opt.all.shade = round1(0.5 - clamp(0.80 + lumaNorm * 0.25, 0.7, 1.3));

    state.aiRecommendedConfigs = opt;
    initSketchConfigs(true);
}
