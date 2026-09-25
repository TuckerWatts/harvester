// __ACTOR_TITLE__
// TODO: replace the example handler with the Actor's real work. Keep the shape:
// validate input -> runTargets(handle) -> finish(). Charge only through `charger.push`.
import { Actor, log } from 'apify';
import { Charger } from './lib/charge.js';
import { TargetError } from './lib/errors.js';
import { PoliteClient } from './lib/http.js';
import { finish, runTargets } from './lib/runner.js';

export interface Input {
    urls: string[];
}

// PPE event names must match the Actor's pricing in the Apify Console.
const RESULT_EVENT = 'result';
const MAX_TARGETS = 100;

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? ({ urls: [] } as Input);
const targets = [...new Set((input.urls ?? []).map((s) => s.trim()).filter(Boolean))];
if (targets.length === 0) await Actor.fail('Input "urls" is empty. Add at least one URL.');
if (targets.length > MAX_TARGETS) await Actor.fail(`Too many inputs (${targets.length}). The limit is ${MAX_TARGETS} per run; split them across runs.`);

const http = new PoliteClient({
    userAgent: 'Mozilla/5.0 (compatible; __ROBOTS_TOKEN__/0.1; +https://apify.com/__APIFY_USERNAME__/__ACTOR_NAME__)',
    robotsToken: '__ROBOTS_TOKEN__',
    log: (m) => log.info(m),
});
const charger = new Charger(RESULT_EVENT);

const summaries = await runTargets(targets, {
    charger,
    handle: async (url) => {
        if (!/^https?:\/\//.test(url)) throw new TargetError('invalid_input', `"${url}" is not an http(s) URL.`);
        const data = await http.getJson<unknown>(url);
        const pushed = await charger.push([{ type: 'result', url, data, scrapedAt: new Date().toISOString() }]);
        return { target: url, status: 'ok', results: pushed };
    },
});

await finish(summaries, charger, 'results');
