export const els = {
    appContainer:     document.getElementById('appContainer'),
    input:            document.getElementById('imageInput'),
    fileLabel:        document.getElementById('fileUploadLabel'),
    fileText:         document.getElementById('fileUploadText'),
    bgRemoveChk:      document.getElementById('bgRemoveChk'),
    bgRemoveLabel:    document.getElementById('bgRemoveLabel'),
    sliderViewport:   document.getElementById('sliderViewport'),
    sliderTrack:      document.getElementById('sliderTrack'),
    origCanvas:       document.getElementById('origCanvas'),
    sketchCanvas:     document.getElementById('sketchCanvas'),
    coloringCanvas:   document.getElementById('coloringCanvas'),
    engraveCanvas:    document.getElementById('engraveCanvas'),
    stampCanvas:      document.getElementById('stampCanvas'),
    unitToggleBtn:    document.getElementById('unitToggleBtn'),
    dimWInput:        document.getElementById('dimWInput'),
    dimHInput:        document.getElementById('dimHInput'),
    zoomPctText:      document.getElementById('zoomPctText'),
    partBarWrap:      document.getElementById('partBarWrap'),
    partBar:          document.getElementById('partBar'),
    partPrevBtn:      document.getElementById('partPrevBtn'),
    partNextBtn:      document.getElementById('partNextBtn'),
    partDots:         document.getElementById('partDots'),
    dynamicCtrlWrap:  document.getElementById('dynamicCtrlWrap'),
    controlsSlider:   document.getElementById('controlsSlider'),
    ctrlPrevBtn:      document.getElementById('ctrlPrevBtn'),
    ctrlNextBtn:      document.getElementById('ctrlNextBtn'),
    ctrlDots:         document.getElementById('ctrlDots'),
    svgSection:       document.getElementById('svgSection'),
    stampShapeBox:    document.getElementById('stampShapeBox'),
    stampShapeSelect: document.getElementById('stampShapeSelect'),
    addStampLayerBtn: document.getElementById('addStampLayerBtn'),
    stampInvertBtn:   document.getElementById('stampInvertBtn'),
    stampLayerList:   document.getElementById('stampLayerList'),
    svgColorPicker:   document.getElementById('svgColorPicker'),
    svgColorHex:      document.getElementById('svgColorHex'),
    eraserSection:    document.getElementById('eraserSection'),
    eraserToggleBtn:  document.getElementById('eraserToggleBtn'),
    eraserSizeRange:  document.getElementById('eraserSizeRange'),
    eraserSizeVal:    document.getElementById('eraserSizeVal'),
    eraserResetBtn:   document.getElementById('eraserResetBtn'),
    eraserUndoBtn:    document.getElementById('eraserUndoBtn'),
    eraserRedoBtn:    document.getElementById('eraserRedoBtn'),
    aiOptimize:       document.getElementById('aiOptimizeBtn'),
    reset:            document.getElementById('resetBtn'),
    saveResult:       document.getElementById('saveResult'),
    printResult:      document.getElementById('printResult'),
    printSettingsDialog: document.getElementById('printSettingsDialog'),
    pngSaveDialog:    document.getElementById('pngSaveDialog'),
    formatSaveDialog: document.getElementById('formatSaveDialog')
};

/**
 * 가로 슬라이드 캐러셀 + 페이지 도트 네비게이션 초기화
 */
export function setupCarouselControls(scroller, prevBtn, nextBtn, dotsWrap, gapPx) {
    let totalPages = 1;
    let curPage = 0;

    const getVisibleItemsInfo = () => {
        const items = Array.from(scroller.children).filter((el) => getComputedStyle(el).display !== 'none');
        if (!items.length) return { count: 0, perView: 1, step: 100 };
        const vw = scroller.clientWidth || scroller.parentElement.clientWidth || 300;
        const itemW = items.at(0).getBoundingClientRect().width || items.at(0).offsetWidth || 100;
        const step = itemW + gapPx;
        const perView = Math.max(1, Math.min(items.length, Math.floor((vw + gapPx + 2) / step)));
        return { count: items.length, perView, step };
    };

    const updateUI = (pageIdx) => {
        curPage = Math.max(0, Math.min(totalPages - 1, pageIdx));
        dotsWrap.querySelectorAll('.mini-dot').forEach((d, i) => d.classList.toggle('active', i === curPage));
        prevBtn.disabled = curPage <= 0;
        nextBtn.disabled = curPage >= totalPages - 1;
    };

    const goPage = (pageIdx) => {
        const info = getVisibleItemsInfo();
        totalPages = Math.max(1, Math.ceil(info.count / info.perView));
        const target = Math.max(0, Math.min(totalPages - 1, pageIdx));
        const stepPx = info.perView * info.step;
        const left = target === totalPages - 1
            ? Math.max(0, scroller.scrollWidth - scroller.clientWidth)
            : target * stepPx;
        scroller.scrollTo({ left, behavior: 'smooth' });
        updateUI(target);
    };

    const rebuildDots = (targetPage = null) => {
        const info = getVisibleItemsInfo();
        totalPages = Math.max(1, Math.ceil(info.count / info.perView));
        if (targetPage !== null && typeof targetPage === 'number') {
            curPage = Math.max(0, Math.min(totalPages - 1, targetPage));
        } else if (curPage >= totalPages) {
            curPage = totalPages - 1;
        }
        dotsWrap.textContent = '';

        if (totalPages <= 1) {
            dotsWrap.style.visibility = 'hidden';
            prevBtn.disabled = true;
            nextBtn.disabled = true;
            return;
        }

        dotsWrap.style.visibility = 'visible';
        for (let i = 0; i < totalPages; i++) {
            const d = document.createElement('button');
            d.type = 'button';
            d.className = 'mini-dot' + (i === curPage ? ' active' : '');
            d.addEventListener('click', () => goPage(i));
            dotsWrap.appendChild(d);
        }

        const stepPx = info.perView * info.step;
        scroller.scrollLeft = curPage === totalPages - 1
            ? Math.max(0, scroller.scrollWidth - scroller.clientWidth)
            : curPage * stepPx;
        updateUI(curPage);
    };

    prevBtn.addEventListener('click', () => goPage(curPage - 1));
    nextBtn.addEventListener('click', () => goPage(curPage + 1));

    let scrollTimer = null;
    scroller.addEventListener('scroll', () => {
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => {
            const info = getVisibleItemsInfo();
            const stepPx = info.perView * info.step;
            const maxLeft = Math.max(1, scroller.scrollWidth - scroller.clientWidth);
            const approxPage = scroller.scrollLeft >= maxLeft - 8
                ? totalPages - 1
                : Math.round(scroller.scrollLeft / Math.max(1, stepPx));
            updateUI(approxPage);
        }, 70);
    }, { passive: true });

    window.addEventListener('resize', () => rebuildDots());

    rebuildDots.getPage = () => curPage;
    return rebuildDots;
}
