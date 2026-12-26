"""Build private catalogue and topic files from the verified B2 subject exports."""
import gzip
import json
import re
from concurrent.futures import ThreadPoolExecutor

from ga_storage import bucket, s3, upload


def slug(text):
    return re.sub("[^a-z0-9]+", "-", text.lower()).strip("-")


def encode(data):
    return gzip.compress(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode(), mtime=0)


def split():
    catalog = {}
    paths = set()
    with ThreadPoolExecutor(max_workers=8) as pool:
        jobs = []
        for name in "biology chemistry culture economy environment geography history physics polity".split():
            obj = s3.get_object(Bucket=bucket, Key=f"general-awareness/v1/{name}.json.gz")
            raw = obj["Body"].read()
            data = json.loads(gzip.decompress(raw))
            topics = data.pop("topics")
            cards = []
            bank = []
            for t in topics:
                path = f"topics/{name}/{slug(t['group'])}/{slug(t['title'])}.json.gz"
                if path in paths or "//" in path or "/.json" in path:
                    raise ValueError(path)
                paths.add(path)
                jobs.append(pool.submit(upload, path, encode({**data, "topics": [t]})))
                cards.append(dict(id=t["id"], title=t["title"], group=t["group"], questions=[],
                                  lessonCount=len(t["sections"]), factCount=len(t["one_liners"]),
                                  questionCount=len(t["questions"])))
                bank.append(dict(group=slug(t["group"]), questions=t["questions"]))
            catalog[name] = {**data, "topics": cards}
            jobs.append(pool.submit(upload, f"mixed/{name}.json.gz", encode(bank)))
            print(name, len(cards), "topics, compressed bytes", len(raw), "->", len(encode(catalog[name])), flush=True)
        for job in jobs:
            job.result()
    upload("catalog.json.gz", encode(catalog))
    print("Verified", len(paths), "topics and catalogue bytes", len(encode(catalog)))


if __name__ == "__main__":
    split()
