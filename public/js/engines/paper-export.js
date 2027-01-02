const PAPER_SIZES = new Map([
    ['a3', [297, 420]],
    ['a4', [210, 297]],
    ['a5', [148, 210]],
    ['a6', [105, 148]],
    ['a7', [74, 105]],
    ['a8', [52, 74]],
    ['letter', [215.9, 279.4]]
]);

export function getPaperSize(name, orientation, image) {
    const size = PAPER_SIZES.get(name);
    if (!size) return null;
    const [short, long] = size;
    const landscape = orientation === 'landscape' || (orientation === 'auto' && image.width > image.height);
    return landscape ? { width: long, height: short } : { width: short, height: long };
}
