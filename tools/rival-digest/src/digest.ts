// Concierge beta runner: checks every competitor store the beta subscribers watch,
// diffs against the last snapshot, and writes one HTML digest per subscriber.
// Sending is manual for now (paste or forward the HTML).
//
//   npm run digest                      # uses ../../data/rival-digest/subscribers.json
//   npm run digest -- path/to/subs.json
//
// subscribers.json: [{ "id": "acme", "email": "owner@acme.com", "competitors": ["rival.com", ...] }]
// Running twice in a day is safe: earlier digests are kept, later ones get a -2, -3 suffix.

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDigest, validateSubscribers } from './run.js';

const here = dirname(fileURLToPath(import.meta.url));
const DATA = resolve(here, '../../../data/rival-digest');

async function main() {
    const subsPath = resolve(process.argv[2] ?? join(DATA, 'subscribers.json'));
    let raw: unknown;
    try {
        raw = JSON.parse(await readFile(subsPath, 'utf8'));
    } catch (e) {
        console.error(`Can't read ${subsPath}: ${(e as Error).message}`);
        process.exit(1);
    }
    if (Array.isArray(raw) && raw.length === 0) {
        console.log(`No subscribers yet in ${subsPath}; nothing to do.`);
        return;
    }
    const { subs, errors } = validateSubscribers(raw);
    for (const err of errors) console.error(`Skipping: ${err}`);
    if (!subs.length) {
        console.error(`No valid subscribers in ${subsPath}. Format: [{"id":"acme","email":"a@b.com","competitors":["rival.com"]}]`);
        process.exit(1);
    }

    const files = await runDigest(subs, { dataDir: DATA, now: new Date().toISOString(), log: console.log });
    for (const f of files) console.log(`${f.subscriber.email}: ${f.changes} changes -> ${f.file}\n  Subject: ${f.subject}`);
}

await main();
