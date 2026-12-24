#!/usr/bin/env python3
"""Transcript service — run it anywhere with a residential/mobile IP (e.g. Termux).

StudyPlanner's cloud backend cannot fetch YouTube captions from datacenter IPs
(YouTube serves them empty responses), so this tiny server does the fetching
from a trusted network and returns the plain transcript as JSON.

Run:
    pip install yt-dlp
    python transcript_server.py            # listens on 127.0.0.1:8765
    # optional secret:  TRANSCRIPT_SECRET=some-long-random python transcript_server.py

Expose it publicly (pick one):
    cloudflared tunnel --url http://127.0.0.1:8765
    ngrok http 8765
Then in Vercel set:
    TRANSCRIPT_SERVICE_URL=https://<your-tunnel-url>
    TRANSCRIPT_SERVICE_KEY=<same secret, if you set one>

Endpoints:
    GET /health                       -> {"ok": true}
    GET /transcript?video=<id>        -> {"video": id, "lang": "hi", "chars": N, "transcript": "..."}
                                         (header X-Api-Key required if TRANSCRIPT_SECRET is set)

Results are cached on disk (~/.cache/transcript_server/<id>.v2.json), so repeat
requests are instant and cost no YouTube traffic.
"""
from __future__ import annotations

import glob
import html as html_mod
import json
import os
import re
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HOST = os.environ.get("TRANSCRIPT_HOST", "127.0.0.1")
ALLOWED_ORIGINS = {
    *(o.strip() for o in os.environ.get(
        "TRANSCRIPT_ALLOWED_ORIGINS",
        "https://study-planner-sepia.vercel.app,https://purendar950.github.io",
    ).split(",") if o.strip()),
}
PORT = int(os.environ.get("TRANSCRIPT_PORT", "8765"))
SECRET = (os.environ.get("TRANSCRIPT_SECRET") or "").strip()
CACHE_DIR = Path(os.environ.get("TRANSCRIPT_CACHE", str(Path.home() / ".cache" / "transcript_server")))
CACHE_DIR.mkdir(parents=True, exist_ok=True)
LOCK = threading.Lock()


def parse_vtt(raw: str, max_chars: int = 450000) -> str:
    segs: list[tuple[int, str]] = []
    ts_re = re.compile(r"(\d{2}):(\d{2}):(\d{2})[.,]\d{3}\s*-->")
    cur: int | None = None
    buf: list[str] = []

    def flush() -> None:
        nonlocal cur, buf
        if cur is not None and buf:
            txt = html_mod.unescape(re.sub(r"<[^>]+>", " ", " ".join(buf)))
            txt = re.sub(r"\s+", " ", txt).strip()
            if txt:
                segs.append((cur, txt))
        buf = []

    for line in raw.splitlines():
        m = ts_re.match(line.strip())
        if m:
            flush()
            cur = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
            continue
        if not line.strip():
            flush()
            cur = None
            continue
        if line.startswith(("WEBVTT", "NOTE", "Kind:", "Language:")):
            continue
        if cur is not None:
            buf.append(line)
    flush()

    out: list[str] = []
    total = 0
    for sec, txt in segs:
        hours, mins, secs = sec // 3600, (sec % 3600) // 60, sec % 60
        stamp = f"{hours}:{mins:02d}:{secs:02d}" if hours else f"{mins:02d}:{secs:02d}"
        line = f"[{stamp}] {txt}"
        out.append(line)
        total += len(line) + 1
        if total >= max_chars:
            break
    return "\n".join(out)


def fetch_transcript(vid: str) -> tuple[str, str]:
    """Return (transcript_text, lang). Raises RuntimeError on failure."""
    import yt_dlp

    with tempfile.TemporaryDirectory() as tmp:
        for lang in ("hi", "en"):
            opts = {
                "skip_download": True,
                "quiet": True,
                "no_warnings": True,
                "noplaylist": True,
                "ignoreerrors": True,
                "writesubtitles": True,
                "writeautomaticsub": True,
                "subtitleslangs": [lang],
                "subtitlesformat": "vtt",
                "outtmpl": f"{tmp}/{vid}.%(ext)s",
            }
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    ydl.download([f"https://www.youtube.com/watch?v={vid}"])
            except Exception:
                pass
            files = glob.glob(f"{tmp}/*.{lang}.vtt")
            if files:
                parsed = parse_vtt(Path(files[0]).read_text(encoding="utf-8", errors="ignore"))
                if parsed:
                    return parsed, lang
    raise RuntimeError("no subtitle track could be downloaded for this video")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # keep console tidy
        print(f"[transcript_server] {self.address_string()} {fmt % args}", flush=True)

    def _json(self, code: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        for k, v in self._cors_headers().items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _origin_allowed(self) -> bool:
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return False
        if origin in ALLOWED_ORIGINS:
            return True
        return bool(re.match(r"https?://(localhost|127\.0\.0\.1)(:\d+)?$", origin))

    def _cors_headers(self) -> dict:
        origin = (self.headers.get("Origin") or "").strip()
        if origin and self._origin_allowed():
            return {
                "Access-Control-Allow-Origin": origin,
                "Access-Control-Allow-Methods": "GET, OPTIONS",
                "Access-Control-Allow-Headers": "X-Api-Key, Content-Type",
                "Vary": "Origin",
            }
        return {}

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        for k, v in self._cors_headers().items():
            self.send_header(k, v)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _authorized(self) -> bool:
        # Browser on the same device: allowlisted Origin (no key needed).
        if self._origin_allowed():
            return True
        if SECRET:
            return (self.headers.get("X-Api-Key") or "") == SECRET
        return not (self.headers.get("Origin") or "").strip()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            return self._json(200, {"ok": True})
        if parsed.path != "/transcript":
            return self._json(404, {"error": "not found (use /transcript?video=<id>)"})
        if not self._authorized():
            return self._json(401, {"error": "invalid api key"})
        vid = (parse_qs(parsed.query).get("video") or [""])[0].strip()
        if not vid or not re.fullmatch(r"[A-Za-z0-9_-]{11}", vid):
            return self._json(400, {"error": "valid 11-char video id required"})

        # v2: older cache files hold hour:minute stamps without seconds.
        cache_file = CACHE_DIR / f"{vid}.v2.json"
        if cache_file.is_file():
            try:
                data = json.loads(cache_file.read_text(encoding="utf-8"))
                return self._json(200, data)
            except Exception:
                pass

        with LOCK:  # one download at a time; yt-dlp is chatty
            try:
                text, lang = fetch_transcript(vid)
            except Exception as exc:
                return self._json(404, {"error": str(exc)[:200]})
        payload = {"video": vid, "lang": lang, "chars": len(text), "transcript": text}
        try:
            cache_file.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass
        return self._json(200, payload)


def main() -> None:
    print(f"transcript server on http://{HOST}:{PORT}  (cache: {CACHE_DIR})", flush=True)
    if not SECRET:
        print("WARNING: TRANSCRIPT_SECRET not set — anyone who can reach this port can use it.", flush=True)
    print("Expose with:  cloudflared tunnel --url http://127.0.0.1:8765   (or: ngrok http 8765)", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
