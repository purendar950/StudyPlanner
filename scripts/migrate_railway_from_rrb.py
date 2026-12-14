"""Migrate Railway (RRB) catalog & Question Bank v4 packs from ../rrb-mock-practice into Backblaze B2.

Follows mockmatrixhub.in exact v2 Railway structure (railway.json, ntpcg, ntpc-ug, alp, group-d,
rrb-je, rrb-section-controller, rrb-technician-gr1, rrb-technician-gr3, rrb-sub) + GC Maths.
Uploads only changed files using B2NativeUploader from migrate_ssc_from_rrb.py.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import migrate_ssc_from_rrb as ssc_mod  # reuse convert_question, B2NativeUploader, helpers

STUDYPLANNER_ROOT = ssc_mod.STUDYPLANNER_ROOT
DEFAULT_RRB_DIR = ssc_mod.DEFAULT_RRB_DIR

# Exam config matching mockmatrixhub.in v2 Railway hierarchy
RAILWAY_EXAMS = [
    {
        "id": "ntpcg",
        "title": "RRB NTPC GRADUATE LEVEL",
        "pageTitle": "RRB NTPC Graduate Level Mocks",
        "subtitle": "Non-Technical Popular Categories",
        "icon": "train-front",
        "badge": "",
        "multi_tier": True,
        "sections": {
            "cbt1": [
                {"id": "math", "name": "Mathematics", "backendName": "MATH", "qs": 30, "time": "40 Min", "marks": 30},
                {"id": "reasoning", "name": "Reasoning", "backendName": "REASONING", "qs": 30, "time": "30 Min", "marks": 30},
                {"id": "gk", "name": "General Knowledge", "backendName": "GK", "qs": 40, "time": "20 Min", "marks": 40},
            ],
            "cbt2": [
                {"id": "math", "name": "Mathematics", "backendName": "MATH", "qs": 35, "time": "30 Min", "marks": 35},
                {"id": "reasoning", "name": "Reasoning", "backendName": "REASONING", "qs": 35, "time": "30 Min", "marks": 35},
                {"id": "gk", "name": "General Knowledge", "backendName": "GK", "qs": 50, "time": "30 Min", "marks": 50},
            ],
        },
    },
    {
        "id": "ntpc-ug",
        "title": "RRB NTPC UG",
        "pageTitle": "RRB NTPC UG Mocks",
        "subtitle": "Non-Technical Popular Categories",
        "icon": "tram",
        "badge": "",
        "multi_tier": True,
        "sections": {
            "cbt1": [
                {"id": "MATH", "name": "Mathematics", "backendName": "MATH", "qs": 30, "time": "40 Min", "marks": 30},
                {"id": "REASONING", "name": "Reasoning", "backendName": "REASONING", "qs": 30, "time": "30 Min", "marks": 30},
                {"id": "GK", "name": "General Awareness", "backendName": "GK", "qs": 40, "time": "20 Min", "marks": 40},
            ],
            "cbt2": [
                {"id": "MATH", "name": "Mathematics", "backendName": "MATH", "qs": 35, "time": "30 Min", "marks": 35},
                {"id": "REASONING", "name": "Reasoning", "backendName": "REASONING", "qs": 35, "time": "30 Min", "marks": 35},
                {"id": "GK", "name": "General Awareness", "backendName": "GK", "qs": 50, "time": "30 Min", "marks": 50},
            ],
        },
    },
    {
        "id": "rrb-section-controller",
        "title": "RRB SECTION CONTROLLER",
        "pageTitle": "RRB Section Controller Mocks",
        "subtitle": "Section Controller",
        "icon": "tram",
        "badge": "",
        "multi_tier": False,
        "sections": {
            "cbt1": [
                {"id": "math", "name": "Mathematics", "backendName": "MATH", "qs": 60, "time": "72 Min", "marks": 60},
                {"id": "reasoning", "name": "Reasoning", "backendName": "REASONING", "qs": 25, "time": "30 Min", "marks": 25},
                {"id": "english", "name": "English", "backendName": "ENGLISH", "qs": 15, "time": "18 Min", "marks": 15},
            ],
        },
    },
    {
        "id": "group-d",
        "title": "RRB Group D",
        "pageTitle": "RRB Group D Mocks",
        "subtitle": "Level 1 Post",
        "icon": "users",
        "badge": "",
        "multi_tier": False,
        "sections": {
            "tier1": [
                {"id": "SCIENCE", "name": "Science", "backendName": "SCIENCE", "qs": 25, "time": "20 Min", "marks": 25},
                {"id": "MATH", "name": "Maths", "backendName": "MATH", "qs": 25, "time": "30 Min", "marks": 25},
                {"id": "REASONING", "name": "Reasoning", "backendName": "REASONING", "qs": 30, "time": "25 Min", "marks": 30},
                {"id": "GK", "name": "General Awareness", "backendName": "GK", "qs": 20, "time": "15 Min", "marks": 20},
            ],
        },
    },
    {
        "id": "alp",
        "title": "RRB ALP",
        "pageTitle": "RRB ALP Mocks",
        "subtitle": "Assistant Loco Pilot",
        "icon": "gauge",
        "badge": "",
        "multi_tier": True,
        "sections": {
            "cbt1": [
                {"id": "MATH", "name": "Mathematics", "backendName": "MATH", "qs": 20, "time": "16 Min", "marks": 20},
                {"id": "REASONING", "name": "Reasoning", "backendName": "REASONING", "qs": 25, "time": "20 Min", "marks": 25},
                {"id": "GK", "name": "General Awareness & Science", "backendName": "GK", "qs": 30, "time": "24 Min", "marks": 30},
            ],
        },
    },
    {
        "id": "rrb-je",
        "title": "RRB JE",
        "pageTitle": "RRB JE Mocks",
        "subtitle": "Junior Engineer",
        "icon": "gauge",
        "badge": "New",
        "multi_tier": False,
        "sections": {
            "cbt1": [
                {"id": "MATH", "name": "Mathematics", "backendName": "MATH", "qs": 30, "time": "27 Min", "marks": 30},
                {"id": "REASONING", "name": "Reasoning", "backendName": "REASONING", "qs": 25, "time": "22 Min", "marks": 25},
                {"id": "GK", "name": "General Awareness", "backendName": "GK", "qs": 15, "time": "14 Min", "marks": 15},
                {"id": "SCIENCE", "name": "General Science", "backendName": "SCIENCE", "qs": 30, "time": "27 Min", "marks": 30},
            ],
        },
    },
    {
        "id": "rrb-technician-gr1",
        "title": "RRB TECHNICIAN GRADE I",
        "pageTitle": "RRB Technician Grade I Mocks",
        "subtitle": "Technician Grade I Signal",
        "icon": "gauge",
        "badge": "New",
        "multi_tier": False,
        "sections": {
            "tier1": [
                {"id": "gk", "name": "General Knowledge", "backendName": "GK", "qs": 10, "time": "9 Min", "marks": 10},
                {"id": "reasoning", "name": "Reasoning", "backendName": "REASONING", "qs": 15, "time": "13 Min", "marks": 15},
                {"id": "math", "name": "Mathematics", "backendName": "MATH", "qs": 20, "time": "18 Min", "marks": 20},
            ],
        },
    },
    {
        "id": "rrb-technician-gr3",
        "title": "RRB TECHNICIAN GRADE III",
        "pageTitle": "RRB Technician Grade III Mocks",
        "subtitle": "Technician Grade III",
        "icon": "gauge",
        "badge": "New",
        "multi_tier": False,
        "sections": {
            "tier1": [
                {"id": "math", "name": "Mathematics", "backendName": "MATH", "qs": 25, "time": "23 Min", "marks": 25},
                {"id": "reasoning", "name": "Reasoning", "backendName": "REASONING", "qs": 25, "time": "22 Min", "marks": 25},
                {"id": "science", "name": "Science", "backendName": "SCIENCE", "qs": 40, "time": "36 Min", "marks": 40},
                {"id": "gk", "name": "General Knowledge", "backendName": "GK", "qs": 10, "time": "9 Min", "marks": 10},
            ],
        },
    },
]


def build_railway_artifacts(rrb_dir: Path, out_dir: Path) -> tuple[dict[str, bytes], dict[str, bytes]]:
    public_files: dict[str, bytes] = {}
    private_files: dict[str, bytes] = {}
    qbank_all: dict[str, dict] = {}

    def put_pub(rel: str, data: object) -> None:
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        public_files[rel] = raw

    def put_priv(rel: str, data: object) -> None:
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        private_files[rel] = raw

    # Update boards.json so Home Screen displays updated railway examCount = 13
    boards_path = STUDYPLANNER_ROOT / "b2-seed" / "public" / "catalog" / "v2" / "boards.json"
    if boards_path.is_file():
        b_doc = json.loads(boards_path.read_text(encoding="utf-8"))
        for b in b_doc.get("boards", []):
            if b.get("id") == "railway":
                b["examCount"] = 13
        put_pub("catalog/v2/boards.json", b_doc)

    # ── 1. Railway Board Index (catalog/v2/railway.json) ───────────────────
    railway_board = {
        "board": "railway",
        "title": "RAILWAY EXAMS",
        "subtitle": "NTPC, Group D, ALP, JE, Technician, RPF...",
        "items": [
            {"id": "rrb-sub", "title": "CHAPTER WISE PYQ", "subtitle": "All Exams Together", "icon": "book-open", "badge": "New", "src": "rrb-sub-data.json"},
            {"id": "ntpcg", "title": "RRB NTPC GRADUATE LEVEL", "subtitle": "Non-Technical Popular Categories", "icon": "train-front", "badge": "", "src": "ntpcg-data.json"},
            {"id": "ntpc-ug", "title": "RRB NTPC UG", "subtitle": "Non-Technical Popular Categories", "icon": "tram", "badge": "", "src": "ntpc-ug-data.json"},
            {"id": "rrb-section-controller", "title": "RRB SECTION CONTROLLER", "subtitle": "Section Controller", "icon": "tram", "badge": "", "src": "rrb-section-controller-data.json"},
            {"id": "group-d", "title": "RRB Group D", "subtitle": "Level 1 Post", "icon": "users", "badge": "", "src": "group-d-data.json"},
            {"id": "alp", "title": "RRB ALP", "subtitle": "Assistant Loco Pilot", "icon": "gauge", "badge": "", "src": "alp-data.json"},
            {"id": "rrb-je", "title": "RRB JE", "subtitle": "Junior Engineer", "icon": "gauge", "badge": "New", "src": "rrb-je-data.json"},
            {"id": "rrb-technician-gr1", "title": "RRB TECHNICIAN GRADE I", "subtitle": "Technician Grade I Signal", "icon": "gauge", "badge": "New", "src": "rrb-technician-gr1-data.json"},
            {"id": "rrb-technician-gr3", "title": "RRB TECHNICIAN GRADE III", "subtitle": "Technician Grade III", "icon": "gauge", "badge": "New", "src": "rrb-technician-gr3-data.json"},
            {"id": "rrb-gc-maths", "title": "RRB MATHS CHAPTER BANK", "subtitle": "21 Maths Chapters · 1,082 Questions", "icon": "calculator", "badge": "New", "src": "rrb-gc-maths-data.json"},
            {"id": "rrb-station-master", "title": "RRB STATION MASTER", "subtitle": "Station Master", "icon": "train-front", "badge": "Soon", "comingSoon": True},
            {"id": "rpf-constable", "title": "RPF CONSTABLE", "subtitle": "Railway Protection Force Constable", "icon": "shield-check", "badge": "Soon", "comingSoon": True},
            {"id": "rpf-si", "title": "RPF SI", "subtitle": "Railway Protection Force Sub Inspector", "icon": "shield-star", "badge": "Soon", "comingSoon": True},
        ],
    }
    put_pub("catalog/v2/railway.json", railway_board)

    # ── 2. Load Chapter-wise (data-chapter-*.js) + GC Maths ────────────────
    chapter_quizzes: list[dict] = []
    for fn in ("data-chapter-math.js", "data-chapter-reasoning.js", "data-chapter-gk.js", "data-chapter-sci.js", "data-chapter-comp.js"):
        fp = rrb_dir / fn
        if not fp.is_file():
            continue
        data = ssc_mod.load_js_assignment(fp)
        for qid, raw_q in (data.get("qbank") or {}).items():
            qbank_all[qid] = ssc_mod.convert_question(raw_q)
        for qz in data.get("quizzes") or []:
            chapter_quizzes.append(qz)

    gc_quizzes: list[dict] = []
    gc_path = rrb_dir / "data-rrb-gc-maths.js"
    if gc_path.is_file():
        gc_img_map: dict[str, object] = {}
        dec = json.JSONDecoder()
        for img_fp in sorted((rrb_dir / "chunks" / "rrb-gc-math").glob("img_*.js")):
            txt = img_fp.read_text(encoding="utf-8")
            idx = txt.find("{", txt.find("Object.assign"))
            if idx >= 0:
                obj, _ = dec.raw_decode(txt, idx)
                if isinstance(obj, dict):
                    gc_img_map.update(obj)

        gc_data = ssc_mod.load_js_assignment(gc_path)
        for qid, raw_q in (gc_data.get("qbank") or {}).items():
            if qid not in qbank_all:
                conv = ssc_mod.convert_question(raw_q, default_subject="Math")
                num_key = str(qid).replace("RRBGC_", "")
                if num_key in gc_img_map and not conv.get("question_image"):
                    conv["question_image"] = gc_img_map[num_key]
                qbank_all[qid] = conv
        for ch in gc_data.get("chapters") or []:
            parts = []
            for s in ch.get("sets") or []:
                qids = [str(x) for x in (s.get("qids") or []) if x in qbank_all]
                if qids:
                    parts.append({"p": f"PART-{len(parts) + 1}", "qids": qids})
            if not parts:
                continue
            ch_title = str(ch.get("n") or ch.get("id") or "Maths Chapter")
            gc_quizzes.append(
                {
                    "id": f"RRB-GC-{ssc_mod.slugify(ch_title).upper()}",
                    "t": f"RRB Maths · {ch_title}",
                    "sb": "Math",
                    "y": "2025",
                    "c": ch_title,
                    "st": ch_title,
                    "ty": "free",
                    "src": "rrb-gc-maths",
                    "parts": parts,
                }
            )

    # ── 3. Load Exam-wise Railway shifts (math, reasoning, english, gk/sci) ──
    snap = json.loads((rrb_dir / "catalog-snapshot.json").read_text(encoding="utf-8"))
    snap_mocks = (snap.get("rrb") or {}).get("mocks") or {}

    examwise_mocks: dict[str, dict] = {}

    def ingest_arr(arr: list[dict], forced_sec: str | None = None) -> None:
        for entry in arr:
            mid = str(entry.get("z") or "").strip()
            if not mid:
                continue
            sm = snap_mocks.get(mid) or {}
            eid = str(entry.get("eid") or sm.get("eid") or "ntpcg").lower()
            tier = str(entry.get("tr") or sm.get("tier") or "cbt1").lower()
            year = str(sm.get("year") or entry.get("y") or "2025")
            slot = examwise_mocks.setdefault(
                mid,
                {
                    "eid": eid,
                    "examTitle": entry.get("e") or eid.upper(),
                    "tier": tier,
                    "year": year,
                    "id": mid,
                    "title": entry.get("t") or sm.get("title") or mid.replace("-", " "),
                    "type": "free" if str(entry.get("ty", "free")).lower() == "free" else "paid",
                    "sections": {},
                },
            )
            for raw_q in entry.get("qs") or []:
                qid = str(raw_q.get("qid") or "")
                if not qid:
                    continue
                if forced_sec:
                    sec_name = forced_sec
                else:
                    sb = str(raw_q.get("sb") or "").lower()
                    sec_name = "SCIENCE" if "sci" in sb else "GK"
                if qid not in qbank_all:
                    qbank_all[qid] = ssc_mod.convert_question(raw_q, default_subject=sec_name)
                slot["sections"].setdefault(sec_name, []).append(qid)

    for fn, sname in (
        ("data-examwise-reasoning.js", "REASONING"),
        ("data-examwise-math.js", "MATH"),
        ("data-examwise-english.js", "ENGLISH"),
    ):
        fp = rrb_dir / fn
        if fp.is_file():
            ingest_arr(ssc_mod.load_js_assignment(fp), sname)

    for gk_chunk in sorted((rrb_dir / "chunks" / "examwise" / "rrb").glob("*/*.js")):
        ingest_arr(ssc_mod.load_js_assignment(gk_chunk), None)

    # ── 4. Shard QBank clustered by quiz order (~500 Qs/pack) ───────────────
    all_topic_quizzes = chapter_quizzes + gc_quizzes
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

    shard_size = 500
    qid_to_pack: dict[str, str] = {}
    for idx in range(0, len(ordered_qids), shard_size):
        pack_num = (idx // shard_size) + 1
        pack_key = f"packs/rrb-qb-{pack_num:03d}.json"
        chunk_dict: dict[str, dict] = {}
        for qid in ordered_qids[idx : idx + shard_size]:
            qid_to_pack[qid] = pack_key
            chunk_dict[qid] = qbank_all[qid]
        put_priv(pack_key, chunk_dict)

    # ── 5. Write Private Test Manifests (+1 / -0.33 Railway marking) ────────
    section_order = ["MATH", "REASONING", "SCIENCE", "GK", "ENGLISH"]
    for mid, m in examwise_mocks.items():
        secs_obj: dict[str, dict] = {}
        pack_set: set[str] = set()
        total_qs = 0
        total_secs = 0

        ordered = [s for s in section_order if s in m["sections"]] + [s for s in m["sections"] if s not in section_order]
        for sname in ordered:
            qids = m["sections"][sname]
            if not qids:
                continue
            sec_dur = max(60, round(len(qids) * 0.9) * 60)
            secs_obj[sname] = {
                "time_seconds": sec_dur,
                "questions": [[f"{sname}-{i+1}", qid] for i, qid in enumerate(qids)],
            }
            for qid in qids:
                pack_set.add(qid_to_pack[qid])
            total_qs += len(qids)
            total_secs += sec_dur

        # Standard Railway durations: 90 min (5400s) for 100 Qs, 120 min (7200s) for Section Controller, 60 min (3600s) for 75-Q ALP CBT1
        if m["eid"] == "rrb-section-controller":
            duration = 7200
        elif m["eid"] == "alp" and total_qs <= 80:
            duration = 3600
        elif total_qs >= 90:
            duration = 5400
        else:
            duration = total_secs

        manifest = {
            "meta": {
                "id": mid,
                "title": m["title"],
                "attemptsKey": m["eid"],
                "type": "free",
                "catalogType": m["type"],
                "duration_seconds": duration,
                "total_questions": total_qs,
                "correct_score": 1,
                "negative_score": 0.33,
                "section_order": ordered,
            },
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
        ak = "rrb-gc-maths" if qz.get("src") == "rrb-gc-maths" else "rrb-sub"

        for part in qz.get("parts") or []:
            pname = str(part.get("p") or "PART-1")
            qids = [str(x) for x in (part.get("qids") or []) if x in qbank_all]
            if not qids:
                continue
            ordered_parts.append(pname)
            sec_dur = max(60, round(len(qids) * 0.9) * 60)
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
                "attemptsKey": ak,
                "type": "free",
                "catalogType": "free" if str(qz.get("ty", "free")).lower() == "free" else "paid",
                "duration_seconds": secs_obj[ordered_parts[0]]["time_seconds"],
                "total_questions": total_qs,
                "correct_score": 1,
                "negative_score": 0.33,
                "section_order": ordered_parts,
            },
            "pack_keys": sorted(pack_set),
            "sections": secs_obj,
        }
        put_priv(f"tests/{qid_test}.json", manifest)

    # ── 6. Build Exam Catalog Docs matching mockmatrixhub.in hierarchy ──────
    by_exam: dict[str, dict[str, dict[str, list[dict]]]] = {}
    for mid, m in examwise_mocks.items():
        by_exam.setdefault(m["eid"], {}).setdefault(m["tier"], {}).setdefault(m["year"], []).append(m)

    for cfg_ex in RAILWAY_EXAMS:
        eid = cfg_ex["id"]
        tiers_map = by_exam.get(eid, {})
        tier_nodes = []
        for tier in sorted(tiers_map.keys(), key=ssc_mod.tier_sort_key):
            years_map = tiers_map[tier]
            sec_cfg = cfg_ex["sections"].get(tier, [])
            year_nodes = []
            for yr in sorted(years_map.keys(), reverse=True):
                items_list = []
                for m in years_map[yr]:
                    q_count = sum(len(v) for v in m["sections"].values())
                    if eid == "rrb-section-controller":
                        dur_min = 120
                    elif eid == "alp" and q_count <= 80:
                        dur_min = 60
                    elif q_count >= 90:
                        dur_min = 90
                    else:
                        dur_min = max(15, round(q_count * 0.9))
                    items_list.append(
                        {
                            "id": m["id"],
                            "title": m["title"],
                            "type": m["type"],
                            "releaseDate": "",
                            "qs": q_count,
                            "time": f"{dur_min} Min",
                            "marks": q_count,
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
                f"CBT {'I' if tier == 'cbt1' else 'II'}"
                if tier in ("cbt1", "cbt2")
                else f"Tier {'I' if tier == 'tier1' else 'II'}"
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

        if cfg_ex["multi_tier"] or len(tier_nodes) > 1:
            pyq_node = {
                "id": "pyq-mock",
                "title": "PYQ MOCK",
                "view": "cards",
                "unit": "tiers",
                "children": tier_nodes,
            }
        else:
            # Single-tier Railway exam: PYQ MOCK goes straight to Year chips (MMH style!)
            first_tier = tier_nodes[0] if tier_nodes else {"config": {}, "children": []}
            pyq_node = {
                "id": "pyq-mock",
                "title": "PYQ MOCK",
                "view": "chips",
                "unit": "years",
                "config": first_tier.get("config", {}),
                "children": first_tier.get("children", []),
            }

        exam_doc = {
            "pkg": "rrb",
            "attemptsKey": eid,
            "view": "cards",
            "unit": "categories",
            "title": cfg_ex["title"],
            "pageTitle": cfg_ex["pageTitle"],
            "children": [pyq_node],
        }
        put_pub(f"catalog/v2/{eid}-data.json", exam_doc)

    # ── 7. Build Chapter-Wise PYQ (rrb-sub) + GC Maths Catalog ──────────────
    subj_meta = [
        ("Math", "math", "Math"),
        ("Reasoning", "reasoning", "Reasoning"),
        ("GK", "gk", "GK"),
        ("Science", "science", "Science"),
        ("Computer", "computer", "Computer"),
    ]

    def build_rrb_subjects(qsubset: list[dict]) -> list[dict]:
        by_sb: dict[str, list[dict]] = {}
        for qz in qsubset:
            by_sb.setdefault(str(qz.get("sb") or "GK"), []).append(qz)
        out_subs = []
        for sb_raw, sb_id, sb_title in subj_meta:
            qlist = by_sb.get(sb_raw, [])
            if not qlist:
                continue
            has_nested = any((q.get("c") or "") != (q.get("st") or q.get("c") or "") for q in qlist)
            ch_nodes = []
            if has_nested:
                by_cat: dict[str, list[dict]] = {}
                for qz in qlist:
                    by_cat.setdefault(str(qz.get("c") or "General"), []).append(qz)
                for cat_title, cat_qs in by_cat.items():
                    sub_nodes = []
                    for qz in cat_qs:
                        pcounts = [len(p.get("qids") or []) for p in (qz.get("parts") or []) if p.get("qids")]
                        if not pcounts:
                            continue
                        st = str(qz.get("st") or qz.get("c") or qz.get("t"))
                        sub_nodes.append(
                            {
                                "id": ssc_mod.slugify(st),
                                "title": st,
                                "items": {
                                    "id": qz["id"],
                                    "title": qz["t"],
                                    "parts": pcounts,
                                    "type": "free" if str(qz.get("ty", "free")).lower() == "free" else "paid",
                                },
                            }
                        )
                    if sub_nodes:
                        ch_nodes.append(
                            {
                                "id": ssc_mod.slugify(cat_title),
                                "title": cat_title,
                                "view": "chips",
                                "children": sub_nodes,
                            }
                        )
            else:
                for qz in qlist:
                    pcounts = [len(p.get("qids") or []) for p in (qz.get("parts") or []) if p.get("qids")]
                    if not pcounts:
                        continue
                    ct = str(qz.get("c") or qz.get("st") or qz.get("t"))
                    ch_nodes.append(
                        {
                            "id": ssc_mod.slugify(ct),
                            "title": ct.upper() if sb_raw in ("Math", "Reasoning") else ct,
                            "items": {
                                "id": qz["id"],
                                "title": qz["t"],
                                "parts": pcounts,
                                "type": "free" if str(qz.get("ty", "free")).lower() == "free" else "paid",
                            },
                        }
                    )
            out_subs.append(
                {
                    "id": sb_id,
                    "title": sb_title,
                    "view": "chips",
                    "unit": "topics",
                    "children": ch_nodes,
                }
            )
        return out_subs

    rrb_sub_by_yr: dict[str, list[dict]] = {}
    for qz in chapter_quizzes:
        rrb_sub_by_yr.setdefault(str(qz.get("y") or "2025"), []).append(qz)

    rrb_yr_nodes = []
    for yr in sorted(rrb_sub_by_yr.keys(), reverse=True):
        f_name = f"rrb-sub-{yr}.json"
        put_pub(
            f"catalog/v2/{f_name}",
            {
                "pkg": "rrb",
                "view": "cards",
                "unit": "subjects",
                "config": {
                    "partQs": 25,
                    "marksPerQ": 1,
                    "timePerQ": 0.9,
                    "mergeLast": True,
                    "mergeThreshold": 15,
                    "partSuffixId": "-part-",
                    "partSuffixLink": "&section=PART-",
                    "partSuffixTitle": " PART-",
                    "full_link": "test.html",
                    "subject_link": "test.html",
                },
                "children": build_rrb_subjects(rrb_sub_by_yr[yr]),
            },
        )
        rrb_yr_nodes.append({"id": yr, "title": yr, "src": f_name, "meta": "Explore subjects"})

    put_pub(
        "catalog/v2/rrb-sub-data.json",
        {
            "pkg": "rrb",
            "attemptsKey": "rrb-sub",
            "view": "cards",
            "unit": "years",
            "title": "CHAPTER WISE PYQ",
            "pageTitle": "Railway Chapter Wise PYQ",
            "introSub": "Pick an exam year to begin",
            "config": {"full_link": "test.html", "subject_link": "test.html"},
            "children": rrb_yr_nodes,
        },
    )

    gc_subs = build_rrb_subjects(gc_quizzes)
    put_pub(
        "catalog/v2/rrb-gc-maths-data.json",
        {
            "pkg": "rrb",
            "attemptsKey": "rrb-gc-maths",
            "view": "chips",
            "unit": "topics",
            "title": "RRB MATHS CHAPTER BANK",
            "pageTitle": "RRB Maths Chapter Bank",
            "config": {"partQs": 25, "marksPerQ": 1, "timePerQ": 0.9, "full_link": "test.html", "subject_link": "test.html"},
            "children": gc_subs[0]["children"] if gc_subs else [],
        },
    )

    # Write local preview copies into BOTH b2-seed/public AND apps/web/src/data/v2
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
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--workers", type=int, default=10)
    args = parser.parse_args()

    print(f"Reading Railway datasets from: {args.rrb_dir}", flush=True)
    t0 = time.time()
    public_files, private_files = build_railway_artifacts(args.rrb_dir, STUDYPLANNER_ROOT / "b2-seed")
    pub_kb = sum(len(b) for b in public_files.values()) / 1024
    priv_mb = sum(len(b) for b in private_files.values()) / (1024 * 1024)
    print(
        f"Built in {time.time()-t0:.1f}s -> public: {len(public_files)} files ({pub_kb:.1f} KB), "
        f"private: {len(private_files)} files ({priv_mb:.2f} MB)",
        flush=True,
    )

    if args.dry_run:
        print("Dry run complete (--dry-run); skipping B2 upload.")
        return

    key_id = os.environ["B2_KEY_ID"].replace("\\n", "").strip()
    app_key = os.environ["B2_APPLICATION_KEY"].replace("\\n", "").strip()
    pub_bucket = os.environ.get("B2_PUBLIC_BUCKET", "studyplanner-public-29f43ac").strip()
    priv_bucket = os.environ.get("B2_PRIVATE_BUCKET", "studyplanner-private-29f43ac").strip()

    uploader = ssc_mod.B2NativeUploader(key_id, app_key)
    existing_pub = uploader.list_files(pub_bucket, "catalog/v2/")
    existing_priv = {
        **uploader.list_files(priv_bucket, "packs/rrb-"),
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

    for rel, raw in private_files.items():
        sha1 = hashlib.sha1(raw).hexdigest()
        if existing_priv.get(rel, ("", ""))[1] == sha1:
            skipped += 1
        else:
            jobs.append((priv_bucket, rel, raw))

    print(f"Uploading {len(jobs)} Railway files (skipped {skipped} unchanged) with {args.workers} threads...", flush=True)
    up0 = time.time()
    done = 0
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = [pool.submit(uploader.upload, bkt, key, raw) for bkt, key, raw in jobs]
        for fut in as_completed(futs):
            fut.result()
            done += 1
            if done % 150 == 0 or done == len(jobs):
                print(f"  Uploaded {done}/{len(jobs)} ({time.time()-up0:.1f}s)", flush=True)

    print("Backblaze B2 Railway migration complete.", flush=True)


if __name__ == "__main__":
    main()
