import asyncio
import gzip
import hashlib
import io
import json
import sqlite3
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.routers import builder
from app.services import bank_search, overrides


def test_snapshot_refresh_verifies_before_replacing_one_local_copy(monkeypatch, tmp_path):
    old = tmp_path / "old.sqlite"
    old.write_bytes(b"old")
    payload = gzip.compress(b"new snapshot")
    digest = hashlib.sha256(payload).hexdigest()
    pointer = {"digest": digest, "schema": 1, "stats": {"rows": 7}}
    data = bytes(len(payload))

    def get_object(**params):
        if params["Key"] == "search/current.json":
            return {"Body": io.BytesIO(json.dumps(pointer).encode())}
        start, end = map(int, params["Range"][6:].split("-"))
        block = data[start:end+1]
        return {"Body": io.BytesIO(block), "ContentLength": len(block)}

    client = SimpleNamespace(get_object=get_object, mapped=lambda args: args,
                             s3=SimpleNamespace(head_object=lambda **kw: {"ContentLength": len(data)}))
    monkeypatch.setattr(bank_search.b2_storage, "_get_client", lambda: client)
    monkeypatch.setattr(bank_search.tempfile, "gettempdir", lambda: str(tmp_path))
    monkeypatch.setattr(bank_search, "_cache", (0, old, {}))
    with pytest.raises(ValueError, match="Invalid search catalogue"):
        bank_search.snapshot()
    assert old.read_bytes() == b"old"
    data = payload
    create_file = bank_search.tempfile.NamedTemporaryFile

    def check_space(**kwargs):
        assert not old.exists()
        return create_file(**kwargs)

    monkeypatch.setattr(bank_search.tempfile, "NamedTemporaryFile", check_space)
    path, stats = bank_search.snapshot()
    assert path.read_bytes() == b"new snapshot" and stats == pointer["stats"]
    assert bank_search.snapshot() == (path, stats)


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
