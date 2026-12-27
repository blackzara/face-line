import { EYE_LANDMARKS } from '../config/parts-config.js';

function insideLids(x, y, outline, margin) {
    let inside = false;
    for (const { x: ax, y: ay, dx, dy, lengthSq } of outline) {
        if ((ay > y) !== (ay + dy > y) && x < ax + (y - ay) * dx / dy) inside = !inside;
        const progress = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSq));
        if ((x - ax - progress * dx) ** 2 + (y - ay - progress * dy) ** 2 < margin ** 2) return false;
    }
    return inside;
}

function quantile(values, fraction) {
    values.sort((a, b) => a - b);
    return values[Math.floor((values.length - 1) * fraction)];
}

function visitEyePixels(width, height, face, eye, toPixel, visit) {
    const required = [...eye.poly, eye.irisCenter, ...eye.irisEdges];
    if (required.some((i) => !Number.isFinite(face[i]?.x) || !Number.isFinite(face[i]?.y))) return;
    const polygon = eye.poly.map((i) => toPixel(face[i]));
    const center = toPixel(face[eye.irisCenter]);
    const [irisA, irisB, irisC, irisD] = eye.irisEdges.map((i) => toPixel(face[i]));
    const axisX = irisA.x - irisC.x, axisY = irisA.y - irisC.y;
    const diameter = Math.hypot(axisX, axisY);
    const radiusX = diameter / 2;
    const radiusY = Math.hypot(irisB.x - irisD.x, irisB.y - irisD.y) / 2;
    const inner = toPixel(face[eye.inner]), outer = toPixel(face[eye.outer]);
    const eyeWidth = Math.hypot(inner.x - outer.x, inner.y - outer.y);
    if (Math.min(radiusX, radiusY) < 1.5 || Math.max(radiusX, radiusY) > eyeWidth * 0.38) return;

    const cos = axisX / diameter, sin = axisY / diameter;
    const margin = Math.max(0.8, eyeWidth * 0.035);
    const outline = polygon.map(({ x, y }, i) => {
        const next = polygon[(i + 1) % polygon.length];
        const dx = next.x - x, dy = next.y - y;
        return { x, y, dx, dy, lengthSq: dx * dx + dy * dy };
    }).filter(({ lengthSq }) => lengthSq > 0);
    if (!insideLids(center.x, center.y, outline, 0)) return;

    const x0 = Math.max(0, Math.floor(Math.min(...polygon.map(({ x }) => x))));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(...polygon.map(({ x }) => x))));
    const y0 = Math.max(0, Math.floor(Math.min(...polygon.map(({ y }) => y))));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(...polygon.map(({ y }) => y))));
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            if (!insideLids(x + 0.5, y + 0.5, outline, margin)) continue;
            const dx = x + 0.5 - center.x, dy = y + 0.5 - center.y;
            const distanceSq = ((cos * dx + sin * dy) / radiusX) ** 2 + ((cos * dy - sin * dx) / radiusY) ** 2;
            visit(y * width + x, distanceSq);
        }
    }
}

function refineEye(ink, original, visitPixels, { excluded, erased, optimizeEyes, irisStrength }) {
    const iris = [], sclera = [], pupilTones = [], scleraTones = [];
    visitPixels((i, distanceSq) => {
        const pixel = i * 4;
        if (excluded?.[i] || erased?.[i] || original[pixel + 3] < 128) return;
        const luma = 0.299 * original[pixel] + 0.587 * original[pixel + 1] + 0.114 * original[pixel + 2];
        if (distanceSq <= 1) {
            iris.push({ i, luma });
            if (distanceSq <= 0.4) pupilTones.push(luma);
        } else if (distanceSq >= 1.12 ** 2) {
            if (optimizeEyes) sclera.push({ i, luma });
            scleraTones.push(luma);
        }
    });
    // 판별에 필요한 공막이나 동공 표본이 부족하면 감긴 눈이나 가려진 눈의 선을 보존한다.
    if (pupilTones.length < 4 || scleraTones.length < 4) return;
    const dark = quantile(pupilTones, 0.25);
    const light = quantile(scleraTones, 0.65);
    const contrast = light - dark;
    if (contrast < 18) return;

    const irisRange = optimizeEyes ? 0.54 + 0.18 * irisStrength : 0.24 + 0.48 * irisStrength;
    const irisCutoff = dark + contrast * irisRange;
    const scleraCutoff = dark + contrast * 0.33;
    const reflection = Math.max(dark + 45, Math.min(245, light + 8));
    for (const { i, luma } of iris) {
        if (luma <= irisCutoff) ink[i] = 0;
        else if (luma >= reflection) ink[i] = 255;
    }
    for (const { i, luma } of sclera) {
        if (luma >= scleraCutoff) ink[i] = 255;
    }
}

function forEachEye(width, height, { faces, sourceWidth = width, sourceHeight = height, angle }, visitEye) {
    const radians = angle * Math.PI / 180;
    const cos = Math.cos(radians), sin = Math.sin(radians);
    const toPixel = ({ x, y }) => {
        const dx = (x - 0.5) * sourceWidth, dy = (y - 0.5) * sourceHeight;
        return { x: width / 2 + cos * dx - sin * dy, y: height / 2 + sin * dx + cos * dy };
    };
    for (const face of faces) {
        for (const eye of EYE_LANDMARKS) {
            visitEye((visitPixel) => visitEyePixels(width, height, face, eye, toPixel, visitPixel));
        }
    }
}

export function getVisibleIrisMask(width, height, geometry) {
    const mask = new Uint8ClampedArray(width * height);
    forEachEye(width, height, geometry, (visitPixels) => {
        visitPixels((i, distanceSq) => {
            if (distanceSq <= 1) mask[i] = 255;
        });
    });
    return mask;
}

export function refineEngraveEyes(ink, original, width, height, {
    excluded, erased, optimizeEyes = true, irisStrength = 0, ...geometry
}) {
    forEachEye(width, height, geometry, (visitPixels) =>
        refineEye(ink, original, visitPixels, { excluded, erased, optimizeEyes, irisStrength }));
}
