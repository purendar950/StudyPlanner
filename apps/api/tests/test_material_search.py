import asyncio
import sqlite3
import zlib
from types import SimpleNamespace
from unittest.mock import AsyncMock

from app.services import material_search as ms


def test_resources_are_filtered_before_count_and_page(tmp_path):
    path = tmp_path / "resources.db"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE resources(kind, access, title, url, excerpt, terms)")
        for scope in ["public"]*7 + ["paid", "ssc", "railway", "maths", "unknown"]:
            db.execute("INSERT INTO resources VALUES (?,?,?,?,?,?)",
                       ("formula",scope,scope,"/maths-pyqs",zlib.compress(b"Discount example")," discount example "))
    req = ms.MaterialQuery(query="discount ke 10 sawal do")
    user = SimpleNamespace(is_paid=False,active_pkgs=set())
    first = ms.lookup(path,user,req)
    assert first["total"]==7 and first["nextOffset"]==6
    req.offset=6
    assert len(ms.lookup(path,user,req)["items"])==1
    user.is_paid=True
    user.active_pkgs={"rrb"}
    items=ms.lookup(path,user,req)["items"]
    assert {r["title"] for r in items}=={"public","paid","railway","maths"}
    assert all("board=railway" in r["url"] for r in items if r["title"] in {"railway","maths"})
    assert not ms.lookup(path,user,ms.MaterialQuery(query="example discount",exact=True))["total"]
    assert not ms.lookup(path,user,ms.MaterialQuery(query="discount",kind="news"))["total"]


def test_private_library_and_timed_exam(monkeypatch):
    user = SimpleNamespace(id="alice",is_paid=True)
    async def all_rows(table,select,filters,**kwargs):
        assert filters == {"user_id":"eq.alice"}
        if table=="course_enrollments":
            return [{"id":"a","title":"Maths"}]
        assert table=="course_videos"
        return [{"enrollment_id":"a","youtube_video_id":"v","title":"Percentages"}]

    async def select(table,select,filters,**kwargs):
        assert filters["user_id"]=="eq.alice"
        if table=="attempts":
            return [],None
        return [{"enrollment_id":"a","video_id":"v","content_html":"<b>discount</b> example"},
                {"enrollment_id":"x","video_id":"v","content_html":"discount from a different course"}],None

    monkeypatch.setattr(ms.db,"select_all",all_rows)
    monkeypatch.setattr(ms.db,"select",select)
    req=ms.MaterialQuery(query="discount",kind="personal")
    result=asyncio.run(ms.search(user,req))
    assert result["total"]==1 and result["items"][0]["text"]=="discount example"
    monkeypatch.setattr(ms.db,"select",AsyncMock(return_value=([{"resume_state":{"runMode":"cbt"}}],None)))
    assert not asyncio.run(ms.search(user,req))["items"]
    assert not asyncio.run(ms.search(user,ms.MaterialQuery(query="discount")))["items"]


def test_problem_values_preserved():
    assert ms.clean_query("20% then 10% discount")=="20% then 10% discount"
    assert ms.clean_query("discount ke 10 sawal do")=="discount"
