import { describe, expect, it } from 'vitest';
import { diffLines } from '../src/diff.js';

function lcs(a: string[], b: string[]): number {
    const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
    for (let i = 1; i <= a.length; i++)
        for (let j = 1; j <= b.length; j++) dp[i]![j] = a[i - 1] === b[j - 1] ? dp[i - 1]![j - 1]! + 1 : Math.max(dp[i - 1]![j]!, dp[i]![j - 1]!);
    return dp[a.length]![b.length]!;
}

describe('diffLines', () => {
    it('returns nothing for identical input', () => {
        expect(diffLines(['a', 'b'], ['a', 'b'])).toEqual({ added: [], removed: [], changedChars: 0, approximate: false });
    });

    it('finds a replaced line, an insertion and a deletion, in order', () => {
        const d = diffLines(['title', 'Starter', '$19', 'Email', 'Team', '$49', 'SSO'], ['title', 'Starter', '$19', 'Team', '$59', 'SSO', 'Audit log']);
        expect(d.added).toEqual(['$59', 'Audit log']);
        expect(d.removed).toEqual(['Email', '$49']);
        expect(d.changedChars).toBe('$59Audit logEmail$49'.length);
        expect(d.approximate).toBe(false);
    });

    it('handles empty sides', () => {
        expect(diffLines([], ['x', 'y']).added).toEqual(['x', 'y']);
        expect(diffLines(['x'], []).removed).toEqual(['x']);
    });

    it('is minimal (matches LCS) on random inputs', () => {
        let seed = 42;
        const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
        for (let t = 0; t < 200; t++) {
            const a = Array.from({ length: Math.floor(rnd() * 15) }, () => 'abcde'[Math.floor(rnd() * 5)]!);
            const b = Array.from({ length: Math.floor(rnd() * 15) }, () => 'abcde'[Math.floor(rnd() * 5)]!);
            const d = diffLines(a, b);
            const common = lcs(a, b);
            expect(d.added.length).toBe(b.length - common);
            expect(d.removed.length).toBe(a.length - common);
        }
    });

    it('falls back to an approximate multiset diff past the edit cap', () => {
        const a = Array.from({ length: 100 }, (_, i) => `old ${i}`);
        const b = Array.from({ length: 100 }, (_, i) => `new ${i}`);
        const d = diffLines(a, b, 10);
        expect(d.approximate).toBe(true);
        expect(d.added).toHaveLength(100);
        expect(d.removed).toHaveLength(100);
    });

    it('stays fast on large pages with a small edit', () => {
        const a = Array.from({ length: 20_000 }, (_, i) => `line ${i}`);
        const b = [...a];
        b[10_000] = 'changed';
        const t0 = Date.now();
        const d = diffLines(a, b);
        expect(Date.now() - t0).toBeLessThan(500);
        expect(d.added).toEqual(['changed']);
        expect(d.removed).toEqual(['line 10000']);
    });
});
