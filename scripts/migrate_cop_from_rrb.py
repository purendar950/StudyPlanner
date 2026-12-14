"""Migrate UP Police Computer Operator (COP) catalog & Question Bank v4 packs from ../rrb-mock-practice into Backblaze B2.

Follows mockmatrixhub.in exact v2 hierarchy:
  - boards.json: adds board 'cop' (COMPUTER OPERATOR)
  - cop.json: 'upp-cop' (Full 160-Q Official Papers) + 'cop-section' (84 Official Computer Sections & Chapter PYPs)
  - private bucket: packs/cop-qb-XXX.json + tests/*.json manifests (5 official papers + 84 Computer section/chapter tests)
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import os
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import migrate_ssc_from_rrb as ssc_mod

STUDYPLANNER_ROOT = ssc_mod.STUDYPLANNER_ROOT
DEFAULT_RRB_DIR = ssc_mod.DEFAULT_RRB_DIR


def load_js_json(path: Path):
    txt = path.read_text(encoding="utf-8")
    idx = txt.find("{")
    aidx = txt.find("[")
    start = idx if (idx != -1 and (aidx == -1 or idx < aidx)) else aidx
    return json.loads(txt[start:].rstrip().rstrip(";"))


def norm_cop_sec(raw_sb: str) -> str:
    s = (raw_sb or "").strip().upper()
    if s in ("GK", "GA", "GS", "GENERAL AWARENESS", "GENERAL KNOWLEDGE"):
        return "GK"
    if s in ("MATH", "MATHS", "QUANT", "QUANTITATIVE APTITUDE"):
        return "MATH"
    if s in ("REASONING", "GI", "GENERAL INTELLIGENCE"):
        return "REASONING"
    if "COMP" in s:
        return "COMPUTER"
    return s or "COMPUTER"


SECTION_DEFS = {
    "GK": {"id": "GK", "name": "General Knowledge", "backendName": "GK"},
    "MATH": {"id": "MATH", "name": "Maths", "backendName": "MATH"},
    "REASONING": {"id": "REASONING", "name": "Reasoning", "backendName": "REASONING"},
    "COMPUTER": {"id": "COMPUTER", "name": "Computer", "backendName": "COMPUTER"},
}


def main():
    ap = argparse.ArgumentParser(description="Migrate Computer Operator data from rrb-mock-practice to B2 & v2 JSON")
    ap.add_argument("--rrb-dir", type=Path, default=DEFAULT_RRB_DIR)
    ap.add_argument("--env-file", type=Path, default=None)
    ap.add_argument("--workers", type=int, default=16)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    v2_dir = STUDYPLANNER_ROOT / "apps" / "web" / "src" / "data" / "v2"
    cop_path = args.rrb_dir / "data-board-cop.js"
    chap_path = args.rrb_dir / "data-board-cop-chapter.js"

    full_papers = load_js_json(cop_path)
    chap_data = load_js_json(chap_path)

    print(f"Loaded {len(full_papers)} official papers from {cop_path.name}")
    print(f"Loaded {len(chap_data['quizzes'])} chapter/sectional quizzes & {len(chap_data['qbank'])} Qs from {chap_path.name}")

    qbank_all: dict[str, dict] = {}
    ordered_qids: list[str] = []

    def add_q(qid: str, raw_q: dict, fallback_sb: str, fallback_tp: str) -> str:
        if qid not in qbank_all:
            qbank_all[qid] = ssc_mod.convert_question(raw_q, fallback_sb, fallback_tp)
            ordered_qids.append(qid)
        return qid

    # Pre-index full paper questions
    paper_records = []
    for p in full_papers:
        mid = str(p.get("z") or "").strip()
        if not mid:
            continue
        sec_map: dict[str, list[list[str]]] = {}
        sec_counts: dict[str, int] = {}
        for i, raw_q in enumerate(p.get("qs") or [], 1):
            qid = str(raw_q.get("qid") or f"{mid}-{i:03d}")
            sec = norm_cop_sec(raw_q.get("sb") or raw_q.get("sc") or "Computer")
            add_q(qid, raw_q, sec, str(raw_q.get("tp") or p.get("e") or "Computer Operator"))
            sec_map.setdefault(sec, []).append([f"q{i}", qid])
            sec_counts[sec] = sec_counts.get(sec, 0) + 1
        paper_records.append((p, mid, sec_map, sec_counts))

    # Index chapter & sectional questions
    raw_chap_qb = chap_data.get("qbank") or {}
    chap_quizzes = chap_data.get("quizzes") or []
    for qz in chap_quizzes:
        tp = str(qz.get("c") or "Computer")
        sb = norm_cop_sec(qz.get("sb") or "Computer")
        for part in qz.get("parts") or []:
            for qid in part.get("qids") or []:
                if qid in raw_chap_qb:
                    add_q(qid, raw_chap_qb[qid], sb, str(raw_chap_qb[qid].get("tp") or tp))
        for qid in qz.get("qids") or []:
            if qid in raw_chap_qb:
                add_q(qid, raw_chap_qb[qid], sb, str(raw_chap_qb[qid].get("tp") or tp))

    # Shard QBank into packs/cop-qb-XXX.json (500 Qs per pack)
    shard_size = 500
    qid_to_pack: dict[str, str] = {}
    private_files: dict[str, bytes] = {}
    for idx in range(0, len(ordered_qids), shard_size):
        pack_num = (idx // shard_size) + 1
        pack_key = f"packs/cop-qb-{pack_num:03d}.json"
        chunk = {}
        for qid in ordered_qids[idx : idx + shard_size]:
            qid_to_pack[qid] = pack_key
            chunk[qid] = qbank_all[qid]
        private_files[pack_key] = json.dumps(chunk, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    # Build Private Manifests for 5 Official Papers & Catalog nodes
    by_year: dict[str, list[tuple[dict, str, dict, dict]]] = {}
    sec_order_master = ["GK", "MATH", "REASONING", "COMPUTER"]

    for p, mid, sec_map, sec_counts in paper_records:
        ordered_secs = [s for s in sec_order_master if s in sec_map]
        for s in sec_map:
            if s not in ordered_secs:
                ordered_secs.append(s)

        pack_set = sorted({qid_to_pack[qid] for pairs in sec_map.values() for _, qid in pairs})
        manifest = {
            "meta": {
                "id": mid,
                "title": p.get("t") or mid,
                "attemptsKey": "upp-cop",
                "type": "free",
                "duration_seconds": 7200,
                "correct_score": 1.25,
                "negative_score": 0,
                "section_order": ordered_secs,
            },
            "pack_keys": pack_set,
            "sections": {s: sec_map[s] for s in ordered_secs},
        }
        private_files[f"tests/{mid}.json"] = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        yr = str(p.get("y") or "Other")
        by_year.setdefault(yr, []).append((p, mid, sec_map, sec_counts))

    # Build upp-cop-data.json matching MMH v2 year chips + sectional config per year
    year_nodes = []
    for yr in sorted(by_year.keys(), key=ssc_mod.year_sort_key):
        items = []
        rep_counts: dict[str, int] = {}
        for p, mid, _, sec_counts in by_year[yr]:
            tot_q = sum(sec_counts.values())
            for sk, cnt in sec_counts.items():
                if cnt > rep_counts.get(sk, 0):
                    rep_counts[sk] = cnt
            items.append({
                "id": mid,
                "title": p.get("t") or mid,
                "type": "free",
                "releaseDate": "",
                "qs": tot_q,
                "time": "120 Min",
                "marks": round(tot_q * 1.25, 2),
            })

        year_secs = []
        for sk in sec_order_master:
            if sk in rep_counts:
                cnt = rep_counts[sk]
                base_def = SECTION_DEFS[sk]
                year_secs.append({
                    **base_def,
                    "qs": cnt,
                    "time": f"{max(10, round(cnt * 0.75))} Min",
                    "marks": round(cnt * 1.25, 2),
                })

        year_nodes.append({
            "id": yr,
            "title": yr,
            "config": {"sections": year_secs},
            "lists": {
                "full_mocks": {
                    "label": "Full Official Papers",
                    "kind": "full",
                    "items": items,
                }
            },
        })

    upp_cop_doc = {
        "attemptsKey": "upp-cop",
        "view": "chips",
        "unit": "years",
        "title": "UP POLICE COMPUTER OPERATOR",
        "pageTitle": "UP Police Computer Operator Official Papers",
        "children": year_nodes,
    }

    # Build Private Manifests & v2 catalog for 84 Computer Section / Chapter PYPs
    official_sec_by_year: dict[str, list[dict]] = {}
    chapter_pyp_by_topic: dict[str, list[dict]] = {}

    for qz in chap_quizzes:
        qid_test = str(qz.get("id") or "").strip()
        if not qid_test:
            continue
        qids: list[str] = []
        for part in qz.get("parts") or []:
            qids.extend(part.get("qids") or [])
        qids.extend(qz.get("qids") or [])
        qids = [x for x in qids if x in qbank_all]
        if not qids:
            continue

        pairs = [[f"q{i}", x] for i, x in enumerate(qids, 1)]
        pack_set = sorted({qid_to_pack[x] for x in qids})
        tot_q = len(qids)
        dur_mins = max(5, round(tot_q * 0.75))
        manifest = {
            "meta": {
                "id": qid_test,
                "title": qz.get("t") or qid_test,
                "attemptsKey": "cop-section",
                "type": "free",
                "duration_seconds": dur_mins * 60,
                "correct_score": 1.25,
                "negative_score": 0,
                "section_order": ["COMPUTER"],
            },
            "pack_keys": pack_set,
            "sections": {"COMPUTER": pairs},
        }
        private_files[f"tests/{qid_test}.json"] = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

        item_meta = {
            "id": qid_test,
            "title": qz.get("t") or qid_test,
            "type": "free",
            "releaseDate": "",
            "qs": tot_q,
            "time": f"{dur_mins} Min",
            "marks": round(tot_q * 1.25, 2),
        }

        cat = str(qz.get("c") or "Computer")
        yr = str(qz.get("y") or "PYP")
        if cat == "Computer Section":
            official_sec_by_year.setdefault(yr, []).append(item_meta)
        else:
            chapter_pyp_by_topic.setdefault(cat, []).append(item_meta)

    off_children = []
    for yr in sorted(official_sec_by_year.keys(), key=ssc_mod.year_sort_key):
        items = official_sec_by_year[yr]
        off_children.append({
            "id": f"sec-{yr}",
            "title": yr,
            "lists": {
                "subject_tests": {
                    "label": "Computer Section Sets",
                    "kind": "subject",
                    "items": items,
                }
            },
        })

    chap_children = []
    for topic in sorted(chapter_pyp_by_topic.keys(), key=lambda t: (-len(chapter_pyp_by_topic[t]), t)):
        items = chapter_pyp_by_topic[topic]
        chap_children.append({
            "id": ssc_mod.slugify(topic),
            "title": topic,
            "lists": {
                "subject_tests": {
                    "label": topic,
                    "kind": "subject",
                    "items": items,
                }
            },
        })

    cop_section_doc = {
        "attemptsKey": "cop-section",
        "view": "cards",
        "unit": "categories",
        "title": "COMPUTER SECTION & CHAPTER PYQs",
        "pageTitle": "Computer Operator · 80-Q Sectionals & Chapter PYPs",
        "children": [
            {
                "id": "official-sections",
                "title": "OFFICIAL COMPUTER SECTION TESTS",
                "subtitle": f"{sum(len(v) for v in official_sec_by_year.values())} Sets (2013–2025 Papers)",
                "icon": "computer",
                "badge": "80 Q",
                "view": "chips",
                "unit": "years",
                "children": off_children,
            },
            {
                "id": "chapter-pyp",
                "title": "CHAPTER-WISE COMPUTER PYPs",
                "subtitle": f"{sum(len(v) for v in chapter_pyp_by_topic.values())} Sets across {len(chap_children)} Chapters",
                "icon": "layers",
                "badge": "New",
                "view": "chips",
                "unit": "topics",
                "children": chap_children,
            },
        ],
    }

    cop_board_doc = {
        "board": "cop",
        "title": "COMPUTER OPERATOR",
        "subtitle": "UP Police · Full 160-Q Official Papers & Computer Sectionals",
        "items": [
            {
                "id": "upp-cop",
                "title": "UP POLICE COMPUTER OPERATOR",
                "subtitle": f"{len(paper_records)} Official 160-Q Papers (2013–2025) · Full & Sectional",
                "icon": "laptop",
                "badge": "New",
                "src": "upp-cop-data.json",
            },
            {
                "id": "cop-section",
                "title": "COMPUTER SECTION & CHAPTER PYQs",
                "subtitle": f"{len(chap_quizzes)} Computer Sets · {len(raw_chap_qb):,} Qs (Official + Chapter PYPs)",
                "icon": "computer",
                "badge": "84 SETS",
                "src": "cop-section-data.json",
            },
        ],
    }

    boards_path = v2_dir / "boards.json"
    boards_doc = json.loads(boards_path.read_text(encoding="utf-8"))
    boards_list = [b for b in boards_doc.get("boards", []) if b.get("id") != "cop"]
    cop_entry = {
        "id": "cop",
        "title": "COMPUTER OPERATOR",
        "subtitle": "UP Police · Full 160-Q Papers & 84 Computer Sets",
        "logo": "",
        "icon": "laptop",
        "badge": "New",
        "comingSoon": False,
        "examCount": 2,
    }
    state_idx = next((i for i, b in enumerate(boards_list) if b.get("id") == "state"), len(boards_list))
    boards_list.insert(state_idx, cop_entry)
    boards_doc["boards"] = boards_list

    public_json_map = {
        "boards.json": boards_doc,
        "cop.json": cop_board_doc,
        "upp-cop-data.json": upp_cop_doc,
        "cop-section-data.json": cop_section_doc,
    }

    public_files: dict[str, bytes] = {}
    for fname, data in public_json_map.items():
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        (v2_dir / fname).write_bytes(raw)
        public_files[f"catalog/v2/{fname}"] = raw

    print(
        f"Prepared {len(public_files)} public v2 JSONs and {len(private_files)} private B2 files "
        f"({len(qbank_all)} unique Qs across {len(ordered_qids)} items)."
    )

    if args.dry_run:
        print("Dry run complete.")
        return

    env = ssc_mod.load_env_file(args.env_file) if args.env_file else dict(os.environ)
    key_id = env["B2_KEY_ID"].replace("\\n", "").strip()
    app_key = env["B2_APPLICATION_KEY"].replace("\\n", "").strip()
    pub_bucket = env.get("B2_PUBLIC_BUCKET", "studyplanner-public-29f43ac").replace("\\n", "").strip()
    priv_bucket = env.get("B2_PRIVATE_BUCKET", "studyplanner-private-29f43ac").replace("\\n", "").strip()

    uploader = ssc_mod.B2NativeUploader(key_id, app_key)
    existing_pub = uploader.list_files(pub_bucket, "catalog/v2/")
    existing_priv = {
        **uploader.list_files(priv_bucket, "packs/cop-"),
        **uploader.list_files(priv_bucket, "tests/UPPCO-"),
        **uploader.list_files(priv_bucket, "tests/COP-"),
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

    print(f"Uploading {len(jobs)} files (skipped {skipped} unchanged) with {args.workers} threads...", flush=True)
    up0 = time.time()
    done = 0
    if jobs:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = [pool.submit(uploader.upload, bkt, key, raw) for bkt, key, raw in jobs]
            for fut in as_completed(futs):
                fut.result()
                done += 1
                if done % 25 == 0 or done == len(jobs):
                    print(f"  Uploaded {done}/{len(jobs)} ({time.time() - up0:.1f}s)", flush=True)

    print("Backblaze B2 Computer Operator migration complete.", flush=True)


if __name__ == "__main__":
    main()
