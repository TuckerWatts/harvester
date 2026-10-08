import { describe, expect, it } from 'vitest';
import { Charger } from '../src/lib/charge.js';

function fakeBudget(room: number) {
    const pushed: object[] = [];
    const charger = new Charger('result', {
        room: () => room - pushed.length,
        push: async (items) => void pushed.push(...items),
    });
    return { charger, pushed };
}

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ i }));

describe('Charger', () => {
    it('pushes everything when the budget allows', async () => {
        const { charger, pushed } = fakeBudget(10);
        expect(await charger.push(rows(4))).toBe(4);
        expect(pushed).toHaveLength(4);
        expect(charger.exhausted).toBe(false);
    });

    it('pushes only what fits, then marks the run exhausted', async () => {
        const { charger, pushed } = fakeBudget(5);
        expect(await charger.push(rows(3))).toBe(3);
        expect(await charger.push(rows(3))).toBe(2);
        expect(pushed).toHaveLength(5);
        expect(charger.exhausted).toBe(true);
        expect(charger.delivered).toBe(5);
        expect(await charger.push(rows(1))).toBe(0);
    });

    it('treats an exactly-spent budget as exhausted only once more rows are refused', async () => {
        const { charger } = fakeBudget(2);
        await charger.push(rows(2));
        expect(charger.exhausted).toBe(false);
        await charger.push(rows(1));
        expect(charger.exhausted).toBe(true);
    });
});
