const PAGE_MARGIN_MM = 5;
const CUT_GAP_MM = 4;

function getInkBounds(canvas) {
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (data[(y * width + x) * 4 + 3] === 0) continue;
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = y;
        }
    }
    return right < left ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function drawStampSheet(ctx, paper, stamp, preset, hasPhoto, hasWatermark) {
    const bounds = preset ? { x: 0, y: 0, width: stamp.width, height: stamp.height } : getInkBounds(stamp);
    if (!bounds) return;

    const paperFit = hasPhoto ? 0.95 : 1;
    const mmPerPixel = Math.min(paper.width / stamp.width, paper.height / stamp.height) * paperFit;
    const stampWidth = preset?.width ?? bounds.width * mmPerPixel;
    const stampHeight = preset?.height ?? bounds.height * mmPerPixel;
    const watermarkSpace = hasWatermark ? 12 : PAGE_MARGIN_MM;
    const right = paper.width - PAGE_MARGIN_MM;
    const bottom = paper.height - watermarkSpace;
    const fit = Math.min(1, (right - PAGE_MARGIN_MM) / stampWidth, (bottom - PAGE_MARGIN_MM) / stampHeight);
    const width = stampWidth * fit;
    const height = stampHeight * fit;
    const columns = Math.floor((right - PAGE_MARGIN_MM + CUT_GAP_MM + 1e-6) / (width + CUT_GAP_MM));
    const rows = Math.floor((bottom - PAGE_MARGIN_MM + CUT_GAP_MM + 1e-6) / (height + CUT_GAP_MM));

    ctx.save();
    ctx.scale(ctx.canvas.width / paper.width, ctx.canvas.height / paper.height);
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            const x = PAGE_MARGIN_MM + column * (width + CUT_GAP_MM);
            const y = PAGE_MARGIN_MM + row * (height + CUT_GAP_MM);
            ctx.drawImage(stamp, bounds.x, bounds.y, bounds.width, bounds.height, x, y, width, height);
        }
    }
    ctx.restore();
}
