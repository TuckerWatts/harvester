import { describe, expect, it } from 'vitest';
import { markSeen, seenKey, unseen } from '../src/lib/seen.js';

const id = (x: { id: string }) => x.id;
const date = (x: { date: string }) => x.date;

describe('seen', () => {
    it('filters out items already delivered', () => {
        expect(unseen([{ id: 'a' }, { id: 'b' }], { a: '2026-09-20' }, id)).toEqual([{ id: 'b' }]);
    });

    it('adds delivered items and prunes ones older than keepDays', () => {
        const now = new Date('2026-09-25T00:00:00Z');
        const next = markSeen({ old: '2026-08-01T00:00:00Z', keep: '2026-09-20T00:00:00Z' }, [{ id: 'n', date: '2026-09-24T00:00:00Z' }], id, date, 30, now);
        expect(next).toEqual({ keep: '2026-09-20T00:00:00Z', n: '2026-09-24T00:00:00Z' });
    });

    it('derives a stable key from settings', () => {
        expect(seenKey({ a: 1 })).toBe(seenKey({ a: 1 }));
        expect(seenKey({ a: 1 })).not.toBe(seenKey({ a: 2 }));
        expect(seenKey({ a: 1 })).toMatch(/^seen-[0-9a-f]{24}$/);
    });
});
