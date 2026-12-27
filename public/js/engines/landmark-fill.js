// 눈의 양 끝과 위·아래 랜드마크를 기준으로 눈 주변의 사진 좌표를 맞춘다.
function eyeFrame(face, indices, width, height) {
    const [outer, inner, upper, lower] = indices.map((index) => ({
        x: face[index].x * width,
        y: face[index].y * height
    }));
    const dx = inner.x - outer.x;
    const dy = inner.y - outer.y;
    const length = Math.hypot(dx, dy);
    if (length < 8) return null;

    const alongX = dx / length;
    const alongY = dy / length;
    const side = Math.sign(alongX) || 1;
    const downX = -alongY * side;
    const downY = alongX * side;
    const opening = (lower.x - upper.x) * downX + (lower.y - upper.y) * downY;
    if (opening < 2) return null;
    return { outer, alongX, alongY, downX, downY, length, opening };
}

export function getEyeDonorPairs(faces, width, height) {
    const pairs = [];
    for (const face of faces ?? []) {
        const left = eyeFrame(face, [33, 133, 159, 145], width, height);
        const right = eyeFrame(face, [263, 362, 386, 374], width, height);
        if (!left || !right) continue;
        const lengthRatio = left.length / right.length;
        const openingRatio = left.opening / right.opening;
        // 옆을 보거나 한쪽 눈을 감은 경우 복사로 생길 왜곡을 피한다.
        if (lengthRatio < 0.72 || lengthRatio > 1.39 || openingRatio < 0.65 || openingRatio > 1.54) continue;
        pairs.push([left, right], [right, left]);
    }
    return pairs;
}

function readDonor(rgba, selected, width, height, x, y) {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) return null;
    const first = y0 * width + x0;
    const indices = [first, first + 1, first + width, first + width + 1];
    if (indices.some((index) => selected[index] || rgba[index * 4 + 3] < 240)) return null;
    const fx = x - x0;
    const fy = y - y0;
    const weights = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
    return [0, 1, 2].map((channel) => indices.reduce(
        (value, index, corner) => value + rgba[index * 4 + channel] * weights[corner], 0));
}

export function blendEyeDonor(rgba, selected, width, height, index, pairs) {
    const x = index % width;
    const y = Math.floor(index / width);

    for (const [target, donor] of pairs) {
        const dx = x - target.outer.x;
        const dy = y - target.outer.y;
        const u = (dx * target.alongX + dy * target.alongY) / target.length;
        const v = (dx * target.downX + dy * target.downY) / target.opening;
        if (u < -0.25 || u > 1.25 || Math.abs(v) > 2.2) continue;

        const donorX = donor.outer.x + u * donor.length * donor.alongX + v * donor.opening * donor.downX;
        const donorY = donor.outer.y + u * donor.length * donor.alongY + v * donor.opening * donor.downY;
        const sample = readDonor(rgba, selected, width, height, donorX, donorY);
        if (!sample) continue;

        // 눈 주변에서만 참고 픽셀을 섞고, 경계 쪽은 가까운 원본 색의 비중을 높인다.
        const weight = Math.min(0.68, (2.2 - Math.abs(v)) * 0.42, Math.min(u + 0.25, 1.25 - u) * 2);
        for (let channel = 0; channel < 3; channel++) {
            const offset = index * 4 + channel;
            rgba[offset] += (sample[channel] - rgba[offset]) * weight;
        }
        return;
    }
}
