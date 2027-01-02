import { ALL_PARTS, SVG_PART_DEFAULTS, createDefaultPhotoPartConfig } from '../config/parts-config.js';
import { ENGRAVE_SLIDER, ENGRAVE_SLIDERS_BY_PART, SKETCH_LINE_CONTROLS_BY_PART } from '../config/sliders-config.js';

export const state = {
    // 현재 활성 탭과 슬라이드 인덱스
    currentTab: 'photo',
    currentSlide: 0,

    // 현재 선택된 보정 목록 ('all' | 'hair' | 'eyes' ...)
    currentPart: 'all',

    // 사진 탭 / 연필 스케치 탭 설정 및 부위 활성화 상태
    photoPartConfigs: {},
    photoPartEnabled: {},
    partConfigs: {},
    partEnabled: {},
    engravePartConfigs: {},
    engravePartEnabled: {},

    // 각인용 SVG & 도장 설정
    svgThresh: ENGRAVE_SLIDER.defaultValue,
    engraveColor: '#000000',
    stampColor: '#000000',
    stampPreset: 'custom',
    stampFill: false,
    stampLayers: [],
    stampTextPlacementIndex: 0,
    stampInvert: false,
    activeStampLayerId: null,
    stampMeta: null,

    // 이미지 버퍼 및 AI 모델 데이터
    aiReady: false,
    faceLandmarker: null,
    hairSegmenter: null,
    sourceCanvasSafe: null,
    showFaceAccessories: true,
    detectedFaces: null,
    segMaskRaw: null,
    segMaskW: 0,
    segMaskH: 0,

    // 픽셀 그레이스케일 버퍼 (연필 스케치 -> 각인 SVG -> 도장 단방향 파이프라인)
    lastSketchGray: null,
    engraveGray: null,
    engraveInk: null,
    stampGray: null,
    stampLayoutGray: null,

    // 지우개 상태 및 단계별 실행 취소 스택
    eraserMode: false,
    coloringTool: 'crayon',
    sketchEraserSize: 12,
    coloringEraserSize: 12,
    stampEraserSize: 12,
    sketchEraseHistory: [],
    engraveEraseHistory: [],
    engraveEraseRedo: [],
    engraveErased: null,
    stampEraseHistory: [],
    stampEraseRedo: [],
    stampErased: null,

    // 마스크 캐시
    cachedPartMasks: {},
    cachedFgMask: null,
    cachedMaskKey: '',

    // 뷰어 줌/팬 및 물리 치수 단위
    zoomScale: 1,
    zoomPanX: 0,
    zoomPanY: 0,
    sizeUnitIdx: 0, // 0: px, 1: mm, 2: cm
    lastDimPx: { w: 0, h: 0 }
};

export function isColoringPreview() {
    return state.currentTab === 'coloring';
}

export function invalidateImageCaches() {
    state.cachedPartMasks = {};
    state.cachedFgMask = null;
    state.cachedMaskKey = '';
}

export function initSketchConfigs() {
    ALL_PARTS.forEach((p) => {
        const lineControls = SKETCH_LINE_CONTROLS_BY_PART[p];
        state.partConfigs[p] = {
            ...SVG_PART_DEFAULTS[p],
            ...Object.fromEntries(lineControls.map(({ key }) => [key, 0]))
        };
        state.partEnabled[p] = true;
    });
    state.partConfigs.all.skin = 0;
    state.partConfigs.all.lineThreshold = ENGRAVE_SLIDER.defaultValue;
}

export function initPhotoConfigs() {
    ALL_PARTS.forEach((p) => {
        state.photoPartConfigs[p] = createDefaultPhotoPartConfig();
        state.photoPartEnabled[p] = true;
    });
}

export function initEngraveConfigs() {
    for (const [part, controls] of Object.entries(ENGRAVE_SLIDERS_BY_PART)) {
        state.engravePartConfigs[part] = Object.fromEntries(controls.map(({ key, defaultValue = 0 }) => [key, defaultValue]));
        state.engravePartEnabled[part] = true;
    }
}

// 초기 실행 시 기본값 세팅
initSketchConfigs();
initPhotoConfigs();
initEngraveConfigs();

