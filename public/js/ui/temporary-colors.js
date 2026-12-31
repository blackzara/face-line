const TEMPORARY_COLOR_SLOTS = 2;

export function initTemporaryColors(container, picker, onSelectColor, isEnabled = () => true) {
    let activeSlot = null;

    function setActiveSlot(slot) {
        activeSlot = slot;
        for (const button of container.children) {
            button.setAttribute('aria-pressed', String(button === slot));
        }
    }

    for (let index = 1; index <= TEMPORARY_COLOR_SLOTS; index++) {
        const label = `임시 색상 ${index}`;
        const slot = document.createElement('button');
        slot.type = 'button';
        slot.className = 'temporary-color-slot';
        slot.setAttribute('aria-label', label);
        slot.setAttribute('aria-pressed', 'false');
        slot.title = label;
        slot.addEventListener('click', () => {
            if (!isEnabled()) return;
            setActiveSlot(slot);
            onSelectColor(slot.dataset.color || picker.value);
        });
        container.append(slot);
    }

    picker.addEventListener('input', () => {
        if (isEnabled()) onSelectColor(picker.value);
    });
    picker.addEventListener('change', () => {
        if (!isEnabled()) return;
        const color = picker.value;
        if (activeSlot) {
            activeSlot.dataset.color = color;
            activeSlot.style.backgroundColor = color;
            activeSlot.title = `${activeSlot.getAttribute('aria-label')} (${color})`;
        }
        onSelectColor(color);
    });

    return {
        get hasSelection() { return activeSlot !== null && isEnabled(); },
        clearSelection() { setActiveSlot(null); }
    };
}
