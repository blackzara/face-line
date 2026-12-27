import { optimizeColoringOutline } from './optimization.js';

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

export function renderColoringPage(source, target, photo, { angle, excluded, confirmRefresh }) {
    const { width, height } = source;
    const { data } = source.getContext('2d').getImageData(0, 0, width, height);
    const extracted = new Uint8Array(width * height);
    const thickness = Math.max(1, Math.round(Math.min(width, height) * 0.0025));
    const isInk = (x, y) => data[(y * width + x) * 4 + 3] >= 128;

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (!isInk(x, y)) continue;
            // 각인 영역의 경계와 가는 선만 남겨 넓은 부분은 색칠할 수 있게 비운다.
            let edge = x < thickness || x >= width - thickness || y < thickness || y >= height - thickness;
            for (let yy = y - thickness; !edge && yy <= y + thickness; yy++) {
                for (let xx = x - thickness; xx <= x + thickness; xx++) {
                    if (!isInk(xx, yy)) {
                        edge = true;
                        break;
                    }
                }
            }
            if (edge) extracted[y * width + x] = 255;
        }
    }
    const outline = optimizeColoringOutline(extracted, width, height, excluded);
    const last = coloringOutlines.get(target);
    const previous = last?.photo === photo ? last : null;
    if (previous && previous.width === width && previous.height === height && previous.angle === angle &&
        outline.every((value, index) => value === previous.baseOutline[index])) return true;
    if (previous?.fillCount && !confirmRefresh()) return false;

    target.width = width;
    target.height = height;
    const ctx = target.getContext('2d');
    const brush = previous?.brush && remapLayer(previous.brush, previous, width, height, angle, ctx);
    const erasures = previous?.erasures && remapLayer(previous.erasures, previous, width, height, angle, ctx);
    const visibleOutline = outline.slice();
    const image = ctx.createImageData(width, height);
    if (brush) image.data.set(brush);
    const pixels = new Uint32Array(image.data.buffer);
    for (let i = 0; i < outline.length; i++) {
        if (erasures?.[i * 4 + 3] >= 128) visibleOutline[i] = 0;
        if (!visibleOutline[i]) continue;
        pixels[i] = 0;
        image.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    coloringOutlines.set(target, {
        photo, width, height, angle, baseOutline: outline, outline: visibleOutline, brush, erasures,
        filled: null, fillCount: 0, strokeHistory: []
    });
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
    return true;
}

export function beginColoringStroke(target) {
    const drawing = coloringOutlines.get(target);
    return drawing ? { drawing, changes: new Map() } : null;
}

function rememberPixel(stroke, i, color, brush) {
    if (stroke.changes.has(i)) return;
    const { drawing } = stroke;
    stroke.changes.set(i, {
        color, outline: drawing.outline[i], brush: brush?.[i] ?? 0,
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
    const pixels = new Uint32Array(data.buffer);
    const brush = drawing.brush ??= new Uint8ClampedArray(target.width * target.height * 4);
    const brushPixels = new Uint32Array(brush.buffer);
    const { changes } = stroke;
    const newStroke = changes.size === 0;
    let changed = false;
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            const pixel = row * width + col;
            const i = (y + row) * target.width + x + col;
            if (!alpha[pixel] || drawing.outline[i]) continue;
            const sourceAlpha = alpha[pixel] / 255;
            rememberPixel(stroke, i, pixels[pixel], brushPixels);
            blendBrush(data, pixel * 4, color, sourceAlpha);
            blendBrush(brush, i * 4, color, sourceAlpha);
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
            rememberPixel(stroke, i, colors[pixel], brush);
            colors[pixel] = 0;
            if (outline[i]) erasures[i * 4 + 3] = 255;
            outline[i] = 0;
            if (brush) brush[i] = 0;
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
    const colors = new Uint32Array(image.data.buffer);
    const brush = drawing.brush && new Uint32Array(drawing.brush.buffer);
    for (const [i, previous] of changes) {
        colors[i] = previous.color;
        drawing.outline[i] = previous.outline;
        if (brush) brush[i] = previous.brush;
        if (drawing.erasures) drawing.erasures[i * 4 + 3] = previous.erased;
        if (drawing.filled) {
            drawing.fillCount += previous.filled - drawing.filled[i];
            drawing.filled[i] = previous.filled;
        }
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
    if (data[offset + 3] === 255 && data[offset] === red && data[offset + 1] === green && data[offset + 2] === blue) return;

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
        data[pixel] = red;
        data[pixel + 1] = green;
        data[pixel + 2] = blue;
        data[pixel + 3] = 255;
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
