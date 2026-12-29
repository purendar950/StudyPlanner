import json
import sqlite3
import zlib
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException, Response

from app.routers import builder, study_chat as chat
from app.services import bank_search, catalog_policy, overrides
from app.services.chat_plan import Turn, plan


def test_follow_up():
    kind, first = plan(Turn(message="SSC CGL discount ke 10 sawal do"))
    assert kind == "quiz" and first.exam == "cgl" and first.topic == "discount"
    _, timed = plan(Turn(message="Sirf successive discount, 8 minutes", draft=first))
    assert (timed.minutes, timed.run, timed.topic) == (8, "practice", "successive discount")
    _, filtered = plan(Turn(message="Jo attempt kiye hain unko hatao", draft=timed))
    assert filtered.skip and filtered.count == 10 and filtered.exam == "cgl"
    assert filtered.topic == timed.topic and filtered.minutes == 8
    assert plan(Turn(message="Make it 5", draft=filtered))[1].count == 5
    assert plan(Turn(message="Who wrote Indica?", draft=filtered))[0] == "ask"
    assert plan(Turn(message="What happened in 2020?"))[1].topic.endswith("2020")
    assert plan(Turn(message="Show me discount formulas"))[1].topic == "discount"
    assert plan(Turn(message="Make 15 questions on discount from SSC CGL 2025"))[1].year == "2025"
    hindi = plan(Turn(message="छूट के १२ सवाल दो"))[1]
    assert hindi.count == 12 and hindi.topic == "छूट"
    separated = plan(Turn(message="Give me 20 SSC CGL discount questions"))[1]
    assert separated.count == 20 and separated.topic == "discount"
    assert plan(Turn(message="10 English synonyms questions"))[1].subject == "English"
    assert plan(Turn(message="Make a 15-question quiz on discount"))[1].count == 15
    with pytest.raises(HTTPException):
        plan(Turn(message="101 questions on discounts"))


@pytest.fixture
def library(monkeypatch, tmp_path):
    path = tmp_path / "chat.db"
    tid = "BANK-ssc-topic-discount"
    meta = dict(id=tid, board="ssc", title="Discount", type="paid", pkg="ssc")
    pack = {}
    key = "qb/indexed/chat.json.gz"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE sources(id,meta)")
        db.execute("INSERT INTO sources VALUES (?,?)", (tid, json.dumps(meta)))
        db.execute("CREATE TABLE resources(kind,access,title,url,excerpt,terms)")
        db.execute("INSERT INTO resources VALUES (?,?,?,?,?,?)",
                   ("fact","paid","History","/history#fact-1",zlib.compress(b"Who wrote Indica?\nMegasthenes")," author indica "))
        db.execute("CREATE TABLE questions(src,sec,lid,uid,pack,subject,topic,exam,yr,stem,terms,diagram,fp,pattern)")
        for i, stem in enumerate(("successive discount 20 % 10 %", "successive discount 10 % 20 %",
                                  "simple discount", "successive discount 5 % 10 %")):
            uid = str(i)
            pack[uid] = {"question":{"en":stem}, "answer":"1", "solution_text":"hidden", "option_1":"Original",
                         "option_5":"Corrected"}
            db.execute("INSERT INTO questions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (tid,"Maths",uid,uid,key,"Maths","Discount","chsl" if i == 3 else "cgl","2025"," "+stem+" ",
                        " successive discount 5 10 20 % ",0,uid,uid))
    monkeypatch.setattr(bank_search, "snapshot", lambda: (path,{"rows":4,"materials":{"fact":1}}))
    monkeypatch.setattr(builder, "get_settings", lambda: SimpleNamespace(strg_enabled=True,supabase_jwt_secret="test"))
    monkeypatch.setattr(builder, "_get_catalog_index", AsyncMock(return_value=[dict(test_id="paper")]))
    monkeypatch.setattr(builder.b2_storage,"get_json", AsyncMock(return_value=pack))
    monkeypatch.setattr(builder.db, "select", AsyncMock(return_value=([],None)))
    monkeypatch.setattr(builder.db, "insert", AsyncMock(return_value=[{"id":"x"}]))
    monkeypatch.setattr(chat, "enforce_rate_limit", AsyncMock())
    monkeypatch.setattr(catalog_policy, "get_catalog_access_index", AsyncMock(return_value={}))
    monkeypatch.setattr(overrides, "load_overrides", AsyncMock(return_value={"0":{"patch":{"answer":"5"}}}))
    return SimpleNamespace(id="student", active_pkgs={"ssc"}, is_paid=True, role="student")


@pytest.mark.anyio
async def test_safe_answer(library):
    async def ask(text):
        return await chat.chat(Turn(message=text), Response(), library)
    hit = await ask("Who wrote Indica?")
    assert hit["exact"] and hit["cards"][0]["answer"] == "Megasthenes"
    hit = await ask("successive discount 20% 10%")
    assert hit["exact"] and hit["cards"][0]["answer"] == "Corrected"
    assert not (await ask("successive discount 21% 10%"))["cards"]
    assert chat.answer_card({}, {"answer":"", "option_1":"never"}) is None
    library.is_paid = False
    assert not (await ask("Who wrote Indica?"))["cards"]
    library.is_paid = True
    builder.db.select.return_value = ([{"resume_state":{"runMode":"cbt"}}],None)
    with pytest.raises(HTTPException) as exc:
        await ask("Who wrote Indica?")
    assert exc.value.status_code == 403


@pytest.mark.anyio
async def test_preview_roundtrip(library, monkeypatch):
    turn = Turn(message="SSC CGL 2025 successive discount 10 questions 8 minutes")
    result = await chat.chat(turn, Response(), library)
    assert result["available"] == 2 and result["seconds"] == 480
    assert "hidden" not in json.dumps(result) and "Corrected" not in json.dumps(result)
    manifest = json.loads(json.dumps(result["manifest"]), parse_float=lambda n: int(float(n)) if float(n).is_integer() else float(n))
    save = builder.SaveCustomMockReq(title="My quiz", manifest=manifest)
    a = await builder.save_custom_mock(save, library)
    builder.db.insert.return_value = []
    builder.db.select.return_value = ([{"id":a["id"]}], None)
    b = await builder.save_custom_mock(save, library)
    builder.db.select.return_value = ([], None)
    assert a["id"] == b["id"] and a["id"].startswith("CUSTOM-")
    saved = builder.db.insert.await_args.args[1]["manifest"]
    assert saved["sections"] == manifest["sections"] and saved["meta"]["duration_seconds"] == 480
    assert builder.db.insert.await_args.kwargs["ignore_duplicates"]
    save.manifest["meta"]["duration_seconds"] = 60
    with pytest.raises(HTTPException):
        await builder.save_custom_mock(save, library)
    monkeypatch.setattr(builder, "_get_user_question_sets", AsyncMock(return_value=({"0"},set())))
    filtered = await chat.chat(Turn(message="Skip attempted", draft=result["draft"]), Response(), library)
    assert filtered["available"] == 1 and filtered["manifest"]["sections"]["Matches"][0][1] == "1"
    library.active_pkgs = {"rrb"}
    assert not (await chat.chat(turn, Response(), library))["manifest"]


@pytest.mark.anyio
async def test_teacher_and_progress_are_scoped_and_blocked_during_a_test(library):
    async def request(intent):
        return await chat.chat(Turn(message="Check study access", intent=intent), Response(), library)

    assert await request("teacher") == {"kind":"teacher", "accountId":"student"}
    assert (await request("progress"))["accuracy"] is None
    builder.db.select.return_value = ([{"resume_state":{"runMode":"cbt"}}], None)
    for intent in ["teacher", "progress"]:
        with pytest.raises(HTTPException) as exc:
            await request(intent)
        assert exc.value.status_code == 403


@pytest.mark.anyio
async def test_progress_only_counts_scored_answers_and_never_opens_packs(library):
    rows = [
        dict(correct=5, wrong=2, sections={
            "Maths":dict(correct=3, wrong=1, unattempted=4),
            "English":dict(correct=2, wrong=0), "Reasoning":dict(correct=0, wrong=1),
        }),
        dict(correct=3, wrong=3, sections={
            "MATHS":dict(correct=1, wrong=3), "English":dict(correct=2, wrong=0),
        }),
    ]
    builder.db.select.side_effect = [([], None), (rows, None)]
    response = Response()
    result = await chat.chat(Turn(message="Review my progress", intent="progress"), response, library)
    assert response.headers["Cache-Control"] == "private, no-store"
    query = builder.db.select.await_args
    assert query.args == ("attempts",)
    assert query.kwargs["filters"] == {"user_id":"eq.student", "status":"eq.completed"}
    assert query.kwargs["select"] == "correct,wrong,sections,quiz_id,response_stream,resume_state" and query.kwargs["limit"] == 10
    assert result["attempts"] == 2 and result["accuracy"] == 61.5
    assert result["sections"][0] == dict(name="Maths", right=4, wrong=4, skipped=4, accuracy=50)
    assert result["sections"][-1]["name"] == "Reasoning"
    builder.b2_storage.get_json.assert_not_awaited()


@pytest.mark.anyio
async def test_find_my_notes_only_uses_personal_search(library, monkeypatch):
    notes = AsyncMock(return_value={"items":[dict(kind="note", text="Class notes", url="/courses/my-course")]})
    monkeypatch.setattr(chat.material_search, "search", notes)
    result = await chat.chat(Turn(message="Search my notes for discount"), Response(), library)
    assert result["cards"][0]["kind"] == "note"
    assert notes.await_args.args[0] is library
    req = notes.await_args.args[1]
    assert (req.kind, req.query) == ("personal","discount")
    builder._get_catalog_index.assert_not_awaited()


@pytest.mark.anyio
async def test_current_affairs_range_on_real_archive(library, monkeypatch):
    """Build the same news rows as the offline job, without any account credentials."""
    import runpy
    from pathlib import Path

    from app.services.question_finder import _clean, _terms, _TOKEN

    monkeypatch.chdir(Path(__file__).resolve().parents[3])
    job = runpy.run_path("scripts/search_resources.py")
    expected = {}
    path, _ = bank_search.snapshot()
    with sqlite3.connect(path) as db:
        for file in job["months"].glob("*.json"):
            if file.stem.endswith("-2026"):
                record = json.loads(file.read_text())
                expected[file.stem] = sum(len(t["items"]) for t in record["topics"]
                                          if t["id"].removeprefix("t-") == "science-technology")
            for kind, access, title, body, url in job["resources"](file, {}):
                terms = " ".join(_terms(_TOKEN.findall(_clean(title+" "+body))))
                db.execute("INSERT INTO resources VALUES (?,?,?,?,?,?)",
                           (kind, access, title, url, zlib.compress(body.encode()), " "+terms+" "))
    library.is_paid = False
    query = "sci tech current affairs all January to December 2026"

    async def ask(message, offset=0):
        return await chat.chat(Turn(message=message, offset=offset), Response(), library)

    result = await ask(query)
    assert len(expected) == 12
    assert result["total"] == sum(expected.values()) > 60
    assert result["news"]["section"] == "science-technology"
    assert len(result["news"]["months"]) == 12
    assert [m["count"] for m in result["news"]["months"]][-1] == expected["december-2026"]
    print("Archive matches", result["total"], result["news"])
    for phrase in ("Start tech current affairs January to December  2026",
                   "Science & Technology current affairs Jan–Dec 2026", "Sci-Tech 2026",
                   "Start tech current affairs January to December 2026 " + query):
        assert (await ask(phrase))["total"] == result["total"]
    assert (await ask("Sci-Tech current affairs Dec 2026"))["total"] == expected["december-2026"]
    march = await ask("sci tech news March 2026")
    assert march["total"] == expected["march-2026"]
    assert march["news"]["latest"] == "2026-03-31"
    assert (await ask("sci tech news Jan to Dec 2024"))["total"] == 0
    filtered = await ask("Sci-Tech 2026 ISRO")
    assert 0 < filtered["total"] < result["total"]
    assert len(set(filtered["news"]["articleIds"])) == filtered["total"]
    for phrase in ("Sci-Tech March and January 2026", "Sci-Tech Jan, Mar 2026"):
        pair = await ask(phrase)
        assert [m["month"] for m in pair["news"]["months"]] == ["2026-01", "2026-03"]
        assert pair["total"] == expected["january-2026"] + expected["march-2026"]
    assert len((await ask("Sci-Tech Jan-Mar 2026"))["news"]["months"]) == 3
    links = []
    while True:
        links.extend(c["url"] for c in result["cards"])
        if result["nextOffset"] is None:
            break
        result = await ask(query, result["nextOffset"])
    assert len(links) == len(set(links)) == result["total"]
    assert all("-2026%3Ascience-technology%3A" in url for url in links)
    builder.db.select.return_value = ([{"resume_state":{"runMode":"cbt"}}], None)
    with pytest.raises(HTTPException) as exc:
        await ask(query)
    assert exc.value.status_code == 403


@pytest.mark.anyio
async def test_topic_accuracy_uses_scored_answers_only(library):
    rows = [
        dict(correct=1, wrong=2, resume_state={"sessionId": "private", "topicCounts": {
            "Discount": dict(right=1, wrong=1, skipped=3),
            "Profit": dict(right=0, wrong=1), "Skipped": dict(skipped=2),
        }}),
        dict(correct=1, wrong=1, resume_state={"topicCounts": {
            "  DISCOUNT ": dict(right=0, wrong=1), "Interest": dict(right=1, wrong=0),
        }}),
    ]
    builder.db.select.return_value = (rows, None)
    progress = await chat.recent_progress(library)
    assert progress["topics"][0] == dict(name="Discount", right=1, wrong=2, skipped=3, accuracy=33.3)
    assert len(progress["topics"]) == 3
    assert progress["topicAttempts"] == 2
    assert "private" not in json.dumps(progress)
    builder.b2_storage.get_json.assert_not_awaited()


@pytest.mark.anyio
async def test_existing_papers_use_scoring_and_ignore_unavailable_or_changed_results(library, monkeypatch):
    row = dict(correct=1, wrong=1, quiz_id="paper", response_stream="1:2|2:3|0:0|1:2", sections={})
    builder.db.select.return_value = ([row, {**row, "wrong": 2}, {**row, "quiz_id": "missing"}], None)
    man = {"meta": {"qualifying_sections": ["Typing"], "section_order": ["Maths", "Typing"]},
           "pack_keys": ["test-pack"], "sections": {
               "Maths": [[1, "a"], [2, "b"], [3, "a"]], "Typing": [[4, "c"]]}}
    resolve = AsyncMock(side_effect=lambda qid, user_id: (man if qid == "paper" else None, None))
    monkeypatch.setattr(chat.answer_access, "resolve_manifest", resolve)
    monkeypatch.setattr(chat.attempt_scoring, "load_overrides", AsyncMock(return_value={}))
    builder.b2_storage.get_json.return_value = {
        "a": {"answer": "1", "topic": {"en": "Ratios"}, "solution_text": "never return this"},
        "b": {"answer": "1", "topic": "Ratios"},
        "c": {"answer": "1", "topic": "Typing speed"},
    }
    progress = await chat.recent_progress(library)
    assert progress["topics"] == [dict(name="Ratios", right=1, wrong=1, skipped=1, accuracy=50)]
    assert progress["topicAttempts"] == 1
    assert "never return" not in json.dumps(progress)
    resolve.assert_any_await("paper", user_id="student")
    assert resolve.await_count == 2
    monkeypatch.setattr(catalog_policy, "enforce_effective_quiz_access", AsyncMock(side_effect=HTTPException(402)))
    assert (await chat.recent_progress(library))["topics"] == []


def test_advanced_prompt_and_changes():
    _, draft = plan(Turn(intent="quiz", message="SSC CGL और CHSL के 2022 से 2026 तक Discount के सबसे ज्यादा repeat होने वाले 30 unique questions दो"))
    assert (draft.exam, draft.exams, draft.count) == ("cgl", ["chsl"], 30)
    assert draft.unique and draft.repeated and draft.topic == "discount"
    assert [draft.year,*draft.years] == ["2022","2023","2024","2025","2026"]
    _, changed = plan(Turn(intent="quiz", message="Make it hard", draft=draft))
    assert changed.difficulty == "hard" and changed.topic == "discount" and changed.years == draft.years
    for message, topic, cnt in [
        ("मुझे डिस्काउंट के १५ सवाल दो","discount",15),
        ("20 Discont questions","discount",20),
        ("10 questions on time and work", "time work",10),
        ("11 discount and percentage questions","discount, percentage",11),
    ]:
        _, draft=plan(Turn(intent="quiz",message=message))
        assert (draft.topic, draft.count) == (topic,cnt)
    with pytest.raises(HTTPException):
        plan(Turn(intent="quiz",message="10 discount questions 2026 to 2022"))


@pytest.mark.anyio
async def test_pattern_and_smart_filters(library):
    path,_ = bank_search.snapshot()
    with sqlite3.connect(path) as conn:
        conn.execute("UPDATE questions SET pattern='shared' WHERE uid IN ('0','1','3')")
    async def preview(message, **kwargs):
        return await chat.chat(Turn(intent="quiz",message=message,**kwargs),Response(),library)
    result=await preview("10 unique most repeated questions on discount from CGL and CHSL 2024-2026")
    assert result["available"]==2 and result["questions"][0]["repeatCount"]==3
    similar=await preview("5 questions like this one",anchor="0")
    assert similar["available"]==2
    assert not any("20 % 10 %" in q["text"] for q in similar["questions"])
    assert (await preview("5 questions like this one",anchor="unknown"))["available"]==0
    assert (await preview("10 questions on discount and algebra"))["available"]==4
    assert (await preview("10 questions on markdown",concepts=["discount"]))["available"]==4
    assert (await preview("5 hard discount questions"))["available"]==0
    assert (await preview("5 diagram discount questions"))["available"]==0
    assert (await preview("5 tier 2 discount questions"))["available"]==0
    assert (await preview("10 questions on discount 2026"))["available"]==0
    library.is_paid=False
    library.active_pkgs=set()
    assert (await preview("5 questions like this one",anchor="0"))["available"]==0


@pytest.mark.anyio
async def test_personal_filters_and_revision(library,monkeypatch):
    from app.routers import mistakes, saved
    monkeypatch.setattr(saved,"get_saved_tree",AsyncMock(return_value={"items":[{"quid":"2"}]}))
    monkeypatch.setattr(mistakes,"get_mistakes_overview",AsyncMock(return_value={"mistakes":[
        {"quid":"0","wrongCount":0,"isTimeSink":True,"resolved":False},
        {"quid":"1","wrongCount":1,"isTimeSink":False,"resolved":False,"lastAt":"2020-06-01"},
        {"quid":"2","wrongCount":1,"isTimeSink":True,"resolved":True}
    ]}))
    async def preview(message):
        return await chat.chat(Turn(message=message,intent="quiz"),Response(),library)
    assert (await preview("10 saved questions"))["available"]==1
    assert (await preview("10 slow questions"))["available"]==1
    assert (await preview("Yesterday's mistakes quiz"))["available"]==0
    assert (await preview("Meri galtiyon se 10 sawal banao"))["available"]==1
    with pytest.raises(HTTPException):
        await preview("Quiz me on my weak topics")
    monkeypatch.setattr(chat,"recent_progress",AsyncMock(return_value={"topics":[
        {"name":"Discount","right":1,"wrong":3,"accuracy":25}],"accuracy":25}))
    assert (await preview("Quiz me on my weak topics"))["available"]==4
    fallback=await preview("10 adaptive questions on discount")
    assert fallback["level"]=="all" and fallback["unrated"]==4


@pytest.mark.anyio
async def test_peer_stats_do_not_guess_or_mix_papers(library):
    builder.db.select.return_value=([dict(quiz_id="p",local_id="1",correct_count=1,wrong_count=4),
                                    dict(quiz_id="p",local_id="2",correct_count=1,wrong_count=0)],None)
    candidates=[(1,"x","p","s","1"),(1,"y","p","s","2"),(1,"z","other","s","1")]
    assert await bank_search.rated_matches(candidates,"hard")==([candidates[0]],2)
    assert await bank_search.rated_matches(candidates,"easy")==([],2)


@pytest.mark.anyio
async def test_saved_indexed_question_rechecks_user_and_masks_answer(library,monkeypatch):
    from app.routers import saved
    uid = "bank-" + "a"*24
    path,_ = bank_search.snapshot()
    with sqlite3.connect(path) as conn:
        conn.execute("UPDATE questions SET uid=? WHERE uid='0'", (uid,))
    monkeypatch.setattr(saved,"get_settings",lambda:SimpleNamespace(strg_enabled=True))
    monkeypatch.setattr(saved,"get_saved_tree", AsyncMock(return_value={"items":[{"quid":uid}]}))
    monkeypatch.setattr(saved,"get_answer_access",AsyncMock(return_value=SimpleNamespace(
        full=False,earned_quids=set(),practice_quids=set())))
    monkeypatch.setattr(saved.b2_storage,"get_json",AsyncMock(return_value={
        uid:{"question":"Discount","answer":"4","solution_text":"hidden"}}))
    req=saved.QuidsReq(quids=[uid])
    result=await saved.hydrate_saved_questions(req,library)
    assert result["questions"][uid]["question"]=="Discount" and uid in result["answersWithheld"]
    assert "hidden" not in json.dumps(result)
    saved.get_saved_tree.return_value={"items":[]}
    assert not (await saved.hydrate_saved_questions(req,library))["questions"]
    library.is_paid=False
    assert not (await saved.hydrate_saved_questions(req,library))["questions"]
    saved.b2_storage.get_json.assert_awaited_once()


@pytest.mark.anyio
async def test_mistake_review_needs_earned_answer_and_uses_correction(library,monkeypatch):
    from app.routers import mistakes
    record=dict(quid="0",myAns="1",lastAt="2026-10-05",wrongCount=1,resolved=False,topic="Discount",
                subject="Maths",quizTitle="Practice")
    monkeypatch.setattr(mistakes,"get_mistakes_overview",AsyncMock(return_value={"mistakes":[record]}))
    access=SimpleNamespace(full=False,earned_quids=set())
    monkeypatch.setattr(chat.answer_access,"get_answer_access",AsyncMock(return_value=access))
    turn=Turn(message="Review one mistake",intent="mistake")
    assert (await chat.chat(turn,Response(),library))["cards"]==[]
    access.earned_quids.add("0")
    first=(await chat.chat(turn,Response(),library))["cards"][0]
    assert first["selected"]=="A" and first["choice"]=="E" and first["answer"]=="Corrected"
    record["resolved"]=True
    assert (await chat.chat(turn,Response(),library))["cards"]==[]


@pytest.mark.anyio
async def test_transcribed_question_stays_out_of_manifest(library):
    import hashlib
    path, _ = bank_search.snapshot()
    digest = hashlib.sha256(b"successive discount # % # %").hexdigest()[:24]
    with sqlite3.connect(path) as conn:
        conn.execute("UPDATE questions SET pattern=? WHERE uid!='2'", (digest,))
    turn = Turn(intent="scan", message="Successive discount 2025% 13%")
    preview = await chat.chat(turn, Response(), library)
    assert preview["available"] == 3 and preview["scanMode"] == "pattern"
    assert preview["draft"]["year"] == "" and "2025% 13%" not in json.dumps(preview)
    assert "hidden" not in json.dumps(preview)
    search = Turn(intent="scan", message="successive discount", scanMode="similar")
    assert (await chat.chat(search, Response(), library))["available"] >= 3
    library.active_pkgs = {"rrb"}
    assert (await chat.chat(turn, Response(), library))["manifest"] is None
    builder.db.select.return_value = ([{"resume_state":{"runMode":"cbt"}}], None)
    with pytest.raises(HTTPException) as exc:
        await chat.chat(turn, Response(), library)
    assert exc.value.status_code == 403


@pytest.mark.anyio
async def test_practice_pool_and_check_keep_engine_access_controls(library, monkeypatch):
    from app.routers import quizzes
    preview = await chat.chat(Turn(intent="quiz", message="5 discount questions"), Response(), library)
    saved = await builder.save_custom_mock(builder.SaveCustomMockReq(title="Practice", manifest=preview["manifest"]), library)
    manifest = builder.db.insert.await_args.args[1]["manifest"]
    async def select(table, **kwargs):
        if table=="custom_mocks":
            assert kwargs["filters"]["user_id"]=="eq.student"
            return [{"manifest":manifest}],None
        if table=="question_stats":
            return [{"quiz_id":"BANK-ssc-topic-discount","local_id":"0","correct_count":2,"wrong_count":6}],None
        return [],None
    monkeypatch.setattr(builder.db, "select", select)
    monkeypatch.setattr(quizzes, "load_overrides", overrides.load_overrides)
    monkeypatch.setattr(quizzes, "enforce_rate_limit", AsyncMock())
    lock = AsyncMock()
    monkeypatch.setattr(quizzes, "mark_key_ttl", lock)
    response = Response()
    items = (await chat.practice_pool(saved["id"], response, library))["questions"]
    assert len(items)==4 and response.headers["Cache-Control"]=="private, no-store"
    assert all("answer" not in q and "solution_text" not in q for q in items)
    question = next(q for q in items if q["quid"]=="0")
    assert question["level"] == 3
    req = quizzes.CheckQuestionReq(lid=question["id"],quid="0",runMode="practice_notimer")
    checked = await chat.practice_check(saved["id"], req, Response(), library)
    assert checked["answer"]=="5"
    lock.assert_awaited()
    req.quid="invalid"
    with pytest.raises(HTTPException) as exc:
        await chat.practice_check(saved["id"],req,Response(),library)
    assert exc.value.status_code==404
    library.active_pkgs={"rrb"}
    with pytest.raises(HTTPException) as exc:
        await chat.practice_pool(saved["id"],Response(),library)
    assert exc.value.status_code==402
    monkeypatch.setattr(chat.material_search,"can_read_materials",AsyncMock(return_value=False))
    with pytest.raises(HTTPException) as exc:
        await chat.practice_check(saved["id"],req,Response(),library)
    assert exc.value.status_code==403


@pytest.mark.anyio
async def test_insights_are_personal_bounded_and_use_only_answered_times(library, monkeypatch):
    monkeypatch.setattr(chat, "ensure_study", AsyncMock())
    row = dict(quiz_id="paper", correct=1, wrong=1, time_taken=75, response_stream="1:10|2:50|0:15",
               resume_state={"topicCounts":{"Discount":{"right":1,"wrong":1}}, "private":"not for display"},
               sections={"Maths":{"correct":1,"wrong":1,"unattempted":1}})
    builder.db.select.return_value = ([row, row, {"quiz_id":"private-test"}], None)
    res = Response()
    result = await chat.insights(res, library)
    kwargs = builder.db.select.call_args.kwargs
    assert kwargs["filters"] == {"user_id":builder.db.eq_(library.id),"status":"eq.completed"}
    assert kwargs["limit"] == 10 and "no-store" in res.headers["cache-control"]
    assert result["tagged"] == 2 and result["mistakes"][0]["missedTests"] == 2
    assert result["tests"][0]["accuracy"] == 50 and result["tests"][0]["avg"] == 30
    assert result["tests"][0]["slow"] == 1 and result["tests"][2]["avg"] is None
    assert result["tests"][0]["sections"][0]["skipped"] == 1
    assert "private" not in str(result) and "response_stream" not in str(result)


@pytest.mark.anyio
async def test_trends_filter_before_counting_and_remove_mirrors(library, monkeypatch):
    with sqlite3.connect(bank_search.snapshot()[0]) as conn:
        conn.execute("INSERT INTO questions SELECT * FROM questions WHERE uid='1'")
        conn.execute("UPDATE questions SET yr='2024' WHERE uid='2'")
    result = await chat.exam_trends(Response(), "cgl", "", library)
    assert result["total"] == result["tagged"] == 3
    assert result["topics"] == [{"name":"Discount","count":3,"years":{"2025":2,"2024":1}}]
    assert (await chat.exam_trends(Response(),"cgl","2024",library))["total"] == 1
    with pytest.raises(HTTPException):
        await chat.exam_trends(Response(),"cgl","all",library)
    monkeypatch.setattr(catalog_policy,"enforce_effective_quiz_access",AsyncMock(side_effect=HTTPException(403)))
    assert (await chat.exam_trends(Response(),"cgl","",library))["topics"] == []
    library.is_paid = False
    assert not (await chat.exam_trends(Response(),"chsl","",library))["years"]


@pytest.mark.anyio
async def test_guided_uses_existing_signed_preview_and_live_lock(library):
    turn = Turn(message="Practice", intent="guided",draft={"exam":"chsl","topic":"Discount","count":5})
    result=await chat.chat(turn,Response(),library)
    assert len(result["questions"]) == 1 and result["manifest"]["meta"]["_builder_sig"]
    builder.db.select.return_value = ([{"resume_state":{"runMode":"cbt"}}],None)
    for call in [chat.insights(Response(),library), chat.exam_trends(Response(),"cgl","",library), chat.chat(turn,Response(),library)]:
        with pytest.raises(HTTPException) as exc:
            await call
        assert exc.value.status_code==403


@pytest.mark.anyio
async def test_daily_mixed_practice_uses_bounded_sample(library, monkeypatch):
    path, _ = bank_search.snapshot()
    with sqlite3.connect(path) as conn:
        template = conn.execute("SELECT * FROM questions WHERE uid='0'").fetchone()
        conn.executemany("INSERT INTO questions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                         ((*template[:12], str(i), template[13]) for i in range(4, 50010)))
    observed = []
    original=bank_search.sql_matches
    def record(*args):
        rows=original(*args)
        observed.append([r[1] for r in rows])
        return rows
    monkeypatch.setattr(bank_search,"sql_matches",record)
    turn=Turn(message="Mixed practice", intent="guided",draft={"exam":"cgl","count":1})
    for _ in range(2):
        result=await chat.chat(turn,Response(),library)
        assert result["dailySample"] and len(result["questions"])==1
    assert len(observed[0])==800 and observed[0]==observed[1]
