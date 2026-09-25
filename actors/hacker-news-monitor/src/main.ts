// Hacker News Monitor: new HN stories and comments that mention your keywords.
import { Actor, log } from 'apify';
import { search, type Kind, type Mention } from './hn.js';
import { Charger } from './lib/charge.js';
import { TargetError } from './lib/errors.js';
import { PoliteClient } from './lib/http.js';
import { finish, runTargets } from './lib/runner.js';
import { markSeen, seenKey, unseen, type Seen } from './lib/seen.js';

export interface Input {
    keywords: string[];
    searchIn?: 'both' | 'stories' | 'comments';
    sinceHours?: number;
    minPoints?: number;
    onlyNew?: boolean;
}

// PPE event names must match the Actor's pricing in the Apify Console.
const RESULT_EVENT = 'mention';
const MAX_KEYWORDS = 20;
const MAX_SINCE_HOURS = 720;
const STATE_STORE = 'hacker-news-monitor-state';

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? ({ keywords: [] } as Input);
const keywords = [...new Set((input.keywords ?? []).map((k) => k.trim()).filter(Boolean))];
if (keywords.length === 0) await Actor.fail('Input "keywords" is empty. Add at least one keyword or phrase, e.g. "postgres".');
if (keywords.length > MAX_KEYWORDS) await Actor.fail(`Too many keywords (${keywords.length}). The limit is ${MAX_KEYWORDS} per run; split them across runs.`);

const searchIn = input.searchIn ?? 'both';
const kinds: Kind[] = searchIn === 'stories' ? ['story'] : searchIn === 'comments' ? ['comment'] : ['story', 'comment'];
const sinceHours = Math.min(Math.max(1, Math.floor(input.sinceHours ?? 24)), MAX_SINCE_HOURS);
const sinceEpoch = Math.floor(Date.now() / 1000) - sinceHours * 3600;
const minPoints = input.minPoints && input.minPoints > 0 ? Math.floor(input.minPoints) : undefined;
const onlyNew = input.onlyNew ?? true;

const http = new PoliteClient({
    userAgent: 'Mozilla/5.0 (compatible; HackerNewsMonitor/0.1; +https://apify.com/harvestworks/hacker-news-monitor)',
    delayMs: 500,
    log: (m) => log.info(m),
});
const charger = new Charger(RESULT_EVENT);

// One memory for the whole keyword list: an item that matches two keywords is delivered (and charged) once.
const state = onlyNew ? await Actor.openKeyValueStore(STATE_STORE) : null;
const key = seenKey({ keywords: [...keywords].sort((a, b) => a.localeCompare(b)), searchIn, minPoints });
let seen: Seen = (await state?.getValue<Seen>(key)) ?? {};
const deliveredThisRun = new Set<string>();
const idOf = (m: Mention) => m.id;

const summaries = await runTargets(keywords, {
    charger,
    concurrency: 1, // keywords share the delivered-item memory
    handle: async (keyword) => {
        if (keyword.replace(/"/g, '').trim().length < 2) throw new TargetError('invalid_input', `Keyword "${keyword}" is too short.`);
        const found: Mention[] = [];
        let truncated = false;
        for (const kind of kinds) {
            const r = await search(http, { keyword, kind, sinceEpoch, minPoints });
            found.push(...r.mentions);
            truncated ||= r.truncated;
        }
        found.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const fresh = unseen(found, seen, idOf).filter((m) => !deliveredThisRun.has(m.id));
        const pushed = await charger.push(fresh);
        const delivered = fresh.slice(0, pushed);
        for (const m of delivered) deliveredThisRun.add(m.id);
        if (state) {
            seen = markSeen(seen, delivered, idOf, (m) => m.createdAt, MAX_SINCE_HOURS / 24 + 5);
            await state.setValue(key, seen);
        }
        const notes: string[] = [];
        if (truncated) notes.push(`More than 1,000 matches in the window; only the newest 1,000 per type were checked. Use a shorter look-back or a more specific phrase.`);
        if (pushed < fresh.length) notes.push(`${fresh.length - pushed} mentions held back by the max charge limit; they will be returned next run.`);
        return { target: keyword, status: 'ok', results: pushed, message: notes.join(' ') || undefined };
    },
});

await finish(summaries, charger, onlyNew ? 'new mentions' : 'mentions', { sinceHours, searchIn, onlyNew });
