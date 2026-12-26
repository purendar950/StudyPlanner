# StudyPlanner storage rollout

The public API snapshot is bundled with FastAPI. The private index, shared read budget, dynamic catalogue overlay and Worker have separate settings so they can be introduced in stages. No R2 bucket is required.

## Prepare a staging deployment

1. Apply [catalog_runtime_schema.sql](../supabase/catalog_runtime_schema.sql) if the runtime catalogue is absent. Apply [pack_delivery.sql](../supabase/pack_delivery.sql) and [index_capacity.sql](../supabase/index_capacity.sql) as the project owner. Check available database space before a backfill. The payload and vocabulary totals reported by the indexer exclude Postgres storage overhead, GIN indexes and the previous version.
2. Set B2_SHARED_BUDGET=true on the server with its existing Supabase URL and service role. Confirm the admin overview says Shared. The counters start when enabled, so start at a UTC day boundary or account for earlier reads. External tools, direct downloads and older import scripts are outside the counter. Keep the provider caps on. The dashboard counts reservations, including failed origin attempts. Worker and memory cache statistics are per server.
3. Run `python scripts/seed_catalog_overlay.py --publish` with the shared budget active to copy existing flags and type overrides before turning on CATALOG_OVERLAY. Reconcile any B2-only catalogue edits and premium overrides with the public seed and runtime table. Check admin and imported tests. With the overlay enabled, catalogue reads use Supabase and packaged public data. Without it, the flags request still uses B2.
4. Check B2_HOST in workers/pack-cache/wrangler.toml. Add GitHub secrets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID and a new random PACK_SECRET of at least 32 bytes. Run Deploy private pack Worker on main. The workflow passes B2_PRIVATE_BUCKET as B2_BUCKET. Use the same value as B2_WORKER_SECRET on the Vercel backend. Set B2_WORKER_URL to the HTTPS origin. Never use NEXT_PUBLIC for either value. An unauthenticated request must return 403. A Worker outage must fail closed. Test a cache miss followed by a hit from the same location. Cache entries are local to a Cloudflare data center. The API alone signs B2 requests and checks user access. Only content-addressed packs under qb/indexed use the Worker.
5. Run the offline audit from the root with Python and apps/api/requirements.txt installed.

       python scripts/index_pyqs.py

   To publish a small batch from live storage in a protected job, set B2_SHARED_BUDGET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, B2_KEY_ID, B2_APPLICATION_KEY, B2_PRIVATE_BUCKET, B2_REGION and B2_ENDPOINT. Start with one paper.

       python scripts/index_pyqs.py --publish --batch 1 --reads 10 --megabytes 35

   Check the private pack and database row, then enable QUESTION_INDEX_ENABLED on a preview. Verify a known English and Hindi match, an expression, a mixed-pass mock, an expired pass, practice resume and a saved mock from before the migration. The finder uses the GIN word index to shortlist papers. Per-question matching still runs on the server. Unindexed papers remain reachable via smaller legacy search pages. The generator has a bounded candidate window. Verify each active catalogue ID, including part and section aliases, against the live inventory before claiming coverage.
   If origin downloads are capped, use `--publish --local-only --reads 0` with a trusted private seed. Only matching file lengths and single-part object ETags qualify. This mode skips deletions.

6. The scheduled job calls the existing StudyPlanner server with the MMH job's GitHub secrets `API_BASE_URL` and `CRON_SECRET`. Keep the Supabase service key on Vercel. Set `PYQ_SYNC_ENABLED=true` in GitHub Actions variables after checking the production deployment. Run Private PYQ index with the default check-only option to test the connection without touching B2.
   The server limits each batch to 12 papers, 25 source downloads and 40 MB of source objects. It stops starting new papers after 100 seconds. The job runs daily and after successful RWA and MMH workflows. It pauses at 380 MB of database usage or the shared background read threshold. It compares source versions and uploads immutable packs before switching each test. Review pending, paused and unresolved counters. Keep old packs for saved attempts.
7. For a manual catalogue release, rebuild both snapshots from the same public source and commit only public paths.

       node scripts/sync_catalog_v2.mjs
       python scripts/build_public_snapshot.py

## Rollback and operational limits

Disable PYQ_SYNC_ENABLED to stop scheduled imports. Disable QUESTION_INDEX_ENABLED to restore the legacy search paths. Clear B2_WORKER_URL only if the backend can read private B2 directly within budget. Existing saved mocks still need their original pack versions. The previous validated row for each replaced or removed test is in sp_pyq_previous. Restore only after verifying current permissions. Turning off B2_SHARED_BUDGET limits enforcement to the current process.

At 1,500 reservations the service logs a warning. Background reads stop at 2,000. At 2,250 only quiz and attempt routes can reserve reads. At 2,500 cached data can still be used. Compare the reservation totals with the provider dashboard before changing thresholds.

Historical files tracked under b2-seed/private are still reachable from Git history. Ignore rules protect future untracked files only. Inventory these separately, validate private storage and dependencies, and agree on repository visibility and history cleanup before removing any originals.
