import { buildColoringBase } from './coloring-outline.js';

const coloringOutlines = new WeakMap();

function remapLayer(pixels, previous, width, height, angle, ctx) {
    if (previous.width === width && previous.height === height && previous.angle === angle) return pixels;
    const layer = document.createElement('canvas');
    layer.width = previous.width;
    layer.height = previous.height;
    const layerCtx = layer.getContext('2d');
    layerCtx.putImageData(new ImageData(pixels, previous.width, previous.height), 0, 0);
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.rotate((angle - previous.angle) * Math.PI / 180);
    ctx.drawImage(layer, -previous.width / 2, -previous.height / 2);
    ctx.restore();
    const result = ctx.getImageData(0, 0, width, height).data;
    ctx.clearRect(0, 0, width, height);
    return result;
}

function composeColoringPixel(data, offset, drawing, i) {
    const pixel = i * 4;
    const shade = drawing.erasures?.[pixel + 3] ? 0 : drawing.shade[i];
    const paint = drawing.paint;
    const paintAlpha = paint?.[pixel + 3] ?? 0;
    const visiblePaint = paintAlpha * (1 - shade / 255);
    const alpha = shade + visiblePaint;
    const colorWeight = alpha ? visiblePaint / alpha : 0;
    for (let channel = 0; channel < 3; channel++) {
        data[offset + channel] = colorWeight ? paint[pixel + channel] * colorWeight : 0;
    }
    data[offset + 3] = alpha;
}

function redrawColoring(target, drawing) {
    const ctx = target.getContext('2d');
    const image = ctx.createImageData(target.width, target.height);
    if (drawing.paint || drawing.erasures) {
        for (let i = 0; i < drawing.outline.length; i++) composeColoringPixel(image.data, i * 4, drawing, i);
    } else {
        for (let i = 0; i < drawing.shade.length; i++) image.data[i * 4 + 3] = drawing.shade[i];
    }
    ctx.putImageData(image, 0, 0);
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
}

export function renderColoringPage({ gray, width, height }, target, photo, { angle, excluded, confirmRefresh }) {
    const { outline, shade } = buildColoringBase(gray, width, height, { angle, excluded });
    const last = coloringOutlines.get(target);
    const previous = last?.photo === photo ? last : null;
    if (previous && previous.width === width && previous.height === height && previous.angle === angle &&
        outline.every((value, index) => value === previous.baseOutline[index])) {
        if (!shade.every((value, index) => value === previous.shade[index])) {
            previous.shade = shade;
            redrawColoring(target, previous);
        }
        return true;
    }
    if (previous?.fillCount && !confirmRefresh()) return false;

    target.width = width;
    target.height = height;
    const ctx = target.getContext('2d');
    const brush = previous?.brush && remapLayer(previous.brush, previous, width, height, angle, ctx);
    const erasures = previous?.erasures && remapLayer(previous.erasures, previous, width, height, angle, ctx);
    const visibleOutline = outline.slice();
    for (let i = 0; i < outline.length; i++) {
        if (erasures?.[i * 4 + 3] >= 128) visibleOutline[i] = 0;
    }
    const drawing = {
        photo, width, height, angle, baseOutline: outline, outline: visibleOutline, shade, brush, erasures,
        paint: brush?.slice(),
        filled: null, fillCount: 0, strokeHistory: []
    };
    coloringOutlines.set(target, drawing);
    redrawColoring(target, drawing);
    return true;
}

export function beginColoringStroke(target) {
    const drawing = coloringOutlines.get(target);
    return drawing ? { drawing, changes: new Map() } : null;
}

function rememberPixel(stroke, i, paint, brush) {
    if (stroke.changes.has(i)) return;
    const { drawing } = stroke;
    stroke.changes.set(i, {
        paint: paint?.[i] ?? 0, outline: drawing.outline[i], brush: brush?.[i] ?? 0,
        erased: drawing.erasures?.[i * 4 + 3] ?? 0,
        filled: drawing.filled?.[i] ?? 0
    });
}

function blendBrush(data, offset, color, opacity) {
    const remaining = (data[offset + 3] / 255) * (1 - opacity);
    const total = opacity + remaining;
    for (let channel = 0; channel < 3; channel++) {
        data[offset + channel] = (color[channel] * opacity + data[offset + channel] * remaining) / total;
    }
    data[offset + 3] = total * 255;
}

function commitColoringPatch(target, ctx, image, x, y, stroke, newStroke) {
    if (newStroke) {
        const { strokeHistory } = stroke.drawing;
        if (strokeHistory.length >= 15) strokeHistory.shift();
        strokeHistory.push(stroke.changes);
    }
    ctx.putImageData(image, x, y);
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
}

export function paintColoringPatch(target, stroke, { x, y, width, height, alpha }, color) {
    const drawing = coloringOutlines.get(target);
    if (!stroke || drawing !== stroke.drawing) return;
    const ctx = target.getContext('2d');
    const image = ctx.getImageData(x, y, width, height);
    const { data } = image;
    const brush = drawing.brush ??= new Uint8ClampedArray(target.width * target.height * 4);
    const paint = drawing.paint ??= new Uint8ClampedArray(target.width * target.height * 4);
    const brushPixels = new Uint32Array(brush.buffer);
    const paintPixels = new Uint32Array(paint.buffer);
    const { changes } = stroke;
    const newStroke = changes.size === 0;
    let changed = false;
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            const pixel = row * width + col;
            const i = (y + row) * target.width + x + col;
            if (!alpha[pixel] || drawing.outline[i]) continue;
            const sourceAlpha = alpha[pixel] / 255;
            rememberPixel(stroke, i, paintPixels, brushPixels);
            blendBrush(paint, i * 4, color, sourceAlpha);
            blendBrush(brush, i * 4, color, sourceAlpha);
            composeColoringPixel(data, pixel * 4, drawing, i);
            changed = true;
        }
    }
    if (changed) commitColoringPatch(target, ctx, image, x, y, stroke, newStroke);
}

export function eraseColoringStroke(target, stroke, from, to, radius) {
    const drawing = coloringOutlines.get(target);
    if (!stroke || drawing !== stroke.drawing) return;
    const { width, height } = target;
    const x0 = Math.max(0, Math.floor(Math.min(from.x, to.x) - radius));
    const y0 = Math.max(0, Math.floor(Math.min(from.y, to.y) - radius));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(from.x, to.x) + radius));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(from.y, to.y) + radius));
    if (x0 > x1 || y0 > y1) return;

    const ctx = target.getContext('2d');
    const image = ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    const colors = new Uint32Array(image.data.buffer);
    const { outline } = drawing;
    const brush = drawing.brush && new Uint32Array(drawing.brush.buffer);
    const paint = drawing.paint && new Uint32Array(drawing.paint.buffer);
    const erasures = drawing.erasures ??= new Uint8ClampedArray(width * height * 4);
    const { changes } = stroke;
    const newStroke = changes.size === 0;
    const dx = to.x - from.x, dy = to.y - from.y;
    const lengthSq = dx * dx + dy * dy || 1;
    const radiusSq = radius * radius;
    let changed = false;
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            const i = y * width + x;
            const pixel = (y - y0) * image.width + x - x0;
            if (!image.data[pixel * 4 + 3] && !outline[i]) continue;
            const along = Math.max(0, Math.min(1, ((x - from.x) * dx + (y - from.y) * dy) / lengthSq));
            if ((x - from.x - dx * along) ** 2 + (y - from.y - dy * along) ** 2 > radiusSq) continue;
            rememberPixel(stroke, i, paint, brush);
            colors[pixel] = 0;
            if (outline[i] || drawing.shade[i]) erasures[i * 4 + 3] = 255;
            outline[i] = 0;
            if (brush) brush[i] = 0;
            if (paint) paint[i] = 0;
            if (drawing.filled?.[i]) {
                drawing.filled[i] = 0;
                drawing.fillCount--;
            }
            changed = true;
        }
    }
    if (changed) commitColoringPatch(target, ctx, image, x0, y0, stroke, newStroke);
}

export function undoColoringStroke(target) {
    const drawing = coloringOutlines.get(target);
    const changes = drawing?.strokeHistory.pop();
    if (!changes) return;
    const ctx = target.getContext('2d');
    const image = ctx.getImageData(0, 0, target.width, target.height);
    const brush = drawing.brush && new Uint32Array(drawing.brush.buffer);
    const paint = drawing.paint && new Uint32Array(drawing.paint.buffer);
    for (const [i, previous] of changes) {
        if (paint) paint[i] = previous.paint;
        drawing.outline[i] = previous.outline;
        if (brush) brush[i] = previous.brush;
        if (drawing.erasures) drawing.erasures[i * 4 + 3] = previous.erased;
        if (drawing.filled) {
            drawing.fillCount += previous.filled - drawing.filled[i];
            drawing.filled[i] = previous.filled;
        }
        composeColoringPixel(image.data, i * 4, drawing, i);
    }
    ctx.putImageData(image, 0, 0);
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
}

export function fillColoringRegion(target, x, y, color) {
    const { width, height } = target;
    const drawing = coloringOutlines.get(target);
    const outline = drawing?.outline;
    if (!outline || x < 0 || x >= width || y < 0 || y >= height) return;
    const start = y * width + x;
    if (outline[start]) return;

    const red = parseInt(color.slice(1, 3), 16);
    const green = parseInt(color.slice(3, 5), 16);
    const blue = parseInt(color.slice(5, 7), 16);
    const ctx = target.getContext('2d');
    const image = ctx.getImageData(0, 0, width, height);
    const { data } = image;
    const offset = start * 4;
    const paint = drawing.paint ??= new Uint8ClampedArray(width * height * 4);
    if (paint[offset + 3] === 255 && paint[offset] === red && paint[offset + 1] === green && paint[offset + 2] === blue) return;

    const visited = new Uint8Array(outline.length);
    const queue = new Int32Array(outline.length);
    const filled = drawing.filled ??= new Uint8Array(outline.length);
    const brush = drawing.brush && new Uint32Array(drawing.brush.buffer);
    let end = 0;
    function enqueue(i) {
        if (outline[i] || visited[i]) return;
        visited[i] = 1;
        queue[end++] = i;
    }

    enqueue(start);
    for (let head = 0; head < end; head++) {
        const i = queue[head];
        const column = i % width;
        const pixel = i * 4;
        paint[pixel] = red;
        paint[pixel + 1] = green;
        paint[pixel + 2] = blue;
        paint[pixel + 3] = 255;
        composeColoringPixel(data, pixel, drawing, i);
        if (brush) brush[i] = 0;
        if (!filled[i]) {
            filled[i] = 1;
            drawing.fillCount++;
        }
        if (column > 0) enqueue(i - 1);
        if (column < width - 1) enqueue(i + 1);
        if (i >= width) enqueue(i - width);
        if (i < outline.length - width) enqueue(i + width);
    }
    for (const stroke of drawing.strokeHistory) {
        for (const i of stroke.keys()) {
            if (visited[i]) stroke.delete(i);
        }
    }
    drawing.strokeHistory = drawing.strokeHistory.filter((stroke) => stroke.size);
    ctx.putImageData(image, 0, 0);
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
}
