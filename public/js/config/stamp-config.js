export const STAMP_IMAGE_MIN_SCALE = 10;
export const STAMP_IMAGE_MAX_SCALE = 500;
export const STAMP_PRINT_DPI = 300;

// Published impression dimensions in millimetres, in width × height order.
export const STAMP_PRESETS = {
    nameRound: { label: '이름도장 원 Ø15 mm', shape: 'circle', width: 15, height: 15 },
    nameOval: { label: '막도장 세로 타원 11 × 14 mm', shape: 'ovalV', width: 11, height: 14 },
    inspection: { label: '검사도장 정사각 12 × 12 mm', shape: 'rect', width: 12, height: 12 },
    officeSquare: { label: '업무용 정사각 20 × 20 mm', shape: 'rect', width: 20, height: 20 },
    officeSeal: { label: '회사 직인 정사각 30 × 30 mm', shape: 'rect', width: 30, height: 30 },
    documentSmall: { label: '계인 세로 타원 12 × 30 mm', shape: 'ovalV', width: 12, height: 30 },
    documentLarge: { label: '계인 세로 타원 15 × 35 mm', shape: 'ovalV', width: 15, height: 35 },
    nameplate: { label: '명판 직사각 47 × 18 mm', shape: 'rect', width: 47, height: 18 },
    imageRound: { label: '이미지 스탬프 원 Ø30 mm', shape: 'circle', width: 30, height: 30 },
    imageOvalSmall: { label: '가로 타원 스탬프 45 × 30 mm', shape: 'ovalH', width: 45, height: 30 },
    imageOvalLarge: { label: '가로 타원 스탬프 55 × 35 mm', shape: 'ovalH', width: 55, height: 35 }
};

export function clampStampImageScale(percent) {
    return Math.max(STAMP_IMAGE_MIN_SCALE, Math.min(STAMP_IMAGE_MAX_SCALE, Math.round(percent)));
}

export const SHAPE_NAMES = {
    circle:    '원',
    ovalH:     '타원 가로',
    ovalV:     '타원 세로',
    rect:      '사각',
    roundRect: '둥근 사각',
    diamond:   '마름모',
    hexagon:   '육각',
    octagon:   '팔각',
    cloud:     '구름',
    star:      '별',
    badge:     '톱니 배지',
    flower:    '꽃잎',
    ticket:    '티켓',
    heart:     '하트',
    shield:    '방패'
};

export const STAMP_FONTS = [
    { value: '"Malgun Gothic", "Apple SD Gothic Neo", sans-serif',          label: '고딕' },
    { value: '"Dotum", "Apple SD Gothic Neo", sans-serif',                  label: '돋움' },
    { value: '"HYHeadLine-Medium", "Arial Black", "Malgun Gothic", sans-serif', label: '굵은고딕' },
    { value: '"Batang", "AppleMyungjo", Georgia, serif',                    label: '명조' },
    { value: '"BatangChe", "AppleMyungjo", "Times New Roman", serif',       label: '정자명조' },
    { value: '"Gungsuh", "GungsuhChe", "궁서", serif',                      label: '궁서' },
    { value: '"GungsuhChe", "Gungsuh", "궁서체", serif',                    label: '고정궁서' },
    { value: '"Gulim", "Rounded Mplus 1c", sans-serif',                     label: '둥근돋움' },
    { value: '"Nanum Pen Script", "Bradley Hand", cursive',                 label: '손글씨' },
    { value: '"Georgia", "Times New Roman", serif',                         label: '영문명조' }
];
