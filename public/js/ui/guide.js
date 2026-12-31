const back = document.getElementById('guideBack');
const close = document.getElementById('guideClose');
const download = document.getElementById('guideDownload');
const languages = document.getElementById('guideLanguages');
const languageButtons = [...languages.querySelectorAll('[data-language]')];
const status = document.getElementById('guideStatus');
const guidePages = document.getElementById('guidePages');
const guides = {
    ko: {
        file: 'FaceLine-사용자-가이드.pdf',
        title: '사용자 가이드 | 페이스라인',
        label: '페이스라인 사용자 가이드',
        languageLabel: '가이드 언어',
        back: '돌아가기',
        close: '닫기',
        download: '가이드 PDF 다운로드',
        loading: '가이드를 불러오는 중입니다.',
        loadError: '가이드 PDF를 열지 못했습니다.',
        pageError: '가이드 페이지를 열지 못했습니다.',
        pageLabel: (number) => `${number}쪽`,
    },
    en: {
        file: 'FaceLine-User-Guide-EN.pdf',
        title: 'User Guide | FaceLine',
        label: 'FaceLine User Guide',
        languageLabel: 'Guide language',
        back: 'Back',
        close: 'Close',
        download: 'Download guide PDF',
        loading: 'Loading the guide.',
        loadError: 'Could not open the guide PDF.',
        pageError: 'Could not open this page.',
        pageLabel: (number) => `Page ${number}`,
    },
};
let activeGuide;

function returnToApp(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!document.referrer || history.length <= 1) return;
    const referrer = new URL(document.referrer);
    if (referrer.origin !== location.origin) return;
    const app = new URL(event.currentTarget.href);
    const directory = new URL('.', app);
    const appPaths = [app.pathname, directory.pathname];
    if (directory.pathname.endsWith('/public/')) appPaths.push(new URL('../', directory).pathname);
    if (!appPaths.includes(referrer.pathname)) return;
    event.preventDefault();
    history.back();
}

back.addEventListener('click', returnToApp);
close.addEventListener('click', returnToApp);

async function renderPage(sheet, page, viewport, guide) {
    try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.setAttribute('aria-hidden', 'true');
        await page.render({ canvas, viewport }).promise;
        sheet.prepend(canvas);
    } catch {
        const message = document.createElement('p');
        message.textContent = guide.pageError;
        sheet.prepend(message);
    }
}

function createSheet(page, guide) {
    const viewport = page.getViewport({ scale: 2 });
    const sheet = document.createElement('section');
    sheet.className = 'guide-sheet';
    sheet.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
    sheet.setAttribute('aria-label', guide.pageLabel(page.pageNumber));

    const text = document.createElement('p');
    text.className = 'guide-page-text';
    sheet.append(text);
    page.getTextContent().then(({ items }) => {
        text.textContent = items.map((item) => item.str ?? '').join(' ');
    }).catch(() => {});
    return [sheet, { page, viewport }];
}

function observeSheets(sheets, guide) {
    const observer = new IntersectionObserver((entries) => {
        for (const { target, isIntersecting } of entries) {
            if (!isIntersecting) continue;
            const { page, viewport } = sheets.get(target);
            observer.unobserve(target);
            renderPage(target, page, viewport, guide);
        }
    }, { rootMargin: '200px 0px' });

    for (const sheet of sheets.keys()) observer.observe(sheet);
    return observer;
}

async function showGuide(language) {
    if (activeGuide?.language === language) return;
    const previous = activeGuide;
    const reader = { language };
    const guide = guides[language];
    activeGuide = reader;
    previous?.observer?.disconnect();
    previous?.loadingTask?.destroy().catch(() => {});

    document.documentElement.lang = language;
    document.title = guide.title;
    guidePages.closest('main').setAttribute('aria-label', guide.label);
    languages.setAttribute('aria-label', guide.languageLabel);
    back.textContent = guide.back;
    close.textContent = guide.close;
    download.href = guide.file;
    download.title = guide.download;
    download.setAttribute('aria-label', guide.download);
    for (const button of languageButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.language === language));
    }
    guidePages.replaceChildren();
    status.textContent = guide.loading;
    status.hidden = false;
    if (previous) window.scrollTo(0, 0);

    try {
        const { getDocument, GlobalWorkerOptions } = await import('../vendor/pdfjs/pdf.min.mjs');
        if (reader !== activeGuide) return;
        GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
        reader.loadingTask = getDocument({ url: download.href, useWasm: false, isEvalSupported: false });
        const pdf = await reader.loadingTask.promise;
        const pages = await Promise.all(Array.from({ length: pdf.numPages }, (_, index) => pdf.getPage(index + 1)));
        if (reader !== activeGuide) return;

        const sheets = new Map(pages.map((page) => createSheet(page, guide)));
        guidePages.append(...sheets.keys());
        status.hidden = true;
        reader.observer = observeSheets(sheets, guide);
    } catch {
        if (reader === activeGuide) status.textContent = guide.loadError;
    }
}

for (const button of languageButtons) {
    button.addEventListener('click', () => {
        const { language } = button.dataset;
        const url = new URL(location.href);
        url.searchParams.set('lang', language);
        history.replaceState(history.state, '', url);
        showGuide(language);
    });
}

showGuide(new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'ko');
