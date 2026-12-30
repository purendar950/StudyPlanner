from datetime import datetime, timezone
import asyncio
import ipaddress
import json
import re
import socket
from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import urlparse, urlunparse

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.core import ai_vault
from app.core.static_catalog import read_flags
from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.services.quiz_assembler import LANG_FIELDS, STR_FIELDS, _fill_lang

router = APIRouter(prefix="/api/ai", tags=["ai"])

_CP1252_EXTRA: dict[str, int] = {
    "\u20ac": 0x80, "\u201a": 0x82, "\u0192": 0x83, "\u201e": 0x84, "\u2026": 0x85,
    "\u2020": 0x86, "\u2021": 0x87, "\u02c6": 0x88, "\u2030": 0x89, "\u0160": 0x8a,
    "\u2039": 0x8b, "\u0152": 0x8c, "\u017d": 0x8e, "\u2018": 0x91, "\u2019": 0x92,
    "\u201c": 0x93, "\u201d": 0x94, "\u2022": 0x95, "\u2013": 0x96, "\u2014": 0x97,
    "\u02dc": 0x98, "\u2122": 0x99, "\u0161": 0x9a, "\u203a": 0x9b, "\u0153": 0x9c,
    "\u017e": 0x9e, "\u0178": 0x9f,
}
_MOJIBAKE_RE = re.compile(
    r"[\u00c2\u00c3\u00e2\u00e0\u00f0]"
    r"[\u0080-\u00ff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013-\u203a\u20ac\u2122]+"
)


def fix_mojibake(text: str) -> str:
    """Repair UTF-8 bytes mis-decoded as Latin-1/Windows-1252 (e.g. 'â‰ˆ' -> '≈', 'âˆ’' -> '−')."""
    if not text or not any(ch in text for ch in ("\u00c2", "\u00c3", "\u00e2", "\u00e0", "\u00f0")):
        return text

    def _decode_run(m: re.Match[str]) -> str:
        s = m.group(0)
        buf = bytearray()
        for ch in s:
            code = ord(ch)
            if code <= 0xFF:
                buf.append(code)
            elif ch in _CP1252_EXTRA:
                buf.append(_CP1252_EXTRA[ch])
            else:
                return s
        try:
            fixed = buf.decode("utf-8")
            return fixed if fixed else s
        except UnicodeDecodeError:
            return s

    return _MOJIBAKE_RE.sub(_decode_run, text)


class ChatMessage(BaseModel):
    role: str
    content: str | list[dict[str, Any]]


class CustomProviderConfig(BaseModel):
    baseUrl: str = ""
    apiKey: str = ""
    apiKeys: list[str] = Field(default_factory=list, max_length=20)
    accountIds: list[str] = Field(default_factory=list, max_length=20)
    model: str = ""
    mode: str = ""  # "", "openai", "horde"
    appendChat: bool = True


class SavedProviderEntry(BaseModel):
    id: str = Field(..., min_length=1, max_length=80)
    name: str = Field(default="", max_length=100)
    baseUrl: str = Field(default="", max_length=500)
    apiKey: str = Field(default="", max_length=500)
    apiKeys: list[str] = Field(default_factory=list, max_length=20)
    accountIds: list[str] = Field(default_factory=list, max_length=20)
    model: str = Field(default="", max_length=160)
    appendChat: bool = True
    workingModels: list[str] = Field(default_factory=list, max_length=120)
    catalogModels: list[str] = Field(default_factory=list, max_length=200)
    mode: str | None = None


class AiConfigPayload(BaseModel):
    activeId: str = Field(default="pollinations", max_length=80)
    autoFallback: bool = True
    providers: list[SavedProviderEntry] = Field(default_factory=list, max_length=25)


class AiChatRequest(BaseModel):
    stream: bool = False
    messages: list[ChatMessage] = Field(..., min_length=1, max_length=24)
    provider: CustomProviderConfig | None = None
    temperature: float = 0.45
    max_tokens: int = 1200


def _chat_payload(req: AiChatRequest, model: str) -> dict[str, Any]:
    payload = {"model": model, "messages": [{"role": m.role, "content": m.content} for m in req.messages]}
    budget = min(4000, max(200, req.max_tokens))
    if re.match(r"^(?:o[134]|gpt-5)(?:[.:-]|$)", model.lower().split("/")[-1]):
        payload["max_completion_tokens"] = max(3000, budget)
    else:
        payload.update(temperature=max(0.0, min(1.2, req.temperature)), max_tokens=budget)
    return payload


class AiModelsRequest(BaseModel):
    baseUrl: str
    apiKey: str = ""
    apiKeys: list[str] = Field(default_factory=list, max_length=20)
    accountIds: list[str] = Field(default_factory=list, max_length=20)


def _candidate_key_pairs(
    primary: str = "",
    extras: list[str] | None = None,
    account_ids: list[str] | None = None,
) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()
    raw_accts = [str(a or "").strip() for a in (account_ids or [])]

    def _add(raw_val: str, acct_hint: str) -> None:
        for part in re.split(r"[\r\n,]+", str(raw_val or "")):
            k = part.strip()
            if not k:
                continue
            a = acct_hint
            if "|" in k:
                left, right = k.split("|", 1)
                if re.fullmatch(r"[a-zA-Z0-9_-]{8,64}", left.strip()) and right.strip():
                    a = left.strip()
                    k = right.strip()
            pair = (k, a)
            if pair not in seen:
                seen.add(pair)
                out.append(pair)

    # Primary first (it is the configured key), then the failover extras.
    if primary:
        _add(primary, raw_accts[0] if raw_accts else "")
    if extras:
        for idx, item in enumerate(extras):
            acct = raw_accts[idx] if idx < len(raw_accts) else ""
            _add(str(item), acct)
    return out or [("", raw_accts[0] if raw_accts else "")]


def _candidate_keys(primary: str = "", extras: list[str] | None = None) -> list[str]:
    return [k for k, _ in _candidate_key_pairs(primary, extras)] or [""]


def _apply_cf_account(base_url: str, account_id: str) -> str:
    clean_acct = re.sub(r"[^a-zA-Z0-9_-]", "", str(account_id or "").strip())
    if not clean_acct or "api.cloudflare.com" not in base_url.lower():
        return base_url
    return re.sub(
        r"(/client/v4/accounts/)([^/?#]+)",
        rf"\g<1>{clean_acct}",
        base_url,
        count=1,
        flags=re.I,
    )


def _validated_public_ips(host: str) -> list[str]:
    """Resolve `host` and return its IPs, rejecting any non-public address.

    Raises HTTPException(400) for localhost/.local names, IP literals, hosts
    that fail to resolve, or hosts with any non-global/reserved/multicast IP.
    """
    host = host.lower()
    if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1") or host.endswith(".local"):
        raise HTTPException(status_code=400, detail="Localhost/private URLs are not allowed.")
    try:
        ip_literal = ipaddress.ip_address(host)
        if ip_literal:
            raise HTTPException(status_code=400, detail="Direct IP URLs are not allowed.")
    except HTTPException:
        raise
    except ValueError:
        pass
    ips: list[str] = []
    try:
        for res in socket.getaddrinfo(host, None):
            ip_str = res[4][0]
            ip = ipaddress.ip_address(ip_str)
            if not ip.is_global or ip.is_multicast or ip.is_reserved:
                raise HTTPException(status_code=400, detail="Private IP endpoints are not allowed.")
            if ip_str not in ips:
                ips.append(ip_str)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not resolve provider host: {host}") from exc
    if not ips:
        raise HTTPException(status_code=400, detail=f"Could not resolve provider host: {host}")
    return ips
def _validate_public_https(raw_url: str) -> str:
    url = raw_url.strip().rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Custom AI Base URL must use HTTPS.")
    _validated_public_ips(parsed.hostname)
    return url
def _pin_public_https_url(endpoint: str) -> tuple[str, dict[str, str], dict[str, str]]:
    """Replace the endpoint hostname with a validated public IP (DNS pinning).

    Prevents DNS-rebinding between `_validate_public_https` and the actual
    connect: httpx would otherwise resolve the name again at request time.
    TLS SNI/certificate verification still uses the original hostname via
    httpx's `sni_hostname` extension, and the Host header preserves virtual
    hosting behind CDNs. Returns (url, extra_headers, extensions); IP-literal
    URLs are returned unchanged. Raises HTTPException(400) on private hosts.
    """
    parsed = urlparse(endpoint)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not host:
        raise HTTPException(status_code=400, detail="Custom AI Base URL must use HTTPS.")
    try:
        ipaddress.ip_address(host)
        return endpoint, {}, {}
    except ValueError:
        pass
    ip = _validated_public_ips(host)[0]
    netloc = f"[{ip}]" if ":" in ip else ip
    if parsed.port:
        netloc = f"{netloc}:{parsed.port}"
    pinned = urlunparse(parsed._replace(netloc=netloc))
    host_header = host if not parsed.port or parsed.port == 443 else f"{host}:{parsed.port}"
    return pinned, {"Host": host_header}, {"sni_hostname": host}


def _chat_endpoint(base_url: str, append_chat: bool = True) -> str:
    clean = base_url.rstrip("/")
    if (
        not append_chat
        or "/ai/run/" in clean.lower()
        or clean.endswith(("/chat/completions", "/responses", "/messages"))
        or clean == "https://text.pollinations.ai/openai"
    ):
        return clean
    return f"{clean}/chat/completions"


def _extract_reply_text(data: dict[str, Any]) -> str:
    choices = data.get("choices") or []
    if choices:
        msg = (choices[0].get("message") or {}).get("content") or ""
        if msg:
            return str(msg)
    if isinstance(data.get("text"), str) and data["text"]:
        return str(data["text"])
    result = data.get("result")
    if isinstance(result, dict):
        if isinstance(result.get("response"), str) and result["response"]:
            return str(result["response"])
        r_choices = result.get("choices") or []
        if r_choices:
            r_msg = (r_choices[0].get("message") or {}).get("content") or ""
            if r_msg:
                return str(r_msg)
    return ""


def _msg_text_only(content: str | list[dict[str, Any]]) -> str:
    if isinstance(content, str):
        return content
    parts: list[str] = []
    for p in content:
        if isinstance(p, dict) and p.get("type") == "text" and isinstance(p.get("text"), str):
            parts.append(p["text"])
    return "\n".join(parts)


def _build_horde_prompt(messages: list[ChatMessage]) -> str:
    parts: list[str] = []
    for m in messages:
        role = m.role.lower().strip()
        txt = _msg_text_only(m.content).strip()
        if len(txt) > 5500:
            txt = txt[:4000] + "\n...\n" + txt[-1200:]
        if role == "system":
            parts.append(f"Instructions:\n{txt}")
        elif role == "assistant":
            parts.append(f"Mentor: {txt}")
        else:
            parts.append(f"Student: {txt}")
    parts.append("Mentor:")
    return "\n\n".join(parts)


async def _call_ai_horde(req: AiChatRequest, api_key: str, model: str) -> dict:
    horde_headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "apikey": api_key.strip() or "0000000000",
        "Client-Agent": "StudyPlanner:1.0:studyplanner",
    }
    payload: dict = {
        "prompt": _build_horde_prompt(req.messages),
        "params": {
            "max_length": min(900, max(200, req.max_tokens)),
            "max_context_length": 4096,
            "temperature": max(0.05, min(1.0, req.temperature)),
            "stop_sequence": ["\nStudent:", "\nUser:", "<|im_end|>"],
        },
    }
    if model and model.lower() not in ("auto", "default"):
        payload["models"] = [model]

    client = await db.get_client()
    sub = await client.post("https://aihorde.net/api/v2/generate/text/async", headers=horde_headers, json=payload, timeout=20.0)
    if sub.status_code >= 400:
        raise HTTPException(status_code=502, detail=f"AI Horde ({sub.status_code}): {sub.text[:200]}")
    job_id = (sub.json() or {}).get("id")
    if not job_id:
        raise HTTPException(status_code=502, detail="AI Horde did not return a job ID.")

    for _ in range(30):
        await asyncio.sleep(1.5)
        st = await client.get(f"https://aihorde.net/api/v2/generate/text/status/{job_id}", headers={"Accept": "application/json"}, timeout=20.0)
        if st.status_code >= 400:
            continue
        body = st.json() or {}
        if body.get("faulted"):
            raise HTTPException(status_code=502, detail="AI Horde generation faulted — please retry.")
        if body.get("done"):
            gens = body.get("generations") or []
            txt = (gens[0].get("text") or "").strip() if gens else ""
            gen_model = gens[0].get("model") if gens else "community"
            if not txt:
                raise HTTPException(status_code=502, detail="AI Horde returned an empty response.")
            return {"reply": txt, "provider": "AI Horde Free", "model": str(gen_model or "community")}

    raise HTTPException(status_code=504, detail="AI Horde queue timed out (45s) — try Pollinations or retry.")


def _resolve_provider(req: AiChatRequest) -> tuple[bool, str, list[tuple[str, str]], str, str, bool, bool]:
    """Return (is_horde, base_url, [(api_key, account_id)], model, prov_label, append_chat, pin_dns).

    pin_dns is True only for user-supplied custom provider URLs: their host
    must be pinned to the validated IP at connect time (DNS-rebinding guard).
    Operator-configured server/default providers are trusted as-is.
    """
    settings = get_settings()
    custom = req.provider
    if custom and (custom.mode.lower() == "horde" or "aihorde.net" in custom.baseUrl.lower()):
        return True, "", _candidate_key_pairs(custom.apiKey, custom.apiKeys, custom.accountIds), custom.model, "AI Horde Free", False, False
    if custom and custom.baseUrl.strip():
        base_url = _validate_public_https(custom.baseUrl)
        return (
            False,
            base_url,
            _candidate_key_pairs(custom.apiKey, custom.apiKeys, custom.accountIds),
            custom.model.strip() or "gpt-4o-mini",
            urlparse(base_url).hostname or "Custom",
            custom.appendChat,
            True,
        )
    if settings.ai_api_key:
        return (
            False,
            settings.ai_base_url.strip(),
            [(settings.ai_api_key.strip(), "")],
            settings.ai_model.strip() or "openai",
            "Server AI",
            True,
            False,
        )
    return False, "https://text.pollinations.ai/openai", [("", "")], "openai-fast", "Pollinations AI (Free)", True, False


async def _account_chat(req, user):
    if req.provider:
        p = req.provider
        resolved = await ai_vault.resolve(user.id, p, _candidate_key_pairs(p.apiKey, p.apiKeys, p.accountIds))
        if resolved is not p:
            # Never modify the caller's provider. Streaming course requests reuse it.
            from copy import copy
            req = copy(req)
            req.provider = resolved
    return req


async def stream_ai_chat_events(req: AiChatRequest, user: AuthUser) -> AsyncIterator[str]:
    """Yield SSE `data: ...` lines streaming tokens when supported, with multi-key failover."""
    await enforce_rate_limit(
        "ai_chat",
        user.id,
        limit=20,
        window_sec=60.0,
        detail="Too many AI requests. Please wait a moment and try again.",
    )
    try:
        flags = await read_flags()
        if isinstance(flags, dict) and flags.get("ai", {}).get("enabled") is False:
            yield f"data: {json.dumps({'error': 'AI Tutor is temporarily disabled by Admin.'})}\n\n"
            return
    except Exception:
        pass

    req = await _account_chat(req, user)
    is_horde, base_url, key_pairs, model, prov_label, append_chat, pin_dns = _resolve_provider(req)
    if is_horde:
        try:
            res = await _call_ai_horde(req, key_pairs[0][0], model)
            yield f"data: {json.dumps({'delta': res['reply']})}\n\n"
            yield f"data: {json.dumps({'done': True, 'provider': res['provider'], 'model': res['model']})}\n\n"
        except HTTPException as exc:
            yield f"data: {json.dumps({'error': str(exc.detail)})}\n\n"
        return

    base_headers = {"Content-Type": "application/json", "Accept": "text/event-stream, application/json"}
    if "openrouter.ai" in base_url.lower():
        base_headers["HTTP-Referer"] = "https://study-planner-sepia.vercel.app"
        base_headers["X-Title"] = "StudyPlanner AI Tutor"

    payload = _chat_payload(req, model)
    payload["stream"] = True

    last_err = "AI stream failed"
    client = await db.get_client()
    for key, acct_id in key_pairs:
        emitted = False
        endpoint = _chat_endpoint(_apply_cf_account(base_url, acct_id), append_chat)
        headers = dict(base_headers)
        if key:
            headers["Authorization"] = f"Bearer {key}"
        # Pin user-supplied hosts to their validated IP (see _pin_public_https_url);
        # CF account substitution above runs on the hostname URL first, so it still applies.
        pin_endpoint, pin_headers, pin_ext = _pin_public_https_url(endpoint) if pin_dns else (endpoint, {}, {})
        headers.update(pin_headers)
        try:
            async with client.stream("POST", pin_endpoint, headers=headers, json=payload, timeout=85.0, follow_redirects=False, extensions=pin_ext) as res:
                if res.status_code >= 400:
                    last_err = f"{prov_label} returned HTTP {res.status_code}."
                    continue

                ctype = (res.headers.get("content-type") or "").lower()
                if "application/json" in ctype:
                    raw = await res.aread()
                    data = json.loads(raw.decode("utf-8", errors="replace"))
                    txt = fix_mojibake(_extract_reply_text(data))
                    finish_reason = ((data.get("choices") or [{}])[0]).get("finish_reason")
                    if txt:
                        yield f"data: {json.dumps({'delta': txt})}\n\n"
                        yield f"data: {json.dumps({'done': True, 'provider': prov_label, 'model': model, 'finish_reason': finish_reason})}\n\n"
                        return
                    last_err = "AI returned an empty response."
                    continue

                completed = False
                finish_reason: str | None = None
                async for line in res.aiter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    chunk = line[5:].strip()
                    if chunk == "[DONE]":
                        completed = True
                        break
                    try:
                        obj = json.loads(chunk)
                        if obj.get("error"):
                            yield 'data: {"error":"Provider interrupted the reply."}\n\n'
                            return
                        choice0 = (obj.get("choices") or [{}])[0]
                        if choice0.get("finish_reason"):
                            finish_reason = str(choice0["finish_reason"])
                        delta = fix_mojibake((choice0.get("delta") or {}).get("content") or "")
                        if delta:
                            emitted = True
                            yield f"data: {json.dumps({'delta': delta})}\n\n"
                    except Exception:
                        continue

                if emitted and req.stream and not (completed or finish_reason):
                    yield 'data: {"error":"Incomplete reply. Please retry."}\n\n'
                    return
                if emitted:
                    yield f"data: {json.dumps({'done': True, 'provider': prov_label, 'model': model, 'finish_reason': finish_reason})}\n\n"
                    return
                last_err = "AI stream returned no tokens."
        except Exception as exc:
            if emitted:
                # Never append a second generation to an already visible answer.
                yield 'data: {"error":"Interrupted reply. Please retry."}\n\n'
                return
            last_err = f"AI stream error: {exc}"
            continue

    # Final non-stream fallback across all configured keys (handles endpoints rejecting stream=True)
    try:
        fallback = await _ai_chat_impl(req)
        yield f"data: {json.dumps({'delta': fallback['reply']})}\n\n"
        yield f"data: {json.dumps({'done': True, 'provider': fallback['provider'], 'model': fallback['model'], 'finish_reason': fallback.get('finish_reason')})}\n\n"
    except HTTPException as exc:
        yield f"data: {json.dumps({'error': str(exc.detail or last_err)})}\n\n"


async def _ai_chat_impl(req: AiChatRequest):
    try:
        flags = await read_flags()
        if isinstance(flags, dict) and flags.get("ai", {}).get("enabled") is False:
            raise HTTPException(status_code=503, detail="AI Tutor is temporarily disabled by Admin.")
    except HTTPException:
        raise
    except Exception:
        pass

    is_horde, base_url, key_pairs, model, prov_label, append_chat, pin_dns = _resolve_provider(req)
    if is_horde:
        return await _call_ai_horde(req, key_pairs[0][0], model)

    base_headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if "openrouter.ai" in base_url.lower():
        base_headers["HTTP-Referer"] = "https://study-planner-sepia.vercel.app"
        base_headers["X-Title"] = "StudyPlanner AI Tutor"

    payload = _chat_payload(req, model)

    client = await db.get_client()
    last_exc: HTTPException | None = None
    for key, acct_id in key_pairs:
        endpoint = _chat_endpoint(_apply_cf_account(base_url, acct_id), append_chat)
        headers = dict(base_headers)
        if key:
            headers["Authorization"] = f"Bearer {key}"
        # Pin user-supplied hosts to their validated IP (see _pin_public_https_url);
        # CF account substitution above runs on the hostname URL first, so it still applies.
        pin_endpoint, pin_headers, pin_ext = _pin_public_https_url(endpoint) if pin_dns else (endpoint, {}, {})
        headers.update(pin_headers)
        try:
            res = await client.post(
                pin_endpoint,
                headers=headers,
                json=payload,
                timeout=45.0,
                follow_redirects=False,
                extensions=pin_ext,
            )
        except httpx.TimeoutException:
            last_exc = HTTPException(status_code=504, detail="AI provider timed out — please retry or switch provider.")
            continue
        except Exception as exc:
            last_exc = HTTPException(status_code=502, detail=f"AI network error: {exc}")
            continue

        if res.status_code >= 400:
            last_exc = HTTPException(status_code=502, detail=f"{prov_label} returned HTTP {res.status_code}.")
            continue

        data = json.loads(res.content.decode("utf-8", errors="replace"))
        reply = fix_mojibake(_extract_reply_text(data))
        finish_reason = ((data.get("choices") or [{}])[0]).get("finish_reason")
        if not reply:
            last_exc = HTTPException(status_code=502, detail="AI returned an empty response.")
            continue

        return {"reply": reply.strip(), "provider": prov_label, "model": model, "finish_reason": finish_reason}

    if prov_label == "Pollinations AI (Free)":
        try:
            return await _call_ai_horde(req, "0000000000", "auto")
        except Exception:
            pass
    raise last_exc or HTTPException(status_code=502, detail="All configured API keys failed.")


@router.post("/chat")
async def ai_chat(req: AiChatRequest, user: AuthUser = Depends(require_user)):
    if req.stream:
        # The same authenticated, rate-limited generator also serves course tutoring.
        events = stream_ai_chat_events(req, user)
        first = await anext(events)  # propagate access / quota errors before sending headers

        async def body():
            try:
                yield first
                async for event in events:
                    yield event
            finally:
                await events.aclose()

        return StreamingResponse(
            body(), media_type="text/event-stream",
            headers={"Cache-Control": "private, no-store", "X-Accel-Buffering": "no"},
        )
    await enforce_rate_limit(
        "ai_chat",
        user.id,
        limit=20,
        window_sec=60.0,
        detail="Too many AI requests. Please wait a moment and try again.",
    )
    return await _ai_chat_impl(await _account_chat(req, user))


@router.post("/models")
async def list_provider_models(req: AiModelsRequest, user: AuthUser = Depends(require_user)):
    await enforce_rate_limit(
        "ai_models",
        user.id,
        limit=20,
        window_sec=60.0,
        detail="Too many model lookup requests. Please wait a moment.",
    )
    req = await ai_vault.resolve(user.id, req, _candidate_key_pairs(req.apiKey, req.apiKeys, req.accountIds))
    base_url = _validate_public_https(req.baseUrl)
    base_url = re.sub(r"/(chat/completions|responses|messages)$", "", base_url, flags=re.I)
    client = await db.get_client()
    last_status = 502
    last_err = "Failed to contact provider"
    data = None
    for key, acct_id in _candidate_key_pairs(req.apiKey, req.apiKeys, req.accountIds):
        eff_base = _apply_cf_account(base_url, acct_id)
        m_cf = re.match(r"^(https://api\.cloudflare\.com/client/v4/accounts/[a-f0-9]+/ai)(?:/.*)?$", eff_base, re.I)
        endpoints = (
            [f"{m_cf.group(1)}/models/search?task=Text+Generation&per_page=100", f"{m_cf.group(1)}/v1/models"]
            if m_cf
            else [f"{eff_base}/models"]
        )
        headers = {"Accept": "application/json"}
        if key:
            headers["Authorization"] = f"Bearer {key}"
        for endpoint in endpoints:
            try:
                # Pin the validated host IP (see _pin_public_https_url); CF
                # endpoint construction above runs on the hostname URL first.
                pin_endpoint, pin_headers, pin_ext = _pin_public_https_url(endpoint)
                res = await client.get(
                    pin_endpoint,
                    headers={**headers, **pin_headers},
                    timeout=15.0,
                    follow_redirects=False,
                    extensions=pin_ext,
                )
            except Exception as exc:
                last_err = f"Failed to contact provider: {exc}"
                continue
            if res.status_code < 400:
                data = res.json()
                break
            last_status = res.status_code
            last_err = f"Provider error {res.status_code}"
        if data is not None:
            break

    if data is None:
        raise HTTPException(status_code=last_status, detail=last_err)

    raw_list = data.get("data") or data.get("models") or data.get("result") or []
    ids = []
    skip_words = (
        "whisper",
        "tts",
        "dall-e",
        "embedding",
        "moderation",
        "stable-diffusion",
        "flux-",
        "sdxl",
        "bge-",
        "resnet",
        "m2m100",
        "melotts",
        "aura-",
        "nova-2",
    )
    for item in raw_list:
        if isinstance(item, dict):
            task = item.get("task")
            if isinstance(task, dict) and task.get("name") and "text generation" not in str(task.get("name")).lower():
                continue
            raw_id = str(item.get("id") or "").strip()
            raw_name = str(item.get("name") or "").strip()
            is_uuid = bool(re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", raw_id, re.I))
            if raw_name and (raw_name.startswith("@") or is_uuid or m_cf):
                mid = raw_name
            else:
                mid = raw_id or raw_name
        else:
            mid = str(item)
        if mid and not any(skip in str(mid).lower() for skip in skip_words):
            ids.append(str(mid))
    return {"models": sorted(set(ids))[:120]}


@router.get("/config")
async def get_user_ai_config(user: AuthUser = Depends(require_user)):
    row = await ai_vault.read_config(user.id)
    if not row:
        return {"ok": True, "config": None}
    return {"ok": True, "config": ai_vault.public_config(row["config"]), "updatedAt": row["updated_at"]}


@router.put("/config")
async def save_user_ai_config(body: AiConfigPayload, user: AuthUser = Depends(require_user)):
    await enforce_rate_limit("ai_cfg_save", user.id, limit=30, window_sec=60.0)
    clean_providers = []
    for p in body.providers[:25]:
        pairs = _candidate_key_pairs(p.apiKey, p.apiKeys, p.accountIds)
        clean_pairs = [(k, a) for k, a in pairs if k]
        clean_keys = [k for k, _ in clean_pairs]
        clean_accounts = [a for _, a in clean_pairs]
        clean_providers.append(
            {
                "id": p.id.strip()[:80],
                "name": p.name.strip()[:100],
                "baseUrl": p.baseUrl.strip()[:500],
                "apiKey": clean_keys[0] if clean_keys else "",
                "apiKeys": clean_keys[:20],
                "accountIds": clean_accounts[:20],
                "model": p.model.strip()[:160],
                "appendChat": bool(p.appendChat),
                "workingModels": [str(m).strip()[:160] for m in p.workingModels[:120] if str(m).strip()],
                "catalogModels": [str(m).strip()[:160] for m in p.catalogModels[:200] if str(m).strip()],
                **({"mode": p.mode} if p.mode in ("openai", "horde") else {}),
            }
        )
    clean_cfg = {
        "activeId": body.activeId.strip()[:80] or "pollinations",
        "autoFallback": bool(body.autoFallback),
        "providers": clean_providers,
    }
    existing = await ai_vault.fetch_config(user.id)
    previous = (existing or {}).get("config", {}).get("vault", {})
    clean_cfg = ai_vault.protect(user.id, clean_cfg, previous)
    now_iso = datetime.now(timezone.utc).isoformat()
    client = await db.get_client()
    res = await client.post(
        db._rest_url("user_ai_configs"),
        headers=db._headers("resolution=merge-duplicates,return=representation"),
        params={"on_conflict": "user_id"},
        json={"user_id": user.id, "config": clean_cfg, "updated_at": now_iso},
    )
    res.raise_for_status()
    return {"ok": True, "config": ai_vault.public_config(clean_cfg), "updatedAt": now_iso}


@router.get("/related-pyqs")
async def get_related_pyqs(
    quiz_id: str = Query(default=""),
    topic: str = Query(default=""),
    subject: str = Query(default=""),
    exclude: str = Query(default=""),
    limit: int = Query(default=3, ge=1, le=6),
    board: str = Query(default=""),
    user: AuthUser = Depends(require_user),
):
    """Fetch real related PYQs on the same topic — gated by quiz access, pass, or completed/practice attempt."""
    from app.routers.quizzes import _load_manifest_checked
    from app.services.answer_access import apply_practice_locks, get_answer_access, manifest_quids
    from app.services.catalog_policy import _normalize_pkg_list, _user_has_pkg_access, infer_pkg_for_filename

    await enforce_rate_limit(
        "ai_related_pyqs",
        user.id,
        limit=20,
        window_sec=60.0,
        detail="Too many PYQ requests. Please wait a moment.",
    )

    clean_quiz = "".join(c for c in quiz_id if c.isalnum() or c in ("-", "_"))
    manifest: dict[str, Any] | None = None
    clean_base_id = clean_quiz
    is_paid_pkg_user = user.role in ("admin", "owner")

    access = await get_answer_access(user)
    revealed_quids = access.earned_quids | access.practice_quids
    blocked_quids: set[str] = set()

    if clean_quiz:
        clean_base_id, resolved_sec, _, manifest = await _load_manifest_checked(clean_quiz, user)
        eff_qid = f"{clean_base_id}-{resolved_sec.replace(' ', '').lower()}" if resolved_sec else clean_base_id
        meta = manifest.get("meta") or {}
        req_pkgs = _normalize_pkg_list(meta.get("pkg")) or [infer_pkg_for_filename(clean_base_id)]
        if not is_paid_pkg_user:
            is_paid_pkg_user = _user_has_pkg_access(req_pkgs, user)
        q_quids = manifest_quids(manifest)
        has_attempt_access = access.full or bool(q_quids & revealed_quids)
        if not is_paid_pkg_user and not has_attempt_access:
            raise HTTPException(
                status_code=403,
                detail="Submit this quiz (or use Practice / Pro Pass) to unlock related PYQs with answers.",
            )
        if not access.full:
            # Never leak unsubmitted questions belonging to the active quiz
            blocked_quids = q_quids - revealed_quids
            if eff_qid in access.practice_quiz_ids or clean_base_id in access.practice_quiz_ids:
                await apply_practice_locks(user, {eff_qid, clean_base_id})
    else:
        # Synthetic practice sets have no paper manifest.
        board_norm = board.strip().lower() if isinstance(board, str) else ""
        if board_norm in ("rrb", "railway"):
            prefix = "rrb"
        elif board_norm == "ssc":
            prefix = "ssc"
        elif _user_has_pkg_access(["rrb"], user) and not _user_has_pkg_access(["ssc"], user):
            prefix = "rrb"
        else:
            prefix = "ssc"
        if not is_paid_pkg_user:
            is_paid_pkg_user = _user_has_pkg_access([prefix], user)
        if not is_paid_pkg_user and not access.full:
            raise HTTPException(
                status_code=402,
                detail="Pro Pass or an active quiz attempt is required to browse PYQs.",
            )

    from app.routers import builder
    from app.services import bank_search, material_search, overrides

    if not await material_search.can_read_materials(user):
        raise HTTPException(403, "Related questions are unavailable during a timed test.")
    query = topic.strip()[:160]
    if len(query) < 2 or query.casefold() in {"general", "mixed", "other", "unknown", "miscellaneous"}:
        return {"items": []}

    index = await bank_search.open_index(await builder._get_catalog_index(), user)
    section = builder.BlueprintSection(subject=builder._norm_subject(subject) if subject.strip() else "ALL")
    bp = builder.QuizBlueprint(sections=[section], shuffle=False)
    finder = builder.FindQuestionsReq(query=query, globalSearch=True, strictTopic=True, pageSize=limit * 2)

    def answerable(tid, uid):
        return access.full or uid in revealed_quids or (tid.startswith("BANK-") and user.is_paid)

    # select also checks source package and section rights. Never trust URLs supplied by a client.
    seen = blocked_quids | {exclude}
    used = await asyncio.to_thread(bank_search.question_fingerprints, index[0], exclude) if exclude else set()
    picked, _ = await bank_search.select(index, user, bp, section, finder, builder._norm_subject,
                                         set(), set(), seen, used, answerable=answerable)
    if not picked:
        return {"items": []}
    patches = await overrides.load_overrides()
    keys = list(dict.fromkeys(src["pack"] for _, src, _ in picked))[:limit]
    packs = await asyncio.gather(*(b2_storage.get_json("private", key, ttl=builder.BUILDER_B2_TTL_SEC)
                                   for key in keys))
    bodies = dict(zip(keys, packs))
    items = []
    for q, src, _ in picked:
        uid = q["quid"]
        if uid in seen or not answerable(src["id"], uid):
            continue
        raw = bodies.get(src["pack"], {}).get(uid)
        if not raw:
            continue
        body = {**raw, **(patches.get(uid, {}).get("patch") or {})}
        key = str(body.get("answer") or "").strip()
        if key not in ("1", "2", "3", "4", "5"):
            continue
        def populated(field):
            value = body.get(field)
            parts = (value.get("en"), value.get("hi")) if isinstance(value, dict) else (value,)
            return any(str(part).strip() for part in parts if part is not None)

        if not (populated("option_" + key) or populated("option_image_" + key)):
            continue
        items.append({
            **{k: q.get(k) for k in ("quid", "topic", "subject", "sourceTitle", "sourceExam", "sourceYear")},
            "answer": key,
            **{f: _fill_lang(body.get(f)) for f in LANG_FIELDS},
            **{f: body.get(f, "") for f in STR_FIELDS if f != "solution_video"},
        })
        seen.add(uid)
        if len(items) >= limit:
            break
    if any(item["quid"] in access.practice_quids - access.earned_quids for item in items):
        await apply_practice_locks(user, access.practice_quiz_ids)
    return {"items": items}
