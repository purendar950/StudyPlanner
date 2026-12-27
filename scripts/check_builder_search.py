"""Exercise real private packs using isolated test identities and no production accounts."""
import asyncio
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock
from app.routers import builder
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
    overrides.load_overrides=AsyncMock(return_value={})
    catalog_policy.db.select_all=AsyncMock(return_value=[])
    user=SimpleNamespace(id="test-only",active_pkgs=["all"],is_paid=True)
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
    combined=await builder._assemble_mock(bp,user,builder.FindQuestionsReq(query="discount",includeMaterials=True,globalSearch=True,pageSize=2))
    assert combined["report"]["search"]["materials"]["total"]>0 and combined["report"]["totalMatched"]==2
    print("Combined search passed")
    user.active_pkgs=[]
    user.is_paid=False
    req=builder.FindQuestionsReq(query="discount",source="ssc",globalSearch=True)
    assert (await builder._assemble_mock(bp,user,req))["report"]["totalMatched"]==0
    assert not (await material_search.search(user,material_search.MaterialQuery(query="Indica",kind="fact")))["total"]
    print("Free account isolation passed")


asyncio.run(main())
