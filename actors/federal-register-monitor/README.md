# Federal Register Monitor — New US Rules, Notices & Orders

Get every new US federal rule, proposed rule, notice and executive order from the official Federal Register API as clean JSON, filtered by keyword, agency and document type, with comment deadlines, effective dates, docket IDs and RINs. Schedule it and each run returns **only documents you haven't seen yet**.

- **Official source, no scraping.** Reads the Federal Register API v1 (the API the Office of the Federal Register publishes for developers). No browser, no proxies, no login, no API key.
- **Alerts, not dumps.** On a daily or weekly schedule you get only newly published documents, and pay only for those. A quiet day costs just the run start.
- **Fields compliance teams actually use.** Comment close date, effective date, docket IDs, Regulation Identifier Numbers (RIN), CFR parts affected, EO 12866 significance, executive order number, and links to the HTML page, the official govinfo PDF and the regulations.gov comment form.
- **Never crashes on a bad input.** Unknown agencies (with "did you mean" suggestions), rejected queries and API outages come back as free `error` rows that say what happened.

## What you can do with it

- Get a daily alert of every new EPA, SEC, FDA, FTC or OSHA rule and proposed rule, with the comment deadline.
- Track new regulations, notices and executive orders that mention "artificial intelligence", "PFAS", "tariff" or your product category.
- Watch significant (EO 12866) rulemakings across all agencies for a policy or lobbying team.
- Feed new federal documents to Slack, a ticketing system, a compliance calendar, or an AI agent that summarizes them.

## Input

All fields are optional. With no keywords and no agencies, you get every document published in the window (about 100–150 per business day).

| Field | Description |
|---|---|
| `keywords` | Full-text search terms, up to 20. Each keyword runs as its own search; results are merged, and each document lists the keywords it matched in `matchedKeywords`. Inside one keyword, Federal Register search syntax works: words are ANDed, `"exact phrase"`, `a \| b` for OR, `-word` to exclude. |
| `agencies` | Only documents from any of these agencies, up to 50. Use the slug from the agency's page URL on [federalregister.gov/agencies](https://www.federalregister.gov/agencies), e.g. `environmental-protection-agency` from `federalregister.gov/agencies/environmental-protection-agency`. Exact full names (`Food and Drug Administration`) and short names (`EPA`, `SEC`, `FDA`, `IRS`) also work. |
| `documentTypes` | Any of `RULE` (final rules), `PRORULE` (proposed rules), `NOTICE`, `PRESDOCU` (presidential documents: executive orders, proclamations, memoranda). Empty = all four. |
| `significantOnly` | Only rules deemed significant under Executive Order 12866. Default `false`. |
| `lookbackDays` | Publication-date window in days, 1–365. Default `7`. |
| `onlyNew` | Skip documents a previous run with the same keywords, agencies, types and significance setting already returned. Default `true`. |
| `maxItems` | Stop after this many documents per run, newest first. Default `1000`. |

```json
{
  "keywords": ["PFAS", "\"artificial intelligence\""],
  "agencies": ["environmental-protection-agency", "SEC"],
  "documentTypes": ["RULE", "PRORULE"],
  "lookbackDays": 7
}
```

**Monitoring:** schedule this input daily (or weekly with `lookbackDays` ≥ 8). The first run returns the last 7 days; each later run returns only what's new. The Federal Register publishes once per business day, around 6 a.m. Eastern; a daily schedule after that time is enough. Keep `lookbackDays` at 7 so weekends and federal holidays never leave gaps.
**One-off search:** set `onlyNew` to `false` and `lookbackDays` to the window you want.

## Output

One row per document, newest first:

```json
{
  "type": "document",
  "documentNumber": "2026-20468",
  "title": "Initial Air Quality Designations for the 2024 Revised Primary Annual Fine Particle (PM2.5) National Ambient Air Quality Standards (NAAQS)",
  "documentType": "Proposed Rule",
  "subtype": null,
  "action": "Notice of availability; opportunity for public comment.",
  "abstract": "The U.S. Environmental Protection Agency (EPA) is providing notice of the Agency's intended approach for area designations for the 2024 primary annual fine particulate matter (PM2.5) National Ambient Air Quality Standard (NAAQS) ...",
  "agencies": [{ "name": "Environmental Protection Agency", "slug": "environmental-protection-agency" }],
  "publicationDate": "2026-10-06",
  "effectiveOn": null,
  "commentsCloseOn": "2026-11-05",
  "signingDate": null,
  "dates": "Comments must be received on or before November 5, 2026.",
  "docketIds": ["EPA-HQ-OAR-2024-0078", "FRL-11650-03-OAR"],
  "regulationIdNumbers": ["2060-AW33"],
  "significant": false,
  "cfrReferences": ["40 CFR 81"],
  "citation": "91 FR 63516",
  "executiveOrderNumber": null,
  "topics": [],
  "matchedKeywords": [],
  "htmlUrl": "https://www.federalregister.gov/documents/2026/10/06/2026-20468/initial-air-quality-designations-for-the-2024-revised-primary-annual-fine-particle-pm25-national",
  "pdfUrl": "https://www.govinfo.gov/content/pkg/FR-2026-10-06/pdf/2026-20468.pdf",
  "commentUrl": "http://www.regulations.gov/commenton/EPA-HQ-OAR-2024-0078-0003"
}
```

- `documentType` is `Rule`, `Proposed Rule`, `Notice` or `Presidential Document`; `subtype` names the presidential document kind (`Executive Order`, `Proclamation`, `Memorandum`, ...), otherwise `null`.
- Dates are `YYYY-MM-DD`. `effectiveOn`, `commentsCloseOn` and `signingDate` are `null` when the document doesn't set one; `dates` is the document's own DATES text (plain text) and can hold details the structured fields don't.
- `significant` is `true`/`false` for rules the agency has flagged under EO 12866, and `null` when not stated (always `null` for notices and presidential documents).
- `regulationIdNumbers` are RINs, which link a rule to the Unified Agenda. `cfrReferences` are the Code of Federal Regulations parts affected, as `"<title> CFR <part>"`.
- `matchedKeywords` is empty when you searched by filters only.
- Documents are public government records about agencies and rulemakings. No personal data is collected.

### Errors: free rows

```json
{ "type": "error", "target": "environmental protection", "reason": "invalid_input", "message": "Unknown agency \"environmental protection\". Did you mean: environmental-protection-agency?" }
```

`reason` is one of `invalid_input`, `blocked`, `rate_limited`, `unavailable`, `network_error`. If every agency you listed is unknown, the run stops instead of falling back to all agencies. A per-keyword run summary (window, resolved agency slugs, counts) is saved to the `OUTPUT` record of the run's key-value store.

## Pricing

Pay per event: **$0.002 per document**, plus **$0.002 per run start**. `error` rows are free, and with `onlyNew` you never pay twice for the same document.

Set a **maximum charge per run** to cap spending. When the run reaches it, it stops cleanly and says so; documents that didn't fit are returned on the next run (while still inside the look-back window).

## Limits

- The Federal Register API returns at most 10,000 documents per query. If a keyword (or the filters alone) matches more in the window, only the newest 10,000 are checked and the run summary says so. Narrow the keyword or agencies, or shorten `lookbackDays`.
- **Free Apify plan:** works the same, with no extra limits from this Actor; runs are billed against your plan's monthly credit, so set a max charge per run if you want a hard cap.
- Up to 20 keywords, 50 agencies and a 365-day look-back per run.
- Full-text search covers the document text as indexed by FederalRegister.gov; results match what the site's own search returns.
- The Actor calls only the official API, about one request per second. It never tries to get around a block; if FederalRegister.gov refuses access, the run reports `blocked`.
- FederalRegister.gov is not the official legal edition of the Federal Register. For legal research, use the official PDF (`pdfUrl`, on govinfo.gov).
- Public government data only; no personal data.

## Use with AI agents

The input and output are flat and predictable. The `type` field on every row tells documents and errors apart, and every error has a fixed `reason` code. An agent can call this Actor with just `agencies` or `keywords`, and filter on `documentType`, `significant` or `commentsCloseOn`.

---

Data from the Federal Register API (federalregister.gov), published by the Office of the Federal Register (NARA) and the Government Publishing Office. This Actor is not affiliated with or endorsed by them.
