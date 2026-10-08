// What a monitor has already delivered, so scheduled runs return (and charge for) only new items.
// Stored as id -> ISO date in a named key-value store; entries older than `keepDays` are pruned on save.
// Save only what was actually pushed, so items held back by the max charge come back next run.

import { createHash } from 'node:crypto';

export type Seen = Record<string, string>;

/** Stable storage key for a monitor's settings, e.g. seenKey({ keywords, searchIn }). */
export function seenKey(scope: unknown): string {
    return `seen-${createHash('sha256').update(JSON.stringify(scope)).digest('hex').slice(0, 24)}`;
}

export function unseen<T>(items: T[], seen: Seen, idOf: (item: T) => string): T[] {
    return items.filter((item) => !(idOf(item) in seen));
}

export function markSeen<T>(seen: Seen, items: T[], idOf: (item: T) => string, dateOf: (item: T) => string, keepDays: number, now = new Date()): Seen {
    const cutoff = new Date(now.getTime() - keepDays * 864e5).toISOString();
    const out: Seen = {};
    for (const [id, date] of Object.entries(seen)) if (date >= cutoff) out[id] = date;
    for (const item of items) out[idOf(item)] = dateOf(item);
    return out;
}
