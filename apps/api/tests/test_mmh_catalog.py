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


def test_collect_tests_reads_single_dict_item():
    node = {
        "children": [
            {
                "id": "math",
                "children": [
                    {
                        "id": "num-sys",
                        "items": {
                            "id": "SSC-SUB-26-CPO-MATH-NUMBER-SYSTEM",
                            "title": "CPO 2026 Number System",
                            "totalQs": 17,
                            "type": "free",
                        },
                    }
                ],
            }
        ]
    }
    out = {}
    mmh_catalog.collect_tests(node, "ssc", ["ssc", "exam-ssc-sub"], out, exam_id="exam-ssc-sub", src_file="ssc-sub-cpo-2026.json")
    rec = out.get("SSC-SUB-26-CPO-MATH-NUMBER-SYSTEM|")
    assert rec is not None
    assert rec["qs"] == 17
    assert rec["type"] == "free"
    assert rec["exam"] == "exam-ssc-sub"


def test_check_whats_new_resolves_subpath_and_filters_known(monkeypatch):
    async def fake_wn():
        return [
            {
                "title": "SSC CPO 2026 CHAPTER WISE PYQ MOCK",
                "link": "/exams/mocks.html?exam-ssc-sub&b=ssc&p=2026/cpo",
                "date": "2026-12-15",
                "badge": "NEW",
            }
        ]

    async def fake_fetch(name):
        if name.endswith("/ssc.json"):
            return {"items": [{"id": "exam-ssc-sub", "src": "v2/exam-ssc-sub-data.json"}]}
        if name.endswith("exam-ssc-sub-data.json"):
            return {
                "children": [
                    {
                        "id": "2026",
                        "children": [
                            {"id": "cpo", "src": "ssc-sub-cpo-2026.json"},
                        ],
                    }
                ]
            }
        if name.endswith("ssc-sub-cpo-2026.json"):
            return {
                "children": [
                    {
                        "id": "math",
                        "items": [
                            {"id": "CPO-NEW-1", "title": "New CPO", "totalQs": 17, "type": "paid"},
                            {"id": "CPO-OLD-1", "title": "Old CPO", "totalQs": 10, "type": "free"},
                        ],
                    }
                ]
            }
        return None

    monkeypatch.setattr(mmh_catalog, "fetch_whats_new", fake_wn)
    monkeypatch.setattr(mmh_catalog, "fetch_mmh_doc", fake_fetch)

    res = asyncio.run(mmh_catalog.check_whats_new({"CPO-OLD-1"}))
    assert len(res["items"]) == 1
    it = res["items"][0]
    assert it["id"] == "CPO-NEW-1"
    assert it["whats_new"] is True
    assert it["kind"] == "subject"
    assert it["src_file"] == "ssc-sub-cpo-2026.json"


def test_covered_normalizes_case_and_section_spacing():
    known = {"cgl-mock-1-part1", "ssc-cpo-2026-math"}
    assert mmh_catalog._covered({"id": "CGL-MOCK-1", "section": "PART 1"}, known) is True
    assert mmh_catalog._covered({"id": "SSC-CPO-2026-MATH", "section": ""}, known) is True
    assert mmh_catalog._covered({"id": "CGL-MOCK-99", "section": ""}, known) is False
