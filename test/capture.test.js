import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { chromium } from 'playwright';

import { captureTrackingResponse } from '../src/capture.js';
import { extractTrackingFromApiResponse } from '../src/extract.js';

const payload = readFileSync(new URL('./fixtures/web-delivered-999999999999.json', import.meta.url), 'utf8');
let server;
let baseUrl;
let browser;

before(async () => {
    server = createServer((request, response) => {
        if (request.method === 'POST' && request.url === '/track/v2/shipments') {
            response.writeHead(200, { 'content-type': 'application/json' });
            response.end(payload);
            return;
        }
        if (request.method === 'GET' && request.url === '/track') {
            response.writeHead(200, { 'content-type': 'text/html' });
            response.end(`<!doctype html><html><body><div id="status">Loading</div><script>
                fetch('/track/v2/shipments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
                    .then((response) => response.json())
                    .then((data) => { document.getElementById('status').textContent = data.output.packages[0].keyStatus; });
            </script></body></html>`);
            return;
        }
        response.writeHead(404);
        response.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--no-sandbox'] });
});

after(async () => {
    await browser?.close();
    await new Promise((resolve) => server?.close(resolve));
});

test('captures the tracking API JSON from a real browser page', async () => {
    const page = await browser.newPage();
    const outcome = await captureTrackingResponse(page, () => page.goto(`${baseUrl}/track`), {
        apiUrl: `${baseUrl}/track/v2/shipments`,
        timeoutMs: 10000,
    });
    assert.equal(outcome.kind, 'json');
    const data = extractTrackingFromApiResponse(outcome.payload, '999999999999');
    assert.equal(data.status, 'Delivered');
    assert.equal(data.signedBy, 'JANE DOE');
    assert.equal(data.movements.length, 9);
    await page.close();
});

test('reports a refused tracking API response as an HTTP error', async () => {
    const page = await browser.newPage();
    await page.route('**/track/v2/shipments', (route) => route.fulfill({
        status: 403,
        contentType: 'text/html',
        body: '<html><body>Access Denied</body></html>',
    }));
    const outcome = await captureTrackingResponse(page, () => page.goto(`${baseUrl}/track`), {
        apiUrl: `${baseUrl}/track/v2/shipments`,
        timeoutMs: 10000,
    });
    assert.equal(outcome.kind, 'http_error');
    assert.equal(outcome.status, 403);
    await page.close();
});
