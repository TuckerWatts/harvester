// Polite HTTP client: one request at a time per origin with a fixed gap, honors Retry-After,
// checks robots.txt, identifies itself, and never tries to get around a block.
// Failures come back as TargetErrors with a fixed reason code.

import { crawlDelaySec, isAllowed } from './robots.js';
import { TargetError } from './errors.js';

export type FetchFn = typeof fetch;

export interface HttpOptions {
    /** Must name the Actor and link to its Store page. */
    userAgent: string;
    /** Token matched against robots.txt user-agent groups. Omit to skip robots checks (official APIs only). */
    robotsToken?: string;
    /** Minimum gap between requests to the same origin. */
    delayMs?: number;
    timeoutMs?: number;
    maxAttempts?: number;
    extraHeaders?: Record<string, string>;
    fetchFn?: FetchFn;
    sleep?: (ms: number) => Promise<void>;
    log?: (msg: string) => void;
}

const MAX_RETRY_AFTER_MS = 60_000;
/** Longest robots.txt Crawl-delay we honor; sites asking for more still get this gap. */
const MAX_CRAWL_DELAY_MS = 30_000;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function parseUrl(url: string): URL {
    try {
        return new URL(url);
    } catch {
        throw new TargetError('invalid_input', `"${url}" is not a valid URL.`);
    }
}

export class PoliteClient {
    private readonly opts: Required<Omit<HttpOptions, 'robotsToken'>> & { robotsToken?: string };
    private readonly lastRequestAt = new Map<string, number>();
    private readonly robots = new Map<string, Promise<string>>();
    /** Per-origin gap raised by robots.txt Crawl-delay. */
    private readonly originDelay = new Map<string, number>();

    constructor(opts: HttpOptions) {
        this.opts = {
            delayMs: 1000,
            timeoutMs: 30_000,
            maxAttempts: 4,
            extraHeaders: {},
            fetchFn: fetch,
            sleep: defaultSleep,
            log: () => {},
            ...opts,
        };
    }

    /** Raw GET with rate limiting and retries on network errors, 429 and 5xx. Does not check robots.txt. */
    async get(url: string, accept = 'application/json'): Promise<Response> {
        const { origin } = parseUrl(url);
        const { fetchFn, sleep, delayMs, maxAttempts, timeoutMs, userAgent, extraHeaders, log } = this.opts;
        for (let attempt = 1; ; attempt++) {
            // Reserve the next slot before waiting, so concurrent callers queue instead of firing together.
            const now = Date.now();
            const slot = Math.max(now, (this.lastRequestAt.get(origin) ?? 0) + (this.originDelay.get(origin) ?? delayMs));
            this.lastRequestAt.set(origin, slot);
            if (slot > now) await sleep(slot - now);
            let res: Response;
            try {
                res = await fetchFn(url, {
                    headers: { 'User-Agent': userAgent, Accept: accept, ...extraHeaders },
                    redirect: 'follow',
                    signal: AbortSignal.timeout(timeoutMs),
                });
            } catch (err) {
                if (attempt >= maxAttempts) throw new TargetError('network_error', `Could not reach ${origin}: ${(err as Error).message}`);
                await sleep(2 ** attempt * 1000);
                continue;
            }
            if (res.status === 429 || res.status >= 500) {
                if (attempt >= maxAttempts) {
                    if (res.status === 429) throw new TargetError('rate_limited', `${origin} kept rate-limiting requests (HTTP 429). Try again later.`);
                    throw new TargetError('network_error', `${origin} returned HTTP ${res.status} repeatedly.`);
                }
                const retryAfter = Number(res.headers.get('retry-after'));
                const backoff = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, MAX_RETRY_AFTER_MS) : 2 ** attempt * 1000;
                log(`${origin} returned HTTP ${res.status}; waiting ${Math.round(backoff / 1000)}s before retrying.`);
                await res.body?.cancel();
                await sleep(backoff);
                continue;
            }
            return res;
        }
    }

    /** True when robots.txt lets us fetch `url`. Always true when no robotsToken is configured. */
    async robotsAllow(url: string): Promise<boolean> {
        const token = this.opts.robotsToken;
        if (!token) return true;
        const u = parseUrl(url);
        let txt = this.robots.get(u.origin);
        if (!txt) {
            txt = this.get(`${u.origin}/robots.txt`, 'text/plain')
                .then(async (res) => (res.ok ? res.text() : (await res.body?.cancel(), '')))
                .catch(() => '')
                .then((body) => {
                    const sec = crawlDelaySec(body, token);
                    if (sec) this.originDelay.set(u.origin, Math.max(this.opts.delayMs, Math.min(sec * 1000, MAX_CRAWL_DELAY_MS)));
                    return body;
                });
            this.robots.set(u.origin, txt);
        }
        return isAllowed(await txt, u.pathname + u.search, token);
    }

    /** GET a JSON document. Checks robots.txt and maps HTTP failures to TargetErrors. */
    async getJson<T>(url: string): Promise<T> {
        if (!(await this.robotsAllow(url))) throw new TargetError('robots_disallowed', `robots.txt disallows ${url}; skipping.`);
        const res = await this.get(url);
        if (res.status === 401 || res.status === 403) {
            await res.body?.cancel();
            throw new TargetError('blocked', `${new URL(url).origin} refused access (HTTP ${res.status}). This Actor does not bypass blocks.`);
        }
        if (res.status === 404) {
            await res.body?.cancel();
            throw new TargetError('not_found', `Not found: ${url}`);
        }
        if (!res.ok) {
            await res.body?.cancel();
            throw new TargetError('network_error', `${url} returned HTTP ${res.status}.`);
        }
        try {
            return (await res.json()) as T;
        } catch {
            throw new TargetError('network_error', `${url} did not return valid JSON.`);
        }
    }
}
