"""One-time, non-overwriting import of public settings and access overrides."""
import argparse
import asyncio
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))
from app.core.b2 import b2_storage  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.supabase_db import db  # noqa: E402
from app.services.catalog_policy import _load_prebuilt_access_index, infer_pkg_for_filename  # noqa: E402


async def run():
    s = get_settings()
    if not (s.b2_enabled and s.supabase_service_role_key and s.supabase_url and s.b2_shared_budget):
        raise SystemExit("Check private service configuration and shared budget.")
    try:
        for scope, key in (("public", "catalog/app-flags.json"), ("private", "overrides/catalog-type-overrides.json")):
            try:
                doc = await b2_storage.get_json(scope, key, ttl=0)
            except FileNotFoundError:
                continue
            if not isinstance(doc, dict):
                raise ValueError("Invalid document")
            if scope == "public":
                rows = [{"id": key, "doc": doc}]
            else:
                rules = _load_prebuilt_access_index() or {}
                rows = []
                for tid, mode in doc.items():
                    if mode not in ("free", "paid"):
                        raise ValueError("Unexpected catalogue access type")
                    _, packages = rules.get(tid.lower(), ("paid", []))
                    rows.append({"id": "access/" + tid.lower(),
                                 "doc": {"type": mode, "pkg": packages or infer_pkg_for_filename(tid)}})
            if rows:
                await db.insert("sp_catalog_docs", rows, ignore_duplicates=True)
            print(f"{len(rows)} {scope} settings processed")
    finally:
        await db.aclose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--publish", action="store_true", required=True)
    parser.parse_args()
    asyncio.run(run())
