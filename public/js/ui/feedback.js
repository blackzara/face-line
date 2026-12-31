const dialog = document.getElementById('feedbackDialog');
const successDialog = document.getElementById('feedbackSuccessDialog');
const open = document.getElementById('openFeedback');
const form = document.getElementById('feedbackForm');
const submit = document.getElementById('sendFeedback');
const status = document.getElementById('feedbackStatus');
const fields = ['name', 'email', 'message'].map((name) => form.elements.namedItem(name));

open.addEventListener('click', () => dialog.showModal());
document.getElementById('closeFeedback').addEventListener('click', () => dialog.close());
successDialog.addEventListener('close', () => open.focus());

function showStatus(message) {
    status.hidden = false;
    status.textContent = message;
}

form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;

    const data = new FormData(form);
    for (const field of fields) {
        const value = field.value.trim();
        if (!value) {
            showStatus('닉네임, 회신 이메일, 문의 내용을 입력해 주세요.');
            field.focus();
            return;
        }
        data.set(field.name, value);
    }

    submit.disabled = true;
    for (const field of fields) field.readOnly = true;
    showStatus('문의 접수 중…');
    try {
        const response = await fetch(form.action, {
            method: 'POST',
            headers: { Accept: 'application/json' },
            body: data,
        });
        if (response.status === 429) {
            showStatus('잠시 후 다시 시도해 주세요.');
            return;
        }
        if (!response.ok || (await response.json()).success !== true) {
            throw new Error('Web3Forms submission was not accepted');
        }
        form.reset();
        status.hidden = true;
        status.textContent = '';
        dialog.close();
        successDialog.showModal();
    } catch {
        showStatus('문의 접수를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
        for (const field of fields) field.readOnly = false;
        submit.disabled = false;
    }
});
