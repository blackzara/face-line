import { state } from '../core/state.js';
import { els } from '../core/dom.js';
import { SHAPE_NAMES, STAMP_FONTS, STAMP_IMAGE_MIN_SCALE, STAMP_IMAGE_MAX_SCALE } from '../config/stamp-config.js';
import { ensureImageStampLayer, getStampPreset, getStampPresetRadii, renderStampPreview } from '../engines/stamp-engine.js';
import { updateZoomBadge, updateDimensionDisplay, applyCanvasZoomTransform } from './viewport-ui.js';

const MAX_STAMP_BORDERS = 10;
const STAMP_TEXT_PLACEMENTS = [
    { direction: 'vertical', x: -1, y: 0 },
    { direction: 'vertical', x: 1, y: 0 },
    { direction: 'horizontal', x: 0, y: 1 },
    { direction: 'horizontal', x: 0, y: -1 },
    { direction: 'vertical', x: 0, y: 0 }
];

function syncStampAddButton() {
    const reachedLimit = els.stampShapeSelect.value !== 'text'
        && state.stampLayers.filter((layer) => layer.type === 'border').length >= MAX_STAMP_BORDERS;
    els.addStampLayerBtn.disabled = reachedLimit;
    els.addStampLayerBtn.textContent = reachedLimit ? `최대 ${MAX_STAMP_BORDERS}개` : '+ 추가';
}

function createMicroSliderRow(labelTxt, min, max, val, unit, disabled, onChangeVal, step = 1) {
    const subLine = document.createElement('div');
    subLine.className = 'stamp-sub-slider';

    const lbl = document.createElement('span');
    lbl.className = 'stamp-slider-label';
    lbl.textContent = labelTxt;

    const decBtn = document.createElement('button');
    decBtn.type = 'button';
    decBtn.className = 'step-tri-btn';
    decBtn.textContent = '◀';
    decBtn.disabled = disabled;
    decBtn.setAttribute('aria-label', `${labelTxt} 줄이기`);

    const rng = document.createElement('input');
    rng.type = 'range';
    rng.min = String(min);
    rng.max = String(max);
    rng.step = String(step);
    rng.value = String(val);
    rng.disabled = disabled;
    rng.setAttribute('aria-label', labelTxt);

    const incBtn = document.createElement('button');
    incBtn.type = 'button';
    incBtn.className = 'step-tri-btn';
    incBtn.textContent = '▶';
    incBtn.disabled = disabled;
    incBtn.setAttribute('aria-label', `${labelTxt} 늘리기`);

    const valSp = document.createElement('span');
    valSp.className = 'val';
    valSp.textContent = val + unit;

    let currentValue = val;
    const applyVal = (next) => {
        if (disabled) return;
        const clamped = Math.max(min, Math.min(max, Math.round(next)));
        currentValue = clamped;
        rng.value = String(clamped);
        valSp.textContent = clamped + unit;
        onChangeVal(clamped);
    };

    ['mousedown', 'touchstart', 'pointerdown'].forEach((ev) => rng.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }));
    rng.addEventListener('input', () => applyVal(parseInt(rng.value, 10)));
    decBtn.addEventListener('click', (e) => { e.stopPropagation(); applyVal(currentValue - step); });
    incBtn.addEventListener('click', (e) => { e.stopPropagation(); applyVal(currentValue + step); });

    subLine.append(lbl, decBtn, rng, incBtn, valSp);
    return subLine;
}

export function selectStampLayer(layerId) {
    if (layerId !== null) {
        const layer = state.stampLayers.find((item) => item.id === layerId);
        if (!layer || (layer.type === 'image' && !state.sourceCanvasSafe)) return;
    }
    state.activeStampLayerId = layerId;
    renderStampLayerRows();
    renderStampPreview(updateDimensionDisplay);
    updateZoomBadge();
}

function createLayerCheckbox(text, checked) {
    const label = document.createElement('label');
    label.className = 'stamp-layer-check';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = Boolean(checked);
    const caption = document.createElement('span');
    caption.textContent = text;
    label.append(checkbox, caption);
    return { label, checkbox };
}

export function renderStampLayerRows() {
    if (!els.stampLayerList) return;
    ensureImageStampLayer();

    const layers = state.currentSlide === 4 ? state.stampLayers : state.stampLayers.slice(0, 1);
    const scroller = els.stampLayerList;
    const scrollTop = scroller.scrollTop;
    els.stampLayerList.textContent = '';

    layers.forEach((layer, idx) => {
        const unavailable = layer.type === 'image' && !state.sourceCanvasSafe;
        const isSelected = !unavailable && layer.id === state.activeStampLayerId;
        const row = document.createElement('div');
        row.className = 'stamp-layer-row' + (isSelected ? ' selected' : '');
        if (unavailable) {
            row.setAttribute('aria-disabled', 'true');
        }

        row.addEventListener('click', (e) => {
            if (unavailable || e.target.closest('input, select, button, label')) return;
            selectStampLayer(state.activeStampLayerId === layer.id ? null : layer.id);
        });

        const mainLine = document.createElement('div');
        mainLine.className = 'stamp-layer-main';

        const { label: lockLabel, checkbox: lockChk } = createLayerCheckbox('고정', layer.locked);
        lockChk.disabled = unavailable;

        lockChk.addEventListener('change', () => {
            layer.locked = lockChk.checked;
            state.activeStampLayerId = layer.id;
            renderStampLayerRows();
            renderStampPreview(updateDimensionDisplay);
            updateZoomBadge();
        });

        if (layer.type === 'image') {
            mainLine.classList.add('stamp-image-main');
            const titleSpan = document.createElement('span');
            titleSpan.className = 'stamp-image-title';
            const titleColor = unavailable ? 'var(--muted)' : isSelected ? '#1d4ed8' : '#1e293b';
            titleSpan.style.color = titleColor;
            titleSpan.textContent = `${idx + 1}. 이미지`;
            titleSpan.title = titleSpan.textContent;

            const centerBtn = document.createElement('button');
            centerBtn.type = 'button';
            centerBtn.className = 'stamp-center-btn';
            centerBtn.textContent = '중앙';
            centerBtn.disabled = unavailable || Boolean(layer.locked);
            centerBtn.title = '배율은 유지하고 위치만 정중앙으로 이동';
            centerBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (layer.locked) return;
                layer.offX = 0;
                layer.offY = 0;
                state.zoomPanX = 0;
                state.zoomPanY = 0;
                applyCanvasZoomTransform();
            });

            const sizeSlider = createMicroSliderRow('크기', STAMP_IMAGE_MIN_SCALE, STAMP_IMAGE_MAX_SCALE, layer.scalePct, '%', centerBtn.disabled, (v) => {
                layer.scalePct = v;
                renderStampPreview(updateDimensionDisplay);
                updateZoomBadge();
            }, 10);
            mainLine.append(titleSpan, sizeSlider, centerBtn, lockLabel);
            row.appendChild(mainLine);

        } else if (layer.type === 'text') {
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'stamp-del-btn';
            delBtn.title = '삭제';
            delBtn.textContent = 'X';
            delBtn.addEventListener('click', () => {
                state.stampLayers.splice(idx, 1);
                if (state.activeStampLayerId === layer.id) state.activeStampLayerId = state.stampLayers[0].id;
                renderStampLayerRows();
                renderStampPreview(updateDimensionDisplay);
                updateZoomBadge();
            });

            const titleSpan = document.createElement('span');
            Object.assign(titleSpan.style, { whiteSpace: 'nowrap', fontSize: '0.78rem', color: isSelected ? '#1d4ed8' : '#2563eb' });
            titleSpan.textContent = `${idx + 1}.문구`;

            const fontSel = document.createElement('select');
            fontSel.className = 'stamp-select';
            fontSel.disabled = Boolean(layer.locked);
            Object.assign(fontSel.style, { padding: '3px 4px', fontSize: '0.75rem' });
            const curFont = layer.fontFamily || STAMP_FONTS[0].value;
            STAMP_FONTS.forEach((f) => {
                const opt = document.createElement('option');
                opt.value = f.value;
                opt.textContent = f.label;
                if (curFont === f.value) opt.selected = true;
                fontSel.appendChild(opt);
            });

            const dirSel = document.createElement('select');
            dirSel.className = 'stamp-select';
            dirSel.disabled = Boolean(layer.locked);
            Object.assign(dirSel.style, { padding: '3px 4px', fontSize: '0.75rem' });
            [['horizontal', '가로'], ['vertical', '세로']].forEach(([v, label]) => {
                const opt = document.createElement('option');
                opt.value = v;
                opt.textContent = label;
                if ((layer.textDir || 'horizontal') === v) opt.selected = true;
                dirSel.appendChild(opt);
            });

            const { label: curveLabel, checkbox: curveChk } = createLayerCheckbox('굴곡', layer.textCurve === 'curved');
            curveChk.disabled = Boolean(layer.locked);

            const txtInp = document.createElement('input');
            txtInp.type = 'text';
            txtInp.className = 'stamp-text-input';
            txtInp.placeholder = '문구 입력 (드래그 이동)';
            txtInp.maxLength = 20;
            txtInp.value = layer.text;
            txtInp.disabled = Boolean(layer.locked);
            Object.assign(txtInp.style, { flex: '1', minWidth: '75px', padding: '4px 7px', fontSize: '0.78rem' });

            fontSel.addEventListener('change', () => { layer.fontFamily = fontSel.value; renderStampPreview(updateDimensionDisplay); });
            dirSel.addEventListener('change', () => {
                layer.textDir = dirSel.value;
                if (layer.textDir === 'vertical') layer.offY = 0;
                else layer.offX = 0;
                renderStampPreview(updateDimensionDisplay);
            });
            curveChk.addEventListener('change', () => {
                layer.textCurve = curveChk.checked ? 'curved' : 'straight';
                renderStampPreview(updateDimensionDisplay);
            });
            txtInp.addEventListener('input', () => { layer.text = txtInp.value; renderStampPreview(updateDimensionDisplay); });
            txtInp.addEventListener('focus', () => { if (state.activeStampLayerId !== layer.id) selectStampLayer(layer.id); });

            const actions = document.createElement('div');
            actions.className = 'stamp-layer-actions';
            actions.append(curveLabel, lockLabel, delBtn);
            mainLine.classList.add('stamp-text-main');
            mainLine.append(titleSpan, fontSel, dirSel, txtInp, actions);
            row.appendChild(mainLine);

            row.appendChild(createMicroSliderRow('크기', 8, 120, layer.fontPt || 24, 'pt', Boolean(layer.locked), (v) => {
                layer.fontPt = v;
                renderStampPreview(updateDimensionDisplay);
            }));

        } else {
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'stamp-del-btn';
            delBtn.title = '삭제';
            delBtn.textContent = 'X';
            delBtn.addEventListener('click', () => {
                state.stampLayers.splice(idx, 1);
                if (state.activeStampLayerId === layer.id) state.activeStampLayerId = state.stampLayers[0].id;
                renderStampLayerRows();
                renderStampPreview(updateDimensionDisplay);
                updateZoomBadge();
            });

            const titleSpan = document.createElement('span');
            titleSpan.className = 'stamp-border-title';
            titleSpan.style.color = isSelected ? '#1d4ed8' : '#1e293b';
            const shapeName = SHAPE_NAMES[layer.shape] || layer.shape;
            const layerNumber = document.createElement('span');
            layerNumber.textContent = `${idx + 1}. `;
            const shapeLabel = document.createElement('span');
            shapeLabel.textContent = shapeName.replace(' ', '\n');
            titleSpan.append(layerNumber, shapeLabel);
            titleSpan.title = `${idx + 1}. ${shapeName}`;

            const thicknessSlider = createMicroSliderRow('굵기', 1, 25, layer.thick, 'px', Boolean(layer.locked), (v) => {
                layer.thick = v;
                renderStampPreview(updateDimensionDisplay);
            });
            const sizeSlider = createMicroSliderRow('크기', 10, 10000, layer.size || 95, '%', Boolean(layer.locked), (v) => {
                layer.size = v;
                renderStampPreview(updateDimensionDisplay);
                updateZoomBadge();
            });
            const sliders = document.createElement('div');
            sliders.className = 'stamp-border-sliders';
            sliders.append(thicknessSlider, sizeSlider);

            const { label: transparentLabel, checkbox: transparentChk } = createLayerCheckbox('투명', layer.transparent);
            transparentChk.addEventListener('change', () => {
                layer.transparent = transparentChk.checked;
                renderStampPreview(updateDimensionDisplay);
            });

            const actions = document.createElement('div');
            actions.className = 'stamp-layer-actions';
            actions.append(transparentLabel, lockLabel, delBtn);
            mainLine.classList.add('stamp-border-main');
            mainLine.append(titleSpan, sliders, actions);
            row.appendChild(mainLine);
        }

        if (layer.locked) {
            row.querySelectorAll('input:not([type="checkbox"]), select, button:not(.stamp-del-btn)').forEach((el) => {
                el.style.opacity = '0.5';
            });
        }
        els.stampLayerList.appendChild(row);
    });
    if (scrollTop) scroller.scrollTop = scrollTop;
    syncStampAddButton();
    els.stampLayerList.dispatchEvent(new Event('faceline:stamp-layers-changed'));
}

export function initStampUIEvents() {
    els.stampShapeSelect.addEventListener('change', syncStampAddButton);

    els.stampInvertBtn.addEventListener('click', () => {
        state.stampInvert = !state.stampInvert;
        els.stampInvertBtn.classList.toggle('active', state.stampInvert);
        renderStampPreview(updateDimensionDisplay);
    });

    els.addStampLayerBtn.addEventListener('click', () => {
        ensureImageStampLayer();
        const shape = els.stampShapeSelect.value;
        const newId = Date.now() + Math.random();

        if (shape === 'text') {
            const placementIndex = state.stampTextPlacementIndex;
            const { direction, x, y } = STAMP_TEXT_PLACEMENTS[placementIndex];
            const side = Math.min(els.stampCanvas.width, els.stampCanvas.height);
            const preset = getStampPreset();
            const { rx, ry } = preset ? getStampPresetRadii(side, preset) : { rx: side / 2, ry: side / 2 };
            state.stampLayers.push({
                id: newId,
                type: 'text',
                text: '',
                fontFamily: STAMP_FONTS[0].value,
                textDir: direction,
                textCurve: 'curved',
                fontPt: 24,
                offX: x * rx / 2,
                offY: y * ry / 2,
                locked: false
            });
            state.stampTextPlacementIndex = Math.min(placementIndex + 1, STAMP_TEXT_PLACEMENTS.length - 1);
        } else {
            const borderLayers = state.stampLayers.filter((l) => l.type === 'border');
            if (borderLayers.length >= MAX_STAMP_BORDERS) return;
            const defaultSize = borderLayers.length === 0 ? 95 : Math.max(35, borderLayers[borderLayers.length - 1].size - 12);
            const defaultThick = borderLayers.length === 0 ? 6 : 3;
            state.stampLayers.push({
                id: newId,
                type: 'border',
                shape,
                size: defaultSize,
                thick: defaultThick,
                transparent: false,
                locked: false
            });
        }
        state.activeStampLayerId = newId;
        renderStampLayerRows();
        const newRow = els.stampLayerList.lastElementChild;
        if (newRow) {
            const scroller = els.stampLayerList;
            scroller.scrollTop += newRow.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        }
        renderStampPreview(updateDimensionDisplay);
        updateZoomBadge();
    });
}
