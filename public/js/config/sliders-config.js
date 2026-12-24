import { WRINKLE_LABELS } from './parts-config.js';

export const PHOTO_FILTERS = [
    { id: 'none',       name: '원본 (필터 없음)',      css: '' },
    { id: 'brightSoft', name: '화사한 톤업 (뽀샵)',    css: 'brightness(106%) contrast(103%) saturate(105%)' },
    { id: 'warmPeach',  name: '웜 복숭아 (생기)',      css: 'brightness(104%) sepia(12%) saturate(118%) hue-rotate(-6deg)' },
    { id: 'coolClean',  name: '쿨 클린 (맑은 톤)',     css: 'brightness(105%) contrast(106%) saturate(94%) hue-rotate(6deg)' },
    { id: 'vintage',    name: '감성 빈티지 필름',      css: 'contrast(94%) brightness(102%) sepia(22%) saturate(88%)' },
    { id: 'mono',       name: '클래식 흑백 무드',      css: 'grayscale(100%) contrast(112%)' }
];

/**
 * 사진 탭: 보정 목록별 제어 슬라이더 배열 스키마
 */
export const PHOTO_SLIDERS_BY_PART = {
    all: [
        { type: 'select', key: 'filter', label: '사진 분위기 필터', options: PHOTO_FILTERS },
        { key: 'bright',   label: '전체 밝기',   min: 50,  max: 160, step: 2, unit: '%' },
        { key: 'contrast', label: '명암 대비',   min: 50,  max: 160, step: 2, unit: '%' },
        { key: 'sharp',    label: '전체 선명도', min: 0,   max: 100, step: 5, unit: '%' },
        { key: 'angle',    label: '기울기 회전', min: -45, max: 45,  step: 1, unit: '°' }
    ],
    hair: [
        { key: 'contrast', label: '머릿결 윤기(대비)', min: 100, max: 160, step: 2, unit: '%' },
        { key: 'bright',   label: '머리톤 밝기',       min: 60,  max: 140, step: 2, unit: '%' },
        { key: 'sharp',    label: '모발 선명도',       min: 0,   max: 100, step: 5, unit: '%' }
    ],
    eyebrows: [
        { key: 'glabellaWrinkle', label: WRINKLE_LABELS.eyebrows, min: 0, max: 100, step: 5, unit: '%' },
        { key: 'contrast',        label: '눈썹 진하기(대비)',       min: 100, max: 165, step: 2, unit: '%' },
        { key: 'sharp',           label: '눈썹결 선명도',           min: 0,   max: 100, step: 5, unit: '%' }
    ],
    eyes: [
        { key: 'sharp',      label: '눈동자 또렷함',       min: 0,   max: 100, step: 5, unit: '%' },
        { key: 'contrast',   label: '눈빛 명암 대비',      min: 100, max: 160, step: 2, unit: '%' },
        { key: 'eyeCorner',  label: '눈꼬리(내림/올림)',   min: -50, max: 50,  step: 5, unit: '', showPlus: true },
        { key: 'eyeWrinkle', label: WRINKLE_LABELS.eyes,  min: 0,   max: 100, step: 5, unit: '%' },
        { key: 'toneup',     label: '눈가 다크서클 완화',  min: 0,   max: 100, step: 5, unit: '%' }
    ],
    nose: [
        { key: 'contrast',         label: '콧대 음영(입체감)',     min: 100, max: 150, step: 2, unit: '%' },
        { key: 'smooth',           label: '코 피부 매끈결(피지)',  min: 0,   max: 100, step: 5, unit: '%' },
        { key: 'nasolabialSmooth', label: WRINKLE_LABELS.nose,    min: 0,   max: 100, step: 5, unit: '%' }
    ],
    mouth: [
        { key: 'smile',            label: '입꼬리 올림(미소)',     min: 0,   max: 100, step: 5, unit: '%' },
        { key: 'marionetteSmooth', label: WRINKLE_LABELS.mouth,   min: 0,   max: 100, step: 5, unit: '%' },
        { key: 'tint',             label: '입술 생기(립 틴트)',    min: 0,   max: 100, step: 5, unit: '%' },
        { key: 'whiten',           label: '치아 미백',             min: 0,   max: 100, step: 5, unit: '%' },
        { key: 'contrast',         label: '입술 촉촉함(윤기)',     min: 100, max: 150, step: 2, unit: '%' }
    ],
    ears: [
        { key: 'warmth', label: '귀 붉은기(홍조) 완화', min: -50, max: 0,   step: 5, unit: '', showPlus: true },
        { key: 'toneup', label: '귀 톤 밝기',           min: 0,   max: 100, step: 5, unit: '%' }
    ],
    cheeks: [
        { key: 'smooth', label: '피부 매끈결(모공)', min: 0, max: 100, step: 5, unit: '%' },
        { key: 'toneup', label: '볼 화사함(톤업)',   min: 0, max: 100, step: 5, unit: '%' },
        { key: 'blush',  label: '생기 블러셔(홍조)', min: 0, max: 100, step: 5, unit: '%' }
    ],
    chin: [
        { key: 'smooth',   label: '턱선 매끈결',       min: 0,   max: 100, step: 5, unit: '%' },
        { key: 'toneup',   label: '턱 톤업(밝기)',     min: 0,   max: 100, step: 5, unit: '%' },
        { key: 'contrast', label: '턱선 음영(V라인)',  min: 100, max: 150, step: 2, unit: '%' }
    ],
    neck: [
        { key: 'neckWrinkle', label: WRINKLE_LABELS.neck, min: 0, max: 100, step: 5, unit: '%' },
        { key: 'smooth',      label: '목 피부결 정돈',    min: 0, max: 100, step: 5, unit: '%' },
        { key: 'toneup',      label: '목 톤 맞춤(밝기)',  min: 0, max: 100, step: 5, unit: '%' }
    ],
    forehead: [
        { key: 'foreheadWrinkle', label: WRINKLE_LABELS.forehead, min: 0, max: 100, step: 5, unit: '%' },
        { key: 'smooth',          label: '이마 매끈결(트러블)',   min: 0, max: 100, step: 5, unit: '%' },
        { key: 'toneup',          label: '이마 하이라이트(광채)', min: 0, max: 100, step: 5, unit: '%' }
    ]
};

/**
 * 연필 스케치 탭: 제어 슬라이더 배열 스키마
 */
export const SKETCH_SLIDERS = [
    // [기본 제어] 연필 스케치 탭의 모든 보정 목록에 공통 노출
    { key: 'blur',     label: '연필선 굵기 (블러)',    min: 1,   max: 35,   step: 1,   unit: 'px' },
    { key: 'contrast', label: '연필 진하기 (대비)',    min: 0.5, max: 3.0,  step: 0.1, unit: '배', fixed: 1 },
    { key: 'shade',    label: '음영',                 min: 0.5, max: 2.5,  step: 0.1, unit: '',   fixed: 1 },
    { key: 'edge',     label: '윤곽선 강조',          min: 0,   max: 4.0,  step: 0.1, unit: '',   fixed: 1 },
    { key: 'skin',     label: '피부 잡티(모공) 정돈', min: 0,   max: 15.0, step: 0.5, unit: 'px', fixed: 1 },

    // [눈 전용 제어] 눈동자가 흐리거나 비어 보일 때 빛점(캐치라이트)이 포함된 눈동자 선명도 보강
    { key: 'pupilSharp', label: '눈동자 선명도', min: 0, max: 100, step: 5, unit: '%', visibleParts: ['eyes'] },

    // [주름 전용 제어] 선택된 부위에 맞는 주름 선 완화 슬라이더
    {
        key: 'wrinkleFade',
        label: '주름 선',
        min: 0,
        max: 100,
        step: 5,
        unit: '%',
        visibleParts: ['eyebrows', 'forehead', 'eyes', 'nose', 'mouth', 'neck'],
        partLabels: WRINKLE_LABELS
    }
];

/**
 * 각인용 SVG 탭: 선 추출 기준 슬라이더 스키마
 */
export const ENGRAVE_SLIDER = {
    key: 'svgThresh',
    label: '[각인용 SVG] 선 추출 기준',
    min: 80,
    max: 240,
    step: 5,
    unit: '',
    defaultValue: 185
};
