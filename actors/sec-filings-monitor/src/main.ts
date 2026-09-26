// SEC Filings Monitor: new EDGAR filings for a watchlist of companies.
import { createHash } from 'node:crypto';
import { Actor, log } from 'apify';
import { addDays, markDelivered, unseen, type Delivered } from './delivered.js';
import { Edgar, looksLikeIndividual, recentMayBeTruncated, toFilings, type Reason } from './edgar.js';
import { Charger } from './lib/charge.js';
import { TargetError } from './lib/errors.js';
import { PoliteClient } from './lib/http.js';
import { finish, runTargets } from './lib/runner.js';

export interface Input {
    companies: string[];
    formTypes?: string[];
    includeAmendments?: boolean;
    sinceDays?: number;
    onlyNew?: boolean;
}

// PPE event names must match the Actor's pricing in the Apify Console.
const RESULT_EVENT = 'filing';
const MAX_TARGETS = 100;
const MAX_SINCE_DAYS = 365;
const STATE_STORE = 'sec-filings-monitor-state';

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? ({ companies: [] } as Input);
const targets = [...new Set((input.companies ?? []).map((s) => s.trim()).filter(Boolean))];
if (targets.length === 0) await Actor.fail('Input "companies" is empty. Add at least one ticker (e.g. "AAPL") or CIK number.');
if (targets.length > MAX_TARGETS) await Actor.fail(`Too many companies (${targets.length}). The limit is ${MAX_TARGETS} per run; split them across runs.`);

const formTypes = [...new Set((input.formTypes ?? []).map((f) => f.trim().toUpperCase()).filter(Boolean))].sort();
const includeAmendments = input.includeAmendments ?? true;
const sinceDays = Math.min(Math.max(1, Math.floor(input.sinceDays ?? 7)), MAX_SINCE_DAYS);
const onlyNew = input.onlyNew ?? true;
const today = new Date().toISOString().slice(0, 10);
const filter = { formTypes, includeAmendments, since: addDays(today, -sinceDays) };

// The SEC asks automated clients to identify themselves with a contact. Set SEC_CONTACT_EMAIL on the Actor.
const contact = process.env.SEC_CONTACT_EMAIL;
if (!contact) log.warning('SEC_CONTACT_EMAIL is not set; the SEC asks automated clients to include a contact email.');
const http = new PoliteClient({
    userAgent: `HarvestWorks SecFilingsMonitor/0.1 (+https://apify.com/harvestworks/sec-filings-monitor${contact ? `; ${contact}` : ''})`,
    delayMs: 150, // ~6.7 requests/second per host, under the SEC's 10/second limit
    log: (m) => log.info(m),
});
const edgar = new Edgar(http);
const charger = new Charger(RESULT_EVENT);
const state = onlyNew ? await Actor.openKeyValueStore(STATE_STORE) : null;

function stateKey(cik: string): string {
    const scope = JSON.stringify({ cik, formTypes, includeAmendments });
    return `delivered-${createHash('sha256').update(scope).digest('hex').slice(0, 24)}`;
}

const summaries = await runTargets(targets, {
    charger,
    handle: async (target) => {
        const company = await edgar.resolve(target);
        const sub = await edgar.submissions(company.cik);
        if (looksLikeIndividual(sub)) {
            throw new TargetError<Reason>('individual_filer', `CIK ${company.cik} belongs to an individual filer. This Actor covers companies and funds only.`);
        }
        let filings = toFilings(sub, filter);
        const key = stateKey(company.cik);
        const delivered = state ? ((await state.getValue<Delivered>(key)) ?? {}) : {};
        if (state) filings = unseen(filings, delivered);
        const pushed = await charger.push(filings);
        if (state) await state.setValue(key, markDelivered(delivered, filings.slice(0, pushed), today));
        const notes: string[] = [];
        if (recentMayBeTruncated(sub, filter.since)) notes.push(`${sub.name} files so often that filings older than ${sub.filings.recent.filingDate.at(-1)} are not included.`);
        if (pushed < filings.length) notes.push(`${filings.length - pushed} filings held back by the max charge limit; they will be returned next run.`);
        return { target: `${target} (${sub.name})`, status: 'ok', results: pushed, message: notes.join(' ') || undefined };
    },
});

await finish(summaries, charger, onlyNew ? 'new filings' : 'filings', { sinceDate: filter.since, formTypes, onlyNew });
