const basinUrl = 'https://usebasin.com/f/7af2b671a1ac';
const web3FormsUrl = 'https://api.web3forms.com/submit';
const web3FormsAccessKey = '36c6b9f8-ec3d-4154-95a3-fee57fe4ff38';
const maxFormSubmitMultipartFileBytes = 4_000_000;

const formSubmitRejections = new Map([
    ['form_inactive', 403],
    ['form_limit_reached', 429],
    ['file_too_large', 413],
    ['payload_too_large', 413],
    ['storage_quota_exceeded', 507],
    ['uploads_unavailable', 503],
]);

async function uploadFormSubmitAttachments(endpoint, field, files, onUploadProgress) {
    const { upload } = await import('https://esm.sh/@vercel/blob@3.0.1/client?bundle');
    const formId = endpoint.pathname.split('/').at(-1);
    const uploadUrl = new URL('/api/uploads', endpoint);
    const references = [];
    const batch = crypto.getRandomValues(new Uint32Array(2)).join('-');
    for (const [index, file] of files.entries()) {
        onUploadProgress(index + 1, files.length);
        const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
        const { url } = await upload(`f/${formId}/${batch}-${index}${extension}`, file, {
            access: 'private',
            handleUploadUrl: uploadUrl.href,
            clientPayload: JSON.stringify({ formId }),
        });
        references.push({ field, url, filename: file.name });
    }
    return references;
}

async function post(endpoint, body, headers = {}) {
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Accept: 'application/json', ...headers },
        body,
    });
    const result = await response.json().catch(() => null);
    return { response, result };
}

async function sendViaBasin(fields, files) {
    const data = new FormData();
    for (const field of ['name', 'email', 'message', '_gotcha']) data.set(field, fields.get(field));
    for (const file of files) data.append('attachments[]', file);

    const { response, result } = await post(basinUrl, data);
    if (response.ok && result?.success !== false) return true;
    if ([413, 429, 507].includes(response.status)) return false;
    throw new Error('Basin submission could not be confirmed');
}

async function sendViaFormSubmit(endpoint, fields, attachmentField, files, totalBytes, onUploadProgress) {
    const data = new FormData();
    for (const [field, value] of fields) data.append(field, value);
    if (totalBytes > maxFormSubmitMultipartFileBytes) {
        // A failed upload happens before the inquiry has been submitted.
        try {
            const references = await uploadFormSubmitAttachments(endpoint, attachmentField, files, onUploadProgress);
            data.set('_files', JSON.stringify(references));
        } catch {
            return false;
        } finally {
            onUploadProgress();
        }
    } else {
        for (const file of files) data.append(attachmentField, file);
    }

    const { response, result } = await post(endpoint, data);
    if (response.ok && result?.ok === true) return true;
    if (formSubmitRejections.get(result?.error?.code) === response.status) return false;
    throw new Error('FormSubmit submission could not be confirmed');
}

async function sendViaWeb3Forms(fields) {
    const data = {
        name: fields.get('name'),
        email: fields.get('email'),
        message: fields.get('message'),
        access_key: web3FormsAccessKey,
        subject: fields.get('_subject'),
        botcheck: fields.get('_gotcha'),
    };

    const { response, result } = await post(web3FormsUrl, JSON.stringify(data), {
        'Content-Type': 'application/json',
    });
    if (response.ok && result?.success === true) return true;
    if (response.status === 429 && result?.success === false) return false;
    throw new Error('Web3Forms submission could not be confirmed');
}

export async function deliverFeedback({ formSubmitUrl, fields, attachmentField, files, totalBytes, onUploadProgress }) {
    const sendFormSubmit = () => sendViaFormSubmit(
        formSubmitUrl, fields, attachmentField, files, totalBytes, onUploadProgress,
    );
    const providers = files.length
        ? [() => sendViaBasin(fields, files), sendFormSubmit]
        : [() => sendViaWeb3Forms(fields)];

    // Advance only when the provider refused the request or the submission never started.
    for (const send of providers) {
        if (await send()) return;
    }
    throw new Error('All eligible feedback providers declined the submission');
}
