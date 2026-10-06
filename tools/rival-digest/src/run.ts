// Digest run logic: check each competitor store once, diff against its last snapshot,
// and write one HTML digest per subscriber. I/O goes through `dataDir` and `fetchFn`
// so tests can run it against fixtures.

import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { diffSnapshots, toSnapshot, type Snapshot } from '../../../actors/shopify-store-monitor/src/diff.js';
import { normalizeProduct } from '../../../actors/shopify-store-monitor/src/normalize.js';
import { normalizeStoreUrl, ShopifyClient, type FetchFn } from '../../../actors/shopify-store-monitor/src/shopify.js';
import { StoreError, type ProductRecord } from '../../../actors/shopify-store-monitor/src/types.js';
import { countChanges, renderDigest, type StoreResult } from './render.js';

export interface Subscriber {
    id: string;
    email: string;
    competitors: string[];
}

export interface RunOptions {
    dataDir: string;
    now: string;
    fetchFn?: FetchFn;
    delayMs?: number;
    sleep?: (ms: number) => Promise<void>;
    log?: (msg: string) => void;
}

export interface DigestFile {
    subscriber: Subscriber;
    file: string;
    subject: string;
    changes: number;
}

/**
 * A catalog that shrinks below this share of the last snapshot is treated as a glitch
 * once; if the next run sees the same smaller catalog, it is accepted.
 */
const SHRINK_RATIO = 0.5;

/** Stable key for a store as typed: "https://WWW.Rival.com/x" and "rival.com" are the same store. */
export function storeKey(input: string): string {
    return new URL(normalizeStoreUrl(input)).hostname.replace(/^www\./, '');
}

export function validateSubscribers(raw: unknown): { subs: Subscriber[]; errors: string[] } {
    if (!Array.isArray(raw)) return { subs: [], errors: ['Expected a JSON array of subscribers.'] };
    const subs: Subscriber[] = [];
    const errors: string[] = [];
    const ids = new Set<string>();
    raw.forEach((s: Partial<Subscriber> | null, i) => {
        const where = `Subscriber #${i + 1}${s && typeof s.id === 'string' ? ` ("${s.id}")` : ''}`;
        if (!s || typeof s !== 'object') return void errors.push(`${where}: not an object.`);
        if (typeof s.id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(s.id)) return void errors.push(`${where}: "id" must be letters, digits, - or _.`);
        if (ids.has(s.id)) return void errors.push(`${where}: duplicate id.`);
        if (typeof s.email !== 'string' || !s.email.includes('@')) return void errors.push(`${where}: missing or invalid "email".`);
        if (!Array.isArray(s.competitors) || !s.competitors.length || !s.competitors.every((c) => typeof c === 'string')) {
            return void errors.push(`${where}: "competitors" must be a non-empty list of store URLs.`);
        }
        ids.add(s.id);
        subs.push({ id: s.id, email: s.email, competitors: s.competitors });
    });
    return { subs, errors };
}

async function readJson<T>(path: string): Promise<T | null> {
    try {
        return JSON.parse(await readFile(path, 'utf8')) as T;
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw e;
    }
}

const exists = (path: string) => access(path).then(() => true, () => false);

/** Checks one store (by key) and updates its snapshot. Never throws for store problems. */
export async function checkStore(key: string, opts: RunOptions): Promise<StoreResult> {
    const fail = (error: string, name: string | null = null, productCount = 0): StoreResult =>
        ({ domain: key, name, changes: [], baseline: false, productCount, error });
    const client = new ShopifyClient(`https://${key}`, {
        fetchFn: opts.fetchFn, delayMs: opts.delayMs, sleep: opts.sleep,
        log: (m) => opts.log?.(`  [${key}] ${m}`),
    });
    try {
        const store = await client.probe();
        const products: ProductRecord[] = [];
        for await (const page of client.products()) {
            for (const p of page) products.push(normalizeProduct(p, store, opts.now, { includeDescription: false }));
        }
        // A truncated walk would report the unseen tail as removed; keep the old snapshot instead.
        if (client.truncated) return fail('catalog too large to check fully', store.name, products.length);

        const snapDir = join(opts.dataDir, 'snapshots');
        const snapPath = join(snapDir, `${key}.json`);
        const shrinkPath = join(snapDir, `${key}.shrink`);
        const prev = await readJson<Snapshot>(snapPath);
        const prevCount = prev ? Object.keys(prev.products).length : 0;
        if (prev && products.length < prevCount * SHRINK_RATIO) {
            if (!(await exists(shrinkPath))) {
                await mkdir(snapDir, { recursive: true });
                await writeFile(shrinkPath, String(products.length));
                return fail(
                    `catalog dropped from ${prevCount} to ${products.length} products; treating it as a glitch and checking again next run`,
                    store.name, products.length,
                );
            }
            // Second run in a row with the smaller catalog: accept it as real.
        }
        await rm(shrinkPath, { force: true });

        const next = toSnapshot(products, opts.now);
        await mkdir(snapDir, { recursive: true });
        await writeFile(snapPath, JSON.stringify(next));
        return {
            domain: key,
            name: store.name,
            changes: prev ? diffSnapshots(prev, next, store, opts.now) : [],
            baseline: !prev,
            productCount: products.length,
            error: null,
        };
    } catch (e) {
        return fail(e instanceof StoreError ? e.message : `unexpected error: ${(e as Error).message}`);
    }
}

/** Picks a digest path that never overwrites an earlier digest from the same day. */
async function freshPath(dir: string, id: string): Promise<string> {
    for (let n = 1; ; n++) {
        const file = join(dir, n === 1 ? `${id}.html` : `${id}-${n}.html`);
        if (!(await exists(file))) return file;
    }
}

export async function runDigest(subs: Subscriber[], opts: RunOptions): Promise<DigestFile[]> {
    // Group inputs by store key so each store is fetched and diffed exactly once per run;
    // checking it twice would diff against the snapshot this run just wrote.
    const keyOf = new Map<string, string | Error>();
    for (const input of subs.flatMap((s) => s.competitors)) {
        if (keyOf.has(input)) continue;
        try {
            keyOf.set(input, storeKey(input));
        } catch (e) {
            keyOf.set(input, e as Error);
        }
    }
    const results = new Map<string, StoreResult>();
    for (const key of new Set(keyOf.values())) {
        if (typeof key !== 'string') continue;
        opts.log?.(`Checking ${key}`);
        results.set(key, await checkStore(key, opts));
    }

    const date = opts.now.slice(0, 10);
    const outDir = join(opts.dataDir, 'out', date);
    await mkdir(outDir, { recursive: true });
    const files: DigestFile[] = [];
    for (const sub of subs) {
        const stores = sub.competitors.map((input): StoreResult => {
            const key = keyOf.get(input)!;
            if (typeof key === 'string') return results.get(key)!;
            return { domain: input, name: null, changes: [], baseline: false, productCount: 0, error: key.message };
        });
        const { subject, html } = renderDigest(stores, date);
        const file = await freshPath(outDir, sub.id);
        await writeFile(file, html);
        files.push({ subscriber: sub, file, subject, changes: countChanges(stores) });
    }
    return files;
}
