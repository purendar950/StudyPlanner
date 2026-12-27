"""Offline generators for the study material in the private Builder snapshot."""
import hashlib
import html
import json
import re
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from urllib.parse import urlencode

from app.services.question_finder import _clean, _terms, _TOKEN

web = Path("apps/web")
maths = web / "src/app/maths-pyqs"
months = web / "src/data/current-affairs/monthly"
vocab = web / "public/vocab"


def plain(value):
    return " ".join(re.sub(r"<[a-zA-Z/][^>]*>", " ", html.unescape(str(value or ""))).replace("**", "").split())


def chunks(lines, limit=950):
    chunk = ""
    for line in lines:
        line = plain(line)
        if not line:
            continue
        if chunk and len(chunk) + len(line) > limit:
            yield chunk
            chunk = ""
        while len(line) > limit:
            cut = line.rfind(" ", 0, limit)
            if cut <= 0:
                cut = limit
            yield line[:cut]
            line = line[cut:].strip()
        chunk = (chunk + "\n" + line).strip()
    if chunk:
        yield chunk


def lessons(key, data):
    link = "/general-awareness/" + key.split("/topics/", 1)[1].removesuffix(".json.gz")
    for t in data["topics"]:
        topic = plain(t["title"])
        for n, section in enumerate(t.get("sections") or [],1):
            lines = []
            for block in section.get("blocks") or []:
                lines.extend(block.get(k) for k in ("text", "note", "caption"))
                for row in block.get("rows") or []:
                    lines.append(" · ".join(map(str, row)) if isinstance(row, list) else row)
            if not any(lines):
                lines.append(section.get("one_line"))
            for part in chunks(lines):
                yield "lesson", "paid", topic + " · " + plain(section["title"]), part, link + f"#lesson-{n}"
        for i, fact in enumerate(t.get("one_liners") or []):
            if fact.get("q") and fact.get("a"):
                yield "fact", "paid", topic, plain(fact["q"]) + "\n" + plain(fact["a"]), link + f"#fact-{i}"


def resources(path, routes):
    data = json.loads(path.read_text())
    if path.parent == months:
        for topic in data["topics"]:
            slug = topic["id"].removeprefix("t-")
            for n, item in enumerate(topic["items"]):
                date = datetime.strptime(item["date"].strip(), "%d %B %Y").date().isoformat()
                tail = (item.get("url") or "").split("/")[-1] or str(n)
                params = urlencode(dict(date=date, article=f"{path.stem}:{slug}:{tail}"))
                yield "news", "public", f'{item["date"]} · {topic["name"]}', plain(item["summary"]), "/current-affairs?" + params
    elif path.name == "vocab-words.json":
        for group in data["topics"].values():
            for entry in group:
                lines = [entry.get("em"), entry.get("hm")]
                for key in ("items", "senses"):
                    lines.extend(" · ".join(map(str, row)) for row in entry.get(key, []))
                lines.extend(x[0] for x in entry.get("sw", []))
                yield "word", "public", entry["w"], " · ".join(plain(s) for s in lines if s), "/vocab?" + urlencode({"q":entry["w"]})
    elif path.name == "vocab-quiz.json":
        for topic in data["topics"].values():
            for uid in topic["all"]:
                row = data["qbank"][uid]
                yield "word", "public", topic["label"] + " · PYQ", plain(row["q"]), "/vocab?view=quiz"
    else:
        if path.name == "discount-notes.json":
            data = {"Discount": {"items": [note for c in data for note in c["notes"]]}}
        for name, sheet in data.items():
            slug = re.sub("[^a-z0-9]+", "-", name.lower()).strip("-")
            boards = [b for b in ("ssc","railway") if b + "/topic/" + slug in routes]
            if not boards:
                raise ValueError("Unknown maths topic " + name)
            access = "maths" if len(boards) == 2 else boards[0]
            for rule in sheet["items"]:
                lines = [rule["formula"], rule.get("question"), rule.get("hindi"),
                         *rule.get("steps", []), rule.get("answer"), rule.get("tip")]
                yield "formula", access, name + " · " + rule["title"], "\n".join(plain(x) for x in lines if x), "/maths-pyqs/topic/" + slug


def index_material(db, files, read):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS resources(origin TEXT, kind TEXT, access TEXT, title TEXT,
                                              excerpt BLOB, url TEXT, terms TEXT);
        CREATE INDEX IF NOT EXISTS resource_origin ON resources(origin);
        CREATE TABLE IF NOT EXISTS resource_versions(origin TEXT PRIMARY KEY, rev TEXT);
    """)
    old = dict(db.execute("SELECT origin,rev FROM resource_versions"))
    routes = Path("apps/api/app/routers/banks.json")
    version = hashlib.sha256(Path(__file__).read_bytes() + routes.read_bytes()
                             + Path("apps/api/app/services/question_finder.py").read_bytes()).hexdigest()
    paths = sorted(months.glob("*.json")) + [vocab/"vocab-words.json", vocab/"vocab-quiz.json",
                                             maths/"topic-notes.json", maths/"discount-notes.json"]
    revisions = {str(p): version + hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}
    revisions.update({k: version + etag for k, etag in files.items()
                      if k.startswith("general-awareness/v1/topics/") and k.endswith(".json.gz")})
    changed = sorted(k for k in revisions if old.get(k) != revisions[k])
    for key in set(changed) | (old.keys() - revisions.keys()):
        db.execute("DELETE FROM resources WHERE origin=?", (key,))
        db.execute("DELETE FROM resource_versions WHERE origin=?", (key,))

    banks = json.loads(routes.read_text())
    def entries(key):
        rows = lessons(key, read(key)) if key in files else resources(Path(key), banks)
        result = []
        for kind, access, title, body, url in rows:
            terms = _terms(_TOKEN.findall(_clean(title + " " + body)))
            if terms and body:
                result.append((key,kind,access,title,zlib.compress(body.encode()),url,
                               " " + " ".join(sorted(terms)) + " "))
        return result

    with ThreadPoolExecutor(8) as pool:
        for k, rows in zip(changed, pool.map(entries, changed)):
            db.executemany("INSERT INTO resources VALUES (?,?,?,?,?,?,?)", rows)
            db.execute("INSERT INTO resource_versions VALUES (?,?)", (k,revisions[k]))
    counts = dict(db.execute("SELECT kind,count(*) FROM resources GROUP BY kind"))
    print("Study materials", counts, "changed files", len(changed))
    if not all(counts.get(k) for k in ("lesson","fact","word","formula","news")):
        raise ValueError("Incomplete study materials")
    return counts, old != revisions
