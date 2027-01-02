from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import gzip
import hashlib
import io
import json
import sqlite3
from types import SimpleNamespace

import apsw
from fastapi.testclient import TestClient
import pytest

from app.main import app
from app.routers import mmh_sync
from app.services import bank_search, search_fts
from app.services.search_memory import MemorySnapshot


def sample():
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("CREATE TABLE questions(src,stem,terms)")
        db.executemany("INSERT INTO questions VALUES (?,?,?)", [
            ("BANK-ssc-best-discount", " discount ", " discount "),
            ("BANK-other", " synonym ", " synonym "),
        ])
        search_fts.rebuild(db)
        db.commit()
        return db.serialize()


def test_shared_readers_and_expiry(tmp_path, monkeypatch):
    data = sample()
    payload = gzip.compress(data)
    pointer = {"digest": hashlib.sha256(payload).hexdigest(), "schema": 1,
               "stats": {"rows": 2, "questionFts": search_fts.VERSION, "snapshotBytes": len(data)}}
    reads = []

    def get_object(**params):
        if params["Key"] == "search/current.json":
            return {"Body": io.BytesIO(json.dumps(pointer).encode())}
        reads.append(params["Range"])
        start, end = map(int, params["Range"][6:].split("-"))
        chunk = payload[start:end+1]
        return {"Body": io.BytesIO(chunk), "ContentLength": len(chunk)}

    client = SimpleNamespace(get_object=get_object, mapped=lambda args: args,
                             s3=SimpleNamespace(head_object=lambda **kw: {"ContentLength": len(payload)}))
    monkeypatch.setattr(bank_search.b2_storage, "_get_client", lambda: client)
    monkeypatch.setattr(bank_search.tempfile, "gettempdir", lambda: str(tmp_path))
    monkeypatch.setattr(bank_search.shutil, "disk_usage", lambda _: SimpleNamespace(free=0))
    monkeypatch.setattr(bank_search, "_cache", None)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: bank_search.check_published_search(), range(8)))
    assert results == [{"mode": "fts5-memory", "rows": 2, "mathsBest": 1}] * 8
    image, stats = bank_search.snapshot()
    assert image.data.readonly
    bank_search._cache = (0, image, stats)
    assert bank_search.snapshot()[0] is image and len(reads) == 8
    assert not list(tmp_path.iterdir())
    with closing(bank_search.connect(image)) as db:
        with pytest.raises(apsw.ReadOnlyError):
            db.execute("DELETE FROM questions")
        search_fts.verify(db)
        # Existing readers continue working while a new snapshot replaces it.
        payload = gzip.compress(data, mtime=1)
        pointer["digest"] = hashlib.sha256(payload).hexdigest()
        bank_search._cache = (0, image, stats)
        assert bank_search.snapshot()[0] is not image
        assert db.execute("SELECT count(*) FROM questions").fetchone() == (2,)


def test_wrong_size_cannot_open(tmp_path):
    data = sample()
    for size in (len(data)-1, len(data)+1):
        with pytest.raises(ValueError):
            MemorySnapshot(tmp_path / "probe", size, [data])


def test_admin_probe_requires_cron_secret(monkeypatch):
    monkeypatch.setattr(mmh_sync, "get_settings", lambda: SimpleNamespace(cron_secret="isolated-test"))
    monkeypatch.setattr(bank_search, "check_published_search", lambda: {"rows": 2})
    client = TestClient(app)
    route = "/api/admin/search/check"
    assert client.post(route).status_code == 401
    assert client.post(route, headers={"Authorization": "Bearer invalid"}).status_code == 401
    assert client.post(route, headers={"Authorization": "Bearer isolated-test"}).json() == {"rows": 2}
