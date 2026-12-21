import asyncio

from app.services import mmh_catalog


def test_fetch_rejects_html(monkeypatch):
    async def fake_get(url, headers=None, timeout=None):
        class R:
            status_code = 200
            text = "<!DOCTYPE html><html></html>"
        return R()
    monkeypatch.setattr(mmh_catalog, "_http_get", fake_get)
    assert asyncio.run(mmh_catalog.fetch_mmh_doc("exams/v2/boards.json")) is None


def test_check_dedupes_and_skips_known(monkeypatch):
    async def fake_fetch(name):
        if name.endswith("boards.json"):
            return {"boards": [{"id": "ssc"}]}
        if name.endswith("/ssc.json"):
            return {"items": [{"id": "exam-a", "src": "exam-a-data.json"}]}
        if name.endswith("exam-a-data.json"):
            return {"items": [{"id": "TEST-1", "linkStr": "TEST-1&section=PART-1", "title": "T1", "qs": 25}]}
        return None
    monkeypatch.setattr(mmh_catalog, "fetch_mmh_doc", fake_fetch)

    known = asyncio.run(mmh_catalog.check_for_new({"TEST-1|PART-1"}))
    assert known["items"] == []
    # catalog "<id>-part-N" chips count as the same test
    alias = asyncio.run(mmh_catalog.check_for_new({"TEST-1-part-1"}))
    assert alias["items"] == []
    fresh = asyncio.run(mmh_catalog.check_for_new(set()))
    assert [i["id"] for i in fresh["items"]] == ["TEST-1"]
    assert fresh["items"][0]["section"] == "PART-1"


def test_collect_tests_reads_lists():
    node = {"lists": {"full_mocks": {"items": [{"id": "X-1", "title": "X", "qs": 100}]}}}
    out = {}
    mmh_catalog.collect_tests(node, "ssc", ["ssc"], out)
    assert "X-1|" in out and out["X-1|"]["qs"] == 100
