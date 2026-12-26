"""Run alongside sync_catalog_v2.mjs. Never include the private seed or app settings."""
import gzip
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "apps/api"))
from app.routers.builder import build_catalog_index  # noqa: E402


def build(src: Path):
    docs = {p.relative_to(src).as_posix(): json.loads(p.read_bytes())
            for p in sorted((src / "catalog").rglob("*.json"))
            if p.relative_to(src).parts[1] in {"boards", "exams", "home-config.json", "v2"}}
    index = build_catalog_index(docs)
    if not index or "catalog/v2/boards.json" not in docs:
        raise ValueError("Missing public catalog")
    raw = json.dumps({"docs": docs, "builder": index}, ensure_ascii=False, separators=(",", ":"))
    dest = root / "apps/api/app/data/catalog.json.gz"
    with dest.open("wb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=f, mtime=0) as gz:
        gz.write(raw.encode())
    print(f"Packaged {len(docs)} public files, {len(index)} test IDs")


if __name__ == "__main__":
    build(Path(sys.argv[1]) if len(sys.argv) > 1 else root / "b2-seed/public")
