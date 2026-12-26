"""Migrate a local GA export to the existing private B2 bucket."""
import gzip
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from ga_storage import upload
from split_ga import split

root = Path(os.environ["GA_ROOT"])
maps = Path(os.environ.get("GA_MAPS", root))


def image(path):
    upload("images/" + path.name, path.read_bytes())


observed = json.loads((maps / "recapObserved.json").read_text())
lessons = json.loads((maps / "recapLessons.json").read_text())
subjects = {}
refs = set()
for path in (root / "general-awareness-data").glob("*.json"):
    data = json.loads(path.read_text())
    for topic in data.get("topics", []):
        topic["recapObserved"] = observed.get(topic["id"], {})
        topic["recapLessons"] = lessons.get(topic["id"], {})
        for section in topic["sections"]:
            refs.update(b["src"] for b in section["blocks"] if b["t"] == "image")
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    subjects[path.name + ".gz"] = gzip.compress(raw, mtime=0)
images = sorted((root / "ga-images").glob("*.webp"))
if {"/ga-images/" + p.name for p in images} != refs or len(subjects) != 10 or not refs:
    raise RuntimeError("Incomplete export")
for name, compressed in subjects.items():
    upload(name, compressed)
print("Verified", len(subjects), "data files including integrated Recap mappings", flush=True)
with ThreadPoolExecutor(max_workers=8) as pool:
    for i, _ in enumerate(pool.map(image, images), 1):
        if i % 200 == 0 or i == len(images):
            print("Verified images", i, flush=True)

split()
