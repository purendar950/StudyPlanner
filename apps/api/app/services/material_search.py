"""Read-only study search. Account records are never persisted in the common snapshot."""
import asyncio
import html
import logging
import re
import time
import zlib
from contextlib import closing
from urllib.parse import parse_qs, quote, urlsplit

from fastapi import HTTPException
from pydantic import BaseModel, Field
from typing import Literal

from app.core.supabase_db import db
from app.services import bank_search, news_search
from app.services.catalog_policy import _user_has_pkg_access
from app.services.question_finder import _clean, _terms, _TOKEN

log = logging.getLogger(__name__)
PAGE = 6


class MaterialQuery(BaseModel):
    query: str = Field(min_length=2, max_length=600)
    kind: Literal["", "lesson", "fact", "word", "news", "formula", "personal"] = ""
    offset: int = Field(default=0, ge=0)
    exact: bool = False


def clean_query(raw):
    # Strip request words only next to a question-count marker. Keep operands in examples.
    value = re.sub(r"(?i)\b(?:(?:give me|show me|make|create|ke|ki)\s+)?\d+\s*(?:questions?|pyqs?|mcqs?|sawaal|sawal|सवाल|प्रश्न)(?:\s+(?:do|dikhao|on|of|दो))?\b", " ", raw)
    value = re.sub(r"(?i)\s+in (?:hindi|english|hinglish)\s*$", "", value)
    return value.strip() or raw


async def can_read_materials(user):
    # Fail closed if we cannot verify live exam status.
    rows, _ = await db.select("attempts", select="resume_state",
                              filters={"user_id":db.eq_(user.id),"status":"eq.in_progress"}, limit=101)
    return len(rows) <= 100 and all(isinstance(r.get("resume_state"), dict) and
                                    r["resume_state"].get("runMode") in ("practice", "practice_notimer")
                                    for r in rows)


def search_terms(req):
    query = req.query if req.exact else clean_query(req.query)
    words = _TOKEN.findall(_clean(query))
    terms = _terms(words) or set(words)
    if len(terms) > 50:
        # Exact mode verifies the complete phrase below.
        terms = sorted(terms, key=lambda t: (-len(t),t))[:50]
    return _clean(query.strip()), sorted(terms)


def allowed_scopes(user):
    scopes = ["public"]
    if user.is_paid:
        scopes.append("paid")
        for board in ("ssc","railway"):
            if _user_has_pkg_access([board],user):
                scopes.append(board)
        if "ssc" in scopes or "railway" in scopes:
            scopes.append("maths")
    return scopes


def page(items, offset):
    selected = items[offset:offset+PAGE]
    return {"total": len(items), "offset":offset, "items":selected,
            "nextOffset": offset + PAGE if offset + PAGE < len(items) else None}


def lookup(path, user, req):
    phrase, terms = search_terms(req)
    news = None
    if not req.exact and (req.kind == "news" or (not req.kind and news_search.is_news_request(req.query))):
        news = news_search.parse(req.query)
        terms = news.terms
    if not terms and not news:
        return page([],req.offset)
    scopes = allowed_scopes(user)
    filters = ["access IN (" + ",".join("?" for _ in scopes) + ")"]
    args = list(scopes)
    if req.kind or news:
        filters.append("kind=?")
        args.append("news" if news else req.kind)
    if not req.exact:
        filters.extend("instr(terms,?)>0" for _ in terms)
        args.extend(" "+t+" " for t in terms)
    else:
        # Normalization across an exact phrase can remove stopwords and change aliases.
        # Use one conservative prefilter, then check original word order.
        for t in terms:
            if len(t)>2 and t.isalpha() and t in _terms([t]) and t not in ("two","second","another","further","additional"):
                filters.append("instr(terms,?)>0")
                args.append(" "+t+" ")
                break
    rows = []
    with closing(bank_search.connect(path)) as conn:
        columns = "rowid,kind,access,title,url" + (",excerpt" if req.exact and not news else "")
        sql = "SELECT " + columns + " FROM resources WHERE " + " AND ".join(filters)
        for rid,kind,access,title,url,*extra in conn.execute(sql,args):
            if news:
                day = news.match(url)
                if day:
                    rows.append((day,rid,kind,access,title.replace(" · ", " edition · ", 1),url))
                continue
            if req.exact:
                body = extra[0]
                if phrase not in _clean(title + " " + zlib.decompress(body).decode()):
                    continue
            rank = 0 if _clean(title)==phrase else 1 if phrase in _clean(title) else 2
            rows.append((rank,rid,kind,access,title,url))
        rows.sort()
        result = page(rows,req.offset)
        if news:
            months = {}
            for offset, (day, *_) in enumerate(rows):
                bucket = months.setdefault(day[:7], dict(month=day[:7], count=0, offset=offset))
                bucket["count"] += 1
            result["news"] = dict(section=news.section, months=list(months.values()),
                                  latest=rows[-1][0] if rows else None, filtered=bool(news.terms or news.months_only))
            if news.terms:
                # Only public news. Preserve the exact keyword matches for quizzes
                # without downloading every page or duplicating search in the browser.
                result["news"]["articleIds"] = [parse_qs(urlsplit(row[-1]).query)["article"][0] for row in rows]
        hits = []
        ids = [row[1] for row in result["items"]]
        placeholders = ",".join("?" for _ in ids)
        excerpts = dict(conn.execute(
            f"SELECT rowid,excerpt FROM resources WHERE rowid IN ({placeholders})", ids
        )) if ids else {}
        for _,rid,kind,access,title,url in result["items"]:
            body = excerpts[rid]
            if access=="railway" or (access=="maths" and "ssc" not in scopes):
                url += "?board=railway"
            if kind=="formula":
                url += "#formulas"
            hits.append(dict(kind=kind,title=title,text=zlib.decompress(body).decode(),url=url))
        result["items"] = hits
        return result


def snippet(raw, phrase, terms, exact):
    text = " ".join(html.unescape(re.sub(r"<[^>]+>", " ", raw or "")).split())
    normal = _clean(text)
    pos = normal.find(phrase)
    if pos < 0:
        if exact or not set(terms).issubset(_terms(_TOKEN.findall(normal))):
            return ""
        pos = max(0, normal.find(max(terms,key=len)))
    start = max(0,pos-120)
    return ("…" if start else "") + text[start:start+430] + ("…" if len(text)>start+430 else "")


async def personal(user, req):
    """Federate the signed-in student's course library without sending it to an AI."""
    from app.services import youtube_course

    phrase, terms = search_terms(req)
    if not terms:
        return page([],req.offset)
    owner = {"user_id":db.eq_(user.id)}
    courses = await db.select_all("course_enrollments",select="id,title",filters=owner)
    titles = {str(c["id"]): c["title"] for c in courses}
    hits = []
    if not titles:
        return page([],req.offset)
    videos = await db.select_all("course_videos",select="enrollment_id,youtube_video_id,title,chapters_json",
                                 filters=owner,order="enrollment_id.asc,position.asc,youtube_video_id.asc")
    eligible = {}
    for v in videos:
        eid = str(v["enrollment_id"])
        vid = v["youtube_video_id"]
        if eid not in titles or not vid:
            continue
        url = "/courses/" + quote(eid,safe="") + "?video=" + quote(vid,safe="")
        title = str(titles[eid]) + " · " + str(v["title"])
        eligible[(eid,vid)] = (title,url)
        chapters = " ".join(str(c.get("title") or "") for c in (v.get("chapters_json") or []) if isinstance(c,dict))
        match = snippet(title + " " + chapters,phrase,terms,req.exact)
        if match:
            hits.append(dict(kind="course",title=title,text=match,url=url))
        # Transcripts are fetched on demand by the course player. Never crawl a playlist on search.
        cached = youtube_course._META_CACHE.get(vid)
        if user.is_paid and cached and time.monotonic()-cached[0] < youtube_course._META_CACHE_TTL:
            match = snippet(cached[1].get("transcriptFull"),phrase,terms,req.exact)
            if match:
                hits.append(dict(kind="transcript",title=title,text=match,url=url))
    # Read only notes whose text might match. Limit the bytes in flight per database request.
    literal = max((w for w in _TOKEN.findall(phrase) if w.isalnum()),key=len,default="")
    if literal:
        filters = {**owner,"content_html":"ilike.*"+literal+"*"}
        start = 0
        while True:
            notes,_ = await db.select("course_notes",select="enrollment_id,video_id,content_html",
                                      filters=filters,order="enrollment_id.asc,video_id.asc",limit=8,offset=start)
            for note in notes:
                target = eligible.get((str(note["enrollment_id"]),note["video_id"]))
                if target:
                    match = snippet(note["content_html"],phrase,terms,req.exact)
                    if match:
                        hits.append(dict(kind="note",title=target[0],text=match,url=target[1]))
            if len(notes)<8:
                break
            start += len(notes)
    return page(hits,req.offset)


async def search(user, req, snapshot=None):
    if not await can_read_materials(user):
        return {**page([],0),"message":"Study material is hidden during a timed test."}
    if req.kind=="personal":
        return await personal(user,req)
    path, stats = snapshot or await asyncio.to_thread(bank_search.snapshot)
    if not stats.get("materials"):
        raise HTTPException(503,"Study materials are still being indexed.")
    return await asyncio.to_thread(lookup, path, user, req)


async def alongside_questions(user, finder, index):
    try:
        return await search(user, MaterialQuery(query=finder.query, exact=finder.mode=="exact"), index[:2])
    except Exception:
        log.warning("Study-material query unavailable")
        return {**page([],0),"message":"Study materials are temporarily unavailable."}
