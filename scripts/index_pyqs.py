"""Validate the local question bank offline or reconcile changed private B2 papers.

There is no public index output. Remote operation requires explicit --publish.
"""
import argparse
import asyncio
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "apps/api"))
from app.core.supabase_db import db  # noqa: E402
from app.services.index_sync import run  # noqa: E402


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--publish", action="store_true")
    parser.add_argument("--local-only", action="store_true",
                        help="With --publish, use only verified local files. No origin downloads or removals.")
    parser.add_argument("--reads", type=int, default=100)
    parser.add_argument("--megabytes", type=int, default=50)
    parser.add_argument("--batch", type=int, default=60)
    try:
        stats = await run(parser.parse_args(), local=root / "b2-seed/private")
        print(json.dumps(stats, sort_keys=True))
        if stats.get("unresolved"):
            raise SystemExit("Unresolved papers. Previous versions retained.")
    finally:
        await db.aclose()


if __name__ == "__main__":
    asyncio.run(main())
