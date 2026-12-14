import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { extractTrackingFromApiResponse } from '../src/extract.js';
import { formatTrackingMarkdown } from '../src/format.js';
import { extractTrackingFromReaderMarkdown } from '../src/reader.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

test('formats a delivered tracking record with full travel history', () => {
    const data = extractTrackingFromApiResponse(fixture('web-delivered-999999999999.json'), '999999999999');
    const item = { ...data, source: 'fedex-web-api', sourceUrl: 'https://www.fedex.com/fedextrack/?trknbr=999999999999', scrapedAt: '2026-12-14T00:00:00.000Z' };
    const markdown = formatTrackingMarkdown(item);
    assert.match(markdown, /^## Tracking 999999999999/m);
    assert.match(markdown, /- \*\*Status:\*\* Delivered \(DL\)/);
    assert.match(markdown, /- \*\*Service:\*\* FedEx Ground/);
    assert.match(markdown, /- \*\*Signed for by:\*\* JANE DOE/);
    assert.match(markdown, /- \*\*Origin:\*\* Springfield, US/);
    assert.match(markdown, /- \*\*Destination:\*\* Riverton, US/);
    assert.match(markdown, /### Travel history/);
    assert.match(markdown, /\*\*2025-03-15 14:20:00 -05:00\*\* — Delivered \[DL\] \(Riverton, MO\) — Signed for by: JANE DOE/);
    assert.doesNotMatch(markdown, /undefined|null/);
});

test('formats a reader fallback summary with partial marker', () => {
    const markdownFixture = readFileSync(new URL('./fixtures/reader-999999999999.md', import.meta.url), 'utf8');
    const data = extractTrackingFromReaderMarkdown(markdownFixture, '999999999999');
    const markdown = formatTrackingMarkdown({
        ...data,
        source: 'jina-reader-fallback',
        sourceUrl: 'https://www.fedex.com/fedextrack/?trknbr=999999999999',
        scrapedAt: '2026-12-14T00:00:00.000Z',
    });
    assert.match(markdown, /- \*\*Status:\*\* Delivered/);
    assert.match(markdown, /- \*\*Signed for by:\*\* JANE DOE/);
    assert.match(markdown, /- \*\*Delivery:\*\* 03\/15\/2025 2:20 pm/);
    assert.match(markdown, /- \*\*Origin:\*\* Springfield, IL, US/);
    assert.match(markdown, /- \*\*Destination:\*\* Riverton, MO, US/);
    assert.match(markdown, /_Summary only; full scan history was unavailable from the fallback renderer\._/);
});

test('formats an error record without leaking missing values', () => {
    const markdown = formatTrackingMarkdown({
        trackingNumber: '111111111111',
        status: null,
        movements: [],
        error: 'not_found',
        sourceUrl: 'https://www.fedex.com/fedextrack/?trknbr=111111111111',
        scrapedAt: '2026-12-14T00:00:00.000Z',
    });
    assert.match(markdown, /No tracking information available \(not_found\)\./);
    assert.match(markdown, /Source: https:\/\/www\.fedex\.com\/fedextrack\/\?trknbr=111111111111/);
    assert.doesNotMatch(markdown, /undefined|null/);
});
