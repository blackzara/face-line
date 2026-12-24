/**
 * 슬라이더 표시 문자열 포맷팅
 */
function formatSliderValue(item, val) {
    const num = Number(val);
    const formatted = item.fixed !== undefined ? num.toFixed(item.fixed) : String(num);
    const prefix = (item.showPlus && num > 0) ? '+' : '';
    return prefix + formatted + (item.unit || '');
}

/**
 * 단일 제어 슬라이더 카드(Select 또는 Range + ◀/▶ 스텝 버튼) DOM 생성
 */
export function createControlCard(item, currentValue, onChange) {
    const card = document.createElement('div');
    card.className = 'control-chip-card';

    const hdr = document.createElement('div');
    hdr.className = 'control-header';

    const lbl = document.createElement('span');
    lbl.textContent = item.label;
    hdr.appendChild(lbl);

    // 1. 드롭다운(Select) 타입 카드
    if (item.type === 'select') {
        const sel = document.createElement('select');
        sel.className = 'stamp-select';
        Object.assign(sel.style, { width: '100%', padding: '3px 6px', fontSize: '0.76rem', marginTop: '1px' });

        item.options.forEach((opt) => {
            const o = document.createElement('option');
            o.value = opt.id;
            o.textContent = opt.name;
            if (currentValue === opt.id) o.selected = true;
            sel.appendChild(o);
        });

        sel.addEventListener('change', () => onChange(sel.value));
        card.appendChild(hdr);
        card.appendChild(sel);
        return card;
    }

    // 2. 범위 슬라이더(Range) 타입 카드
    const valSp = document.createElement('span');
    valSp.className = 'val';
    valSp.textContent = formatSliderValue(item, currentValue);
    hdr.appendChild(valSp);

    const row = document.createElement('div');
    row.className = 'range-step-row';

    const bDec = document.createElement('button');
    bDec.type = 'button';
    bDec.className = 'step-tri-btn';
    bDec.textContent = '◀';

    const rng = document.createElement('input');
    rng.type = 'range';
    rng.min = String(item.min);
    rng.max = String(item.max);
    rng.step = String(item.step);
    rng.value = String(currentValue);

    const bInc = document.createElement('button');
    bInc.type = 'button';
    bInc.className = 'step-tri-btn';
    bInc.textContent = '▶';

    const decPlaces = (String(item.step).split('.')[1] || '').length;

    const applyChange = (nextRaw) => {
        const rounded = Number(nextRaw.toFixed(decPlaces));
        const clamped = Math.max(item.min, Math.min(item.max, rounded));
        rng.value = String(clamped);
        valSp.textContent = formatSliderValue(item, clamped);
        onChange(clamped);
    };

    ['mousedown', 'touchstart', 'pointerdown'].forEach((ev) => {
        rng.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    });

    rng.addEventListener('input', () => applyChange(parseFloat(rng.value)));
    bDec.addEventListener('click', () => applyChange(parseFloat(rng.value) - item.step));
    bInc.addEventListener('click', () => applyChange(parseFloat(rng.value) + item.step));

    row.appendChild(bDec);
    row.appendChild(rng);
    row.appendChild(bInc);

    card.appendChild(hdr);
    card.appendChild(row);
    return card;
}

/**
 * 각인용 SVG 단일 박스 내부 슬라이더 렌더링
 */
export function renderSingleBoxSlider(container, item, currentValue, onChange) {
    if (!container) return;
    container.textContent = '';

    const hdr = document.createElement('div');
    hdr.className = 'control-header';

    const lbl = document.createElement('span');
    lbl.textContent = item.label;

    const valSp = document.createElement('span');
    valSp.className = 'val';
    valSp.textContent = formatSliderValue(item, currentValue);

    hdr.appendChild(lbl);
    hdr.appendChild(valSp);

    const row = document.createElement('div');
    row.className = 'range-step-row';

    const bDec = document.createElement('button');
    bDec.type = 'button';
    bDec.className = 'step-tri-btn';
    bDec.textContent = '◀';

    const rng = document.createElement('input');
    rng.type = 'range';
    rng.min = String(item.min);
    rng.max = String(item.max);
    rng.step = String(item.step);
    rng.value = String(currentValue);

    const bInc = document.createElement('button');
    bInc.type = 'button';
    bInc.className = 'step-tri-btn';
    bInc.textContent = '▶';

    const applyChange = (nextRaw) => {
        const clamped = Math.max(item.min, Math.min(item.max, Math.round(nextRaw)));
        rng.value = String(clamped);
        valSp.textContent = formatSliderValue(item, clamped);
        onChange(clamped);
    };

    ['mousedown', 'touchstart', 'pointerdown'].forEach((ev) => {
        rng.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    });

    rng.addEventListener('input', () => applyChange(parseFloat(rng.value)));
    bDec.addEventListener('click', () => applyChange(parseFloat(rng.value) - item.step));
    bInc.addEventListener('click', () => applyChange(parseFloat(rng.value) + item.step));

    row.appendChild(bDec);
    row.appendChild(rng);
    row.appendChild(bInc);

    container.appendChild(hdr);
    container.appendChild(row);
}

