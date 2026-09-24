import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Actor, log } from 'apify';
import { commitDelivered, diffSnapshots, toSnapshot, type Snapshot } from './diff.js';
import { matchesFilters, normalizeProduct } from './normalize.js';
import { normalizeStoreUrl, ShopifyClient } from './shopify.js';
import { StoreError, type ProductRecord, type StoreErrorRecord } from './types.js';

export interface Input {
    storeUrls: string[];
    mode?: 'full' | 'changes';
    collection?: string;
    vendor?: string;
    productType?: string;
    includeDescription?: boolean;
    maxProductsPerStore?: number;
}

const STATE_STORE = 'shopify-store-monitor-state';
const MAX_STORES = 100;
const STORE_CONCURRENCY = 3;

interface StoreSummary {
    store: string;
    status: 'ok' | 'baseline' | 'error' | 'skipped_budget';
    results: number;
    message?: string;
}

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? ({ storeUrls: [] } as Input);
const mode = input.mode ?? 'full';
// PPE events: one per product row (full mode) or per change row (changes mode). Error rows are free.
const RESULT_EVENT = mode === 'changes' ? 'change' : 'product';
const collection = input.collection?.trim() || undefined;
const filters = { vendor: input.vendor?.trim() || undefined, productType: input.productType?.trim() || undefined };
const includeDescription = input.includeDescription ?? true;
const maxPerStore = input.maxProductsPerStore && input.maxProductsPerStore > 0 ? input.maxProductsPerStore : Infinity;

const storeUrls = [...new Set((input.storeUrls ?? []).map((s) => s.trim()).filter(Boolean))];
if (storeUrls.length === 0) {
    await Actor.fail('Input "storeUrls" is empty. Add at least one Shopify store URL, e.g. "https://colourpop.com".');
}
if (storeUrls.length > MAX_STORES) {
    await Actor.fail(`Too many stores (${storeUrls.length}). The limit is ${MAX_STORES} per run; split them across runs.`);
}

const charging = Actor.getChargingManager();
const stateStore = mode === 'changes' ? await Actor.openKeyValueStore(STATE_STORE) : null;
const runStartedAt = new Date().toISOString();
const summaries: StoreSummary[] = [];
let budgetExhausted = false;

/** Pushes results while the user's max charge allows. Returns how many were pushed. */
async function pushCharged(items: object[]): Promise<number> {
    if (items.length === 0 || budgetExhausted) return 0;
    const room = charging.calculateMaxEventChargeCountWithinLimit(RESULT_EVENT);
    const batch = items.length > room ? items.slice(0, Math.max(0, room)) : items;
    if (batch.length > 0) await Actor.pushData(batch, RESULT_EVENT);
    if (batch.length < items.length) budgetExhausted = true;
    return batch.length;
}

function stateKey(domain: string): string {
    const scope = JSON.stringify({ domain, collection, ...filters });
    return `snapshot-${createHash('sha256').update(scope).digest('hex').slice(0, 24)}`;
}

// Snapshots are gzipped: a large store's uncompressed snapshot can pass the record size limit.
async function loadSnapshot(key: string): Promise<Snapshot | null> {
    const buf = await stateStore!.getValue<Buffer>(key);
    return buf ? (JSON.parse(gunzipSync(buf).toString('utf8')) as Snapshot) : null;
}

async function saveSnapshot(key: string, snapshot: Snapshot): Promise<void> {
    await stateStore!.setValue(key, gzipSync(JSON.stringify(snapshot)), { contentType: 'application/gzip' });
}

async function processStore(rawUrl: string): Promise<StoreSummary> {
    if (budgetExhausted) return { store: rawUrl, status: 'skipped_budget', results: 0 };
    const origin = normalizeStoreUrl(rawUrl);
    const client = new ShopifyClient(origin, { log: (m) => log.info(m) });
    const store = await client.probe(collection);
    log.info(`${store.domain}: Shopify store "${store.name ?? store.domain}" (${store.currency ?? 'currency unknown'}).`);

    if (mode === 'full') {
        let pushed = 0;
        for await (const page of client.products(collection)) {
            const scrapedAt = new Date().toISOString();
            const records = page
                .filter((p) => matchesFilters(p, filters))
                .slice(0, maxPerStore - pushed)
                .map((p) => normalizeProduct(p, store, scrapedAt, { includeDescription }));
            pushed += await pushCharged(records);
            if (budgetExhausted || pushed >= maxPerStore) break;
        }
        return { store: store.domain, status: 'ok', results: pushed };
    }

    // Change mode: always walk the full (filtered) catalog so removals are real.
    const current: ProductRecord[] = [];
    for await (const page of client.products(collection)) {
        const scrapedAt = new Date().toISOString();
        for (const p of page) if (matchesFilters(p, filters)) current.push(normalizeProduct(p, store, scrapedAt, { includeDescription: false }));
    }
    const key = stateKey(store.domain);
    const next = toSnapshot(current, runStartedAt);
    const prev = await loadSnapshot(key);
    if (!prev) {
        await saveSnapshot(key, next);
        return {
            store: store.domain,
            status: 'baseline',
            results: 0,
            message: `Baseline saved (${current.length} products). Changes are reported from the next run.`,
        };
    }
    if (client.truncated) {
        // A partial walk would report every product past the cap as removed.
        throw new StoreError('network_error', `${store.domain}: catalog too large to compare completely; no changes reported.`);
    }
    const changes = diffSnapshots(prev, next, store, runStartedAt);
    const delivered = await pushCharged(changes);
    await saveSnapshot(key, commitDelivered(prev, next, changes, delivered));
    const pending = changes.length - delivered;
    return {
        store: store.domain,
        status: 'ok',
        results: delivered,
        message: pending > 0 ? `${pending} changes held back by the max charge limit; they will be reported next run.` : undefined,
    };
}

async function runSafely(url: string): Promise<void> {
    try {
        const s = await processStore(url);
        summaries.push(s);
        log.info(`${s.store}: ${s.status}, ${s.results} results.${s.message ? ` ${s.message}` : ''}`);
    } catch (err) {
        if (!(err instanceof StoreError)) throw err;
        log.warning(`${url}: ${err.message}`);
        summaries.push({ store: url, status: 'error', results: 0, message: err.message });
        // Error rows are free: they tell agents and users why a store has no data.
        const row: StoreErrorRecord = { type: 'store_error', store: url, reason: err.reason, message: err.message };
        await Actor.pushData(row);
    }
    await Actor.setStatusMessage(`Processed ${summaries.length}/${storeUrls.length} stores.`);
}

const queue = [...storeUrls];
await Promise.all(
    Array.from({ length: Math.min(STORE_CONCURRENCY, queue.length) }, async () => {
        for (let url = queue.shift(); url !== undefined; url = queue.shift()) await runSafely(url);
    }),
);

const total = summaries.reduce((n, s) => n + s.results, 0);
const failed = summaries.filter((s) => s.status === 'error').length;
const baselines = summaries.filter((s) => s.status === 'baseline').length;
await Actor.setValue('OUTPUT', { mode, runStartedAt, totalResults: total, budgetExhausted, stores: summaries });

const parts = [`${total} ${mode === 'changes' ? 'changes' : 'products'} from ${summaries.length - failed} stores`];
if (baselines) parts.push(`${baselines} baselines saved (changes start next run)`);
if (failed) parts.push(`${failed} stores could not be read (see store_error rows)`);
if (budgetExhausted) parts.push('stopped early: reached your max charge per run; raise it to get the rest');
await Actor.exit(parts.join('; ') + '.');
