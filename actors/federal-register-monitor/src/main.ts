// Federal Register Monitor: new rules, proposed rules, notices and presidential documents from the
// official Federal Register API v1, filtered by keyword, agency, type and significance.
import { Actor, log } from 'apify';
import { Charger } from './lib/charge.js';
import { TargetError, type ErrorRecord } from './lib/errors.js';
import { PoliteClient } from './lib/http.js';
import { finish, type TargetSummary } from './lib/runner.js';
import { markSeen, seenKey, type Seen } from './lib/seen.js';
import {
    ALL_TYPES, FederalRegister, freshDocuments, MAX_LOOKBACK_DAYS, mergeResults, parseKeyword, resolveAgencies, sinceDate,
    type DocType, type Found, type Query, type Reason,
} from './fr.js';

export interface Input {
    keywords?: string[];
    agencies?: string[];
    documentTypes?: DocType[];
    significantOnly?: boolean;
    lookbackDays?: number;
    onlyNew?: boolean;
    maxItems?: number;
}

// PPE event names must match the Actor's pricing in the Apify Console.
const RESULT_EVENT = 'document';
const MAX_KEYWORDS = 20;
const MAX_AGENCIES = 50;
const STATE_STORE = 'federal-register-monitor-state';
const ALL_LABEL = '(all documents matching the filters)';

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? {};
const clean = (xs?: string[]) => [...new Set((xs ?? []).map((s) => String(s).trim()).filter(Boolean))];
const keywordInputs = clean(input.keywords);
const agencyInputs = clean(input.agencies);
if (keywordInputs.length > MAX_KEYWORDS) await Actor.fail(`Too many keywords (${keywordInputs.length}). The limit is ${MAX_KEYWORDS} per run; combine terms with "|" (OR) or split them across runs.`);
if (agencyInputs.length > MAX_AGENCIES) await Actor.fail(`Too many agencies (${agencyInputs.length}). The limit is ${MAX_AGENCIES} per run.`);
const types = [...new Set((input.documentTypes ?? []).filter((t): t is DocType => (ALL_TYPES as string[]).includes(t)))];
const documentTypes = types.length ? types : ALL_TYPES;
const significantOnly = input.significantOnly ?? false;
const lookbackDays = Math.min(Math.max(1, Math.floor(input.lookbackDays ?? 7)), MAX_LOOKBACK_DAYS);
const onlyNew = input.onlyNew ?? true;
const maxItems = Math.max(1, Math.floor(input.maxItems ?? 1000));
const since = sinceDate(lookbackDays);

const http = new PoliteClient({
    userAgent: 'Mozilla/5.0 (compatible; FederalRegisterMonitor/0.1; +https://apify.com/harvestworks/federal-register-monitor)',
    // Official API: no robots.txt check. No published rate limit; one request per second keeps us well clear.
    delayMs: 1_000,
    log: (m) => log.info(m),
});
const fr = new FederalRegister(http);
const charger = new Charger(RESULT_EVENT);
const summaries: TargetSummary[] = [];

async function errorRow(target: string, err: TargetError<Reason> | TargetError): Promise<void> {
    log.warning(`${target}: ${err.message}`);
    summaries.push({ target, status: 'error', results: 0, message: err.message });
    const row: ErrorRecord = { type: 'error', target, reason: err.reason, message: err.message };
    await Actor.pushData(row);
}

// ---- Validate keywords and agencies ----

const keywords: string[] = [];
for (const k of keywordInputs) {
    try {
        keywords.push(parseKeyword(k));
    } catch (err) {
        if (!(err instanceof TargetError)) throw err;
        await errorRow(k, err);
    }
}

let agencySlugs: string[] = [];
let stop = keywordInputs.length > 0 && keywords.length === 0;
if (agencyInputs.length && !stop) {
    try {
        const { resolved, unknown } = resolveAgencies(agencyInputs, await fr.agencies());
        for (const u of unknown) {
            const hint = u.suggestions.length ? ` Did you mean: ${u.suggestions.join(', ')}?` : ' Find slugs at https://www.federalregister.gov/agencies (the last part of an agency page URL).';
            await errorRow(u.input, new TargetError<Reason>('invalid_input', `Unknown agency "${u.input}".${hint}`));
        }
        agencySlugs = [...new Set(resolved.values())].sort();
        // Never fall back to "all agencies" when every agency the user asked for was unknown.
        if (agencySlugs.length === 0) stop = true;
    } catch (err) {
        if (!(err instanceof TargetError)) throw err;
        await errorRow('agencies', err);
        stop = true;
    }
}

// ---- Search: one query per keyword (or one filters-only query), merged by document number ----

const found: Found = new Map();
const notes: string[] = [];
if (!stop) {
    const queries: { label: string; term: string | null }[] = keywords.length ? keywords.map((k) => ({ label: k, term: k })) : [{ label: ALL_LABEL, term: null }];
    for (const { label, term } of queries) {
        await Actor.setStatusMessage(`Searching the Federal Register: ${label}`);
        const q: Query = { term, agencies: agencySlugs, types: documentTypes, since, significantOnly };
        try {
            const { docs, count, truncated } = await fr.search(q);
            mergeResults(found, docs, term);
            const message = truncated ? `At least ${count} documents matched; the API returns at most 10,000 per query, so only the newest were checked. Narrow the keyword, agencies or look-back.` : undefined;
            if (message) notes.push(`${label}: ${message}`);
            summaries.push({ target: label, status: 'ok', results: docs.length, message });
            log.info(`${label}: ${docs.length} documents published since ${since}.`);
        } catch (err) {
            if (!(err instanceof TargetError)) throw err;
            await errorRow(label, err);
            if (err.reason === 'blocked' || err.reason === 'unavailable') break;
        }
    }
}

// ---- Deliver new documents, newest first ----

const state = onlyNew && !stop ? await Actor.openKeyValueStore(STATE_STORE) : null;
const key = seenKey({ keywords: [...keywords].sort(), agencies: agencySlugs, types: [...documentTypes].sort(), significantOnly });
let seen: Seen = (await state?.getValue<Seen>(key)) ?? {};

const fresh = freshDocuments(found, seen);
const batch = fresh.slice(0, maxItems);
const pushed = await charger.push(batch);
if (state) {
    seen = markSeen(seen, batch.slice(0, pushed), (d) => d.documentNumber, (d) => `${d.publicationDate}T00:00:00.000Z`, MAX_LOOKBACK_DAYS + 5);
    await state.setValue(key, seen);
}
if (fresh.length > maxItems) notes.push(`${fresh.length - maxItems} documents held back by maxItems${onlyNew ? '; they will be returned next run while still inside the look-back window' : ''}.`);
else if (pushed < batch.length) notes.push(`${batch.length - pushed} documents held back by the max charge limit${onlyNew ? '; they will be returned next run' : ''}.`);
for (const n of notes) log.info(n);

await finish(summaries, charger, onlyNew ? 'new documents' : 'documents', {
    window: { publishedOnOrAfter: since, lookbackDays },
    keywords,
    agencies: agencySlugs,
    documentTypes,
    significantOnly,
    onlyNew,
    matchedInWindow: found.size,
    alreadyDelivered: found.size - fresh.length,
    maxItemsReached: fresh.length > maxItems,
    notes,
    source: 'Federal Register API v1 (federalregister.gov). Not an official legal edition of the Federal Register; see govinfo.gov for the official PDF.',
});
