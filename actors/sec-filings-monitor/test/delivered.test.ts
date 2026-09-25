import { describe, expect, it } from 'vitest';
import { addDays, markDelivered, unseen } from '../src/delivered.js';

describe('delivered', () => {
    const f = (acc: string, date = '2026-09-20') => ({ accessionNumber: acc, filingDate: date });

    it('returns only filings not delivered before', () => {
        expect(unseen([f('a'), f('b')], { a: '2026-09-20' }).map((x) => x.accessionNumber)).toEqual(['b']);
    });

    it('records new deliveries and prunes entries past the retention window', () => {
        const next = markDelivered({ old: '2025-01-01', keep: '2026-09-01' }, [f('new')], '2026-09-25');
        expect(next).toEqual({ keep: '2026-09-01', new: '2026-09-20' });
    });

    it('does date math in UTC', () => {
        expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
        expect(addDays('2026-09-25T23:59:00Z', 7)).toBe('2026-10-02');
    });
});
