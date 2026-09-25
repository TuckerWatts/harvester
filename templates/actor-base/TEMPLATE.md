# actor-base

Starting point for every Actor in `actors/`. Extracted from `actors/shopify-store-monitor`.

## New Actor

```sh
templates/actor-base/new-actor.sh sec-filings-monitor "SEC Filings Monitor — New EDGAR Filings for Your Watchlist"
cd actors/sec-filings-monitor && npm install && npm test
```

Then work through every `TODO` (`grep -rn TODO actors/<name>`).

## What's in the box

| File | What it does |
|---|---|
| `src/lib/http.ts` | `PoliteClient`: per-origin rate limit, retries with `Retry-After`, timeout, robots.txt, and HTTP failures mapped to `TargetError` reasons. |
| `src/lib/charge.ts` | `Charger`: pushes rows one PPE event each, never past the user's max charge; sets `exhausted` so the run stops cleanly. |
| `src/lib/runner.ts` | `runTargets`: bounded concurrency, free `error` rows for `TargetError`s, status messages. `finish`: writes `OUTPUT` and the final status line. |
| `src/lib/seen.ts` | Delivered-item memory for monitors: `unseen` filters, `markSeen` records what was pushed and prunes old entries, `seenKey` scopes it to the run's settings. |
| `src/lib/errors.ts` | `TargetError` and the base reason codes. |
| `src/lib/robots.ts` | robots.txt matcher (longest match, `*` and `$`). |
| `test/` | Fixture-based unit tests for the libs, plus `smoke.test.ts` (live, `npm run smoke`). |

## Conventions

- **Narrow.** One job per Actor. If the input schema grows modes, split it.
- **Every row has `type`.** Results and free `error` rows share the dataset; agents filter on `type`.
- **Charge only through `Charger.push`.** Error rows are pushed without an event and are free.
- **Official APIs first.** For an official public API, drop `robotsToken` and follow the API's own rate rules. For websites, keep it.
- **User agent** names the Actor and links to its Store page.

## Before asking Tucker to publish

1. Terms of service read; nothing prohibits automated access or commercial reuse. Note the link in the PR.
2. robots.txt allows the paths we fetch; rate is at or below the site's published limit.
3. No personal data on individuals in the output.
4. `npm test` and `npm run smoke` pass.
5. One real run on Apify: note platform cost per 1,000 results, then propose a price (target: price ≥ 5× cost).
6. README TODOs gone; `actor.json` description is the Store snippet.
