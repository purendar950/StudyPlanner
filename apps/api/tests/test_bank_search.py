import asyncio
import gzip
import hashlib
import json
import sqlite3
from types import SimpleNamespace
from unittest.mock import AsyncMock

from app.routers import builder
from app.services import bank_search, overrides


def test_question_paging_and_boundaries(monkeypatch, tmp_path):
    path = tmp_path / "sample.sqlite"
    tid = "BANK-ssc-topic-discount"
    meta = dict(id=tid,board="ssc",title="Discount",type="paid",pkg="ssc")
    pack = {}
    with sqlite3.connect(path) as c:
        c.execute("CREATE TABLE sources(id,meta)")
        c.execute("INSERT INTO sources VALUES (?,?)",(tid,json.dumps(meta)))
        c.execute("CREATE TABLE questions(src,sec,lid,uid,pack,subject,topic,exam,yr,stem,terms,diagram,fp,pattern)")
        for i in range(31):
            stem = f" discount {i} % "
            pack[str(i)] = dict(question={"en":stem},answer="1",solution_text={"en":"secret"})
        blob = gzip.compress(json.dumps(pack).encode())
        key = "qb/indexed/"+hashlib.sha256(blob).hexdigest()+".json.gz"
        for i,q in pack.items():
            c.execute("INSERT INTO questions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                      (tid,"Maths",i,i,key,"Maths","Discount","cgl","2025",q["question"]["en"]," discount ",0,i,"same"))
    monkeypatch.setattr(bank_search,"snapshot",lambda: (path,{"rows":31}))
    monkeypatch.setattr(builder,"get_settings",lambda: SimpleNamespace(strg_enabled=True,supabase_jwt_secret="test"))
    monkeypatch.setattr(builder,"_get_catalog_index",AsyncMock(return_value=[dict(test_id="x")]))
    monkeypatch.setattr(builder.b2_storage,"get_json",AsyncMock(return_value=pack))
    monkeypatch.setattr(overrides,"load_overrides",AsyncMock(return_value={}))
    user = SimpleNamespace(id="tester",active_pkgs=["railway"],is_paid=True)
    bp = builder.QuizBlueprint(sections=[builder.BlueprintSection(name="Matches")],shuffle=False)
    req = builder.FindQuestionsReq(query="discount",globalSearch=True)
    def run():
        return asyncio.run(builder._assemble_mock(bp,user,req))
    assert run()["report"]["totalMatched"]==0
    user.active_pkgs=["ssc"]
    first=run()
    assert first["report"]["search"]["nextOffset"]==25
    assert builder._verify_builder_manifest(user.id,first["manifest"])
    assert "secret" not in json.dumps(first)
    req.offset=25
    assert run()["report"]["totalMatched"]==6
    req.offset=0
    req.library="attempted"
    monkeypatch.setattr(builder,"_get_user_question_sets",AsyncMock(return_value=({"2","5"},set())))
    assert run()["report"]["totalMatched"]==2
    req.library=""
    req.groupPatterns=True
    req.offset=0
    assert run()["quiz"]["sections"]["Matches"][0]["repeatCount"]==31
