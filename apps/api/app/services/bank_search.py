"""Read-only server search. Signed manifests still use the ordinary quiz engine."""
import asyncio
from collections import Counter
from contextlib import closing
import zlib
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import random
import re
import sqlite3
import shutil
import tempfile
import threading
import time

from fastapi import HTTPException

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.services import search_fts
from app.services.catalog_policy import _user_has_pkg_access, enforce_effective_quiz_access
from app.services.question_finder import prepare_search, _terms, _TOKEN, _clean
from app.services.builder_matcher import expand_topic_terms, match_question_topic

_lock = threading.Lock()
_cache = None


# Keep headroom for the rest of the API and reject unreasonable allocations.
_MEMORY_LIMIT = 1024 * 1024 * 1024


def _needs_memory(path, required):
    if not required or path.is_file():
        return False
    available = shutil.disk_usage(path.parent).free
    current = _cache
    if current and isinstance(current[1], Path):
        try:
            available += current[1].stat().st_size
        except FileNotFoundError:
            pass
    return available < required


def search_readiness(info):
    """Check the published format and this worker without downloading the bank."""
    stats = info["stats"]
    digest = info["digest"]
    if info["schema"] != 1 or not re.fullmatch("[a-f0-9]{64}", digest):
        return "error"
    required = stats.get("snapshotBytes", 0)
    path = Path(tempfile.gettempdir()) / ("pyq-" + digest + ".sqlite")
    memory = _needs_memory(path, required)
    if memory and required > _MEMORY_LIMIT:
        return "insufficient space"
    if stats.get("questionFts") != search_fts.VERSION:
        return "scan"
    if memory:
        import apsw
        with closing(apsw.Connection(":memory:")) as probe:
            probe.execute("CREATE VIRTUAL TABLE probe USING fts5(text)")
        return "fts5-memory"
    with closing(sqlite3.connect(":memory:")) as probe:
        try:
            probe.execute("CREATE VIRTUAL TABLE probe USING fts5(text)")
        except sqlite3.OperationalError:
            return "scan"
    return "fts5"


def _inflate(blocks):
    inflater = zlib.decompressobj(16 + zlib.MAX_WBITS)
    while blocks:
        block = blocks.pop(0)
        for pos in range(0, len(block), 65536):
            yield inflater.decompress(block[pos:pos+65536])
    yield inflater.flush()
    if not inflater.eof or inflater.unused_data:
        raise ValueError("Invalid compressed search catalogue")


def snapshot():
    global _cache
    with _lock:
        if _cache and _cache[0] > time.monotonic() and (not isinstance(_cache[1], Path) or _cache[1].is_file()):
            return _cache[1:]
        client = b2_storage._get_client()
        bucket = get_settings().b2_private_bucket
        info = json.loads(client.get_object(Bucket=bucket, Key="search/current.json")["Body"].read())
        digest = info["digest"]
        if not re.fullmatch("[a-f0-9]{64}", digest) or info["schema"] != 1:
            raise ValueError("Unsupported search catalogue")
        path = Path(tempfile.gettempdir()) / ("pyq-" + digest + ".sqlite")
        if _cache and not isinstance(_cache[1], Path) and _cache[1].path == path:
            _cache = (time.monotonic()+600, _cache[1], info["stats"])
            return _cache[1:]
        if not path.exists():
            key = "search/" + digest + ".sqlite.gz"
            params = dict(Bucket=bucket, Key=key)
            size = client.s3.head_object(**client.mapped(params))["ContentLength"]
            chunk = (size + 7) // 8

            def fetch(start):
                end = min(start + chunk, size) - 1
                response = client.get_object(**params, Range=f"bytes={start}-{end}")
                with closing(response["Body"]) as body:
                    if response["ContentLength"] != end - start + 1:
                        raise ValueError("Unexpected index range")
                    return body.read()

            checksum = hashlib.sha256()
            with ThreadPoolExecutor(8) as workers:
                blocks = list(workers.map(fetch, range(0, size, chunk)))
            for block in blocks:
                checksum.update(block)
            if checksum.hexdigest() != digest:
                raise ValueError("Invalid search catalogue")
            del block
            required = info["stats"].get("snapshotBytes", 0)
            memory = _needs_memory(path, required)
            if memory and required > _MEMORY_LIMIT:
                raise ValueError("Search catalogue exceeds worker capacity")
            # Retire only after checking the replacement digest. In-flight
            # readers retain their own file handle or immutable memory view.
            if _cache:
                if isinstance(_cache[1], Path):
                    _cache[1].unlink(missing_ok=True)
                _cache = None
            if memory:
                from app.services.search_memory import MemorySnapshot
                path = MemorySnapshot(path, required, _inflate(blocks))
            else:
                with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
                    try:
                        out.writelines(_inflate(blocks))
                        if required and out.tell() != required:
                            raise ValueError("Invalid search catalogue size")
                        out.flush()
                        os.replace(out.name, path)
                    finally:
                        Path(out.name).unlink(missing_ok=True)
        if _cache and isinstance(_cache[1], Path) and _cache[1] != path:
            _cache[1].unlink(missing_ok=True)
        _cache = (time.monotonic()+600, path, info["stats"])
        return path, info["stats"]


def connect(path):
    if not isinstance(path, Path):
        return path.connect()
    return sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)


def check_published_search():
    """Authenticated deployment smoke test. Return aggregates only."""
    path, stats = snapshot()
    if stats.get("questionFts") != search_fts.VERSION:
        raise ValueError("Search snapshot needs a refresh")
    with closing(connect(path)) as db:
        for term in ("discount", "synonym"):
            hit = db.execute(
                f"SELECT 1 FROM {search_fts.TABLE} f JOIN questions q ON q.rowid=f.rowid "
                f"WHERE {search_fts.TABLE} MATCH ? AND instr(q.stem,?) LIMIT 1",
                (term, " " + term + " "),
            ).fetchone()
            if not hit:
                raise ValueError("Missing expected search result")
        chapters = db.execute("SELECT count(DISTINCT src) FROM questions WHERE src GLOB 'BANK-ssc-best-*'").fetchone()[0]
    return {"mode": "fts5" if isinstance(path, Path) else "fts5-memory",
            "rows": stats["rows"], "mathsBest": chapters}


def question_fingerprints(path, uid):
    """An exam and a study bank can use different IDs for the same question."""
    with closing(connect(path)) as db:
        return {fp for fp, in db.execute("SELECT DISTINCT fp FROM questions WHERE uid=?", (uid,)) if fp}


def sources(path):
    with closing(connect(path)) as db:
        return {k: json.loads(v) for k,v in db.execute("SELECT id,meta FROM sources")}


async def open_index(index, user):
    try:
        path, stats = await asyncio.to_thread(snapshot)
        meta = await asyncio.to_thread(sources, path)
    except Exception as exc:
        raise HTTPException(503, "Search catalogue is temporarily unavailable. Try again shortly.") from exc
    entries = {e["test_id"]: e for e in index}
    allowed = {}
    for tid, m in meta.items():
        if tid.startswith("BANK-") and m.get("board"):
            required = [m["board"]] if m["board"] in ("ssc","railway") else []
            if _user_has_pkg_access(required, user):
                allowed[tid] = (m, None)
        elif tid in entries:
            e = entries[tid]
            if not e.get("is_paid") or _user_has_pkg_access([e["pkg"]] if e.get("pkg") else [], user):
                allowed[tid] = (m, e)
    return path, stats, allowed


def sql_matches(path, allowed, bp, sec, finder, norm, attempted, mistakes, seen):
    clauses, args = [], []
    if bp.onlyWithDiagram:
        clauses.append("diagram=1")
    chat = getattr(finder, "chat", None)
    def allowed_exam(tid, exam):
        return not bp.exams or exam in bp.exams or (
            "ssc-top" in bp.exams and exam not in ("rrb-sub-top","cop-section") and "-top-" in tid.lower())
    phrases = getattr(finder, "phrases", [])
    options = []
    groups = []
    by_source = False
    if chat:
        personal = finder.personal
        if personal is not None:
            if not personal:
                return []
            clauses.append("uid IN (SELECT value FROM json_each(?))")
            args.append(json.dumps(list(personal)))
        if bp.exams or bp.years or chat.tier:
            by_source = True
            sources = []
            for tid,(meta,entry) in allowed.items():
                if entry and ((not allowed_exam(tid,entry["exam"])) or
                              (bp.years and entry["year"] not in bp.years)):
                    continue
                if chat.tier:
                    tier = str((entry or {}).get("tier") or "")
                    tier += " " + str((entry or meta).get("title") or "")
                    target = "1|i" if chat.tier == "1" else "2|ii"
                    if not re.search(rf"(?:^|tier[ _-]*)(?:{target})\b", tier, re.I):
                        continue
                sources.append(tid)
            clauses.append("src IN (SELECT value FROM json_each(?))")
            args.append(json.dumps(sources))
        if chat.exam == "atoz-v" and re.fullmatch(r"[a-z]\d+", chat.topic):
            clauses.append("lower(src) LIKE ?")
            args.append("%-"+chat.topic)
            phrases = []
        if chat.anchor:
            if not finder.anchor_source:
                return []
            with closing(connect(path)) as conn:
                anchor = conn.execute("SELECT src,pattern,fp FROM questions WHERE uid=? AND src=? AND sec=? AND pack=?",
                                      (chat.anchor,*finder.anchor_source)).fetchone()
            if not anchor or not anchor[1]:
                return []
            src, pattern, fp = anchor
            clauses.append("(substr(pattern,1,24)=? OR (src=? AND substr(pattern,26)=?)) AND fp<>? AND uid<>?")
            args.extend((pattern[:24],src,pattern[25:] or "-",fp,chat.anchor))
        if phrases:
            for text in [*phrases, *finder.concepts]:
                terms = prepare_search(text, "similar", []).terms
                if terms:
                    options.append(terms)
            if not options:
                return []
            predicates = []
            for terms in options:
                groups.append((terms, len(terms)))
                predicates.append("("+" AND ".join("instr(terms,?)" for _ in terms)+")")
                args.extend(" "+t+" " for t in terms)
            clauses.append("("+" OR ".join(predicates)+")")
        numbers = re.findall(r"\d+(?:\.\d+)?", phrases[0]) if len(phrases)==1 else []
        search = prepare_search(finder.query, finder.mode, [])
    elif finder:
        search = prepare_search(finder.query, finder.mode, finder.concepts)
        numbers = re.findall(r"\d+(?:\.\d+)?", search.phrase) if finder.strictTopic else []
        if not search.phrase:
            return []
        if finder.mode == "exact":
            words = set(search.phrase.split())
            groups = [(words, len(words))]
            clauses.append("instr(stem,?)")
            args.append(" "+search.phrase+" ")
        elif finder.mode == "pattern":
            clauses.append("substr(pattern,1,24)=?")
            args.append(hashlib.sha256(re.sub(r"\d+(?:\.\d+)?","#",search.phrase).encode()).hexdigest()[:24])
        elif search.terms:
            required = len(search.terms) if finder.strictTopic else len(search.terms)-len(search.terms)//4
            groups = [(search.terms,required)]+[(alt,len(alt)) for alt in search.concepts if len(alt)>=required]
            predicates = []
            for terms,n in groups:
                predicates.append("("+"+".join("(instr(terms,?)>0)" for _ in terms)+">=?)")
                args.extend([" "+t+" " for t in terms]+[n])
            clauses.append("("+" OR ".join(predicates)+")")
        else:
            return []
    else:
        topic_terms, phrases = expand_topic_terms(sec.topics)
    exams, years = set(bp.exams), set(bp.years)
    excluded = set(bp.excludedTests or [])
    matches = []
    # A broad exam can exceed the ordinary search ceiling. For daily practice
    # keep a bounded uniform reservoir, then check policy and deduplicate as usual.
    seed = getattr(finder, "daily_seed", None)
    rng = random.Random(seed) if seed else None
    candidates = 0
    query = "SELECT src,sec,lid,uid,pack,subject,topic,exam,yr,stem,diagram,fp,pattern FROM questions"
    if clauses:
        query += " WHERE "+" AND ".join(clauses)
    with closing(connect(path)) as db:
        for tid,name,lid,uid,pack,subject,topic,exam,yr,stem,diagram,fp,pattern in search_fts.execute(db,query,args,groups,by_source=by_source):
            if tid not in allowed or tid in excluded or uid in seen:
                continue
            m,e = allowed[tid]
            if finder and finder.source and finder.source != (m.get("board") or "papers"):
                continue
            if e:
                exam,yr = e["exam"],e["year"]
            if (exams and not allowed_exam(tid,exam)) or (years and yr not in years):
                continue
            if finder and finder.library in ("attempted","saved") and uid not in attempted:
                continue
            if bp.excludeAttempted and uid in attempted or bp.onlyMistakes and uid not in mistakes:
                continue
            if finder:
                if finder.strictTopic:
                    if sec.subject != "ALL" and norm(subject, name) != sec.subject:
                        continue
                    # A word in a distractor alone does not establish the question topic.
                    if not chat or options:
                        content = _terms(stem.split() + _TOKEN.findall(_clean(topic or "")))
                        if not any(t.issubset(content) for t in (options or [search.terms])):
                            continue
                    operands = iter(stem.split())
                    if not all(value in operands for value in numbers):
                        continue
                exact = " "+search.phrase+" " in stem
                if not chat and search.expression and finder.mode == "similar" and not exact and search.expression not in stem:
                    continue
                kind = "exact" if exact else "similar"
                score = 100 if exact else 80 if all(" "+t+" " in stem for t in search.terms) else 60
            else:
                sub = norm(subject, name)
                if sec.subject not in ("ALL",sub) and {sec.subject,sub} != {"Science","General Awareness"}:
                    continue
                kind = match_question_topic({"topic":topic},topic_terms,phrases,stem_en_lower=stem)
                if not kind:
                    continue
                score = 2 if kind=="topic" else 1
            if finder and finder.groupPatterns:
                group = pattern.split(":")[-1]
                # A bank without a curated method uses its fingerprint as a suffix.
                key = pattern[:24] if chat and group==fp and not diagram and subject=="Maths" else group
            else:
                key = fp
            if rng is not None:
                candidates += 1
                if len(matches) >= 800:
                    position = rng.randrange(candidates)
                    if position < len(matches):
                        matches[position] = (score,key,tid,name,lid,uid,pack,subject,topic,exam,yr,kind,diagram)
                    continue
            if chat and len(matches) >= 50000:
                raise HTTPException(400, "More than 50,000 candidates. Narrow the topic, exam or year.")
            matches.append((score,key,tid,name,lid,uid,pack,subject,topic,exam,yr,kind,diagram))
    if rng is not None:
        rng.shuffle(matches)
    return matches


async def peer_accuracy(ids):
    """Limit the query budget. Never label unseen questions with a guessed difficulty."""
    from app.core.supabase_db import db
    ids = list(dict.fromkeys(ids))[:160]
    async def load(chunk):
        data, _ = await db.select("question_stats", select="quiz_id,local_id,correct_count,wrong_count,skip_count",
                                  filters={"quiz_id": db.in_(chunk)}, limit=5000)
        return data
    stats = {}
    for batch in await asyncio.gather(*(load(ids[i:i+40]) for i in range(0,len(ids),40))):
        for item in batch:
            right = item.get("correct_count") or 0
            total = right + (item.get("wrong_count") or 0) + (item.get("skip_count") or 0)
            if total >= 2:
                stats[item["quiz_id"],str(item["local_id"])] = right*100/total
    return stats


async def rated_matches(rows, level):
    stats = await peer_accuracy(row[2] for row in rows)
    matched, unrated = [], 0
    for row in rows:
        acc = stats.get((row[2],str(row[4])))
        if acc is None:
            unrated += 1
        elif (level=="hard" and acc<50 or level=="medium" and 45<=acc<=78 or level=="easy" and acc>=70):
            matched.append(row)
    return matched, unrated


async def select(index, user, bp, sec, finder, norm, attempted, mistakes, seen, used, *, answerable=None):
    path,stats,allowed = index
    if getattr(finder, "chat", None) and finder.chat.anchor:
        locations = await authorized_locations(index, user, [finder.chat.anchor])
        finder.anchor_source = locations.get(finder.chat.anchor)
    rows = await asyncio.to_thread(sql_matches,path,allowed,bp,sec,finder,norm,attempted,mistakes,seen)
    unrated = 0
    chat = getattr(finder, "chat", None)
    if chat and bp.difficulty in ("easy","medium","hard"):
        rated, unrated = await rated_matches(rows, bp.difficulty)
        if rated or chat.difficulty != "adaptive":
            rows = rated
        else:
            bp.difficulty = "all"
    policies = {}
    distinct = {}
    counts = Counter()
    counted = set()
    for row in rows:
        score,key,tid,name,lid,uid,*_ = row
        # Filter before deduplication so a locked paper cannot displace an
        # authorized copy of the same question from a study bank.
        if key in used or (answerable is not None and not answerable(tid, uid)):
            continue
        if (tid,name) not in policies:
            try:
                policies[tid,name] = await enforce_effective_quiz_access(tid,{"meta":allowed[tid][0]},user,name)
            except HTTPException as exc:
                if exc.status_code not in (402,403):
                    raise
                policies[tid,name] = None
        if not policies[tid,name]:
            continue
        if not chat or (key,uid) not in counted:
            counts[key]+=1
            if chat:
                counted.add((key,uid))
        if key not in distinct or score > distinct[key][0]:
            distinct[key]=row
    keys=list(distinct)
    if bp.shuffle and not finder and not bp.returnAll:
        random.shuffle(keys)
    keys.sort(key=lambda k: (-counts[k] if finder and finder.repeatedFirst else 0,-distinct[k][0]))
    if chat and len(finder.phrases)>1 and not chat.repeated:
        # Interleave matching topics so a large chapter cannot take the whole first page.
        groups = [[] for _ in finder.phrases]
        terms = [prepare_search(v,"similar",[]).terms for v in finder.phrases]
        for key in keys:
            tags = _terms(_TOKEN.findall(_clean(distinct[key][8] or "")))
            slot = next((i for i,t in enumerate(terms) if t and t.issubset(tags)),0)
            groups[slot].append(key)
        from itertools import zip_longest
        keys = [key for batch in zip_longest(*groups) for key in batch if key is not None]
    offset = finder.offset if finder else bp.resultOffset if bp.returnAll else 0
    limit = finder.pageSize if finder else 100 if bp.returnAll else sec.count
    page=keys[offset:offset+limit]
    picked=[]
    for key in page:
        _,_,tid,name,lid,uid,pack,subject,topic,exam,yr,kind,diagram=distinct[key]
        meta,e = allowed[tid]
        access,pkgs = policies[tid,name]
        title = e["title"] if e else meta["title"]
        src = dict(id=tid,section=name,pack=pack,meta=meta,access=access,packages=pkgs)
        if chat or getattr(finder, "scan", False):
            src["localId"] = str(lid)
        q = dict(quid=uid,quiz_id=tid,subject=subject,topic=topic,matchType=kind,hasDiagram=bool(diagram),
                 sourceTitle=title,sourceExam=exam,sourceYear=yr,repeatCount=counts[key],
                 correct_score=bp.correctScore,negative_score=bp.negativeScore)
        picked.append((q,src,key))
    info=dict(globalIndex=True,unrated=unrated,offset=offset,previousOffset=max(0,offset-limit),
              nextOffset=offset+limit if offset+limit<len(keys) else None,batchSize=len(page),
              total=len(keys),exams=bp.exams,years=bp.years,missingPacks=0,coverage=stats)
    return picked,info


def indexed_locations(path, quids):
    with closing(connect(path)) as conn:
        return list(conn.execute(
            "SELECT src,sec,uid,pack FROM questions WHERE uid IN (SELECT value FROM json_each(?))",
            (json.dumps(list(quids)),)))


async def authorized_locations(index, user, quids):
    """Look up only server-owned pack paths and recheck the current section policy."""
    path, _, allowed = index
    found = {}
    for tid, section, uid, pack in await asyncio.to_thread(indexed_locations, path, quids):
        if tid not in allowed or uid in found:
            continue
        try:
            await enforce_effective_quiz_access(tid, {"meta":allowed[tid][0]}, user, section)
        except HTTPException as exc:
            if exc.status_code not in (402,403):
                raise
            continue
        found[uid] = (tid, section, pack)
    return found
