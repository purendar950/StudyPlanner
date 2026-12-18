-- C3: performance indexes for the Postgres-authoritative billing order store.
-- (The extended payments columns and the active-UTR unique index already exist
-- in schema.sql section 10; these back the new listing/merge queries.)
create index if not exists idx_payments_user_created
  on public.payments (user_id, created_at desc);

create index if not exists idx_payments_coupon_status
  on public.payments (coupon_code, status);
