function valueOrDash(value) {
    if (value === null || value === undefined || value === '') return '—';
    return String(value);
}

function formatPlace(place) {
    if (!place) return '—';
    const parts = [place.city, place.state, place.countryCode].filter(Boolean);
    return parts.length ? parts.join(', ') : '—';
}

export function formatTrackingMarkdown(item) {
    if (item.error) {
        return [
            `## Tracking ${item.trackingNumber}`,
            '',
            `No tracking information available (${item.error}).`,
            '',
            `Source: ${item.sourceUrl}`,
            `Scraped: ${item.scrapedAt}`,
        ].join('\n');
    }

    const status = [valueOrDash(item.status), item.statusCode ? `(${item.statusCode})` : ''].filter(Boolean).join(' ');
    const lines = [
        `## Tracking ${item.trackingNumber}`,
        '',
        `- **Status:** ${status}`,
    ];
    if (item.service) lines.push(`- **Service:** ${item.service}`);
    if (item.signedBy) lines.push(`- **Signed for by:** ${item.signedBy}`);
    if (item.shippingDate) lines.push(`- **Shipping date:** ${item.shippingDate}`);
    if (item.estimatedDeliveryDate) lines.push(`- **Estimated delivery:** ${item.estimatedDeliveryDate}`);
    if (item.actualDeliveryDate || item.deliveryTime) {
        const delivered = [item.actualDeliveryDate, item.deliveryTime].filter(Boolean).join(' ');
        lines.push(`- **Delivery:** ${delivered}`);
    }
    if (item.origin) lines.push(`- **Origin:** ${formatPlace(item.origin)}`);
    if (item.destination) lines.push(`- **Destination:** ${formatPlace(item.destination)}`);
    if (item.weight) lines.push(`- **Weight:** ${item.weight} kg`);
    if (item.dimensions) lines.push(`- **Dimensions:** ${item.dimensions}`);
    if (item.trackingQualifier) lines.push(`- **Tracking qualifier:** ${item.trackingQualifier}`);
    if (item.source && item.source !== 'fedex-web-api') lines.push(`- **Data source:** ${item.source}`);

    if (item.partial) {
        lines.push('', '_Summary only; full scan history was unavailable from the fallback renderer._');
    }
    if (Array.isArray(item.movements) && item.movements.length) {
        lines.push('', '### Travel history', '');
        for (const movement of item.movements) {
            const when = [movement.date, movement.time, movement.gmtOffset].filter(Boolean).join(' ');
            const code = movement.statusCode ? ` [${movement.statusCode}]` : '';
            const location = movement.location ? ` (${movement.location})` : '';
            const detail = movement.details ? ` — ${movement.details}` : '';
            lines.push(`- **${valueOrDash(when)}** — ${valueOrDash(movement.description)}${code}${location}${detail}`);
        }
    }

    lines.push('', `Source: ${item.sourceUrl}`, `Scraped: ${item.scrapedAt}`);
    return lines.join('\n');
}
