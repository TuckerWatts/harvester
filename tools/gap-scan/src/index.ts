// Usage: npm run scan [-- --refresh] [-- --top 20]
// Pulls the Store catalog (or reuses today's pull), ranks niches, writes reports/gap-scan-YYYY-MM-DD.md.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fetchActorDetail, fetchStoreCatalog, sleep, type StoreItem } from './store.js';
import { groupNiches, scoreNiche, toRow, type ActorRow, type Niche } from './score.js';
import { renderReport } from './report.js';

const ROOT = resolve(import.meta.dirname, '../../..');
const args = process.argv.slice(2);
const refresh = args.includes('--refresh');
const top = Number(args[args.indexOf('--top') + 1]) || 20;
const SHORTLIST = 60;
const DETAIL_PER_NICHE = 3;

const day = new Date().toISOString().slice(0, 10);
const dataPath = resolve(ROOT, `data/store-${day}.json`);
const detailPath = resolve(ROOT, `data/actor-details-${day}.json`);

let items: StoreItem[];
if (!refresh && existsSync(dataPath)) {
    items = JSON.parse(await readFile(dataPath, 'utf8'));
    console.error(`using cached ${dataPath} (${items.length} Actors); pass --refresh to re-pull`);
} else {
    items = await fetchStoreCatalog();
    await mkdir(resolve(ROOT, 'data'), { recursive: true });
    await writeFile(dataPath, JSON.stringify(items));
}

const rows = items.map(toRow);
let niches = groupNiches(rows);

// Build dates are not in the Store listing; fetch them for the incumbents that matter.
const details: Record<string, string | null> = existsSync(detailPath) ? JSON.parse(await readFile(detailPath, 'utf8')) : {};
const shopify = rows.filter((r) => r.platform === 'shopify').sort((a, b) => b.users30d - a.users30d);
const needDetail: ActorRow[] = [
    ...niches.filter((n) => n.fit.verdict !== 'exclude').slice(0, SHORTLIST).flatMap((n) => n.actors.slice(0, DETAIL_PER_NICHE)),
    ...shopify.slice(0, 8),
];
for (const r of needDetail) {
    if (r.slug in details) continue;
    const [username, name] = r.slug.split('/') as [string, string];
    const d = await fetchActorDetail(username, name);
    details[r.slug] = d?.taggedBuilds?.latest?.finishedAt ?? d?.modifiedAt ?? null;
    await sleep(300);
}
await writeFile(detailPath, JSON.stringify(details, null, 1));
for (const r of rows) if (r.slug in details) r.lastBuildAt = details[r.slug];

niches = groupNiches(rows);
const ranked = niches.filter((n) => n.fit.verdict !== 'exclude');
const excluded = niches.filter((n) => n.fit.verdict === 'exclude');

const shopifyNiche: Niche | undefined = shopify.length ? scoreNiche('shopify (all data types)', shopify) : undefined;
const report = renderReport({
    date: day,
    catalogSize: items.length,
    ranked,
    excluded,
    top,
    spotlights: [
        {
            title: 'Shopify (planned first Actor)',
            niche: shopifyNiche,
            note: 'The brief says existing Shopify competitors rate below 3.1★. This checks that claim against every Actor whose title names Shopify.',
        },
    ],
});
const reportPath = resolve(ROOT, `reports/gap-scan-${day}.md`);
await mkdir(resolve(ROOT, 'reports'), { recursive: true });
await writeFile(reportPath, report);
console.error(`wrote ${reportPath}`);
