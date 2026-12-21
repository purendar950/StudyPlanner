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

_CHAPTER_LINE_RE = re.compile(
    r"(?:^|\n)(?:(?:\d+\.|\*|-|•)\s*)?"
    r"(?:\[|\()?((?:(\d{1,2}):)?([0-5]?\d):([0-5]\d))(?:\]|\))?"
    r"\s*[-:–—|•]?\s*(.+?)(?=\r?\n|$)"
)
_ISO_DUR_RE = re.compile(r"^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$")
_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_PLAYLIST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{10,80}$")

_META_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_META_CACHE_TTL = 900.0
_META_CACHE_MAX = 256


def extract_youtube_ref(raw: str) -> tuple[str, str]:
    """Return (kind, id) where kind is 'playlist' or 'video', or ('', '') if invalid."""
    text = str(raw or "").strip()
    if not text:
        return "", ""
    if _VIDEO_ID_RE.match(text):
        return "video", text
    if text.startswith(("PL", "UU", "OLAK", "RD", "FL")) and _PLAYLIST_ID_RE.match(text):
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
    if plist and _PLAYLIST_ID_RE.match(plist):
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
    """Parse YouTube clock strings like '10:42:36' or '12:05' into seconds."""
    parts = [p for p in str(text or "").strip().split(":") if p.isdigit()]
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

    return {
        "playlist_id": playlist_id,
        "title": pl_title or "YouTube Course",
        "channel_title": channel,
        "thumbnail_url": videos[0]["thumbnail_url"],
        "videos": videos,
    }


async def fetch_video_metadata(video_id: str, include_transcript: bool = False) -> dict[str, Any]:
    """Fetch full video description, parsed chapters, and optional transcript excerpt."""
    vid = str(video_id or "").strip()
    if not _VIDEO_ID_RE.match(vid):
        raise ValueError("Invalid YouTube video ID")

    now = time.monotonic()
    hit = _META_CACHE.get(vid)
    if hit and (now - hit[0]) < _META_CACHE_TTL and (not include_transcript or "transcriptPreview" in hit[1]):
        return hit[1]

    settings = get_settings()
    client = await db.get_client()
    title = ""
    description = ""
    channel_title = ""
    duration_sec = 0
    transcript_text = ""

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

    if not description or include_transcript:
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
                    vd = pr.get("videoDetails") or {}
                    title = title or str(vd.get("title") or "")
                    description = description or str(vd.get("shortDescription") or "")
                    channel_title = channel_title or str(vd.get("author") or "")
                    if not duration_sec and str(vd.get("lengthSeconds") or "").isdigit():
                        duration_sec = int(vd["lengthSeconds"])
                    if include_transcript:
                        tracks = (
                            ((pr.get("captions") or {}).get("playerCaptionsTracklistRenderer") or {}).get(
                                "captionTracks"
                            )
                            or []
                        )
                        pick = next(
                            (t for t in tracks if str(t.get("languageCode") or "").startswith("en")),
                            tracks[0] if tracks else None,
                        )
                        base_url = str(pick.get("baseUrl") or "") if isinstance(pick, dict) else ""
                        if base_url.startswith("https://"):
                            tres = await client.get(base_url, headers=_YT_HEADERS, timeout=10.0)
                            if tres.status_code == 200 and "<text" in tres.text:
                                try:
                                    root = ET.fromstring(tres.text)
                                    segs = []
                                    for el in root.findall(".//text"):
                                        st = float(el.attrib.get("start") or 0)
                                        mm, ss = divmod(int(st), 60)
                                        txt = html.unescape("".join(el.itertext())).replace("\n", " ").strip()
                                        if txt:
                                            segs.append(f"[{mm:02d}:{ss:02d}] {txt}")
                                    transcript_text = "\n".join(segs)[:12000]
                                except Exception:
                                    pass
        except Exception:
            pass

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

    chapters = parse_chapters(description, duration_sec)
    payload: dict[str, Any] = {
        "videoId": vid,
        "title": title or "YouTube Lecture",
        "channelTitle": channel_title,
        "description": description,
        "durationSec": duration_sec,
        "thumbnailUrl": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
        "chapters": chapters,
    }
    if include_transcript:
        payload["transcriptPreview"] = transcript_text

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
