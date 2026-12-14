import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { createNotFoundRecord, extractTrackingFromApiResponse, isTrackApiRequest } from '../src/extract.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

test('parses delivered shipment 999999999999 from FedEx web API response', () => {
    const data = extractTrackingFromApiResponse(fixture('web-delivered-999999999999.json'), '999999999999');
    assert.equal(data.trackingNumber, '999999999999');
    assert.equal(data.trackingQualifier, '1234567890~999999999999~FX');
    assert.equal(data.status, 'Delivered');
    assert.equal(data.statusCode, 'DL');
    assert.equal(data.service, 'FedEx Ground');
    assert.equal(data.signedBy, 'JANE DOE');
    assert.deepEqual(data.origin, { city: 'Springfield', countryCode: 'US' });
    assert.deepEqual(data.destination, { city: 'Riverton', countryCode: 'US' });
    assert.equal(data.actualDeliveryDate, '2025-03-15T14:20:00-05:00');
    assert.equal(data.movements.length, 9);
    assert.equal(data.movements[0].statusCode, 'DL');
    assert.equal(data.movements[0].timestamp, '2025-03-15T14:20:00-05:00');
    assert.equal(data.movements[0].details, 'Signed for by: JANE DOE');
    assert.equal(data.movements.at(-1).description, 'Shipment information sent to FedEx');
    assert.equal(data.partial, undefined);
});

test('parses in-transit shipment with estimated delivery and no signature', () => {
    const data = extractTrackingFromApiResponse(fixture('web-in-transit.json'), '999999999998');
    assert.equal(data.trackingNumber, '999999999998');
    assert.equal(data.status, 'On FedEx vehicle for delivery');
    assert.equal(data.statusCode, 'OD');
    assert.equal(data.estimatedDeliveryDate, '2025-03-25T17:30:00+02:00');
    assert.equal(data.signedBy, '');
    assert.deepEqual(data.origin, { city: 'EXAMPLETON', countryCode: 'FR' });
    assert.deepEqual(data.destination, { city: 'TESTVILLE', countryCode: 'CH' });
    assert.equal(data.movements.length, 4);
    assert.equal(data.movements[0].timestamp, '2025-03-25T09:10:00+02:00');
});

test('returns not_found when FedEx returns no packages', () => {
    const data = extractTrackingFromApiResponse(fixture('web-not-found.json'), '111111111111');
    assert.deepEqual(data, createNotFoundRecord('111111111111'));
});

test('returns authentication_required when FedEx requires recipient verification', () => {
    const payload = {
        output: {
            packages: [],
            errorList: [{ code: 'TRACKING.AUTHORIZATION.ERROR', message: 'Authentication required' }],
        },
    };
    const data = extractTrackingFromApiResponse(payload, '111111111111');
    assert.equal(data.error, 'authentication_required');
    assert.deepEqual(data.movements, []);
});

test('matches only POST requests to the tracking API URL', () => {
    assert.equal(isTrackApiRequest({ method: () => 'POST', url: () => 'https://api.fedex.com/track/v2/shipments?x=1' }), true);
    assert.equal(isTrackApiRequest({ method: () => 'GET', url: () => 'https://api.fedex.com/track/v2/shipments' }), false);
    assert.equal(isTrackApiRequest({ method: () => 'POST', url: () => 'https://api.fedex.com/track/v2/shipments/other' }), false);
    assert.equal(isTrackApiRequest({ method: 'POST', url: 'https://example.test/track/v2/shipments' }, 'https://example.test/track/v2/shipments'), true);
});
