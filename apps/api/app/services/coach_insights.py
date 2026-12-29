"""Private study summaries. No model, answer keys or writes required."""
import asyncio
from collections import Counter, defaultdict
from contextlib import closing
import json
import re

from fastapi import HTTPException

from app.services import bank_search, catalog_policy
from app.services.quiz_assembler import parse_response_stream


def positive(x, cap=2000):
    return x if type(x) is int and 0 <= x <= cap else 0


def label(value):
    return " ".join(value.split())[:80] if isinstance(value, str) else ""


def accuracy(right, wrong):
    return round(right * 100 / (right + wrong), 1) if right + wrong else None


def aggregate(records, section=False):
    totals = {}
    fields = ("correct", "wrong", "unattempted") if section else ("right", "wrong", "skipped")
    for record in records:
        missed = set()
        if not isinstance(record, dict):
            continue
        for key, info in record.items():
            name = label(key)
            if not name or not isinstance(info, dict):
                continue
            item = totals.setdefault(name.casefold(), dict(name=name, right=0, wrong=0, skipped=0, missedTests=0))
            for out, field in zip(("right", "wrong", "skipped"), fields):
                item[out] += positive(info.get(field))
            if positive(info.get("wrong")) and name.casefold() not in missed:
                missed.add(name.casefold())
                item["missedTests"] += 1
    for item in totals.values():
        item["accuracy"] = accuracy(item["right"], item["wrong"])
    return sorted(totals.values(), key=lambda t: (-t["missedTests"], -t["wrong"], -t["skipped"], t["name"]))


def report(rows, titles):
    tests, topics = [], []
    for row in rows:
        right, wrong = positive(row.get("correct")), positive(row.get("wrong"))
        state = row.get("resume_state")
        counts = state.get("topicCounts") if isinstance(state, dict) else None
        if isinstance(counts, dict) and counts:
            topics.append(counts)
        times = [t for a, t, _ in parse_response_stream(row.get("response_stream") or "")
                 if a in {"1","2","3","4","5"} and 0 < t <= 86400]
        qid = row.get("quiz_id")
        tests.append(dict(
            title=label(titles.get(qid)) or ("Custom quiz" if str(qid).startswith("CUSTOM-") else "Completed test"),
            date=row.get("created_at"), number=positive(row.get("at_no")),
            right=right, wrong=wrong, accuracy=accuracy(right, wrong),
            elapsed=positive(row.get("time_taken"), 86400), timed=len(times),
            avg=round(sum(times)/len(times), 1) if times else None,
            slow=sum(t >= 45 for t in times), sections=aggregate([row.get("sections")], True)[:12],
            topics=aggregate([counts])[:6],
        ))
    mistakes = [t for t in aggregate(topics) if t["wrong"]]
    return dict(tests=tests, tagged=len(topics), mistakes=mistakes[:12], affected=len(mistakes))


def read_trends(path, allowed, exams):
    # Use catalogue overrides for papers, and per-question exam/year for chapter banks.
    # Count each question ID once within a topic and year, even across mirrored listings.
    papers = {tid: [e["exam"], e["year"]] for tid, (_, e) in allowed.items()
              if e and e.get("exam") in exams}
    ids = list(papers) + [tid for tid, (_, e) in allowed.items() if not e]
    sql = """
        SELECT src,sec,uid,topic,exam,yr FROM questions
        WHERE src IN (SELECT value FROM json_each(?))
          AND (exam IN (SELECT value FROM json_each(?)) OR src IN (SELECT value FROM json_each(?)))
    """
    groups = defaultdict(list)
    with closing(bank_search.connect(path)) as conn:
        for src, sec, uid, topic, exam, year in conn.execute(sql, (json.dumps(ids), json.dumps(exams), json.dumps(list(papers)))):
            exam, year = papers.get(src, (exam, year))
            if exam not in exams or not uid or not re.fullmatch(r"20[12][0-9]", str(year)):
                continue
            name = label(topic)
            if name.casefold() in {"general", "n/a", "unknown", "other", "miscellaneous"}:
                name = ""
            groups[src, sec].append((str(year), name, uid))
    return groups


async def trends(index, user, exams, year):
    path, _, allowed = index
    groups = await asyncio.to_thread(read_trends, path, allowed, exams)
    topics, totals, tagged, labels = defaultdict(set), defaultdict(set), defaultdict(set), {}
    for (src, sec), rows in groups.items():
        try:
            await catalog_policy.enforce_effective_quiz_access(src, {"meta": allowed[src][0]}, user, sec)
        except HTTPException as exc:
            if exc.status_code in (402, 403):
                continue
            raise
        for yr, name, uid in rows:
            totals[yr].add(uid)
            if name:
                key = name.casefold()
                labels.setdefault(key, name)
                topics[key, yr].add(uid)
                tagged[yr].add(uid)
    years = sorted(totals, reverse=True)
    selected = [year] if year else years
    top = []
    for key, name in labels.items():
        counts = {yr: len(topics[key, yr]) for yr in selected if (key, yr) in topics}
        if counts:
            top.append(dict(name=name, count=sum(counts.values()), years=counts))
    top.sort(key=lambda t: (-t["count"], t["name"]))
    return dict(years=years, topics=top[:12], total=sum(len(totals[y]) for y in selected),
                tagged=sum(len(tagged[y]) for y in selected))
