# Plausible-style dashboard — data manifest

Drawn on live dimka.com data from the Metrona MCP (2026-11-04, updated 14:00 UTC): 11 daily rows
(Oct 25 – Nov 4; Oct 25 starts at 10:57, Nov 4 is today and incomplete), top 10 pages, top 10
referrers, 15,700 pageviews / 6,086 visitors over the logged period. The other two sites in the grid
are `packages/cli/demo-data/example-com.yaml` and `blog-example.yaml`, labeled "demo" in the mock.

| Element | Variants | Field | Class | Count |
| --- | --- | --- | --- | --- |
| Site domain, name | all | `metadata.domain` | ✅ Real | 1/1 live site |
| Favicon | all | none: fetched from `icons.duckduckgo.com` in the mock, monogram on failure | ❌ Aspirational | 0 stored; real build should fetch once at generate time (privacy) |
| Sites: visitors yesterday + change vs day before | A, B, C, D | last complete row of `time_series.daily` vs the one before | ✅ Real | needs ≥2 complete days; dimka.com has 10 |
| Sites: "today so far" | A | last row of `time_series.daily` when it's today | ✅ Real | live |
| Sites: 14-day sparkline | all | `time_series.daily[].unique_visitors` | ⚠️ Sometimes | dimka.com has 11 of 14 days |
| Pageviews, last 7 complete days | A, B, C, D | sum of `daily[].pageviews` | ✅ Real | 7/7 days |
| Visitors / day | A, B, C, D | mean of `daily[].unique_visitors` | ✅ Real | 7/7 days; can't be summed into "visitors this week" |
| Pages / visitor | A, B, C, D | Σ pageviews ÷ Σ daily visitors | ✅ Real (derived) | approximation: a person counted on two days counts twice |
| Change vs the 7 days before | A, B, C, D | per-day averages, prior week | ⚠️ Sometimes | prior week has 3/7 days logged (Oct 25–27), Oct 25 partial |
| Chart: current line, dashed today | all | `daily[]` Oct 28 – Nov 4 | ✅ Real | 8/8 points |
| Chart: same weekday a week before (dotted / solid in C) | all | `daily[]` shifted 7 days | ⚠️ Sometimes | 4/8 points exist |
| Chart tooltip | all | same rows | ✅ Real | — |
| Visitors over the logged period | A | `summary.unique_visitors` | ✅ Real | 6,086 |
| C's sentence ("down 59% … the spike passing") | C | derived from `daily[]`; explaining *why* (the spike) is new logic | ❌ Aspirational | direction + % are real; the "why" clause isn't built |
| C's "full comparison starts Nov 9" | C | derived: first complete day + 14 | ✅ Real (derived) | — |
| Top pages, bar-backed | all | `top_pages[]` | ✅ Real | 10/10; `/contact` and `/contact/` show separately (trailing-slash merge missing) |
| Sources, bar-backed, with favicons | all | `referrers.by_domain[]` | ✅ Real | 10 rows; total referral visits 750 |
| Channels: Search / Social / Other sites | all | derived from `by_domain[]` with the site-view domain lists | ⚠️ Sometimes | mock classifies only the top 10; other 121 visits counted as "other sites". Plurk falls into "other" (not in SOCIAL list) |
| Channels: Direct | all | `summary.direct_traffic` = entries − referrals | ❌ Aspirational | today's number counts clicks between your own pages as direct. Needs the parser to count only empty-referrer pageviews (or entry pageviews) |
| Share % column | D | value ÷ period total | ✅ Real | — |
| Pages and sources for the chosen 7 days | A (implied by period pill) | none: lists exist only for the whole logged period | ❌ Aspirational | 0 — labeled "over all 11 days" in every variant |

## Gaps to decide at implementation

- **Direct traffic** is the one that would mislead: fix the parser count before showing a Direct row,
  or leave the row out.
- **Lists vs period:** keep the "over all N days of logs" label, or store pages and referrers per day
  (the Tier 2 data change that makes a real date picker possible).
- **Favicons:** fetch and cache at generate time instead of loading from a third party in the viewer's
  browser.
- **Trailing-slash duplicates** (`/contact` vs `/contact/`, `/blog` vs `/blog/`) — small parser
  normalization, independent of the design.
