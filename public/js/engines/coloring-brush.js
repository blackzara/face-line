import { beginColoringStroke, paintColoringPatch } from './coloring-page.js';

const brushes = {
    brush:      { size: 1,    spacing: 0.20, aspect: 0.76, opacity: 0.85 },
    crayon:     { size: 1,    spacing: 0.23, aspect: 0.87, opacity: 0.65 },
    marker:     { size: 1,    spacing: 0.25, aspect: 0.55, opacity: 0.55, angle: -Math.PI / 4 },
    pencil:     { size: 0.34, spacing: 0.23, aspect: 0.66, opacity: 0.73 },
    watercolor: { size: 1.18, spacing: 0.28, aspect: 0.88, opacity: 0.19 },
    airbrush:   { size: 1.35, spacing: 0.15, aspect: 1,    opacity: 0.30 },
    oil:        { size: 1.10, spacing: 0.22, aspect: 0.66, opacity: 0.91 }
};

function grain(x, y) {
    let value = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263);
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function tipCoverage(tool, x, y, u, v) {
    const distance = tool === 'marker' ? Math.max(Math.abs(u), Math.abs(v)) : Math.hypot(u, v);
    if (distance >= 1) return 0;
    const edge = Math.min(1, (1 - distance) * 5);
    switch (tool) {
        case 'brush': return edge * (0.74 + 0.26 * (1 - distance));
        case 'crayon': {
            const tooth = grain(Math.floor(x * 0.72), Math.floor(y * 0.72));
            return tooth > 0.26 ? edge * (0.22 + tooth * 0.78) : 0;
        }
        case 'marker': return Math.min(1, (1 - distance) * 14);
        case 'pencil': return edge * (0.22 + grain(x, y) * 0.78) * (1 - distance * 0.5);
        case 'watercolor': {
            const paper = grain(Math.floor(x / 3), Math.floor(y / 3));
            const puddle = 0.83 + paper * 0.17;
            const spread = distance / puddle;
            const rim = Math.exp(-((spread - 0.84) ** 2) * 85);
            return Math.max(0, Math.min(1, (1 - spread) * 8)) * (0.45 + paper * 0.24 + rim * 0.3);
        }
        case 'airbrush': return (Math.exp(-distance * distance * 4) - Math.exp(-4)) / (1 - Math.exp(-4));
        case 'oil': return edge * (0.7 + 0.3 * Math.cos(v * 25) ** 2) * (0.87 + grain(x, y) * 0.13);
        default: return 0;
    }
}

function baseRadius(size, preset) {
    return Math.max(0.8, size * preset.size / 2);
}

function dabRadius(radius, pressure) {
    return Math.max(0.8, radius * (0.55 + 0.45 * pressure));
}

export function getColoringBrushDiameter(tool, size, pressure) {
    const preset = brushes[tool];
    if (!preset) return 0;
    const strength = Math.max(0.12, Math.min(1, pressure));
    const extent = tool === 'marker' ? Math.hypot(1, preset.aspect) : 1;
    return 2 * extent * dabRadius(baseRadius(size, preset), strength);
}

export function startColoringBrush(canvas, tool, hex, size, opacity, deferHistory = false) {
    const preset = brushes[tool];
    if (!preset || opacity <= 0) return null;
    const history = beginColoringStroke(canvas, deferHistory);
    if (!history) return null;
    const color = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
    const radius = baseRadius(size, preset);
    return { history, tool, preset, color, radius, opacity: opacity / 100, previous: null, nextDab: 0 };
}

function sampleDabs(stroke, point) {
    const { previous, preset } = stroke;
    const spacing = Math.max(0.75, stroke.radius * 2 * preset.spacing);
    stroke.previous = point;
    if (!previous) {
        stroke.nextDab = spacing;
        return [{ ...point, angle: preset.angle ?? 0 }];
    }
    const dx = point.x - previous.x, dy = point.y - previous.y;
    const distance = Math.hypot(dx, dy);
    if (!distance) return [];
    const angle = preset.angle ?? Math.atan2(dy, dx);
    const dabs = [];
    let offset = stroke.nextDab;
    for (; offset <= distance; offset += spacing) {
        const t = offset / distance;
        dabs.push({ x: previous.x + dx * t, y: previous.y + dy * t, angle,
            pressure: previous.pressure + (point.pressure - previous.pressure) * t });
    }
    stroke.nextDab = offset - distance;
    return dabs;
}

function makeBrushPatch(stroke, point, width, height) {
    const shapeExtent = stroke.tool === 'marker' ? Math.SQRT2 : 1;
    const padding = Math.ceil(stroke.radius * shapeExtent) + 1;
    const clamped = {
        x: Math.max(-padding, Math.min(width + padding, point.x)),
        y: Math.max(-padding, Math.min(height + padding, point.y)),
        pressure: Math.max(0.12, Math.min(1, point.pressure))
    };
    const dabs = sampleDabs(stroke, clamped);
    if (!dabs.length) return;
    const x = Math.max(0, Math.floor(Math.min(...dabs.map((dab) => dab.x)) - padding));
    const y = Math.max(0, Math.floor(Math.min(...dabs.map((dab) => dab.y)) - padding));
    const right = Math.min(width, Math.ceil(Math.max(...dabs.map((dab) => dab.x)) + padding));
    const bottom = Math.min(height, Math.ceil(Math.max(...dabs.map((dab) => dab.y)) + padding));
    const patchWidth = right - x, patchHeight = bottom - y;
    if (patchWidth <= 0 || patchHeight <= 0) return;
    const alpha = new Uint8ClampedArray(patchWidth * patchHeight);
    for (const dab of dabs) {
        const radius = dabRadius(stroke.radius, dab.pressure);
        const extent = radius * shapeExtent;
        const cos = Math.cos(dab.angle), sin = Math.sin(dab.angle);
        const opacity = stroke.opacity * stroke.preset.opacity * (0.5 + 0.5 * dab.pressure);
        for (let row = Math.max(y, Math.floor(dab.y - extent)); row < Math.min(bottom, Math.ceil(dab.y + extent)); row++) {
            for (let col = Math.max(x, Math.floor(dab.x - extent)); col < Math.min(right, Math.ceil(dab.x + extent)); col++) {
                const dx = col + 0.5 - dab.x, dy = row + 0.5 - dab.y;
                const u = (dx * cos + dy * sin) / radius;
                const v = (-dx * sin + dy * cos) / (radius * stroke.preset.aspect);
                const coverage = tipCoverage(stroke.tool, col, row, u, v) * opacity;
                const i = (row - y) * patchWidth + col - x;
                alpha[i] += (255 - alpha[i]) * coverage;
            }
        }
    }
    return { x, y, width: patchWidth, height: patchHeight, alpha };
}

export function drawColoringBrush(canvas, stroke, point) {
    const patch = makeBrushPatch(stroke, point, canvas.width, canvas.height);
    if (patch) paintColoringPatch(canvas, stroke.history, patch, stroke.color);
}

export function drawColoringToolSample(canvas, tool) {
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d');
    const color = [51, 65, 85];
    if (tool === 'fill' || tool === 'eraser') {
        ctx.fillStyle = `rgb(${color.join(', ')})`;
        ctx.fillRect(10, 6, width - 20, height - 12);
        if (tool === 'eraser') {
            ctx.globalCompositeOperation = 'destination-out';
            ctx.lineWidth = 12;
            ctx.beginPath();
            ctx.moveTo(width / 2 + 7, 2);
            ctx.lineTo(width / 2 - 7, height - 2);
            ctx.stroke();
            ctx.globalCompositeOperation = 'source-over';
        }
        return;
    }
    const preset = brushes[tool];
    if (!preset) return;
    const stroke = { tool, preset, radius: baseRadius(11, preset), opacity: 0.85, previous: null, nextDab: 0 };
    const image = ctx.createImageData(width, height);
    for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        const point = { x: 9 + t * (width - 18), y: height / 2 + 3 * Math.sin(t * 2 * Math.PI),
            pressure: 0.45 + 0.55 * Math.sin(t * Math.PI) };
        const patch = makeBrushPatch(stroke, point, width, height);
        if (!patch) continue;
        for (let row = 0; row < patch.height; row++) {
            for (let col = 0; col < patch.width; col++) {
                const alpha = patch.alpha[row * patch.width + col] / 255;
                if (!alpha) continue;
                const offset = ((patch.y + row) * width + patch.x + col) * 4;
                image.data.set(color, offset);
                image.data[offset + 3] += (255 - image.data[offset + 3]) * alpha;
            }
        }
    }
    ctx.putImageData(image, 0, 0);
}
