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
import tempfile
import threading
import time

from fastapi import HTTPException

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.services.catalog_policy import _user_has_pkg_access, enforce_effective_quiz_access
from app.services.question_finder import prepare_search, _terms, _TOKEN, _clean
from app.services.builder_matcher import expand_topic_terms, match_question_topic

_lock = threading.Lock()
_cache = None


def snapshot():
    global _cache
    with _lock:
        if _cache and _cache[0] > time.monotonic() and _cache[1].is_file():
            return _cache[1:]
        client = b2_storage._get_client()
        bucket = get_settings().b2_private_bucket
        info = json.loads(client.get_object(Bucket=bucket, Key="search/current.json")["Body"].read())
        digest = info["digest"]
        if not re.fullmatch("[a-f0-9]{64}", digest) or info["schema"] != 1:
            raise ValueError("Unsupported search catalogue")
        path = Path(tempfile.gettempdir()) / ("pyq-" + digest + ".sqlite")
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
            # A single snapshot is ~400 MiB. Verify the new compressed bytes before
            # evicting the expired file, then expand only one copy on local disk.
            # Already-open read-only SQLite connections retain their file handles.
            if _cache and _cache[1] != path:
                _cache[1].unlink(missing_ok=True)
                _cache = None
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
                try:
                    inflater = zlib.decompressobj(16 + zlib.MAX_WBITS)
                    for block in blocks:
                        for pos in range(0, len(block), 65536):
                            out.write(inflater.decompress(block[pos:pos+65536]))
                    out.write(inflater.flush())
                    if not inflater.eof:
                        raise ValueError("Truncated search catalogue")
                    out.flush()
                    os.replace(out.name, path)
                finally:
                    Path(out.name).unlink(missing_ok=True)
        if _cache and _cache[1] != path:
            _cache[1].unlink(missing_ok=True)
        _cache = (time.monotonic()+600, path, info["stats"])
        return path, info["stats"]


def connect(path):
    return sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)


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
    if finder:
        search = prepare_search(finder.query, finder.mode, finder.concepts)
        numbers = re.findall(r"\d+(?:\.\d+)?", search.phrase) if finder.strictTopic else []
        if not search.phrase:
            return []
        if finder.mode == "exact":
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
    query = "SELECT src,sec,lid,uid,pack,subject,topic,exam,yr,stem,diagram,fp,pattern FROM questions"
    if clauses:
        query += " WHERE "+" AND ".join(clauses)
    with closing(connect(path)) as db:
        for tid,name,lid,uid,pack,subject,topic,exam,yr,stem,diagram,fp,pattern in db.execute(query,args):
            if tid not in allowed or tid in excluded or uid in seen:
                continue
            m,e = allowed[tid]
            if finder and finder.source and finder.source != (m.get("board") or "papers"):
                continue
            if e:
                exam,yr = e["exam"],e["year"]
            if (exams and exam not in exams) or (years and yr not in years):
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
                    content = _terms(stem.split() + _TOKEN.findall(_clean(topic or "")))
                    if not search.terms.issubset(content):
                        continue
                    operands = iter(stem.split())
                    if not all(value in operands for value in numbers):
                        continue
                exact = " "+search.phrase+" " in stem
                if search.expression and finder.mode == "similar" and not exact and search.expression not in stem:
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
            key = pattern.split(":")[-1] if finder and finder.groupPatterns else fp
            matches.append((score,key,tid,name,lid,uid,pack,subject,topic,exam,yr,kind,diagram))
    return matches


async def select(index, user, bp, sec, finder, norm, attempted, mistakes, seen, used):
    path,stats,allowed = index
    rows = await asyncio.to_thread(sql_matches,path,allowed,bp,sec,finder,norm,attempted,mistakes,seen)
    policies = {}
    distinct = {}
    counts = Counter()
    for row in rows:
        score,key,tid,name,lid,uid,*_ = row
        if key in used:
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
        counts[key]+=1
        if key not in distinct or score > distinct[key][0]:
            distinct[key]=row
    keys=list(distinct)
    if bp.shuffle and not finder and not bp.returnAll:
        random.shuffle(keys)
    keys.sort(key=lambda k: (-counts[k] if finder and finder.repeatedFirst else 0,-distinct[k][0]))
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
        q = dict(quid=uid,quiz_id=tid,subject=subject,topic=topic,matchType=kind,hasDiagram=bool(diagram),
                 sourceTitle=title,sourceExam=exam,sourceYear=yr,repeatCount=counts[key],
                 correct_score=bp.correctScore,negative_score=bp.negativeScore)
        picked.append((q,src,key))
    info=dict(globalIndex=True,offset=offset,previousOffset=max(0,offset-limit),
              nextOffset=offset+limit if offset+limit<len(keys) else None,batchSize=len(page),
              total=len(keys),exams=bp.exams,years=bp.years,missingPacks=0,coverage=stats)
    return picked,info
