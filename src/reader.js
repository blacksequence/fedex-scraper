import { cleanScalar, cleanText, createNotFoundRecord, normalizeTrackingNumber } from './extract.js';

const READER_BASE = 'https://r.jina.ai/';
const TRACKING_BASE = 'https://www.fedex.com/fedextrack/';

export function fedexTrackingUrl(trackingNumber) {
    const url = new URL(TRACKING_BASE);
    url.searchParams.set('trknbr', normalizeTrackingNumber(trackingNumber));
    return url.toString();
}

export async function fetchReaderSummary(url, { timeoutMs = 60000, fetcher = fetch } = {}) {
    const response = await fetcher(`${READER_BASE}${url}`, {
        headers: {
            Accept: 'text/plain',
            'X-Return-Format': 'markdown',
            'X-No-Cache': 'true',
            'X-Timeout': String(Math.max(1, Math.ceil(timeoutMs / 1000))),
        },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`Reader fallback returned HTTP ${response.status}`);
    return await response.text();
}

function humanizeStatus(value) {
    const text = cleanText(value);
    if (!text) return '';
    if (text !== text.toUpperCase()) return text;
    return text.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function parsePlace(line) {
    const text = cleanText(line);
    if (!text) return null;
    let match = text.match(/^(.+),\s*([A-Z]{2})\s+([A-Z]{2})$/);
    if (match) return { city: cleanText(match[1]), state: match[2], countryCode: match[3] };
    match = text.match(/^(.+?)\s+([A-Z]{2})$/);
    if (match) return { city: cleanText(match[1]), countryCode: match[2] };
    return { city: text };
}

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractTrackingFromReaderMarkdown(markdown, trackingNumber) {
    const text = String(markdown || '').replace(/\r\n?/g, '\n');
    const wanted = normalizeTrackingNumber(trackingNumber);
    const headingRegex = new RegExp(`(?:^|\\n)#\\s*${escapeRegExp(wanted)}\\b`);
    const headingMatch = text.match(headingRegex);
    if (!headingMatch) {
        if (/can[’']t find that tracking number|unable to retrieve your tracking results|system-error/i.test(text)) {
            return createNotFoundRecord(trackingNumber);
        }
        throw new Error('Reader fallback found no tracking summary');
    }
    const heading = headingMatch[0].replace(/^\n/, '');
    const headingStart = headingMatch.index + (headingMatch[0].startsWith('\n') ? 1 : 0);
    const afterHeading = text.slice(headingStart + heading.length);
    const section = afterHeading.split(/\n### Our Company/)[0];
    const lines = section.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const ignored = /^(?:View more details|Report missing package|Obtain proof of delivery|Tracking ID.*)$/i;
    let statusRaw = '';
    let deliveryDate = '';
    let deliveryTime = '';
    let signedBy = '';
    let origin = null;
    let destination = null;

    for (const line of lines) {
        const delivery = line.match(/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})(?:\s+at\s+(.+))?/i);
        if (delivery) {
            deliveryDate = delivery[1];
            deliveryTime = cleanText(delivery[2]);
            continue;
        }
        const signature = line.match(/^Signed for by:\s*(.+)$/i);
        if (signature) {
            signedBy = cleanText(signature[1]);
            continue;
        }
        const from = line.match(/^From\s+(.+)$/i);
        if (from) {
            origin = parsePlace(from[1]);
            continue;
        }
        const to = line.match(/^To\s+(.+)$/i);
        if (to) {
            destination = parsePlace(to[1]);
            continue;
        }
        if (!statusRaw && !ignored.test(line) && /^[A-Za-z][A-Za-z ,.'-]{1,60}$/.test(line)) {
            statusRaw = line;
        }
    }

    if (!statusRaw) {
        if (/can[’']t find that tracking number|unable to retrieve your tracking results|system-error/i.test(text)) {
            return createNotFoundRecord(trackingNumber);
        }
        throw new Error('Reader fallback found no tracking summary');
    }

    const qualifierMatch = text.match(/[?&]trkqual=([^&\s]+)/);
    return {
        trackingNumber: cleanText(trackingNumber),
        trackingQualifier: qualifierMatch ? decodeURIComponent(qualifierMatch[1]) : '',
        status: humanizeStatus(statusRaw),
        statusCode: '',
        statusDetails: '',
        service: '',
        shippingDate: '',
        estimatedDeliveryDate: '',
        actualDeliveryDate: deliveryDate,
        deliveryTime,
        signedBy,
        origin,
        destination,
        movements: [],
        partial: true,
    };
}
