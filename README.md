# StudyPlanner

Mock test & study platform modeled on **Mock Matrix Hub**'s CBT architecture, built with:
- **Frontend**: Next.js (App Router, TypeScript) with `pnpm`
- **Backend**: FastAPI (Python 3.11+)
- **Object Storage**: Backblaze B2 (S3-compatible API, with local `b2-seed/` fallback for dev)
- **Auth & Database**: Supabase (Auth + PostgreSQL)

## Key Features Implemented
- **Dual-Interface CBT Engine (`/test`)**: `EDIQUITY` (modern card layout) and `TCS` (`?interface=tcs` exam-authentic split layout), sectional & overall timers, Mark for Review, MathJax 3 rendering, `responseStream` encoding (`ans:time[:Y]|...`), server-side scoring (answer keys are released only after submission or a practice check), Solution Mode, and automatic answer-key rescoring (`PUT /api/attempts/update`).
- **Question Bank v4 + Backblaze B2**: Compact `[[localId, quid, correct?, neg?, overrides?]]` test manifests + sharded question packs stored in Backblaze B2 (`studyplanner-private`) and cached in FastAPI with TTL.
- **Hybrid Client Store (`sp-store.ts`)**: Offloads completed results (`result_`), summaries (`qsum_`), cloud sync checklists (`CLOUD_SYNC_`), and catalog copies (`sp-dc:`) to IndexedDB + `BroadcastChannel`, keeping active mid-test state (`state_`) in `localStorage` and capping stored attempts at 25.
- **Attempts, Rank & Toppers**: Indexed PostgreSQL `(quiz_id, score DESC, time_taken ASC)` queries returning rank, percentile, 25%-filtered average score, top-10 toppers, and per-question accuracy (`questionStats`) in the same submit response, plus cross-device Cloud Recovery.
- **Saved Questions (`/saved`) & Question Reporting (`/reported`)**: Subject/topic bookmark folders and interactive report threads with Backblaze B2 screenshot proof uploads (`<= 5 MB` JPG/PNG).

---

## 1. Prerequisites (Install manually)
- **Node.js** >= 20 and **pnpm**
- **Python** >= 3.11

Install dependencies inside each app directory (nothing is pre-installed automatically):

```bash
# Backend
cd apps/api
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Frontend
cd ../../apps/web
pnpm install
```

---

## 2. Supabase Setup
1. Create a Supabase project.
2. Open the **SQL Editor** and run `supabase/schema.sql`.
3. Enable **Email** (and **Google** OAuth/ID Token if desired) under **Authentication → Providers**.

---

## 3. Backblaze B2 Setup (Optional for initial local dev)
For local testing without B2 keys yet, `apps/api` automatically falls back to `../../b2-seed/` when `B2_KEY_ID` is empty.

When ready for Backblaze B2:
1. Create two B2 buckets:
   - `studyplanner-private` (Private: quizzes, question bank packs, report screenshot proofs)
   - `studyplanner-public` (Public / Cloudflare CDN: home config, exam catalogs, media, PDFs)
2. Create an Application Key with read/write access to both buckets.
3. Upload the sample seed files to B2:
   ```bash
   python3 scripts/seed_b2.py
   ```

---

## 4. Environment Variables
Copy `.env.example` in both apps:
- `apps/api/.env`
- `apps/web/.env.local`

---

## 5. Run Locally
```bash
# Terminal 1 — FastAPI Backend (port 8000)
cd apps/api
uvicorn app.main:app --reload --port 8000

# Terminal 2 — Next.js Frontend (port 3000)
cd apps/web
pnpm dev
```

Open `http://localhost:3000`.
