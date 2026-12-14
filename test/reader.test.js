import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { extractTrackingFromReaderMarkdown, fedexTrackingUrl, fetchReaderSummary } from '../src/reader.js';

const readerFixture = readFileSync(new URL('./fixtures/reader-999999999999.md', import.meta.url), 'utf8');

test('parses the rendered FedEx summary for 999999999999', () => {
    const data = extractTrackingFromReaderMarkdown(readerFixture, '999999999999');
    assert.equal(data.trackingNumber, '999999999999');
    assert.equal(data.trackingQualifier, '1234567890~999999999999~FX');
    assert.equal(data.status, 'Delivered');
    assert.equal(data.signedBy, 'JANE DOE');
    assert.equal(data.actualDeliveryDate, '03/15/2025');
    assert.equal(data.deliveryTime, '2:20 pm');
    assert.deepEqual(data.origin, { city: 'Springfield', state: 'IL', countryCode: 'US' });
    assert.deepEqual(data.destination, { city: 'Riverton', state: 'MO', countryCode: 'US' });
    assert.equal(data.partial, true);
    assert.deepEqual(data.movements, []);
});

test('returns not_found when the rendered page says the number cannot be found', () => {
    const markdown = '#999999999999\n\nWe can’t find that tracking number. Please check with the shipper.';
    const data = extractTrackingFromReaderMarkdown(markdown, '999999999999');
    assert.equal(data.error, 'not_found');
    assert.deepEqual(data.movements, []);
});

test('requests markdown without cache from the reader fallback', async () => {
    const calls = [];
    const fetcher = async (url, init) => {
        calls.push({ url, init });
        return new Response('#999999999999\n\nDELIVERED\n', { status: 200 });
    };
    const body = await fetchReaderSummary(fedexTrackingUrl('999999999999'), { fetcher, timeoutMs: 30000 });
    assert.equal(body, '#999999999999\n\nDELIVERED\n');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://r.jina.ai/https://www.fedex.com/fedextrack/?trknbr=999999999999');
    assert.equal(calls[0].init.headers['X-Return-Format'], 'markdown');
    assert.equal(calls[0].init.headers['X-No-Cache'], 'true');
    assert.equal(calls[0].init.headers['X-Timeout'], '30');
});
