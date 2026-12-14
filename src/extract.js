const TRACKING_API_URL = 'https://api.fedex.com/track/v2/shipments';

export function cleanText(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/\s+/g, ' ').trim();
}

export function cleanScalar(value) {
    if (value === null || value === undefined) return '';
    return String(value).trim();
}

export function normalizeTrackingNumber(value) {
    return cleanScalar(value).replace(/[\s.-]/g, '').toUpperCase();
}

function normalizeUrl(value) {
    try {
        const url = new URL(value);
        return `${url.origin}${url.pathname}`;
    } catch {
        return String(value).split('?')[0];
    }
}

export function isTrackApiRequest(request, apiUrl = TRACKING_API_URL) {
    const method = typeof request.method === 'function' ? request.method() : request.method;
    const url = typeof request.url === 'function' ? request.url() : request.url;
    return String(method || '').toUpperCase() === 'POST' && normalizeUrl(url) === normalizeUrl(apiUrl);
}

function errorCode(entry) {
    return cleanScalar(entry?.code ?? entry?.errorCode ?? '');
}

function responseErrorCodes(output) {
    const entries = [
        ...(Array.isArray(output.errorList) ? output.errorList : []),
        ...(Array.isArray(output.alerts) ? output.alerts : []),
    ];
    return entries.map(errorCode).filter(Boolean).join(' ');
}

export function createNotFoundRecord(trackingNumber, error = 'not_found') {
    return {
        trackingNumber: cleanText(trackingNumber),
        status: null,
        movements: [],
        error,
    };
}

function place({ city, state, countryCode }) {
    const result = {};
    const cityValue = cleanText(city);
    const stateValue = cleanScalar(state).toUpperCase();
    const countryValue = cleanScalar(countryCode).toUpperCase();
    if (cityValue) result.city = cityValue;
    if (stateValue) result.state = stateValue;
    if (countryValue) result.countryCode = countryValue;
    return Object.keys(result).length ? result : null;
}

function timestampFromParts(date, time, gmtOffset) {
    const day = cleanScalar(date);
    const clock = cleanScalar(time);
    const offset = cleanScalar(gmtOffset);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
    if (!/^\d{2}:\d{2}(?::\d{2})?$/.test(clock)) return '';
    if (!/^[+-]\d{2}:?\d{2}$/.test(offset)) return '';
    const fullClock = clock.length === 5 ? `${clock}:00` : clock;
    const fullOffset = offset.length === 5 ? `${offset.slice(0, 3)}:${offset.slice(3)}` : offset;
    return `${day}T${fullClock}${fullOffset}`;
}

function mapMovement(scan) {
    return {
        date: cleanScalar(scan.date),
        time: cleanScalar(scan.time),
        gmtOffset: cleanScalar(scan.gmtOffset),
        timestamp: timestampFromParts(scan.date, scan.time, scan.gmtOffset),
        description: cleanText(scan.status),
        details: cleanText(scan.scanDetails),
        statusCode: cleanScalar(scan.statusCD).toUpperCase(),
        location: cleanText(scan.scanLocation),
    };
}

export function extractTrackingFromApiResponse(payload, trackingNumber) {
    if (!payload || typeof payload !== 'object' || !payload.output || typeof payload.output !== 'object') {
        throw new Error('FedEx returned an invalid tracking response');
    }
    const output = payload.output;
    const packages = Array.isArray(output.packages)
        ? output.packages.filter((item) => item && typeof item === 'object')
        : null;
    if (!packages) throw new Error('FedEx returned an invalid tracking response');
    const wanted = normalizeTrackingNumber(trackingNumber);
    if (!packages.length) {
        const codes = responseErrorCodes(output);
        if (/AUTHENTICAT|AUTHORIZATION/.test(codes)) return createNotFoundRecord(trackingNumber, 'authentication_required');
        return createNotFoundRecord(trackingNumber);
    }
    const shipment = packages.find((item) => normalizeTrackingNumber(item.displayTrackingNbr || item.trackingNbr) === wanted) ?? packages[0];
    const codes = [
        responseErrorCodes(output),
        ...(Array.isArray(shipment.errorList) ? shipment.errorList.map(errorCode) : []),
    ].filter(Boolean).join(' ');
    if (/AUTHENTICAT|AUTHORIZATION/.test(codes)) return createNotFoundRecord(trackingNumber, 'authentication_required');
    if (/TRACKINGNUMBER|NOTFOUND|NOT FOUND|NO TRACKING/.test(codes)) return createNotFoundRecord(trackingNumber);
    const scans = Array.isArray(shipment.scanEventList)
        ? shipment.scanEventList.filter((item) => item && typeof item === 'object')
        : [];
    const status = cleanText(shipment.keyStatus);
    const statusCode = cleanScalar(shipment.keyStatusCD).toUpperCase();
    if (!scans.length && !status && !statusCode) {
        throw new Error('FedEx returned no usable tracking status');
    }
    const movements = scans
        .map(mapMovement)
        .filter((movement) => movement.description || movement.details || movement.location || movement.date);
    return {
        trackingNumber: cleanText(shipment.displayTrackingNbr) || cleanText(shipment.trackingNbr) || cleanText(trackingNumber),
        trackingQualifier: cleanScalar(shipment.trackingQualifier),
        carrierCode: cleanScalar(shipment.trackingCarrierCd).toUpperCase(),
        status: status || cleanText(shipment.statusWithDetails),
        statusCode,
        statusDetails: cleanText(shipment.statusWithDetails),
        service: cleanText(shipment.serviceDesc),
        serviceCode: cleanScalar(shipment.serviceCD),
        shippingDate: cleanScalar(shipment.shipDt) || cleanText(shipment.displayShipDt),
        estimatedDeliveryDate: cleanScalar(shipment.estDeliveryDt) || cleanText(shipment.displayEstDeliveryDt),
        actualDeliveryDate: cleanScalar(shipment.actDeliveryDt) || cleanText(shipment.displayActDeliveryDt),
        deliveryTime: cleanText(shipment.displayActDeliveryTm),
        signedBy: cleanText(shipment.receivedByNm),
        origin: place({ city: shipment.shipperCity, state: shipment.shipperStateProvinceCD, countryCode: shipment.shipperCntryCD }),
        destination: place({ city: shipment.recipientCity, state: shipment.recipientStateProvinceCD, countryCode: shipment.recipientCntryCD }),
        weight: cleanScalar(shipment.totalKgsWgt),
        dimensions: cleanText(shipment.dimensions),
        signatureProofOfDeliveryAvailable: shipment.signatureProofOfDeliveryAvailable === true,
        movements,
    };
}
