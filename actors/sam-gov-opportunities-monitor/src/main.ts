// SAM.gov Contract Opportunities Monitor: new federal contract opportunities matching your filters.
import { Actor, log } from 'apify';
import { Charger } from './lib/charge.js';
import { PoliteClient } from './lib/http.js';
import { finish, runTargets } from './lib/runner.js';
import { markSeen, seenKey, unseen, type Seen } from './lib/seen.js';
import {
    byPostedDesc, matchesLocal, NOTICE_TYPES, planQueries, RunStop, searchAll, SET_ASIDES, toOpportunity,
    type NoticeType, type Opportunity, type RawOpportunity,
} from './sam.js';

export interface Input {
    apiKey: string;
    keywords?: string[];
    naicsCodes?: string[];
    setAsides?: string[];
    noticeTypes?: NoticeType[];
    states?: string[];
    postedWithinDays?: number;
    onlyNew?: boolean;
    maxResults?: number;
}

// PPE event names must match the Actor's pricing in the Apify Console.
const RESULT_EVENT = 'opportunity';
const MAX_KEYWORDS = 20;
const MAX_NAICS = 20;
const MAX_DAYS = 365;
const MAX_RESULTS = 5000;
const STATE_STORE = 'sam-gov-opportunities-monitor-state';

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? ({} as Input);
const clean = (xs: string[] | undefined) => [...new Set((xs ?? []).map((s) => String(s).trim()).filter(Boolean))];

const apiKey = (input.apiKey ?? '').trim();
if (!apiKey) {
    await Actor.fail('Input "SAM.gov API key" is missing. Get a free public API key from your SAM.gov Account Details page (see the README), then paste it into the "apiKey" field.');
}
const keywords = clean(input.keywords).filter((k, i, all) => all.findIndex((x) => x.toLowerCase() === k.toLowerCase()) === i);
const naicsCodes = clean(input.naicsCodes);
const states = clean(input.states).map((s) => s.toUpperCase());
const setAsides = clean(input.setAsides).map((s) => SET_ASIDES.find((c) => c.toUpperCase() === s.toUpperCase()) ?? s);
const noticeTypes = clean(input.noticeTypes) as NoticeType[];

if (keywords.length > MAX_KEYWORDS) await Actor.fail(`Too many keywords (${keywords.length}). The limit is ${MAX_KEYWORDS} per run.`);
if (naicsCodes.length > MAX_NAICS) await Actor.fail(`Too many NAICS codes (${naicsCodes.length}). The limit is ${MAX_NAICS} per run.`);
const badNaics = naicsCodes.filter((n) => !/^\d{2,6}$/.test(n));
if (badNaics.length) await Actor.fail(`Invalid NAICS code(s): ${badNaics.join(', ')}. Use 2-6 digit codes, e.g. "541512".`);
const badStates = states.filter((s) => !/^[A-Z]{2}$/.test(s));
if (badStates.length) await Actor.fail(`Invalid state code(s): ${badStates.join(', ')}. Use two-letter codes, e.g. "VA", "DC".`);
const badSetAsides = setAsides.filter((s) => !(SET_ASIDES as readonly string[]).includes(s));
if (badSetAsides.length) await Actor.fail(`Unknown set-aside code(s): ${badSetAsides.join(', ')}. Valid codes: ${SET_ASIDES.join(', ')}.`);
const badTypes = noticeTypes.filter((t) => !(t in NOTICE_TYPES));
if (badTypes.length) await Actor.fail(`Unknown notice type(s): ${badTypes.join(', ')}. Valid types: ${Object.keys(NOTICE_TYPES).join(', ')}.`);

const postedWithinDays = Math.min(Math.max(1, Math.floor(input.postedWithinDays ?? 3)), MAX_DAYS);
const maxResults = Math.min(Math.max(1, Math.floor(input.maxResults ?? 200)), MAX_RESULTS);
const onlyNew = input.onlyNew ?? true;
const now = new Date();
const postedTo = now.toISOString().slice(0, 10);
const postedFrom = new Date(now.getTime() - postedWithinDays * 864e5).toISOString().slice(0, 10);

const { queries, local } = planQueries({ keywords, naicsCodes, setAsides, states, noticeTypes, postedFrom, postedTo });
if (queries.length > 10) {
    log.warning(`${queries.length} SAM.gov searches planned. A personal SAM.gov key allows about 10 requests a day; use fewer NAICS codes or keywords if you hit the limit.`);
}

const http = new PoliteClient({
    userAgent: 'Mozilla/5.0 (compatible; SamGovOpportunitiesMonitor/0.1; +https://apify.com/harvestworks/sam-gov-opportunities-monitor)',
    delayMs: 1000,
    maxAttempts: 3,
    log: (m) => log.info(m),
});
const charger = new Charger(RESULT_EVENT);

// One memory for the whole filter set: an opportunity that matches two NAICS codes or keywords is delivered (and charged) once.
const state = onlyNew ? await Actor.openKeyValueStore(STATE_STORE) : null;
const key = seenKey({
    keywords: [...keywords].map((k) => k.toLowerCase()).sort(),
    naicsCodes: [...naicsCodes].sort(),
    setAsides: [...setAsides].sort(),
    states: [...states].sort(),
    noticeTypes: [...noticeTypes].sort(),
});
let seen: Seen = (await state?.getValue<Seen>(key)) ?? {};
const deliveredThisRun = new Set<string>();
const isFresh = (o: { noticeId: string }) => !(o.noticeId in seen) && !deliveredThisRun.has(o.noticeId);
let stopped: RunStop | null = null;
let heldBack = 0;

class FatalStop extends Error {}

try {
    const byLabel = new Map(queries.map((q) => [q.label, q]));
    const summaries = await runTargets([...byLabel.keys()], {
        charger,
        concurrency: 1, // queries share the delivered-item memory and the key's daily quota
        handle: async (label) => {
            const query = byLabel.get(label)!;
            if (stopped) return { target: label, status: 'skipped_quota', results: 0, message: 'Not searched: the API key hit its daily limit.' };
            const room = maxResults - charger.delivered;
            if (room <= 0) return { target: label, status: 'skipped_max_results', results: 0, message: `Not searched: maxResults (${maxResults}) reached.` };
            let raw: RawOpportunity[];
            let truncated: boolean;
            try {
                const wanted = (found: RawOpportunity[]) => found.filter((o) => matchesLocal(o, local) && isFresh(o));
                const r = await searchAll(http, query, apiKey, { enough: (found) => wanted(found).length >= room });
                raw = r.items;
                truncated = r.truncated;
            } catch (err) {
                if (err instanceof RunStop && err.reason === 'invalid_api_key') throw new FatalStop(err.message);
                if (err instanceof RunStop) stopped = err;
                throw err;
            }
            const matches = raw.filter((o) => matchesLocal(o, local)).map(toOpportunity).sort(byPostedDesc);
            const fresh = unseen(matches, seen, (o) => o.noticeId).filter((o) => !deliveredThisRun.has(o.noticeId));
            const batch = fresh.slice(0, room);
            const pushed = await charger.push(batch);
            const delivered = batch.slice(0, pushed);
            for (const o of delivered) deliveredThisRun.add(o.noticeId);
            if (state) {
                seen = markSeen(seen, delivered, (o: Opportunity) => o.noticeId, (o) => postedIso(o), MAX_DAYS + 5);
                await state.setValue(key, seen);
            }
            const notes: string[] = [];
            if (truncated) notes.push('Not every matching record was read (page cap or maxResults reached). Narrow the filters or shorten the look-back to see the rest.');
            if (fresh.length > pushed) {
                heldBack += fresh.length - pushed;
                notes.push(`${fresh.length - pushed} opportunities held back by maxResults or the max charge limit${onlyNew ? '; they will be returned next run' : ''}.`);
            }
            return { target: label, status: 'ok', results: pushed, message: notes.join(' ') || undefined };
        },
    });

    const extra = { postedFrom, postedTo, onlyNew, maxResults, searches: queries.length, heldBack };
    if (stopped) {
        const s = stopped as RunStop;
        await Actor.setValue('OUTPUT', { totalResults: charger.delivered, budgetExhausted: charger.exhausted, quotaExceeded: true, ...extra, targets: summaries });
        await Actor.exit(`${charger.delivered} ${onlyNew ? 'new opportunities' : 'opportunities'}; stopped early: ${s.message}`);
    } else {
        await finish(summaries, charger, onlyNew ? 'new opportunities' : 'opportunities', extra);
    }
} catch (err) {
    if (err instanceof FatalStop) await Actor.fail(err.message);
    throw err;
}

/** postedDate as a full ISO timestamp for the seen-store pruning cutoff. */
function postedIso(o: Opportunity): string {
    const d = o.postedDate ? new Date(o.postedDate) : now;
    return (Number.isNaN(d.getTime()) ? now : d).toISOString();
}
