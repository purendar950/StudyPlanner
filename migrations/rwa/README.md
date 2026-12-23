# Rojgar With Ankit (RWA) import artifacts

`attempt_56331545.json` is the user's RWA attempt on the UP Police Computer
Operator (13 December 2026) test, shaped as a Supabase `attempts` row
(`table`, `row`, `source` with rank/percentile details).

The matching catalog test was added by `scripts/add_rwa_cop_2026.py`
(manifest `b2-seed/private/tests/2934902.json`, pack
`b2-seed/private/qb/packs/upp-cop-rwa-2026-001.json`, folder card in
`b2-seed/public/catalog/v2/cop.json` -> `rwa-cop-data.json` -> 2026 -> DEC 2026).

Push the attempt once Supabase credentials are available:

```sh
export SUPABASE_URL=...
export SUPABASE_SERVICE_ROLE_KEY=...
python3 scripts/add_rwa_cop_2026.py --push-attempt --user-id <profiles.id>
```

Upload the catalog/manifest/pack to B2 with `--upload` and the `B2_*`
environment variables.
