from app.core.static_catalog import public_snapshot
from app.services.catalog_policy import _load_prebuilt_access_index


def test_railway_top_parts_are_searchable_and_paid():
    snapshot = public_snapshot()
    docs = snapshot["docs"]
    board = docs["catalog/v2/railway.json"]
    entry = board["items"][1]
    assert entry["id"] == "rrb-sub-top" and entry["paidOnly"]
    root = docs["catalog/v2/" + entry["src"]]
    rows = {row["test_id"]: row for row in snapshot["builder"] if row["exam"] == entry["id"]}
    rules = _load_prebuilt_access_index()
    visited = set()
    for year in root["children"]:
        year_doc = docs["catalog/v2/" + year["src"]]
        for subject in year_doc["children"]:
            for topic in subject["children"]:
                for item in topic["items"]:
                    tid = item["id"]
                    assert tid not in visited
                    visited.add(tid)
                    assert rules[tid.lower()] == ("paid", ["rrb"])
                    assert rows[tid]["is_paid"] and rows[tid]["year"] == year["id"]
                    assert rows[tid]["topic"] == topic["title"]
                    assert rows[tid]["qs"] == item["qs"]
    assert visited == set(rows)
    assert len(visited) == 260
