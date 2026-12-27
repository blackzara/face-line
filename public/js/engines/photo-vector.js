const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_TRACE_SIDE = 320;
const COLOR_LEVELS = 16;
const COLOR_STEP = 255 / (COLOR_LEVELS - 1);

function sampleCanvas(canvas, maxSide, whiteBackground) {
    const scale = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
    const sample = document.createElement('canvas');
    sample.width = Math.max(1, Math.round(canvas.width * scale));
    sample.height = Math.max(1, Math.round(canvas.height * scale));

    const ctx = sample.getContext('2d');
    if (whiteBackground) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, sample.width, sample.height);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, sample.width, sample.height);

    const { width, height } = sample;
    return { width, height, rgba: ctx.getImageData(0, 0, width, height).data };
}

function samplePhoto(canvas) {
    const { width, height, rgba } = sampleCanvas(canvas, MAX_TRACE_SIDE, true);
    const colors = new Uint16Array(width * height);
    for (let i = 0; i < colors.length; i++) {
        const red = Math.round(rgba[i * 4] / COLOR_STEP);
        const green = Math.round(rgba[i * 4 + 1] / COLOR_STEP);
        const blue = Math.round(rgba[i * 4 + 2] / COLOR_STEP);
        colors[i] = (red * COLOR_LEVELS + green) * COLOR_LEVELS + blue;
    }
    return { width, height, colors };
}

function collectColorEdges(width, height, colors) {
    const stride = width + 1;
    const edgesByColor = new Map();
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = y * width + x;
            const color = colors[index];
            if (color < 0) continue;
            const vertex = y * stride + x;
            if (!edgesByColor.has(color)) edgesByColor.set(color, new Set());
            const edges = edgesByColor.get(color);

            // 경계의 오른쪽에 같은 색 영역이 오도록 시계 방향으로 간선을 기록한다.
            if (y === 0 || colors[index - width] !== color) edges.add(vertex * 4);
            if (x === width - 1 || colors[index + 1] !== color) edges.add((vertex + 1) * 4 + 1);
            if (y === height - 1 || colors[index + width] !== color) edges.add((vertex + stride + 1) * 4 + 2);
            if (x === 0 || colors[index - 1] !== color) edges.add((vertex + stride) * 4 + 3);
        }
    }
    return edgesByColor;
}

function* traceContourVertices(edges, stride) {
    const steps = [1, stride, -1, -stride];

    while (edges.size > 0) {
        let edge = edges.values().next().value;
        const start = Math.floor(edge / 4);
        const vertices = [start];

        for (;;) {
            edges.delete(edge);
            const direction = edge % 4;
            const end = Math.floor(edge / 4) + steps[direction];
            if (end === start) break;

            // 모서리에서 두 영역이 닿으면 오른쪽으로 먼저 돌아 각 영역의 경계를 유지한다.
            const nextDirection = [1, 0, 3].map((turn) => (direction + turn) % 4)
                .find((candidate) => edges.has(end * 4 + candidate));
            if (nextDirection === undefined) throw new Error('색 영역의 윤곽이 닫히지 않았습니다.');
            if (nextDirection !== direction) vertices.push(end);
            edge = end * 4 + nextDirection;
        }
        yield vertices;
    }
}

function traceContours(edges, stride) {
    const point = (vertex) => `${vertex % stride} ${Math.floor(vertex / stride)}`;
    return Array.from(traceContourVertices(edges, stride), (vertices) =>
        `M${vertices.map(point).join('L')}Z`).join('');
}

function getMaskContourEdges(alpha, width, height, threshold) {
    const mask = new Int8Array(alpha.length);
    for (let i = 0; i < mask.length; i++) mask[i] = alpha[i] >= threshold ? 1 : -1;
    return collectColorEdges(width, height, mask).get(1) ?? new Set();
}

export function traceMaskContour(alpha, width, height, threshold) {
    return traceContours(getMaskContourEdges(alpha, width, height, threshold), width + 1);
}

export function traceMaskContourPoints(alpha, width, height, threshold) {
    const stride = width + 1;
    return Array.from(traceContourVertices(getMaskContourEdges(alpha, width, height, threshold), stride),
        (vertices) => vertices.map((vertex) => ({ x: vertex % stride, y: Math.floor(vertex / stride) })));
}

function paletteColor(index) {
    const red = Math.floor(index / (COLOR_LEVELS * COLOR_LEVELS));
    const green = Math.floor(index / COLOR_LEVELS) % COLOR_LEVELS;
    const blue = index % COLOR_LEVELS;
    return `rgb(${red * COLOR_STEP}, ${green * COLOR_STEP}, ${blue * COLOR_STEP})`;
}

function createVectorSvg(width, height) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    return svg;
}

// 사진과 스케치의 색 영역을 미리보기 SVG로 변환한다.
export function createPhotoVector(canvas) {
    const { width, height, colors } = samplePhoto(canvas);
    const svg = createVectorSvg(width, height);

    for (const [color, edges] of collectColorEdges(width, height, colors)) {
        if (!edges.size) continue;
        const path = document.createElementNS(SVG_NS, 'path');
        const fill = paletteColor(color);
        path.setAttribute('d', traceContours(edges, width + 1));
        path.setAttribute('fill', fill);
        path.setAttribute('fill-rule', 'evenodd');
        path.setAttribute('stroke', fill);
        path.setAttribute('stroke-width', '0.16');
        path.setAttribute('stroke-linejoin', 'round');
        svg.append(path);
    }
    return svg;
}

export function createColoringVector(canvas) {
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    const opacitySteps = 31;
    const colors = new Int32Array(width * height);
    for (let i = 0; i < colors.length; i++) {
        const offset = i * 4;
        const opacity = Math.round(data[offset + 3] * opacitySteps / 255);
        colors[i] = opacity
            ? (opacity << 24) | (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2] : -1;
    }

    const svg = createVectorSvg(width, height);
    for (const [color, edges] of collectColorEdges(width, height, colors)) {
        if (!edges.size) continue;
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', traceContours(edges, width + 1));
        const opacity = color >>> 24;
        path.setAttribute('fill', `#${(color & 0xffffff).toString(16).padStart(6, '0')}`);
        if (opacity < opacitySteps) path.setAttribute('fill-opacity', (opacity / opacitySteps).toFixed(3));
        path.setAttribute('fill-rule', 'evenodd');
        svg.append(path);
    }
    return svg;
}


// 흰 바탕을 경로에 포함하지 않고 잉크의 윤곽과 안쪽 빈 공간을 추적한다.
export function createEngraveVector(canvas, inkColor) {
    const { width, height, rgba } = sampleCanvas(canvas, 480, false);
    const mask = new Int8Array(width * height);
    for (let i = 0; i < mask.length; i++) {
        mask[i] = rgba[i * 4 + 3] >= 96 ? 1 : -1;
    }

    const svg = createVectorSvg(width, height);
    const edges = collectColorEdges(width, height, mask).get(1);
    if (!edges?.size) return svg;

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', traceContours(edges, width + 1));
    path.setAttribute('fill', inkColor);
    path.setAttribute('fill-rule', 'evenodd');
    svg.append(path);
    return svg;
}
