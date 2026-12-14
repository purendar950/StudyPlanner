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
    ("steno", "SSC STENO", "Stenographer Grade C & D", "keyboard", ""),
    ("selection-post", "SSC PHASE", "Selection Posts Phase", "id-badge", ""),
    ("chsl", "SSC CHSL", "Combined Higher Secondary Level", "notebook", ""),
    ("mts", "SSC MTS", "Multi Tasking Staff", "briefcase", ""),
    ("cpo", "SSC CPO", "Central Police Organization", "shield-check", ""),
    ("gd", "SSC GD", "GD CONSTABLE", "shield-star", ""),
]

SECTION_DEFS = {
    "REASONING": {"id": "REASONING", "name": "Reasoning", "backendName": "REASONING", "qs": 25, "time": "15 Min", "marks": 50},
    "GK": {"id": "GK", "name": "General Awareness", "backendName": "GK", "qs": 25, "time": "15 Min", "marks": 50},
    "MATH": {"id": "MATHS", "name": "Maths", "backendName": "MATH", "qs": 25, "time": "15 Min", "marks": 50},
    "ENGLISH": {"id": "ENGLISH", "name": "English", "backendName": "ENGLISH", "qs": 25, "time": "15 Min", "marks": 50},
    "HINDI": {"id": "HINDI", "name": "Hindi", "backendName": "HINDI", "qs": 25, "time": "15 Min", "marks": 50},
}


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(text or "").lower()).strip("-") or "item"


def clean_html_text(text: str) -> str:
    if not text:
        return ""
    s = str(text)
    if "&lt;" in s or "&amp;" in s:
        # Unescape HTML-encoded MathJax/formatting spans stored by upstream sources
        for _ in range(2):
            if "&lt;" in s or "&gt;" in s:
                s = html.unescape(s)
    # Strip empty <img> placeholders
    s = re.sub(r'<img\b[^>]*src\s*=\s*(?:""|\'\')[^>]*/?>', "", s, flags=re.IGNORECASE)
    return s.strip()


def convert_question(raw: dict, default_subject: str = "", default_topic: str = "") -> dict:
    en_opts = raw.get("o") or ["", "", "", ""]
    hi_opts = raw.get("oh") or ["", "", "", ""]
    oi = raw.get("oi") or []

    ans_raw = raw.get("a", 0)
    try:
        ans_idx = int(ans_raw) + 1
    except Exception:
        ans_idx = 1

    out: dict = {
        "subject": raw.get("sb") or default_subject or "",
        "topic": raw.get("tp") or default_topic or "",
        "question": {"en": clean_html_text(raw.get("q", "")), "hi": clean_html_text(raw.get("qh", ""))},
        "option_1": {"en": clean_html_text(en_opts[0] if len(en_opts) > 0 else ""), "hi": clean_html_text(hi_opts[0] if len(hi_opts) > 0 else "")},
        "option_2": {"en": clean_html_text(en_opts[1] if len(en_opts) > 1 else ""), "hi": clean_html_text(hi_opts[1] if len(hi_opts) > 1 else "")},
        "option_3": {"en": clean_html_text(en_opts[2] if len(en_opts) > 2 else ""), "hi": clean_html_text(hi_opts[2] if len(hi_opts) > 2 else "")},
        "option_4": {"en": clean_html_text(en_opts[3] if len(en_opts) > 3 else ""), "hi": clean_html_text(hi_opts[3] if len(hi_opts) > 3 else "")},
        "option_5": "",
        "answer": str(ans_idx),
        "solution_text": {"en": clean_html_text(raw.get("s", "")), "hi": clean_html_text(raw.get("sh", ""))},
        "question_image": raw.get("qi") or "",
        "option_image_1": oi[0] if len(oi) > 0 and oi[0] else "",
        "option_image_2": oi[1] if len(oi) > 1 and oi[1] else "",
        "option_image_3": oi[2] if len(oi) > 2 and oi[2] else "",
        "option_image_4": oi[3] if len(oi) > 3 and oi[3] else "",
        "option_image_5": oi[4] if len(oi) > 4 and oi[4] else "",
        "solution_image": raw.get("si") or "",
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
    order = {"tier1": 1, "tier2": 2, "graduation": 3, "higher_secondary": 4, "matriculation": 5}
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

    # ── 1. Load catalog-snapshot for board metadata ─────────────────────────
    snap = json.loads((rrb_dir / "catalog-snapshot.json").read_text(encoding="utf-8"))
    boards_json = {
        "boards": [
            {
                "id": "ssc",
                "title": "SSC EXAMS",
                "subtitle": "CGL, CHSL, MTS, CPO, STENO, PHASE...",
                "logo": "",
                "icon": "landmark",
                "badge": "",
                "comingSoon": False,
                "examCount": 10,
            },
            {
                "id": "railway",
                "title": "RAILWAY EXAMS",
                "subtitle": "NTPC, Group D, ALP, RPF...",
                "logo": "",
                "icon": "train-front",
                "badge": "",
                "comingSoon": False,
                "examCount": 8,
            },
            {
                "id": "ib",
                "title": "IB EXAMS",
                "subtitle": "ACIO, Security Assistant, MTS",
                "logo": "",
                "icon": "shield-star",
                "badge": "New",
                "comingSoon": False,
                "examCount": 3,
            },
            {
                "id": "dsssb",
                "title": "DSSSB EXAMS",
                "subtitle": "ASO, JJA, Junior Assistant, Patwari, MTS",
                "logo": "",
                "icon": "briefcase",
                "badge": "New",
                "comingSoon": False,
                "examCount": 5,
            },
            {
                "id": "state",
                "title": "STATE EXAMS",
                "subtitle": "PCS, Police, Patwari & State Govt...",
                "logo": "",
                "icon": "map",
                "badge": "COMING SOON",
                "comingSoon": True,
                "examCount": 4,
            },
        ]
    }
    put_pub("catalog/v2/boards.json", boards_json)

    # Keep railway board catalog compatible too
    put_pub(
        "catalog/v2/railway.json",
        {
            "board": "railway",
            "title": "RAILWAY EXAMS",
            "subtitle": "NTPC, Group D, ALP, RPF...",
            "items": [
                {
                    "id": "ntpc",
                    "title": "RRB NTPC",
                    "subtitle": "CBT 1 & CBT 2 Mocks",
                    "icon": "train-front",
                    "badge": "Popular",
                    "src": "ntpc-data.json",
                }
            ],
        },
    )
    put_pub(
        "catalog/v2/ib.json",
        {
            "board": "ib",
            "title": "IB EXAMS",
            "subtitle": "ACIO, Security Assistant, MTS",
            "items": [
                {"id": "ib-acio", "title": "IB ACIO", "subtitle": "Assistant Central Intelligence Officer", "badge": "Coming Soon", "comingSoon": True},
                {"id": "ib-sa", "title": "IB Security Assistant", "subtitle": "Executive / Motor Transport", "badge": "Coming Soon", "comingSoon": True},
            ],
        },
    )
    put_pub(
        "catalog/v2/dsssb.json",
        {
            "board": "dsssb",
            "title": "DSSSB EXAMS",
            "subtitle": "ASO, JJA, Junior Assistant, Patwari, MTS",
            "items": [
                {"id": "dsssb-aso", "title": "DSSSB ASO", "subtitle": "Assistant Section Officer", "badge": "Coming Soon", "comingSoon": True},
                {"id": "dsssb-jja", "title": "DSSSB JJA", "subtitle": "Junior Judicial Assistant", "badge": "Coming Soon", "comingSoon": True},
            ],
        },
    )

    ssc_board = {
        "board": "ssc",
        "title": "SSC EXAMS",
        "subtitle": "CGL, CHSL, MTS, CPO, STENO, PHASE...",
        "items": [
            {"id": "ssc-sub", "title": "CHAPTER WISE PYQ", "subtitle": "All Exams Together", "icon": "book-open", "badge": "", "src": "ssc-sub-data.json"},
            {"id": "exam-ssc-sub", "title": "CHAPTER WISE PYQ (EXAM WISE)", "subtitle": "Exam Wise Folder", "icon": "layers", "badge": "New", "src": "exam-ssc-sub-data.json"},
            {"id": "ssc-sub-top", "title": "SSC TOP QUESTIONS", "subtitle": "All SSC Exams Top Questions", "icon": "star", "badge": "Coming Soon", "comingSoon": True, "src": "ssc-sub-top-data.json"},
            {"id": "cgl", "title": "SSC CGL", "subtitle": "Combined Graduate Level", "icon": "grad-cap", "badge": "", "src": "cgl-data.json"},
            {"id": "chsl", "title": "SSC CHSL", "subtitle": "Combined Higher Secondary Level", "icon": "notebook", "badge": "", "src": "chsl-data.json"},
            {"id": "mts", "title": "SSC MTS", "subtitle": "Multi Tasking Staff", "icon": "briefcase", "badge": "", "src": "mts-data.json"},
            {"id": "cpo", "title": "SSC CPO", "subtitle": "Central Police Organization", "icon": "shield-check", "badge": "", "src": "cpo-data.json"},
            {"id": "steno", "title": "SSC STENO", "subtitle": "Stenographer Grade C & D", "icon": "keyboard", "badge": "", "src": "steno-data.json"},
            {"id": "selection-post", "title": "SSC PHASE", "subtitle": "Selection Posts Phase", "icon": "id-badge", "badge": "", "src": "selection-post-data.json"},
            {"id": "gd", "title": "SSC GD", "subtitle": "GD CONSTABLE", "icon": "shield-star", "badge": "", "src": "gd-data.json"},
        ],
    }
    put_pub("catalog/v2/ssc.json", ssc_board)

    # ── 2. Load Chapter-wise + AI Top Questions into unified qbank & catalog ──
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

    # Removed All PYQs Till 2024 (data-ssc-ai-quiz.js) per user request
    ai_quizzes: list[dict] = []

    # ── 3. Load Exam-wise 4-subject shifts into unified qbank & mocks ─────────
    # map: mock_id -> { meta: {...}, sections: { SEC_NAME: [qid, ...] } }
    examwise_mocks: dict[str, dict] = {}

    def ingest_examwise_arr(arr: list[dict], sec_name: str) -> None:
        for entry in arr:
            mid = str(entry.get("z") or "").strip()
            if not mid:
                continue
            slot = examwise_mocks.setdefault(
                mid,
                {
                    "eid": str(entry.get("eid") or "cgl").lower(),
                    "examTitle": entry.get("e") or "SSC EXAM",
                    "tier": str(entry.get("tr") or "tier1").lower(),
                    "year": str(entry.get("y") or "2025"),
                    "id": mid,
                    "title": entry.get("t") or mid.replace("-", " "),
                    "type": "free" if str(entry.get("ty", "free")).lower() == "free" else "paid",
                    "sections": {},
                },
            )
            qids: list[str] = []
            for raw_q in entry.get("qs") or []:
                qid = str(raw_q.get("qid") or "")
                if not qid:
                    continue
                if qid not in qbank_all:
                    qbank_all[qid] = convert_question(raw_q, default_subject=sec_name)
                qids.append(qid)
            if qids:
                slot["sections"][sec_name] = qids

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

    # ── 4. Shard QBank clustered by quiz order (~500 Qs/pack -> 1-2 packs per test) ──
    shard_size = 500
    ordered_qids: list[str] = []
    seen_qids: set[str] = set()
    for qz in chapter_quizzes + ai_quizzes:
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

    # ── 5. Write Private Test Manifests (examwise + chapterwise + top) ────────
    section_order = ["REASONING", "GK", "MATH", "ENGLISH", "HINDI"]
    for mid, m in examwise_mocks.items():
        secs_obj: dict[str, dict] = {}
        pack_set: set[str] = set()
        total_qs = 0
        total_secs = 0
        is_t2_cgl = m["eid"] == "cgl" and m["tier"] == "tier2"
        c_score = 3 if is_t2_cgl else 2
        n_score = 1 if is_t2_cgl else 0.5

        ordered = [s for s in section_order if s in m["sections"]] + [s for s in m["sections"] if s not in section_order]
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

        duration = 3600 if (m["eid"] in ("cgl", "chsl", "cpo", "selection-post") and total_qs >= 90) else total_secs
        manifest = {
            "meta": {
                "id": mid,
                "title": m["title"],
                "attemptsKey": m["eid"],
                "type": "free",
                "catalogType": m["type"],
                "duration_seconds": duration,
                "total_questions": total_qs,
                "correct_score": c_score,
                "negative_score": n_score,
                "section_order": ordered,
            },
            "pack_keys": sorted(pack_set),
            "sections": secs_obj,
        }
        put_priv(f"tests/{mid}.json", manifest)

    for qz in chapter_quizzes + ai_quizzes:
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

        manifest = {
            "meta": {
                "id": qid_test,
                "title": qz.get("t") or qid_test,
                "attemptsKey": src_ak,
                "type": "free",
                "catalogType": "free" if str(qz.get("ty", "free")).lower() == "free" else "paid",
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

    for eid, title, desc, icon, badge in EXAM_META:
        tiers_map = by_exam.get(eid, {})
        tier_nodes = []
        for tier in sorted(tiers_map.keys(), key=tier_sort_key):
            years_map = tiers_map[tier]
            # Find sections present in this tier for sectional definitions
            present_secs: list[str] = []
            for ylist in years_map.values():
                for m in ylist:
                    for sname in section_order:
                        if sname in m["sections"] and sname not in present_secs:
                            present_secs.append(sname)

            sec_cfg = [SECTION_DEFS[s] for s in present_secs if s in SECTION_DEFS]
            year_nodes = []
            for yr in sorted(years_map.keys(), reverse=True):
                items_list = []
                for m in years_map[yr]:
                    q_count = sum(len(v) for v in m["sections"].values())
                    is_t2_cgl = eid == "cgl" and tier == "tier2"
                    marks_per_q = 3 if is_t2_cgl else 2
                    dur_min = 60 if q_count >= 90 and eid in ("cgl", "chsl", "cpo", "selection-post") else max(15, round(q_count * 0.6))
                    items_list.append(
                        {
                            "id": m["id"],
                            "title": m["title"],
                            "type": m["type"],
                            "releaseDate": "",
                            "qs": q_count,
                            "time": f"{dur_min} Min",
                            "marks": q_count * marks_per_q,
                        }
                    )
                year_nodes.append(
                    {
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
                )
            pretty_tier = (
                f"Tier {'I' if tier == 'tier1' else 'II'}"
                if tier in ("tier1", "tier2")
                else tier.replace("_", " ").title()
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

        exam_doc = {
            "pkg": "ssc",
            "attemptsKey": eid,
            "view": "cards",
            "unit": "categories",
            "title": title,
            "pageTitle": f"{title} Mocks",
            "children": [
                {
                    "id": "pyq-mock",
                    "title": "PYQ MOCK",
                    "view": "cards",
                    "unit": "tiers",
                    "children": tier_nodes,
                }
            ],
        }
        put_pub(f"catalog/v2/{eid}-data.json", exam_doc)

    # ── 7. Build Chapter-wise Tree Builders (ssc-sub, exam-ssc-sub, top) ────
    subj_meta = [
        ("Math", "math", "Math"),
        ("Reasoning", "reasoning", "Reasoning"),
        ("English", "english", "English"),
        ("GK", "general-awareness", "General Awareness"),
        ("Computer", "computer", "Computer"),
    ]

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
                # 2-level chips: Category -> Subtopics (like General Awareness -> Static GK -> All Mixed)
                by_cat: dict[str, list[dict]] = {}
                for qz in qlist:
                    cat = str(qz.get("c") or "General")
                    by_cat.setdefault(cat, []).append(qz)
                for cat_title, cat_qs in by_cat.items():
                    sub_nodes: list[dict] = []
                    for qz in cat_qs:
                        parts_counts = [len(p.get("qids") or []) for p in (qz.get("parts") or []) if p.get("qids")]
                        if not parts_counts:
                            continue
                        sub_title = str(qz.get("st") or qz.get("c") or qz.get("t"))
                        sub_nodes.append(
                            {
                                "id": slugify(sub_title),
                                "title": sub_title,
                                "items": {
                                    "id": qz["id"],
                                    "title": qz["t"],
                                    "parts": parts_counts,
                                    "type": "free" if str(qz.get("ty", "free")).lower() == "free" else "paid",
                                },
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
                for qz in qlist:
                    parts_counts = [len(p.get("qids") or []) for p in (qz.get("parts") or []) if p.get("qids")]
                    if not parts_counts:
                        continue
                    cat_title = str(qz.get("c") or qz.get("st") or qz.get("t"))
                    children_nodes.append(
                        {
                            "id": slugify(cat_title),
                            "title": cat_title.upper() if sb_raw in ("Math", "Reasoning", "English") else cat_title,
                            "items": {
                                "id": qz["id"],
                                "title": qz["t"],
                                "parts": parts_counts,
                                "type": "free" if str(qz.get("ty", "free")).lower() == "free" else "paid",
                            },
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

    # 7A. ssc-sub (All Exams Together)
    ssc_sub_by_yr: dict[str, list[dict]] = {}
    for qz in chapter_quizzes:
        if (qz.get("src") or "ssc-sub") == "ssc-sub":
            ssc_sub_by_yr.setdefault(str(qz.get("y") or "2025"), []).append(qz)

    ssc_sub_years = []
    for yr in sorted(ssc_sub_by_yr.keys(), reverse=True):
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
            "introSub": "Pick an exam year to begin",
            "config": {"full_link": "test.html", "subject_link": "test.html"},
            "children": ssc_sub_years,
        },
    )

    # 7B. exam-ssc-sub (Exam Wise Folder)
    exam_sub_map: dict[str, dict[str, list[dict]]] = {}
    for qz in chapter_quizzes:
        if qz.get("src") == "exam-ssc-sub":
            yr = str(qz.get("y") or "2026")
            eid = infer_exam_from_chapter_id(qz["id"])
            exam_sub_map.setdefault(yr, {}).setdefault(eid, []).append(qz)

    exam_sub_year_nodes = []
    for yr in sorted(exam_sub_map.keys(), reverse=True):
        yr_exams = exam_sub_map[yr]
        cards_for_yr = []
        for eid, title, desc, icon, badge in EXAM_META:
            qlist = yr_exams.get(eid, [])
            if qlist:
                f_name = f"ssc-sub-{eid}-{yr}.json"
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
            else:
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
                "id": yr,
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
            "introSub": "Pick a year, then choose your exam",
            "config": {"full_link": "test.html", "subject_link": "test.html"},
            "children": exam_sub_year_nodes,
        },
    )

    # 7C. ssc-sub-top (All PYQs Till 2024 removed)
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

    # Write local preview copy of public catalog/v2 into b2-seed/public/catalog/v2
    v2_seed_dir = out_dir / "public"
    for rel, raw in public_files.items():
        dest = v2_seed_dir / rel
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
        for fname, fid in uploader.list_all_versions(priv_bucket, "packs/ssc-qb-"):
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
