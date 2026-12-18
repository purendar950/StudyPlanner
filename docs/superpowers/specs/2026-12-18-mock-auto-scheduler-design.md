# Mock Auto-Scheduler — Design

**Date:** 2026-12-18
**Status:** Accepted — implemented on branch `feat/mock-auto-scheduler`
**Extends:** `docs/superpowers/specs/2026-12-18-planner-test-sync-design.md`

## 1. Intent and why

The user wants StudyPlanner to act like a real test-series planner: a student picks which
kinds of mocks to attempt (Full, Chapter-wise, Topic-wise, Sectional), says **how many per
day**, and the app **automatically places them on the calendar** up to an exam target date.
Starting a scheduled mock moves it to *In Progress*; submitting it moves to *Done* with the
real score — reusing the attempt-sync contract already specified in the planner design.

Today there is no schedule at all ("Planner" is only the product brand). The catalog already
has the mocks, but the flat lookup index loses chapter/topic depth.

## 2. What exists today (grounding)

- `getQuizLookupIndex()` (`apps/web/src/lib/catalog-server.ts:459`) → flat
  `Record<string, {id,title,exam,examName,board,kind:'full'|'sec'|'sub',qs,time,marks,cutoff?,isPaid,testUrl}>`.
  96 `full_mocks` lists; sectionals are expanded from `config.sections` (`<id>-<SECTION>` →
  `section=BACKENDNAME`); `subject_tests` gives chapter/topic tests; parts become
  `<base>-part-N` with `section=PART-N`.
- Chapter/topic identity lives in tree JSONs under `b2-seed/public/catalog/v2/` —
  `exam-ssc-sub-data.json` → `ssc-sub-cgl-2016.json` → subjects → topics → `all-topics`;
  `rrb-gc-maths-data.json` uses `unit:'topics', view:'chips'`. Mocks UI traverses these via
  `/exams/mocks?b=&exam=&p=<id1/id2>&tab=&sec=` (`MocksHubClient.tsx:481-487`).
- Deep link builder `launchTest` (`:609-653`) → `/test?id=&ak=&b=&run=&section=&interface=&mins=&view=&resume=&mode=`.
  `test/page.tsx:63` computes the real attempt id:
  `${quizId}-${section.replace(/\s+/g,'').toLowerCase()}`.
- Attempts are authoritative in Supabase `attempts` via FastAPI `/api/attempts/*`, keyed by
  `resume_state->>sessionId` for idempotency.
- The uncommitted planner design already specifies `planner_plans` (with `tests_per_day`,
  `days_of_week`, `start_date`, `target_date`), `planner_items`, `/api/planner` and a `pi=`
  sync contract — this feature extends those, not replaces them.

## 3. Goals / non-goals

**Goals**
- Configure a daily mix: a count per kind (Full / Chapter / Topic / Sectional), per exam+board.
- One action generates a dated schedule to a target date with those daily quotas.
- Reuse the canonical deep link (including `p=` paths for chapter/topic) so scheduled items open
  exactly the mock the user expects.
- Reuse attempt-linked completion (`pi` → `in_progress` → `done` + score) without change.
- Preview the distribution before committing; reschedule/catch-up afterwards.

**Non-goals**
- New test engine, new scoring, catalog edits, payments, notifications, AI generation.
- A second planner UI — the mock scheduler is a panel inside the planned `/planner` page.
- Generating brand-new mock questions from a bank (mocks are selected from existing catalog).

## 4. Approaches considered

**A. Reuse generic `tests_per_day` with the flat index only.** Fastest, but `full/sec/sub`
cannot distinguish chapter from topic, and a bare quiz id loses the `p=` path — a "Chapter-wise"
item would open a topic test or the wrong exam node. Rejected: breaks the user's four-kind ask.

**B. Client-only scheduler (localStorage).** No backend changes, but no cross-device schedule
and no attempt linkage. Rejected: conflicts with the approved planner design.

**C. Dedicated mock-aware scheduler over the planner tables (recommended).** Add a `mock_mix`
config + `mock_kind`/`catalog_path` on plan items; build a pure selector over the flat index
for full/sectional and over the tree index for chapter/topic; expose one generate endpoint;
reuse `pi` sync unchanged. More moving parts, but the only option that makes all four kinds
open correctly and sync reliably. **Chosen.**

## 5. Design

### 5.1 Data model additions (`supabase/planner_schema.sql`, appended idempotently)

- `planner_plans.mock_mix jsonb not null default '{}'` — `{full:int, chapter:int, topic:int, sectional:int}`,
  each 0..10; validated in API, not DB.
- `planner_plans.exam text`, `board text` already present; used to filter the catalog.
- `planner_items.mock_kind text not null default 'test' check in ('test','full','chapter','topic','sectional')`.
- `planner_items.catalog_path text not null default ''` — slash-joined `p=` node ids for chapter/topic.
- `planner_items.test_url text` already present — stores the **full canonical URL** built from
  `launchTest` params + `p=` + `pi=`; no client-side URL guessing at render time.
- No new tables; no FK to attempts (same session-based linkage as the planner design).

### 5.2 Catalog taxonomy (mapping the four kinds)

| Kind | Source | Item fields stored |
|---|---|---|
| Full | `getQuizLookupIndex()` where `kind==='full'` | `quizId`, `attemptsKey`, `board`, no section |
| Sectional | flat index `kind==='sec'` + `<id>-<SECTION>` expansions from `config.sections` | `quizId`, `section`, `attemptsKey` |
| Chapter | tree walk: `unit:'subjects'` nodes → leaf `items` (flat index `kind==='sub'`) | `quizId`, `catalog_path` (`p=` ids), `section` if part |
| Topic | tree walk: `unit:'topics'`/`view:'chips'` nodes → leaf items | `quizId`, `catalog_path`, `section` if part |

A small `MockCatalogEntry` is the shared currency:
```
{ id, title, kind:'full'|'chapter'|'topic'|'sectional', exam, board,
  attemptsKey, section, catalogPath, testUrl, qs, time, marks, isPaid }
```
`testUrl` is built once by reusing the same param order as `launchTest`:
`/test?id=<id>&ak=<ak>&b=<board>&run=<mode>[&section=<sec>][&p=<path>][&pi=<itemId>]`.

### 5.3 Pure scheduler (`apps/web/src/lib/mock-scheduler.ts`, mirrored in Python service)

`generateMockSchedule({ startDate, targetDate, daysOfWeek, mix, pool, existing })` →
`Array<{date, entry}>`:
1. Filter `pool` by exam/board, drop `isPaid` locked unless the user owns the pass (backend sets `locked`).
2. Group by kind; shuffle deterministically with seed = `${userId}|${planId}` for stable re-runs.
3. For each eligible date from start → target, emit `mix[kind]` entries per kind in fixed order
   (Full, Sectional, Chapter, Topic), skipping kinds whose pool is exhausted.
4. Never repeat an `(id, section, catalogPath)` within a plan; drop dates already at the
   `tests_per_day` cap; never write to past dates.
5. Return items sorted by date then kind order; the backend upserts with
   `(plan_id, quiz_id, section, scheduled_date)` uniqueness.

### 5.4 API (extends `/api/planner`)

- `GET /api/planner/mock-options?exam=&board=` →
  `{full:[], sectional:[], chapter:[], topic:[]}` of `MockCatalogEntry` (paid entries flagged
  `locked:true`, never omitted). Uses `getQuizLookupIndex()` + tree walk via existing
  `preloadServerMocksContext`/`catalog.py` node API; backend builds `catalogPath`.
- `POST /api/planner/plans/{id}/generate-mocks` body
  `{startDate, targetDate, daysOfWeek[], mix:{full,chapter,topic,sectional}, runMode, interface}`.
  Validates ownership (404), counts 0..10, date order, cap; calls the mirrored `distribute`;
  upserts `planner_items` with `mock_kind`, `catalog_path`, `test_url`; returns `{items, skipped}`.
- `PATCH /api/planner/items/{id}` already supports date/status edits — reuse for reschedule/catch-up.
- No new sync endpoint: `POST /api/planner/items/{id}/complete?event=...` from the planner design
  handles progress/submit; the test page reads `pi` and preserves it on the back link.

### 5.5 Frontend (inside the planned `/planner` page)

- New panel `MockAutoScheduler.tsx` under the left rail or a modal opened by "+ Add Mock Plan":
  - Exam + board selects (from `/api/catalog/v2/boards`).
  - Four rows, each: label, count stepper `− n +` (0–10), available count from `/mock-options`.
  - "Per day" summary: `n full + n sectional + n chapter + n topic = X mocks/day`.
  - Start date, target exam date, days-of-week chips, run mode (CBT/practice/no-timer), interface.
  - **Preview** button → table of first N generated dates/kinds (no writes).
  - **Generate** button → calls endpoint, loads items into the Day/Week board.
- Each generated item renders as a normal planner card with its kind pill, duration, and
  "Start Test" deep link from `test_url` + `pi` (locked items show "Unlock").
- Close/cancel returns to the board; toast on success/failure; no page reload.

### 5.6 Edge cases

- `targetDate < startDate`, all counts zero, pool exhausted before target → inline error/preview note, no writes.
- Paid/locked mocks may be scheduled but show Unlock; access restored later → link works.
- Same mock on the same date across two plans → unique constraint rejects; return `skipped` with reason.
- Chapter/topic path missing in catalog after an update → item still opens by quiz id; path stripped.
- Missed days → catch-up action redistributes to future eligible dates (existing `roll_forward`).
- Reattempts create no new item; `at_no` shown on the card.

## 8. Rollout note

1. Apply `supabase/planner_mock_schema.sql` in Supabase (idempotent; requires the base planner tables from `planner_schema.sql`).
2. Merge this branch behind `planner_enabled=false`.
3. Test with two accounts: cross-user isolation, duplicate same-day scheduling, reattempt (one item, `atNo` grows), locked mocks.
4. Enable the flag, add the Planner sidebar link, announce.

## 6. Constraints

- Same stack: Next.js App Router + TS, FastAPI, Supabase, B2 catalog, pnpm/Node 22, Python 3.12, vitest/pytest/ruff.
- Never hand-build a test URL on the client from scratch — use `launchTest`'s param order.
- Dates are local calendar dates (`YYYY-MM-DD`), never UTC-shifted.
- All new endpoints `require_user` + `user_id` filters + rate limit on writes, like the planner design.
- Schema changes appended to `supabase/planner_schema.sql`, applied manually.

## 7. Left to the builder

- UI micro-copy and exact pill colors follow the planner design's existing tokens (`sp-card`, emerald).
- Seed shuffle salt can use plan id if user id is unavailable server-side.
- Rollout behind the same `planner_enabled` flag as the planner.
