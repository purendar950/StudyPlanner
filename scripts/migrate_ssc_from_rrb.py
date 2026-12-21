"""Migrate SSC catalog & Question Bank v4 packs from ../rrb-mock-practice into Backblaze B2.

Pure Python stdlib (no boto3 required locally) using AWS S3 Signature V4 PutObject.
Generates modular v2 catalog JSONs matching mockmatrixhub.in topology and uploads:
  - public bucket:  catalog/v2/*.json (boards, ssc, lazy nodes)
  - private bucket: packs/ssc-qb-XXX.json (sharded question bank) + tests/*.json (manifests)
"""

from __future__ import annotations

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
import datetime
import hashlib
import hmac
import html
import json
import os
from pathlib import Path
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

STUDYPLANNER_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_RRB_DIR = STUDYPLANNER_ROOT.parent / "rrb-mock-practice"

EXAM_META = [
    ("cgl", "SSC CGL", "Combined Graduate Level", "grad-cap", "new"),
    ("chsl", "SSC CHSL", "Combined Higher Secondary Level", "notebook", ""),
    ("mts", "SSC MTS", "Multi Tasking Staff", "briefcase", ""),
    ("cpo", "SSC CPO", "Central Police Organization", "shield-check", ""),
    ("steno", "SSC STENO", "Stenographer Grade C & D", "keyboard", ""),
    ("selection-post", "SSC PHASE", "Selection Posts Phase", "id-badge", ""),
    ("gd", "SSC GD", "GD CONSTABLE", "shield-star", ""),
    ("je", "SSC JE", "Junior Engineer (GK PYQ)", "compass", "New"),
    ("delhi-police", "DELHI POLICE CONSTABLE", "Delhi Police PYQ (2017–2025)", "shield-check", "New"),
    ("dp-head-constable", "DP HEAD CONSTABLE", "Ministerial & AWO/TPO (2022–2025)", "shield-star", "New"),
    ("challenge-75", "75 DAYS HARD CHALLENGE", "Maths & GK Topic Sets", "zap", "New"),
    ("pyct", "SSC PYCT SETS", "Topic-Wise Practice Archive", "layers", ""),
]

TB_EX_TO_EID = {
    "SSC CGL": "cgl",
    "SSC CGL (Tier II)": "cgl",
    "SSC CHSL": "chsl",
    "SSC MTS": "mts",
    "SSC CPO": "cpo",
    "SSC Stenographer": "steno",
    "SSC Selection Post": "selection-post",
    "SSC GD": "gd",
    "SSC JE": "je",
    "Delhi Police Constable": "delhi-police",
    "DP Head Constable": "dp-head-constable",
    "DP Head Constable (AWO/TPO)": "dp-head-constable",
    "75 Days Hard Challenge": "challenge-75",
    "PYCT": "pyct",
}

CORE_EXAM_SET = {"cgl", "chsl", "mts", "cpo", "steno", "selection-post", "gd"}


def year_sort_key(y: str) -> tuple[int, str]:
    s = str(y or "").strip()
    if s.isdigit():
        return (0, f"{9999 - int(s):04d}")
    return (1, s)

SECTION_DEFS = {
    "REASONING": {"id": "REASONING", "name": "Reasoning", "backendName": "REASONING", "qs": 25, "time": "15 Min", "marks": 50},
    "GK": {"id": "GK", "name": "General Awareness", "backendName": "GK", "qs": 25, "time": "15 Min", "marks": 50},
    "MATH": {"id": "MATHS", "name": "Maths", "backendName": "MATH", "qs": 25, "time": "15 Min", "marks": 50},
    "ENGLISH": {"id": "ENGLISH", "name": "English", "backendName": "ENGLISH", "qs": 25, "time": "15 Min", "marks": 50},
    "HINDI": {"id": "HINDI", "name": "Hindi", "backendName": "HINDI", "qs": 25, "time": "15 Min", "marks": 50},
    "COMPUTER": {"id": "COMPUTER", "name": "Computer", "backendName": "COMPUTER", "qs": 20, "time": "15 Min", "marks": 60},
}

TIER_SECTION_OVERRIDES: dict[tuple[str, str], dict[str, tuple[int, str, float]]] = {
    ("cgl", "tier2"): {"MATH": (30, "30 Min", 90), "REASONING": (30, "30 Min", 90), "ENGLISH": (45, "40 Min", 135), "GK": (25, "20 Min", 75), "COMPUTER": (20, "15 Min", 60)},
    ("chsl", "tier2"): {"MATH": (30, "30 Min", 90), "REASONING": (30, "30 Min", 90), "ENGLISH": (40, "35 Min", 120), "GK": (20, "20 Min", 60), "COMPUTER": (15, "15 Min", 45)},
    ("cpo", "tier1"): {"REASONING": (25, "15 Min", 25), "GK": (25, "15 Min", 25), "MATH": (25, "15 Min", 25), "ENGLISH": (25, "15 Min", 25)},
    ("steno", "tier1"): {"REASONING": (50, "30 Min", 50), "GK": (50, "30 Min", 50), "ENGLISH": (100, "60 Min", 100)},
    ("gd", "tier1"): {"REASONING": (20, "15 Min", 40), "GK": (20, "15 Min", 40), "MATH": (20, "15 Min", 40), "ENGLISH": (20, "15 Min", 40), "HINDI": (20, "15 Min", 40)},
    ("mts", "tier1"): {"MATH": (20, "20 Min", 60), "REASONING": (20, "20 Min", 60), "GK": (25, "25 Min", 75), "ENGLISH": (25, "25 Min", 75)},
    ("delhi-police", "tier1"): {"REASONING": (25, "22 Min", 25), "GK": (50, "45 Min", 50), "MATH": (15, "13 Min", 15)},
    ("dp-head-constable", "tier1"): {"REASONING": (25, "22 Min", 25), "GK": (20, "20 Min", 20), "MATH": (20, "23 Min", 20), "ENGLISH": (25, "25 Min", 25)},
}


def exam_tier_rules(eid: str, tier: str, total_qs: int, fallback_secs: int) -> tuple[float, float, int]:
    """Return (correct_score, negative_score, duration_seconds) matching SSC exam pattern."""
    if (eid in ("cgl", "chsl") and tier == "tier2") or eid == "mts":
        c_score, n_score = 3.0, 1.0
    elif eid in ("cpo", "steno", "delhi-police", "dp-head-constable"):
        c_score, n_score = 1.0, 0.25
    else:
        c_score, n_score = 2.0, 0.5

    if eid in ("cgl", "chsl") and tier == "tier2":
        dur = 135 * 60
    elif (eid == "cpo" and tier == "tier2") or eid == "steno":
        dur = 120 * 60
    elif eid in ("mts", "delhi-police", "dp-head-constable"):
        dur = 90 * 60
    elif eid == "gd":
        dur = 60 * 60
    elif total_qs >= 90 and eid in ("cgl", "chsl", "cpo", "selection-post"):
        dur = 60 * 60
    else:
        dur = max(900, fallback_secs)
    return c_score, n_score, dur


def build_tier_section_cfg(eid: str, tier: str, present_secs: list[str]) -> list[dict]:
    if eid == "cpo" and tier == "tier2":
        return []
    ov = TIER_SECTION_OVERRIDES.get((eid, tier), {})
    out = []
    for s in present_secs:
        base = SECTION_DEFS.get(s)
        if not base:
            continue
        item = dict(base)
        if s in ov:
            qs_n, tm_s, mk_n = ov[s]
            item["qs"] = qs_n
            item["time"] = tm_s
            item["marks"] = mk_n
        out.append(item)
    return out


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(text or "").lower()).strip("-") or "item"


_MD_SRC_RE = re.compile(
    r'(src\s*=\s*["\'])(?:https?://)?\[([^\]]+)\]\((https?://[^)]+)\)(["\'])',
    re.IGNORECASE,
)
_DEAD_IMG_RE = re.compile(
    r'<img\b[^>]*(?:src\s*=\s*["\']\s*["\']|via\.placeholder\.com|example\.com/venn-diagram\.png|venn-diagram-maker\.com)[^>]*/?>',
    re.IGNORECASE,
)
_IMG_TAG_RE = re.compile(r'<img\b[^>]*>', re.IGNORECASE)


def _valid_img_url(val: object) -> str:
    s = str(val or "").strip()
    if not s:
        return ""
    if s.startswith(("http://", "https://", "data:image/", "/")):
        return s
    return ""


def clean_html_text(text: str) -> str:
    if not text:
        return ""
    s = str(text)
    if "&lt;" in s or "&amp;" in s:
        # Unescape HTML-encoded MathJax/formatting spans and escaped <img> tags stored by upstream sources
        for _ in range(2):
            if "&lt;" in s or "&gt;" in s:
                s = html.unescape(s)
    # Fix malformed markdown links embedded inside <img src="https://[host/...](https://host/...)">
    s = _MD_SRC_RE.sub(lambda m: f"{m.group(1)}{m.group(3)}{m.group(4)}", s)
    # Strip empty or known placeholder <img> tags
    s = _DEAD_IMG_RE.sub("", s)
    return s.strip()


def _sync_lang_imgs(en_html: str, hi_html: str) -> tuple[str, str]:
    """If Hindi text exists without images that English has, append the <img> tags cleanly."""
    if hi_html and "<img" in en_html.lower() and "<img" not in hi_html.lower():
        imgs = _IMG_TAG_RE.findall(en_html)
        if imgs:
            hi_html = f"{hi_html}<br>{''.join(imgs)}"
    return en_html, hi_html


def convert_question(raw: dict, default_subject: str = "", default_topic: str = "") -> dict:
    en_opts = raw.get("o") or ["", "", "", ""]
    hi_opts = raw.get("oh") or ["", "", "", ""]
    oi = raw.get("oi") or []

    ans_raw = raw.get("a", 0)
    try:
        ans_idx = int(ans_raw) + 1
    except Exception:
        ans_idx = 1

    q_en, q_hi = _sync_lang_imgs(clean_html_text(raw.get("q", "")), clean_html_text(raw.get("qh", "")))
    s_en, s_hi = _sync_lang_imgs(clean_html_text(raw.get("s", "")), clean_html_text(raw.get("sh", "")))
    o_pairs = [
        _sync_lang_imgs(
            clean_html_text(en_opts[i] if len(en_opts) > i else ""),
            clean_html_text(hi_opts[i] if len(hi_opts) > i else ""),
        )
        for i in range(4)
    ]

    out: dict = {
        "subject": raw.get("sb") or default_subject or "",
        "topic": raw.get("tp") or default_topic or "",
        "question": {"en": q_en, "hi": q_hi},
        "option_1": {"en": o_pairs[0][0], "hi": o_pairs[0][1]},
        "option_2": {"en": o_pairs[1][0], "hi": o_pairs[1][1]},
        "option_3": {"en": o_pairs[2][0], "hi": o_pairs[2][1]},
        "option_4": {"en": o_pairs[3][0], "hi": o_pairs[3][1]},
        "option_5": "",
        "answer": str(ans_idx),
        "solution_text": {"en": s_en, "hi": s_hi},
        "question_image": _valid_img_url(raw.get("qi")),
        "option_image_1": _valid_img_url(oi[0] if len(oi) > 0 else ""),
        "option_image_2": _valid_img_url(oi[1] if len(oi) > 1 else ""),
        "option_image_3": _valid_img_url(oi[2] if len(oi) > 2 else ""),
        "option_image_4": _valid_img_url(oi[3] if len(oi) > 3 else ""),
        "option_image_5": _valid_img_url(oi[4] if len(oi) > 4 else ""),
        "solution_image": _valid_img_url(raw.get("si")),
        "solution_video": "",
    }
    return out


def load_js_assignment(path: Path):
    txt = path.read_text(encoding="utf-8")
    idx = txt.find("=")
    if idx < 0:
        return json.loads(txt)
    payload = txt[idx + 1 :].strip()
    if payload.endswith(";"):
        payload = payload[:-1]
    return json.loads(payload)


def tier_sort_key(tier: str) -> tuple[int, str]:
    order = {"tier1": 1, "tier2": 2, "matriculation": 3, "higher-secondary": 4, "graduation": 5}
    return (order.get(tier.lower(), 99), tier.lower())


def infer_exam_from_chapter_id(qid: str) -> str:
    up = qid.upper()
    if "-SELECTION-" in up:
        return "selection-post"
    for eid in ("CGL", "CHSL", "MTS", "CPO", "STENO", "GD"):
        if f"-{eid}-" in up:
            return eid.lower()
    return "cgl"


def b2_native_authorize(key_id: str, app_key: str) -> dict:
    creds = base64.b64encode(f"{key_id}:{app_key}".encode("utf-8")).decode("ascii")
    req = urllib.request.Request(
        "https://api.backblazeb2.com/b2api/v2/b2_authorize_account",
        headers={"Authorization": f"Basic {creds}"},
    )
    auth = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8"))
    req2 = urllib.request.Request(
        auth["apiUrl"] + "/b2api/v2/b2_list_buckets",
        data=json.dumps({"accountId": auth["accountId"]}).encode("utf-8"),
        headers={"Authorization": auth["authorizationToken"]},
    )
    bkts = json.loads(urllib.request.urlopen(req2, timeout=20).read().decode("utf-8"))
    bucket_ids = {b["bucketName"]: b["bucketId"] for b in bkts.get("buckets", [])}
    return {"apiUrl": auth["apiUrl"], "token": auth["authorizationToken"], "bucket_ids": bucket_ids}


class B2NativeUploader:
    """Thread-safe Backblaze B2 Native uploader that caches one upload URL per thread & bucket."""

    def __init__(self, key_id: str, app_key: str) -> None:
        self.auth = b2_native_authorize(key_id, app_key)
        self.tls = threading.local()

    def _get_upload_slot(self, bucket_id: str, force_refresh: bool = False) -> tuple[str, str]:
        slots = getattr(self.tls, "slots", None)
        if slots is None:
            slots = {}
            self.tls.slots = slots
        if not force_refresh and bucket_id in slots:
            return slots[bucket_id]
        req = urllib.request.Request(
            self.auth["apiUrl"] + "/b2api/v2/b2_get_upload_url",
            data=json.dumps({"bucketId": bucket_id}).encode("utf-8"),
            headers={"Authorization": self.auth["token"]},
        )
        res = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8"))
        slots[bucket_id] = (res["uploadUrl"], res["authorizationToken"])
        return slots[bucket_id]

    def upload(self, bucket_name: str, key: str, body: bytes, content_type: str = "application/json") -> None:
        bucket_id = self.auth["bucket_ids"][bucket_name]
        sha1 = hashlib.sha1(body).hexdigest()
        encoded_name = urllib.parse.quote(key.lstrip("/"), safe="/-_.~")
        for attempt in range(7):
            upload_url, up_token = self._get_upload_slot(bucket_id, force_refresh=(attempt > 0))
            req = urllib.request.Request(
                upload_url,
                data=body,
                method="POST",
                headers={
                    "Authorization": up_token,
                    "X-Bz-File-Name": encoded_name,
                    "Content-Type": content_type,
                    "X-Bz-Content-Sha1": sha1,
                    "Content-Length": str(len(body)),
                },
            )
            try:
                with urllib.request.urlopen(req, timeout=45) as resp:
                    if resp.status == 200:
                        return
            except urllib.error.HTTPError as exc:
                err_body = exc.read().decode("utf-8", errors="replace")
                if attempt == 6:
                    raise RuntimeError(f"B2 upload failed ({exc.code}) for {key}: {err_body}") from exc
                wait = float(exc.headers.get("Retry-After") or 0) if exc.code == 429 else 0.0
                if wait <= 0:
                    wait = min(20.0, (1.5 ** (attempt + 1))) if exc.code == 429 else 0.5 * (attempt + 1)
                time.sleep(wait)
            except Exception:
                if attempt == 6:
                    raise
                time.sleep(0.5 * (attempt + 1))

    def list_files(self, bucket_name: str, prefix: str = "") -> dict[str, tuple[str, str]]:
        """Return {fileName: (fileId, contentSha1)} for all current files under prefix."""
        bucket_id = self.auth["bucket_ids"][bucket_name]
        out: dict[str, tuple[str, str]] = {}
        next_name: str | None = prefix or None
        while True:
            payload: dict = {"bucketId": bucket_id, "maxFileCount": 1000}
            if prefix:
                payload["prefix"] = prefix
            if next_name:
                payload["startFileName"] = next_name
            req = urllib.request.Request(
                self.auth["apiUrl"] + "/b2api/v2/b2_list_file_names",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Authorization": self.auth["token"]},
            )
            res = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8"))
            for f in res.get("files") or []:
                out[f["fileName"]] = (f["fileId"], f.get("contentSha1") or "")
            next_name = res.get("nextFileName")
            if not next_name:
                break
        return out

    def list_all_versions(self, bucket_name: str, prefix: str = "") -> list[tuple[str, str]]:
        """Return [(fileName, fileId), ...] across ALL versions under prefix."""
        bucket_id = self.auth["bucket_ids"][bucket_name]
        out: list[tuple[str, str]] = []
        next_name: str | None = prefix or None
        next_id: str | None = None
        while True:
            payload: dict = {"bucketId": bucket_id, "maxFileCount": 1000}
            if prefix:
                payload["prefix"] = prefix
            if next_name:
                payload["startFileName"] = next_name
            if next_id:
                payload["startFileId"] = next_id
            req = urllib.request.Request(
                self.auth["apiUrl"] + "/b2api/v2/b2_list_file_versions",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Authorization": self.auth["token"]},
            )
            res = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8"))
            for f in res.get("files") or []:
                out.append((f["fileName"], f["fileId"]))
            next_name = res.get("nextFileName")
            next_id = res.get("nextFileId")
            if not next_name:
                break
        return out

    def delete_file(self, file_name: str, file_id: str) -> None:
        for attempt in range(5):
            req = urllib.request.Request(
                self.auth["apiUrl"] + "/b2api/v2/b2_delete_file_version",
                data=json.dumps({"fileName": file_name, "fileId": file_id}).encode("utf-8"),
                headers={"Authorization": self.auth["token"]},
            )
            try:
                urllib.request.urlopen(req, timeout=30).read()
                return
            except urllib.error.HTTPError as exc:
                if exc.code in (400, 404):
                    return
                if attempt == 4:
                    raise
                time.sleep(0.5 * (attempt + 1))
            except Exception:
                if attempt == 4:
                    raise
                time.sleep(0.5 * (attempt + 1))


def load_env_file(path: Path) -> dict[str, str]:
    env = dict(os.environ)
    if path.is_file():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            v = v.strip().strip('"').strip("'")
            env.setdefault(k.strip(), v)
    return env


def build_all_artifacts(rrb_dir: Path, out_dir: Path) -> tuple[dict[str, bytes], dict[str, bytes]]:
    public_files: dict[str, bytes] = {}
    private_files: dict[str, bytes] = {}
    qbank_all: dict[str, dict] = {}

    def put_pub(rel: str, data: object) -> None:
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        public_files[rel] = raw

    def put_priv(rel: str, data: object) -> None:
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        private_files[rel] = raw

    # ── 1. Preserve existing boards.json (Railway, COP, IB, DSSSB, State) ───
    existing_boards_path = STUDYPLANNER_ROOT / "apps" / "web" / "src" / "data" / "v2" / "boards.json"
    if existing_boards_path.is_file():
        boards_json = json.loads(existing_boards_path.read_text(encoding="utf-8"))
        for b in boards_json.get("boards", []):
            if b.get("id") == "ssc":
                b["examCount"] = 16
        put_pub("catalog/v2/boards.json", boards_json)

    ssc_board = {
        "board": "ssc",
        "title": "SSC EXAMS",
        "subtitle": "CGL, CHSL, MTS, CPO, STENO, PHASE, DELHI POLICE, JE...",
        "items": [
            {"id": "ssc-sub", "title": "CHAPTER WISE PYQ", "subtitle": "All Exams Together · 2016–2026", "icon": "book-open", "badge": "", "src": "ssc-sub-data.json"},
            {"id": "exam-ssc-sub", "title": "CHAPTER WISE PYQ (EXAM WISE)", "subtitle": "Exam Wise Folder · 2016–2026", "icon": "layers", "badge": "New", "src": "exam-ssc-sub-data.json"},
            {"id": "ssc-sub-top", "title": "SSC TOP QUESTIONS", "subtitle": "All SSC Exams Top Questions", "icon": "star", "badge": "New", "src": "ssc-sub-top-data.json"},
            {"id": "cgl", "title": "SSC CGL", "subtitle": "Combined Graduate Level · Mocks & 2016–2026 PYQs", "icon": "grad-cap", "badge": "", "src": "cgl-data.json"},
            {"id": "chsl", "title": "SSC CHSL", "subtitle": "Combined Higher Secondary Level · Mocks & 2018–2025 PYQs", "icon": "notebook", "badge": "", "src": "chsl-data.json"},
            {"id": "mts", "title": "SSC MTS", "subtitle": "Multi Tasking Staff · Mocks & 2017–2025 PYQs", "icon": "briefcase", "badge": "", "src": "mts-data.json"},
            {"id": "cpo", "title": "SSC CPO", "subtitle": "Central Police Organization · Mocks & 2017–2025 PYQs", "icon": "shield-check", "badge": "", "src": "cpo-data.json"},
            {"id": "steno", "title": "SSC STENO", "subtitle": "Stenographer Grade C & D · Mocks & 2017–2026 PYQs", "icon": "keyboard", "badge": "", "src": "steno-data.json"},
            {"id": "selection-post", "title": "SSC PHASE", "subtitle": "Selection Posts Phase · Mocks & 2019–2026 PYQs", "icon": "id-badge", "badge": "", "src": "selection-post-data.json"},
            {"id": "gd", "title": "SSC GD", "subtitle": "GD CONSTABLE · Mocks & 2019–2026 PYQs", "icon": "shield-star", "badge": "", "src": "gd-data.json"},
            {"id": "je", "title": "SSC JE", "subtitle": "Junior Engineer · Reasoning & GK PYQs", "icon": "compass", "badge": "New", "src": "je-data.json"},
            {"id": "delhi-police", "title": "DELHI POLICE CONSTABLE", "subtitle": "Maths, Reasoning & GK PYQs (2017–2025)", "icon": "shield-check", "badge": "New", "src": "delhi-police-data.json"},
            {"id": "dp-head-constable", "title": "DP HEAD CONSTABLE", "subtitle": "Ministerial & AWO/TPO · Maths, Reasoning, GK & English", "icon": "shield-star", "badge": "New", "src": "dp-head-constable-data.json"},
            {"id": "challenge-75", "title": "75 DAYS HARD CHALLENGE", "subtitle": "Maths, Reasoning, GK & English Topic Sets", "icon": "zap", "badge": "New", "src": "challenge-75-data.json"},
            {"id": "current-affairs", "title": "CURRENT AFFAIRS 2026", "subtitle": "29 Topic-Wise GK Practice Sets", "icon": "globe", "badge": "New", "src": "current-affairs-data.json"},
            {"id": "vocab", "title": "SSC VOCAB BOOSTER", "subtitle": "Synonyms, Antonyms, OWS, Idioms · 2,903 Qs", "icon": "book-open", "badge": "New", "src": "vocab-data.json"},
        ],
    }
    put_pub("catalog/v2/ssc.json", ssc_board)

    # ── 2. Load Chapter-wise (2025-26 + Testbook 2016-26 + CA + Vocab) ───────
    chapter_quizzes: list[dict] = []
    chapter_files = sorted(
        p for p in rrb_dir.glob("data-ssc-chapter-*.js") if "testbook" not in p.name
    )
    for cf in chapter_files:
        data = load_js_assignment(cf)
        for qid, raw_q in (data.get("qbank") or {}).items():
            qbank_all[qid] = convert_question(raw_q)
        for qz in data.get("quizzes") or []:
            chapter_quizzes.append(qz)

    # Collapse Testbook -P1, -P2... parts into 1 grouped quiz per topic+exam+year
    tb_quizzes: list[dict] = []
    en_tb_qids: list[str] = []
    en_tb_qbank: dict[str, dict] = {}
    rs_tb_qids: list[str] = []
    rs_tb_qbank: dict[str, dict] = {}
    for tf_name in (
        "data-ssc-chapter-math-testbook.js",
        "data-ssc-chapter-gk-testbook.js",
        "data-ssc-chapter-english-testbook.js",
        "data-ssc-chapter-reasoning-testbook.js",
    ):
        tf_path = rrb_dir / tf_name
        if not tf_path.is_file():
            continue
        is_en_tb = "english" in tf_name
        is_rs_tb = "reasoning" in tf_name
        tb_data = load_js_assignment(tf_path)
        for qid, raw_q in (tb_data.get("qbank") or {}).items():
            if is_en_tb:
                if qid not in en_tb_qbank and qid not in qbank_all:
                    en_tb_qbank[qid] = convert_question(raw_q, default_subject="English")
            elif is_rs_tb:
                if qid not in rs_tb_qbank and qid not in qbank_all:
                    rs_tb_qbank[qid] = convert_question(raw_q, default_subject="Reasoning")
            elif qid not in qbank_all:
                qbank_all[qid] = convert_question(raw_q)

        grouped: dict[str, list[tuple[int, dict]]] = {}
        for qz in tb_data.get("quizzes") or []:
            raw_id = str(qz.get("id") or "")
            m_part = re.search(r"-P(\d+)$", raw_id)
            pnum = int(m_part.group(1)) if m_part else 1
            base_id = re.sub(r"-P\d+$", "", raw_id)
            grouped.setdefault(base_id, []).append((pnum, qz))

        for base_id, entries in grouped.items():
            entries.sort(key=lambda x: x[0])
            first = entries[0][1]
            merged_parts = []
            for pnum, qz in entries:
                qids = [str(x) for p in (qz.get("parts") or []) for x in (p.get("qids") or [])]
                if qids:
                    merged_parts.append({"p": f"PART-{pnum}", "qids": qids})
                    if is_en_tb:
                        en_tb_qids.extend(qids)
                    elif is_rs_tb:
                        rs_tb_qids.extend(qids)
            if not merged_parts:
                continue
            clean_title = re.sub(r"\s*·\s*Testbook PYQ\s*\(Part \d+\)\s*$", "", str(first.get("t") or base_id)).strip()
            ex_label = str(first.get("ex") or "")
            eid = TB_EX_TO_EID.get(ex_label, slugify(ex_label))
            tb_quizzes.append(
                {
                    "id": base_id,
                    "t": clean_title,
                    "sb": first.get("sb") or ("English" if is_en_tb else "Reasoning" if is_rs_tb else "GK"),
                    "y": str(first.get("y") or "2024"),
                    "c": first.get("c") or "General",
                    "st": first.get("st") or first.get("c") or "General",
                    "ex": ex_label,
                    "eid": eid,
                    "ty": "free" if str(first.get("ty", "free")).lower() == "free" else "paid",
                    "src": "testbook-pyq",
                    "parts": merged_parts,
                }
            )

    # Current Affairs 2026 & Vocab Booster
    ca_quizzes: list[dict] = []
    ca_path = rrb_dir / "data-current-affairs.js"
    if ca_path.is_file():
        ca_data = load_js_assignment(ca_path)
        for qid, raw_q in (ca_data.get("qbank") or {}).items():
            if qid not in qbank_all:
                qbank_all[qid] = convert_question(raw_q, default_subject="GK")
        ca_quizzes = ca_data.get("quizzes") or []

    vocab_quizzes: list[dict] = []
    vocab_path = rrb_dir / "data-vocab-quiz.js"
    if vocab_path.is_file():
        v_data = load_js_assignment(vocab_path)
        for qid, raw_q in (v_data.get("qbank") or {}).items():
            if qid not in qbank_all:
                qbank_all[qid] = convert_question(raw_q, default_subject="English")
        for tk, tinfo in (v_data.get("topics") or {}).items():
            qids = [str(x) for x in (tinfo.get("all") or []) if x in qbank_all]
            if not qids:
                continue
            parts = []
            for idx in range(0, len(qids), 25):
                parts.append({"p": f"PART-{(idx // 25) + 1}", "qids": qids[idx : idx + 25]})
            label = str(tinfo.get("label") or tk.title())
            vocab_quizzes.append(
                {
                    "id": f"SSC-VOCAB-{tk.upper()}",
                    "t": f"SSC Vocab · {label}",
                    "sb": "English",
                    "y": "2026",
                    "c": label,
                    "st": label,
                    "ty": "free",
                    "src": "vocab",
                    "parts": parts,
                }
            )

    all_topic_quizzes = chapter_quizzes + tb_quizzes + ca_quizzes + vocab_quizzes
    ai_quizzes: list[dict] = []

    # ── 3. Load Exam-wise 4-subject shifts into unified qbank & mocks ─────────
    # map: mock_id -> { meta: {...}, sections: { SEC_NAME: [qid, ...] } }
    examwise_mocks: dict[str, dict] = {}

    def ingest_examwise_arr(arr: list[dict], sec_name: str) -> None:
        for entry in arr:
            mid = str(entry.get("z") or "").strip()
            if not mid:
                continue
            tier_raw = str(entry.get("tr") or "tier1").lower().replace("_", "-")
            slot = examwise_mocks.setdefault(
                mid,
                {
                    "eid": str(entry.get("eid") or "cgl").lower(),
                    "examTitle": entry.get("e") or "SSC EXAM",
                    "tier": tier_raw,
                    "year": str(entry.get("y") or "2025"),
                    "id": mid,
                    "title": entry.get("t") or mid.replace("-", " "),
                    "type": "free" if str(entry.get("ty", "free")).lower() == "free" else "paid",
                    "sections": {},
                },
            )
            qids: list[str] = []
            comp_qids: list[str] = []
            for raw_q in entry.get("qs") or []:
                qid = str(raw_q.get("qid") or "")
                if not qid:
                    continue
                is_comp = sec_name == "GK" and str(raw_q.get("sb") or "").strip().lower() == "computer"
                if qid not in qbank_all:
                    qbank_all[qid] = convert_question(raw_q, default_subject="Computer" if is_comp else sec_name)
                if is_comp:
                    comp_qids.append(qid)
                else:
                    qids.append(qid)
            if qids:
                slot["sections"][sec_name] = qids
            if comp_qids:
                slot["sections"]["COMPUTER"] = comp_qids

    for subj_file, sec_name in [
        ("data-ssc-examwise-reasoning.js", "REASONING"),
        ("data-ssc-examwise-math.js", "MATH"),
        ("data-ssc-examwise-english.js", "ENGLISH"),
        ("data-ssc-examwise-hindi.js", "HINDI"),
    ]:
        fp = rrb_dir / subj_file
        if fp.is_file():
            ingest_examwise_arr(load_js_assignment(fp), sec_name)

    for gk_chunk in sorted((rrb_dir / "chunks" / "examwise" / "ssc").glob("*/*.js")):
        ingest_examwise_arr(load_js_assignment(gk_chunk), "GK")

    # ── 3B. Generate balanced Year-Wise Full Mocks (2018–2024) for years without shift mocks ──
    tb_valid_qids = set(qbank_all.keys()) | set(en_tb_qbank.keys()) | set(rs_tb_qbank.keys())
    existing_mock_years = {(m["eid"], m["tier"], m["year"]) for m in examwise_mocks.values()}
    tb_sec_map = {"Math": "MATH", "GK": "GK", "English": "ENGLISH", "Reasoning": "REASONING"}
    # (eid, tier, exam_label, {SECTION: qs_per_set})
    archive_mock_specs: list[tuple[str, str, str, dict[str, int]]] = [
        ("cgl", "tier1", "CGL", {"REASONING": 25, "GK": 25, "MATH": 25, "ENGLISH": 25}),
        ("chsl", "tier1", "CHSL", {"REASONING": 25, "GK": 25, "MATH": 25, "ENGLISH": 25}),
        ("mts", "tier1", "MTS", {"REASONING": 20, "GK": 25, "MATH": 20, "ENGLISH": 25}),
        ("cpo", "tier1", "CPO", {"REASONING": 25, "GK": 25, "MATH": 25, "ENGLISH": 25}),
        ("steno", "tier1", "STENO", {"REASONING": 50, "GK": 50, "ENGLISH": 100}),
        ("gd", "tier1", "GD", {"REASONING": 20, "GK": 20, "MATH": 20, "ENGLISH": 20}),
        ("selection-post", "graduation", "SELECTION POST", {"REASONING": 25, "GK": 25, "MATH": 25, "ENGLISH": 25}),
        ("delhi-police", "tier1", "DELHI POLICE", {"REASONING": 25, "GK": 50, "MATH": 15}),
        ("dp-head-constable", "tier1", "DP HC", {"REASONING": 25, "GK": 20, "MATH": 20, "ENGLISH": 25}),
    ]
    # Bucket Testbook PYQs by (eid, year, SECTION, topic) so each generated full mock spans topics evenly
    tb_topic_pools: dict[tuple[str, str, str], dict[str, list[str]]] = {}
    tb_seen_per_bucket: dict[tuple[str, str, str], set[str]] = {}
    for qz in tb_quizzes:
        yr = str(qz.get("y") or "")
        if not yr.isdigit():
            continue
        sec_key = tb_sec_map.get(str(qz.get("sb") or ""), "")
        if not sec_key:
            continue
        eid_tb = qz["eid"]
        bucket_key = (eid_tb, yr, sec_key)
        seen_set = tb_seen_per_bucket.setdefault(bucket_key, set())
        topic_name = str(qz.get("c") or "General")
        tlist = tb_topic_pools.setdefault(bucket_key, {}).setdefault(topic_name, [])
        for part in qz.get("parts") or []:
            for qid in part.get("qids") or []:
                sq = str(qid)
                if sq in tb_valid_qids and sq not in seen_set:
                    seen_set.add(sq)
                    tlist.append(sq)

    def interleave_topic_qids(topics_dict: dict[str, list[str]]) -> list[str]:
        queues = [list(topics_dict[k]) for k in sorted(topics_dict.keys()) if topics_dict[k]]
        out: list[str] = []
        idx = 0
        while True:
            added = False
            for q_arr in queues:
                if idx < len(q_arr):
                    out.append(q_arr[idx])
                    added = True
            if not added:
                break
            idx += 1
        return out

    archive_years = ["2025", "2024", "2023", "2022", "2021", "2020", "2019", "2018", "2017"]
    for eid_sp, tier_sp, label_sp, req_secs in archive_mock_specs:
        for yr in archive_years:
            if (eid_sp, tier_sp, yr) in existing_mock_years:
                continue
            # Only fill historical 2018-2024 (plus 2025 for DP / 2017 for DP)
            pools: dict[str, list[str]] = {}
            for sec_k in req_secs:
                td = tb_topic_pools.get((eid_sp, yr, sec_k))
                if not td:
                    pools = {}
                    break
                pools[sec_k] = interleave_topic_qids(td)
            if not pools:
                continue
            n_sets = min(len(pools[s]) // req_n for s, req_n in req_secs.items())
            if n_sets <= 0:
                continue
            for i in range(n_sets):
                set_num = i + 1
                mid = f"{label_sp.replace(' ', '-')}-{yr}-PYQ-MOCK-{set_num:02d}"
                title = f"{label_sp} {yr} PYQ FULL MOCK {set_num:02d}"
                sec_slices: dict[str, list[str]] = {}
                for sec_k, req_n in req_secs.items():
                    sec_slices[sec_k] = pools[sec_k][i * req_n : (i + 1) * req_n]
                examwise_mocks[mid] = {
                    "eid": eid_sp,
                    "examTitle": label_sp,
                    "tier": tier_sp,
                    "year": yr,
                    "id": mid,
                    "title": title,
                    "type": "free" if set_num == 1 else "paid",
                    "sections": sec_slices,
                }

    # ── 4. Shard QBank clustered by quiz order (~500 Qs/pack -> 1-2 packs per test) ──
    shard_size = 500
    ordered_qids: list[str] = []
    seen_qids: set[str] = set()
    for qz in all_topic_quizzes:
        for part in qz.get("parts") or []:
            for qid in part.get("qids") or []:
                sq = str(qid)
                if sq in qbank_all and sq not in seen_qids:
                    seen_qids.add(sq)
                    ordered_qids.append(sq)
    for m in examwise_mocks.values():
        for qids in m["sections"].values():
            for qid in qids:
                if qid in qbank_all and qid not in seen_qids:
                    seen_qids.add(qid)
                    ordered_qids.append(qid)
    for qid in sorted(qbank_all.keys()):
        if qid not in seen_qids:
            seen_qids.add(qid)
            ordered_qids.append(qid)

    all_qids = ordered_qids
    qid_to_pack: dict[str, str] = {}
    for idx in range(0, len(all_qids), shard_size):
        pack_num = (idx // shard_size) + 1
        pack_key = f"packs/ssc-qb-{pack_num:03d}.json"
        chunk_dict: dict[str, dict] = {}
        for qid in all_qids[idx : idx + shard_size]:
            qid_to_pack[qid] = pack_key
            chunk_dict[qid] = qbank_all[qid]
        put_priv(pack_key, chunk_dict)

    # Shard Testbook English separately into packs/ssc-en-qb-XXX.json so existing ssc-qb-* remain SHA-1 unchanged
    qbank_all.update(en_tb_qbank)
    ordered_en_qids: list[str] = []
    seen_en_qids: set[str] = set()
    for qid in en_tb_qids:
        if qid in en_tb_qbank and qid not in seen_en_qids:
            seen_en_qids.add(qid)
            ordered_en_qids.append(qid)
    for qid in sorted(en_tb_qbank.keys()):
        if qid not in seen_en_qids:
            seen_en_qids.add(qid)
            ordered_en_qids.append(qid)

    for idx in range(0, len(ordered_en_qids), shard_size):
        pack_num = (idx // shard_size) + 1
        pack_key = f"packs/ssc-en-qb-{pack_num:03d}.json"
        chunk_dict: dict[str, dict] = {}
        for qid in ordered_en_qids[idx : idx + shard_size]:
            qid_to_pack[qid] = pack_key
            chunk_dict[qid] = en_tb_qbank[qid]
        put_priv(pack_key, chunk_dict)

    # Shard Testbook Reasoning separately into packs/ssc-rs-qb-XXX.json so existing ssc-qb-* & ssc-en-qb-* stay SHA-1 unchanged
    qbank_all.update(rs_tb_qbank)
    ordered_rs_qids: list[str] = []
    seen_rs_qids: set[str] = set()
    for qid in rs_tb_qids:
        if qid in rs_tb_qbank and qid not in seen_rs_qids:
            seen_rs_qids.add(qid)
            ordered_rs_qids.append(qid)
    for qid in sorted(rs_tb_qbank.keys()):
        if qid not in seen_rs_qids:
            seen_rs_qids.add(qid)
            ordered_rs_qids.append(qid)

    for idx in range(0, len(ordered_rs_qids), shard_size):
        pack_num = (idx // shard_size) + 1
        pack_key = f"packs/ssc-rs-qb-{pack_num:03d}.json"
        chunk_dict: dict[str, dict] = {}
        for qid in ordered_rs_qids[idx : idx + shard_size]:
            qid_to_pack[qid] = pack_key
            chunk_dict[qid] = rs_tb_qbank[qid]
        put_priv(pack_key, chunk_dict)

    # ── 5. Write Private Test Manifests (examwise + chapterwise + top) ────────
    section_order = ["REASONING", "GK", "MATH", "ENGLISH", "HINDI", "COMPUTER"]
    for mid, m in examwise_mocks.items():
        secs_obj: dict[str, dict] = {}
        pack_set: set[str] = set()
        total_qs = 0
        total_secs = 0

        sec_pref = ["MATH", "REASONING", "ENGLISH", "GK", "COMPUTER", "HINDI"] if m["tier"] == "tier2" else section_order
        ordered = [s for s in sec_pref if s in m["sections"]] + [s for s in m["sections"] if s not in sec_pref]
        for sname in ordered:
            qids = m["sections"][sname]
            if not qids:
                continue
            sec_dur = max(60, round(len(qids) * 0.6) * 60)
            secs_obj[sname] = {
                "time_seconds": sec_dur,
                "questions": [[f"{sname}-{i+1}", qid] for i, qid in enumerate(qids)],
            }
            for qid in qids:
                pack_set.add(qid_to_pack[qid])
            total_qs += len(qids)
            total_secs += sec_dur

        c_score, n_score, duration = exam_tier_rules(m["eid"], m["tier"], total_qs, total_secs)
        meta_obj: dict = {
            "id": mid,
            "title": m["title"],
            "attemptsKey": m["eid"],
            # C2 fix: write the REAL paid/free status into `type` (it was
            # previously flattened to "free" with the truth parked in the
            # unused `catalogType`, letting unindexed manifest requests bypass
            # the paywall). `catalogType` kept for backward compatibility.
            "type": m["type"],
            "catalogType": m["type"],
            "duration_seconds": duration,
            "total_questions": total_qs,
            "correct_score": c_score,
            "negative_score": n_score,
            "section_order": ordered,
        }
        if m["eid"] == "gd" and "ENGLISH" in secs_obj and "HINDI" in secs_obj:
            meta_obj["optional_subject"] = "ENGLISH/HINDI"

        manifest = {
            "meta": meta_obj,
            "pack_keys": sorted(pack_set),
            "sections": secs_obj,
        }
        put_priv(f"tests/{mid}.json", manifest)

    for qz in all_topic_quizzes:
        qid_test = str(qz.get("id") or "").strip()
        if not qid_test:
            continue
        secs_obj = {}
        pack_set = set()
        total_qs = 0
        ordered_parts: list[str] = []
        src_ak = str(qz.get("src") or "ssc-sub")
        if src_ak == "ssc-ai":
            src_ak = "ssc-sub-top"

        for part in qz.get("parts") or []:
            pname = str(part.get("p") or "PART-1")
            qids = [str(x) for x in (part.get("qids") or []) if x in qbank_all]
            if not qids:
                continue
            ordered_parts.append(pname)
            sec_dur = max(60, round(len(qids) * 0.6) * 60)
            secs_obj[pname] = {
                "time_seconds": sec_dur,
                "questions": [[f"{pname}-{i+1}", x] for i, x in enumerate(qids)],
            }
            for x in qids:
                pack_set.add(qid_to_pack[x])
            total_qs += len(qids)

        if not ordered_parts:
            continue

        real_ty = "free" if str(qz.get("ty", "free")).lower() == "free" else "paid"
        manifest = {
            "meta": {
                "id": qid_test,
                "title": qz.get("t") or qid_test,
                "attemptsKey": src_ak,
                "type": real_ty,  # C2 fix: real status, not flattened "free"
                "catalogType": real_ty,
                "duration_seconds": secs_obj[ordered_parts[0]]["time_seconds"],
                "total_questions": total_qs,
                "correct_score": 2,
                "negative_score": 0.5,
                "section_order": ordered_parts,
            },
            "pack_keys": sorted(pack_set),
            "sections": secs_obj,
        }
        put_priv(f"tests/{qid_test}.json", manifest)

    # ── 6. Build Exam-wise Catalog Files ({exam}-data.json) ──────────────────
    by_exam: dict[str, dict[str, dict[str, list[dict]]]] = {}
    for mid, m in examwise_mocks.items():
        by_exam.setdefault(m["eid"], {}).setdefault(m["tier"], {}).setdefault(m["year"], []).append(m)

    # Group Testbook 2016-2026 quizzes by (eid -> year -> list)
    tb_by_eid_yr: dict[str, dict[str, list[dict]]] = {}
    for qz in tb_quizzes:
        tb_by_eid_yr.setdefault(qz["eid"], {}).setdefault(str(qz.get("y") or "2024"), []).append(qz)

    # Forward-declare subject builder helper for exam chapterwise sections below
    subj_meta = [
        ("Math", "math", "Math"),
        ("Reasoning", "reasoning", "Reasoning"),
        ("English", "english", "English"),
        ("GK", "general-awareness", "General Awareness"),
        ("Computer", "computer", "Computer"),
    ]

    def compact_entry(qz: dict) -> dict | None:
        parts_counts = [len(p.get("qids") or []) for p in (qz.get("parts") or []) if p.get("qids")]
        if not parts_counts:
            return None
        return {
            "id": qz["id"],
            "title": qz["t"],
            "parts": parts_counts,
            "type": "free" if str(qz.get("ty", "free")).lower() == "free" else "paid",
        }

    def build_subject_children(quizzes_subset: list[dict]) -> list[dict]:
        by_sb: dict[str, list[dict]] = {}
        for qz in quizzes_subset:
            by_sb.setdefault(str(qz.get("sb") or "GK"), []).append(qz)

        subject_nodes: list[dict] = []
        for sb_raw, sb_id, sb_title in subj_meta:
            qlist = by_sb.get(sb_raw, [])
            if not qlist:
                continue
            has_nested = any((q.get("c") or "") != (q.get("st") or q.get("c") or "") for q in qlist)
            children_nodes: list[dict] = []

            if has_nested:
                # 2-level chips: Category -> Subtopics
                by_cat: dict[str, list[dict]] = {}
                for qz in qlist:
                    cat = str(qz.get("c") or "General")
                    by_cat.setdefault(cat, []).append(qz)
                for cat_title, cat_qs in by_cat.items():
                    sub_grouped: dict[str, tuple[str, list[dict]]] = {}
                    for qz in cat_qs:
                        ce = compact_entry(qz)
                        if not ce:
                            continue
                        sub_title = str(qz.get("st") or qz.get("c") or qz.get("t"))
                        sk = slugify(sub_title)
                        sub_grouped.setdefault(sk, (sub_title, []))[1].append(ce)
                    sub_nodes = []
                    for sk, (stitle, clist) in sub_grouped.items():
                        sub_nodes.append(
                            {
                                "id": sk,
                                "title": stitle,
                                "items": clist[0] if len(clist) == 1 else clist,
                            }
                        )
                    if sub_nodes:
                        children_nodes.append(
                            {
                                "id": slugify(cat_title),
                                "title": cat_title,
                                "view": "chips",
                                "children": sub_nodes,
                            }
                        )
            else:
                topic_grouped: dict[str, tuple[str, list[dict]]] = {}
                for qz in qlist:
                    ce = compact_entry(qz)
                    if not ce:
                        continue
                    cat_title = str(qz.get("c") or qz.get("st") or qz.get("t"))
                    tk = slugify(cat_title)
                    display = cat_title.upper() if sb_raw in ("Math", "Reasoning", "English") else cat_title
                    topic_grouped.setdefault(tk, (display, []))[1].append(ce)
                for tk, (display, clist) in topic_grouped.items():
                    children_nodes.append(
                        {
                            "id": tk,
                            "title": display,
                            "items": clist[0] if len(clist) == 1 else clist,
                        }
                    )

            subject_nodes.append(
                {
                    "id": sb_id,
                    "title": sb_title,
                    "view": "chips",
                    "unit": "topics",
                    "children": children_nodes,
                }
            )
        return subject_nodes

    def build_tb_year_nodes(eid: str) -> list[dict]:
        yr_map = tb_by_eid_yr.get(eid, {})
        nodes = []
        for yr in sorted(yr_map.keys(), key=year_sort_key):
            f_name = f"tb-{eid}-{slugify(yr)}.json"
            put_pub(
                f"catalog/v2/{f_name}",
                {
                    "pkg": "ssc",
                    "view": "cards",
                    "unit": "subjects",
                    "config": {
                        "partQs": 25,
                        "marksPerQ": 2,
                        "partSuffixId": "-part-",
                        "partSuffixLink": "&section=PART-",
                        "partSuffixTitle": " PART-",
                        "full_link": "test.html",
                        "subject_link": "test.html",
                    },
                    "children": build_subject_children(yr_map[yr]),
                },
            )
            nodes.append({"id": slugify(yr), "title": yr, "src": f_name, "meta": "Maths, Reasoning, GK & English Chapters"})
        return nodes

    for eid, title, desc, icon, badge in EXAM_META:
        if eid == "pyct":
            continue
        tiers_map = by_exam.get(eid, {})
        tier_nodes = []
        single_tier_direct = eid in ("mts", "steno", "gd", "delhi-police", "dp-head-constable") and list(tiers_map.keys()) == ["tier1"]
        for tier in sorted(tiers_map.keys(), key=tier_sort_key):
            years_map = tiers_map[tier]
            sec_pref = ["MATH", "REASONING", "ENGLISH", "GK", "COMPUTER", "HINDI"] if tier == "tier2" else section_order
            present_secs: list[str] = []
            for ylist in years_map.values():
                for m in ylist:
                    for sname in sec_pref:
                        if sname in m["sections"] and sname not in present_secs:
                            present_secs.append(sname)

            sec_cfg = build_tier_section_cfg(eid, tier, present_secs)
            year_nodes = []
            for yr in sorted(years_map.keys(), reverse=True):
                items_list = []
                yr_secs: list[str] = []
                for m in years_map[yr]:
                    for sname in sec_pref:
                        if sname in m["sections"] and sname not in yr_secs:
                            yr_secs.append(sname)
                    q_count = sum(len(v) for v in m["sections"].values())
                    c_score, _, dur_sec = exam_tier_rules(eid, tier, q_count, round(q_count * 0.6) * 60)
                    disp_qs = 80 if (eid == "gd" and q_count == 100) else q_count
                    dur_min = max(15, round(dur_sec / 60))
                    item_obj = {
                        "id": m["id"],
                        "title": m["title"],
                        "type": m["type"],
                        "releaseDate": "",
                        "qs": disp_qs,
                        "time": f"{dur_min} Min",
                        "marks": round(disp_qs * c_score),
                    }
                    if eid == "cpo" and tier == "tier2":
                        item_obj["no_sectional"] = True
                    items_list.append(item_obj)
                ynode: dict = {
                    "id": yr,
                    "title": yr,
                    "lists": {
                        "full_mocks": {
                            "label": "Full Mocks",
                            "kind": "full",
                            "items": items_list,
                        }
                    },
                }
                if yr_secs and yr_secs != present_secs:
                    ynode["config"] = {"sections": build_tier_section_cfg(eid, tier, yr_secs)}
                year_nodes.append(ynode)
            pretty_tier = (
                f"Tier {'I' if tier == 'tier1' else 'II'}"
                if tier in ("tier1", "tier2")
                else tier.replace("-", " ").replace("_", " ").title()
            )
            tier_nodes.append(
                {
                    "id": tier,
                    "title": pretty_tier,
                    "view": "chips",
                    "unit": "years",
                    "config": {
                        "full_link": "test.html",
                        "sectional_link": "test.html",
                        "subject_link": "test.html",
                        "sections": sec_cfg,
                    },
                    "children": year_nodes,
                }
            )

        tb_years = build_tb_year_nodes(eid)
        root_children = []
        if tier_nodes:
            if single_tier_direct:
                root_children.append(
                    {
                        "id": "pyq-mock",
                        "title": "PYQ MOCK",
                        "view": "chips",
                        "unit": "years",
                        "config": tier_nodes[0]["config"],
                        "children": tier_nodes[0]["children"],
                    }
                )
            else:
                root_children.append(
                    {
                        "id": "pyq-mock",
                        "title": "PYQ MOCK",
                        "view": "cards",
                        "unit": "tiers",
                        "children": tier_nodes,
                    }
                )
        if tb_years:
            if tier_nodes:
                tb_hub_file = f"tb-hub-{eid}.json"
                put_pub(
                    f"catalog/v2/{tb_hub_file}",
                    {
                        "pkg": "ssc",
                        "attemptsKey": eid,
                        "view": "cards",
                        "unit": "years",
                        "title": f"{title} · Chapter Wise Maths, Reasoning, GK & English",
                        "intro": "Select Year",
                        "introSub": "Chapter-wise Maths, Reasoning, GK & English archive",
                        "children": tb_years,
                    },
                )
                root_children.append(
                    {
                        "id": "chapter-pyq",
                        "title": "CHAPTER WISE PYQ (ALL SUBJECTS)",
                        "description": "2016–2026 Topic-Wise Maths, Reasoning, GK & English Archive",
                        "icon": "book-open",
                        "badge": "New",
                        "unit": "years",
                        "src": tb_hub_file,
                    }
                )
            else:
                # Exams like SSC JE / Delhi Police / DP HC / 75 Days Hard start directly at Years
                exam_doc = {
                    "pkg": "ssc",
                    "attemptsKey": eid,
                    "view": "cards",
                    "unit": "years",
                    "title": title,
                    "pageTitle": f"{title} PYQs",
                    "intro": "Select Year",
                    "introSub": desc,
                    "children": tb_years,
                }
                put_pub(f"catalog/v2/{eid}-data.json", exam_doc)
                continue

        exam_doc = {
            "pkg": "ssc",
            "attemptsKey": eid,
            "view": "cards",
            "unit": "categories",
            "title": title,
            "pageTitle": f"{title} Mocks",
            "children": root_children,
        }
        put_pub(f"catalog/v2/{eid}-data.json", exam_doc)

    # Current Affairs 2026 & SSC Vocab Booster root catalogs
    put_pub(
        "catalog/v2/current-affairs-data.json",
        {
            "pkg": "ssc",
            "attemptsKey": "ssc-sub",
            "view": "chips",
            "unit": "topics",
            "title": "CURRENT AFFAIRS 2026",
            "pageTitle": "Current Affairs 2026",
            "config": {"partQs": 25, "marksPerQ": 2, "full_link": "test.html", "subject_link": "test.html"},
            "children": build_subject_children(ca_quizzes)[0]["children"] if ca_quizzes else [],
        },
    )
    put_pub(
        "catalog/v2/vocab-data.json",
        {
            "pkg": "ssc",
            "attemptsKey": "ssc-sub",
            "view": "chips",
            "unit": "topics",
            "title": "SSC VOCAB BOOSTER",
            "pageTitle": "SSC Vocab Booster",
            "config": {"partQs": 25, "marksPerQ": 2, "full_link": "test.html", "subject_link": "test.html"},
            "children": build_subject_children(vocab_quizzes)[0]["children"] if vocab_quizzes else [],
        },
    )

    # ── 7. Build Chapter-wise Tree Builders (ssc-sub 2016–2026 & exam-ssc-sub) ──
    # 7A. ssc-sub (All Exams Together — merge 2016–2026 across all SSC & Testbook datasets)
    ssc_sub_by_yr: dict[str, list[dict]] = {}
    for qz in chapter_quizzes:
        if (qz.get("src") or "ssc-sub") == "ssc-sub":
            ssc_sub_by_yr.setdefault(str(qz.get("y") or "2025"), []).append(qz)
    for qz in tb_quizzes:
        yr = str(qz.get("y") or "2024")
        if yr.isdigit():
            ssc_sub_by_yr.setdefault(yr, []).append(qz)

    ssc_sub_years = []
    for yr in sorted(ssc_sub_by_yr.keys(), key=year_sort_key):
        sub_file = f"ssc-sub-{yr}.json"
        put_pub(
            f"catalog/v2/{sub_file}",
            {
                "pkg": "ssc",
                "view": "cards",
                "unit": "subjects",
                "config": {
                    "partQs": 25,
                    "marksPerQ": 2,
                    "mergeLast": True,
                    "mergeThreshold": 15,
                    "partSuffixId": "-part-",
                    "partSuffixLink": "&section=PART-",
                    "partSuffixTitle": " PART-",
                    "full_link": "test.html",
                    "subject_link": "test.html",
                },
                "children": build_subject_children(ssc_sub_by_yr[yr]),
            },
        )
        ssc_sub_years.append({"id": yr, "title": yr, "src": sub_file, "meta": "Explore subjects"})

    put_pub(
        "catalog/v2/ssc-sub-data.json",
        {
            "pkg": "ssc",
            "attemptsKey": "ssc-sub",
            "view": "cards",
            "unit": "years",
            "title": "CHAPTER WISE PYQ",
            "pageTitle": "Chapter Wise PYQ",
            "introSub": "Pick an exam year (2016–2026) to begin",
            "config": {"full_link": "test.html", "subject_link": "test.html"},
            "children": ssc_sub_years,
        },
    )

    # 7B. exam-ssc-sub (Exam Wise Folder — all years 2016–2026 + All)
    exam_sub_map: dict[str, dict[str, list[dict]]] = {}
    for qz in chapter_quizzes:
        if qz.get("src") == "exam-ssc-sub":
            yr = str(qz.get("y") or "2026")
            eid = infer_exam_from_chapter_id(qz["id"])
            exam_sub_map.setdefault(yr, {}).setdefault(eid, []).append(qz)
    for qz in tb_quizzes:
        yr = str(qz.get("y") or "2024")
        eid = qz["eid"]
        exam_sub_map.setdefault(yr, {}).setdefault(eid, []).append(qz)

    exam_sub_year_nodes = []
    for yr in sorted(exam_sub_map.keys(), key=year_sort_key):
        yr_exams = exam_sub_map[yr]
        cards_for_yr = []
        for eid, title, desc, icon, badge in EXAM_META:
            qlist = yr_exams.get(eid, [])
            if qlist:
                f_name = f"ssc-sub-{eid}-{slugify(yr)}.json"
                put_pub(
                    f"catalog/v2/{f_name}",
                    {
                        "pkg": "ssc",
                        "view": "cards",
                        "unit": "subjects",
                        "config": {
                            "partQs": 25,
                            "marksPerQ": 2,
                            "mergeLast": True,
                            "mergeThreshold": 15,
                            "partSuffixId": "-part-",
                            "partSuffixLink": "&section=PART-",
                            "partSuffixTitle": " PART-",
                            "full_link": "test.html",
                            "subject_link": "test.html",
                        },
                        "children": build_subject_children(qlist),
                    },
                )
                node = {
                    "id": eid,
                    "title": title,
                    "description": desc,
                    "icon": icon,
                    "unit": "subjects",
                    "src": f_name,
                }
                if badge:
                    node["badge"] = badge
                cards_for_yr.append(node)
            elif eid in CORE_EXAM_SET and yr in ("2025", "2026"):
                cards_for_yr.append(
                    {
                        "id": eid,
                        "title": title,
                        "description": desc,
                        "icon": icon,
                        "comingSoon": True,
                        "badge": "COMING SOON",
                    }
                )
        exam_sub_year_nodes.append(
            {
                "id": slugify(yr),
                "title": yr,
                "unit": "exams",
                "intro": "Select Exam",
                "introSub": "Chapter wise PYQs of the exam you pick",
                "children": cards_for_yr,
            }
        )

    put_pub(
        "catalog/v2/exam-ssc-sub-data.json",
        {
            "pkg": "ssc",
            "attemptsKey": "ssc-sub",
            "view": "cards",
            "unit": "years",
            "title": "CHAPTER WISE PYQ (EXAM WISE)",
            "pageTitle": "Chapter Wise PYQ (Exam Wise)",
            "introSub": "Pick a year (2016–2026), then choose your exam",
            "config": {"full_link": "test.html", "subject_link": "test.html"},
            "children": exam_sub_year_nodes,
        },
    )

    # 7C. ssc-sub-top placeholder only when no real TOP data exists
    _top_seed = out_dir / "public" / "catalog" / "v2" / "ssc-sub-top-data.json"
    _top_has_data = False
    if _top_seed.is_file():
        try:
            _top_has_data = bool(json.loads(_top_seed.read_text(encoding="utf-8")).get("children"))
        except ValueError:
            _top_has_data = False
    if not _top_has_data:
      put_pub(
        "catalog/v2/ssc-sub-top-data.json",
        {
            "pkg": "ssc",
            "attemptsKey": "ssc-sub-top",
            "view": "cards",
            "unit": "years",
            "title": "SSC TOP QUESTIONS",
            "pageTitle": "SSC Top Questions",
            "introSub": "Tests coming soon",
            "config": {"full_link": "test.html", "subject_link": "test.html"},
            "children": [],
        },
    )

    # Write local preview copy of public catalog/v2 into b2-seed/public AND apps/web/src/data/v2
    for target_dir in (out_dir / "public", STUDYPLANNER_ROOT / "apps" / "web" / "src" / "data" / "v2"):
        for rel, raw in public_files.items():
            sub_rel = rel.replace("catalog/v2/", "") if "apps" in target_dir.parts else rel
            dest = target_dir / sub_rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(raw)

    return public_files, private_files


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rrb-dir", type=Path, default=DEFAULT_RRB_DIR)
    parser.add_argument("--env-file", type=Path, default=None)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--public-only", action="store_true")
    parser.add_argument("--workers", type=int, default=10)
    args = parser.parse_args()

    print(f"Reading SSC datasets from: {args.rrb_dir}", flush=True)
    t0 = time.time()
    public_files, private_files = build_all_artifacts(args.rrb_dir, STUDYPLANNER_ROOT / "b2-seed")
    total_pub_kb = sum(len(b) for b in public_files.values()) / 1024
    total_priv_mb = sum(len(b) for b in private_files.values()) / (1024 * 1024)
    print(
        f"Built in {time.time()-t0:.1f}s -> "
        f"public: {len(public_files)} files ({total_pub_kb:.1f} KB), "
        f"private: {len(private_files)} files ({total_priv_mb:.2f} MB)",
        flush=True,
    )

    if args.dry_run:
        print("Dry run complete (--dry-run); skipping B2 upload.")
        return

    env = load_env_file(args.env_file) if args.env_file else dict(os.environ)
    key_id = env["B2_KEY_ID"].replace("\\n", "").strip()
    app_key = env["B2_APPLICATION_KEY"].replace("\\n", "").strip()
    pub_bucket = env.get("B2_PUBLIC_BUCKET", "studyplanner-public-29f43ac").replace("\\n", "").strip()
    priv_bucket = env.get("B2_PRIVATE_BUCKET", "studyplanner-private-29f43ac").replace("\\n", "").strip()

    uploader = B2NativeUploader(key_id, app_key)
    existing_pub = uploader.list_files(pub_bucket, "catalog/v2/")
    existing_priv = {} if args.public_only else {
        **uploader.list_files(priv_bucket, "packs/ssc-"),
        **uploader.list_files(priv_bucket, "tests/"),
    }

    jobs: list[tuple[str, str, bytes]] = []
    skipped = 0
    for rel, raw in public_files.items():
        sha1 = hashlib.sha1(raw).hexdigest()
        if existing_pub.get(rel, ("", ""))[1] == sha1:
            skipped += 1
        else:
            jobs.append((pub_bucket, rel, raw))

    if not args.public_only:
        for rel, raw in private_files.items():
            sha1 = hashlib.sha1(raw).hexdigest()
            if existing_priv.get(rel, ("", ""))[1] == sha1:
                skipped += 1
            else:
                jobs.append((priv_bucket, rel, raw))

    # Delete ALL versions of stale SSC-AI / old top-2024 / extra shard keys
    stale: list[tuple[str, str]] = []
    for fname, fid in uploader.list_all_versions(pub_bucket, "catalog/v2/ssc-sub-top-2024"):
        if fname == "catalog/v2/ssc-sub-top-2024.json":
            stale.append((fname, fid))
    if not args.public_only:
        for fname, fid in uploader.list_all_versions(priv_bucket, "tests/SSC-AI-"):
            stale.append((fname, fid))
        for prefix in ("packs/ssc-qb-", "packs/ssc-en-qb-", "packs/ssc-rs-qb-"):
            for fname, fid in uploader.list_all_versions(priv_bucket, prefix):
                if fname not in private_files:
                    stale.append((fname, fid))

    if stale:
        print(f"Removing {len(stale)} obsolete files from Backblaze B2...", flush=True)
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            list(pool.map(lambda it: uploader.delete_file(it[0], it[1]), stale))

    print(f"Uploading {len(jobs)} changed files (skipped {skipped} unchanged) with {args.workers} threads...", flush=True)
    up0 = time.time()
    done = 0
    if jobs:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = [
                pool.submit(uploader.upload, bkt, key, raw)
                for bkt, key, raw in jobs
            ]
            for fut in as_completed(futs):
                fut.result()
                done += 1
                if done % 200 == 0 or done == len(jobs):
                    print(f"  Uploaded {done}/{len(jobs)} ({time.time()-up0:.1f}s)", flush=True)

    print("Backblaze B2 SSC migration complete.", flush=True)


if __name__ == "__main__":
    main()
