import { isTrackApiRequest } from './extract.js';

export async function captureTrackingResponse(page, navigate, { apiUrl, timeoutMs = 25000 } = {}) {
    let settle;
    let settled = false;
    const api = new Promise((resolve) => {
        settle = (outcome) => {
            if (settled) return;
            settled = true;
            resolve(outcome);
        };
    });
    const onResponse = async (response) => {
        if (!isTrackApiRequest(response.request(), apiUrl)) return;
        const status = response.status();
        if (status !== 200) {
            settle({ kind: 'http_error', status, contentType: response.headers()['content-type'] ?? '' });
            return;
        }
        try {
            const payload = await response.json();
            settle({ kind: 'json', payload });
        } catch (error) {
            settle({ kind: 'invalid_json', error });
        }
    };
    const onRequestFailed = (request) => {
        if (!isTrackApiRequest(request, apiUrl)) return;
        settle({ kind: 'request_failed', errorText: request.failure()?.errorText ?? '' });
    };
    page.on('response', onResponse);
    page.on('requestfailed', onRequestFailed);
    let timer;
    let navTimer;
    const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs);
    });
    const navigation = Promise.resolve().then(navigate).then(() => null, (error) => error);
    try {
        const outcome = await Promise.race([api, timeout]);
        if (outcome.kind === 'timeout') {
            const navError = await Promise.race([
                navigation,
                new Promise((resolve) => { navTimer = setTimeout(() => resolve(null), 1000); }),
            ]);
            if (navError) return { kind: 'navigation_error', error: navError };
        }
        navigation.then(() => {}, () => {});
        return outcome;
    } finally {
        clearTimeout(timer);
        clearTimeout(navTimer);
        page.off('response', onResponse);
        page.off('requestfailed', onRequestFailed);
    }
}
