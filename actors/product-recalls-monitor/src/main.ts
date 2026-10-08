// Product Recalls Monitor: new US consumer-product (CPSC) and FDA food, drug and device recalls,
// filtered by keywords, with "only new since last run" memory for scheduled alerts.
import { Actor, log } from 'apify';
import { Charger } from './lib/charge.js';
import { PoliteClient } from './lib/http.js';
import { finish, runTargets } from './lib/runner.js';
import { markSeen, seenKey, unseen, type Seen } from './lib/seen.js';
import { fromCpsc, fromFda, matchKeywords, MAX_LOOKBACK_DAYS, parseKeywords, recallKey, RecallsClient, sortRecalls, SOURCES, windowFor, type Recall, type Source } from './recalls.js';

export interface Input {
    sources?: Source[];
    keywords?: string[];
    lookbackDays?: number;
    onlyNew?: boolean;
    maxItems?: number;
    openFdaApiKey?: string;
}

// PPE event names must match the Actor's pricing in the Apify Console.
const RESULT_EVENT = 'recall';
const STATE_STORE = 'product-recalls-monitor-state';
const USER_AGENT = 'Mozilla/5.0 (compatible; ProductRecallsMonitor/0.1; +https://apify.com/harvestworks/product-recalls-monitor)';

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? {};
const requested = input.sources?.length ? input.sources : SOURCES;
const unknown = requested.filter((s) => !SOURCES.includes(s));
if (unknown.length) await Actor.fail(`Unknown source(s): ${unknown.join(', ')}. Use any of: ${SOURCES.join(', ')}.`);
const sources = SOURCES.filter((s) => requested.includes(s));
const keywords = parseKeywords(input.keywords);
const lookbackDays = Math.min(Math.max(1, Math.floor(input.lookbackDays ?? 30)), MAX_LOOKBACK_DAYS);
const onlyNew = input.onlyNew ?? true;
const maxItems = Math.max(1, Math.floor(input.maxItems ?? 1000));
const apiKey = input.openFdaApiKey?.trim() || process.env.OPENFDA_API_KEY?.trim() || '';
const win = windowFor(lookbackDays);

const cpscHttp = new PoliteClient({ userAgent: USER_AGENT, delayMs: 1_000, timeoutMs: 60_000, log: (m) => log.info(m) });
const fdaHttp = new PoliteClient({
    userAgent: USER_AGENT,
    delayMs: 500, // far below openFDA's 240 requests/minute
    maxAttempts: 2, // a 429 usually means the daily quota is gone; don't burn more of it
    // openFDA accepts the key as a basic-auth username, which keeps it out of URLs and logs.
    extraHeaders: apiKey ? { Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}` } : {},
    log: (m) => log.info(m),
});
const client = new RecallsClient(cpscHttp, fdaHttp, { hasApiKey: !!apiKey });
const charger = new Charger(RESULT_EVENT);

// Fetch every source first (summary results are matches for now, deliveries after pushing), then deliver newest first across sources, so maxItems doesn't starve a source.
const matched = new Map<Source, Recall[]>();
const notes = new Map<Source, string>();
const summaries = await runTargets(sources, {
    charger,
    concurrency: 1,
    handle: async (target) => {
        const source = target as Source;
        let recalls: Recall[];
        if (source === 'cpsc') {
            recalls = (await client.cpsc(win)).map(fromCpsc);
        } else {
            const { records, total, truncated } = await client.fda(source, win);
            recalls = records.map((r) => fromFda(source, r));
            if (truncated) notes.set(source, `${total} recalls in the window; only the newest ${records.length} were checked. Use a shorter look-back.`);
        }
        const hits: Recall[] = [];
        for (const r of recalls) {
            const m = matchKeywords(r, keywords);
            if (m) hits.push({ ...r, matchedKeywords: m });
        }
        matched.set(source, hits);
        return { target: source, status: 'ok', results: hits.length, message: `${recalls.length} recalls in the window, ${hits.length} match the keywords.` };
    },
});

const state = onlyNew ? await Actor.openKeyValueStore(STATE_STORE) : null;
const key = seenKey({ sources, keywords: keywords.map((k) => k.toLowerCase()).sort() });
let seen: Seen = (await state?.getValue<Seen>(key)) ?? {};

const all = sortRecalls([...matched.values()].flat());
const fresh = onlyNew ? unseen(all, seen, recallKey) : all;
const batch = fresh.slice(0, maxItems);
const pushed = await charger.push(batch);
const delivered = batch.slice(0, pushed);
if (state) {
    seen = markSeen(seen, delivered, recallKey, (r) => r.date, MAX_LOOKBACK_DAYS + 30);
    await state.setValue(key, seen);
}

for (const s of summaries) {
    if (s.status !== 'ok') continue;
    const source = s.target as Source;
    s.results = delivered.filter((r) => r.source === source).length;
    const extra = notes.get(source);
    if (extra) s.message = `${s.message} ${extra}`;
}
const heldByMax = Math.max(0, fresh.length - maxItems);
const heldByBudget = batch.length - pushed;
if (heldByMax) log.info(`${heldByMax} recalls held back by maxItems (${maxItems})${onlyNew ? '; they will be returned next run' : ''}.`);
if (heldByBudget) log.info(`${heldByBudget} recalls held back by the max charge limit${onlyNew ? '; they will be returned next run' : ''}.`);

await finish(summaries, charger, onlyNew ? 'new recalls' : 'recalls', {
    window: { from: win.start.toISOString().slice(0, 10), to: win.end.toISOString().slice(0, 10) },
    keywords,
    onlyNew,
    matched: all.length,
    alreadyDelivered: all.length - fresh.length,
    heldBackByMaxItems: heldByMax,
    usedOpenFdaApiKey: !!apiKey,
    notice: 'Data from the U.S. Consumer Product Safety Commission and the U.S. Food and Drug Administration (open.fda.gov). Not endorsed by CPSC or FDA. Do not rely on openFDA to make decisions regarding medical care.',
});
