export const DEFAULT_PAPER_IMAGE_SCALE = 90;

const PAPER_SIZES = new Map([
    ['a3', [297, 420]],
    ['a4', [210, 297]],
    ['a5', [148, 210]],
    ['letter', [215.9, 279.4]]
]);

export function getPaperSize(name, orientation, image) {
    const size = PAPER_SIZES.get(name);
    if (!size) return null;
    const [short, long] = size;
    const landscape = orientation === 'landscape' || (orientation === 'auto' && image.width > image.height);
    return landscape ? { width: long, height: short } : { width: short, height: long };
}

export function fitImageOnPage(image, pageWidth, pageHeight, scalePercent = DEFAULT_PAPER_IMAGE_SCALE) {
    const scale = Math.min(pageWidth / image.width, pageHeight / image.height) * (scalePercent / 100);
    const width = image.width * scale;
    const height = image.height * scale;
    return { x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height };
}

export function makePaperCanvas(source, paper, dpi, whiteBackground) {
    const pixelsPerMm = dpi / 25.4;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(paper.width * pixelsPerMm);
    canvas.height = Math.round(paper.height * pixelsPerMm);
    const placement = fitImageOnPage(source, canvas.width, canvas.height, paper.scalePercent);
    const ctx = canvas.getContext('2d');
    if (whiteBackground) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, placement.x, placement.y, placement.width, placement.height);
    return canvas;
}

function pngChunkCrc(bytes) {
    let crc = 0xffffffff;
    for (const value of bytes) {
        crc ^= value;
        for (let bit = 0; bit < 8; bit++) {
            crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}

export async function encodePaperPng(canvas, dpi) {
    const png = await new Promise((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG를 만들 수 없습니다.')), 'image/png');
    });
    const bytes = new Uint8Array(await png.arrayBuffer());
    const input = new DataView(bytes.buffer);
    const density = new Uint8Array(21);
    const chunk = new DataView(density.buffer);
    const pixelsPerMeter = Math.round(dpi / 0.0254);
    chunk.setUint32(0, 9);
    density.set([112, 72, 89, 115], 4); // pHYs
    chunk.setUint32(8, pixelsPerMeter);
    chunk.setUint32(12, pixelsPerMeter);
    density[16] = 1;
    chunk.setUint32(17, pngChunkCrc(density.subarray(4, 17)));

    const headerEnd = 8 + 12 + input.getUint32(8);
    const parts = [bytes.subarray(0, headerEnd), density];
    for (let offset = headerEnd; offset < bytes.length;) {
        const next = offset + 12 + input.getUint32(offset);
        // 브라우저가 기록한 해상도 청크를 교체하고 나머지 청크는 그대로 복사한다.
        if (input.getUint32(offset + 4) !== 0x70485973) parts.push(bytes.subarray(offset, next));
        offset = next;
    }
    return new Blob(parts, { type: 'image/png' });
}
