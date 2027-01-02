import { state } from '../core/state.js';
import { els } from '../core/dom.js';
import { clampStampImageScale, STAMP_FONTS, STAMP_PRESETS, STAMP_PRINT_DPI } from '../config/stamp-config.js';
import { getPreviewPaper } from '../ui/preview-settings.js';
import { drawStampSheet } from './stamp-sheet.js';
import { isAiOptimized, optimizeStampInk } from './optimization.js';
import { getVisibleAccessoryMask } from './face-accessory.js';
import { getForegroundMaskWithFallback } from './illustration-background.js';

export const getImageStampLayer = () => state.stampLayers.find((l) => l.type === 'image') || null;
export function getActiveStampLayer() {
    const layer = state.stampLayers.find((item) => item.id === state.activeStampLayerId);
    return layer?.type === 'image' && !state.sourceCanvasSafe ? null : layer ?? null;
}
export const getStampPreset = () => STAMP_PRESETS[state.stampPreset] ?? null;
export const hasStandaloneStamp = () => state.stampLayers.some((layer) => layer.type !== 'image');

export function getStampPresetRadii(side, preset) {
    const scale = side * 0.45 / Math.max(preset.width, preset.height);
    return { rx: preset.width * scale, ry: preset.height * scale };
}

export function ensureImageStampLayer() {
    let imgLayer = getImageStampLayer();
    if (!imgLayer) {
        imgLayer = {
            id: 'stamp-image-layer',
            type: 'image',
            scalePct: 100,
            offX: 0,
            offY: 0,
            locked: false
        };
        state.stampLayers.unshift(imgLayer);
        state.activeStampLayerId = imgLayer.id;
    } else {
        imgLayer.scalePct = clampStampImageScale(imgLayer.scalePct ?? 100);
        const idx = state.stampLayers.indexOf(imgLayer);
        if (idx > 0) {
            state.stampLayers.splice(idx, 1);
            state.stampLayers.unshift(imgLayer);
        }
        if (state.activeStampLayerId !== null && !state.stampLayers.some((l) => l.id === state.activeStampLayerId)) {
            state.activeStampLayerId = imgLayer.id;
        }
    }
    return imgLayer;
}

export function buildStampPath(ctx, shape, cx, cy, rx, ry, inset) {
    const irx = Math.max(8, rx - inset);
    const iry = Math.max(8, ry - inset);
    const x = cx - irx, y = cy - iry, w = irx * 2, h = iry * 2;
    ctx.beginPath();

    if (shape === 'circle' || shape === 'ovalH' || shape === 'ovalV') {
        ctx.ellipse(cx, cy, irx, iry, 0, 0, Math.PI * 2);
    } else if (shape === 'rect') {
        ctx.rect(x, y, w, h);
    } else if (shape === 'roundRect') {
        ctx.roundRect(x, y, w, h, Math.min(irx, iry) * 0.25);
    } else if (shape === 'diamond') {
        ctx.moveTo(cx, y); ctx.lineTo(x + w, cy); ctx.lineTo(cx, y + h); ctx.lineTo(x, cy); ctx.closePath();
    } else if (shape === 'hexagon') {
        for (let i = 0; i < 6; i++) {
            const ang = (Math.PI / 3) * i - Math.PI / 2;
            const px = cx + irx * Math.cos(ang), py = cy + iry * Math.sin(ang);
            i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
        }
        ctx.closePath();
    } else if (shape === 'octagon') {
        const cut = Math.min(irx, iry) * 0.36;
        ctx.moveTo(x + cut, y); ctx.lineTo(x + w - cut, y); ctx.lineTo(x + w, y + cut); ctx.lineTo(x + w, y + h - cut);
        ctx.lineTo(x + w - cut, y + h); ctx.lineTo(x + cut, y + h); ctx.lineTo(x, y + h - cut); ctx.lineTo(x, y + cut);
        ctx.closePath();
    } else if (shape === 'cloud') {
        const rCorner = Math.min(irx, iry) * 0.28, sx = irx - rCorner, sy = iry - rCorner;
        ctx.moveTo(cx - sx, cy - iry); ctx.lineTo(cx + sx, cy - iry);
        ctx.arc(cx + sx, cy - sy, rCorner, -Math.PI / 2, Math.PI / 2); ctx.lineTo(cx + irx, cy + sy);
        ctx.arc(cx + sx, cy + sy, rCorner, 0, Math.PI); ctx.lineTo(cx - sx, cy + iry);
        ctx.arc(cx - sx, cy + sy, rCorner, Math.PI / 2, Math.PI * 1.5); ctx.lineTo(cx - irx, cy - sy);
        ctx.arc(cx - sx, cy - sy, rCorner, Math.PI, Math.PI * 2);
        ctx.closePath();
    } else if (shape === 'star') {
        for (let i = 0; i < 10; i++) {
            const radRatio = (i % 2 === 0) ? 1.0 : 0.44;
            const ang = (Math.PI / 5) * i - Math.PI / 2;
            const px = cx + irx * radRatio * Math.cos(ang), py = cy + iry * radRatio * Math.sin(ang);
            i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
        }
        ctx.closePath();
    } else if (shape === 'badge') {
        for (let i = 0; i < 48; i++) {
            const radRatio = (i % 2 === 0) ? 1.0 : 0.91;
            const ang = (Math.PI / 24) * i - Math.PI / 2;
            const px = cx + irx * radRatio * Math.cos(ang), py = cy + iry * radRatio * Math.sin(ang);
            i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
        }
        ctx.closePath();
    } else if (shape === 'flower') {
        for (let i = 0; i <= 100; i++) {
            const ang = (Math.PI * 2 * i) / 100 - Math.PI / 2;
            const wave = 0.80 + 0.20 * Math.cos(5 * (ang + Math.PI / 2));
            const px = cx + irx * wave * Math.cos(ang), py = cy + iry * wave * Math.sin(ang);
            i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
        }
        ctx.closePath();
    } else if (shape === 'ticket') {
        const notch = Math.min(irx, iry) * 0.24;
        ctx.moveTo(x + notch, y); ctx.lineTo(x + w - notch, y); ctx.arc(x + w, y, notch, Math.PI, Math.PI / 2, true);
        ctx.lineTo(x + w, y + h - notch); ctx.arc(x + w, y + h, notch, -Math.PI / 2, Math.PI, true);
        ctx.lineTo(x + notch, y + h); ctx.arc(x, y + h, notch, 0, -Math.PI / 2, true);
        ctx.lineTo(x, y + notch); ctx.arc(x, y, notch, Math.PI / 2, 0, true);
        ctx.closePath();
    } else if (shape === 'heart') {
        ctx.moveTo(cx, y + h);
        ctx.bezierCurveTo(x - w * 0.05, y + h * 0.65, x, y + h * 0.05, cx, y + h * 0.28);
        ctx.bezierCurveTo(x + w, y + h * 0.05, x + w * 1.05, y + h * 0.65, cx, y + h);
        ctx.closePath();
    } else if (shape === 'shield') {
        ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h * 0.55);
        ctx.quadraticCurveTo(x + w, y + h * 0.85, cx, y + h);
        ctx.quadraticCurveTo(x, y + h * 0.85, x, y + h * 0.55);
        ctx.closePath();
    }
}

function drawCurvedStampText(ctx, txt, { x, y, rx, ry, vertical, bend, fontSize, fontFamily }) {
    const chars = Array.from(txt);
    if (!chars.length) return;
    const leftVertical = vertical && bend < 0;
    if (leftVertical) chars.reverse();
    const limitAngle = Math.PI * 1.35;
    let useFont = fontSize;
    ctx.font = '900 ' + useFont + 'px ' + fontFamily;

    let charWidths = chars.map((ch) => Math.max(useFont * 0.65, ctx.measureText(ch).width * 1.06));
    let totalArcLen = charWidths.reduce((a, b) => a + b, 0);
    const avgR = Math.max(20, (rx + ry) * 0.5);

    if (totalArcLen / avgR > limitAngle) {
        useFont = Math.max(10, useFont * limitAngle / (totalArcLen / avgR));
        ctx.font = '900 ' + useFont + 'px ' + fontFamily;
        charWidths = chars.map((ch) => Math.max(useFont * 0.65, ctx.measureText(ch).width * 1.06));
        totalArcLen = charWidths.reduce((a, b) => a + b, 0);
    }

    const totalAngle = Math.min(limitAngle, totalArcLen / avgR);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    let accAngle = -totalAngle / 2;
    chars.forEach((ch, idx) => {
        const stepAngle = (charWidths[idx] / Math.max(1, totalArcLen)) * totalAngle;
        const midOffset = accAngle + stepAngle / 2;
        accAngle += stepAngle;
        ctx.save();
        const along = Math.sin(midOffset);
        const across = bend * (Math.cos(midOffset) - 1);
        if (vertical) {
            ctx.translate(x + rx * across, y + ry * along);
            ctx.rotate(Math.PI / 2 + bend * midOffset);
            if (leftVertical) ctx.scale(-1, -1);
        } else {
            ctx.translate(x + rx * along, y + ry * across);
            ctx.rotate(-bend * midOffset);
        }
        ctx.fillText(ch, 0, 0);
        ctx.restore();
    });
}

export function getStampViewTransform() {
    const { width, height, clientWidth, clientHeight } = els.stampCanvas;
    const scale = state.currentSlide === 4 ? state.zoomScale : 1;
    const displayScale = Math.min(clientWidth / width, clientHeight / height) || 1;
    return {
        scale,
        x: width * (1 - scale) / 2 + (scale > 1 ? state.zoomPanX / displayScale : 0),
        y: height * (1 - scale) / 2 + (scale > 1 ? state.zoomPanY / displayScale : 0)
    };
}

export function getStampPreviewPlacement({ visibleInk = false } = {}) {
    if (!state.stampMeta) return null;
    const placement = visibleInk && state.stampMeta.inkBounds ? state.stampMeta.inkBounds : state.stampMeta;
    const { dx, dy, dw, dh } = placement;
    const { scale, x, y } = getStampViewTransform();
    return { dx: dx * scale + x, dy: dy * scale + y, dw: dw * scale, dh: dh * scale };
}

export function renderStampPreview(onDimensionUpdate = null) {
    if (!els.stampCanvas) return;
    const canvas = els.stampCanvas;
    drawStamp(canvas);
    if (state.stampFill) {
        // Reset the single stamp's view transform and clip before painting the sheet.
        canvas.width = canvas.width;
        drawStampFillPage(canvas.getContext('2d'), getPreviewPaper());
    }
    els.stampCanvas.dispatchEvent(new Event('faceline:stamp-redrawn'));
    onDimensionUpdate?.();
}

export function getStampArtworkScale() {
    const preset = getStampPreset();
    if (!preset) return 1;
    const { width, height } = els.stampCanvas;
    const { rx } = getStampPresetRadii(Math.min(width, height), preset);
    return (preset.width / getPreviewPaper().width) * width / (2 * rx);
}

export function createStampExportCanvas() {
    const canvas = document.createElement('canvas');
    drawStamp(canvas);
    return canvas;
}

export function drawStampFillPage(ctx, paper) {
    const hasPhoto = Boolean(state.sourceCanvasSafe);
    const hasWatermark = hasPhoto && !els.sliderViewport.hasAttribute('data-watermark-excluded');
    drawStampSheet(ctx, paper, createStampExportCanvas(), getStampPreset(), hasPhoto, hasWatermark);
}

let stampInput;

function syncStampInk(scalePct) {
    const { engraveInk: ink, sourceCanvasSafe: photo, stampErased: erased } = state;
    if (!ink) return;
    const { width, height } = els.engraveCanvas;
    const angle = state.photoPartConfigs.all.angle;
    const mode = isAiOptimized('stamp') ? (scalePct <= 80 ? 'small' : 'regular') : 'off';
    const excluded = mode === 'off' ? null : getVisibleAccessoryMask(width, height);
    const foreground = mode !== 'off' && els.bgRemoveChk.checked ? getForegroundMaskWithFallback(width, height) : null;
    const sameGeometry = stampInput?.photo === photo && stampInput.width === width &&
        stampInput.height === height && stampInput.angle === angle;
    if (sameGeometry && stampInput.ink === ink && stampInput.mode === mode && stampInput.erased === erased &&
        stampInput.excluded === excluded && stampInput.foreground === foreground) return;
    if (!sameGeometry) {
        state.stampErased = null;
        state.stampEraseHistory = [];
        state.stampEraseRedo = [];
    }
    const layout = ink.slice();
    if (state.stampErased) {
        for (let i = 0; i < layout.length; i++) {
            if (state.stampErased[i]) layout[i] = 255;
        }
    }
    const optimized = mode === 'off' ? layout : optimizeStampInk(layout, width, height, scalePct, {
        excluded, erased: state.stampErased, foreground
    });
    state.stampGray = optimized;
    state.stampLayoutGray = layout;
    stampInput = { photo, width, height, angle, mode, ink, erased: state.stampErased, excluded, foreground };
}

let stampRaster;

export function invalidateStampRaster() {
    stampRaster = null;
}

function getStampRaster(baseW, baseH, color) {
    const { stampGray: gray, stampLayoutGray: layout } = state;
    if (stampRaster?.gray === gray && stampRaster.layout === layout && stampRaster.color === color) return stampRaster;
    const inkCanvas = document.createElement('canvas');
    inkCanvas.width = baseW;
    inkCanvas.height = baseH;
    const iCtx = inkCanvas.getContext('2d');
    const iImg = iCtx.createImageData(baseW, baseH);

    const rCol = parseInt(color.slice(1, 3), 16);
    const gCol = parseInt(color.slice(3, 5), 16);
    const bCol = parseInt(color.slice(5, 7), 16);

    let inkMinX = baseW, inkMaxX = 0, inkMinY = baseH, inkMaxY = 0, hasInk = false;
    for (let y = 0; y < baseH; y++) {
        for (let x = 0; x < baseW; x++) {
            const i = y * baseW + x;
            if (gray[i] === 0) {
                const idx = i * 4;
                iImg.data[idx] = rCol;
                iImg.data[idx + 1] = gCol;
                iImg.data[idx + 2] = bCol;
                iImg.data[idx + 3] = 255;
            }
            if (layout[i] === 0) {
                if (x < inkMinX) inkMinX = x;
                if (x > inkMaxX) inkMaxX = x;
                if (y < inkMinY) inkMinY = y;
                if (y > inkMaxY) inkMaxY = y;
                hasInk = true;
            }
        }
    }
    iCtx.putImageData(iImg, 0, 0);
    stampRaster = { gray, layout, color, inkCanvas, inkMinX, inkMaxX, inkMinY, inkMaxY, hasInk };
    return stampRaster;
}

function drawStamp(canvas) {
    const imgLayer = ensureImageStampLayer();
    syncStampInk(imgLayer.scalePct);
    const hasImage = Boolean(state.stampGray && els.engraveCanvas.width > 0);
    const activeColor = state.stampColor;

    const baseW = hasImage ? els.engraveCanvas.width : 500;
    const baseH = hasImage ? els.engraveCanvas.height : 500;
    const rectW = els.stampCanvas.clientWidth || (els.sliderViewport ? els.sliderViewport.clientWidth : 800);
    const rectH = els.stampCanvas.clientHeight || Math.max(280, Math.round(window.innerHeight * 0.56));
    const preset = getStampPreset();
    const paper = preset ? getPreviewPaper() : null;
    const realAspect = paper ? paper.width / paper.height : Math.max(0.5, rectW / Math.max(1, rectH));

    const sh = Math.max(baseH, 600);
    const sw = Math.round(sh * realAspect);
    const side = Math.min(sw, sh), cx = sw / 2, cy = sh / 2;
    const isPreview = canvas === els.stampCanvas;
    const presetRadii = preset && getStampPresetRadii(side, preset);
    const exportPreset = preset && !isPreview;
    const pixelsPerMm = STAMP_PRINT_DPI / 25.4;
    canvas.width = exportPreset ? Math.round(preset.width * pixelsPerMm) : sw;
    canvas.height = exportPreset ? Math.round(preset.height * pixelsPerMm) : sh;
    const ctx = canvas.getContext('2d');
    if (isPreview) {
        // 화면 영역 밖의 도장 선도 축소하면 다시 보이도록 그리기 전에 배율을 적용한다.
        const { scale, x, y } = getStampViewTransform();
        ctx.setTransform(scale, 0, 0, scale, x, y);
    }

    let artworkScaleX = 1, artworkScaleY = 1;
    if (preset) {
        const targetW = exportPreset ? canvas.width : sw * preset.width / paper.width;
        const targetH = exportPreset ? canvas.height : sh * preset.height / paper.height;
        artworkScaleX = targetW / (2 * presetRadii.rx);
        artworkScaleY = targetH / (2 * presetRadii.ry);
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.scale(artworkScaleX, artworkScaleY);
        ctx.translate(-cx, -cy);
        ctx.beginPath();
        ctx.rect(cx - presetRadii.rx, cy - presetRadii.ry, 2 * presetRadii.rx, 2 * presetRadii.ry);
        ctx.clip();
    }

    const getLayerGeom = (l) => {
        const pct = (l.size || 95) / 100;
        const maxR = Math.max(20, (side / 2) - (l.thick || 6) - 12);
        let rx = maxR * pct, ry = maxR * pct;
        if (l.shape === 'ovalH') ry *= 0.72;
        else if (l.shape === 'ovalV') rx *= 0.72;
        if (presetRadii) {
            rx = Math.min(rx, presetRadii.rx * pct);
            ry = Math.min(ry, presetRadii.ry * pct);
        }
        return { rx, ry, cx, cy };
    };

    const borderLayers = state.stampLayers.filter((l) => l.type === 'border');
    const textLayers = state.stampLayers.filter((l) => l.type === 'text' && (l.text || '').trim());
    const sortedBySize = borderLayers.slice().sort((a, b) => b.size - a.size);
    const outerLayer = sortedBySize[0];
    const outerG = outerLayer ? getLayerGeom(outerLayer)
        : { rx: presetRadii?.rx ?? side * 0.46, ry: presetRadii?.ry ?? side * 0.46, cx, cy };
    const innerLayer = sortedBySize.at(-1);
    const innerG = innerLayer && getLayerGeom(innerLayer);
    const innerInset = innerLayer?.thick ?? 6;

    if (outerLayer && state.stampInvert) {
        ctx.save();
        buildStampPath(ctx, outerLayer.shape, outerG.cx, outerG.cy, outerG.rx, outerG.ry, 0);
        ctx.fillStyle = activeColor;
        ctx.fill();
        ctx.restore();
    }

    const useWhiteInk = Boolean(outerLayer && state.stampInvert);

    const drawStampImage = () => {
        if (!hasImage) {
            if (isPreview) state.stampMeta = null;
            return;
        }
        const color = useWhiteInk ? '#ffffff' : activeColor;
        const { inkCanvas, inkMinX, inkMaxX, inkMinY, inkMaxY, hasInk } = getStampRaster(baseW, baseH, color);

        const imgScale = (imgLayer.scalePct || 100) / 100;
        let fitRatio = 1.0, drawW = baseW, drawH = baseH, drawX = 0, drawY = 0, inkVisibleW = baseW, inkVisibleH = baseH;
        const boundW = innerG ? Math.max(8, innerG.rx - innerInset) * 2 : presetRadii ? presetRadii.rx * 2 : sw;
        const boundH = innerG ? Math.max(8, innerG.ry - innerInset) * 2 : presetRadii ? presetRadii.ry * 2 : sh;
        const baseWLimit = presetRadii ? boundW : side * 0.72;
        const baseHLimit = presetRadii ? boundH : side * 0.72;

        if (hasInk) {
            const inkW = Math.max(10, inkMaxX - inkMinX + 1);
            const inkH = Math.max(10, inkMaxY - inkMinY + 1);
            const inkCenterX = (inkMinX + inkMaxX + (preset ? 1 : 0)) / 2;
            const inkCenterY = (inkMinY + inkMaxY + (preset ? 1 : 0)) / 2;
            fitRatio = Math.min(baseWLimit / inkW, baseHLimit / inkH) * imgScale;
            drawW = baseW * fitRatio;
            drawH = baseH * fitRatio;

            inkVisibleW = inkW * fitRatio;
            inkVisibleH = inkH * fitRatio;

            // 화면보다 작으면 좌우는 중앙(0) 고정 & 상하만 경계 내 이동 / 화면보다 크면 커진 크기만큼 좌우·상하 자유 이동
            const maxOffX = inkVisibleW > boundW ? (inkVisibleW - boundW) * 0.5 : 0;
            const maxOffY = Math.abs(boundH - inkVisibleH) * 0.5;
            imgLayer.offX = Math.max(-maxOffX, Math.min(maxOffX, imgLayer.offX || 0));
            imgLayer.offY = Math.max(-maxOffY, Math.min(maxOffY, imgLayer.offY || 0));

            drawX = cx - inkCenterX * fitRatio + imgLayer.offX;
            drawY = cy - inkCenterY * fitRatio + imgLayer.offY;

        } else {
            fitRatio = Math.min(baseWLimit / baseW, baseHLimit / baseH) * imgScale;
            drawW = baseW * fitRatio;
            drawH = baseH * fitRatio;
            inkVisibleW = drawW;
            inkVisibleH = drawH;

            if (inkVisibleW <= boundW) imgLayer.offX = 0;
            if (inkVisibleH <= boundH) imgLayer.offY = 0;

            drawX = cx - drawW / 2 + (imgLayer.offX || 0);
            drawY = cy - drawH / 2 + (imgLayer.offY || 0);
        }

        if (isPreview) {
            const dx = cx + (drawX - cx) * artworkScaleX;
            const dy = cy + (drawY - cy) * artworkScaleY;
            const inkBounds = hasInk ? {
                dx: dx + inkMinX * fitRatio * artworkScaleX,
                dy: dy + inkMinY * fitRatio * artworkScaleY,
                dw: inkVisibleW * artworkScaleX,
                dh: inkVisibleH * artworkScaleY
            } : null;
            state.stampMeta = { dx, dy, dw: drawW * artworkScaleX, dh: drawH * artworkScaleY, inkBounds };
        }
        ctx.save();
        if (innerLayer) {
            buildStampPath(ctx, innerLayer.shape, innerG.cx, innerG.cy, innerG.rx, innerG.ry, innerInset);
            ctx.clip();
        }
        ctx.drawImage(inkCanvas, drawX, drawY, drawW, drawH);
        ctx.restore();
    };

    const drawStampTexts = () => {
        if (!textLayers.length) return;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        textLayers.forEach((tLayer) => {
            const txt = tLayer.text.trim();
            const isVert = tLayer.textDir === 'vertical';
            const tx = cx + (tLayer.offX || 0);
            const ty = cy + (tLayer.offY || 0);
            const fontPt = tLayer.fontPt || 24;
            const fSize = Math.max(8, Math.round(fontPt * (4 / 3) * (side / 500)));
            const layerFont = tLayer.fontFamily || STAMP_FONTS[0].value;

            const normDist = Math.hypot((tx - outerG.cx) / Math.max(1, outerG.rx), (ty - outerG.cy) / Math.max(1, outerG.ry));
            ctx.fillStyle = (useWhiteInk && normDist <= 1.0) ? '#ffffff' : activeColor;

            if (tLayer.textCurve === 'curved') {
                const dx = tx - outerG.cx, dy = ty - outerG.cy;
                const aspect = outerG.ry / Math.max(1, outerG.rx);
                const rx = Math.max(24, Math.hypot(dx, dy / Math.max(0.2, aspect)));
                const ry = Math.max(24, rx * aspect);
                const crossOffset = isVert ? dx : dy;
                // The text stays anchored to the pointer as the curve changes direction.
                drawCurvedStampText(ctx, txt, {
                    x: tx, y: ty, rx, ry, vertical: isVert,
                    bend: crossOffset / Math.hypot(crossOffset, fSize * 2),
                    fontSize: fSize, fontFamily: layerFont
                });
            } else {
                ctx.font = '900 ' + fSize + 'px ' + layerFont;
                if (isVert) {
                    const chars = Array.from(txt);
                    const lineH = fSize * 1.12;
                    const startY = ty - (lineH * chars.length) / 2 + lineH / 2;
                    chars.forEach((ch, i) => ctx.fillText(ch, tx, startY + i * lineH));
                } else {
                    ctx.fillText(txt, tx, ty, sw - 16);
                }
            }
        });
    };

    const drawStampBorders = () => {
        borderLayers.forEach((layer) => {
            if (layer.transparent) return;
            const g = getLayerGeom(layer);
            ctx.save();
            ctx.strokeStyle = activeColor;
            ctx.lineWidth = layer.thick;
            buildStampPath(ctx, layer.shape, g.cx, g.cy, g.rx, g.ry, layer.thick / 2);
            ctx.stroke();
            ctx.restore();
        });
    };

    const activeLayer = getActiveStampLayer();
    if (activeLayer && activeLayer.type === 'image') {
        drawStampTexts(); drawStampBorders(); drawStampImage();
    } else if (activeLayer && activeLayer.type === 'text') {
        drawStampImage(); drawStampBorders(); drawStampTexts();
    } else {
        drawStampImage(); drawStampTexts(); drawStampBorders();
    }
}
