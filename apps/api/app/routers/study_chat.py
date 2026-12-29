"""Study conversations use the same private index, permissions and scoring as the Builder."""
import asyncio
import html
from types import SimpleNamespace
from datetime import datetime, timedelta, timezone
import re
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response

from app.core.rate_limit import enforce_rate_limit
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.routers import builder, quizzes
from app.services import coach_insights, answer_access, attempt_scoring, bank_search, catalog_policy, material_search, overrides
from app.services.chat_plan import Draft, Turn, plan
from app.services.question_finder import _clean, _terms, _TOKEN

router = APIRouter(prefix="/api/builder", tags=["builder"])


def exams_for(exam):
    if exam in ("atoz-v","ssc-top"):
        return [exam]
    if exam == "ntpc":
        return ["ntpcg", "ntpc-ug"]
    if exam in ("railway", "ssc"):
        board = "rrb" if exam == "railway" else exam
        return [exam] + [key for key, item in builder.EXAM_CATALOG_LABELS.items() if item[1] == board]
    if exam and exam not in builder.EXAM_CATALOG_LABELS:
        raise HTTPException(400, "Please select a supported exam.")
    return [exam] if exam else []


async def personal_scope(user, draft):
    if draft.library == "saved":
        from app.routers.saved import get_saved_tree
        return {item["quid"] for item in (await get_saved_tree(user))["items"]}
    if draft.library in ("slow", "yesterday", "mistakes"):
        from app.routers.mistakes import get_mistakes_overview, _parse_ts
        items = (await get_mistakes_overview(user))["mistakes"]
        ist = timezone(timedelta(hours=5, minutes=30))
        yesterday = datetime.now(ist).date() - timedelta(days=1)
        return {m["quid"] for m in items if not m["resolved"] and (
            m["isTimeSink"] if draft.library == "slow" else
            m["wrongCount"] > 0 and (draft.library != "yesterday" or
            datetime.fromtimestamp(_parse_ts(m["lastAt"]), ist).date() == yesterday))}
    return None


async def preview(user, draft, concepts=(), scan=None, guided=False):
    if not getattr(builder.get_settings(), "strg_enabled", False):
        raise HTTPException(503, "Indexed quiz search is unavailable.")
    years = ([draft.year] if draft.year else []) + draft.years
    if any(not re.fullmatch("20[12][0-9]", year) for year in years):
        raise HTTPException(400, "Please select a valid exam year.")
    exams = list(dict.fromkeys(e for name in [draft.exam, *draft.exams] for e in exams_for(name)))
    if not (draft.topic or draft.library or draft.anchor or exams or draft.diagram):
        raise HTTPException(400, "Choose a topic or exam.")
    personal = await personal_scope(user, draft)
    level = draft.difficulty
    topic = draft.topic
    if draft.library == "weak" or level == "adaptive":
        progress = await recent_progress(user)
        weak = [t for t in progress["topics"] if t["right"]+t["wrong"] >= 3 and t["wrong"]]
        if draft.library == "weak":
            if not weak:
                raise HTTPException(400, "No weak topic with three attempted questions yet. Complete a practice set first.")
            topic = ", ".join(t["name"] for t in weak)
        if level == "adaptive":
            accuracy = next((t["accuracy"] for t in weak if t["name"] in topic), progress["accuracy"])
            level = "all" if accuracy is None else "easy" if accuracy < 50 else "medium" if accuracy < 80 else "hard"
    concepts = [v.strip() for v in concepts[:4] if 2 <= len(v.strip()) <= 60 and len(v.split()) <= 6]
    title = topic or draft.library or ("Similar questions" if draft.anchor else draft.exam or "Diagrams")
    correct, penalty = builder.infer_marking_scheme(exams, draft.exam)
    bp = builder.QuizBlueprint(
        title=("Practice · " + title)[:115], globalSearch=True,
        exams=exams, years=years, difficulty=level, onlyWithDiagram=draft.diagram, durationMinutes=draft.minutes,
        correctScore=correct, negativeScore=penalty, excludeAttempted=draft.skip, shuffle=False,
        sections=[builder.BlueprintSection(name="Matches", subject=draft.subject, count=draft.count)],
    )
    request = builder.FindQuestionsReq(query=topic or "all", globalSearch=True, strictTopic=True,
        pageSize=draft.count, groupPatterns=draft.unique, repeatedFirst=draft.repeated, concepts=concepts)
    # Personal IDs are derived here, never accepted from a client.
    finder = SimpleNamespace(**request.model_dump(), chat=draft, personal=personal, phrases=topic.split(",") if topic else [])
    if guided:
        # Rotate practice daily without storing any personal seed in the manifest.
        day = datetime.now(timezone(timedelta(hours=5, minutes=30))).date()
        finder.daily_seed = f"{day}:{user.id}:{draft.exam}:{topic}"
    if scan:
        # A copied question is a literal stem. Digits here are operands, not quiz settings.
        request.mode = scan.scanMode
        request.query = scan.message.strip()
        request.strictTopic = False
        finder = SimpleNamespace(**request.model_dump(), scan=True)
    result = await builder._assemble_mock(bp, user, finder)
    report = result["report"]["search"]
    manifest = result["manifest"]
    meta = manifest["meta"]
    meta["_chatNonce"] = uuid4().hex
    meta["_builder_sig"] = builder._sign_builder_manifest(user.id, manifest)
    questions = result["quiz"]["sections"]["Matches"]
    return dict(kind="quiz", draft=draft.model_dump(), available=report["total"], dailySample=guided, coverage=report["coverage"],
                manifest=manifest if questions else None, concepts=concepts, matchedTopic=topic, level=bp.difficulty,
                unrated=report.get("unrated", 0),
                questions=[dict(text=plain(q["question"])[:330], source=citation(q), image=plain(q.get("question_image"))[:2048], repeatCount=q.get("repeatCount",1), diagram=q.get("hasDiagram",False)) for q in questions],
                seconds=meta["duration_seconds"], correct=correct, penalty=penalty)


def plain(value):
    if isinstance(value, dict):
        value = value.get("en") or value.get("hi")
    return " ".join(re.sub(r"</?[A-Za-z][^>]*>", " ", html.unescape(str(value or ""))).split())


def citation(question):
    exam = question.get("sourceExam")
    label = builder.EXAM_CATALOG_LABELS.get(exam, (exam,))[0]
    return " · ".join(dict.fromkeys(str(x) for x in (
        question.get("sourceTitle"), label, question.get("sourceYear"), question.get("shift")
    ) if x and x != "all"))


def answer_card(q, raw):
    # Use only the answer field, never a distractor match or an inferred first option.
    key = str(raw.get("answer") or "").strip()
    if not re.fullmatch("[1-5]", key):
        return None
    correct = plain(raw.get("option_" + key))
    stem = plain(raw.get("question"))
    if not stem or not correct or raw.get("question_image") or raw.get("option_image_" + key):
        return None
    tid = q["quiz_id"]
    url = ""
    for prefix, route in (("BANK-ssc-topic-", "/maths-pyqs/topic/"),
                          ("BANK-railway-topic-", "/maths-pyqs/topic/"),
                          ("BANK-english-vocabulary-", "/english-pyqs/vocabulary/"),
                          ("BANK-english-grammar-", "/english-pyqs/grammar/"),
                          ("BANK-english-comprehension-", "/english-pyqs/comprehension/"),
                          ("BANK-ga-mixed-", "/general-awareness/")):
        if tid.startswith(prefix):
            url = route + tid[len(prefix):] + ("?board=railway" if prefix.startswith("BANK-railway") else "")
            break
    return dict(kind="pyq", title=citation(q), text=stem, answer=correct,
                quid=q.get("quid"), subject=q.get("subject"), topic=q.get("topic"),
                choices=[plain(raw.get("option_"+str(i)))[:400] for i in range(1,6)], choice="ABCDE"[int(key)-1],
                repeatCount=q.get("repeatCount",1), solution=plain(raw.get("solution_text"))[:2200], url=url)


def same_words(a, b):
    return _TOKEN.findall(_clean(a)) == _TOKEN.findall(_clean(b))


def study_card(item):
    card = dict(item)
    if item["kind"] == "fact":
        question, sep, answer = item["text"].partition("\n")
        if sep and answer:
            card.update(text=question, answer=answer)
    return card


def relevant(card, query):
    # A different operand, historical year or reversed comparison cannot prove an answer.
    nums = re.findall(r"\d+(?:\.\d+)?", _clean(query))
    if nums and nums != re.findall(r"\d+(?:\.\d+)?", _clean(card["text"])):
        return False
    return True


async def question_cards(user, index, topic):
    bp = builder.QuizBlueprint(sections=[builder.BlueprintSection(name="Matches")], shuffle=False)
    req = builder.FindQuestionsReq(query=topic, globalSearch=True, pageSize=5, strictTopic=True)
    picked, _ = await bank_search.select(index, user, bp, bp.sections[0], req, builder._norm_subject,
                                         set(), set(), set(), set())
    # Bank readers already have study access. Papers require an earned review or active practice.
    access = None
    if any(not src["id"].startswith("BANK-") for _, src, _ in picked):
        access = await answer_access.get_answer_access(user)
    allowed = []
    for q, src, _ in picked:
        bank = src["id"].startswith("BANK-") and user.is_paid
        uid = q["quid"]
        if bank or (access and (access.full or uid in access.earned_quids or uid in access.practice_quids)):
            allowed.append((q, src["pack"]))
    if not allowed:
        return []
    keys = list(dict.fromkeys(pack for _, pack in allowed))
    bodies = await asyncio.gather(*(builder.b2_storage.get_json("private", key, ttl=builder.BUILDER_B2_TTL_SEC)
                                    for key in keys))
    packs = dict(zip(keys, bodies))
    patches = await overrides.load_overrides()
    cards = []
    for q, key in allowed:
        uid = q["quid"]
        raw = packs[key].get(uid)
        if not raw:
            continue
        card = answer_card(q, {**raw, **(patches.get(uid, {}).get("patch") or {})})
        if card and relevant(card, topic):
            cards.append(card)
    if cards and access and access.practice_quiz_ids and any(
        q["quid"] in access.practice_quids and q["quid"] not in access.earned_quids for q, _ in allowed
    ):
        await answer_access.apply_practice_locks(user, access.practice_quiz_ids)
    return cards


async def review_mistake(user, topic=""):
    """Return one still-open, earned mistake. Never accept a client-selected answer."""
    from app.routers.mistakes import get_mistakes_overview
    overview = await get_mistakes_overview(user)
    candidates = [m for m in overview["mistakes"] if not m["resolved"] and m["wrongCount"] and
                  (not topic or coach_insights.label(m.get("topic")).casefold() == topic.casefold()) and
                  re.fullmatch("[1-5]", str(m.get("myAns") or ""))]
    if not candidates:
        return []
    candidates.sort(key=lambda m:m["lastAt"],reverse=True)
    access = await answer_access.get_answer_access(user)
    candidates = [m for m in candidates if access.full or m["quid"] in access.earned_quids][:20]
    if not candidates:
        return []
    index = await bank_search.open_index(await builder._get_catalog_index(),user)
    locations = await bank_search.authorized_locations(index,user,[m["quid"] for m in candidates])
    patches = await overrides.load_overrides()
    loaded = {}
    for m in candidates:
        uid = m["quid"]
        if uid not in locations:
            continue
        tid, _, pack = locations[uid]
        if pack not in loaded:
            if len(loaded)>=3:
                continue
            loaded[pack] = await builder.b2_storage.get_json("private",pack,ttl=builder.BUILDER_B2_TTL_SEC)
        raw = {**(loaded[pack].get(uid) or {}), **(patches.get(uid,{}).get("patch") or {})}
        source = dict(quiz_id=tid, quid=uid, subject=m["subject"],topic=m["topic"],sourceTitle=m["quizTitle"])
        card = answer_card(source,raw)
        picked = "ABCDE"[int(m["myAns"])-1]
        if card and picked != card["choice"] and card["choices"][int(m["myAns"])-1]:
            card.update(selected=picked)
            return [card]
    return []


async def ensure_study(user):
    if not await material_search.can_read_materials(user):
        raise HTTPException(403, "Study chat is paused during a timed test. Finish the test to continue.")


async def attempt_topics(rows, user):
    """Use private scoring summaries. Replay older, accessible attempts within a bounded budget."""
    summaries = []
    legacy = {}
    for row in rows:
        state = row.get("resume_state")
        counts = state.get("topicCounts") if isinstance(state, dict) else None
        if isinstance(counts, dict):
            summaries.append(counts)
        elif row.get("quiz_id") and row.get("response_stream"):
            legacy.setdefault(row["quiz_id"], []).append(row)
    if not legacy:
        return summaries

    # Reuse the scorer for section ordering, optional subjects and corrected answers.
    # A missing older paper should never prevent the basic progress card rendering.
    slots = asyncio.Semaphore(2)
    remaining = 24

    async def replay(qid, attempts):
        nonlocal remaining
        async with slots:
            man, section = await answer_access.resolve_manifest(qid, user_id=user.id)
            if not man:
                return
            await catalog_policy.enforce_effective_quiz_access(qid, man, user, resolved_section=section)
            cost = len(man.get("pack_keys") or []) * len(attempts)
            if cost > remaining:
                return
            remaining -= cost
            for row in attempts:
                scored = await attempt_scoring.score_attempt_from_manifest(
                    man, section, row.get("sections"), row["response_stream"], 0,
                    is_custom=qid.startswith("CUSTOM-"),
                )
                if all(scored[k] == row.get(k) for k in ("correct", "wrong")):
                    summaries.append(scored["topicCounts"])

    try:
        await asyncio.wait_for(asyncio.gather(
            *(replay(qid, attempts) for qid, attempts in legacy.items()), return_exceptions=True
        ), timeout=5)
    except asyncio.TimeoutError:
        pass
    return summaries


def ranked_stats(records, fields):
    totals = {}
    for record in records:
        if not isinstance(record, dict):
            continue
        for name, stats in record.items():
            if not isinstance(name, str) or not isinstance(stats, dict):
                continue
            label = " ".join(name.split())[:80]
            if not label:
                continue
            item = totals.setdefault(label.casefold(), dict(name=label, right=0, wrong=0, skipped=0))
            for output, field in zip(("right", "wrong", "skipped"), fields):
                item[output] += count(stats.get(field))
    ranked = []
    for item in totals.values():
        attempted = item["right"] + item["wrong"]
        if attempted:
            item["accuracy"] = round(item["right"] * 100 / attempted, 1)
            ranked.append(item)
    ranked.sort(key=lambda s: (s["right"] + s["wrong"] < 3, s["accuracy"], -s["wrong"]))
    return ranked[:3]


def count(value):
    return value if type(value) is int and 0 <= value <= 2000 else 0


async def recent_progress(user):
    rows, _ = await db.select(
        "attempts", select="correct,wrong,sections,quiz_id,response_stream,resume_state",
        filters={"user_id": db.eq_(user.id), "status": "eq.completed"},
        order="created_at.desc,at_no.desc", limit=10,
    )
    right = sum(count(r.get("correct")) for r in rows)
    wrong = sum(count(r.get("wrong")) for r in rows)
    sections = ranked_stats((r.get("sections") for r in rows), ("correct", "wrong", "unattempted"))
    summaries = await attempt_topics(rows, user)
    topics = ranked_stats(summaries, ("right", "wrong", "skipped"))
    # Rows are newest first. Keep missing legacy scores out of both windows.
    def trend(items):
        correct = sum(count(r.get("correct")) for r in items)
        attempted = correct + sum(count(r.get("wrong")) for r in items)
        return round(100 * correct / attempted, 1) if attempted else None
    half = (len(rows)+1)//2
    latest, older = trend(rows[:half]), trend(rows[half:])
    change = round(latest-older,1) if latest is not None and older is not None else None
    slow = sum(1 for row in rows for cell in str(row.get("response_stream") or "").split("|")
               if len(parts := cell.split(":")) > 1 and parts[1].isdigit() and int(parts[1]) >= 45)
    return dict(kind="progress", change=change, slow=slow, recentAttempts=half, attempts=len(rows), right=right, wrong=wrong,
                accuracy=round(right * 100 / (right + wrong), 1) if right + wrong else None,
                sections=sections, topics=topics, topicAttempts=sum(bool(ranked_stats([s], ("right", "wrong", "skipped"))) for s in summaries))


@router.post("/chat")
async def chat(turn: Turn, response: Response, user: AuthUser = Depends(require_user)):
    response.headers["Cache-Control"] = "private, no-store"
    await enforce_rate_limit("builder_chat", user.id, limit=15, window_sec=60.0)
    await ensure_study(user)
    if turn.intent == "teacher":
        # Only the browser talks to the selected provider. Check the signed-in
        # account and live exam lock first, even for a conversational follow-up.
        return dict(kind="teacher", accountId=user.id)
    if turn.intent == "guided":
        if not turn.draft:
            raise HTTPException(400, "Select a practice goal.")
        result = await preview(user, turn.draft, guided=True)
        await ensure_study(user)
        return result
    if turn.intent == "scan":
        tokens = _TOKEN.findall(_clean(turn.message))
        if len(turn.message.strip()) < 3 or not _terms(tokens) or len(tokens)>100:
            raise HTTPException(400, "Use one clear question without the answer or options (up to 100 words).")
        result = await preview(user, Draft(topic="Image practice",count=10), scan=turn)
        await ensure_study(user)
        return {**result, "scanMode":turn.scanMode}
    if turn.intent == "mistake":
        cards = await review_mistake(user, turn.draft.topic if turn.draft else "")
        await ensure_study(user)
        return dict(kind="study", topic="Mistake review", cards=cards)
    if turn.intent == "progress":
        return await recent_progress(user)
    kind, draft = plan(turn)
    if kind == "quiz":
        result = await preview(user, draft, turn.concepts)
        await ensure_study(user)
        return result
    phrase = draft.topic
    if len(phrase) < 2 or not any(c.isalnum() for c in phrase):
        raise HTTPException(400, "Add a subject or question so I can find a source.")
    if len(_TOKEN.findall(_clean(phrase))) > 100:
        raise HTTPException(400, "Try a shorter question or a distinctive phrase.")
    if kind != "ask":
        data = await material_search.search(user, material_search.MaterialQuery(query=phrase, kind=kind, offset=turn.offset))
        if data.get("message"):
            raise HTTPException(403, data["message"])
        if kind == "news":
            return dict(kind="study", topic=phrase, cards=data["items"], news=data["news"],
                        total=data["total"], offset=data["offset"], nextOffset=data["nextOffset"])
        return dict(kind="study", topic=phrase, cards=data["items"][:4])
    index = await bank_search.open_index(await builder._get_catalog_index(), user)
    req = material_search.MaterialQuery(query=phrase, kind="fact")
    result = await asyncio.to_thread(material_search.lookup, index[0], user, req)
    cards = [study_card(x) for x in result["items"] if relevant(x, phrase)]
    def rank(card):
        if same_words(card["text"], phrase):
            return 0
        terms = _terms(_TOKEN.findall(_clean(phrase)))
        if terms and terms.issubset(_terms(_TOKEN.findall(_clean(card["text"])))):
            return 1
        return 2
    if not cards or not any(rank(card) == 0 for card in cards):
        cards.extend(await question_cards(user, index, phrase))
    # A user's short question often appears with a trailing qualifier in a fact.
    needle = " ".join(_TOKEN.findall(_clean(phrase)))
    def quality(card):
        prompt = " ".join(_TOKEN.findall(_clean(card["text"])))
        return rank(card), not prompt.startswith(needle + " "), len(prompt)
    cards.sort(key=quality)
    if not cards and not re.search(r"\d", phrase):
        short = re.sub(r"\b(?:site|town|city|known|famous|name|called|located|associated|considered|regarded|best)\b", "", phrase)
        terms = _terms(_TOKEN.findall(_clean(short)))
        if len(short.strip()) >= 2 and terms and terms != _terms(_TOKEN.findall(_clean(phrase))):
            req = material_search.MaterialQuery(query=short, kind="fact")
            related = await asyncio.to_thread(material_search.lookup, index[0], user, req)
            cards = [study_card(x) for x in related["items"]]
    if not cards:
        req = material_search.MaterialQuery(query=phrase)
        more = await asyncio.to_thread(material_search.lookup, index[0], user, req)
        cards = [x for x in more["items"] if x["kind"] != "fact" and relevant(x, phrase)]
    await ensure_study(user)
    exact = [c for c in cards if c.get("answer") and same_words(c["text"], phrase)]
    verified = bool(exact) and len({_clean(c["answer"]) for c in exact}) == 1
    return dict(kind="study", topic=phrase, exact=verified, cards=cards[:4])


async def guard_drill(quiz_id, user, response):
    response.headers["Cache-Control"] = "private, no-store"
    if not re.fullmatch(r"CUSTOM-[A-Za-z0-9_-]{1,64}",quiz_id):
        raise HTTPException(400, "Choose a saved chat quiz.")
    await enforce_rate_limit("chat_drill",user.id,limit=60,window_sec=60.0)
    await ensure_study(user)


@router.get("/chat/practice/{quiz_id}")
async def practice_pool(quiz_id: str, response: Response, user: AuthUser = Depends(require_user)):
    await guard_drill(quiz_id,user,response)
    _, _, _, manifest = await quizzes._load_manifest_checked(quiz_id,user)
    sources = manifest.get("sources", {})
    if not manifest.get("meta",{}).get("_chatNonce") or not sources or len(sources)>100:
        raise HTTPException(400, "Choose a quiz generated in chat.")
    async def ratings():
        ids = [s["id"] for s in sources.values() if s.get("localId")]
        try:
            return await asyncio.wait_for(bank_search.peer_accuracy(ids),timeout=3)
        except Exception:
            # Missing peer stats must not block practice or fabricate difficulty.
            return {}
    bank, stats = await asyncio.gather(quizzes._load_question_bank(manifest,allow_missing=True),ratings())
    quiz = quizzes.assemble_question_bank_v4(manifest,bank,allow_missing=True,include_answers=False)
    questions = []
    for q in quiz["sections"].get("Matches", []):
        src = sources.get(q["id"], {})
        accuracy = stats.get((src.get("id"),src.get("localId")))
        level = None if accuracy is None else 1 if accuracy>=70 else 2 if accuracy>=50 else 3
        # Whitelist display fields. Never ship solutions in a practice pool.
        fields = ["id", "quid", "question", "question_image"]
        fields.extend(f"option_{prefix}{i}" for i in range(1,6) for prefix in ("","image_"))
        item = {k: q[k] for k in fields if k in q}
        for label in ("subject", "topic"):
            if q.get(label):
                item[label] = plain(q[label])[:80]
        questions.append({**item, "level": level})
    await ensure_study(user)
    return {"questions":questions}


@router.post("/chat/practice/{quiz_id}/check")
async def practice_check(quiz_id: str, body: quizzes.CheckQuestionReq, response: Response,
                         user: AuthUser = Depends(require_user)):
    await guard_drill(quiz_id,user,response)
    # The test engine verifies ownership, current entitlements and the question,
    # then applies the standard practice lock before revealing a solution.
    return await quizzes.check_single_question(quiz_id,body,section=None,user=user)


@router.get("/chat/insights")
async def insights(response: Response, user: AuthUser = Depends(require_user)):
    response.headers["Cache-Control"] = "private, no-store"
    await enforce_rate_limit("coach_insights", user.id, limit=12, window_sec=60.0)
    await ensure_study(user)
    rows, _ = await db.select(
        "attempts", select="quiz_id,at_no,created_at,correct,wrong,sections,response_stream,time_taken,resume_state",
        filters={"user_id": db.eq_(user.id), "status": "eq.completed"},
        order="created_at.desc,at_no.desc", limit=10,
    )
    ids = {r.get("quiz_id") for r in rows}
    titles = {}
    if ids:
        try:
            titles = {e["test_id"]: e.get("title") for e in await builder._get_catalog_index() if e.get("test_id") in ids}
        except Exception:
            # A catalogue outage should not hide the student's own test summaries.
            pass
    return coach_insights.report(rows, titles)


@router.get("/chat/trends")
async def exam_trends(response: Response, exam: str, year: str = "", user: AuthUser = Depends(require_user)):
    response.headers["Cache-Control"] = "private, no-store"
    await enforce_rate_limit("coach_trends", user.id, limit=10, window_sec=60.0)
    await ensure_study(user)
    if exam not in builder.EXAM_CATALOG_LABELS or (year and not re.fullmatch("20[12][0-9]", year)):
        raise HTTPException(400, "Choose a supported exam and year.")
    index = await bank_search.open_index(await builder._get_catalog_index(), user)
    result = await coach_insights.trends(index, user, [exam], year)
    await ensure_study(user)
    return result
