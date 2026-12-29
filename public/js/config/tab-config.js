/**
 * 탭별 UI 노출 및 동작 설정
 * - showAdjustList: 해당 탭에서 상단 '보정 목록' 바를 보여줄지 여부 (true / false)
 * - showEraser: 해당 탭에서 하단 '지우개' 툴을 보여줄지 여부
 */
export const TAB_CONFIG = {
    photo:    { idx: 0, id: 'photo',    label: '사진',       showAdjustList: true,  showEraser: false },
    sketch:   { idx: 1, id: 'sketch',   label: '스케치',     showAdjustList: true,  showEraser: false },
    coloring: { idx: 2, id: 'coloring', label: '색칠',       showAdjustList: false, showEraser: true  },
    engrave:  { idx: 3, id: 'engrave',  label: '각인',       showAdjustList: true,  showEraser: true  },
    stamp:    { idx: 4, id: 'stamp',    label: '도장',       showAdjustList: false, showEraser: true  }
};

export const TAB_LIST = Object.values(TAB_CONFIG);
export const TAB_BY_IDX = TAB_LIST;
