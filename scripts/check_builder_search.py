"""Exercise real private packs using isolated test identities and no production accounts."""
import asyncio
from contextlib import closing
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock
from fastapi import Response
from app.routers import builder, study_chat
from app.services import search_fts
from search_banks import question_routes
from app.services.chat_plan import Turn
from app.services import bank_search, overrides, catalog_policy, material_search
from app.services.quiz_assembler import assemble_question_bank_v4


async def main():
    client=bank_search.b2_storage._get_client()
    pages=client.s3.get_paginator("list_objects_v2").paginate(Bucket="studyplanner", Prefix="private/qb/indexed/")
    packs=[o for page in pages for o in page.get("Contents",[])]
    print("Private packs",len(packs),"bytes",sum(o["Size"] for o in packs))
    if not client.s3.list_objects_v2(Bucket="studyplanner",Prefix="private/search/current.json").get("Contents"):
        raise RuntimeError("Snapshot publication pending")
    start=time.monotonic()
    path,stats=await asyncio.to_thread(bank_search.snapshot)
    print("Verified snapshot",stats,"bytes",path.stat().st_size,"cold seconds",round(time.monotonic()-start,2))
    from app.routers.study_banks import BANKS
    with closing(bank_search.connect(path)) as db:
        sources = dict(db.execute("SELECT src, count(*) FROM questions GROUP BY src"))
        expected = {"BANK-" + route.replace("/", "-") for route, _ in question_routes(BANKS)}
        assert stats["questionFts"] == search_fts.VERSION and stats["snapshotBytes"] == path.stat().st_size
        search_fts.verify(db)
        print("FTS5 search matches scan results", stats["questionFts"])
        assert expected.issubset(sources), "Missing a topic bank"
        assert sum(sources.values()) == stats["rows"]
        for board in ("ssc", "railway", "english", "ga"):
            entries = [n for src,n in sources.items() if src.startswith(f"BANK-{board}-")]
            print("Bank coverage",board,"sources",len(entries),"questions",sum(entries))
            assert entries
        print("Paper entries", sum(n for src,n in sources.items() if not src.startswith("BANK-")))
        assert dict(db.execute("SELECT kind, count(*) FROM resources GROUP BY kind")) == stats["materials"]
    overrides.load_overrides=AsyncMock(return_value={})
    catalog_policy.db.select_all=AsyncMock(return_value=[])
    user=SimpleNamespace(id="test-only",role="student",active_pkgs=["all"],is_paid=True)
    bp=builder.QuizBlueprint(sections=[builder.BlueprintSection(name="Matches")],shuffle=False)
    for query,source in [("discount","ssc"),("discount","railway"),("synonym","english"),("history","ga"),("train","")]:
        req=builder.FindQuestionsReq(query=query,source=source,globalSearch=True,pageSize=3)
        start=time.monotonic()
        result=await builder._assemble_mock(bp,user,req)
        n=result["report"]["totalPoolMatched"]
        print("Scope",source or "all","distinct hits",n,"seconds",round(time.monotonic()-start,2))
        assert n>0
        man=result["manifest"]
        assert builder._verify_builder_manifest(user.id,man)
        await catalog_policy.enforce_effective_quiz_access("CUSTOM-check",man,user)
        assert all(not q["answer"] for q in result["quiz"]["sections"]["Matches"])
        bodies={}
        for key in man["pack_keys"]:
            bodies.update(await builder.b2_storage.get_json("private",key))
        full=assemble_question_bank_v4(man,bodies)
        assert all(q.get("answer") for q in full["sections"]["Matches"])
    catalog_policy.db.select=AsyncMock(return_value=([],None))
    for kind,query in [("lesson","History"),("fact","Indica"),("formula","Discount"),("word","Abandon"),("news","India")]:
        data=await material_search.search(user,material_search.MaterialQuery(query=query,kind=kind))
        print("Materials",kind,"hits",data["total"])
        assert data["items"] and all(x["url"].startswith("/") for x in data["items"])
    hindi=await material_search.search(user,material_search.MaterialQuery(query="छूट",kind="formula"))
    assert hindi["items"] and all(x["url"].endswith("#formulas") for x in hindi["items"])
    combined=await builder._assemble_mock(bp,user,builder.FindQuestionsReq(query="discount",includeMaterials=True,globalSearch=True,pageSize=2))
    assert combined["report"]["search"]["materials"]["total"]>0 and combined["report"]["totalMatched"]==2
    print("Combined search passed")
    study_chat.enforce_rate_limit = AsyncMock()
    async def ask(message, draft=None):
        return await study_chat.chat(Turn(message=message, draft=draft), Response(), user)
    news = await ask("Sci tech current affairs all January to December 2026")
    assert news["news"]["section"] == "science-technology"
    assert len(news["news"]["months"]) == 12 and news["total"] == sum(m["count"] for m in news["news"]["months"])
    assert news["cards"] and all("-2026%3Ascience-technology%3A" in c["url"] for c in news["cards"])
    print("Sci-Tech 2026", news["total"], "updates through", news["news"]["latest"])
    fact = await ask("Who wrote Indica?")
    print("Chat citation count", len(fact["cards"]))
    assert any("megasthenes" in card.get("answer","").lower() for card in fact["cards"])
    assert "megasthenes" in fact["cards"][0].get("answer","").lower()
    formula = await ask("Show me successive discount formulas")
    assert formula["cards"] and formula["cards"][0]["kind"] == "formula"
    dockyard = await ask("Which Harappan site is known for its dockyard?")
    print("Dockyard reference found",any("lothal" in card.get("answer","").lower() for card in dockyard["cards"]))
    for message in ("SSC CGL discount ke 10 sawal do", "Make 5 English synonyms questions", "RRB NTPC 5 questions on discount"):
        quiz = await ask(message)
        print("Chat preview",quiz["draft"]["topic"],quiz["draft"]["exam"],len(quiz["questions"]),quiz["available"])
        assert quiz["questions"] and builder._verify_builder_manifest(user.id,quiz["manifest"])
        if quiz["draft"]["exam"] == "cgl":
            edited = await ask("Sirf successive discount, 8 minutes", quiz["draft"])
            print("Chat timed revision",len(edited["questions"]),edited["available"])
            assert edited["seconds"] == 480 and edited["questions"] and edited["draft"]["exam"] == "cgl"
            assert edited["draft"]["count"] == 10
            catalog_policy.db.insert = AsyncMock(return_value=[{"id":"simulated"}])
            save = builder.SaveCustomMockReq(title="Test",manifest=edited["manifest"])
            await builder.save_custom_mock(save, user)
            assert catalog_policy.db.insert.await_args.args[1]["manifest"]["sections"] == edited["manifest"]["sections"]
    print("Chat checks passed")
    user.active_pkgs=[]
    user.is_paid=False
    req=builder.FindQuestionsReq(query="discount",source="ssc",globalSearch=True)
    assert (await builder._assemble_mock(bp,user,req))["report"]["totalMatched"]==0
    assert not (await material_search.search(user,material_search.MaterialQuery(query="Indica",kind="fact")))["total"]
    print("Free account isolation passed")


asyncio.run(main())
