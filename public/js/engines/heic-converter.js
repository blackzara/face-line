const converterUrl = new URL('../vendor/heic2any/heic2any.min.js', import.meta.url);
let pendingConverter;

function loadConverter() {
    if (window.heic2any) return Promise.resolve(window.heic2any);
    pendingConverter ??= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = converterUrl.href;
        const fail = () => {
            script.remove();
            reject(new Error('HEIC 변환기를 불러오지 못했습니다.'));
        };
        script.onload = () => window.heic2any ? resolve(window.heic2any) : fail();
        script.onerror = fail;
        document.head.appendChild(script);
    }).catch((error) => {
        pendingConverter = null;
        throw error;
    });
    return pendingConverter;
}

export function isHeicFile(file) {
    return /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);
}

export async function convertHeicToJpeg(file, quality = 0.9) {
    const convert = await loadConverter();
    const result = await convert({ blob: file, toType: 'image/jpeg', quality });
    return Array.isArray(result) ? result[0] : result;
}
