# FedEx Tracking Scraper

Apify actor that scrapes shipment tracking details from
[fedex.com](https://www.fedex.com) and outputs structured JSON.

The public tracking page at `https://www.fedex.com/fedextrack/?trknbr=...` is a
client-rendered Angular app. Its shipment data arrives as a JSON response to
`POST https://api.fedex.com/track/v2/shipments`. The actor drives headless
Chromium with Playwright, captures that response, parses it, and formats each
record.

FedEx fronts the tracking API with Akamai Bot Manager, which frequently returns
`403 Access Denied` to datacenter IPs even from a real browser. When the direct
browser request is challenged, the optional `readerFallback` renders the same
FedEx page through [Jina Reader](https://jina.ai/reader/) and returns a
summary-only record marked `"partial": true` and
`"source": "jina-reader-fallback"`. Use `proxyConfiguration` with a residential
proxy, or provide an environment where FedEx allows the browser session, to get
the full scan history.

## Input

```json
{
  "trackingNumbers": ["999999999999"],
  "language": "en",
  "markdownOutput": true
}
```

| Field | Type | Description |
| --- | --- | --- |
| `trackingNumbers` | string[] | FedEx tracking numbers to look up. Required. |
| `markdownOutput` | boolean | Append a human-readable Markdown rendering (`markdown` field) to each output object. Default: `true`. |
| `language` | string | Page language: `en` (English) or `es` (Spanish). Default: `en`. |
| `readerFallback` | boolean | Allow the Jina Reader summary fallback when FedEx/Akamai blocks direct access. Default: `true`. Set to `false` to require direct FedEx access. |
| `proxyConfiguration` | object | Optional Apify proxy settings. A residential proxy can help when Akamai blocks direct browser calls from datacenter IPs. |

## Output

One JSON object per tracking number in the default dataset. Direct API capture
returns the full scan history:

```json
{
  "trackingNumber": "999999999999",
  "trackingQualifier": "1234567890~999999999999~FX",
  "carrierCode": "FDXG",
  "status": "Delivered",
  "statusCode": "DL",
  "statusDetails": "Delivered: 03/15/2025 2:20 pm Signed for by: JANE DOE; Riverton, MO",
  "service": "FedEx Ground",
  "serviceCode": "FEDEX_GROUND",
  "shippingDate": "2025-03-10T09:30:00-05:00",
  "estimatedDeliveryDate": "",
  "actualDeliveryDate": "2025-03-15T14:20:00-05:00",
  "deliveryTime": "2:20 pm",
  "signedBy": "JANE DOE",
  "origin": { "city": "Springfield", "countryCode": "US" },
  "destination": { "city": "Riverton", "countryCode": "US" },
  "weight": "",
  "dimensions": "",
  "signatureProofOfDeliveryAvailable": true,
  "movements": [
    {
      "date": "2025-03-15",
      "time": "14:20:00",
      "gmtOffset": "-05:00",
      "timestamp": "2025-03-15T14:20:00-05:00",
      "description": "Delivered",
      "details": "Signed for by: JANE DOE",
      "statusCode": "DL",
      "location": "Riverton, MO"
    }
  ],
  "source": "fedex-web-api",
  "sourceUrl": "https://www.fedex.com/fedextrack/?trknbr=999999999999",
  "scrapedAt": "2026-12-14T00:00:00.000Z",
  "markdown": "## Tracking 999999999999\n\n- **Status:** Delivered (DL)\n..."
}
```

When only the reader fallback succeeds, the record contains the summary fields
from the rendered FedEx page (`status`, `signedBy`, `actualDeliveryDate`,
`deliveryTime`, `origin`, `destination`), `movements: []`, `partial: true`, and
`source: "jina-reader-fallback"`.

The `markdown` field is a human-readable summary of the same record. Unknown
tracking numbers confirmed by the tracking API return `"error": "not_found"`
and empty fields instead of crashing the run. Refused or unreachable tracking
requests return `"error": "challenge"` or `"error": "request_failed"`; the
page's "We can't find that tracking number" notice is also shown for refused API
calls and is never treated as a confirmed `not_found` by the direct path.

## Run locally

```bash
npm install
npx playwright install chromium
node src/main.js 999999999999
```

The full JSON result array is printed to stdout at the end of a run. Multiple
numbers are accepted: `node src/main.js 999999999999 123456789012`.

Set `FEDEX_READER_FALLBACK=false` to require direct FedEx access and surface
Akamai challenges as `"error": "challenge"`. The numbers can also be supplied
with `TRACKING_NUMBERS=999999999999,123456789012`. If your Playwright install
provides only the full Chromium build, run with `PLAYWRIGHT_CHANNEL=chromium`.

## Run tests

```bash
npm test
```

The fixtures contain synthetic mock shipment data. The suite uses Node's built-in test runner and Playwright against a local mock
tracking page to verify the browser response-capture path, the FedEx web API
response parser, Markdown formatting, the not-found/authentication paths, and
the reader fallback summary parser.

## Run on Apify

Connect this repository through Apify's native Git app to deploy. The
`Dockerfile` and `.actor/` configuration are already set up; input takes
`trackingNumbers`.

## Limitations

- Akamai Bot Manager can refuse `POST /track/v2/shipments` with a `403` from
  datacenter IPs; use a residential proxy or the reader fallback.
- The reader fallback returns only the summary shown on the simplified tracking
  page, not the full scan history.
- FedEx purges tracking data after roughly 18 months; older numbers return
  `not_found`.
- Private shipments that require recipient verification return
  `"error": "authentication_required"`.
