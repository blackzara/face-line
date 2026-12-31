import { convertHeicToJpeg, isHeicFile } from '../engines/heic-converter.js';
import { deliverFeedback } from '../engines/feedback-delivery.js';

const dialog = document.getElementById('feedbackDialog');
const resultDialog = document.getElementById('feedbackResultDialog');
const resultTitle = document.getElementById('feedbackResultTitle');
const resultMessage = document.getElementById('feedbackResultMessage');
const open = document.getElementById('openFeedback');
const form = document.getElementById('feedbackForm');
const formSubmitUrl = new URL(form.action);
const submit = document.getElementById('sendFeedback');
const uploadProgress = document.getElementById('feedbackUploadProgress');
const attachment = form.elements.namedItem('attachment');
const chooseAttachments = document.getElementById('chooseFeedbackAttachments');
const attachmentList = document.getElementById('feedbackAttachmentList');
const selectedAttachments = [];
let heicPreviewQueue = Promise.resolve();
let resultFocus = null;
const fields = ['name', 'email', 'message'].map((name) => form.elements.namedItem(name));
const maxAttachmentBytes = 5_000_000;
const bytesPerMegabyte = 1_000_000;
const sizeFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });

open.addEventListener('click', () => dialog.showModal());
document.getElementById('closeFeedback').addEventListener('click', () => dialog.close());
resultDialog.addEventListener('close', () => {
    (dialog.open ? resultFocus ?? submit : open).focus();
    resultFocus = null;
});
form.addEventListener('invalid', (event) => {
    event.preventDefault();
    if (!resultDialog.open) showError(event.target.validationMessage, event.target);
}, true);
chooseAttachments.addEventListener('click', () => attachment.click());
attachment.addEventListener('change', () => {
    for (const file of attachment.files) {
        const preview = createAttachmentPreview(file);
        selectedAttachments.push(preview);
        attachmentList.append(preview.item);
    }
    attachment.value = '';
    syncAttachmentList();
});

function getAttachmentBytes() {
    return selectedAttachments.reduce((total, { file }) => total + file.size, 0);
}

function syncAttachmentList() {
    const bytes = getAttachmentBytes();
    const size = bytes / bytesPerMegabyte;
    const limit = maxAttachmentBytes / bytesPerMegabyte;
    const formatted = size > 0 && size < 0.01 ? '<0.01' : sizeFormat.format(size);
    chooseAttachments.textContent = `첨부 파일(${formatted}/${limit}MB)`;
    attachmentList.hidden = !selectedAttachments.length;
}

function releaseAttachmentPreview(preview) {
    preview.item.remove();
    for (const url of preview.urls) URL.revokeObjectURL(url);
}

function setPreviewImage(image, blob, urls) {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    image.src = url;
}

function queueHeicPreview(image, file, urls) {
    heicPreviewQueue = heicPreviewQueue.then(async () => {
        if (!image.isConnected) return;
        try {
            const preview = await convertHeicToJpeg(file, 0.65);
            if (image.isConnected) setPreviewImage(image, preview, urls);
        } catch {
            // Keep the format visible if this image cannot be decoded.
        }
    });
}

function createAttachmentPreview(file) {
    const item = document.createElement('li');
    const urls = [];
    const thumbnail = document.createElement('span');
    thumbnail.className = 'feedback-thumbnail';
    const extension = document.createElement('span');
    extension.textContent = file.name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase() ?? '파일';
    extension.setAttribute('aria-hidden', 'true');
    thumbnail.append(extension);

    if (/\.(jpe?g|png|hei[cf])$/i.test(file.name)) {
        const image = document.createElement('img');
        image.alt = '';
        image.hidden = true;
        image.addEventListener('load', () => {
            extension.hidden = true;
            image.hidden = false;
        }, { once: true });
        if (isHeicFile(file)) {
            image.addEventListener('error', () => queueHeicPreview(image, file, urls), { once: true });
        }
        thumbnail.append(image);
        setPreviewImage(image, file, urls);
    }

    const removeButton = document.createElement('button');
    removeButton.type = 'button';
    removeButton.className = 'feedback-remove-attachment';
    removeButton.textContent = '×';
    removeButton.setAttribute('aria-label', `${file.name} 첨부 삭제`);
    const preview = { file, item, urls, removeButton };
    removeButton.addEventListener('click', () => {
        if (submit.disabled) return;
        const index = selectedAttachments.indexOf(preview);
        selectedAttachments.splice(index, 1);
        releaseAttachmentPreview(preview);
        syncAttachmentList();
        const neighbor = selectedAttachments[index] ?? selectedAttachments[index - 1];
        (neighbor?.removeButton ?? chooseAttachments).focus();
    });
    item.append(thumbnail, removeButton);
    return preview;
}

function showResult(title, message, focus = null) {
    resultTitle.textContent = title;
    resultMessage.textContent = message;
    resultFocus = focus;
    resultDialog.showModal();
}

function showError(message, focus = submit) {
    showResult('문의 오류', message, focus);
}

function showUploadProgress(index, count) {
    uploadProgress.hidden = !index;
    uploadProgress.textContent = index ? `첨부 파일 업로드 중… (${index}/${count})` : '';
}

form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;

    for (const field of fields) {
        const value = field.value.trim();
        if (!value) {
            showError('닉네임, 회신 이메일, 문의 내용을 입력해 주세요.', field);
            return;
        }
        field.value = value;
    }

    const files = selectedAttachments.map(({ file }) => file);
    const totalBytes = getAttachmentBytes();
    const invalidImage = files.some((file) => !/\.(jpe?g|png|hei[cf])$/i.test(file.name) || file.size === 0);
    if (invalidImage || totalBytes > maxAttachmentBytes) {
        const message = invalidImage
            ? 'JPG, PNG, HEIC 또는 HEIF 이미지 파일만 첨부할 수 있습니다.'
            : '첨부 이미지의 전체 용량은 5MB 이하여야 합니다.';
        showError(message, chooseAttachments);
        return;
    }

    const data = new FormData(form);
    data.delete(attachment.name);
    submit.disabled = true;
    chooseAttachments.disabled = true;
    attachmentList.inert = true;
    for (const field of fields) field.readOnly = true;
    try {
        await deliverFeedback({
            formSubmitUrl,
            fields: data,
            attachmentField: attachment.name,
            files,
            totalBytes,
            onUploadProgress: showUploadProgress,
        });
        form.reset();
        for (const preview of selectedAttachments.splice(0)) releaseAttachmentPreview(preview);
        syncAttachmentList();
        dialog.close();
        showResult('문의 보내기', '문의가 접수되었습니다.');
    } catch {
        showError('문의 접수를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
        showUploadProgress();
        for (const field of fields) field.readOnly = false;
        chooseAttachments.disabled = false;
        attachmentList.inert = false;
        submit.disabled = false;
    }
});
