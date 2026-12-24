"""DNS-pinning tests for custom AI provider URLs (SSRF rebinding guard)."""
import socket

import pytest
from fastapi import HTTPException

from app.routers import ai as ai_router
from app.routers.mmh_sync import require_cron_secret


def _fake_getaddrinfo(ip):
    def fake(host, port, *args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port or 443))]

    return fake


def test_pin_replaces_host_with_validated_ip_and_sni(monkeypatch):
    monkeypatch.setattr(ai_router.socket, "getaddrinfo", _fake_getaddrinfo("93.184.216.34"))
    url, headers, ext = ai_router._pin_public_https_url("https://api.example.com/v1/chat/completions")
    assert url == "https://93.184.216.34/v1/chat/completions"
    assert headers == {"Host": "api.example.com"}
    assert ext == {"sni_hostname": "api.example.com"}


def test_pin_preserves_nondefault_port(monkeypatch):
    monkeypatch.setattr(ai_router.socket, "getaddrinfo", _fake_getaddrinfo("93.184.216.34"))
    url, headers, _ext = ai_router._pin_public_https_url("https://api.example.com:8443/v1/models")
    assert url == "https://93.184.216.34:8443/v1/models"
    assert headers["Host"] == "api.example.com:8443"


@pytest.mark.parametrize("ip", ["10.0.0.5", "127.0.0.1", "169.254.169.254", "::1"])
def test_private_resolution_rejected(monkeypatch, ip):
    monkeypatch.setattr(ai_router.socket, "getaddrinfo", _fake_getaddrinfo(ip))
    with pytest.raises(HTTPException) as exc:
        ai_router._validate_public_https("https://rebind.example.com/v1")
    assert exc.value.status_code == 400
    with pytest.raises(HTTPException) as exc2:
        ai_router._pin_public_https_url("https://rebind.example.com/v1/chat/completions")
    assert exc2.value.status_code == 400


def test_localhost_and_ip_literal_rejected_without_dns(monkeypatch):
    def boom(*args, **kwargs):  # pragma: no cover - must not be called
        raise AssertionError("DNS looked up for a name that must be rejected upfront")

    monkeypatch.setattr(ai_router.socket, "getaddrinfo", boom)
    for url in ("https://localhost/v1", "https://printer.local/v1", "https://93.184.216.34/v1"):
        with pytest.raises(HTTPException) as exc:
            ai_router._validate_public_https(url)
        assert exc.value.status_code == 400


def test_cron_secret_requires_exact_bearer_token(monkeypatch):
    class _Settings:
        cron_secret = "s3cr3t-value"

    monkeypatch.setattr("app.routers.mmh_sync.get_settings", lambda: _Settings())
    require_cron_secret("Bearer s3cr3t-value")  # exact match passes
    for bad in ("Bearer s3cr3t-valu", "Bearer s3cr3t-value ", "s3cr3t-value", ""):
        with pytest.raises(HTTPException) as exc:
            require_cron_secret(bad)
        assert exc.value.status_code == 401
