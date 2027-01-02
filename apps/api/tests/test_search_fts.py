"""FTS must narrow candidates without changing the existing search results."""
from contextlib import closing
from types import SimpleNamespace
import sqlite3

import pytest

from app.services import bank_search, search_fts
from app.services.question_finder import _clean, _terms, _TOKEN


@pytest.fixture
def snapshots(tmp_path):
    legacy, indexed = tmp_path / "old.sqlite", tmp_path / "new.sqlite"
    # Interleaved sources exercise both ordinary row order and the src_idx
    # order used for exam-filtered chat. The locked copy must never appear.
    rows = [
        ("C", "hindi", "लाभ पर छूट १०.५० %"),
        ("A", "offer", "discount 10.50 %"),
        ("locked", "denied", "discount"),
        ("B", "short", "train cross platform"),
        ("A", "full", "train cross speed platform"),
        ("C", "loose", "train speed platform"),
        ("B", "math", "2.5 × 3 ÷ 4 + 5 - 6"),
        ("A", "reverse", "3 × 2.5 ÷ 4 + 5 - 6"),
        ("B", "concept", "simple interest"),
        ("A", "choice", "select option"),
        ("C", "literal", "AND OR NOT"),
    ]
    with closing(sqlite3.connect(legacy)) as db:
        db.executescript("""
            CREATE TABLE questions(src,sec,lid,uid,pack,subject,topic,exam,yr,stem,terms,diagram,fp,pattern);
            CREATE INDEX src_idx ON questions(src);
        """)
        for src, uid, raw in rows:
            tokens = _TOKEN.findall(_clean(raw))
            terms = _terms(tokens)
            if uid == "choice":
                terms |= {"discount"}  # Indexed only from a distractor.
            db.execute("INSERT INTO questions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
                src, "Maths", uid, uid, "pack", "Maths", "", "cgl", "2025" if src != "C" else "2024",
                " " + " ".join(tokens) + " ", " " + " ".join(sorted(terms)) + " ",
                int(uid == "offer"), uid, uid,
            ))
        db.commit()
        with closing(sqlite3.connect(indexed)) as copy:
            db.backup(copy)
            search_fts.rebuild(copy)
            copy.commit()
    return legacy, indexed


def matches(path, query, *, mode="similar", strict=False, concepts=(), phrases=None, personal=None,
            allowed="ABC", seen=(), **filters):
    bp = SimpleNamespace(onlyWithDiagram=False, exams=[], years=[], excludedTests=[],
                         excludeAttempted=False, onlyMistakes=False)
    vars(bp).update(filters)
    finder = SimpleNamespace(query=query, mode=mode, concepts=concepts, strictTopic=strict,
                             groupPatterns=False, source="", library="")
    if phrases is not None:
        finder.chat = SimpleNamespace(tier="", exam="", anchor="")
        finder.phrases = phrases
        finder.personal = personal
    sources = {src: ({}, None) for src in allowed}
    return bank_search.sql_matches(path, sources, bp, SimpleNamespace(subject="ALL"), finder,
                                   None, set(), set(), set(seen))


@pytest.mark.parametrize(("query", "options", "expected"), [
    ("छूट 10.50 %", {"mode": "exact"}, ["hindi"]),
    ("2.5 × 3 ÷ 4 + 5 - 6", {"mode": "exact"}, ["math"]),
    ("2.5 × 3 ÷ 4 + 5 - 6", {}, ["math"]),
    ("AND OR NOT", {"mode": "exact"}, ["literal"]),
    ("छूट", {}, ["hindi", "offer", "choice"]),
    ("discount", {"strict": True}, ["hindi", "offer"]),
    ("train cross speed platform", {}, ["short", "full", "loose"]),
    ("train cross speed platform", {"strict": True}, ["full"]),
    ("discount", {"concepts": ["simple interest"]}, ["hindi", "offer", "concept", "choice"]),
    ("discount", {"allowed": "AB", "onlyWithDiagram": True}, ["offer"]),
    ("discount", {"years": ["2025"], "seen": ["choice"]}, ["offer"]),
    ("discount", {"allowed": ""}, []),
    ("discount", {"phrases": ["discount", "train speed"], "concepts": ["simple interest"],
                  "exams": ["cgl"]}, ["offer", "full", "choice", "concept", "hindi", "loose"]),
    ("discount", {"phrases": ["discount"], "personal": ["hindi", "denied"]}, ["hindi"]),
    ("unmatchedword", {}, []),
])
def test_index_matches_legacy_rows_and_order(snapshots, monkeypatch, query, options, expected):
    legacy, indexed = snapshots
    baseline = matches(legacy, query, **options)
    assert [row[5] for row in baseline] == expected
    trace = []
    connect = bank_search.connect

    def traced(path):
        db = connect(path)
        db.set_trace_callback(trace.append)
        return db

    monkeypatch.setattr(bank_search, "connect", traced)
    assert matches(indexed, query, **options) == baseline
    # Parity alone would also pass if SQLite silently fell back on every lookup.
    assert any(" MATCH " in sql.upper() for sql in trace)


def test_missing_index_after_old_snapshot_still_scans(snapshots):
    legacy, _ = snapshots
    with closing(bank_search.connect(legacy)) as db:
        rows = search_fts.execute(db, "SELECT uid FROM questions WHERE instr(stem,?)",
                                  [" simple interest "], [({"simple", "interest"}, 2)])
        assert list(rows) == [("concept",)]


def test_unusable_alternative_does_not_discard_hits():
    assert search_fts.expression([({"train"}, 1), ({'a" OR *'}, 1)]) is None
    assert search_fts.expression([({"train", "*"}, 1)]) is None


def test_rebuild_refreshes_old_postings(snapshots):
    _, indexed = snapshots
    with closing(sqlite3.connect(indexed)) as db:
        db.execute("UPDATE questions SET stem=' newterm ', terms=' newterm ' WHERE uid='concept'")
        db.commit()
        db.execute("VACUUM")
        search_fts.rebuild(db)
        db.commit()
    assert not matches(indexed, "simple interest", mode="exact")
    assert [row[5] for row in matches(indexed, "newterm")] == ["concept"]


def test_snapshot_checks_verify_real_postings_and_capacity(snapshots, monkeypatch, tmp_path):
    _, indexed = snapshots
    with closing(bank_search.connect(indexed)) as db:
        search_fts.verify(db)
    info = {"schema": 1, "digest": "3"*64, "stats": {"snapshotBytes": 100}}
    monkeypatch.setattr(bank_search, "_cache", None)
    monkeypatch.setattr(bank_search.tempfile, "gettempdir", lambda: str(tmp_path))
    assert bank_search.search_readiness(info) == "scan"
    info["stats"]["questionFts"] = search_fts.VERSION
    assert bank_search.search_readiness(info) == "fts5"
    monkeypatch.setattr(bank_search.shutil, "disk_usage", lambda path: SimpleNamespace(free=20))
    assert bank_search.search_readiness(info) == "fts5-memory"
    info["stats"]["snapshotBytes"] = 2**31
    assert bank_search.search_readiness(info) == "insufficient space"
    info["stats"]["snapshotBytes"] = 100
    monkeypatch.setattr(bank_search, "_cache", (0, indexed, {}))
    assert bank_search.search_readiness(info) == "fts5"
    with closing(sqlite3.connect(indexed)) as db:
        db.execute("INSERT INTO questions(stem,terms) VALUES(' discount ',' discount ')")
        with pytest.raises(ValueError, match="coverage mismatch"):
            search_fts.verify(db)


def test_memory_reader_matches_file_and_legacy_scans(snapshots):
    from app.services.search_memory import MemorySnapshot

    for path in snapshots:
        data = path.read_bytes()
        image = MemorySnapshot(path, len(data), [data])
        for query in ("discount", "simple interest", "छूट", "train speed", "2.5 × 3"):
            assert matches(path, query) == matches(image, query)
        assert matches(path, "train", phrases=["train"], exams=["cgl"]) == matches(image, "train", phrases=["train"], exams=["cgl"])
