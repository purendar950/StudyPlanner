# Mock Auto-Scheduler Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users configure a daily mix of Full / Chapter-wise / Topic-wise / Sectional mocks and auto-generate a dated schedule that opens the exact mock and syncs status/score with real attempts.

**Architecture:** Extends the existing planner design (`2026-12-18-planner-test-sync`) — same `planner_plans`/`planner_items` tables and `/api/planner` router, plus a `mock_mix` config, `mock_kind`/`catalog_path`/`test_url` columns, a pure kind-aware selector mirrored in TS and Python, a `/mock-options` + `/generate-mocks` API, and a `MockAutoScheduler` panel in `/planner`. The `pi=` sync contract is unchanged.

**Tech Stack:** Next.js App Router + TS + vitest; FastAPI + pytest + ruff; Supabase Postgres; B2 catalog; shared CSS tokens.

**Spec:** `docs/superpowers/specs/2026-12-18-mock-auto-scheduler-design.md` (this plan argues from it).

## Global Constraints

- Do NOT modify the user's original uploaded files or the SyncStudy mirror.
- Reuse `launchTest`'s URL param order exactly: `id, ak, b, run, section?, p?, pi?` (`MocksHubClient.tsx:609-653`).
- Effective attempt id = `${quizId}-${section.replace(/\s+/g,'').toLowerCase()}` (`test/page.tsx:63`).
- `getQuizLookupIndex()` (`catalog-server.ts:459`) is the flat catalog source; tree JSONs are the chapter/topic source.
- Dates are local `YYYY-MM-DD`; never shift through UTC.
- All endpoints `require_user`, filter by `user.id`, rate-limit writes; schema appended idempotently to `supabase/planner_schema.sql`.
- CI: `pnpm test`, `pnpm typecheck`, `pnpm build`; `ruff check` + `pytest -v`.

## Review Focus

1. **Kind fidelity** — a "Topic-wise" item must open the exact topic mock (`p=` path + section), not a generic subject test → pinned in Task 1 + Task 2 tests.
2. **Paid/locked** — locked mocks appear with `locked:true`, never silently dropped → Task 2 test.
3. **Duplicate scheduling** — same mock + date across plans must be rejected with `skipped`, not duplicated → Task 3 test.
4. **Pool exhaustion / bad dates** — zero counts, target < start, exhausted pool → no writes, clear result → Task 1 + Task 3 tests.
5. **Sync integrity** — starting/submitting a generated mock updates the right item by `pi`, reattempt creates no new item → Task 5 test.

---

### Task 1: Pure mock catalog classifier + scheduler (frontend lib)

**Files:**
- Create: `apps/web/src/lib/mock-scheduler.ts`
- Test: `apps/web/src/lib/__tests__/mock-scheduler.test.ts`

**Interfaces:**
- Consumes: `QuizIndexEntry` from `catalog-server.ts:171-184` (`{id,title,kind:'full'|'sec'|'sub',...}`); a tree-derived `MockCatalogEntry[]` (defined in Task 2 API response).
- Produces: `type MockKind = 'full'|'chapter'|'topic'|'sectional'`; `classifyMock(e: QuizIndexEntry, path?: string): MockKind`; `buildMockTestUrl(e: MockCatalogEntry, pi?: string): string`; `generateMockSchedule(input: ScheduleInput): ScheduledMock[]` where `ScheduleInput = {startDate, targetDate, daysOfWeek:number[], mix:Record<MockKind,number>, pool:MockCatalogEntry[], existing:string[], seed:string}` and `ScheduledMock = {date:string, entry:MockCatalogEntry}`.

- [ ] **Step 1: Write failing tests for the five Review Focus inputs**

```ts
// name + assertions (exact values from spec)
it('classifies flat full/sec/sub and tree path into four kinds', ...)
// classifyMock({kind:'full'})==='full'; {kind:'sec'}==='sectional';
// {kind:'sub', path includes 'topics'}==='topic'; {kind:'sub', path includes 'subjects'}==='chapter'
it('builds canonical URL with exact param order incl p and pi', ...)
// expect '/test?id=X&ak=cgl&b=ssc&run=cbt&section=REASONING&p=a/b&pi=item1'
it('respects daily mix and skips exhausted pool / past dates', ...)
it('never schedules the same (id,section,path) twice', ...)
it('returns empty for target<start or all-zero mix', ...)
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd apps/web && pnpm vitest run src/lib/__tests__/mock-scheduler.test.ts`
Expected: FAIL — module missing.

- [ ] **Step 3: Implement `mock-scheduler.ts`**

Pure functions only. Deterministic seeded shuffle (hash `seed` → xorshift). Fixed kind order
Full → Sectional → Chapter → Topic. Eligible dates from start to target inclusive filtered by
`daysOfWeek` (0=Sun..6=Sat, matching `getDay()`). `buildMockTestUrl` uses `URLSearchParams`
in the exact order above; omit `section`/`p`/`pi` when empty.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/web && pnpm vitest run src/lib/__tests__/mock-scheduler.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/mock-scheduler.ts apps/web/src/lib/__tests__/mock-scheduler.test.ts
git commit -m "feat(planner): pure mock classifier and daily-mix scheduler"
```

---

### Task 2: Catalog mock-options endpoint (all four kinds)

**Files:**
- Modify: `apps/api/app/routers/planner.py` (created by planner plan Task 2)
- Modify: `apps/api/app/services/planner_catalog.py` (new)
- Test: `apps/api/tests/test_planner.py`

**Interfaces:**
- Consumes: B2 v2 catalog files (same reader as `catalog.py`), flat `getQuizLookupIndex` equivalent in Python (`catalog.py`/`catalog_policy.py`), `preloadServerMocksContext` tree walk mirrored server-side.
- Produces: `GET /api/planner/mock-options?exam=&board=` → `{full:MockCatalogEntry[], sectional:[], chapter:[], topic:[]}`; each entry has `{id,title,kind,exam,board,attemptsKey,section,catalogPath,testUrl,qs,time,marks,isPaid,locked}`.

- [ ] **Step 1: Write failing tests**

```python
async def test_mock_options_groups_all_four_kinds(self): ...
async def test_mock_options_marks_paid_locked_not_hidden(self): ...
async def test_mock_options_chapter_topic_keep_catalog_path(self): ...
async def test_mock_options_requires_user(self): ...
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/api && pytest -v tests/test_planner.py -k mock_options`
Expected: FAIL (404 / missing route).

- [ ] **Step 3: Implement `planner_catalog.py` and the endpoint**

Flat index: `kind==='full'` → full; `kind==='sec'` → sectional; full mocks' section expansions → sectional with `section`. Tree walk: load `exam-<exam>-sub-data.json` / `rrb-gc-maths-data.json` children, follow `src` files, track `p=` ids; `unit:'subjects'` leaves → chapter, `unit:'topics'` leaves → topic; `parts` → section `PART-N`. Build `testUrl` with `launchTest` param order. Apply `catalog_policy`: set `locked:true`, never omit. Filter by exam/board when given.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && pytest -v tests/test_planner.py -k mock_options`
Expected: PASS.

- [ ] **Step 5: Lint and commit**

```bash
cd apps/api && ruff check app tests
git add apps/api/app/routers/planner.py apps/api/app/services/planner_catalog.py apps/api/tests/test_planner.py
git commit -m "feat(planner): mock-options endpoint for four mock kinds"
```

---

### Task 3: Schema columns + generate-mocks endpoint

**Files:**
- Modify: `supabase/planner_schema.sql`
- Modify: `apps/api/app/routers/planner.py`
- Modify: `apps/api/app/services/planner_schedule.py` (created by planner plan Task 3)
- Test: `apps/api/tests/test_planner.py`

**Interfaces:**
- Consumes: Task 2 `/mock-options` builder; existing `planner_plans`/`planner_items` tables; `distribute` from planner plan Task 3.
- Produces: `POST /api/planner/plans/{id}/generate-mocks` body `{startDate,targetDate,daysOfWeek,mix,runMode,interface}` → `{items:[...], skipped:[{reason,id}]}`.

- [ ] **Step 1: Write failing tests (Review Focus 2–4)**

```python
async def test_generate_mocks_writes_kind_path_and_test_url(self): ...
async def test_generate_mocks_rejects_foreign_plan(self): ...  # 404
async def test_generate_mocks_skips_duplicate_same_day(self): ...
async def test_generate_mocks_rejects_bad_dates_and_zero_mix(self): ...
async def test_generate_mocks_allows_locked_but_marks_it(self): ...
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/api && pytest -v tests/test_planner.py -k generate_mocks`
Expected: FAIL.

- [ ] **Step 3: Implement schema + endpoint**

Append idempotent `ALTER TABLE planner_plans ADD COLUMN IF NOT EXISTS mock_mix jsonb NOT NULL DEFAULT '{}'::jsonb;` and the three `planner_items` columns (`mock_kind`, `catalog_path`, `test_url` — `test_url` already exists in the design, add only if missing). Validate `mix` counts 0..10 ints, `startDate<=targetDate`, `daysOfWeek` subset 0..6. Build pool via Task 2, call mirrored `generateMockSchedule`, upsert rows with `mock_kind`, `catalog_path`, `test_url` (with `pi=<itemId>` appended after insert via update). Return `skipped` for uniques/past dates.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && pytest -v tests/test_planner.py -k generate_mocks`
Expected: PASS.

- [ ] **Step 5: Lint and commit**

```bash
cd apps/api && ruff check app tests
git add supabase/planner_schema.sql apps/api/app/routers/planner.py apps/api/app/services/planner_schedule.py apps/api/tests/test_planner.py
git commit -m "feat(planner): generate-mocks endpoint with kind-aware scheduling"
```

---

### Task 4: MockAutoScheduler panel in the planner UI

**Files:**
- Create: `apps/web/src/components/MockAutoScheduler.tsx`
- Modify: `apps/web/src/components/PlannerClient.tsx` (created by planner plan Task 5)
- Modify: `apps/web/src/lib/planner-client.ts` (created by planner plan Task 5)
- Test: `apps/web/src/components/__tests__/MockAutoScheduler.test.tsx`

**Interfaces:**
- Consumes: `GET /api/planner/mock-options`, `POST /api/planner/plans/{id}/generate-mocks` (Task 2/3); `sp-card`/`sp-btn` CSS tokens; local toast.
- Produces: `MockAutoScheduler` component with props `{planId:string, onGenerated:(items)=>void}`; `planner-client.ts` gains `getMockOptions(exam,board)` and `generateMocks(planId, body)`.

- [ ] **Step 1: Write failing component tests**

```tsx
it('shows four kind rows with steppers and per-day total', ...)
it('preview lists dates/kinds without calling generate', ...)
it('generate calls endpoint with exact mix and shows toast', ...)
it('renders locked mocks with unlock state', ...)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/web && pnpm vitest run src/components/__tests__/MockAutoScheduler.test.tsx`
Expected: FAIL — module missing.

- [ ] **Step 3: Implement the panel and client wrappers**

Exam/board selects from `/api/catalog/v2/boards`; four `− n +` steppers (0–10) with available counts; start/target date inputs; weekday chips; run mode + interface selects; Preview (local, uses `generateMockSchedule` via Task 1) and Generate (API). Insert as a collapsible card in the left rail / modal opened by "+ Add Mock Plan". Locked rows show lock icon + "Unlock".

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/web && pnpm vitest run src/components/__tests__/MockAutoScheduler.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/MockAutoScheduler.tsx apps/web/src/components/PlannerClient.tsx apps/web/src/lib/planner-client.ts apps/web/src/components/__tests__/MockAutoScheduler.test.tsx
git commit -m "feat(planner): mock auto-scheduler UI panel"
```

---

### Task 5: Deep-link + attempt sync verification for generated items

**Files:**
- Modify: `apps/web/src/app/test/page.tsx` (sync hook from planner plan Task 7)
- Modify: `apps/api/app/routers/planner.py` (completion from planner plan Task 4)
- Test: `apps/web/src/app/test/__tests__/test-planner-sync.test.tsx`
- Test: `apps/api/tests/test_planner.py`

**Interfaces:**
- Consumes: generated `test_url` with `pi=` (Task 3); `POST /api/planner/items/{id}/complete` (planner plan Task 4).
- Produces: generated items go `todo → in_progress → done` with score; reattempt keeps one item.

- [ ] **Step 1: Write failing tests (Review Focus 5)**

```tsx
it('reads pi from generated URL and keeps it on back link', ...)
it('posts progress once and submit with score for the scheduled item', ...)
```
```python
async def test_generated_item_completion_links_attempt_by_pi(self): ...
async def test_reattempt_does_not_create_second_item(self): ...
```

- [ ] **Step 2: Run to verify they fail**

Run both: `cd apps/web && pnpm vitest run src/app/test/__tests__/test-planner-sync.test.tsx` and `cd apps/api && pytest -v tests/test_planner.py -k generated_item`
Expected: FAIL.

- [ ] **Step 3: Wire the sync**

`test/page.tsx` reads `pi`, stores in `plannerItemRef`, preserves on back link, posts `progress` on first progress sync and `submit` on successful `/attempts/save` (fire-and-forget; failure must not fail submission). Backend `/complete` validates attempt ownership by `user_id` + `sessionId` + effective quiz id, sets status/score; idempotent. Generated item's `mock_kind`/`catalog_path` are displayed as pills; score badge appears on done.

- [ ] **Step 4: Run tests to verify they pass**

Run the two commands from Step 2.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/test/page.tsx apps/api/app/routers/planner.py apps/web/src/app/test/__tests__/test-planner-sync.test.tsx apps/api/tests/test_planner.py
git commit -m "feat(planner): sync generated mock items with attempts"
```

---

### Task 6: Rollout, docs, and full verification

**Files:**
- Modify: `docs/superpowers/specs/2026-12-18-mock-auto-scheduler-design.md` (status → Accepted)
- Modify: `apps/web/src/components/AppShell.tsx` (planner link — from planner plan Task 5)
- Test: full CI.

**Interfaces:**
- Consumes: all prior tasks.
- Produces: feature behind `planner_enabled` flag; apply SQL in Supabase.

- [ ] **Step 1: Write the rollout note**

Add "Apply `planner_schema.sql` in Supabase, then merge behind `planner_enabled=false`, test with two accounts (ownership, duplicate, reattempt), then enable" to the design doc status section.

- [ ] **Step 2: Run full CI**

Run: `cd apps/web && pnpm test && pnpm typecheck && pnpm build`
Run: `cd apps/api && ruff check app tests && pytest -v`
Expected: all PASS.

- [ ] **Step 3: Commit**

```bash
git add docs/superpowers/specs/2026-12-18-mock-auto-scheduler-design.md
git commit -m "docs(planner): accept mock auto-scheduler design and rollout note"
```

---

## Self-review checklist (completed)

- **Spec coverage:** every §3 goal maps to Tasks 1–5; §5.6 edge cases map to Review Focus + Task tests.
- **Step scan:** each step has one checkable result; no TBD lines.
- **Type consistency:** `MockKind`, `MockCatalogEntry`, `ScheduleInput`, `ScheduledMock`, endpoint names identical across tasks.
- **Review Focus:** all five lines pinned to tests in their owning tasks.
- **Proportion:** plan ~2× the spec; code blocks are test signatures + verification commands only.
