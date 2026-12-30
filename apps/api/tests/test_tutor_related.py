import asyncio
import json
import sqlite3
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.routers import ai, builder
from app.services import answer_access, bank_search, material_search, overrides


def test_model_parameters():
    req = ai.AiChatRequest(messages=[{"role": "user", "content": "Test"}])
    for name in ("openai/o3-mini", "o4-mini", "gpt-5.1"):
        payload = ai._chat_payload(req, name)
        assert payload["max_completion_tokens"] >= 3000
        assert "temperature" not in payload and "max_tokens" not in payload
    assert ai._chat_payload(req, "gpt-4o")["max_tokens"] == 1200


def test_related_index_access_and_keys(tmp_path, monkeypatch):
    path = tmp_path / "catalogue.sqlite"
    tid = "BANK-ssc-topic-discount"
    meta = dict(id=tid, board="ssc", title="Discount", type="paid", pkg="ssc")
    bank = {}
    with sqlite3.connect(path) as conn:
        conn.execute("CREATE TABLE sources(id,meta)")
        conn.execute("INSERT INTO sources VALUES (?,?)", (tid, json.dumps(meta)))
        conn.execute("CREATE TABLE questions(src,sec,lid,uid,pack,subject,topic,exam,yr,stem,terms,diagram,fp,pattern)")
        for uid, key in [("current","1"), ("copy","1"), ("blank","3"), ("missing",""), ("other","1"), ("valid","2")]:
            stem = f" discount {uid} "
            bank[uid] = dict(question={"en":stem}, option_1="one", option_2="two", option_3="  ", answer=key)
            conn.execute("INSERT INTO questions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                         (tid,"Maths",uid,uid,"mock-pack","Maths","Discount","cgl","2025",stem," discount ",0,"current" if uid=="copy" else uid,"same"))
    monkeypatch.setattr(ai, "enforce_rate_limit", AsyncMock())
    monkeypatch.setattr(answer_access, "get_answer_access", AsyncMock(return_value=answer_access.AnswerAccess()))
    monkeypatch.setattr(material_search, "can_read_materials", AsyncMock(return_value=True))
    monkeypatch.setattr(builder, "_get_catalog_index", AsyncMock(return_value=[]))
    monkeypatch.setattr(bank_search, "snapshot", lambda: (path, {"rows":6}))
    monkeypatch.setattr(overrides, "load_overrides", AsyncMock(return_value={"other":{"patch":{"answer":"2"}}}))
    read = AsyncMock(return_value=bank)
    monkeypatch.setattr(ai.b2_storage, "get_json", read)
    user = SimpleNamespace(id="student", role="student", active_pkgs=["railway"], is_paid=True)

    def fetch():
        return asyncio.run(ai.get_related_pyqs(quiz_id="", topic="Discount", subject="Maths", exclude="current",
                                              limit=3, board="", user=user))["items"]

    assert fetch() == []
    read.assert_not_called()
    user.active_pkgs = ["ssc"]
    items = fetch()
    assert {i["quid"] for i in items} == {"valid","other"}
    assert all(i["answer"] == "2" and i["sourceYear"] == "2025" for i in items)
    read.assert_awaited_once()
    monkeypatch.setattr(material_search, "can_read_materials", AsyncMock(return_value=False))
    with pytest.raises(HTTPException) as err:
        fetch()
    assert err.value.status_code == 403
    read.assert_awaited_once()
