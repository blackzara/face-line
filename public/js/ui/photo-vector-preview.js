import { state } from '../core/state.js';
import { createPhotoVector, createEngraveVector, createColoringVector } from '../engines/photo-vector.js';

function initVectorPreviews() {
    const app = document.getElementById('appContainer');
    const group = app.querySelector('.preview-mode-buttons');
    const pixelButton = group.querySelector('[data-preview-mode="pixel"]');
    const vectorButton = group.querySelector('[data-preview-mode="vector"]');
    const previews = new Map();

    let vectorSelected = false;

    function syncPreview() {
        const active = previews.get(app.dataset.tab);
        const canShowVector = Boolean(active && state.sourceCanvasSafe);
        const showVector = canShowVector && vectorSelected;
        vectorButton.disabled = !canShowVector;
        vectorButton.title = canShowVector ? '현재 화면을 벡터로 보기' : '사진을 올린 뒤 벡터 미리보기를 사용할 수 있어요';
        pixelButton.setAttribute('aria-pressed', String(!showVector));
        vectorButton.setAttribute('aria-pressed', String(showVector));

        for (const preview of previews.values()) {
            preview.update(showVector && preview === active);
        }
    }

    function handleError(error) {
        console.error('벡터 미리보기 변환 실패', error);
        vectorSelected = false;
        syncPreview();
        vectorButton.title = '벡터 변환에 실패했습니다. 다시 시도해 주세요.';
    }

    previews.set('photo', createCanvasPreview('origCanvas', '벡터로 표현한 사진', syncPreview, handleError));
    previews.set('sketch', createCanvasPreview('sketchCanvas', '벡터로 표현한 연필 스케치', syncPreview, handleError));
    previews.set('coloring', createCanvasPreview('coloringCanvas', '벡터로 표현한 색칠 도안', syncPreview, handleError, createColoringVector));
    previews.set('engrave', createCanvasPreview('engraveCanvas', '벡터로 표현한 각인 도안',
        syncPreview, handleError, (canvas) => createEngraveVector(canvas, state.engraveColor)));

    pixelButton.addEventListener('click', () => {
        vectorSelected = false;
        syncPreview();
    });
    vectorButton.addEventListener('click', () => {
        vectorSelected = true;
        syncPreview();
    });
    // 버튼 조작이 캔버스 스와이프나 이동으로 이어지지 않게 한다.
    group.addEventListener('mousedown', (event) => event.stopPropagation());
    group.addEventListener('touchstart', (event) => event.stopPropagation(), { passive: true });

    new MutationObserver(syncPreview).observe(app, { attributeFilter: ['data-tab'] });
    syncPreview();
}

function createCanvasPreview(canvasId, label, onRedrawn, onError, createVector = createPhotoVector) {
    const canvas = document.getElementById(canvasId);
    const wrap = canvas.parentElement;

    let vector;
    let vectorSource;
    let dirty = true;
    let pendingUpdate = 0;

    function sizeVector() {
        if (!vector) return;
        vector.style.width = `${canvas.offsetWidth}px`;
        vector.style.height = `${canvas.offsetHeight}px`;
    }

    function showVector(visible) {
        canvas.classList.toggle('canvas-vector-active', visible);
        vector?.toggleAttribute('hidden', !visible);
    }

    function update(enabled) {
        const samePhoto = Boolean(vector && vectorSource === state.sourceCanvasSafe);
        showVector(enabled && samePhoto);

        if (!enabled) {
            clearTimeout(pendingUpdate);
            pendingUpdate = 0;
            return;
        }
        if ((!dirty && samePhoto) || pendingUpdate) return;

        // 보정이나 지우개가 연속으로 그리면 변환 시점의 최신 캔버스만 읽는다.
        pendingUpdate = setTimeout(() => {
            pendingUpdate = 0;
            try {
                const nextVector = createVector(canvas);
                nextVector.classList.add('canvas-vector-preview');
                nextVector.setAttribute('aria-label', label);
                vector?.remove();
                vector = nextVector;
                wrap.append(vector);
                sizeVector();
                vectorSource = state.sourceCanvasSafe;
                dirty = false;
                showVector(true);
            } catch (error) {
                onError(error);
            }
        }, samePhoto ? 100 : 0);
    }

    function markDirty() {
        dirty = true;
        onRedrawn();
    }

    // 사진 보정은 캔버스 치수를 다시 설정하고, 스케치 지우개는 치수 변경 없이 다시 그린다.
    new MutationObserver(markDirty).observe(canvas, { attributeFilter: ['width', 'height'] });
    canvas.addEventListener('faceline:photo-redrawn', markDirty);
    canvas.addEventListener('faceline:sketch-redrawn', markDirty);
    canvas.addEventListener('faceline:engrave-redrawn', markDirty);
    canvas.addEventListener('faceline:coloring-redrawn', markDirty);
    new ResizeObserver(sizeVector).observe(canvas);
    return { update };
}

initVectorPreviews();
