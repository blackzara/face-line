const MASK_RGB = [37, 84, 245];
export const MASK_PREVIEW_COLOR = `rgb(${MASK_RGB.join(', ')})`;

export function writeMaskPreviewPixels(image, mask, binary = false) {
    const { data } = image;
    for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const offset = i * 4;
        data[offset] = MASK_RGB[0];
        data[offset + 1] = MASK_RGB[1];
        data[offset + 2] = MASK_RGB[2];
        data[offset + 3] = binary ? 255 : mask[i];
    }
}
