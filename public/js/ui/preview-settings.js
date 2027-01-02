import { els } from '../core/dom.js';
import { state } from '../core/state.js';
import { STAMP_PRESETS } from '../config/stamp-config.js';
import { getPaperSize } from '../engines/paper-export.js';
import { initWorksheetWatermarks } from './worksheet-watermark.js';

const settings = { paper: 'a4', orientation: 'auto', showWorksheet: false, showOriginal: false };

export function getPreviewPaper() {
    return getPaperSize(settings.paper, settings.orientation, state.sourceCanvasSafe ?? { width: 1, height: 1 });
}

export function initPreviewSettings(updateLayout, updateStamp) {
    const button = document.getElementById('settingsBtn');
    const dialog = document.getElementById('previewSettingsDialog');
    const form = dialog.querySelector('form');
    const { paper, orientation, excludeWatermark, showWorksheet, showOriginal, stampPreset } = form.elements;
    for (const [value, preset] of Object.entries(STAMP_PRESETS)) {
        stampPreset.add(new Option(preset.label, value));
    }
    const cancel = form.querySelector('[value="cancel"]');
    const syncWorksheetWatermarks = initWorksheetWatermarks(getPreviewPaper);
    syncWorksheetWatermarks(settings);

    button.addEventListener('click', () => {
        const canConfigureWorksheet = state.currentTab === 'coloring' || state.currentTab === 'engrave';
        stampPreset.disabled = state.currentTab !== 'stamp';
        stampPreset.labels[0].hidden = stampPreset.disabled;
        stampPreset.value = state.stampPreset;
        paper.value = settings.paper;
        orientation.value = settings.orientation;
        excludeWatermark.checked = els.sliderViewport.hasAttribute('data-watermark-excluded');
        for (const option of [showWorksheet, showOriginal]) {
            option.disabled = !canConfigureWorksheet;
            option.labels[0].hidden = option.disabled;
            option.checked = settings[option.name];
        }
        dialog.showModal();
    });
    cancel.addEventListener('click', () => dialog.close());
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        settings.paper = paper.value;
        settings.orientation = orientation.value;
        if (!showWorksheet.disabled) {
            settings.showWorksheet = showWorksheet.checked;
            settings.showOriginal = showOriginal.checked;
        }
        els.sliderViewport.toggleAttribute('data-watermark-excluded', excludeWatermark.checked);
        syncWorksheetWatermarks(settings);
        if (!stampPreset.disabled) {
            const presetChanged = state.stampPreset !== stampPreset.value;
            state.stampPreset = stampPreset.value;
            updateStamp(presetChanged);
        }
        dialog.close();
        updateLayout();
    });
    let observedPhoto = state.sourceCanvasSafe;
    els.origCanvas.addEventListener('faceline:photo-redrawn', () => {
        if (observedPhoto === state.sourceCanvasSafe) return;
        observedPhoto = state.sourceCanvasSafe;
        syncWorksheetWatermarks(settings);
        if (settings.orientation === 'auto') updateLayout();
    });
}
