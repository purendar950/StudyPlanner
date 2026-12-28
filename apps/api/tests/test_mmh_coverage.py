from app.core.static_catalog import public_snapshot
from app.services.catalog_policy import _load_prebuilt_access_index


def test_ssc_top_and_chapter_parts_match_search_and_access_rules():
    data = public_snapshot()
    rows = {row["test_id"]: row for row in data["builder"]}
    rules = _load_prebuilt_access_index()

    def visit(node):
        if isinstance(node, list):
            for child in node:
                yield from visit(child)
        elif isinstance(node, dict):
            if node.get("parts") and node.get("manualType"):
                yield node
            for child in node.values():
                yield from visit(child)

    for name in ("cgl-top-data", "selection-post-top-data", "steno-top-data", "cpo-top-data",
                 "ssc-sub-gd-2026", "ssc-sub-cpo-2026", "ssc-sub-2026"):
        entries = list(visit(data["docs"][f"catalog/v2/{name}.json"]))
        assert entries
        for entry in entries:
            tid = entry["id"]
            row = rows[tid]
            assert row["qs"] == sum(part["qs"] for part in entry["parts"]) > 0
            assert row["is_paid"] == (entry["type"] == "paid")
            assert row["exam"] != "alp"
            for i, part in enumerate(entry["parts"], 1):
                assert rules[f"{tid.lower()}-part-{i}"] == (part["type"], ["ssc"])
                if "-top-" in name:
                    assert part["type"] == "paid"


def test_vocabulary_access_and_complete_editions():
    rows = public_snapshot()["builder"]
    rules = _load_prebuilt_access_index()
    vocab = [row for row in rows if row["exam"] == "atoz-v"]
    assert len(vocab) >= 177
    for row in vocab:
        assert row["subject"] == "English" and row["qs"] > 0
        assert rules[row["test_id"].lower()][0] == "free"
    by_id = {row["test_id"]: row for row in rows}
    for tid, row in by_id.items():
        if tid.endswith("-FULL") and tid[:-5] in by_id and row["exam"] == "rrb-technician-gr1":
            assert row["qs"] == 100
            assert by_id[tid[:-5]]["qs"] == 45
