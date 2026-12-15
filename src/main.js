import { Actor, log } from 'apify';
import { PlaywrightCrawler, playwrightBrowserPool } from 'crawlee';

import { captureTrackingResponse } from './capture.js';
import { extractTrackingFromApiResponse } from './extract.js';
import { formatTrackingMarkdown } from './format.js';
import { extractTrackingFromReaderMarkdown, fetchReaderSummary } from './reader.js';

class ChallengeError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ChallengeError';
    }
}

class TrackingRequestError extends Error {
    constructor(message) {
        super(message);
        this.name = 'TrackingRequestError';
    }
}

const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36';
const TRACKING_API_TIMEOUT_MS = 25000;
const READER_TIMEOUT_MS = 60000;
const browserChannel = process.env.PLAYWRIGHT_CHANNEL || undefined;

await Actor.init();

const input = (await Actor.getInput()) ?? {};
const cliNumbers = process.argv.slice(2).flatMap((arg) => arg.split(',')).map((value) => value.trim()).filter(Boolean);
const trackingNumbers = Array.isArray(input.trackingNumbers) && input.trackingNumbers.length
    ? input.trackingNumbers
    : cliNumbers.length
        ? cliNumbers
        : (process.env.TRACKING_NUMBERS || '').split(',').map((value) => value.trim()).filter(Boolean);

if (!trackingNumbers.length) {
    throw new Error('No tracking numbers provided. Pass input.trackingNumbers, CLI args, or TRACKING_NUMBERS env.');
}

const proxyConfiguration = input.proxyConfiguration
    ? await Actor.createProxyConfiguration(input.proxyConfiguration)
    : undefined;
const markdownOutput = input.markdownOutput ?? true;
const language = input.language === 'es' ? 'es' : 'en';
const locale = language === 'es' ? 'es-MX' : 'en-US';
const envFallback = String(process.env.FEDEX_READER_FALLBACK ?? '').toLowerCase();
const readerFallback = typeof input.readerFallback === 'boolean'
    ? input.readerFallback
    : !['0', 'false', 'no'].includes(envFallback);

log.info(`Scraping ${trackingNumbers.length} tracking number(s)`, { trackingNumbers, language, readerFallback });

const results = [];

const buildItem = (data, request, source) => {
    const item = {
        ...data,
        source,
        sourceUrl: request.url,
        scrapedAt: new Date().toISOString(),
    };
    if (markdownOutput) item.markdown = formatTrackingMarkdown(item);
    results.push(item);
    return item;
};

const crawler = new PlaywrightCrawler({
    proxyConfiguration,
    browserPool: playwrightBrowserPool({
        useFingerprints: false,
        headless: true,
        postPageCreateHooks: [async (page) => {
            await page.setExtraHTTPHeaders({ 'Accept-Language': locale });
            await page.addInitScript((lang) => {
                Object.defineProperty(navigator, 'language', { get: () => lang });
                Object.defineProperty(navigator, 'languages', { get: () => [lang] });
            }, locale);
        }],
        launchContext: {
            launchOptions: {
                ...(browserChannel ? { channel: browserChannel } : {}),
                args: [`--lang=${locale}`, '--disable-blink-features=AutomationControlled', '--no-sandbox'],
            },
            userAgent: USER_AGENT,
        },
    }),
    maxRequestsPerCrawl: trackingNumbers.length,
    maxRequestRetries: readerFallback ? 1 : 0,
    navigationTimeoutSecs: 120,
    requestHandlerTimeoutSecs: 180,
    async requestHandler({ request, page, log: reqLog }) {
        const trackingNumber = request.userData.trackingNumber;
        reqLog.info(`Tracking ${trackingNumber}`);

        const outcome = await captureTrackingResponse(
            page,
            () => page.goto(request.url, { waitUntil: 'domcontentloaded', timeout: 60000 }),
            { timeoutMs: TRACKING_API_TIMEOUT_MS },
        );

        let data = null;
        let source = 'fedex-web-api';
        let challengeReason = '';

        if (outcome.kind === 'json') {
            data = extractTrackingFromApiResponse(outcome.payload, trackingNumber);
        } else if (outcome.kind === 'http_error') {
            if ([401, 403, 429].includes(outcome.status)) {
                challengeReason = `FedEx tracking API returned HTTP ${outcome.status}`;
            } else {
                throw new TrackingRequestError(`FedEx tracking API returned HTTP ${outcome.status}`);
            }
        } else if (outcome.kind === 'request_failed') {
            challengeReason = `FedEx tracking request failed (${outcome.errorText || 'network error'})`;
        } else if (outcome.kind === 'invalid_json') {
            throw new TrackingRequestError('FedEx tracking API returned invalid JSON');
        } else if (outcome.kind === 'timeout') {
            const pageText = await page.evaluate(() => (document.querySelector('app-root')?.innerText || document.body?.innerText || '')).catch(() => '');
            if (/can[’']t find that tracking number|unable to retrieve your tracking results|system-error/i.test(pageText) || readerFallback) {
                challengeReason = 'FedEx tracking request was not answered by the tracking API';
            } else {
                throw new TrackingRequestError('Timed out waiting for the FedEx tracking response');
            }
        } else if (outcome.kind === 'navigation_error') {
            throw new TrackingRequestError(`Navigation failed: ${outcome.error?.message ?? outcome.error}`);
        } else {
            throw new TrackingRequestError(`Unexpected tracking capture outcome: ${outcome.kind}`);
        }

        if (challengeReason) {
            if (!readerFallback) throw new ChallengeError(challengeReason);
            reqLog.warning(`Direct FedEx tracking challenged for ${trackingNumber} (${challengeReason}); trying reader fallback`);
            try {
                const markdown = await fetchReaderSummary(request.url, { timeoutMs: READER_TIMEOUT_MS });
                data = extractTrackingFromReaderMarkdown(markdown, trackingNumber);
                source = 'jina-reader-fallback';
            } catch (error) {
                reqLog.warning(`Reader fallback failed for ${trackingNumber}: ${error.message}`);
                throw new ChallengeError(challengeReason);
            }
        }

        const item = buildItem(data, request, source);
        await Actor.pushData(item);
        reqLog.info(`OK ${trackingNumber}: status="${item.status ?? item.error}", movements=${item.movements.length}`);
    },
    failedRequestHandler({ request, log: reqLog }, error) {
        const trackingNumber = request.userData.trackingNumber;
        reqLog.error(`Request failed for ${trackingNumber}: ${error.message}`);
        const isChallenge = error instanceof ChallengeError;
        const item = buildItem({
            trackingNumber,
            status: null,
            movements: [],
            error: isChallenge ? 'challenge' : 'request_failed',
            errorDetails: error.message,
        }, request, 'fedex-web-api');
        return Actor.pushData(item);
    },
});

await crawler.run(trackingNumbers.map((number) => ({
    url: `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(number)}`,
    userData: { trackingNumber: number },
})));

console.log(JSON.stringify(results, null, 2));
if (markdownOutput) {
    console.log('\n' + results.map((item) => item.markdown).join('\n\n---\n\n'));
}

await Actor.exit();
