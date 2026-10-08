# Product Recalls Monitor — New US CPSC & FDA Recalls

Get every new US product recall from the official CPSC (consumer products) and FDA (food, drugs, medical devices) data feeds as one clean JSON row per recall, filtered by the brands, products or hazards you care about. Schedule it daily and each run returns **only recalls you haven't seen yet**.

- **Official sources, no scraping.** Reads the CPSC Recalls API and openFDA enforcement reports directly. No browser, no proxies, no login.
- **Four agencies' feeds, one shape.** CPSC and FDA food, drug and device recalls come back with the same fields: firm, product, hazard, class, distribution, quantity, remedy and a link to the official record.
- **Alerts, not dumps.** On a schedule you get only new recalls, and pay only for those. A quiet day costs just the run start.
- **Never crashes on an outage.** If a source is down or rate-limited, you get a free `error` row for that source and the other sources still deliver.

## What you can do with it

- Amazon, Shopify and eBay sellers: get alerted when a product you sell or a supplier you buy from is recalled (e.g. keywords `"hand warmer"`, `"water beads"`, `"lithium-ion"`).
- Retailers, importers and distributors: watch your vendors' names across CPSC and FDA recalls.
- Food, supplement and pharmacy compliance teams: track new Class I recalls for `"Listeria"`, `"Salmonella"`, `"undeclared"` allergens or a brand name.
- Feed new recalls to Slack, a ticketing system, or an AI agent that checks them against your catalog.

## Input

Every field is optional; an empty input returns all recalls from the last 30 days.

| Field | Description |
|---|---|
| `sources` | Any of `cpsc`, `fda-food`, `fda-drug`, `fda-device`. Default: all four. |
| `keywords` | Brands, companies, products or hazards. Case-insensitive; a recall is returned when **any** keyword appears in its title, product description, firm, brand, product type, lot/model info or hazard. Empty = every recall. Up to 100. |
| `lookbackDays` | Window in days, 1–365. Default `30`. FDA publishes enforcement reports weekly, so use 7 or more. |
| `onlyNew` | Skip recalls a previous run with the same sources and keywords already returned. Default `true`. |
| `maxItems` | Stop after this many recalls per run, newest first. Default `1000`. With `onlyNew`, the rest come next run. |
| `openFdaApiKey` | Your own free [openFDA API key](https://open.fda.gov/apis/authentication/) (stored as a secret). Rarely needed; see Limits. |

```json
{
  "sources": ["cpsc", "fda-food"],
  "keywords": ["hand warmer", "lithium-ion", "Listeria", "Kobayashi"],
  "lookbackDays": 14
}
```

**Monitoring:** schedule this input daily. The first run returns the last 14 days; each later run returns only what's new.
**One-off search:** set `onlyNew` to `false` and `lookbackDays` to the window you want (up to a year).

## Output

One row per recall, newest first:

```json
{
  "type": "recall",
  "source": "cpsc",
  "agency": "CPSC",
  "recallId": "27011",
  "date": "2026-10-01",
  "title": "Kobayashi Recalls Rechargeable Hand Warmers Due to Risk of Serious Injury from Fire and Burn Hazards",
  "productDescription": "This recall involves Kobayashi’s HotHands-branded rechargeable hand warmers. ...",
  "productTypes": ["Electric Blankets/Warmers"],
  "firms": ["Kobayashi Consumer Products, LLC, of Dalton, Georgia"],
  "brands": [],
  "hazard": "The lithium-ion battery and electrical components in the recalled hand warmers can overheat and ignite, posing a risk of serious injury from fire and burn hazards.",
  "classification": null,
  "status": null,
  "distribution": "Bass Pro Shops, Meijer, Target and The Home Depot and other stores nationwide and online, including Amazon.com from July 2025 through August 2026 for between $30 and $40.",
  "quantity": "About 77,000 (In addition, about 72 were sold in Canada)",
  "remedy": "Consumers should stop using the recalled hand warmers immediately and contact Kobayashi for a full refund. ...",
  "remedyOptions": ["Refund"],
  "injuries": "None",
  "manufacturedIn": ["China"],
  "codeInfo": null,
  "upcs": [],
  "ndcs": [],
  "firmLocation": null,
  "voluntaryMandated": null,
  "recallInitiationDate": null,
  "images": ["https://www.cpsc.gov/s3fs-public/Kobayashi1.png?VersionId=..."],
  "relatedNotices": ["https://recalls-rappels.canada.ca/en/alert-recall/hothands-rechargeable-hand-warmers-recalled-due-burn-hazard"],
  "url": "https://www.cpsc.gov/Recalls/2027/Kobayashi-Recalls-Rechargeable-Hand-Warmers-Due-to-Risk-of-Serious-Injury-from-Fire-and-Burn-Hazards",
  "matchedKeywords": ["lithium-ion"]
}
```

An FDA row has the same fields:

```json
{
  "type": "recall",
  "source": "fda-food",
  "agency": "FDA",
  "recallId": "H-1395-2026",
  "date": "2026-09-30",
  "title": "Class I food recall by WFM Purchasing, LP: Undeclared Egg Allergen",
  "productDescription": "Fromagerie Coop de Mean Cabricharme and Belgium Cabricharme ...",
  "productTypes": ["Food"],
  "firms": ["WFM Purchasing, LP"],
  "brands": [],
  "hazard": "Undeclared Egg Allergen",
  "classification": "Class I",
  "status": "Ongoing",
  "distribution": "CA, AZ, NJ, MA, RI, CT, NY",
  "quantity": "21 Wheels",
  "remedy": null,
  "codeInfo": "Shelf life: 30 days, all dates through and including 10/7/2026",
  "firmLocation": "Austin, TX, United States",
  "voluntaryMandated": "Voluntary: Firm initiated",
  "recallInitiationDate": "2026-09-08",
  "url": "https://api.fda.gov/food/enforcement.json?search=recall_number:%22H-1395-2026%22",
  "matchedKeywords": []
}
```

- `date` is the CPSC recall announcement date, or the FDA enforcement report date (when FDA published the recall in its weekly report; `recallInitiationDate` is when the firm started it). `YYYY-MM-DD`.
- `recallId` is the CPSC recall number or the FDA recall number (`F-`/`H-` food, `D-` drug, `Z-` device). It is unique within a `source`.
- `classification` (FDA only): `Class I` = reasonable probability of serious harm or death, `Class II` = temporary or reversible harm, `Class III` = unlikely to cause harm. `null` for CPSC, which doesn't classify.
- `status` (FDA only): `Ongoing`, `Completed` or `Terminated`.
- `hazard` is CPSC's hazard description or FDA's reason for recall. `remedy`, `remedyOptions`, `injuries`, `manufacturedIn` and `images` are CPSC only; `codeInfo` (lot numbers, expiry dates, model numbers), `brands`, `ndcs`, `firmLocation` and `voluntaryMandated` are mostly FDA.
- `url` is the official CPSC recall page. FDA has no stable web page per recall, so for FDA rows it links to that recall's official openFDA record.
- Fields with no value are `null` or `[]`, never missing. Consumer-contact blocks (names, phone numbers) are left out; company names are kept.

### Errors: free rows

```json
{ "type": "error", "target": "fda-food", "reason": "rate_limited", "message": "openFDA rate limit reached (HTTP 429). Without an API key openFDA allows 1,000 requests per day per IP address, ..." }
```

`reason` is one of `rate_limited`, `invalid_api_key`, `unavailable`, `blocked`, `network_error`. A per-source run summary (recalls in the window, matches, deliveries) is saved to the `OUTPUT` record of the run's key-value store.

## Pricing

Pay per event: **$0.003 per recall**, plus $0.002 per run start. `error` rows are free, and with `onlyNew` you never pay twice for the same recall.

Set a **maximum charge per run** to cap spending. When the run reaches it, it stops cleanly and says so. Recalls that didn't fit are returned on the next run.

## Limits

- **US recalls only:** CPSC and FDA. Not covered: NHTSA vehicle recalls, USDA FSIS meat and poultry recalls, and non-US agencies (CPSC rows link to a matching Health Canada notice in `relatedNotices` when there is one).
- **FDA data lags.** openFDA updates enforcement reports weekly, so an FDA recall usually appears a week or more after the firm's press release. CPSC recalls appear on the day they're announced.
- **openFDA daily quota.** Without a key, openFDA allows 1,000 requests per day per IP address, and Apify's IPs are shared with other users. A normal run makes 1–4 FDA requests per source (one per 1,000 recalls in the window), so this rarely matters; if you hit it, you get a free `rate_limited` error row for the FDA sources and CPSC still delivers. Add your own free openFDA API key to get 120,000 requests per day.
- Look-back up to 365 days. For very large windows, at most the newest 26,000 FDA recalls per source are checked.
- **Free plan:** works the same on Apify's free plan; runs are paid from your monthly free platform credit at the prices above. Use `maxItems` or a maximum charge per run to stay within it.
- Keyword matching is plain text (no stemming): `"warmer"` matches "hand warmers", but `"warmers"` doesn't match "warmer".
- Public government data only; no personal data. It never tries to get around a rate limit.

## Use with AI agents

The input and output are flat and predictable. The `type` field on every row tells recalls and errors apart, and every error has a fixed `reason` code. An agent can call this Actor with just `keywords` (e.g. a brand name) and filter on `source`, `classification` or `date`.

---

Data from the U.S. Consumer Product Safety Commission and the U.S. Food and Drug Administration ([open.fda.gov](https://open.fda.gov)). This Actor is not endorsed by CPSC or FDA. Do not rely on openFDA to make decisions regarding medical care.
