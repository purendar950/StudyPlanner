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

# Which years of the Testbook Railway General Science bank
# (data-rrb-chapter-sci-testbook.js) to import. Empty set = none.
# Only 2022 is wanted: 2024 and 2025 come from the native RRB Science bank.
TESTBOOK_SCIENCE_YEARS: set[str] = {"2022", "2018"}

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


# Keyword rules that fold a Testbook sub-topic into the native RRB Science topic
# names used by 2024/2025 (ordered: first match wins).
_TOPIC_RULES: dict[str, list[tuple[tuple[str, ...], str]]] = {
    "Physics": [
        (("geomorph", "oceanograph", "economic", "geography"), "Miscellaneous"),
        (("unit", "dimensional", "physical quantit", "measuring instrument"), "Units and Measurements"),
        (("current", "electric", "resistor", "ohm", "resistance", "ammeter", "voltmeter", "emf", "generator"), "Electricity"),
        (("magnet", "ampere", "gauss", "induced"), "Magnetic Effect of Electric Current"),
        (("force", "newton", "momentum", "motion", "displacement", "vector"), "Force and Laws of Motion"),
        (("gravit", "weightless", "work", "energy"), "Gravitation and Work Done"),
        (("heat", "thermal", "fourier"), "Heat and Thermodynamics"),
        (("pressure", "fluid", "surface tension"), "Pressure and Fluids"),
        (("optic", "mirror", "refract", "reflect", "polariz"), "Reflection and Refraction"),
        (("sound", "wave"), "Sound"),
        (("photoelectric", "semiconductor", "diode", "quantum", "nuclear"), "Modern Physics and Energy Sources"),
        (("miscellaneous", "lab knowledge", "laws and principles"), "Miscellaneous"),
    ],
    "Chemistry": [
        (("acid", "base", "salt"), "Acid, Base and Salt"),
        (("periodic", "classification of element", "periodicity"), "Periodic Table"),
        (("bond", "molecular structure"), "Atoms, Molecules and Mole Concept"),
        (("mole", "chemical formula", "basic concept"), "Atoms, Molecules and Mole Concept"),
        (("atom", "structure", "nucleus", "spectra"), "Atom and Its Structure"),
        (("carbon", "hydrocarbon", "organic", "carbohydrate"), "Carbon and Its Compounds"),
        (("reaction", "equilibrium", "redox", "electrochem", "coordination"), "Chemical Reactions"),
        (("metal", "ores"), "Metals and Non-Metals"),
        (("solution", "colloid", "surface chem"), "Mixtures, Solutions and Colloids"),
        (("state of matter", "real gas"), "States of Matter"),
        (("miscellaneous", "general knowledge", "everyday life", "common name", "important compound", "chemical test", "lab knowledge", "radioactiv"), "Miscellaneous"),
    ],
    "Biology": [
        (("cell",), "Cell"),
        (("circulatory", "excretory"), "Circulatory System and Excretory System"),
        (("digestive", "respiration"), "Digestion and Respiration"),
        (("disease", "immune"), "Diseases"),
        (("genetic", "evolution", "mendel"), "Heredity and Evolution"),
        (("hormone", "gland", "plant growth"), "Hormones, Enzymes and Plant Movement"),
        (("human reproduction", "reproduction in organism"), "Human Reproduction and Reproductive Health"),
        (("reproduction",), "Reproduction"),
        (("photosynthesis", "transport in plant"), "Photosynthesis"),
        (("tissue",), "Plant Tissue and Animal Tissue"),
        (("botany", "zoology", "classification", "flower", "kingdom", "reproduction in plant"), "Plant and Animal Kingdom"),
        (("nutrient", "biomolecule"), "Nutrients"),
        (("miscellaneous", "invention", "scientific development", "everyday life", "human body", "lab knowledge"), "Miscellaneous"),
    ],
    "Environment": [
        (("biogeochem",), "Biogeochemical Cycles"),
        (("convention", "conservation effort"), "Environmental Conventions"),
        (("national park", "national environmental"), "National Parks"),
        (("pollution", "waste", "environment problem", "environmental chem", "renewable"), "Pollution and Waste Management"),
        (("biodiversity", "wildlife"), "Wildlife Conservation and Movements"),
        (("ecology & environment", "ecosystem", "environment"), "Ecosystem"),
        (("miscellaneous", "climatology", "water source"), "Miscellaneous"),
    ],
}


# Display order matching mockmatrixhub.in (chapters, then topics per chapter).
_CHAPTER_ORDER = ["Physics", "Chemistry", "Biology", "Environment", "Miscellaneous", "Computer"]
_TOPIC_ORDER: dict[str, list[str]] = {
    "Physics": ["ALL MIXED", "Units and Measurements", "Motion", "Force and Laws of Motion",
                "Gravitation and Work Done", "Pressure and Fluids", "Heat and Thermodynamics",
                "Sound", "Reflection and Refraction", "Human Eye and Vision",
                "Magnetic Effect of Electric Current", "Electricity", "Nuclear Technology",
                "Modern Physics and Energy Sources", "Miscellaneous"],
    "Chemistry": ["ALL MIXED", "Periodic Table", "Atom and Its Structure", "Atoms, Molecules and Mole Concept",
                  "Acid, Base and Salt", "Chemical Reactions", "Metals and Non-Metals",
                  "Carbon and Its Compounds", "States of Matter", "Mixtures, Solutions and Colloids", "Miscellaneous"],
    "Biology": ["ALL MIXED", "Cell", "Plant Tissue and Animal Tissue", "Plant and Animal Kingdom",
                "Photosynthesis", "Digestion and Respiration", "Circulatory System and Excretory System",
                "Nervous System", "Skeletal and Muscular System", "Human Reproduction and Reproductive Health",
                "Hormones, Enzymes and Plant Movement", "Nutrients", "Diseases", "Heredity and Evolution",
                "Improvement in Food Resources", "Reproduction", "Miscellaneous"],
    "Environment": ["ALL MIXED", "Basics of Environmental Sciences", "Ecosystem", "Biogeochemical Cycles",
                    "Pollution and Waste Management", "Environmental Conventions", "National Parks",
                    "Wildlife Conservation and Movements", "Miscellaneous"],
}


def _chapter_pos(title: str) -> tuple[int, int]:
    try:
        return (0, _CHAPTER_ORDER.index(title))
    except ValueError:
        return (1, 0)


def _topic_pos(chapter: str, title: str) -> tuple[int, int]:
    order = _TOPIC_ORDER.get(chapter)
    if not order:
        return (0, 0) if str(title).upper() == "ALL MIXED" else (1, 0)
    try:
        return (0, order.index(title))
    except ValueError:
        return (1, 0)


def map_to_native_topic(chapter: str, name: str, native_topics: set[str]) -> str:
    """Fold a Testbook sub-topic into a native RRB Science topic name."""
    n = (name or "").strip()
    if not n:
        return "ALL MIXED"
    # Same role as mockmatrixhub.in: ALL MIXED is the bucket for questions from
    # mixed papers, so unclassified "Miscellaneous" goes there, not to a topic.
    if n.lower() == "miscellaneous" and "ALL MIXED" in native_topics:
        return "ALL MIXED"
    for t in native_topics:
        if t.lower() == n.lower():
            return t
    low = n.lower()
    for keys, target in _TOPIC_RULES.get(chapter, []):
        if any(k in low for k in keys):
            if target in native_topics:
                return target
            break
    # similarity fallback on shared words
    words = {w for w in re.split(r"[^a-z0-9]+", low) if len(w) > 2}
    best, best_score = "", 0
    for t in native_topics:
        tw = {w for w in re.split(r"[^a-z0-9]+", t.lower()) if len(w) > 2}
        score = len(words & tw)
        if score > best_score:
            best, best_score = t, score
    return best if best_score else "ALL MIXED"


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

    # ── 1. Railway Board Index (catalog/v2/railway.json) ───────────────────
    railway_board = {
        "board": "railway",
        "title": "RAILWAY EXAMS",
        "subtitle": "NTPC, Group D, ALP, JE, Technician, RPF...",
        "items": [
            {"id": "rrb-sub", "title": "CHAPTER WISE PYQ", "subtitle": "All Exams Together · 2018–2026", "icon": "book-open", "badge": "New", "src": "rrb-sub-data.json"},
            {"id": "rrb-sub-top", "title": "RRB TOP QUESTIONS", "subtitle": "All RRB Exams Top Questions", "icon": "star", "badge": "New", "src": "rrb-sub-top-data.json", "paidOnly": True},
            *([{"id": "rrb-sci-chapter", "title": "RRB SCIENCE PYQ BANK", "subtitle": "Physics, Chemistry, Biology · 11,862 PYQs (2018–2026)", "icon": "atom", "badge": "New", "src": "rrb-sci-chapter-data.json"}]
              if TESTBOOK_SCIENCE_YEARS else []),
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
    boards_path = STUDYPLANNER_ROOT / "b2-seed" / "public" / "catalog" / "v2" / "boards.json"
    if boards_path.is_file():
        b_doc = json.loads(boards_path.read_text(encoding="utf-8"))
        for b in b_doc.get("boards", []):
            if b.get("id") == "railway":
                b["examCount"] = len(railway_board["items"])
        put_pub("catalog/v2/boards.json", b_doc)

    # ── 2. Load Chapter-wise (data-chapter-*.js) + GC Maths + Testbook Science ──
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

    rrb_ex_to_eid = {
        "RRB ALP": "alp",
        "RRB Group D": "group-d",
        "Most Repeated 2025 PYQ (RRB Group D)": "group-d",
        "RRB JE": "rrb-je",
        "RRB Technician Grade 3": "rrb-technician-gr3",
        "RRB NTPC 2025 Difficult PYQs": "ntpcg",
        "PYCT": "pyct",
    }
    native_topics_by_ch: dict[str, set[str]] = {}
    for qz in chapter_quizzes:
        if str(qz.get("sb")) == "Science":
            native_topics_by_ch.setdefault(str(qz.get("c") or ""), set()).add(str(qz.get("st") or ""))

    tb_sci_quizzes: list[dict] = []
    tb_sci_qids: list[str] = []
    tb_sci_qbank: dict[str, dict] = {}
    tb_sci_path = rrb_dir / "data-rrb-chapter-sci-testbook.js" if TESTBOOK_SCIENCE_YEARS else None
    if tb_sci_path and tb_sci_path.is_file():
        tb_sci_data = ssc_mod.load_js_assignment(tb_sci_path)
        kept = [qz for qz in tb_sci_data.get("quizzes") or [] if str(qz.get("y")) in TESTBOOK_SCIENCE_YEARS]
        keep_qids = {str(q) for qz in kept for part in qz.get("parts") or [] for q in part.get("qids") or []}
        tb_sci_data = {"quizzes": kept,
                       "qbank": {k: v for k, v in (tb_sci_data.get("qbank") or {}).items() if k in keep_qids}}
        for qid, raw_q in (tb_sci_data.get("qbank") or {}).items():
            if qid not in qbank_all and qid not in tb_sci_qbank:
                tb_sci_qbank[qid] = ssc_mod.convert_question(raw_q, default_subject="Science")

        grouped_sci: dict[str, list[tuple[int, dict]]] = {}
        for qz in tb_sci_data.get("quizzes") or []:
            raw_id = str(qz.get("id") or "")
            m_part = re.search(r"-P(\d+)$", raw_id)
            pnum = int(m_part.group(1)) if m_part else 1
            base_id = re.sub(r"-P\d+$", "", raw_id)
            grouped_sci.setdefault(base_id, []).append((pnum, qz))

        for base_id, entries in grouped_sci.items():
            entries.sort(key=lambda x: x[0])
            first = entries[0][1]
            merged_parts = []
            for pnum, qz in entries:
                qids = [str(x) for p in (qz.get("parts") or []) for x in (p.get("qids") or [])]
                if qids:
                    merged_parts.append({"p": f"PART-{pnum}", "qids": qids})
                    tb_sci_qids.extend(qids)
            if not merged_parts:
                continue
            clean_title = re.sub(r"\s*·\s*Testbook PYQ\s*\(Part \d+\)\s*$", "", str(first.get("t") or base_id)).strip()
            ex_label = str(first.get("ex") or "")
            # Derive the topic chip from the questions' own topic metadata
            # ("Chapter: Topic - Subtopic") so chapter-wise PYQs stay topic-wise.
            # Split the paper's questions by their own topic metadata so each
            # topic gets its own quiz (like mockmatrixhub.in) instead of one
            # mixed quiz per paper.
            per_topic: dict[str, list[str]] = {}
            for part in merged_parts:
                for qid in part["qids"]:
                    q = tb_sci_qbank.get(qid) or qbank_all.get(qid) or {}
                    tp = str(q.get("topic") or "")
                    rest = tp.split(":", 1)[1] if ":" in tp else tp
                    raw_name = rest.split(" - ")[0].strip() or "ALL MIXED"
                    name = map_to_native_topic(str(first.get("c") or ""), raw_name,
                                               native_topics_by_ch.get(str(first.get("c") or ""), set()))
                    per_topic.setdefault(name, []).append(qid)
            multi = len(per_topic) > 1
            for tname, tqids in per_topic.items():
                tslug = re.sub(r"[^A-Za-z0-9]+", "-", tname).strip("-").upper()
                chunks = [tqids[i:i + 25] for i in range(0, len(tqids), 25)]
                tb_sci_quizzes.append(
                    {
                        "id": f"{base_id}-T-{tslug}" if multi else base_id,
                        "t": clean_title + (f" · {tname}" if multi else ""),
                        "sb": "Science",
                        "y": str(first.get("y") or "2024"),
                        "c": first.get("c") or "Science",
                        "st": tname,
                        "ex": ex_label,
                        "eid": rrb_ex_to_eid.get(ex_label, ssc_mod.slugify(ex_label)),
                        "ty": "free" if str(first.get("ty", "free")).lower() == "free" else "paid",
                        "src": "rrb-sub",
                        "parts": [{"p": f"PART-{i+1}", "qids": ch} for i, ch in enumerate(chunks)],
                    }
                )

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
    all_topic_quizzes = chapter_quizzes + gc_quizzes + tb_sci_quizzes
    ordered_qids: list[str] = []
    seen_qids: set[str] = set()
    for qz in chapter_quizzes + gc_quizzes:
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

    # Shard Testbook Science separately into packs/rrb-sci-qb-XXX.json so packs/rrb-qb-* stay SHA-1 unchanged
    qbank_all.update(tb_sci_qbank)
    ordered_sci_qids: list[str] = []
    seen_sci_qids: set[str] = set()
    for qid in tb_sci_qids:
        if qid in tb_sci_qbank and qid not in seen_sci_qids:
            seen_sci_qids.add(qid)
            ordered_sci_qids.append(qid)
    for qid in sorted(tb_sci_qbank.keys()):
        if qid not in seen_sci_qids:
            seen_sci_qids.add(qid)
            ordered_sci_qids.append(qid)

    for idx in range(0, len(ordered_sci_qids), shard_size):
        pack_num = (idx // shard_size) + 1
        pack_key = f"packs/rrb-sci-qb-{pack_num:03d}.json"
        chunk_dict: dict[str, dict] = {}
        for qid in ordered_sci_qids[idx : idx + shard_size]:
            qid_to_pack[qid] = pack_key
            chunk_dict[qid] = tb_sci_qbank[qid]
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
                # C2 fix: write the REAL paid/free status into `type` (it was
                # previously flattened to "free" with the truth parked in the
                # unused `catalogType`). `catalogType` kept for compatibility.
                "type": m["type"],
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
                "type": "free" if str(qz.get("ty", "free")).lower() == "free" else "paid",  # C2 fix: real status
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

    # ── 7. Build Chapter-Wise PYQ (rrb-sub) + Science Bank + GC Maths ──────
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
                    sub_grouped: dict[str, tuple[str, list[dict]]] = {}
                    for qz in cat_qs:
                        pcounts = [len(p.get("qids") or []) for p in (qz.get("parts") or []) if p.get("qids")]
                        if not pcounts:
                            continue
                        st = str(qz.get("st") or qz.get("c") or qz.get("t"))
                        sk = ssc_mod.slugify(st)
                        ce = {
                            "id": qz["id"],
                            "title": qz["t"],
                            "parts": pcounts,
                            "type": "free" if str(qz.get("ty", "free")).lower() == "free" else "paid",
                        }
                        sub_grouped.setdefault(sk, (st, []))[1].append(ce)
                    sub_nodes = [
                        {"id": sk, "title": stitle, "items": clist[0] if len(clist) == 1 else clist}
                        for sk, (stitle, clist) in sub_grouped.items()
                    ]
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
                topic_grouped: dict[str, tuple[str, list[dict]]] = {}
                for qz in qlist:
                    pcounts = [len(p.get("qids") or []) for p in (qz.get("parts") or []) if p.get("qids")]
                    if not pcounts:
                        continue
                    ct = str(qz.get("c") or qz.get("st") or qz.get("t"))
                    tk = ssc_mod.slugify(ct)
                    display = ct.upper() if sb_raw in ("Math", "Reasoning") else ct
                    ce = {
                        "id": qz["id"],
                        "title": qz["t"],
                        "parts": pcounts,
                        "type": "free" if str(qz.get("ty", "free")).lower() == "free" else "paid",
                    }
                    topic_grouped.setdefault(tk, (display, []))[1].append(ce)
                for tk, (display, clist) in topic_grouped.items():
                    ch_nodes.append(
                        {
                            "id": tk,
                            "title": display,
                            "items": clist[0] if len(clist) == 1 else clist,
                        }
                    )
            ch_nodes.sort(key=lambda n: _chapter_pos(str(n.get("title") or "")))
            for ch_node in ch_nodes:
                if ch_node.get("children"):
                    ch_node["children"].sort(key=lambda n, c=str(ch_node.get("title") or ""): _topic_pos(c, str(n.get("title") or "")))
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

    # Attach Testbook Science Chapter-Wise PYQs directly inside matching Railway exam cards
    tb_sci_by_eid_yr: dict[str, dict[str, list[dict]]] = {}
    for qz in tb_sci_quizzes:
        tb_sci_by_eid_yr.setdefault(qz["eid"], {}).setdefault(str(qz.get("y") or "2024"), []).append(qz)

    native_sci_by_yr: dict[str, list[dict]] = {}
    for qz in chapter_quizzes:
        if str(qz.get("sb")) == "Science":
            native_sci_by_yr.setdefault(str(qz.get("y") or ""), []).append(qz)

    for cfg_ex in RAILWAY_EXAMS:
        eid = cfg_ex["id"]
        yr_map = tb_sci_by_eid_yr.get(eid, {})
        years = sorted({y for y in list(yr_map) + list(native_sci_by_yr) if yr_map.get(y) or native_sci_by_yr.get(y)},
                       key=ssc_mod.year_sort_key)
        if not years:
            continue
        tb_yr_nodes = []
        for yr in years:
            f_name = f"tb-rrb-{eid}-{ssc_mod.slugify(yr)}.json"
            # Merge the native RRB Science quizzes of this year so the page keeps
            # mockmatrixhub.in's full topic-wise chip list (Motion, Cell, ...),
            # not just one topic per imported paper.
            # Native bank first, Testbook papers after: matches mockmatrixhub.in's
            # chip and test ordering (RRB CEN ... before Testbook-sourced papers).
            merged_qlist = native_sci_by_yr.get(str(yr), []) + yr_map.get(yr, [])
            subs = build_rrb_subjects(merged_qlist)
            put_pub(
                f"catalog/v2/{f_name}",
                {
                    "pkg": "rrb",
                    "view": "chips",
                    "unit": "topics",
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
                    "children": [ch for sub in subs for ch in (sub.get("children") or [])],
                },
            )
            tb_yr_nodes.append({"id": ssc_mod.slugify(yr), "title": yr, "src": f_name, "meta": "Physics, Chemistry, Biology & Env Chapters"})

        hub_file = f"tb-rrb-hub-{eid}.json"

        # ── Priority Sets ("MAKE MOCK"): Most Asked / year bands / Mixed / PYCT ──
        def _norm_sig(text: str) -> str:
            t = re.sub(r"<[^>]+>", " ", text or "")
            t = re.sub(r"&[a-z#0-9]+;", " ", t)
            t = re.sub(r"[^a-z0-9]+", " ", t.lower())
            return " ".join(t.split())

        sci_quizzes = [qz for qz in tb_sci_quizzes if qz.get("eid") == eid]
        sci_quizzes += [qz for qz in chapter_quizzes if str(qz.get("sb")) == "Science"]
        order: list[str] = []
        year_of: dict[str, str] = {}
        sig_of: dict[str, str] = {}
        for qz in sci_quizzes:
            y = str(qz.get("y") or "")
            for part in qz.get("parts") or []:
                for qid in part.get("qids") or []:
                    qid = str(qid)
                    if qid not in qbank_all or qid in year_of:
                        continue
                    q = qbank_all[qid]
                    if str(q.get("subject") or "Science") != "Science":
                        continue
                    year_of[qid] = y
                    qtext = (q.get("question") or {}).get("en") if isinstance(q.get("question"), dict) else str(q.get("question") or "")
                    sig_of[qid] = _norm_sig(qtext)
                    order.append(qid)
        groups: dict[str, list[str]] = {}
        for qid in order:
            y = year_of[qid]
            band = ("ALL RRB 2026 PYQ" if y == "2026" else
                    "ALL RRB 2024-25 PYQ" if y in ("2024", "2025") else
                    "ALL RRB 2018-22 PYQ" if y in ("2018", "2019", "2020", "2021", "2022") else
                    "MIXED PYQ")
            groups.setdefault(band, []).append(qid)
        by_sig: dict[str, list[str]] = {}
        for qid in order:
            if sig_of[qid]:
                by_sig.setdefault(sig_of[qid], []).append(qid)
        asked = sorted((ids for ids in by_sig.values() if len(ids) > 1), key=len, reverse=True)
        groups["MOST ASKED PYQs"] = [ids[0] for ids in asked]
        pyct_qids: list[str] = []
        for qz in sci_quizzes:
            if "PYCT" not in str(qz.get("t") or "").upper() and str(qz.get("eid") or "") != "pyct":
                continue
            for part in qz.get("parts") or []:
                pyct_qids += [str(x) for x in part.get("qids") or [] if str(x) in qbank_all]
        groups["PYCT MOCK"] = pyct_qids

        prio_children = []
        for gname in ("MOST ASKED PYQs", "ALL RRB 2024-25 PYQ", "ALL RRB 2026 PYQ",
                      "ALL RRB 2018-22 PYQ", "MIXED PYQ", "PYCT MOCK"):
            qids = groups.get(gname) or []
            if not qids:
                continue
            gid = ssc_mod.slugify(gname)
            sets = []
            for si in range(0, min(len(qids), 75), 25):
                chunk = qids[si:si + 25]
                set_no = si // 25 + 1
                quiz_id = f"PRIO-{eid.upper()}-{gid.upper()}-SET-{set_no}"
                sec_name = "PART-1"
                secs_obj = {sec_name: {
                    "time_seconds": max(60, round(len(chunk) * 0.9) * 60),
                    "questions": [[f"{sec_name}-{i+1}", x] for i, x in enumerate(chunk)],
                }}
                put_priv(f"tests/{quiz_id}.json", {
                    "meta": {
                        "id": quiz_id,
                        "title": f"{gname} · SET {set_no}",
                        "attemptsKey": eid,
                        "type": "free", "catalogType": "free",
                        "duration_seconds": secs_obj[sec_name]["time_seconds"],
                        "total_questions": len(chunk),
                        "correct_score": 1, "negative_score": 0.33,
                        "section_order": [sec_name],
                    },
                    "pack_keys": sorted({qid_to_pack[x] for x in chunk}),
                    "sections": secs_obj,
                })
                sets.append({"id": quiz_id, "title": f"SET {set_no} · {len(chunk)} Qs", "parts": [len(chunk)], "type": "free"})
            prio_children.append({"id": gid, "title": gname, "items": sets})
        if prio_children:
            prio_file = f"tb-rrb-priority-{eid}.json"
            put_pub(
                f"catalog/v2/{prio_file}",
                {
                    "pkg": "rrb",
                    "attemptsKey": eid,
                    "view": "chips",
                    "unit": "sets",
                    "title": f"{cfg_ex['title']} · Priority Sets",
                    "config": {
                        "partQs": 25, "marksPerQ": 1, "timePerQ": 0.9,
                        "full_link": "test.html", "subject_link": "test.html",
                    },
                    "children": prio_children,
                },
            )
            tb_yr_nodes.insert(0, {"id": "priority-sets", "title": "⚡ Priority Sets", "src": prio_file,
                                   "meta": "Most asked · year bands · mixed · PYCT"})

        put_pub(
            f"catalog/v2/{hub_file}",
            {
                "pkg": "rrb",
                "attemptsKey": eid,
                "view": "cards",
                "unit": "years",
                "title": f"{cfg_ex['title']} · General Science Chapter Wise PYQ",
                "intro": "Select Year",
                "introSub": "Physics, Chemistry, Biology & Environment (2018–2026)",
                "children": tb_yr_nodes,
            },
        )
        exam_doc = json.loads(public_files[f"catalog/v2/{eid}-data.json"].decode("utf-8"))
        exam_doc["children"].append(
            {
                "id": "chapter-pyq",
                "title": "CHAPTER WISE PYQ (SCIENCE)",
                "description": "2018–2026 Topic-Wise Physics, Chemistry, Biology & Env Archive",
                "icon": "atom",
                "badge": "New",
                "unit": "years",
                "src": hub_file,
            }
        )
        put_pub(f"catalog/v2/{eid}-data.json", exam_doc)

    # Dedicated Board-Level Science Bank (Year -> Exam -> Chapters, matching Exam-Wise structure)
    tb_sci_by_yr_ex: dict[str, dict[str, list[dict]]] = {}
    for qz in tb_sci_quizzes:
        tb_sci_by_yr_ex.setdefault(str(qz.get("y") or "2024"), {}).setdefault(qz["eid"], []).append(qz)
    sci_exam_titles = {
        "group-d": ("RRB Group D", "Level 1 Post", "users"),
        "alp": ("RRB ALP", "Assistant Loco Pilot", "gauge"),
        "rrb-je": ("RRB JE", "Junior Engineer", "gauge"),
        "rrb-technician-gr3": ("RRB TECHNICIAN GRADE III", "Technician Grade III", "gauge"),
        "ntpcg": ("RRB NTPC", "Difficult Science PYQs", "train-front"),
        "pyct": ("RAILWAY PYCT SETS", "Topic-Wise Practice Archive", "layers"),
    }
    sci_yr_nodes = []
    for yr in sorted(tb_sci_by_yr_ex.keys(), key=ssc_mod.year_sort_key):
        yr_exams = tb_sci_by_yr_ex[yr]
        ex_cards = []
        for ex_id, (ex_title, ex_desc, ex_icon) in sci_exam_titles.items():
            qlist = yr_exams.get(ex_id, [])
            if not qlist:
                continue
            f_name = f"rrb-sci-{ex_id}-{ssc_mod.slugify(yr)}.json"
            subs = build_rrb_subjects(qlist)
            put_pub(
                f"catalog/v2/{f_name}",
                {
                    "pkg": "rrb",
                    "view": "chips",
                    "unit": "topics",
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
                    "children": [ch for sub in subs for ch in (sub.get("children") or [])],
                },
            )
            ex_cards.append(
                {
                    "id": ex_id,
                    "title": ex_title,
                    "description": ex_desc,
                    "icon": ex_icon,
                    "unit": "topics",
                    "src": f_name,
                }
            )
        if ex_cards:
            sci_yr_nodes.append(
                {
                    "id": ssc_mod.slugify(yr),
                    "title": yr,
                    "unit": "exams",
                    "intro": "Select Exam",
                    "introSub": "General Science PYQs of the exam you pick",
                    "children": ex_cards,
                }
            )
    put_pub(
        "catalog/v2/rrb-sci-chapter-data.json",
        {
            "pkg": "rrb",
            "attemptsKey": "rrb-sub",
            "view": "cards",
            "unit": "years",
            "title": "RRB SCIENCE PYQ BANK",
            "pageTitle": "Railway General Science PYQ Bank",
            "introSub": "Pick a year (2018–2026) or PYCT to practice Physics, Chemistry & Biology",
            "config": {"full_link": "test.html", "subject_link": "test.html"},
            "children": sci_yr_nodes,
        },
    )

    # Combined Year-Wise rrb-sub (All Exams Together · 2018–2026 + All)
    rrb_sub_by_yr: dict[str, list[dict]] = {}
    for qz in chapter_quizzes + tb_sci_quizzes:
        rrb_sub_by_yr.setdefault(str(qz.get("y") or "2025"), []).append(qz)

    rrb_yr_nodes = []
    for yr in sorted(rrb_sub_by_yr.keys(), key=ssc_mod.year_sort_key):
        f_name = f"rrb-sub-{ssc_mod.slugify(yr)}.json"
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
        rrb_yr_nodes.append({"id": ssc_mod.slugify(yr), "title": yr, "src": f_name, "meta": "Explore subjects"})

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
