"""YouTube playlist/video fetcher and chapter timestamp parser (SyncStudy parity)."""
from __future__ import annotations

import asyncio
import html
import json
import re
import time
import xml.etree.ElementTree as ET
from typing import Any
from urllib.parse import parse_qs, urlparse

from app.core.config import get_settings
from app.core.supabase_db import db

_YT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
    "Cookie": "CONSENT=YES+cb.20210328-17-p0.en+FX+634; SOCS=CAI",
}

_ANDROID_CLIENT_VERSION = "20.10.38"
_ANDROID_HEADERS = {
    "Content-Type": "application/json",
    "User-Agent": f"com.google.android.youtube/{_ANDROID_CLIENT_VERSION} (Linux; U; Android 11) gzip",
    "X-YouTube-Client-Name": "3",
    "X-YouTube-Client-Version": _ANDROID_CLIENT_VERSION,
    "Accept-Language": "en-US,en;q=0.9",
}
_WEB_INNERTUBE_HEADERS = {
    "Content-Type": "application/json",
    "User-Agent": _YT_HEADERS["User-Agent"],
    "X-YouTube-Client-Name": "1",
    "X-YouTube-Client-Version": "2.20241120.01.00",
    "Accept-Language": "en-US,en;q=0.9",
}

_CHAPTER_LINE_RE = re.compile(
    r"(?:^|\n)(?:(?:\d+\.|\*|-|•)\s*)?"
    r"(?:\[|\()?((?:(\d{1,2}):)?([0-5]?\d):([0-5]\d))(?:\]|\))?"
    r"\s*[-:–—|•]?\s*(.+?)(?=\r?\n|$)"
)
_CHAPTER_TAIL_RE = re.compile(
    r"(?:^|\n)(?:(?:\d+\.|\*|-|•)\s*)?([^@\r\n]{2,80}?)\s*(?:[-:–—|•(]\s*|\s+)"
    r"((?:(\d{1,2}):)?([0-5]?\d):([0-5]\d))\)?\s*(?=\r?\n|$)"
)
_ISO_DUR_RE = re.compile(r"^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$")
_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_PLAYLIST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{10,80}$")

_META_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_META_CACHE_TTL = 900.0
_META_CACHE_MAX = 96


def extract_youtube_ref(raw: str, *, video_only: bool = False) -> tuple[str, str]:
    """Return (kind, id) where kind is 'playlist' or 'video', or ('', '') if invalid."""
    text = str(raw or "").strip()
    if not text:
        return "", ""
    if _VIDEO_ID_RE.match(text):
        return "video", text
    if not video_only and text.startswith(("PL", "UU", "OLAK", "RD", "FL")) and _PLAYLIST_ID_RE.match(text):
        return "playlist", text
    if not text.startswith(("http://", "https://")):
        text = "https://" + text
    try:
        parsed = urlparse(text)
    except ValueError:
        return "", ""
    host = (parsed.hostname or "").lower()
    if host not in (
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
        "youtu.be",
        "www.youtu.be",
    ):
        return "", ""
    qs = parse_qs(parsed.query)
    plist = (qs.get("list") or [""])[0].strip()
    # Links shared from a playlist often contain both v= and list=.
    if not video_only and plist and _PLAYLIST_ID_RE.match(plist):
        return "playlist", plist
    if host.endswith("youtu.be"):
        vid = parsed.path.lstrip("/").split("/")[0].strip()
        if _VIDEO_ID_RE.match(vid):
            return "video", vid
    vid = (qs.get("v") or [""])[0].strip()
    if vid and _VIDEO_ID_RE.match(vid):
        return "video", vid
    for prefix in ("/live/", "/shorts/", "/embed/"):
        if prefix in parsed.path:
            seg = parsed.path.split(prefix, 1)[1].split("/")[0].strip()
            if _VIDEO_ID_RE.match(seg):
                return "video", seg
    return "", ""


def parse_iso_duration(val: str) -> int:
    if not val or not isinstance(val, str):
        return 0
    s = val.strip()
    m = _ISO_DUR_RE.match(s)
    if not m:
        return 0
    days = int(m.group(1) or 0)
    hours = int(m.group(2) or 0)
    mins = int(m.group(3) or 0)
    secs = int(m.group(4) or 0)
    return max(0, days * 86400 + hours * 3600 + mins * 60 + secs)


def parse_clock_duration(text: str) -> int:
    """Parse YouTube clock strings like '10:42:36' or '[12:05]' into seconds."""
    cleaned = str(text or "").strip().strip("[]() ")
    parts = [p for p in cleaned.split(":") if p.isdigit()]
    if len(parts) == 3:
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    if len(parts) == 2:
        return int(parts[0]) * 60 + int(parts[1])
    return 0


def parse_chapters(description: str, duration_sec: int = 0) -> list[dict[str, Any]]:
    """Extract clickable video subchapters/topics from a YouTube description."""
    if not description or not isinstance(description, str):
        return []
    raw_hits: list[dict[str, Any]] = []
    for m in _CHAPTER_LINE_RE.finditer(description):
        time_str = m.group(1)
        hh = int(m.group(2) or 0)
        mm = int(m.group(3) or 0)
        ss = int(m.group(4) or 0)
        sec = hh * 3600 + mm * 60 + ss
        title = re.sub(r"^[-:–—|•\s]+", "", (m.group(5) or "").strip())
        title = re.sub(r"[-:–—|•\s]+$", "", title)
        low = title.lower()
        if len(title) < 2:
            continue
        if low.startswith(("http://", "https://", "@", "subscribe", "telegram")):
            continue
        raw_hits.append({"time": sec, "timeStr": time_str, "title": title[:75]})

    if len(raw_hits) < 2:
        for m in _CHAPTER_TAIL_RE.finditer(description):
            title = re.sub(r"^[-:–—|•\s]+", "", (m.group(1) or "").strip())
            title = re.sub(r"[-:–—|•(\s]+$", "", title)
            time_str = m.group(2)
            hh = int(m.group(3) or 0)
            mm = int(m.group(4) or 0)
            ss = int(m.group(5) or 0)
            sec = hh * 3600 + mm * 60 + ss
            low = title.lower()
            if len(title) < 2 or "http" in low or "@" in title:
                continue
            if low.startswith(("subscribe", "telegram", "call", "whatsapp")):
                continue
            raw_hits.append({"time": sec, "timeStr": time_str, "title": title[:75]})

    raw_hits.sort(key=lambda x: x["time"])
    deduped: list[dict[str, Any]] = []
    for item in raw_hits:
        if any(abs(prev["time"] - item["time"]) < 3 for prev in deduped):
            continue
        if duration_sec and item["time"] > duration_sec:
            continue
        deduped.append(item)

    if len(deduped) >= 2 and deduped[0]["time"] > 15:
        deduped.insert(0, {"time": 0, "timeStr": "0:00", "title": "Intro"})
    return deduped if len(deduped) >= 2 else []


def _extract_json_blob(page_html: str, marker: str) -> dict[str, Any] | None:
    """Balanced-brace JSON extractor for ytInitialData / ytInitialPlayerResponse."""
    idx = page_html.find(marker)
    if idx == -1:
        return None
    brace_start = page_html.find("{", idx)
    if brace_start == -1:
        return None
    depth = 0
    in_str = False
    esc = False
    for i in range(brace_start, min(len(page_html), brace_start + 2_500_000)):
        ch = page_html[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                try:
                    return json.loads(page_html[brace_start : i + 1])
                except Exception:
                    return None
    return None


def _text_runs(obj: Any) -> str:
    if isinstance(obj, dict):
        if "simpleText" in obj:
            return str(obj["simpleText"])
        if isinstance(obj.get("runs"), list):
            return "".join(str(r.get("text") or "") for r in obj["runs"] if isinstance(r, dict))
    return ""


def _walk_renderers(node: Any, key: str, out: list[dict[str, Any]]) -> None:
    if isinstance(node, dict):
        if key in node and isinstance(node[key], dict):
            out.append(node[key])
        for v in node.values():
            _walk_renderers(v, key, out)
    elif isinstance(node, list):
        for el in node:
            _walk_renderers(el, key, out)


async def _fetch_via_api(playlist_id: str, api_key: str) -> dict[str, Any] | None:
    client = await db.get_client()
    p_res = await client.get(
        "https://www.googleapis.com/youtube/v3/playlists",
        params={"part": "snippet", "id": playlist_id, "key": api_key},
        timeout=15.0,
    )
    if p_res.status_code != 200:
        return None
    p_items = (p_res.json() or {}).get("items") or []
    if not p_items:
        return None
    psnip = p_items[0].get("snippet") or {}
    thumbs = psnip.get("thumbnails") or {}
    pl_thumb = (
        (thumbs.get("high") or thumbs.get("medium") or thumbs.get("default") or {}).get("url")
        or ""
    )

    raw_items: list[dict[str, Any]] = []
    page_token = ""
    for _ in range(4):  # up to 200 playlist items
        params: dict[str, Any] = {
            "part": "snippet,contentDetails",
            "playlistId": playlist_id,
            "maxResults": 50,
            "key": api_key,
        }
        if page_token:
            params["pageToken"] = page_token
        res = await client.get(
            "https://www.googleapis.com/youtube/v3/playlistItems",
            params=params,
            timeout=15.0,
        )
        if res.status_code != 200:
            break
        data = res.json() or {}
        for it in data.get("items") or []:
            snip = it.get("snippet") or {}
            cd = it.get("contentDetails") or {}
            vid = str(cd.get("videoId") or (snip.get("resourceId") or {}).get("videoId") or "").strip()
            title = str(snip.get("title") or "")
            if not vid or title in ("Private video", "Deleted video"):
                continue
            vthumbs = snip.get("thumbnails") or {}
            thumb = (
                (vthumbs.get("medium") or vthumbs.get("high") or vthumbs.get("default") or {}).get("url")
                or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
            )
            raw_items.append({
                "youtube_video_id": vid,
                "title": title,
                "description": str(snip.get("description") or ""),
                "thumbnail_url": thumb,
                "duration_sec": 0,
            })
        page_token = str(data.get("nextPageToken") or "")
        if not page_token:
            break

    if not raw_items:
        return None

    async def _enrich_batch(batch: list[dict[str, Any]]) -> None:
        ids = ",".join(x["youtube_video_id"] for x in batch)
        vres = await client.get(
            "https://www.googleapis.com/youtube/v3/videos",
            params={"part": "contentDetails,snippet", "id": ids, "key": api_key},
            timeout=15.0,
        )
        if vres.status_code != 200:
            return
        by_id = {v.get("id"): v for v in (vres.json() or {}).get("items") or [] if isinstance(v, dict)}
        for row in batch:
            v = by_id.get(row["youtube_video_id"])
            if not v:
                continue
            dur = parse_iso_duration((v.get("contentDetails") or {}).get("duration") or "")
            full_desc = str((v.get("snippet") or {}).get("description") or row["description"] or "")
            row["duration_sec"] = dur
            row["description"] = full_desc
            row["chapters_json"] = parse_chapters(full_desc, dur)

    batches = [raw_items[i : i + 50] for i in range(0, len(raw_items), 50)]
    await asyncio.gather(*(_enrich_batch(b) for b in batches))

    return {
        "playlist_id": playlist_id,
        "title": str(psnip.get("title") or "YouTube Course"),
        "channel_title": str(psnip.get("channelTitle") or ""),
        "thumbnail_url": pl_thumb or raw_items[0]["thumbnail_url"],
        "videos": raw_items,
    }


async def _fetch_playlist_scrape(playlist_id: str) -> dict[str, Any] | None:
    client = await db.get_client()
    res = await client.get(
        f"https://www.youtube.com/playlist?list={playlist_id}",
        headers=_YT_HEADERS,
        timeout=20.0,
        follow_redirects=True,
    )
    if res.status_code != 200:
        return None
    data = _extract_json_blob(res.text, "var ytInitialData =") or _extract_json_blob(
        res.text, 'window["ytInitialData"] ='
    )
    if not data:
        return None

    renderers: list[dict[str, Any]] = []
    _walk_renderers(data, "playlistVideoRenderer", renderers)
    videos: list[dict[str, Any]] = []
    seen: set[str] = set()
    for r in renderers:
        vid = str(r.get("videoId") or "").strip()
        if not vid or vid in seen:
            continue
        seen.add(vid)
        title = _text_runs(r.get("title")) or "Lecture"
        if title in ("[Private video]", "[Deleted video]"):
            continue
        dur_sec = int(r.get("lengthSeconds") or 0) if str(r.get("lengthSeconds") or "").isdigit() else 0
        if not dur_sec:
            dur_sec = parse_clock_duration(_text_runs(r.get("lengthText")))
        videos.append({
            "youtube_video_id": vid,
            "title": title,
            "description": "",
            "chapters_json": [],
            "thumbnail_url": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            "duration_sec": dur_sec,
        })
        if len(videos) >= 200:
            break

    if not videos:
        lockups: list[dict[str, Any]] = []
        _walk_renderers(data, "lockupViewModel", lockups)
        for lvm in lockups:
            vid = str(lvm.get("contentId") or "").strip()
            if not _VIDEO_ID_RE.match(vid) or vid in seen:
                continue
            seen.add(vid)
            meta_vm = (lvm.get("metadata") or {}).get("lockupMetadataViewModel") or {}
            title = str(((meta_vm.get("title") or {}).get("content")) or "Lecture").strip()
            if title in ("[Private video]", "[Deleted video]"):
                continue
            dur_text = ""
            overlays = ((lvm.get("contentImage") or {}).get("thumbnailViewModel") or {}).get("overlays") or []
            for ov in overlays:
                badges = (ov.get("thumbnailBottomOverlayViewModel") or {}).get("badges") or []
                for b in badges:
                    txt = str((b.get("thumbnailBadgeViewModel") or {}).get("text") or "").strip()
                    if ":" in txt:
                        dur_text = txt
                        break
                if dur_text:
                    break
            videos.append({
                "youtube_video_id": vid,
                "title": title,
                "description": "",
                "chapters_json": [],
                "thumbnail_url": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                "duration_sec": parse_clock_duration(dur_text),
            })
            if len(videos) >= 200:
                break

    if not videos:
        return None

    meta = (data.get("metadata") or {}).get("playlistMetadataRenderer") or {}
    pl_title = str(
        meta.get("title")
        or (data.get("header") or {}).get("pageHeaderRenderer", {}).get("pageTitle")
        or ""
    ).strip()
    if not pl_title:
        m = re.search(r"<title>(.*?)</title>", res.text, re.S)
        pl_title = html.unescape(m.group(1)).replace(" - YouTube", "").strip() if m else "YouTube Course"

    channel = ""
    owners: list[dict[str, Any]] = []
    _walk_renderers(data, "videoOwnerRenderer", owners)
    if owners:
        channel = _text_runs(owners[0].get("title"))

    # Enrich scraped playlist items concurrently via ANDROID /player, falling back to /next
    # so descriptions, durations, and subchapters populate even from cloud IPs.
    sem = asyncio.Semaphore(10)

    async def _enrich_scraped(row: dict[str, Any]) -> None:
        vid = row["youtube_video_id"]
        async with sem:
            pr = await _fetch_player_android(client, vid)
            desc = ""
            dur = row["duration_sec"]
            chaps: list[dict[str, Any]] = []
            if pr:
                vd = pr.get("videoDetails") or {}
                if isinstance(vd, dict):
                    desc = str(vd.get("shortDescription") or "")
                    if str(vd.get("lengthSeconds") or "").isdigit():
                        dur = int(vd["lengthSeconds"])
            if not desc:
                nxt = await _fetch_next_info(client, vid)
                desc = nxt.get("description") or ""
                chaps = nxt.get("chapters") or []
            row["description"] = desc
            if dur > 0:
                row["duration_sec"] = dur
            row["chapters_json"] = parse_chapters(desc, row["duration_sec"]) or chaps

    await asyncio.gather(*(_enrich_scraped(v) for v in videos[:60]))

    return {
        "playlist_id": playlist_id,
        "title": pl_title or "YouTube Course",
        "channel_title": channel,
        "thumbnail_url": videos[0]["thumbnail_url"],
        "videos": videos,
    }


def _fmt_stamp(sec: int) -> str:
    s = max(0, int(sec or 0))
    hh, rem = divmod(s, 3600)
    mm, ss = divmod(rem, 60)
    return f"{hh}:{mm:02d}:{ss:02d}" if hh else f"{mm:02d}:{ss:02d}"


def pick_caption_track(tracks: list[Any], prefs: tuple[str, ...] = ("en", "hi")) -> dict[str, Any] | None:
    """Select best caption track: prefer manual (non-ASR) over ASR in preferred languages."""
    valid = [t for t in tracks if isinstance(t, dict) and str(t.get("baseUrl") or "").startswith("https://")]
    if not valid:
        return None
    for non_asr_only in (True, False):
        for lang in prefs:
            for t in valid:
                code = str(t.get("languageCode") or "").lower()
                is_asr = str(t.get("kind") or "").lower() == "asr"
                if non_asr_only and is_asr:
                    continue
                if code == lang or code.startswith(lang + "-"):
                    return t
    return next((t for t in valid if str(t.get("kind") or "").lower() != "asr"), valid[0])


def format_transcript_segments(segments: list[tuple[int, str]], max_chars: int = 450000) -> str:
    """Group caption segments into ~20-second [mm:ss] blocks for concise LLM context."""
    if not segments:
        return ""
    lines: list[str] = []
    cur_text: list[str] = []
    cur_sec = 0
    total_len = 0
    for sec, raw in segments:
        txt = re.sub(r"\s+", " ", raw).strip()
        if not txt:
            continue
        if not cur_text:
            cur_sec = sec
            cur_text.append(txt)
        elif (sec - cur_sec) >= 20 or sum(len(x) + 1 for x in cur_text) > 420:
            line = f"[{_fmt_stamp(cur_sec)}] {' '.join(cur_text)}"
            lines.append(line)
            total_len += len(line) + 1
            if total_len >= max_chars:
                cur_text = []
                break
            cur_sec = sec
            cur_text = [txt]
        else:
            cur_text.append(txt)
    if cur_text and total_len < max_chars:
        lines.append(f"[{_fmt_stamp(cur_sec)}] {' '.join(cur_text)}")
    return "\n".join(lines)[:max_chars]


def repair_hour_minute_stamps(transcript: str, duration_sec: int = 0) -> str:
    """Fix transcripts from older phone helpers, which stamped lines [HH:MM] instead of [MM:SS].

    Seconds were never recorded, so lines sharing a minute are spread evenly across it.
    """
    lines = [ln.strip() for ln in str(transcript or "").splitlines() if ln.strip()]
    parsed: list[tuple[int, str]] = []
    for ln in lines:
        m = re.match(r"^\[(\d{2}):([0-5]\d)\]\s*(.*)$", ln)
        if not m:
            return transcript
        parsed.append((int(m.group(1)) * 60 + int(m.group(2)), m.group(3)))
    if len(parsed) < 10:  # too little evidence to tell the two formats apart
        return transcript
    per_minute: dict[int, int] = {}
    for minute, _ in parsed:
        per_minute[minute] = per_minute.get(minute, 0) + 1
    last_sec = max(per_minute) * 60
    if duration_sec:
        # Read as MM:SS, such a transcript would end within the first 1/60th of the video.
        is_hour_minute = last_sec <= duration_sec + 60 and (
            last_sec >= duration_sec // 2 or len(parsed) >= 2 * len(per_minute)
        )
    else:
        is_hour_minute = len(parsed) >= 3 * len(per_minute)
    if not is_hour_minute:
        return transcript
    seen: dict[int, int] = {}
    segs: list[tuple[int, str]] = []
    for minute, txt in parsed:
        idx = seen.get(minute, 0)
        seen[minute] = idx + 1
        segs.append((minute * 60 + 60 * idx // per_minute[minute], txt))
    return format_transcript_segments(segs)


def parse_json3_transcript(raw_json: str, max_chars: int = 450000) -> str:
    """Parse YouTube &fmt=json3 caption payload into grouped timestamped transcript lines."""
    try:
        data = json.loads(raw_json)
    except Exception:
        return ""
    events = data.get("events") if isinstance(data, dict) else None
    if not isinstance(events, list):
        return ""
    segs: list[tuple[int, str]] = []
    for ev in events:
        if not isinstance(ev, dict) or not isinstance(ev.get("segs"), list):
            continue
        parts = [html.unescape(str(s.get("utf8") or "")) for s in ev["segs"] if isinstance(s, dict)]
        txt = "".join(parts).replace("\n", " ").strip()
        if txt:
            sec = max(0, int(int(ev.get("tStartMs") or 0) / 1000))
            segs.append((sec, txt))
    return format_transcript_segments(segs, max_chars=max_chars)


def _parse_xml_transcript(raw_xml: str, max_chars: int = 450000) -> str:
    try:
        root = ET.fromstring(raw_xml)
    except Exception:
        return ""
    segs: list[tuple[int, str]] = []
    # srv1 (<text start="sec">)
    for el in root.findall(".//text"):
        st = max(0, int(float(el.attrib.get("start") or 0)))
        txt = html.unescape("".join(el.itertext())).replace("\n", " ").strip()
        if txt:
            segs.append((st, txt))
    # srv3 (<p t="ms" d="ms"><s>word</s></p>)
    if not segs:
        for el in root.findall(".//p"):
            t_ms = el.attrib.get("t")
            if t_ms is None:
                continue
            st = max(0, int(int(float(t_ms)) / 1000))
            txt = html.unescape("".join(el.itertext())).replace("\n", " ").strip()
            if txt:
                segs.append((st, txt))
    return format_transcript_segments(segs, max_chars=max_chars)


def slice_transcript_for_prompt(transcript: str, timestamp_sec: float = 0, max_chars: int = 4000) -> str:
    """Return transcript excerpt centered around timestamp_sec (with brief intro on long videos)."""
    text = str(transcript or "").strip()
    if not text or len(text) <= max_chars:
        return text
    if timestamp_sec <= 60:
        return text[:max_chars]

    lines = text.splitlines()
    stamped: list[tuple[int, str]] = []
    for line in lines:
        m = re.match(r"^\[(?:(\d+):)?(\d{1,2}):(\d{2})\]", line)
        if m:
            sec = int(m.group(1) or 0) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
        else:
            sec = stamped[-1][0] if stamped else 0
        stamped.append((sec, line))

    target_idx = 0
    best_diff = 10**9
    for idx, (sec, _) in enumerate(stamped):
        diff = abs(sec - int(timestamp_sec))
        if diff < best_diff:
            best_diff = diff
            target_idx = idx

    # Expand backwards slightly before timestamp so the current explanation has full context
    start_idx = target_idx
    budget = 0
    while start_idx > 0 and budget < max_chars // 3:
        start_idx -= 1
        budget += len(stamped[start_idx][1]) + 1

    out: list[str] = []
    used = 0
    if start_idx > 1 and max_chars >= 600:
        first_intro = stamped[0][1]
        intro_cap = min(220, max_chars // 6)
        if len(first_intro) > intro_cap:
            first_intro = first_intro[:intro_cap].rstrip() + "…"
        intro_block = f"{first_intro}\n..."
        out.append(intro_block)
        used += len(intro_block) + 1

    for _, line in stamped[start_idx:]:
        if used + len(line) + 1 > max_chars:
            if not out:
                out.append(line[:max_chars])
            break
        out.append(line)
        used += len(line) + 1
    return "\n".join(out)


def _find_nested_key(node: Any, key: str) -> Any:
    if isinstance(node, dict):
        if key in node:
            return node[key]
        for v in node.values():
            hit = _find_nested_key(v, key)
            if hit is not None:
                return hit
    elif isinstance(node, list):
        for el in node:
            hit = _find_nested_key(el, key)
            if hit is not None:
                return hit
    return None


async def _fetch_caption_track_text(client: Any, base_url: str) -> str:
    """Fetch caption track as JSON3 first (Personal_YT pattern), falling back to srv3/srv1 XML."""
    clean_url = re.sub(r"&fmt=[^&]*", "", base_url)
    for url, is_json3 in ((f"{clean_url}&fmt=json3", True), (clean_url, False)):
        try:
            res = await client.get(url, headers=_YT_HEADERS, timeout=12.0)
            if res.status_code != 200 or not res.text.strip():
                continue
            if is_json3 and res.text.lstrip().startswith("{"):
                txt = parse_json3_transcript(res.text)
                if txt:
                    return txt
            elif "<text" in res.text or "<timedtext" in res.text or "<p " in res.text:
                txt = _parse_xml_transcript(res.text)
                if txt:
                    return txt
        except Exception:
            continue
    return ""


async def _fetch_embed_tokens(client: Any, vid: str) -> tuple[str, str]:
    """Fetch INNERTUBE_API_KEY + VISITOR_DATA from lightweight youtube.com/embed/{vid}."""
    try:
        res = await client.get(
            f"https://www.youtube.com/embed/{vid}",
            headers={"User-Agent": _YT_HEADERS["User-Agent"], "Accept-Language": "en-US,en;q=0.9"},
            timeout=10.0,
        )
        if res.status_code != 200:
            return "", ""
        m_key = re.search(r'"INNERTUBE_API_KEY":"([^"]+)"', res.text)
        m_vis = re.search(r'"VISITOR_DATA":"([^"]+)"', res.text)
        return (m_key.group(1) if m_key else ""), (m_vis.group(1) if m_vis else "")
    except Exception:
        return "", ""


async def _fetch_player_android(
    client: Any, vid: str, api_key: str = "", visitor_data: str = ""
) -> dict[str, Any] | None:
    """Personal_YT M4 method: InnerTube ANDROID /youtubei/v1/player (~20KB vs 1MB HTML)."""
    try:
        hdrs = dict(_ANDROID_HEADERS)
        if visitor_data:
            hdrs["X-Goog-Visitor-Id"] = visitor_data
        url = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false"
        if api_key:
            url += f"&key={api_key}"
        res = await client.post(
            url,
            headers=hdrs,
            json={
                "context": {
                    "client": {
                        "clientName": "ANDROID",
                        "clientVersion": _ANDROID_CLIENT_VERSION,
                        "androidSdkVersion": 30,
                        "hl": "en",
                        "gl": "IN",
                    }
                },
                "videoId": vid,
                "contentCheckOk": True,
                "racyCheckOk": True,
            },
            timeout=12.0,
        )
        if res.status_code != 200:
            return None
        data = res.json()
        return data if isinstance(data, dict) else None
    except Exception:
        return None


async def _fetch_player_ios(
    client: Any, vid: str, api_key: str, visitor_data: str = ""
) -> dict[str, Any] | None:
    """IOS InnerTube /player fallback using embed INNERTUBE_API_KEY + VISITOR_DATA."""
    if not api_key:
        return None
    try:
        hdrs = {
            "Content-Type": "application/json",
            "User-Agent": "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X)",
            "X-YouTube-Client-Name": "5",
            "X-YouTube-Client-Version": "20.10.4",
            "Accept-Language": "en-US,en;q=0.9",
        }
        if visitor_data:
            hdrs["X-Goog-Visitor-Id"] = visitor_data
        res = await client.post(
            f"https://www.youtube.com/youtubei/v1/player?key={api_key}&prettyPrint=false",
            headers=hdrs,
            json={
                "context": {
                    "client": {
                        "clientName": "IOS",
                        "clientVersion": "20.10.4",
                        "deviceMake": "Apple",
                        "deviceModel": "iPhone16,2",
                        "hl": "en",
                        "gl": "IN",
                    }
                },
                "videoId": vid,
            },
            timeout=12.0,
        )
        if res.status_code != 200:
            return None
        data = res.json()
        return data if isinstance(data, dict) else None
    except Exception:
        return None


_WEB_CLIENT_CACHE: dict[str, Any] = {"at": 0.0, "version": "", "visitor": ""}
_WEB_CLIENT_TTL = 21600.0  # 6h


async def _live_web_client(client: Any, vid: str = "") -> tuple[str, str]:
    """Current WEB client version + visitor data from the watch page (cached).

    YouTube rejects inner-tube calls made with a stale client version, so read
    the version the site itself ships instead of hard-coding one.
    """
    now = time.monotonic()
    if _WEB_CLIENT_CACHE["version"] and (now - _WEB_CLIENT_CACHE["at"]) < _WEB_CLIENT_TTL:
        return str(_WEB_CLIENT_CACHE["version"]), str(_WEB_CLIENT_CACHE["visitor"])
    version, visitor = "2.20241120.01.00", ""
    try:
        res = await client.get(
            f"https://www.youtube.com/watch?v={vid or 'dQw4w9WgXcQ'}",
            headers=_YT_HEADERS, timeout=12.0, follow_redirects=True,
        )
        if res.status_code == 200:
            m = re.search(r'"INNERTUBE_CLIENT_VERSION":"([^"]+)"', res.text)
            if m:
                version = m.group(1)
            m2 = re.search(r'"VISITOR_DATA":"([^"]+)"', res.text)
            if m2:
                visitor = m2.group(1)
    except Exception:
        pass
    _WEB_CLIENT_CACHE.update({"at": now, "version": version, "visitor": visitor})
    return version, visitor


async def _fetch_next_info(client: Any, vid: str) -> dict[str, Any]:
    """Call InnerTube /youtubei/v1/next (works even when /player hits datacenter LOGIN_REQUIRED)."""
    out: dict[str, Any] = {
        "title": "",
        "description": "",
        "chapters": [],
        "transcript_params": "",
        "visitor_data": "",
    }
    version, visitor = await _live_web_client(client, vid)
    ctx = {
        "client": {
            "clientName": "WEB",
            "clientVersion": version,
            "hl": "en",
            "gl": "IN",
            "visitorData": visitor,
        }
    }
    try:
        hdrs = dict(_WEB_INNERTUBE_HEADERS)
        hdrs["X-YouTube-Client-Version"] = version
        if visitor:
            hdrs["X-Goog-Visitor-Id"] = visitor
        hdrs["Origin"] = "https://www.youtube.com"
        nres = await client.post(
            "https://www.youtube.com/youtubei/v1/next?prettyPrint=false",
            headers=hdrs,
            json={"context": ctx, "videoId": vid},
            timeout=12.0,
        )
        if nres.status_code != 200:
            return out
        nj = nres.json()
        if not isinstance(nj, dict):
            return out
        out["visitor_data"] = str((nj.get("responseContext") or {}).get("visitorData") or "")

        vp: list[dict[str, Any]] = []
        _walk_renderers(nj, "videoPrimaryInfoRenderer", vp)
        if vp:
            out["title"] = _text_runs(vp[0].get("title")).strip()

        exp_body: list[dict[str, Any]] = []
        _walk_renderers(nj, "expandableVideoDescriptionBodyRenderer", exp_body)
        if exp_body:
            attr = exp_body[0].get("attributedDescriptionBodyText")
            if isinstance(attr, dict) and attr.get("content"):
                out["description"] = str(attr["content"])

        if not out["description"]:
            vs: list[dict[str, Any]] = []
            _walk_renderers(nj, "videoSecondaryInfoRenderer", vs)
            if vs:
                attr = vs[0].get("attributedDescription")
                if isinstance(attr, dict) and attr.get("content"):
                    out["description"] = str(attr["content"])
                elif vs[0].get("description"):
                    out["description"] = _text_runs(vs[0]["description"])

        crends: list[dict[str, Any]] = []
        _walk_renderers(nj, "chapterRenderer", crends)
        if not crends:
            _walk_renderers(nj, "macroMarkersListItemRenderer", crends)
        seen_t: set[int] = set()
        extracted: list[dict[str, Any]] = []
        for r in crends:
            ms = int(r.get("timeRangeStartMillis") or -1)
            t_str = _text_runs(r.get("timeDescription"))
            sec = ms // 1000 if ms >= 0 else parse_clock_duration(t_str)
            ctitle = _text_runs(r.get("title")).strip()
            if sec >= 0 and ctitle and sec not in seen_t:
                seen_t.add(sec)
                extracted.append({"time": sec, "timeStr": t_str or _fmt_stamp(sec), "title": ctitle[:75]})
        extracted.sort(key=lambda x: x["time"])
        if len(extracted) >= 2:
            out["chapters"] = extracted

        ep = _find_nested_key(nj, "getTranscriptEndpoint")
        if isinstance(ep, dict) and ep.get("params"):
            out["transcript_params"] = str(ep["params"])
    except Exception:
        pass
    return out


async def _fetch_transcript_via_innertube_panel(
    client: Any, vid: str, params: str = "", visitor_data: str = ""
) -> str:
    """Personal_YT M1 method: /youtubei/v1/next -> getTranscriptEndpoint -> /get_transcript."""
    version, live_visitor = await _live_web_client(client, vid)
    visitor_data = visitor_data or live_visitor
    ctx = {
        "client": {
            "clientName": "WEB",
            "clientVersion": version,
            "hl": "en",
            "gl": "IN",
            "visitorData": visitor_data,
        }
    }
    try:
        if not params:
            info = await _fetch_next_info(client, vid)
            params = info["transcript_params"]
            visitor_data = visitor_data or info["visitor_data"]
        if not params:
            return ""
        hdrs = {**_WEB_INNERTUBE_HEADERS, "Origin": "https://www.youtube.com"}
        if visitor_data:
            hdrs["X-Goog-Visitor-Id"] = visitor_data
        tres = await client.post(
            "https://www.youtube.com/youtubei/v1/get_transcript?prettyPrint=false",
            headers=hdrs,
            json={"context": ctx, "params": params},
            timeout=12.0,
        )
        if tres.status_code != 200:
            return ""
        renderers: list[dict[str, Any]] = []
        _walk_renderers(tres.json(), "transcriptSegmentRenderer", renderers)
        segs: list[tuple[int, str]] = []
        for r in renderers:
            sec = max(0, int(int(r.get("startMs") or 0) / 1000))
            txt = _text_runs(r.get("snippet")).strip()
            if txt:
                segs.append((sec, txt))
        return format_transcript_segments(segs)
    except Exception:
        return ""


def sample_transcript_for_chapters(transcript: str, max_chars: int = 11000) -> str:
    """Sample evenly spaced timestamped lines across a full lecture transcript for AI chaptering."""
    lines = [ln.strip() for ln in str(transcript or "").splitlines() if ln.strip()]
    if not lines:
        return ""
    joined = "\n".join(lines)
    if len(joined) <= max_chars:
        return joined
    step = max(1, len(lines) // 42)
    picked = lines[::step]
    out: list[str] = []
    used = 0
    for ln in picked:
        short_ln = ln[:260]
        if used + len(short_ln) + 1 > max_chars:
            break
        out.append(short_ln)
        used += len(short_ln) + 1
    return "\n".join(out)


def split_transcript_into_windows(
    transcript: str, window_sec: int = 780, max_window_chars: int = 7500
) -> list[dict[str, Any]]:
    """Split full timestamped transcript sequentially into time-bounded chunks for full-video extraction."""
    lines = [ln.strip() for ln in str(transcript or "").splitlines() if ln.strip()]
    if not lines:
        return []

    stamped: list[tuple[int, str]] = []
    for line in lines:
        m = re.match(r"^\[(?:(\d+):)?(\d{1,2}):(\d{2})\]", line)
        if m:
            sec = int(m.group(1) or 0) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
        else:
            sec = stamped[-1][0] if stamped else 0
        stamped.append((sec, line))

    windows: list[dict[str, Any]] = []
    cur_lines: list[str] = []
    cur_chars = 0
    win_start = stamped[0][0]
    last_sec = win_start

    for sec, line in stamped:
        if cur_lines and ((sec - win_start) >= window_sec or cur_chars + len(line) + 1 > max_window_chars):
            windows.append({
                "startSec": win_start,
                "endSec": last_sec,
                "label": f"{_fmt_stamp(win_start)} - {_fmt_stamp(last_sec)}",
                "text": "\n".join(cur_lines),
            })
            cur_lines = []
            cur_chars = 0
            win_start = sec
        cur_lines.append(line)
        cur_chars += len(line) + 1
        last_sec = sec

    if cur_lines:
        windows.append({
            "startSec": win_start,
            "endSec": last_sec,
            "label": f"{_fmt_stamp(win_start)} - {_fmt_stamp(last_sec)}",
            "text": "\n".join(cur_lines),
        })
    return windows


def _parse_vtt_transcript(raw: str, max_chars: int = 450000) -> str:
    """Parse WebVTT captions into grouped timestamped transcript lines."""
    segs: list[tuple[int, str]] = []
    ts_re = re.compile(r"(\d{2}):(\d{2}):(\d{2})[.,]\d{3}\s*-->")
    cur: int | None = None
    buf: list[str] = []

    def flush() -> None:
        nonlocal cur, buf
        if cur is not None and buf:
            txt = html.unescape(re.sub(r"<[^>]+>", " ", " ".join(buf)))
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
    return format_transcript_segments(segs, max_chars=max_chars)


def _ytdlp_subs_sync(vid: str) -> str:
    """Extract subtitles with yt-dlp (it tracks YouTube's client changes).

    One language per invocation so a failure/rate-limit on one track can never
    block the other, and every outcome is logged for diagnosis.
    """
    import glob as _glob
    import logging
    import tempfile

    import yt_dlp

    log = logging.getLogger("youtube_course.ytdlp")
    url = f"https://www.youtube.com/watch?v={vid}"
    with tempfile.TemporaryDirectory() as tmp:
        for lang in ("hi", "en"):
            outtmpl = f"{tmp}/{vid}.%(ext)s"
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
                "outtmpl": outtmpl,
            }
            err = ""
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    ydl.download([url])
            except Exception as exc:  # yt-dlp raises DownloadError per track
                err = str(exc)[:160]
            files = _glob.glob(f"{tmp}/*.{lang}.vtt")
            log.info("[ytdlp] vid=%s lang=%s files=%s err=%s", vid, lang, [f.rsplit('/', 1)[-1] for f in files], err)
            if files:
                with open(files[0], encoding="utf-8", errors="ignore") as fh:
                    parsed = _parse_vtt_transcript(fh.read())
                log.info("[ytdlp] vid=%s lang=%s parsed_chars=%d", vid, lang, len(parsed))
                if parsed:
                    return parsed
    return ""


TRANSCRIPT_ENDPOINT_KEY = "catalog/transcript-endpoint.json"


async def get_transcript_service_base() -> str:
    """Current Termux-helper URL: last registered by the helper, else env fallback."""
    try:
        from app.core.b2 import b2_storage

        saved = await b2_storage.get_json("private", TRANSCRIPT_ENDPOINT_KEY, ttl=60)
        if isinstance(saved, dict) and str(saved.get("url") or "").startswith("https://"):
            return str(saved["url"]).rstrip("/")
    except Exception:
        pass
    return (get_settings().transcript_service_url or "").rstrip("/")


async def save_transcript_service_base(url: str) -> None:
    from app.core.b2 import b2_storage

    import json as _json

    raw = _json.dumps({"url": url, "updated_at": int(time.time())}).encode("utf-8")
    await b2_storage.upload_bytes("private", TRANSCRIPT_ENDPOINT_KEY, raw, "application/json")
    b2_storage.purge_cache(TRANSCRIPT_ENDPOINT_KEY)


async def _fetch_transcript_via_service(vid: str, client: Any) -> str:
    """Fetch the transcript from the user's own Termux helper (residential IP)."""
    settings = get_settings()
    base = await get_transcript_service_base()
    if not base:
        return ""
    headers = {"Accept": "application/json"}
    if settings.transcript_service_key:
        headers["X-Api-Key"] = settings.transcript_service_key
    try:
        res = await client.get(f"{base}/transcript", params={"video": vid}, headers=headers, timeout=90.0)
        if res.status_code != 200:
            return ""
        data = res.json()
        return str(data.get("transcript") or "")
    except Exception:
        return ""


async def _fetch_transcript_via_ytdlp(vid: str) -> str:
    try:
        return await asyncio.to_thread(_ytdlp_subs_sync, vid)
    except Exception:
        return ""


async def fetch_video_metadata(video_id: str, include_transcript: bool = False) -> dict[str, Any]:
    """Fetch full video description, parsed chapters, and optional transcript (M4/Web/M1 cascade)."""
    vid = str(video_id or "").strip()
    if not _VIDEO_ID_RE.match(vid):
        raise ValueError("Invalid YouTube video ID")

    now = time.monotonic()
    hit = _META_CACHE.get(vid)
    # Never serve a cached EMPTY transcript: one transient fetch failure must not
    # keep the notes on "no transcript available" for the whole TTL.
    if (
        hit
        and (now - hit[0]) < _META_CACHE_TTL
        and (not include_transcript or str(hit[1].get("transcriptFull") or "").strip())
    ):
        return hit[1]

    settings = get_settings()
    client = await db.get_client()
    title = ""
    description = ""
    channel_title = ""
    duration_sec = 0
    transcript_full = ""

    if settings.youtube_api_key:
        try:
            vres = await client.get(
                "https://www.googleapis.com/youtube/v3/videos",
                params={"part": "snippet,contentDetails", "id": vid, "key": settings.youtube_api_key},
                timeout=12.0,
            )
            if vres.status_code == 200:
                items = (vres.json() or {}).get("items") or []
                if items:
                    snip = items[0].get("snippet") or {}
                    title = str(snip.get("title") or "")
                    description = str(snip.get("description") or "")
                    channel_title = str(snip.get("channelTitle") or "")
                    duration_sec = parse_iso_duration((items[0].get("contentDetails") or {}).get("duration") or "")
        except Exception:
            pass

    def _absorb_player_response(pr: dict[str, Any]) -> list[Any]:
        nonlocal title, description, channel_title, duration_sec
        vd = pr.get("videoDetails") or {}
        if isinstance(vd, dict):
            title = title or str(vd.get("title") or "")
            description = description or str(vd.get("shortDescription") or "")
            channel_title = channel_title or str(vd.get("author") or "")
            if not duration_sec and str(vd.get("lengthSeconds") or "").isdigit():
                duration_sec = int(vd["lengthSeconds"])
        return (
            ((pr.get("captions") or {}).get("playerCaptionsTracklistRenderer") or {}).get("captionTracks")
            or []
        )

    # Primary fast path: Personal_YT M4 (ANDROID InnerTube /player) when missing metadata or transcript
    if not description or include_transcript:
        pr_android = await _fetch_player_android(client, vid)
        if pr_android:
            tracks = _absorb_player_response(pr_android)
            if include_transcript and tracks:
                pick = pick_caption_track(tracks)
                if pick:
                    transcript_full = await _fetch_caption_track_text(client, str(pick["baseUrl"]))

    # Fallback 1: Embed tokens + IOS/ANDROID /player when unkeyed /player hit LOGIN_REQUIRED
    if not description or (include_transcript and not transcript_full):
        emb_key, emb_vis = await _fetch_embed_tokens(client, vid)
        if emb_key:
            for pr_fn in (_fetch_player_ios, _fetch_player_android):
                pr_tok = await pr_fn(client, vid, emb_key, emb_vis)
                if pr_tok:
                    tracks = _absorb_player_response(pr_tok)
                    if include_transcript and not transcript_full and tracks:
                        pick = pick_caption_track(tracks)
                        if pick:
                            transcript_full = await _fetch_caption_track_text(client, str(pick["baseUrl"]))
                            if transcript_full:
                                break
                if description and (not include_transcript or transcript_full):
                    break

    # Fallback 2: Web watch?v=... HTML ytInitialPlayerResponse
    next_chapters: list[dict[str, Any]] = []
    if not description or (include_transcript and not transcript_full):
        try:
            wres = await client.get(
                f"https://www.youtube.com/watch?v={vid}",
                headers=_YT_HEADERS,
                timeout=15.0,
                follow_redirects=True,
            )
            if wres.status_code == 200:
                pr = _extract_json_blob(wres.text, "var ytInitialPlayerResponse =") or _extract_json_blob(
                    wres.text, "ytInitialPlayerResponse ="
                )
                if pr:
                    tracks = _absorb_player_response(pr)
                    if include_transcript and not transcript_full and tracks:
                        pick = pick_caption_track(tracks)
                        if pick:
                            transcript_full = await _fetch_caption_track_text(client, str(pick["baseUrl"]))
        except Exception:
            pass

    # Fallback 3: InnerTube /youtubei/v1/next (yields title, full description, & chapters even on cloud IPs)
    if not description or not title or (include_transcript and not transcript_full):
        nxt = await _fetch_next_info(client, vid)
        title = title or nxt.get("title") or ""
        description = description or nxt.get("description") or ""
        next_chapters = nxt.get("chapters") or []
        if include_transcript and not transcript_full and nxt.get("transcript_params"):
            transcript_full = await _fetch_transcript_via_innertube_panel(
                client, vid, params=nxt["transcript_params"], visitor_data=nxt["visitor_data"]
            )

    # Fallback 4: the user's own Termux transcript server (residential IP)
    if include_transcript and not transcript_full:
        transcript_full = repair_hour_minute_stamps(await _fetch_transcript_via_service(vid, client), duration_sec)

    # Fallback 5: yt-dlp subtitle extraction (keeps up with YouTube client changes)
    if include_transcript and not transcript_full:
        transcript_full = await _fetch_transcript_via_ytdlp(vid)

    if not title:
        try:
            ores = await client.get(
                "https://www.youtube.com/oembed",
                params={"url": f"https://www.youtube.com/watch?v={vid}", "format": "json"},
                timeout=8.0,
            )
            if ores.status_code == 200:
                oj = ores.json() or {}
                title = str(oj.get("title") or "")
                channel_title = channel_title or str(oj.get("author_name") or "")
        except Exception:
            pass

    chapters = parse_chapters(description, duration_sec) or next_chapters
    # Fallback: inspect YouTube watch ytInitialData native chapterRenderer if description yielded none
    if not chapters:
        try:
            if "wres" not in locals():
                wres = await client.get(
                    f"https://www.youtube.com/watch?v={vid}",
                    headers=_YT_HEADERS,
                    timeout=12.0,
                    follow_redirects=True,
                )
            if wres.status_code == 200:
                init_data = _extract_json_blob(wres.text, "var ytInitialData =")
                if init_data:
                    crends: list[dict[str, Any]] = []
                    _walk_renderers(init_data, "chapterRenderer", crends)
                    if not crends:
                        _walk_renderers(init_data, "macroMarkersListItemRenderer", crends)
                    seen_t: set[int] = set()
                    extracted: list[dict[str, Any]] = []
                    for r in crends:
                        ms = int(r.get("timeRangeStartMillis") or -1)
                        t_str = _text_runs(r.get("timeDescription"))
                        sec = ms // 1000 if ms >= 0 else parse_clock_duration(t_str)
                        ctitle = _text_runs(r.get("title")).strip()
                        if sec >= 0 and ctitle and sec not in seen_t:
                            seen_t.add(sec)
                            extracted.append({"time": sec, "timeStr": t_str or _fmt_stamp(sec), "title": ctitle[:75]})
                    extracted.sort(key=lambda x: x["time"])
                    if len(extracted) >= 2:
                        chapters = extracted
        except Exception:
            pass

    payload: dict[str, Any] = {
        "videoId": vid,
        "title": title or "YouTube Lecture",
        "metadataAvailable": bool(title.strip()),
        "channelTitle": channel_title,
        "description": description,
        "durationSec": duration_sec,
        "thumbnailUrl": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
        "chapters": chapters,
    }
    if include_transcript:
        payload["transcriptPreview"] = transcript_full[:12000]
        payload["transcriptFull"] = transcript_full

    if len(_META_CACHE) >= _META_CACHE_MAX:
        oldest = min(_META_CACHE, key=lambda k: _META_CACHE[k][0])
        _META_CACHE.pop(oldest, None)
    _META_CACHE[vid] = (now, payload)
    return payload


async def fetch_course_source(raw_url: str) -> dict[str, Any]:
    """Import a YouTube playlist or single video into a normalized course descriptor."""
    kind, ref_id = extract_youtube_ref(raw_url)
    if not kind or not ref_id:
        raise ValueError("Please enter a valid YouTube playlist or video URL.")

    settings = get_settings()
    if kind == "playlist":
        course: dict[str, Any] | None = None
        if settings.youtube_api_key:
            try:
                course = await _fetch_via_api(ref_id, settings.youtube_api_key)
            except Exception:
                course = None
        if course is None:
            course = await _fetch_playlist_scrape(ref_id)
        if not course or not course.get("videos"):
            raise ValueError("Could not load videos from this YouTube playlist (it may be private or empty).")
        return course

    meta = await fetch_video_metadata(ref_id, include_transcript=False)
    return {
        "playlist_id": f"vid-{ref_id}",
        "title": meta["title"],
        "channel_title": meta["channelTitle"],
        "thumbnail_url": meta["thumbnailUrl"],
        "videos": [
            {
                "youtube_video_id": ref_id,
                "title": meta["title"],
                "description": meta["description"],
                "chapters_json": meta["chapters"],
                "thumbnail_url": meta["thumbnailUrl"],
                "duration_sec": meta["durationSec"],
            }
        ],
    }
