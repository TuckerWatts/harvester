// Copied from actors/shopify-store-monitor/src/shopify.ts. Keep in sync: npm run sync-shopify.
// Polite client for a Shopify store's public storefront JSON (/products.json, /meta.json).
// One request at a time per store, a fixed gap between requests, honors Retry-After,
// checks robots.txt, and never tries to get around a block.

import { isAllowed } from './robots.js';
import { StoreError, type RawProduct, type StoreInfo } from './types.js';

export const USER_AGENT = 'Mozilla/5.0 (compatible; ShopifyStoreMonitor/0.1; +https://apify.com/harvestworks/shopify-store-monitor)';
const ROBOTS_TOKEN = 'ShopifyStoreMonitor';
export const PAGE_SIZE = 250;
const MAX_PAGES = 400;
const TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 4;
const MAX_RETRY_AFTER_MS = 60_000;

export type FetchFn = typeof fetch;

export interface ClientOptions {
    fetchFn?: FetchFn;
    /** Minimum gap between requests to the same store. */
    delayMs?: number;
    sleep?: (ms: number) => Promise<void>;
    log?: (msg: string) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Accepts "store.com", "https://store.com/collections/x", etc. Returns the https origin. */
export function normalizeStoreUrl(input: string): string {
    const trimmed = input.trim();
    if (!trimmed) throw new StoreError('invalid_url', 'Empty store URL.');
    let url: URL;
    try {
        url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    } catch {
        throw new StoreError('invalid_url', `"${input}" is not a valid URL.`);
    }
    if (!url.hostname.includes('.')) throw new StoreError('invalid_url', `"${input}" is not a valid store domain.`);
    return `https://${url.hostname.toLowerCase()}`;
}

export class ShopifyClient {
    private readonly fetchFn: FetchFn;
    private readonly delayMs: number;
    private readonly sleep: (ms: number) => Promise<void>;
    private readonly log: (msg: string) => void;
    private lastRequestAt = 0;
    private robotsTxt: string | null = null;
    origin: string;
    /** Set when the page cap stopped a catalog walk early. */
    truncated = false;

    constructor(origin: string, opts: ClientOptions = {}) {
        this.origin = origin;
        this.fetchFn = opts.fetchFn ?? fetch;
        this.delayMs = opts.delayMs ?? 1000;
        this.sleep = opts.sleep ?? defaultSleep;
        this.log = opts.log ?? (() => {});
    }

    private async get(path: string): Promise<Response> {
        const url = `${this.origin}${path}`;
        for (let attempt = 1; ; attempt++) {
            const wait = this.lastRequestAt + this.delayMs - Date.now();
            if (wait > 0) await this.sleep(wait);
            this.lastRequestAt = Date.now();
            let res: Response;
            try {
                res = await this.fetchFn(url, {
                    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json,text/plain;q=0.9,*/*;q=0.5' },
                    redirect: 'follow',
                    signal: AbortSignal.timeout(TIMEOUT_MS),
                });
            } catch (err) {
                if (attempt >= MAX_ATTEMPTS) {
                    throw new StoreError('network_error', `Could not reach ${this.origin}: ${(err as Error).message}`);
                }
                await this.sleep(2 ** attempt * 1000);
                continue;
            }
            if (res.status === 429 || res.status >= 500) {
                if (attempt >= MAX_ATTEMPTS) {
                    if (res.status === 429) {
                        throw new StoreError('rate_limited', `${this.origin} kept rate-limiting requests (HTTP 429). Try again later or with fewer stores.`);
                    }
                    throw new StoreError('network_error', `${this.origin} returned HTTP ${res.status} repeatedly.`);
                }
                const retryAfter = Number(res.headers.get('retry-after'));
                const backoff = Number.isFinite(retryAfter) && retryAfter > 0
                    ? Math.min(retryAfter * 1000, MAX_RETRY_AFTER_MS)
                    : 2 ** attempt * 1000;
                this.log(`${this.origin} returned HTTP ${res.status}; waiting ${Math.round(backoff / 1000)}s before retrying.`);
                await res.body?.cancel();
                await this.sleep(backoff);
                continue;
            }
            return res;
        }
    }

    private async robotsAllow(path: string): Promise<boolean> {
        if (this.robotsTxt === null) {
            try {
                const res = await this.get('/robots.txt');
                this.robotsTxt = res.ok ? await res.text() : '';
            } catch {
                this.robotsTxt = '';
            }
        }
        return isAllowed(this.robotsTxt, path, ROBOTS_TOKEN);
    }

    private async readJson(res: Response): Promise<unknown> {
        const type = res.headers.get('content-type') ?? '';
        if (!type.includes('json')) {
            await res.body?.cancel();
            return null;
        }
        try {
            return await res.json();
        } catch {
            return null;
        }
    }

    private isShopifyResponse(res: Response): boolean {
        return (res.headers.get('powered-by') ?? '').toLowerCase().includes('shopify') || res.headers.has('x-shopid');
    }

    /** Fetches one page of products and classifies any failure into a StoreError. */
    private async fetchPage(basePath: string, page: number, limit: number): Promise<RawProduct[]> {
        const path = `${basePath}?limit=${limit}&page=${page}`;
        const res = await this.get(path);
        const finalUrl = new URL(res.url || `${this.origin}${path}`);
        if (finalUrl.pathname.startsWith('/password') || res.status === 401) {
            await res.body?.cancel();
            throw new StoreError('password_protected', `${this.origin} is password-protected; its catalog is not public.`);
        }
        if (res.status === 403 || res.status === 430) {
            await res.body?.cancel();
            throw new StoreError('blocked', `${this.origin} refused access (HTTP ${res.status}). This Actor does not bypass blocks.`);
        }
        // Follow a domain redirect (e.g. myshopify.com -> custom domain) for later requests.
        if (finalUrl.origin !== this.origin && res.ok) this.origin = finalUrl.origin;
        const body = res.ok ? await this.readJson(res) : (await res.body?.cancel(), null);
        if (body && typeof body === 'object' && Array.isArray((body as { products?: unknown }).products)) {
            return (body as { products: RawProduct[] }).products;
        }
        if (basePath.startsWith('/collections/') && res.status === 404 && this.isShopifyResponse(res)) {
            throw new StoreError('collection_not_found', `Collection "${basePath.split('/')[2]}" was not found on ${this.origin}.`);
        }
        if (this.isShopifyResponse(res) || (await this.fetchMeta()) !== null) {
            throw new StoreError('json_disabled', `${this.origin} runs on Shopify but its public products JSON is disabled.`);
        }
        throw new StoreError('not_shopify', `${this.origin} does not look like a Shopify store (no public /products.json).`);
    }

    private async fetchMeta(): Promise<{ name?: string; currency?: string } | null> {
        try {
            const res = await this.get('/meta.json');
            if (!res.ok) {
                await res.body?.cancel();
                return null;
            }
            const body = await this.readJson(res);
            return body && typeof body === 'object' && 'currency' in body ? (body as { name?: string; currency?: string }) : null;
        } catch {
            return null;
        }
    }

    /** Checks robots.txt and confirms the products endpoint works. Returns store info. */
    async probe(collection?: string): Promise<StoreInfo> {
        const basePath = collection ? `/collections/${encodeURIComponent(collection)}/products.json` : '/products.json';
        if (!(await this.robotsAllow(basePath))) {
            throw new StoreError('robots_disallowed', `${this.origin}'s robots.txt disallows ${basePath}; skipping.`);
        }
        await this.fetchPage(basePath, 1, 1);
        const meta = await this.fetchMeta();
        const host = new URL(this.origin).hostname;
        return {
            origin: this.origin,
            domain: host.replace(/^www\./, ''),
            name: meta?.name ?? null,
            currency: meta?.currency ?? null,
        };
    }

    /** Yields every product page by page. Stops at the first empty or short page. */
    async *products(collection?: string): AsyncGenerator<RawProduct[]> {
        const basePath = collection ? `/collections/${encodeURIComponent(collection)}/products.json` : '/products.json';
        let firstIdOfPrevPage: number | undefined;
        for (let page = 1; page <= MAX_PAGES; page++) {
            const products = await this.fetchPage(basePath, page, PAGE_SIZE);
            if (products.length === 0) return;
            // Guard against stores that ignore `page` and return page 1 forever.
            if (products[0]!.id === firstIdOfPrevPage) return;
            firstIdOfPrevPage = products[0]!.id;
            yield products;
            if (products.length < PAGE_SIZE) return;
        }
        this.truncated = true;
        this.log(`${this.origin}: stopped after ${MAX_PAGES} pages (${MAX_PAGES * PAGE_SIZE} products).`);
    }
}
