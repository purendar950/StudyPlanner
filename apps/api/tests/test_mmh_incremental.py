import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.routers import mmh_import as importer, mmh_sync as sync
from app.services import mmh_catalog as catalog


@pytest.fixture
def storage(monkeypatch):
    files = {sync.FEED_KEY: {"items": []}}

    async def read(scope, key, ttl=None):
        if key not in files:
            raise FileNotFoundError(key)
        return json.loads(json.dumps(files[key]))

    async def write(scope, key, data, mime):
        files[key] = json.loads(data)

    async def listing(scope, prefix, ttl=None):
        return [k for k in files if k.startswith(prefix)]

    monkeypatch.setattr(sync.b2_storage, "get_json", read)
    monkeypatch.setattr(sync.b2_storage, "list_keys", listing)
    monkeypatch.setattr(sync.b2_storage, "upload_bytes", write)
    monkeypatch.setattr(sync.b2_storage, "purge_cache", lambda *args: None)
    monkeypatch.setattr(importer, "_log_audit", AsyncMock())
    monkeypatch.setattr(importer, "_attach_quiz_to_exam_hub", AsyncMock(return_value={}))
    monkeypatch.setattr(sync.mmh_session, "ensure_valid_session", AsyncMock(return_value={"access_token": "fixture"}))
    monkeypatch.setattr(catalog, "check_for_new", AsyncMock(return_value={"items": []}))
    monkeypatch.setattr(catalog, "check_whats_new", AsyncMock(return_value={"items": []}))
    question = {"question": "2+2", "option_1": "4", "answer": "1"}
    payload = {"meta": {"type": "paid"}, "sections": {"Maths": ["1", "1", "2"]},
               "questions": {"1": question, "2": dict(question)}}
    monkeypatch.setattr(importer, "_http_get", AsyncMock(return_value=SimpleNamespace(status_code=200, json=lambda: payload)))
    return files


def manual(**kwargs):
    return asyncio.run(importer.import_mmh_items([importer.ImportItem(**kwargs)], token="fixture", username="test",
                                               user=SimpleNamespace(role="admin")))


def auto(mode):
    return asyncio.run(sync.run_auto_sync(sync_mode=mode, notify_telegram=False))


def test_only_new_and_idempotent(storage):
    storage["tests/test-part-1.json"] = {}
    catalog.check_whats_new.return_value = {"items": [
        {"id": "TEST", "section": "Part 1", "whats_new": True},
        {"id": "NEW", "whats_new": True}, {"id": "new", "whats_new": True}]}
    assert auto("recent")["imported"] == 1
    catalog.check_for_new.assert_not_awaited()
    assert auto("recent")["imported"] == 0
    assert auto("queue")["imported"] == 0
    assert catalog.check_whats_new.await_count == 2
    assert manual(id="test", section="Part 1")["skipped"] == 1
    assert importer._http_get.await_count == 1
    paper, = [v for k, v in storage.items() if k.startswith("tests/") and v]
    assert paper["meta"]["total_questions"] == 1
    assert len(storage[paper["pack_keys"][0]]) == 1


def test_approval_bound_to_observed_change(storage):
    row = {"id": "paper", "title": "First", "qs": 3, "exam": "ssc"}
    catalog.check_for_new.return_value = {"items": [row]}
    assert auto("all")["imported"] == 1
    catalog.check_for_new.return_value = {"existing": [{**row, "title": "Second"}]}
    assert auto("all")["imported"] == 0
    stale = storage[sync.FEED_KEY]["items"][0]["review"]
    catalog.check_for_new.return_value = {"existing": [{**row, "title": "Third"}]}
    auto("all")
    assert manual(id="paper", review=stale)["failed"] == 1
    assert manual(id="paper")["skipped"] == 1
    assert importer._http_get.await_count == 1
    approved = storage[sync.FEED_KEY]["items"][0]["review"]
    assert manual(id="paper", review=approved, type="free")["imported"] == 1
    assert storage["tests/paper.json"]["meta"]["title"] == "Third"
    assert storage["tests/paper.json"]["meta"]["type"] == "paid"
    assert manual(id="paper", review=approved)["failed"] == 1
    assert importer._http_get.await_count == 2


def test_storage_failure_stops_download(storage, monkeypatch):
    monkeypatch.setattr(sync.b2_storage, "list_keys", AsyncMock(side_effect=OSError()))
    with pytest.raises(HTTPException):
        manual(id="test")
    with pytest.raises(HTTPException):
        auto("all")
    importer._http_get.assert_not_awaited()
    assert storage == {sync.FEED_KEY: {"items": []}}


def test_failed_attach_repairs_without_redownloading(storage):
    storage[sync.FEED_KEY]["items"] = [{"id": "repair", "exam": "cgl", "status": "new"}]
    importer._attach_quiz_to_exam_hub.side_effect = [ValueError("offline"), {}]
    assert auto("all")["failed"] == 1
    assert auto("all")["imported"] == 0
    assert storage[sync.FEED_KEY]["items"][0]["status"] == "failed"
    manual(id="repair")
    assert storage[sync.FEED_KEY]["items"][0]["status"] == "imported"
    assert importer._http_get.await_count == 1


def test_coming_soon_is_not_an_error(monkeypatch):
    fetch = AsyncMock(side_effect=[{"boards": [{"id": "state", "comingSoon": True}, {"id": "ssc"}]}, {"items": []}])
    monkeypatch.setattr(catalog, "fetch_mmh_doc", fetch)
    assert asyncio.run(catalog.check_for_new(set()))["errors"] == []
    assert fetch.await_count == 2
    assert fetch.await_args.args[0].endswith("ssc.json")


def test_session_expiry_preserves_queue_and_throttles_alerts(storage, monkeypatch):
    storage[sync.FEED_KEY]["items"] = [{"id": "pending", "status": "new"}]
    alert = AsyncMock()
    monkeypatch.setattr(sync, "_notify_admins_telegram", alert)
    sync.mmh_session.ensure_valid_session.return_value = None
    for _ in range(2):
        info = asyncio.run(sync.run_auto_sync(sync_mode="recent"))
        assert info["reason"] == "MMH_SESSION_EXPIRED"
        assert info["remaining_pending"] == 1
    alert.assert_awaited_once()
    importer._http_get.assert_not_awaited()


@pytest.mark.parametrize("mode", ["all", "queue"])
def test_interrupted_import_recovers_exam_link(storage, mode):
    storage[sync.FEED_KEY]["items"] = [{"id": "interrupted", "exam": "cgl", "status": "new"}]
    attach = importer._attach_quiz_to_exam_hub
    attach.side_effect = [asyncio.CancelledError(), {}]
    with pytest.raises(asyncio.CancelledError):
        auto("all")
    assert "tests/interrupted.json" in storage
    assert auto(mode)["remaining_pending"] == 0
    assert storage[sync.FEED_KEY]["items"][0]["status"] == "imported"
    assert auto("all")["imported"] == 0
    assert attach.await_count == 2
    assert attach.await_args_list[0] == attach.await_args_list[1]
    assert attach.await_args.kwargs["exam_id"] == "cgl"
    importer._http_get.assert_awaited_once()


def test_interrupted_manual_import_keeps_placement_and_paid_access(storage, monkeypatch):
    storage[sync.FEED_KEY]["items"] = [{"id": "paper", "exam": "original", "status": "new"}]
    importer._http_get.return_value.json()["meta"]["type"] = "free"
    upload = sync.b2_storage.upload_bytes

    async def interrupt(scope, key, data, mime):
        if key == "tests/paper.json":
            raise asyncio.CancelledError()
        await upload(scope, key, data, mime)

    monkeypatch.setattr(sync.b2_storage, "upload_bytes", interrupt)
    with pytest.raises(asyncio.CancelledError):
        manual(id="paper", type="paid", exam="cgl", list_key="maths", kind="chapter")
    monkeypatch.setattr(sync.b2_storage, "upload_bytes", upload)
    assert auto("queue")["imported"] == 1
    importer._http_get.assert_awaited_once()
    assert storage["tests/paper.json"]["meta"]["type"] == "paid"
    linked = importer._attach_quiz_to_exam_hub.await_args.kwargs
    assert (linked["exam_id"], linked["list_key"], linked["kind"]) == ("cgl", "maths", "chapter")


def test_revision_seen_during_recovery_requires_separate_approval(storage):
    paper = {"id": "paper", "exam": "cgl", "title": "First", "qs": 3, "revision": "v1"}
    catalog.check_for_new.return_value = {"items": [paper]}
    importer._attach_quiz_to_exam_hub.side_effect = [asyncio.CancelledError(), {}, {}]
    with pytest.raises(asyncio.CancelledError):
        auto("all")
    catalog.check_for_new.return_value = {"existing": [{**paper, "title": "Second", "revision": "v2"}]}
    auto("all")
    row = storage[sync.FEED_KEY]["items"][0]
    assert row["status"] == "imported" and row["revision"] == "v1"
    assert row["changes"] == {"title": "Second", "revision": "v2"}
    assert row["review"]
    auto("all")
    assert storage[sync.FEED_KEY]["items"][0]["review"] == row["review"]
    assert storage["tests/paper.json"]["meta"]["title"] == "First"
    importer._http_get.assert_awaited_once()
    assert manual(id="paper", review=row["review"])["imported"] == 1
    assert storage[sync.FEED_KEY]["items"][0]["revision"] == "v2"


@pytest.mark.parametrize("mixed", [False, True])
def test_repair_works_without_session_and_keeps_new_downloads_queued(storage, mixed):
    storage[sync.FEED_KEY]["items"] = [{"id": "paper", "exam": "cgl", "status": "new"}]
    attach = importer._attach_quiz_to_exam_hub
    attach.side_effect = [asyncio.CancelledError(), {}]
    with pytest.raises(asyncio.CancelledError):
        auto("all")
    if mixed:
        storage[sync.FEED_KEY]["items"].insert(0, {"id": "later", "status": "new", "whats_new": True})
    sync.mmh_session.ensure_valid_session.reset_mock()
    sync.mmh_session.ensure_valid_session.return_value = None
    info = auto("queue")
    assert info["remaining_pending"] == int(mixed)
    assert info.get("reason") == ("MMH_SESSION_EXPIRED" if mixed else None)
    assert sync.mmh_session.ensure_valid_session.await_count == int(mixed)
    assert attach.await_count == 2
    importer._http_get.assert_awaited_once()


@pytest.mark.parametrize("cut", ["pack", "manifest", "exam", "runtime", "complete"])
def test_replay_after_each_write_keeps_one_listing(storage, monkeypatch, cut):
    from app.routers import admin

    hub = "catalog/v2/cgl-data.json"
    storage[hub] = {"lists": {"full_mocks": {"items": [{"id": "untouched"}]}}}
    storage[sync.FEED_KEY]["items"] = [{
        "id": "paper", "exam": "cgl", "src_file": "cgl-data.json", "status": "new",
    }]
    # Run the actual hub upsert. Only the external storage and DB are simulated.
    monkeypatch.setattr(importer, "_attach_quiz_to_exam_hub", admin._attach_quiz_to_exam_hub)
    runtime = {}
    upload = sync.b2_storage.upload_bytes
    interrupted = False

    def interrupt_once(stage):
        nonlocal interrupted
        if stage == cut and not interrupted:
            interrupted = True
            raise asyncio.CancelledError()

    async def write(scope, key, data, mime):
        await upload(scope, key, data, mime)
        if key.startswith(importer.PACK_PREFIX):
            interrupt_once("pack")
        elif key == "tests/paper.json":
            interrupt_once("manifest")
        elif key == hub:
            interrupt_once("exam")
        elif key == sync.FEED_KEY and storage[key]["items"][0]["status"] == "imported":
            interrupt_once("complete")

    async def upsert(url, *, headers, params, json):
        assert params["on_conflict"] == "id"
        assert "merge-duplicates" in headers["Prefer"]
        runtime[json["id"]] = json
        interrupt_once("runtime")
        return SimpleNamespace(raise_for_status=lambda: None)

    monkeypatch.setattr(sync.b2_storage, "upload_bytes", write)
    monkeypatch.setattr(admin.db, "get_client", AsyncMock(return_value=SimpleNamespace(post=upsert)))
    monkeypatch.setattr(admin.db, "_rest_url", lambda table: table)
    monkeypatch.setattr(admin.db, "_headers", lambda prefer: {"Prefer": prefer})
    with pytest.raises(asyncio.CancelledError):
        auto("queue")
    sync.mmh_session.ensure_valid_session.return_value = None
    for mode in ("all", "queue"):
        assert auto(mode)["remaining_pending"] == 0
        assert [q["id"] for q in storage[hub]["lists"]["full_mocks"]["items"]] == ["paper", "untouched"]
        assert list(runtime) == ["paper"]
        row, = storage[sync.FEED_KEY]["items"]
        assert row["status"] == "imported" and "repair" not in row and "repair_manifest" not in row
    importer._http_get.assert_awaited_once()
