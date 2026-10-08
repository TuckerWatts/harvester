// Live smoke test against small, stable public pages whose robots.txt allows us.
// Run with `npm run smoke`. Skipped in the normal unit test run. tools/health runs this on a schedule.
import { describe, expect, it } from 'vitest';
import { PoliteClient } from '../src/lib/http.js';
import { fetchPage } from '../src/fetch.js';
import { checkPage, parseTarget, type Snapshot } from '../src/monitor.js';
import { Charger } from '../src/lib/charge.js';

const TARGETS = [
    { line: 'https://www.gnu.org/licenses/gpl-3.0.html', expectText: 'GNU General Public License' },
    { line: 'https://www.rfc-editor.org/rfc/rfc9110.html | h1', expectText: 'HTTP Semantics' },
];

describe.skipIf(!process.env.SMOKE)('live smoke', () => {
    const http = new PoliteClient({
        userAgent: 'Mozilla/5.0 (compatible; WebsiteChangeMonitor-smoke/0.1; +https://apify.com/harvestworks/website-change-monitor)',
        robotsToken: 'WebsiteChangeMonitor',
    });
    for (const { line, expectText } of TARGETS) {
        it(`baselines then sees no change: ${line}`, async () => {
            const store = new Map<string, Snapshot>();
            const rows: Record<string, unknown>[] = [];
            const charged: object[] = [];
            const deps = {
                fetchPage: (url: string) => fetchPage(http, url),
                getSnapshot: async (k: string) => store.get(k) ?? null,
                setSnapshot: async (k: string, v: Snapshot) => void store.set(k, v),
                charger: new Charger('change', { room: () => 100, push: async (items) => void charged.push(...items) }),
                pushFree: async (row: object) => void rows.push(row as Record<string, unknown>),
            };
            const settings = { ignore: [], minChangeChars: 10, emitUnchanged: true };
            const t = parseTarget(line);
            expect((await checkPage(t, settings, deps)).status).toBe('baseline');
            expect(rows[0]!.type).toBe('baseline');
            expect(String(rows[0]!.textPreview).toLowerCase()).toContain(expectText.toLowerCase());
            expect((await checkPage(t, settings, deps)).status).toBe('unchanged');
            expect(charged).toHaveLength(0);
        }, 60_000);
    }
});
