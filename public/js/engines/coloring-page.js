import { buildColoringBase } from './coloring-outline.js';

const coloringOutlines = new WeakMap();
const MAX_COLORING_HISTORY = 30;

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
    const shade = drawing.shade[i];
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
    if (drawing.paint) {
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
        outline.every((value, index) => value === previous.outline[index])) {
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
    const drawing = {
        photo, width, height, angle, outline, shade, brush,
        paint: brush?.slice(),
        filled: null, fillCount: 0, undoHistory: [], redoHistory: [],
        edited: Boolean(brush?.some(Boolean))
    };
    coloringOutlines.set(target, drawing);
    redrawColoring(target, drawing);
    return true;
}

export function beginColoringStroke(target, deferHistory = false) {
    const drawing = coloringOutlines.get(target);
    return drawing ? { drawing, changes: new Map(), deferHistory } : null;
}

export function finishColoringStroke(target, stroke, cancel = false) {
    const drawing = coloringOutlines.get(target);
    if (!stroke?.deferHistory || stroke.drawing !== drawing || !stroke.changes.size) return;
    if (cancel) {
        const paint = new Uint32Array(drawing.paint.buffer);
        const brush = drawing.brush && new Uint32Array(drawing.brush.buffer);
        for (const [i, previous] of stroke.changes) restoreColoringPixel(drawing, i, previous, paint, brush);
        redrawColoring(target, drawing);
        return;
    }
    recordColoringEdit(drawing, stroke.changes);
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
}

function rememberPixel(stroke, i, paint, brush) {
    if (stroke.changes.has(i)) return;
    stroke.changes.set(i, coloringPixelState(stroke.drawing, i, paint, brush));
}

function coloringPixelState(drawing, i, paint, brush) {
    return {
        paint: paint?.[i] ?? 0, brush: brush?.[i] ?? 0,
        filled: drawing.filled?.[i] ?? 0
    };
}

function restoreColoringPixel(drawing, i, previous, paint, brush) {
    if (paint) paint[i] = previous.paint;
    if (brush) brush[i] = previous.brush;
    if (drawing.filled) {
        drawing.fillCount += previous.filled - drawing.filled[i];
        drawing.filled[i] = previous.filled;
    }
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
    if (newStroke && !stroke.deferHistory) recordColoringEdit(stroke.drawing, stroke.changes);
    ctx.putImageData(image, x, y);
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
}

function pushColoringHistory(history, entry) {
    if (history.length >= MAX_COLORING_HISTORY) history.shift();
    history.push(entry);
}

function recordColoringEdit(drawing, changes) {
    const { undoHistory, redoHistory } = drawing;
    pushColoringHistory(undoHistory, { changes, edited: drawing.edited });
    drawing.edited = true;
    redoHistory.length = 0;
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
    if (!stroke || drawing !== stroke.drawing || !drawing.paint) return;
    const { width, height } = target;
    const x0 = Math.max(0, Math.floor(Math.min(from.x, to.x) - radius));
    const y0 = Math.max(0, Math.floor(Math.min(from.y, to.y) - radius));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(from.x, to.x) + radius));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(from.y, to.y) + radius));
    if (x0 > x1 || y0 > y1) return;

    const ctx = target.getContext('2d');
    const image = ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    const brush = drawing.brush && new Uint32Array(drawing.brush.buffer);
    const paint = new Uint32Array(drawing.paint.buffer);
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
            if (!paint[i]) continue;
            const along = Math.max(0, Math.min(1, ((x - from.x) * dx + (y - from.y) * dy) / lengthSq));
            if ((x - from.x - dx * along) ** 2 + (y - from.y - dy * along) ** 2 > radiusSq) continue;
            rememberPixel(stroke, i, paint, brush);
            if (brush) brush[i] = 0;
            paint[i] = 0;
            if (drawing.filled?.[i]) {
                drawing.filled[i] = 0;
                drawing.fillCount--;
            }
            composeColoringPixel(image.data, pixel * 4, drawing, i);
            changed = true;
        }
    }
    if (changed) commitColoringPatch(target, ctx, image, x0, y0, stroke, newStroke);
}

export function undoColoringStroke(target) {
    stepColoringHistory(target, 'undoHistory', 'redoHistory');
}

export function redoColoringStroke(target) {
    stepColoringHistory(target, 'redoHistory', 'undoHistory');
}

export function resetColoringEdits(target) {
    const drawing = coloringOutlines.get(target);
    if (!drawing) return;
    Object.assign(drawing, { brush: null, paint: null, filled: null, fillCount: 0, edited: false });
    drawing.undoHistory.length = 0;
    drawing.redoHistory.length = 0;
    redrawColoring(target, drawing);
}

export function getColoringHistoryAvailability(target) {
    const drawing = coloringOutlines.get(target);
    const undo = Boolean(drawing?.undoHistory.length);
    const redo = Boolean(drawing?.redoHistory.length);
    return { reset: Boolean(drawing?.edited) || undo || redo, undo, redo };
}

function stepColoringHistory(target, from, to) {
    const drawing = coloringOutlines.get(target);
    const entry = drawing?.[from].pop();
    if (!entry) return;
    const { changes, edited } = entry;
    entry.edited = drawing.edited;
    drawing.edited = edited;
    pushColoringHistory(drawing[to], entry);
    const ctx = target.getContext('2d');
    const image = ctx.getImageData(0, 0, target.width, target.height);
    const brush = drawing.brush && new Uint32Array(drawing.brush.buffer);
    const paint = drawing.paint && new Uint32Array(drawing.paint.buffer);
    if (changes instanceof Map) {
        for (const [i, previous] of changes) {
            changes.set(i, coloringPixelState(drawing, i, paint, brush));
            restoreColoringPixel(drawing, i, previous, paint, brush);
            composeColoringPixel(image.data, i * 4, drawing, i);
        }
    } else {
        const filled = drawing.filled;
        for (let n = 0; n < changes.indices.length; n++) {
            const i = changes.indices[n];
            const oldPaint = paint[i];
            paint[i] = changes.paint[n];
            changes.paint[n] = oldPaint;
            if (changes.brush) {
                const oldBrush = brush[i];
                brush[i] = changes.brush[n];
                changes.brush[n] = oldBrush;
            }
            const oldFilled = filled[i];
            filled[i] = changes.filled[n];
            changes.filled[n] = oldFilled;
            drawing.fillCount += filled[i] - oldFilled;
            composeColoringPixel(image.data, i * 4, drawing, i);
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
    const paint = drawing.paint ??= new Uint8ClampedArray(width * height * 4);
    if (paint[offset + 3] === 255 && paint[offset] === red && paint[offset + 1] === green && paint[offset + 2] === blue) return;

    const visited = new Uint8Array(outline.length);
    const queue = new Int32Array(outline.length);
    const filled = drawing.filled ??= new Uint8Array(outline.length);
    const brush = drawing.brush && new Uint32Array(drawing.brush.buffer);
    const paintPixels = new Uint32Array(paint.buffer);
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
        if (column > 0) enqueue(i - 1);
        if (column < width - 1) enqueue(i + 1);
        if (i >= width) enqueue(i - width);
        if (i < outline.length - width) enqueue(i + width);
    }

    const change = {
        indices: queue.slice(0, end), paint: new Uint32Array(end),
        brush: brush && new Uint32Array(end), filled: new Uint8Array(end)
    };
    for (let n = 0; n < end; n++) {
        const i = change.indices[n];
        const pixel = i * 4;
        change.paint[n] = paintPixels[i];
        if (brush) change.brush[n] = brush[i];
        change.filled[n] = filled[i];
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
    }
    recordColoringEdit(drawing, change);
    ctx.putImageData(image, 0, 0);
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
}
