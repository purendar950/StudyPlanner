import asyncio
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
from io import BytesIO
import json
from threading import Event
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from fastapi import HTTPException
import httpx
import pytest

from app.core import b2, pack_edge, read_budget
from app.core.security import AuthUser
from app.routers import builder, quizzes
from app.services import catalog_policy, overrides
from app.services.pyq_index import decode_row, make_index_row
from app.services.question_finder import index_needles, prepare_search


@pytest.fixture
def student():
    return AuthUser("u", "", "", "", "student", False, [], set())


def test_cold_builder_never_contacts_storage(monkeypatch):
    monkeypatch.setattr(builder, "get_settings", lambda: SimpleNamespace(supabase_service_role_key=""))
    client = Mock()
    monkeypatch.setattr(b2.b2_storage, "_get_client", client)
    rows = asyncio.run(builder._get_catalog_index())
    assert len(rows) > 9000 and len(rows) == len({r["test_id"] for r in rows})
    client.assert_not_called()


def test_parallel_reads_share_one_origin_request(monkeypatch):
    storage = b2.BackblazeStorage()
    client = Mock()
    start, finish = Event(), Event()

    def get(**kw):
        start.set()
        assert finish.wait(5)
        return {"Body": BytesIO(b'{"data":3}')}

    client.get_object.side_effect = get
    monkeypatch.setattr(storage, "_get_client", lambda: client)
    monkeypatch.setattr(b2, "reserve", Mock())
    with ThreadPoolExecutor(8) as pool:
        jobs = [pool.submit(asyncio.run, storage.get_json("private", "same.json")) for _ in range(8)]
        assert start.wait(5)
        finish.set()
        assert all(j.result()["data"] == 3 for j in jobs)
    assert client.get_object.call_count == b2.reserve.call_count == 1


def test_quota_preserves_active_tests_and_rotates(monkeypatch):
    monkeypatch.setattr(read_budget, "_counts", Counter(reserved=2000))
    monkeypatch.setattr(read_budget, "_day", read_budget._today())
    marker = read_budget.feature.set("background")
    try:
        with pytest.raises(HTTPException):
            read_budget.reserve()
        read_budget.feature.set("active")
        read_budget.reserve()
        assert read_budget.snapshot()["instance"]["reserved"] == 2001
        monkeypatch.setattr(read_budget, "_today", lambda: "tomorrow")
        assert read_budget.snapshot()["instance"] == {}
    finally:
        read_budget.feature.reset(marker)


def test_edge_hit_miss_error_and_digest(monkeypatch):
    s = SimpleNamespace(b2_worker_url="https://worker.test", b2_worker_secret="f"*48)
    monkeypatch.setattr(b2, "get_settings", lambda: s)
    storage = b2.BackblazeStorage()
    monkeypatch.setattr(storage, "_presign_sync", lambda *a: "https://example.invalid/test")
    raw = gzip.compress(b"{}")
    key = "qb/indexed/" + hashlib.sha256(raw).hexdigest() + ".json.gz"
    client = Mock()
    client.get.side_effect = [httpx.Response(200, content=raw), httpx.Response(204),
                              httpx.Response(403), httpx.Response(200, content=b"bad")]
    client.post.return_value = httpx.Response(200, content=raw)
    monkeypatch.setattr(pack_edge, "_client", client)
    monkeypatch.setattr(pack_edge, "reserve", Mock())
    for expected in (0, 1):
        assert storage._read(None, "private", key) == raw
        assert pack_edge.reserve.call_count == expected
    with pytest.raises(HTTPException):
        storage._read(None, "private", key)
    with pytest.raises(ValueError):
        storage._read(None, "private", key)


@pytest.mark.anyio
async def test_private_search_loads_only_the_matching_pack(monkeypatch, student):
    bodies = {"a": {"question": {"en": "A train crosses a platform", "hi": "रेलगाड़ी"},
                    "answer": "2", "option_1": "first", "solution_text": "private"},
              "b": {"question": "Something else"}}
    source = {"meta": {"type": "free", "id": "first"}, "sections": {"Maths": [["1","a"], ["2","b"]]}}
    packs = {}
    row = make_index_row("first", source, {}, bodies.get, packs.__setitem__, target_bytes=1)
    doc = decode_row(row)
    assert len(packs) == 2 and "answer" not in doc["questions"]["a"]
    assert set(index_needles(prepare_search("रेलगाड़ी", "exact", []))) <= set(row["words"])
    entry = {"test_id": "first", "exam": "cgl", "year": "2025", "title": "First", "topic": "", "topic_l": "",
             "kind": "full", "qs": 2, "is_paid": False, "pkg": "ssc"}
    monkeypatch.setattr(builder, "_get_catalog_index", AsyncMock(return_value=[entry]))
    monkeypatch.setattr(builder, "inventory", AsyncMock(return_value={"first"}))
    monkeypatch.setattr(builder, "matching_papers", AsyncMock(return_value={"first"}))
    monkeypatch.setattr(builder, "indexed_papers", AsyncMock(return_value={"first": doc}))
    monkeypatch.setattr(builder, "enforce_rate_limit", AsyncMock())
    monkeypatch.setattr(builder, "_load_manifest_for_quiz", AsyncMock(side_effect=AssertionError()))
    monkeypatch.setattr(builder.b2_storage, "get_json", AsyncMock(side_effect=lambda scope, pk, ttl: json.loads(gzip.decompress(packs[pk]))))
    monkeypatch.setattr(catalog_policy, "get_catalog_access_index", AsyncMock(return_value={"first": ("free", [])}))
    monkeypatch.setattr(overrides, "load_overrides", AsyncMock(return_value={}))
    result = await builder.find_questions(builder.FindQuestionsReq(query="train crosses", mode="exact"), student)
    question, = result["quiz"]["sections"]["Matches"]
    assert not question["answer"] and not question["solution_text"]["en"]
    assert question["option_1"] == "first"
    assert result["manifest"]["pack_keys"] == [doc["locations"]["a"]]
    assert builder.b2_storage.get_json.await_count == 1
    result["manifest"]["sources"][question["id"]]["id"] = "tamper"
    assert not builder._verify_builder_manifest(student.id, result["manifest"])


@pytest.mark.anyio
async def test_mixed_pass_rechecked(student, monkeypatch):
    student.is_paid = True
    student.active_pkgs = {"ssc"}
    monkeypatch.setattr(catalog_policy, "get_catalog_access_index", AsyncMock(return_value={}))
    man = {"meta": {"type": "paid", "pkg": ["ssc", "rrb"]},
           "sources": {k: {"id": k, "meta": {}, "section": "Maths", "access": "paid", "packages": [k]}
                       for k in ("ssc", "rrb")}}
    with pytest.raises(HTTPException) as e:
        await catalog_policy.enforce_effective_quiz_access("CUSTOM-1", man, student)
    assert e.value.status_code == 402
    student.active_pkgs.add("rrb")
    await catalog_policy.enforce_effective_quiz_access("CUSTOM-1", man, student)


@pytest.mark.anyio
async def test_resume_only_returns_previously_checked_questions(monkeypatch, student):
    man = {"sections": {"Maths": [["1", "a"], ["2", "b"]]}}
    monkeypatch.setattr(quizzes, "_load_manifest_checked", AsyncMock(return_value=("test", None, False, man)))
    rows = [{"quiz_id": "test", "resume_state": {"checked": ["1"], "runMode": "practice"}}]
    monkeypatch.setattr(quizzes.db, "select", AsyncMock(return_value=(rows, 1)))
    monkeypatch.setattr(quizzes, "enforce_rate_limit", AsyncMock())
    monkeypatch.setattr(quizzes, "_load_question_bank", AsyncMock(return_value={"a":{"answer":"1"},"b":{"answer":"2"}}))
    body = quizzes.ResumeChecks(lids=["1","2"], runMode="practice")
    result = await quizzes.resume_checked_questions("test", body, None, student)
    assert list(result["solutions"]) == ["1"]
    rows.append({"quiz_id": "test-maths", "resume_state": {"runMode": "cbt"}})
    with pytest.raises(HTTPException):
        await quizzes.resume_checked_questions("test", body, None, student)
    assert quizzes._load_question_bank.await_count == 1


def test_secret_key_is_only_sent_as_apikey(monkeypatch):
    from app.core import supabase_db
    settings = SimpleNamespace(supabase_service_role_key="sb_secret_example")
    monkeypatch.setattr(supabase_db, "get_settings", lambda: settings)
    assert "Authorization" not in supabase_db.db._headers()
    assert supabase_db.db._headers()["apikey"] == settings.supabase_service_role_key
    settings.supabase_service_role_key = "legacy"
    assert supabase_db.db._headers()["Authorization"] == "Bearer legacy"


def test_seed_reuse_requires_exact_object_match(tmp_path):
    from app.services.index_sync import verified_seed, alias
    folder = tmp_path / "tests"
    folder.mkdir()
    (folder / "one.json").write_bytes(b"{}")
    etag = hashlib.md5(b"{}", usedforsecurity=False).hexdigest()
    assert verified_seed(tmp_path, "tests/one.json", etag, 2) == b"{}"
    assert verified_seed(tmp_path, "tests/one.json", "old", 2) is None
    assert verified_seed(tmp_path, "tests/one.json", etag, 4) is None
    assert verified_seed(tmp_path, "tests/../tests/one.json", etag, 2) is None
    assert alias("a.json", {"packs/a.json"}) == "packs/a.json"
    with pytest.raises(ValueError):
        alias("a.json", {"packs/a.json", "qb/a.json"})


@pytest.mark.anyio
async def test_index_sync_limits_and_dry_run(monkeypatch):
    from app.services import index_sync
    from botocore.exceptions import ClientError
    config = SimpleNamespace(b2_enabled=True, b2_shared_budget=True, question_index_enabled=True)
    monkeypatch.setattr(index_sync, "get_settings", lambda: config)
    client = AsyncMock()
    def size(n):
        return httpx.Response(200, json=n, request=httpx.Request("POST", "https://db.test/"))
    client.post.side_effect = [size(380_000_000), size(10), size(10), size(10)]
    monkeypatch.setattr(index_sync.db, "get_client", AsyncMock(return_value=client))
    monkeypatch.setattr(index_sync.db, "select", AsyncMock(side_effect=[([{"reads": 2000}], 1), ([], 0), ([], 0)]))
    sync = AsyncMock(side_effect=ClientError({"Error": {"Code": "AccessDenied", "Message": "transaction cap exceeded"}}, "GetObject"))
    monkeypatch.setattr(index_sync, "run", sync)
    assert (await index_sync.scheduled_batch())["paused"] == "database_size"
    assert (await index_sync.scheduled_batch())["paused"] == "read_budget"
    assert (await index_sync.scheduled_batch(check_only=True))["ready"]
    sync.assert_not_called()
    assert (await index_sync.scheduled_batch())["paused"] == "provider_cap"
    assert sync.await_args.args[0].reads == 25
    config.b2_shared_budget = False
    with pytest.raises(HTTPException):
        await index_sync.scheduled_batch()


@pytest.mark.anyio
async def test_index_job_requires_cron_auth(monkeypatch):
    from app.main import app
    from app.services import index_sync
    job = AsyncMock()
    monkeypatch.setattr(index_sync, "scheduled_batch", job)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://api.test") as client:
        assert (await client.post("/api/admin/pyq/cron-check")).status_code == 401
    job.assert_not_called()


def test_interrupted_upload_retries_only_identical_pack(monkeypatch):
    from botocore.exceptions import ConnectionClosedError
    from app.services import index_sync
    client = Mock()
    monkeypatch.setattr(index_sync.time, "sleep", Mock())
    client.put_object.side_effect = [ConnectionClosedError(endpoint_url="https://b2.test"), {}]
    index_sync.upload_pack(client, "bucket", "qb/indexed/pack.json.gz", b"immutable")
    first, second = client.put_object.call_args_list
    assert first == second


def test_legacy_root_pack_is_limited_to_question_banks(tmp_path):
    from app.services.index_sync import root_pack, verified_seed
    key = "ssc-top-qb-001.json"
    assert root_pack(key)
    for bad in ["../" + key, "profile.json", "qb/" + key, "settings.json.gz"]:
        assert not root_pack(bad)
    dest = tmp_path / "qb/packs"
    dest.mkdir(parents=True)
    (dest / key).write_bytes(b"{}")
    etag = hashlib.md5(b"{}", usedforsecurity=False).hexdigest()
    assert verified_seed(tmp_path, key, etag, 2) == b"{}"
