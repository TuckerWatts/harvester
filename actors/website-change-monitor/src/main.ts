// Website Change Monitor: checks public pages on a schedule and reports only real text changes, as line diffs.
import { Actor, log } from 'apify';
import { Charger } from './lib/charge.js';
import { PoliteClient } from './lib/http.js';
import { runTargets } from './lib/runner.js';
import { seenKey } from './lib/seen.js';
import { fetchPage } from './fetch.js';
import { checkPage, compileIgnore, parseTarget, type Settings, type Snapshot, type Target } from './monitor.js';

export interface Input {
    urls: string[];
    cssSelector?: string;
    excludeSelector?: string;
    ignorePatterns?: string[];
    minChangeChars?: number;
    emitUnchanged?: boolean;
}

// PPE event names must match the Actor's pricing in the Apify Console.
const CHANGE_EVENT = 'change';
const MAX_TARGETS = 200;
const STATE_STORE = 'website-change-monitor-state';

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? ({ urls: [] } as Input);
const lines = [...new Set((input.urls ?? []).map((s) => String(s).trim()).filter(Boolean))];
if (lines.length === 0) await Actor.fail('Input "urls" is empty. Add at least one page URL, e.g. "https://example.com/pricing".');
if (lines.length > MAX_TARGETS) await Actor.fail(`Too many URLs (${lines.length}). The limit is ${MAX_TARGETS} per run; split them across runs or tasks.`);

let ignore: RegExp[] = [];
try {
    ignore = compileIgnore(input.ignorePatterns ?? []);
} catch (err) {
    await Actor.fail((err as Error).message);
}
const settings: Settings = {
    defaultSelector: input.cssSelector?.trim() || undefined,
    excludeSelector: input.excludeSelector?.trim() || undefined,
    ignore,
    minChangeChars: Math.max(1, Math.floor(input.minChangeChars ?? 10)),
    emitUnchanged: input.emitUnchanged ?? false,
};
const targets = new Map<string, Target>(lines.map((l) => [l, parseTarget(l, settings.defaultSelector)]));

const http = new PoliteClient({
    userAgent: 'Mozilla/5.0 (compatible; WebsiteChangeMonitor/0.1; +https://apify.com/harvestworks/website-change-monitor)',
    robotsToken: 'WebsiteChangeMonitor',
    timeoutMs: 20_000,
    maxAttempts: 3,
    log: (m) => log.info(m),
});
const charger = new Charger(CHANGE_EVENT);
const store = await Actor.openKeyValueStore(STATE_STORE);
// Last-check times for this page list, one record per distinct input (snapshots are shared across inputs).
const checksKey = seenKey({ lines: [...lines].sort(), exclude: settings.excludeSelector ?? null }).replace(/^seen-/, 'checks-');
const lastChecked = new Map(Object.entries((await store.getValue<Record<string, string>>(checksKey)) ?? {}));

const summaries = await runTargets(lines, {
    charger,
    concurrency: 5, // PoliteClient still spaces requests to the same site by 1 s
    handle: (line) =>
        checkPage(targets.get(line)!, settings, {
            fetchPage: (url) => fetchPage(http, url),
            getSnapshot: (key) => store.getValue<Snapshot>(key),
            setSnapshot: (key, s) => store.setValue(key, s),
            lastChecked,
            charger,
            pushFree: async (row) => {
                await Actor.pushData(row);
            },
        }),
});

if (lastChecked.size > 0) await store.setValue(checksKey, Object.fromEntries(lastChecked));

const count = (status: string) => summaries.filter((s) => s.status === status).length;
const totals = { changed: count('changed'), unchanged: count('unchanged'), baselines: count('baseline'), errors: count('error'), skippedBudget: count('skipped_budget') };
await Actor.setValue('OUTPUT', { ...totals, budgetExhausted: charger.exhausted, targets: summaries });
const parts = [`Checked ${summaries.length - totals.skippedBudget} of ${summaries.length} pages: ${totals.changed} changed, ${totals.unchanged} unchanged`];
if (totals.baselines) parts.push(`${totals.baselines} new baseline${totals.baselines === 1 ? '' : 's'} saved (first check, free)`);
if (totals.errors) parts.push(`${totals.errors} could not be read (see error rows)`);
if (charger.exhausted) parts.push('stopped early: reached your max charge per run; held-back changes are reported next run');
await Actor.exit(parts.join('; ') + '.');
