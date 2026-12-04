# harvester

Small, self-running tools built on public data, plus Pricewake.

- `actors/`: Apify Actors. Each folder is its own npm package. The monitors watch CVEs, the Federal Register, SEC filings, product recalls, SAM.gov, Hacker News, Shopify stores, websites and tech stacks.
- `actors/pricewake-digest/`: the daily job behind Pricewake. It checks each subscriber's competitor Shopify stores, compares them with the last snapshot, and posts a digest to the site.
- `sites/pricewake/`: the Pricewake site and Shopify app (Cloudflare Pages Functions and Workers KV). It covers sign-up, digest pages, RSS, Stripe billing and the admin API.
- `templates/actor-base/`: the starting point for new Actors.
- `tools/gap-scan/`: ranks Apify Store niches.

## Running tests

Each package installs and tests on its own, with no network or credentials:

```sh
cd sites/pricewake && npm install && npx vitest run && npx tsc --noEmit
cd actors/pricewake-digest && npm install && npx vitest run && npx tsc --noEmit
```

Smoke tests (`npm run smoke` in an Actor) call live APIs and are skipped by default.

## License

MIT
