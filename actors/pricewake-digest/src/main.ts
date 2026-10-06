// Pricewake daily digest: pulls subscribers from the Pricewake site, checks every
// competitor store once, and posts each subscriber's digest back to the site.
// Runs privately on a daily Apify schedule; store snapshots live in a named key-value store.
import { Actor, log } from 'apify';
import { runDigest, validateSubscribers, type StateStore } from './run.js';
import type { Snapshot } from './shopify/diff.js';

const STATE_STORE = 'pricewake-digest-state';

await Actor.init();

const api = (process.env.PRICEWAKE_API_URL ?? 'https://pricewake.pages.dev').replace(/\/$/, '');
const secret = process.env.PRICEWAKE_ADMIN_SECRET;
if (!secret) await Actor.fail('PRICEWAKE_ADMIN_SECRET is not set on the Actor.');
const auth = { Authorization: `Bearer ${secret}` };

const res = await fetch(`${api}/api/admin/subscribers`, { headers: auth });
if (!res.ok) await Actor.fail(`Could not load subscribers: HTTP ${res.status} from ${api}.`);
const { subs, errors } = validateSubscribers(await res.json());
for (const err of errors) log.warning(`Skipping: ${err}`);
if (!subs.length) {
    await Actor.exit('No subscribers yet; nothing to do.');
}

const kv = await Actor.openKeyValueStore(STATE_STORE);
const state: StateStore = {
    getSnapshot: async (key) => kv.getValue<Snapshot>(`snap-${key}`),
    putSnapshot: async (key, snap) => kv.setValue(`snap-${key}`, snap),
    getShrink: async (key) => (await kv.getValue<boolean>(`shrink-${key}`)) === true,
    setShrink: async (key, on) => kv.setValue(`shrink-${key}`, on ? true : null),
};

const digests = await runDigest(subs, { state, now: new Date().toISOString(), log: (m) => log.info(m) });

const post = await fetch(`${api}/api/admin/digests`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ digests: digests.map(({ token, date, subject, html }) => ({ token, date, subject, html })) }),
});
if (!post.ok) await Actor.fail(`Could not save digests: HTTP ${post.status} ${await post.text()}`);

const total = digests.reduce((n, d) => n + d.changes, 0);
await Actor.exit(`Delivered ${digests.length} digest(s) with ${total} change(s).`);
