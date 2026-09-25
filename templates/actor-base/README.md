# __ACTOR_TITLE__

TODO: one sentence. What it returns, from where, and the one thing that makes it better than the alternatives.

- **TODO: edge #1.** e.g. "Official API, no browser, no proxies, no login."
- **TODO: edge #2.** e.g. "Change alerts, not just dumps."
- **Never crashes on a bad input.** Inputs that can't be read come back as free `error` rows that say what happened.

## What you can do with it

- TODO: 3–4 concrete jobs a buyer or an AI agent would search for, in their words.

## Input

| Field | Required | Description |
|---|---|---|
| `urls` | yes | TODO. Up to 100 per run. |

```json
{
  "urls": ["https://example.com"]
}
```

## Output

One row per result:

```json
{
  "type": "result",
  "url": "https://example.com",
  "scrapedAt": "2026-01-01T00:00:00.000Z"
}
```

TODO: explain units, nulls, and any field that could surprise someone.

### Errors: free rows

```json
{ "type": "error", "target": "https://example.com/x", "reason": "not_found", "message": "Not found: https://example.com/x" }
```

`reason` is one of `invalid_input`, `not_found`, `robots_disallowed`, `blocked`, `rate_limited`, `network_error`. A run summary is saved to the `OUTPUT` record of the run's key-value store.

## Pricing

Pay per event: TODO `$X per 1,000 results`, plus a small start fee per run. `error` rows are free.

Set a **maximum charge per run** to cap spending. When the run reaches it, it stops cleanly, keeps everything already delivered, and says so in the status message.

## Limits

- Public data only. TODO: what can't be read and why.
- Up to 100 inputs per run.
- TODO: request rate, e.g. "about one request per second per site, honoring `Retry-After`". It never tries to get around a block; a site that refuses access is reported as `blocked`.

## Use with AI agents

The input and output are flat and predictable. The `type` field on every row tells results and errors apart, and every error has a fixed `reason` code. An agent can call this Actor with just `urls`.
