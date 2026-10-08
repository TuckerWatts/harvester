// Line diff (Myers' O(ND) algorithm) with a cap on edit distance so huge rewrites stay fast.
// Past the cap it falls back to a multiset comparison (which lines appeared / disappeared, order ignored).

export interface LineDiff {
    added: string[];
    removed: string[];
    /** Characters in all added and removed lines. */
    changedChars: number;
    /** True when the edit-distance cap was hit and the multiset fallback was used. */
    approximate: boolean;
}

export function diffLines(a: string[], b: string[], maxEdits = 2000): LineDiff {
    // Common prefix and suffix are unchanged; trimming them keeps the core small for typical edits.
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA--;
        endB--;
    }
    const x = a.slice(start, endA);
    const y = b.slice(start, endB);
    const res = myers(x, y, maxEdits) ?? { ...multiset(x, y), approximate: true };
    const changedChars = [...res.added, ...res.removed].reduce((n, l) => n + l.length, 0);
    return { ...res, changedChars };
}

function myers(a: string[], b: string[], maxD: number): { added: string[]; removed: string[]; approximate: false } | null {
    const n = a.length;
    const m = b.length;
    if (n === 0 || m === 0) return { added: [...b], removed: [...a], approximate: false };
    const limit = Math.min(n + m, maxD);
    const off = limit + 1;
    const v = new Int32Array(2 * limit + 3);
    const trace: Int32Array[] = [];
    let found = -1;
    outer: for (let d = 0; d <= limit; d++) {
        for (let k = -d; k <= d; k += 2) {
            let px: number;
            if (k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!)) px = v[off + k + 1]!;
            else px = v[off + k - 1]! + 1;
            let py = px - k;
            while (px < n && py < m && a[px] === b[py]) {
                px++;
                py++;
            }
            v[off + k] = px;
            if (px >= n && py >= m) {
                trace.push(v.slice(off - d, off + d + 1));
                found = d;
                break outer;
            }
        }
        trace.push(v.slice(off - d, off + d + 1));
    }
    if (found < 0) return null;

    const added: string[] = [];
    const removed: string[] = [];
    let x = n;
    let y = m;
    for (let d = found; d > 0; d--) {
        const prev = trace[d - 1]!; // index k + (d - 1)
        const at = (k: number) => prev[k + d - 1]!;
        const k = x - y;
        const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
        const prevK = down ? k + 1 : k - 1;
        const prevX = at(prevK);
        const prevY = prevX - prevK;
        while (x > prevX && y > prevY) {
            x--;
            y--;
        }
        if (down) added.push(b[prevY]!);
        else removed.push(a[prevX]!);
        x = prevX;
        y = prevY;
    }
    added.reverse();
    removed.reverse();
    return { added, removed, approximate: false };
}

function multiset(a: string[], b: string[]): { added: string[]; removed: string[] } {
    const counts = new Map<string, number>();
    for (const l of a) counts.set(l, (counts.get(l) ?? 0) + 1);
    const added: string[] = [];
    for (const l of b) {
        const c = counts.get(l) ?? 0;
        if (c > 0) counts.set(l, c - 1);
        else added.push(l);
    }
    const removed: string[] = [];
    for (const l of a) {
        const c = counts.get(l) ?? 0;
        if (c > 0) {
            removed.push(l);
            counts.set(l, c - 1);
        }
    }
    return { added, removed };
}
