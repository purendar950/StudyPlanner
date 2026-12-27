import gzip
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.routers import study_banks as banks


def test_bank_permissions_and_payload(monkeypatch):
    app = FastAPI()
    app.include_router(banks.router)
    c = TestClient(app)
    mock = AsyncMock(return_value=gzip.compress(b'{"ok":true}'))
    monkeypatch.setattr(banks.b2_storage, "get_bytes", mock)
    url = "/api/study-banks/ssc/topic/discount"
    assert c.get(url).status_code in (401, 403)
    user = SimpleNamespace(is_paid=False, active_pkgs=[])
    app.dependency_overrides[banks.require_user] = lambda: user
    assert c.get(url).status_code == 402
    assert c.get("/api/study-banks/english/comprehension/rc").status_code == 402
    user.is_paid = True
    user.active_pkgs = ["railway"]
    assert c.get(url).status_code == 402
    assert c.get(url + "-missing").status_code == 404
    mock.assert_not_called()
    user.active_pkgs = ["all"]
    for path in [url, "/api/study-banks/english/comprehension/rc"]:
        result = c.get(path)
        assert result.json() == {"ok": True}
        assert "no-store" in result.headers["cache-control"]
        assert mock.call_args.args[0] == "private"
