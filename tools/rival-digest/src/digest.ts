// Concierge beta runner: checks every competitor store the beta subscribers watch,
// diffs against the last snapshot, and writes one HTML digest per subscriber.
// Sending is manual for now (paste or forward the HTML).
//
//   npm run digest                      # uses ../../data/rival-digest/subscribers.json
//   npm run digest -- path/to/subs.json
//
// subscribers.json: [{ "id": "acme", "email": "owner@acme.com", "competitors": ["rival.com", ...] }]

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffSnapshots, toSnapshot, type Snapshot } from '../../../actors/shopify-store-monitor/src/diff.js';
import { normalizeProduct } from '../../../actors/shopify-store-monitor/src/normalize.js';
import { normalizeStoreUrl, ShopifyClient } from '../../../actors/shopify-store-monitor/src/shopify.js';
import { StoreError, type ProductRecord } from '../../../actors/shopify-store-monitor/src/types.js';
import { countChanges, renderDigest, type StoreResult } from './render.js';

interface Subscriber {
    id: string;
    email: string;
    competitors: string[];
}

const here = dirname(fileURLToPath(import.meta.url));
const DATA = resolve(here, '../../../data/rival-digest');

async function readJson<T>(path: string): Promise<T | null> {
    try {
        return JSON.parse(await readFile(path, 'utf8')) as T;
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw e;
    }
}

async function checkStore(input: string, now: string): Promise<StoreResult> {
    let origin: string;
    try {
        origin = normalizeStoreUrl(input);
    } catch (e) {
        return { domain: input, name: null, changes: [], baseline: false, productCount: 0, error: (e as Error).message };
    }
    const domain = new URL(origin).hostname;
    const client = new ShopifyClient(origin, { log: (m) => console.log(`  [${domain}] ${m}`) });
    try {
        const store = await client.probe();
        const products: ProductRecord[] = [];
        for await (const page of client.products()) {
            for (const p of page) products.push(normalizeProduct(p, store, now, { includeDescription: false }));
        }
        const snapPath = join(DATA, 'snapshots', `${domain}.json`);
        const prev = await readJson<Snapshot>(snapPath);
        const next = toSnapshot(products, now);
        // A truncated walk would report the unseen tail as removed; keep the old snapshot instead.
        if (client.truncated) {
            return { domain, name: store.name, changes: [], baseline: false, productCount: products.length, error: 'catalog too large to check fully' };
        }
        await mkdir(dirname(snapPath), { recursive: true });
        await writeFile(snapPath, JSON.stringify(next));
        return {
            domain,
            name: store.name,
            changes: prev ? diffSnapshots(prev, next, store, now) : [],
            baseline: !prev,
            productCount: products.length,
            error: null,
        };
    } catch (e) {
        const msg = e instanceof StoreError ? e.message : `unexpected error: ${(e as Error).message}`;
        return { domain, name: null, changes: [], baseline: false, productCount: 0, error: msg };
    }
}

async function main() {
    const subsPath = resolve(process.argv[2] ?? join(DATA, 'subscribers.json'));
    const subs = await readJson<Subscriber[]>(subsPath);
    if (!subs?.length) {
        console.error(`No subscribers in ${subsPath}. Format: [{"id":"acme","email":"a@b.com","competitors":["rival.com"]}]`);
        process.exit(1);
    }
    const now = new Date().toISOString();
    const date = now.slice(0, 10);

    // Each store is checked once even when several subscribers watch it.
    const results = new Map<string, StoreResult>();
    for (const input of new Set(subs.flatMap((s) => s.competitors))) {
        console.log(`Checking ${input}`);
        results.set(input, await checkStore(input, now));
    }

    const outDir = join(DATA, 'out', date);
    await mkdir(outDir, { recursive: true });
    for (const sub of subs) {
        const stores = sub.competitors.map((c) => results.get(c)!);
        const { subject, html } = renderDigest(stores, date);
        const file = join(outDir, `${sub.id}.html`);
        await writeFile(file, html);
        console.log(`${sub.email}: ${countChanges(stores)} changes -> ${file}\n  Subject: ${subject}`);
    }
}

await main();
