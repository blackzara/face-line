export const SUB_PARTS = ['face', 'hair', 'eyebrows', 'eyes', 'nose', 'mouth', 'ears', 'cheeks', 'chin', 'neck', 'forehead'];
export const ALL_PARTS = ['all', ...SUB_PARTS];

/**
 * 사진 & 연필 스케치 탭 공통 주름 명칭 정의
 */
export const WRINKLE_LABELS = {
    eyebrows: '미간 주름',
    forehead: '이마 주름',
    eyes:     '눈밑&눈꼬리 주름',
    nose:     '팔자 주름',
    mouth:    '구각 주름',
    neck:     '목 주름'
};

/**
 * 연필 스케치 탭 보정 목록별 기본 파라미터
 */
export const SVG_PART_DEFAULTS = {
    all:      { blur: 10, contrast: 1.35, shade: -0.45, edge: 1.8, skin: 3.5, wrinkleFade: 0, pupilSharp: 0 },
    face:     { blur: 10, contrast: 1.35, shade: -0.45, edge: 1.8, skin: 0.0, wrinkleFade: 0, pupilSharp: 0 },
    hair:     { blur: 5,  contrast: 1.15, shade: -0.20, edge: 2.2, skin: 0.0, wrinkleFade: 0, pupilSharp: 0, hairDetail: 0, hairSpacing: 0 },
    eyebrows: { blur: 5,  contrast: 1.35, shade: -0.35, edge: 2.0, skin: 0.0, wrinkleFade: 0, pupilSharp: 0, browDetail: 0, browSpacing: 0 },
    eyes:     { blur: 2,  contrast: 1.10, shade: -0.05, edge: 2.2, skin: 0.0, wrinkleFade: 0, pupilSharp: 0 },
    nose:     { blur: 7,  contrast: 1.15, shade: -0.25, edge: 1.6, skin: 3.0, wrinkleFade: 0, pupilSharp: 0 },
    mouth:    { blur: 5,  contrast: 1.20, shade: -0.25, edge: 1.8, skin: 1.5, wrinkleFade: 0, pupilSharp: 0, mustacheDots: 0, mouthWidth: 0, smile: 0 },
    ears:     { blur: 8,  contrast: 1.25, shade: -0.35, edge: 1.6, skin: 2.5, wrinkleFade: 0, pupilSharp: 0 },
    cheeks:   { blur: 14, contrast: 1.20, shade: -0.30, edge: 0.7, skin: 6.0, wrinkleFade: 0, pupilSharp: 0 },
    chin:     { blur: 11, contrast: 1.25, shade: -0.35, edge: 1.4, skin: 4.0, wrinkleFade: 0, pupilSharp: 0, beardDots: 0 },
    neck:     { blur: 13, contrast: 1.15, shade: -0.25, edge: 1.1, skin: 5.0, wrinkleFade: 0, pupilSharp: 0 },
    forehead: { blur: 14, contrast: 1.20, shade: -0.30, edge: 0.7, skin: 6.0, wrinkleFade: 0, pupilSharp: 0 }
};

/**
 * 사진 탭 보정 목록별 기본 파라미터 생성기
 */
export function createDefaultPhotoPartConfig() {
    return {
        filter: 'none', bright: 100, contrast: 100, sharp: 0, angle: 0, shade: 0,
        smooth: 0, blemish: 0, toneup: 0, warmth: 0, blush: 0, tint: 0, whiten: 0,
        smile: 0, mouthWidth: 0, eyeCorner: 0, eyeWrinkle: 0,
        nasolabialSmooth: 0, marionetteSmooth: 0, neckWrinkle: 0,
        glabellaWrinkle: 0, foreheadWrinkle: 0
    };
}

/**
 * MediaPipe FaceLandmarker 478개 랜드마크 기반 부위별 폴리곤 인덱스
 */
const toNums = (s) => s.split(',').map(Number);

export const LM_POLYGONS = {
    faceOval:         toNums('10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109'),
    eyebrowsL:        toNums('70,63,105,66,107,55,65,52,53,46'),
    eyebrowsR:        toNums('300,293,334,296,336,285,295,282,283,276'),
    glabella:         toNums('107,66,69,109,10,338,299,296,336,285,417,168,193,55'),
    eyesL:            toNums('33,246,161,160,159,158,157,173,133,155,154,153,145,144,163,7'),
    eyesR:            toNums('362,398,384,385,386,387,388,466,263,249,390,373,374,380,381,382'),
    crowFeetL:        toNums('130,35,143,156,70,46,53,52,65,124,116,123,117,111,226'),
    crowFeetR:        toNums('359,265,372,383,300,276,283,282,295,353,345,352,346,340,446'),
    underEyeL:        toNums('33,7,163,144,145,153,154,155,133,243,112,26,22,23,24,110,25,130,226,31,228,229,230,231,232,233'),
    underEyeR:        toNums('263,249,390,373,374,380,381,382,362,463,341,256,252,253,254,339,255,359,446,261,448,449,450,451,452,453'),
    // 양쪽 콧방울 바깥을 돌아 코밑 중앙까지 이어지는 윤곽.
    nose:             toNums('168,193,245,114,217,198,209,49,129,64,98,97,2,326,327,294,358,279,429,420,437,343,465,417'),
    mouth:            toNums('61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146'),
    mouthCornerL:     toNums('186,92,165,39,40,185,61,146,91,181,84,43,106,182,57,212,216'),
    mouthCornerR:     toNums('410,322,391,269,270,409,291,375,321,405,314,273,335,406,287,432,436'),
    cheeksL:          toNums('116,117,118,119,120,100,142,203,206,216,212,214,192,213,147,123'),
    cheeksR:          toNums('345,346,347,348,349,329,371,423,426,436,432,434,416,433,376,352'),
    chin:             toNums('204,194,32,140,176,148,152,377,400,369,262,418,424,313,18,83'),
    jawlineL:         toNums('172,136,150,149,176,148,152'),
    jawlineR:         toNums('152,377,400,378,379,365,397'),
    forehead:         toNums('10,338,297,332,284,251,389,356,300,293,334,296,336,9,107,66,105,63,70,127,162,21,54,103,67,109'),
    foreheadUpper:    toNums('127,162,21,54,103,67,109,10,338,297,332,284,251,389,356'),
    nasolabialL:      toNums('49,209,198,217,126,142,203,206,216,212,202,57,186,92,165,98,64'),
    nasolabialR:      toNums('279,429,420,437,355,371,423,426,436,432,422,287,410,322,391,327,294')
};

export const EYE_LANDMARKS = [
    { poly: LM_POLYGONS.eyesL, irisCenter: 468, irisEdges: [469, 470, 471, 472], inner: 133, outer: 33 },
    { poly: LM_POLYGONS.eyesR, irisCenter: 473, irisEdges: [474, 475, 476, 477], inner: 362, outer: 263 }
];

const upperLipEdge = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291];
const noseBaseEdge = [327, 326, 2, 97, 98];

export function getUpperLipSkinPolygons(landmarks, width, height) {
    // Leave a margin inside the skin band at both the lip edge and the base of the nose.
    const marginX = (landmarks[2].x - landmarks[0].x) * 0.18;
    const marginY = (landmarks[2].y - landmarks[0].y) * 0.18;
    const lipSide = upperLipEdge.map((index) => ({
        x: (landmarks[index].x + marginX) * width,
        y: (landmarks[index].y + marginY) * height
    }));
    const noseSide = noseBaseEdge.map((index) => ({
        x: (landmarks[index].x - marginX) * width,
        y: (landmarks[index].y - marginY) * height
    }));
    return [[...lipSide, ...noseSide]];
}

// 입꼬리에서 바깥쪽으로는 입 너비, 아래쪽으로는 입에서 턱끝까지의 거리를 기준으로 잡는다.
const MARIONETTE_BAND = [
    [0.03, 0.03], [0.10, 0.02], [0.17, 0.13], [0.22, 0.42],
    [0.22, 0.67], [0.17, 0.86], [0.10, 0.88], [0.05, 0.73],
    [0.03, 0.51], [-0.01, 0.26], [-0.02, 0.12]
];

export function getMarionettePolygons(landmarks, width, height) {
    const left = landmarks[61];
    const right = landmarks[291];
    const chin = landmarks[152];
    const dx = (right.x - left.x) * width;
    const dy = (right.y - left.y) * height;
    const mouthWidth = Math.hypot(dx, dy);
    if (mouthWidth < 1) return [];

    const downX = -dy / mouthWidth;
    const downY = dx / mouthWidth;
    const chinDistance = (chin.x - left.x) * width * downX + (chin.y - left.y) * height * downY;
    if (chinDistance < 1) return [];

    return [left, right].map((corner, side) => {
        const outward = side === 0 ? -1 : 1;
        return MARIONETTE_BAND.map(([across, down]) => ({
            x: corner.x * width + outward * across * dx + down * chinDistance * downX,
            y: corner.y * height + outward * across * dy + down * chinDistance * downY
        }));
    });
}
