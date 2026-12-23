# Site dashboard — data manifest

Drawn on `packages/cli/demo-data/example-com.yaml` (31 daily rows, 10 pages, 8 referrers), checked
against a live file (dimka.com on zwatch, 2026-10-26: 2 daily rows so far, 10 pages, direct and
referral totals present). Counts are from those files.

| Element | Variants | Field | Class | Count |
| --- | --- | --- | --- | --- |
| Site name and domain | all | `metadata.domain`, `metadata.site_name` | ✅ Real | 3/3 samples, live |
| Last updated | A, (all) | `metadata.generated_at` | ✅ Real | 3/3, live |
| Pageviews, visitors (the logged period) | all | `summary.total_pageviews`, `summary.unique_visitors` | ✅ Real | 3/3, live |
| Today's pageviews and visitors | A, B, D | last row of `time_series.daily` | ✅ Real | 3/3, live |
| Daily chart / sparkline | A, B | `time_series.daily[].pageviews`, `.unique_visitors` | ✅ Real | 31 rows sample; live has 2 so far (grows a row a day) |
| This week vs last week | A sentence, B "vs prior", C "Is it growing?" | derived from `time_series.daily` | ⚠️ Sometimes | needs ≥14 days: 3/3 samples, live not yet (2 days) |
| Busiest day, weekday rhythm, calendar | A, C, D | derived from `time_series.daily` | ⚠️ Sometimes | needs ≥7 days (a month for the calendar): 3/3 samples, live not yet |
| Top pages: path, pageviews, share | all | `top_pages[]` | ✅ Real | 10/10 rows |
| Top pages: visitors per page | D | `top_pages[].unique_visitors` | ✅ Real | 10/10 rows |
| Referrers: domain, visits | all | `referrers.by_domain[]` | ✅ Real | 8/8 rows |
| Came directly (no referrer) | A, C, D | `summary.direct_traffic` | ⚠️ Sometimes | live files have it; 0/3 samples (drawn as total − referral visits) |
| Pages per visitor | B, D | derived: pageviews ÷ visitors | ✅ Real | always |
| Search / social / other split | C | none: needs a built-in domain → category list | ❌ Aspirational | 0/8 referrers categorized today |
| Plain-language sentences | A | derived; new code (thresholds for "about the same", small numbers) | ❌ Aspirational | not built |
| Top pages and referrers for a chosen date range | A's "This week ▾", B's range tabs, D's Range | none: pages and referrers exist only for the whole logged period | ❌ Aspirational | 0: a range control can only change the daily-derived numbers |
| Visitors for a week or month | B's visitors change | none: daily visitors can't be added up (returning visitors count again) | ❌ Aspirational | 0 |

## What the gaps mean for the build

- **Date range** is the important one. Today a range can only filter the chart and the numbers
  derived from days; pages, referrers and visitors stay "over the logged period". Either label the
  lists that way, or have the scheduler keep pages and referrers per day (a dataset change).
- **Young sites** (like dimka.com this week) have few daily rows, so week-over-week and weekday
  answers need an empty state ("Come back next week").
- **Search / social / other** (C) needs a small domain list in the parser.

## Decisions (2026-10-27): tabs A + D

The site page gets two tabs: **Summary** (A, Morning paper) and **Report** (D, Report sheet).

| Gap | Decision |
| --- | --- |
| Date range (A "This week ▾", D "Range") | **Cut the picker; label it.** Day-based numbers use every day kept; pages, referrers and visitors say "over the last N days of logs". |
| Week vs week, busiest weekday (need 14 / 7 days) | **Designed waiting state:** show what exists so far and the date the answer starts. |
| Came directly | **Derive** when `summary.direct_traffic` is missing: total pageviews − referral visits. |
| Search / social / other | **Derive** with a built-in domain list (search, social, else other sites); shown in A's "How they found you". |
| A's sentences | **Derive** in the UI from the daily rows, with fixed thresholds (±10% = "about the same"). |
| Visitors for a week or month | **Cut:** visitors appear only for the logged period, labeled. |
| Calendar (D) | Last 5 weeks ending on the newest day; days without data stay blank. |
