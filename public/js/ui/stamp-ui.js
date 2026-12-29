import { state } from '../core/state.js';
import { els } from '../core/dom.js';
import { SHAPE_NAMES, STAMP_FONTS } from '../config/stamp-config.js';
import { ensureImageStampLayer, renderStampPreview } from '../engines/stamp-engine.js';
import { updateZoomBadge, updateDimensionDisplay, applyCanvasZoomTransform } from './viewport-ui.js';

function createMicroSliderRow(labelTxt, min, max, val, unit, disabled, onChangeVal) {
    const subLine = document.createElement('div');
    subLine.className = 'stamp-sub-slider';

    const lbl = document.createElement('span');
    Object.assign(lbl.style, { fontSize: '0.75rem', fontWeight: '700', color: '#475569', whiteSpace: 'nowrap', minWidth: '34px' });
    lbl.textContent = labelTxt;

    const decBtn = document.createElement('button');
    decBtn.type = 'button';
    decBtn.className = 'step-tri-btn';
    decBtn.textContent = '◀';
    decBtn.disabled = disabled;

    const rng = document.createElement('input');
    rng.type = 'range';
    rng.min = String(min);
    rng.max = String(max);
    rng.step = '1';
    rng.value = String(val);
    rng.disabled = disabled;
    Object.assign(rng.style, { flex: '1', minWidth: '60px' });

    const incBtn = document.createElement('button');
    incBtn.type = 'button';
    incBtn.className = 'step-tri-btn';
    incBtn.textContent = '▶';
    incBtn.disabled = disabled;

    const valSp = document.createElement('span');
    valSp.className = 'val';
    Object.assign(valSp.style, { fontSize: '0.75rem', minWidth: '46px', textAlign: 'right', whiteSpace: 'nowrap' });
    valSp.textContent = val + unit;

    const applyVal = (next) => {
        if (disabled) return;
        const clamped = Math.max(min, Math.min(max, Math.round(next)));
        rng.value = String(clamped);
        valSp.textContent = clamped + unit;
        onChangeVal(clamped);
    };

    ['mousedown', 'touchstart', 'pointerdown'].forEach((ev) => rng.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }));
    rng.addEventListener('input', () => applyVal(parseInt(rng.value, 10)));
    decBtn.addEventListener('click', (e) => { e.stopPropagation(); applyVal(parseInt(rng.value, 10) - 1); });
    incBtn.addEventListener('click', (e) => { e.stopPropagation(); applyVal(parseInt(rng.value, 10) + 1); });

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

    if (state.currentSlide !== 4) {
        els.stampLayerList.textContent = '';
        return;
    }
    els.stampLayerList.textContent = '';

    state.stampLayers.forEach((layer, idx) => {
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
            const titleSpan = document.createElement('span');
            const titleColor = unavailable ? 'var(--muted)' : isSelected ? '#1d4ed8' : '#1e293b';
            Object.assign(titleSpan.style, { whiteSpace: 'nowrap', fontSize: '0.8rem', color: titleColor, flex: '1' });
            titleSpan.textContent = unavailable ? `${idx + 1}. 이미지 (사진 없음)` : `${idx + 1}. 이미지`;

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

            mainLine.append(titleSpan, centerBtn, lockLabel);
            row.appendChild(mainLine);

            row.appendChild(createMicroSliderRow('크기', 10, 10000, layer.scalePct || 100, '%', centerBtn.disabled, (v) => {
                layer.scalePct = v;
                renderStampPreview(updateDimensionDisplay);
                updateZoomBadge();
            }));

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
            dirSel.addEventListener('change', () => { layer.textDir = dirSel.value; renderStampPreview(updateDimensionDisplay); });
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
            Object.assign(titleSpan.style, { whiteSpace: 'nowrap', minWidth: '72px', fontSize: '0.8rem', color: isSelected ? '#1d4ed8' : '#1e293b' });
            titleSpan.textContent = `${idx + 1}. ${SHAPE_NAMES[layer.shape] || layer.shape}`;

            const thickLabel = document.createElement('span');
            Object.assign(thickLabel.style, { whiteSpace: 'nowrap', fontSize: '0.76rem', color: '#475569' });
            thickLabel.textContent = '굵기';

            const thickVal = document.createElement('span');
            thickVal.className = 'val';
            Object.assign(thickVal.style, { whiteSpace: 'nowrap', fontSize: '0.76rem', minWidth: '30px', textAlign: 'right' });
            thickVal.textContent = layer.thick + 'px';

            const thickRng = document.createElement('input');
            thickRng.type = 'range';
            thickRng.min = '1';
            thickRng.max = '25';
            thickRng.step = '1';
            thickRng.value = String(layer.thick);
            thickRng.disabled = Boolean(layer.locked);
            Object.assign(thickRng.style, { flex: '1', minWidth: '55px' });

            ['mousedown', 'touchstart', 'pointerdown'].forEach((ev) => thickRng.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }));
            thickRng.addEventListener('input', () => {
                layer.thick = parseInt(thickRng.value, 10);
                thickVal.textContent = layer.thick + 'px';
                renderStampPreview(updateDimensionDisplay);
            });

            const { label: transparentLabel, checkbox: transparentChk } = createLayerCheckbox('투명', layer.transparent);
            transparentChk.addEventListener('change', () => {
                layer.transparent = transparentChk.checked;
                renderStampPreview(updateDimensionDisplay);
            });

            const actions = document.createElement('div');
            actions.className = 'stamp-layer-actions';
            actions.append(transparentLabel, lockLabel, delBtn);
            mainLine.classList.add('stamp-border-main');
            mainLine.append(titleSpan, thickLabel, thickVal, thickRng, actions);
            row.appendChild(mainLine);

            row.appendChild(createMicroSliderRow('크기', 10, 10000, layer.size || 95, '%', Boolean(layer.locked), (v) => {
                layer.size = v;
                renderStampPreview(updateDimensionDisplay);
                updateZoomBadge();
            }));
        }

        if (layer.locked) {
            row.querySelectorAll('input:not([type="checkbox"]), select, button:not(.stamp-del-btn)').forEach((el) => {
                el.style.opacity = '0.5';
            });
        }
        els.stampLayerList.appendChild(row);
    });
    els.stampLayerList.dispatchEvent(new Event('faceline:stamp-layers-changed'));
}

export function initStampUIEvents() {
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
            const textCount = state.stampLayers.filter((l) => l.type === 'text').length;
            state.stampLayers.push({
                id: newId,
                type: 'text',
                text: '',
                fontFamily: STAMP_FONTS[0].value,
                textDir: 'horizontal',
                textCurve: 'curved',
                fontPt: 24,
                offX: 0,
                offY: textCount === 0 ? 150 : -150,
                locked: false
            });
        } else {
            const borderLayers = state.stampLayers.filter((l) => l.type === 'border');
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
        renderStampPreview(updateDimensionDisplay);
        updateZoomBadge();
    });
}
