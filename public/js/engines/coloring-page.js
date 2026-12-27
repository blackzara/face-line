const coloringOutlines = new WeakMap();

export function renderColoringPage(source, target, photo) {
    const { width, height } = source;
    const { data } = source.getContext('2d').getImageData(0, 0, width, height);
    const outline = new Uint8Array(width * height);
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
            if (edge) outline[y * width + x] = 255;
        }
    }
    const previous = coloringOutlines.get(target);
    if (previous && previous.photo === photo && target.width === width && target.height === height &&
        outline.every((value, index) => value === previous.baseOutline[index])) return;

    target.width = width;
    target.height = height;
    const ctx = target.getContext('2d');
    const image = ctx.createImageData(width, height);
    for (let i = 0; i < outline.length; i++) image.data[i * 4 + 3] = outline[i];
    ctx.putImageData(image, 0, 0);
    coloringOutlines.set(target, { photo, baseOutline: outline, outline: outline.slice(), eraseHistory: [] });
}

export function beginColoringErase(target) {
    const drawing = coloringOutlines.get(target);
    return drawing ? { drawing, changes: new Map() } : null;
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
    const { outline, eraseHistory } = drawing;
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
            if (!changes.has(i)) changes.set(i, { color: colors[pixel], outline: outline[i] });
            colors[pixel] = 0;
            outline[i] = 0;
            changed = true;
        }
    }
    if (!changed) return;
    if (newStroke) {
        if (eraseHistory.length >= 15) eraseHistory.shift();
        eraseHistory.push(changes);
    }
    ctx.putImageData(image, x0, y0);
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
}

export function undoColoringErase(target) {
    const drawing = coloringOutlines.get(target);
    const changes = drawing?.eraseHistory.pop();
    if (!changes) return;
    const ctx = target.getContext('2d');
    const image = ctx.getImageData(0, 0, target.width, target.height);
    const colors = new Uint32Array(image.data.buffer);
    for (const [i, previous] of changes) {
        colors[i] = previous.color;
        drawing.outline[i] = previous.outline;
    }
    ctx.putImageData(image, 0, 0);
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
}

export function fillColoringRegion(target, x, y, color) {
    const { width, height } = target;
    const outline = coloringOutlines.get(target)?.outline;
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
        if (column > 0) enqueue(i - 1);
        if (column < width - 1) enqueue(i + 1);
        if (i >= width) enqueue(i - width);
        if (i < outline.length - width) enqueue(i + width);
    }
    ctx.putImageData(image, 0, 0);
    target.dispatchEvent(new Event('faceline:coloring-redrawn'));
}
