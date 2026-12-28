import asyncio
import hashlib
import hmac
import json
import random
import re
from typing import Any, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.core.b2 import b2_storage
from app.services import material_search
from app.core.static_catalog import public_snapshot, runtime_items
from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.routers.ai import AiChatRequest, ChatMessage, CustomProviderConfig, ai_chat
from app.routers.mistakes import TIME_SINK_SEC, _load_manifest_for_quiz, _ordered_slots
from app.services.attempt_scoring import enforce_quiz_access
from app.services.builder_matcher import (
    RRB_EXAM_IDS,
    clean_html_text,
    detect_return_all,
    detect_topics_in_prompt,
    expand_topic_terms,
    has_term,
    infer_marking_scheme,
    match_question_topic,
    question_has_diagram,
)
from app.services.catalog_policy import _user_has_pkg_access, enforce_effective_quiz_access
from app.services.pyq_index import indexed_papers, inventory, matching_papers
from app.services.question_finder import prepare_search, rank_question
from app.services.quiz_assembler import LANG_FIELDS, STR_FIELDS, _fill_lang
from app.services.quiz_assembler import parse_response_stream

router = APIRouter(prefix="/api/builder", tags=["builder"])

SKIP_CATALOG_FILES = {
    "app-flags.json",
    "boards.json",
    "cop.json",
    "dsssb.json",
    "featured-cards.json",
    "home-config.json",
    "ib.json",
    "railway.json",
    "ssc.json",
    "vocab-data.json",
}

EXAM_CATALOG_LABELS: dict[str, tuple[str, str]] = {
    "cgl": ("SSC CGL", "ssc"),
    "chsl": ("SSC CHSL", "ssc"),
    "mts": ("SSC MTS", "ssc"),
    "cpo": ("SSC CPO", "ssc"),
    "steno": ("SSC Steno", "ssc"),
    "selection-post": ("SSC Phase / Selection Post", "ssc"),
    "gd": ("SSC GD Constable", "ssc"),
    "je": ("SSC JE", "ssc"),
    "delhi-police": ("Delhi Police Constable", "ssc"),
    "dp-head-constable": ("DP Head Constable", "ssc"),
    "challenge-75": ("75 Days Hard Challenge", "ssc"),
    "current-affairs": ("Current Affairs 2026", "ssc"),
    "ssc-sub": ("SSC Chapter-Wise Archive", "ssc"),
    "exam-ssc-sub": ("SSC Exam-Wise Chapters", "ssc"),
    "ntpcg": ("RRB NTPC Graduate", "rrb"),
    "ntpc-ug": ("RRB NTPC UG", "rrb"),
    "group-d": ("RRB Group D", "rrb"),
    "alp": ("RRB ALP", "rrb"),
    "rrb-je": ("RRB JE", "rrb"),
    "rrb-technician-gr1": ("RRB Technician Gr-I", "rrb"),
    "rrb-technician-gr3": ("RRB Technician Gr-III", "rrb"),
    "rrb-section-controller": ("RRB Section Controller", "rrb"),
    "rrb-sub": ("Railway Chapter-Wise Archive", "rrb"),
    "rrb-sub-top": ("RRB Top Questions", "rrb"),
    "rrb-sci-chapter": ("RRB Science PYQ Bank", "rrb"),
    "rrb-gc-maths": ("RRB Maths Chapter Bank", "rrb"),
    "upp-cop": ("UP Police Computer Operator", "cop"),
    "cop-section": ("Computer Section & Chapter PYPs", "cop"),
}

SUBJECT_CANONICAL = [
    "Maths",
    "Reasoning",
    "English",
    "General Awareness",
    "Science",
    "Current Affairs",
    "Computer",
    "Hindi",
]

TOPIC_SYNONYMS: dict[str, list[str]] = {
    "profit and loss": ["profit and loss", "profit & loss", "profite loss", "profit loss", "p&l"],
    "discount": ["discount"],
    "simple interest": ["simple interest", "s.i."],
    "compound interest": ["compound interest", "c.i.", "installment"],
    "si and ci": ["si and ci", "si & ci"],
    "percentage": ["percentage", "percent"],
    "ratio and proportion": ["ratio and proportion", "ratio & proportion"],
    "mixture and alligation": ["mixture and alligation", "mixture", "alligation"],
    "partnership": ["partnership"],
    "average": ["average"],
    "time and work": ["time and work", "time & work", "work and wages"],
    "pipe and cistern": ["pipe and cistern", "pipes"],
    "time speed and distance": ["time speed and distance", "time, speed", "speed and distance", "boat and stream", "boats and streams"],
    "number system": ["number system", "divisibility", "remainder", "unit digit"],
    "lcm and hcf": ["lcm and hcf", "lcm & hcf", "hcf and lcm"],
    "simplification": ["simplification", "approximation", "bodmas", "surds", "indices"],
    "algebra": ["algebra", "polynomial", "quadratic"],
    "trigonometry": ["trigonometry", "trigonometric", "trignometry"],
    "height and distance": ["height and distance", "heights and distances"],
    "geometry": ["geometry", "triangle", "circle", "quadrilateral", "polygon", "line and angle"],
    "mensuration": ["mensuration", "2d", "3d", "area", "volume", "cylinder", "cone", "sphere"],
    "data interpretation": ["data interpretation", "di", "pie chart", "bar graph", "table"],
    "elementary statistics": ["statistics", "mean", "median", "mode"],
    "coding decoding": ["coding", "decoding"],
    "syllogism": ["syllogism", "statement & conclusion"],
    "blood relations": ["blood relation"],
    "direction and distance": ["direction", "distance"],
    "seating arrangement": ["seating", "arrangement", "puzzle"],
    "number series": ["number series", "missing number"],
    "letter series": ["letter series", "alphanumeric series"],
    "analogy": ["analogy", "number analogy", "word analogy", "letter analogy"],
    "odd one out": ["odd one out", "classification"],
    "venn diagrams": ["venn diagram"],
    "dice and cube": ["dice", "cube"],
    "clock and calendar": ["clock", "calendar"],
    "non-verbal": ["non-verbal", "mirror", "water image", "counting figure", "embedded", "paper folding", "figure series", "figure completing"],
    "spotting errors": ["spotting error", "error detection", "common error"],
    "sentence improvement": ["sentence improvement", "phrase replacement"],
    "fill in the blanks": ["fill in the blank", "cloze"],
    "cloze test": ["cloze test", "cloze"],
    "reading comprehension": ["reading comprehension", "comprehension", "passage"],
    "idioms and phrases": ["idioms", "phrases"],
    "one word substitution": ["one word substitution", "ows"],
    "synonyms": ["synonym", "vocab"],
    "antonyms": ["antonym", "vocab"],
    "active passive voice": ["active passive", "voice"],
    "direct indirect narration": ["direct indirect", "narration"],
    "para jumbles": ["para jumble", "pqrs", "sentence rearrangement"],
    "spelling check": ["spelling"],
    "history": ["history", "ancient", "medieval", "modern", "indus valley", "revolt", "mughal", "gandhi"],
    "polity": ["polity", "constitution", "parliament", "fundamental", "dpsp", "president", "amendment", "article"],
    "geography": ["geography", "river", "mountain", "climate", "monsoon", "soil", "universe", "wind"],
    "economics": ["economics", "economy", "banking", "rbi", "budget", "five year plan", "gdp", "tax"],
    "static gk": ["static gk", "art and culture", "folk dance", "festival", "musical instrument", "temple", "book", "award"],
    "current affairs": ["current affairs", "awards", "appointments", "summit", "sports", "scheme"],
    "physics": ["physics", "light", "optics", "electricity", "motion", "gravitation", "sound", "heat", "unit"],
    "chemistry": ["chemistry", "periodic", "acid", "base", "metal", "non-metal", "matter", "reaction", "carbon"],
    "biology": ["biology", "cell", "tissue", "disease", "vitamin", "nutrition", "genetics", "plant", "human body"],
    "environment": ["environment", "ecology", "national park", "biosphere", "pollution"],
    "computer": ["computer", "hardware", "memory", "operating system", "windows", "ms office", "word", "excel", "powerpoint", "internet", "networking", "dbms", "sql", "cyber", "shortcut"],
}


class BlueprintSection(BaseModel):
    name: str = "Mixed Section"
    subject: str = "ALL"
    topics: list[str] = Field(default_factory=list)
    count: int = Field(default=25, ge=1, le=500)


class QuizBlueprint(BaseModel):
    title: str = "Custom AI Practice Mock"
    exams: list[str] = Field(default_factory=list)
    years: list[str] = Field(default_factory=list)
    difficulty: str = "all"  # all | easy | medium | hard
    excludeAttempted: bool = False
    onlyMistakes: bool = False
    onlyWithDiagram: bool = False
    returnAll: bool = False
    resultOffset: int = Field(default=0, ge=0)
    globalSearch: bool = False
    excludedTests: list[str] = Field(default_factory=list)
    shuffle: bool = True
    durationMinutes: int = Field(default=0, ge=0, le=300)
    correctScore: float = 2.0
    negativeScore: float = 0.5
    broadenIfShort: bool = False
    sections: list[BlueprintSection] = Field(default_factory=list)


# Lightweight in-process question metadata index: pack_key -> {quid: (norm_subj, has_diagram, stem_en_l)}
_PACK_META_CACHE: dict[str, dict[str, tuple[str, bool, str]]] = {}
BUILDER_B2_TTL_SEC = 21600


def _builder_hmac_key() -> bytes:
    settings = get_settings()
    raw = (
        settings.supabase_jwt_secret
        or settings.supabase_service_role_key
        or settings.b2_application_key
        or "studyplanner-builder-fallback-secret"
    )
    return hashlib.sha256(f"sp-builder:{raw}".encode("utf-8")).digest()


def _builder_canonical_payload(user_id: str, manifest: dict[str, Any]) -> bytes:
    meta = manifest.get("meta") or {}
    pack_keys = sorted(str(pk) for pk in (manifest.get("pack_keys") or []))
    sections = manifest.get("sections") or {}
    sec_norm: dict[str, list[list[str]]] = {}
    for sn, sv in sorted(sections.items()):
        items = sv if isinstance(sv, list) else (sv or {}).get("questions", [])
        sec_norm[str(sn)] = [[str(p[0]), str(p[1])] for p in items if isinstance(p, (list, tuple)) and len(p) >= 2]
    body = {
        "uid": str(user_id),
        "type": str(meta.get("type") or "free").lower(),
        "pkg": sorted(str(p).lower() for p in (meta.get("pkg") or [])) if isinstance(meta.get("pkg"), list) else str(meta.get("pkg") or "").lower(),
        "sources": manifest.get("sources"),
        "packs": pack_keys,
        "sections": sec_norm,
        "entries": sections,
    }
    if meta.get("_chatNonce"):
        body["chat"] = [meta["_chatNonce"], meta.get("duration_seconds"), meta.get("title")]
    return json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8")


def _sign_builder_manifest(user_id: str, manifest: dict[str, Any]) -> str:
    return hmac.new(_builder_hmac_key(), _builder_canonical_payload(user_id, manifest), hashlib.sha256).hexdigest()


def _verify_builder_manifest(user_id: str, manifest: dict[str, Any]) -> bool:
    meta = manifest.get("meta") or {}
    sig = str(meta.get("_builder_sig") or "").strip()
    if not sig:
        return False
    expected = _sign_builder_manifest(user_id, manifest)
    return hmac.compare_digest(sig, expected)


class ParsePromptReq(BaseModel):
    prompt: str = Field(..., min_length=2, max_length=800)
    provider: CustomProviderConfig | None = None


def _norm_subject(raw: str | None, fallback: str = "") -> str:
    s = f"{raw or ''} {fallback or ''}".lower()
    if any(
        k in s
        for k in (
            "math",
            "quant",
            "arith",
            "algebra",
            "geom",
            "trig",
            "mensur",
            "profit",
            "discount",
            "percent",
            "ratio",
            "interest",
            "simplif",
            "average",
            "number system",
            "lcm",
            "hcf",
            "partnership",
            "mixture",
            "alligation",
            "pipe",
            "height",
            "time and work",
            "time speed",
            "data interpretation",
            "statistics",
        )
    ):
        return "Maths"
    if any(k in s for k in ("reason", "intelligence", "syllog", "coding", "analogy", "puzzle", "non-verbal", "blood relation", "seating", "venn", "dice", "clock", "series", "odd one")):
        return "Reasoning"
    if any(k in s for k in ("english", "vocab", "cloze", "grammar", "idiom", "synonym", "antonym", "narration", "voice", "one word", "spotting", "comprehension", "para jumble", "spelling", "fill in")):
        return "English"
    if any(k in s for k in ("current", "ca-")):
        return "Current Affairs"
    if any(k in s for k in ("comp", "cop", "dbms", "sql", "windows", "office", "network", "internet")):
        return "Computer"
    if any(k in s for k in ("sci", "phys", "chem", "bio", "env")):
        return "Science"
    if any(k in s for k in ("hindi",)):
        return "Hindi"
    if any(k in s for k in ("gk", "gs", "ga", "general awareness", "general knowledge", "polity", "history", "geog", "econ", "static")):
        return "General Awareness"
    return (raw or fallback or "General").strip()


def _infer_exam_from_filename(fname: str, ak: str, pkg: str) -> str:
    base = fname.replace(".json", "").lower()
    if base.startswith("rrb-sub-top-"):
        return "rrb-sub-top"
    if ak and ak.lower() not in ("default", "ssc-sub", "ssc-sub-top", "rrb-sub"):
        return ak.lower()
    if base.endswith("-data"):
        cand = base[:-5]
        if cand in EXAM_CATALOG_LABELS:
            return cand
    for prefix in ("tb-rrb-", "rrb-sci-", "ssc-sub-", "tb-"):
        if base.startswith(prefix):
            rest = base[len(prefix):]
            if rest.startswith("hub-"):
                rest = rest[4:]
            # Strip trailing -YYYY or -all
            rest = re.sub(r"-(\d{4}|all)$", "", rest)
            if rest in EXAM_CATALOG_LABELS:
                return rest
    if "upp-cop" in base:
        return "upp-cop"
    if "cop-section" in base:
        return "cop-section"
    return (ak or pkg or "ssc-sub").lower()


def _extract_year_from_units(units: list[tuple[str, str, str]], fname: str, title: str, tid: str) -> str:
    for unit_type, uid, utitle in units:
        if unit_type == "years":
            m = re.search(r"(20\d{2}|all)", f"{uid} {utitle}", re.I)
            if m:
                return m.group(1).lower()
    for src in (fname, title, tid):
        m = re.search(r"\b(201\d|202\d)\b", src)
        if m:
            return m.group(1)
    # 2-digit shorthand like SSC-SUB-26-CGL or NTPCG-25-
    m2 = re.search(r"-(1[5-9]|2[0-9])-", tid)
    if m2:
        return f"20{m2.group(1)}"
    return "all"


def _walk_catalog_entries(node: Any, meta: dict[str, Any], out: list[dict[str, Any]]) -> None:
    if not isinstance(node, dict):
        return
    units: list[tuple[str, str, str]] = meta.get("units") or []

    def emit(raw_item: dict[str, Any], kind: str) -> None:
        tid = str(raw_item.get("id") or "").strip()
        if not tid:
            return
        title = str(raw_item.get("title") or tid).strip()
        is_paid = str(raw_item.get("type") or "free").lower() == "paid"
        parts = raw_item.get("parts")
        if isinstance(parts, list) and parts:
            qs_cnt = sum(
                int(part.get("qs") or 0) if isinstance(part, dict) else int(part)
                for part in parts if isinstance(part, (dict, int, float))
            )
        else:
            qs_cnt = int(raw_item.get("qs") or 25)

        subj = ""
        topic = ""
        tier = ""
        for utype, uid, utitle in units:
            if utype in ("subjects", "subject"):
                subj = utitle or uid
            elif utype in ("topics", "topic"):
                topic = utitle or uid
            elif utype in ("tiers", "tier"):
                tier = uid

        if not topic and "chapter" in kind:
            topic = title
        if not topic and "·" in title:
            topic = title.split("·", 1)[1].strip()
        if not topic and meta["file"].startswith(("tb-", "ssc-sub", "rrb-sub", "rrb-sci", "cop-section", "current-affairs")):
            topic = title

        yr = _extract_year_from_units(units, meta["file"], title, tid)
        exam = meta["exam"]
        # Infer specific exam from id inside aggregated files (ssc-sub-2026 / tb-rrb-*)
        up = f"-{tid.upper()}-"
        if exam in ("ssc", "ssc-sub", "exam-ssc-sub", "rrb", "rrb-sub", "rrb-sci-chapter", "rrb-gc-maths"):
            for eid in ("selection-post", "delhi-police", "dp-head-constable", "cgl", "chsl", "mts", "cpo", "steno", "gd", "je"):
                if f"-{eid.upper()}-" in up:
                    exam = eid
                    break
            else:
                for eid in ("ntpcg", "ntpc-ug", "group-d", "alp", "rrb-je", "rrb-technician-gr1", "rrb-technician-gr3", "rrb-section-controller"):
                    if f"-{eid.upper()}-" in up:
                        exam = eid
                        break

        norm_subj = "English" if exam == "atoz-v" else _norm_subject(subj or topic or title, meta["file"])
        out.append(
            {
                "test_id": tid,
                "title": title,
                "pkg": meta["pkg"] or "ssc",
                "exam": exam,
                "tier": tier,
                "year": yr,
                "subject": norm_subj,
                "topic": topic.strip(),
                "topic_l": topic.strip().lower(),
                "kind": kind,
                "is_paid": is_paid,
                "qs": qs_cnt,
            }
        )

    lists = node.get("lists")
    if isinstance(lists, dict):
        for lkey, lval in lists.items():
            if not isinstance(lval, dict):
                continue
            lk = str(lval.get("kind") or lkey or "full").lower()
            kind = "full" if "full" in lk else ("chapter" if "chapter" in lk or "subject" in lk else lk)
            for it in lval.get("items") or []:
                if isinstance(it, dict):
                    emit(it, kind)

    items = node.get("items")
    if isinstance(items, dict) and items.get("id"):
        emit(items, "chapter")
    elif isinstance(items, list):
        for it in items:
            if isinstance(it, dict):
                emit(it, "subject")

    for ch in node.get("children") or []:
        if isinstance(ch, dict):
            next_meta = {
                **meta,
                "units": [*units, (str(node.get("unit") or ""), str(ch.get("id") or ""), str(ch.get("title") or ""))],
            }
            _walk_catalog_entries(ch, next_meta, out)


def build_catalog_index(docs: dict[str, Any]) -> list[dict[str, Any]]:
    keys = sorted(k for k in docs if k.startswith("catalog/v2/"))
    target_keys = [
        k for k in keys
        if k.endswith(".json") and k.split("/")[-1] not in SKIP_CATALOG_FILES and "-hub-" not in k
    ]
    if not target_keys:
        return []

    def load_one(k: str) -> list[dict[str, Any]]:
        doc = docs[k]
        if not isinstance(doc, dict):
            return []
        fname = k.split("/")[-1]
        pkg = str(doc.get("pkg") or "").lower()
        ak = str(doc.get("attemptsKey") or "").lower()
        if not pkg:
            if fname.startswith(("rrb", "tb-rrb", "ntpc", "alp", "group")):
                pkg = "rrb"
            elif "cop" in fname:
                pkg = "cop"
            else:
                pkg = "ssc"
        exam = _infer_exam_from_filename(fname, ak, pkg)
        rows: list[dict[str, Any]] = []
        _walk_catalog_entries(doc, {"file": fname, "pkg": pkg, "ak": ak, "exam": exam, "units": []}, rows)
        return rows

    nested = [load_one(k) for k in target_keys]
    seen: dict[str, dict[str, Any]] = {}
    generic_exams = {"ssc", "rrb", "ssc-sub", "exam-ssc-sub", "rrb-sub"}
    for batch in nested:
        for row in batch:
            tid = row["test_id"]
            prev = seen.get(tid)
            if not prev:
                seen[tid] = row
                continue
            row_better = (
                (row["kind"] == "chapter" and prev["kind"] != "chapter")
                or (row["exam"] not in generic_exams and prev["exam"] in generic_exams)
                or (bool(row["topic"]) and not prev["topic"])
                or (row["year"] != "all" and prev["year"] == "all")
            )
            row_worse = (prev["year"] != "all" and row["year"] == "all") or (prev["exam"] not in generic_exams and row["exam"] in generic_exams)
            if row_better and not row_worse:
                seen[tid] = row
    return list(seen.values())


async def _get_catalog_index() -> list[dict[str, Any]]:
    base = public_snapshot()["builder"]
    if not get_settings().supabase_service_role_key:
        return base
    try:
        rows = await runtime_items()
    except Exception:
        if get_settings().catalog_overlay:
            raise HTTPException(503, "Live catalog unavailable") from None
        return base
    if not rows:
        return base
    merged = {r["test_id"]: r for r in base}
    for r in rows:
        item = dict(r.get("entry") or {})
        item.update(id=r["id"], type=r.get("quiz_type") or item.get("type"))
        fresh = []
        _walk_catalog_entries({"lists": {"runtime": {"kind": r.get("kind"), "items": [item]}}},
                              {"file": str(r.get("src_file") or ""), "pkg": r.get("pkg"),
                               "exam": r.get("exam") or r.get("board"), "units": []}, fresh)
        if fresh:
            merged[r["id"]] = fresh[0]
    return list(merged.values())


def _user_has_entry_access(entry: dict[str, Any], user: AuthUser) -> bool:
    # The final per-section check still applies the release date and official pass policy.
    pkg = str(entry.get("pkg") or "").lower()
    return not entry.get("is_paid") or _user_has_pkg_access([pkg] if pkg else [], user)


def _expand_topic_terms(topics: list[str]) -> tuple[list[str], list[str]]:
    return expand_topic_terms(topics)


def _deterministic_parse_prompt(prompt: str) -> QuizBlueprint:
    p = prompt.strip()
    pl = p.lower()

    # 1. Detect exams (check specific NTPC Grad / UG before generic NTPC)
    exams: list[str] = []
    has_ntpc_grad = any(k in pl for k in ("ntpc graduate", "ntpcg", "ntpc grad"))
    has_ntpc_ug = any(k in pl for k in ("ntpc ug", "ntpc undergraduate"))
    exam_patterns: list[tuple[list[str], list[str]]] = [
        (["cgl"], ["cgl"]),
        (["chsl"], ["chsl"]),
        (["mts"], ["mts"]),
        (["cpo"], ["cpo"]),
        (["steno", "stenographer"], ["steno"]),
        (["selection post", "phase"], ["selection-post"]),
        (["ssc gd", "gd constable", " gd "], ["gd"]),
        (["ssc je"], ["je"]),
        (["head constable", "awo", "tpo"], ["dp-head-constable"]),
        (["delhi police"], ["delhi-police"]),
        (["75 day", "75-day", "hard challenge"], ["challenge-75"]),
        (["group d", "group-d"], ["group-d"]),
        (["alp", "loco pilot"], ["alp"]),
        (["rrb je"], ["rrb-je"]),
        (["technician gr 1", "grade 1", "grade i"], ["rrb-technician-gr1"]),
        (["technician", "tech gr 3"], ["rrb-technician-gr3"]),
        (["section controller"], ["rrb-section-controller"]),
        (["computer operator", "upp cop", "up police computer"], ["upp-cop", "cop-section"]),
    ]
    if has_ntpc_grad:
        exams.append("ntpcg")
    if has_ntpc_ug:
        exams.append("ntpc-ug")
    if not has_ntpc_grad and not has_ntpc_ug and "ntpc" in pl:
        exams.extend(["ntpcg", "ntpc-ug"])

    for kws, eids in exam_patterns:
        if any(kw in f" {pl} " if kw.strip() != kw else kw in pl for kw in kws):
            for eid in eids:
                if eid not in exams:
                    exams.append(eid)

    if not exams:
        if "railway" in pl or "rrb" in pl:
            exams = ["ntpcg", "ntpc-ug", "group-d", "alp", "rrb-je", "rrb-technician-gr1", "rrb-technician-gr3", "rrb-section-controller"]
        elif "ssc" in pl:
            exams = ["cgl", "chsl", "mts"]

    # 2. Detect years (single, ranges 2024-2026 / 2024 to 2026 / latest)
    years: list[str] = []
    rng = re.search(r"(201\d|202\d)\s*(?:-|to|–)\s*(201\d|202\d)", pl)
    if rng:
        y1, y2 = int(rng.group(1)), int(rng.group(2))
        lo, hi = min(y1, y2), max(y1, y2)
        years = [str(y) for y in range(hi, lo - 1, -1) if 2015 <= y <= 2027]
    else:
        found_yrs = re.findall(r"\b(201\d|202\d)\b", pl)
        years = sorted(set(found_yrs), reverse=True)
    if not years and any(w in pl for w in ("latest", "recent", "new")):
        years = ["2026", "2025"]

    # 3. Difficulty & personal history / diagram flags
    difficulty = "all"
    if any(w in pl for w in ("hard", "tough", "difficult", "tricky")):
        difficulty = "hard"
    elif "medium" in pl or "moderate" in pl:
        difficulty = "medium"
    elif "easy" in pl or "basic" in pl:
        difficulty = "easy"

    only_mistakes = any(w in pl for w in ("mistake", "wrong", "weak", "error log", "time sink"))
    exclude_attempted = any(w in pl for w in ("unattempted", "fresh", "new question", "never attempted", "not attempted"))
    only_with_diagram = any(
        w in pl
        for w in ("with diagram", "with image", "with figure", "with picture", "diagram only", "image only", "chart image")
    )

    # 4. Global count & "ALL matching" detection
    m_cnt = re.search(r"\b(\d{1,3})\s*(?:q|qs|ques|question|questions|mcqs|mcq)\b", pl)
    has_explicit_count = False
    if m_cnt:
        global_cnt = int(m_cnt.group(1))
        has_explicit_count = True
    else:
        pl_no_min = re.sub(r"\b\d{1,3}\s*(?:min|mins|minute|minutes)\b", " ", pl)
        nums = [int(x) for x in re.findall(r"\b(\d{1,3})\b", pl_no_min) if 5 <= int(x) <= 500]
        if nums:
            global_cnt = nums[0]
            has_explicit_count = True
        else:
            global_cnt = 25

    return_all = detect_return_all(pl, has_explicit_count)
    global_cnt = 500 if return_all else max(5, min(500, global_cnt))

    # 5. Duration
    m_dur = re.search(r"\b(\d{1,3})\s*(?:min|mins|minute|minutes)\b", pl)
    dur_mins = int(m_dur.group(1)) if m_dur else 0

    # 6. Strict word-boundary topic detection (fixes "di" matching discount/distance/coordinate!)
    detected_topic_keys = detect_topics_in_prompt(pl)
    matched_topics: list[tuple[str, str]] = [(canon, _norm_subject(canon)) for canon in detected_topic_keys]

    # 7. Detect explicit sections / subjects
    is_full_mock = any(w in pl for w in ("full mock", "full paper", "tier 1", "tier-1", "tier 2", "cbt 1", "cbt-1"))
    sections: list[BlueprintSection] = []

    if is_full_mock and not matched_topics:
        return_all = False
        if any(e in exams for e in ("ntpcg", "ntpc-ug", "group-d", "alp")):
            sections = [
                BlueprintSection(name="General Awareness", subject="General Awareness", count=40),
                BlueprintSection(name="Maths", subject="Maths", count=30),
                BlueprintSection(name="Reasoning", subject="Reasoning", count=30),
            ]
        elif "upp-cop" in exams:
            sections = [
                BlueprintSection(name="General Knowledge", subject="General Awareness", count=40),
                BlueprintSection(name="Reasoning", subject="Reasoning", count=40),
                BlueprintSection(name="Maths & Mental Ability", subject="Maths", count=40),
                BlueprintSection(name="Computer", subject="Computer", count=40),
            ]
        else:
            sections = [
                BlueprintSection(name="Reasoning", subject="Reasoning", count=25),
                BlueprintSection(name="General Awareness", subject="General Awareness", count=25),
                BlueprintSection(name="Maths", subject="Maths", count=25),
                BlueprintSection(name="English", subject="English", count=25),
            ]
    elif matched_topics:
        by_subj: dict[str, list[str]] = {}
        for tp, sb in matched_topics:
            by_subj.setdefault(sb, []).append(tp)
        per_sec = 500 if return_all else max(5, round(global_cnt / len(by_subj)))
        for sb, tps in by_subj.items():
            label = " + ".join(t.title() for t in tps[:2]) if len(by_subj) == 1 else sb
            sections.append(BlueprintSection(name=label, subject=sb, topics=tps, count=per_sec))
    else:
        detected_subjs: list[str] = []
        subj_kws = [
            ("Maths", ["math", "maths", "quant", "arithmetic"]),
            ("Reasoning", ["reasoning", "gi"]),
            ("English", ["english"]),
            ("General Awareness", ["gk", "gs", "general awareness", "general knowledge"]),
            ("Science", ["science"]),
            ("Current Affairs", ["current affairs"]),
            ("Computer", ["computer"]),
        ]
        for s_name, kws in subj_kws:
            if any(re.search(rf"\b{re.escape(kw)}\b", pl) for kw in kws):
                detected_subjs.append(s_name)

        if detected_subjs:
            per_sec = 500 if return_all else max(5, round(global_cnt / len(detected_subjs)))
            for sb in detected_subjs:
                sections.append(BlueprintSection(name=sb, subject=sb, topics=[], count=per_sec))
        else:
            sections = [BlueprintSection(name="Custom Practice Mix", subject="ALL", topics=[], count=global_cnt)]

    exam_str = ", ".join(EXAM_CATALOG_LABELS[e][0] for e in exams[:2]) if exams else "All Exams"
    if len(exams) > 2:
        exam_str = f"{exam_str} +{len(exams) - 2}"
    yr_str = f" ({', '.join(years[:3])})" if years else ""
    sec_str = " + ".join(s.name for s in sections[:2])
    title = f"AI Builder · {exam_str}{yr_str} · {sec_str}"[:90]

    c_score, n_score = infer_marking_scheme(exams, pl)
    return QuizBlueprint(
        title=title,
        exams=exams,
        years=years,
        difficulty=difficulty,
        excludeAttempted=exclude_attempted,
        onlyMistakes=only_mistakes,
        onlyWithDiagram=only_with_diagram,
        returnAll=return_all,
        shuffle=True,
        durationMinutes=dur_mins,
        correctScore=c_score,
        negativeScore=n_score,
        sections=sections,
    )


def _extract_json_block(text: str) -> dict[str, Any] | None:
    s = (text or "").strip()
    if not s:
        return None
    m = re.search(r"\{[\s\S]*\}", s)
    if not m:
        return None
    try:
        obj = json.loads(m.group(0))
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


@router.get("/facets")
async def get_builder_facets(user: AuthUser = Depends(require_user)):
    index = await _get_catalog_index()
    exam_stats: dict[str, dict[str, Any]] = {}
    years_set: set[str] = set()
    topics_by_subj: dict[str, set[str]] = {}

    for row in index:
        eid = row["exam"]
        if eid not in exam_stats:
            lbl, grp = EXAM_CATALOG_LABELS.get(eid, (eid.upper(), row["pkg"] or "ssc"))
            exam_stats[eid] = {
                "id": eid,
                "label": lbl,
                "board": grp,
                "freeTests": 0,
                "paidTests": 0,
            }
        if row["is_paid"]:
            exam_stats[eid]["paidTests"] += 1
        else:
            exam_stats[eid]["freeTests"] += 1

        if row["year"] and row["year"] != "all":
            years_set.add(row["year"])
        if row["topic"]:
            topics_by_subj.setdefault(row["subject"], set()).add(row["topic"])

    exams_sorted = sorted(
        exam_stats.values(),
        key=lambda x: (0 if x["board"] == "ssc" else 1 if x["board"] == "rrb" else 2, -(x["freeTests"] + x["paidTests"])),
    )
    years_sorted = sorted(years_set, reverse=True)
    return {
        "isPaid": user.is_paid,
        "activePkgs": sorted(user.active_pkgs),
        "exams": exams_sorted,
        "years": years_sorted,
        "subjects": SUBJECT_CANONICAL,
        "topicsBySubject": {k: sorted(v) for k, v in topics_by_subj.items()},
        "totalCatalogTests": len(index),
    }


@router.post("/parse")
async def parse_builder_prompt(body: ParsePromptReq, user: AuthUser = Depends(require_user)):
    # Rate-limit AI prompt parsing: expensive LLM call.
    await enforce_rate_limit("builder_parse", user.id, limit=20, window_sec=60.0)
    fallback = _deterministic_parse_prompt(body.prompt)
    used_ai = False

    # Try configured AI (or fast Pollinations fallback when user wants AI planning),
    # always sanitizing & backing up with deterministic parsing so it never breaks.
    prov = body.provider
    valid_exam_ids = sorted(EXAM_CATALOG_LABELS.keys())
    sys_msg = (
        "Convert the student's mock-test request into STRICT JSON ONLY (no markdown, no explanation). "
        "Allowed exam IDs: " + ", ".join(valid_exam_ids) + ". "
        "Allowed subjects: ALL, Maths, Reasoning, English, General Awareness, Science, Current Affairs, Computer, Hindi. "
        "JSON schema: {\"title\":str,\"exams\":[str],\"years\":[str],\"difficulty\":\"all\"|\"easy\"|\"medium\"|\"hard\","
        "\"excludeAttempted\":bool,\"onlyMistakes\":bool,\"durationMinutes\":int,\"correctScore\":number,\"negativeScore\":number,"
        "\"sections\":[{\"name\":str,\"subject\":str,\"topics\":[str],\"count\":int}]}."
    )
    if prov and (prov.baseUrl or prov.mode == "horde" or prov.model):
        try:
            res = await ai_chat(
                AiChatRequest(
                    messages=[
                        ChatMessage(role="system", content=sys_msg),
                        ChatMessage(role="user", content=body.prompt),
                    ],
                    provider=prov,
                    temperature=0.1,
                    max_tokens=500,
                ),
                user=user,
            )
            parsed = _extract_json_block(res.get("reply", ""))
            if parsed and isinstance(parsed.get("sections"), list) and parsed["sections"]:
                cleaned_exams = [str(e).lower() for e in (parsed.get("exams") or []) if str(e).lower() in EXAM_CATALOG_LABELS]
                cleaned_years = [str(y) for y in (parsed.get("years") or []) if re.fullmatch(r"20\d{2}", str(y))]
                secs: list[BlueprintSection] = []
                for sc in parsed["sections"][:8]:
                    if not isinstance(sc, dict):
                        continue
                    sb = str(sc.get("subject") or "ALL")
                    sb_norm = "ALL" if sb.upper() == "ALL" else _norm_subject(sb)
                    tps = [str(t).strip() for t in (sc.get("topics") or []) if str(t).strip()]
                    cnt = max(1, min(150, int(sc.get("count") or 25)))
                    secs.append(
                        BlueprintSection(
                            name=str(sc.get("name") or (tps[0].title() if tps else sb_norm)),
                            subject=sb_norm,
                            topics=tps,
                            count=cnt,
                        )
                    )
                if secs:
                    diff = str(parsed.get("difficulty") or fallback.difficulty).lower()
                    if diff not in ("all", "easy", "medium", "hard"):
                        diff = fallback.difficulty
                    used_ai = True
                    eff_exams = cleaned_exams or fallback.exams
                    eff_return_all = bool(fallback.returnAll)
                    c_def, n_def = infer_marking_scheme(eff_exams, body.prompt.lower())
                    bp = QuizBlueprint(
                        title=str(parsed.get("title") or fallback.title)[:90],
                        exams=eff_exams,
                        years=cleaned_years or fallback.years,
                        difficulty=diff,
                        excludeAttempted=bool(parsed.get("excludeAttempted", fallback.excludeAttempted)),
                        onlyMistakes=bool(parsed.get("onlyMistakes", fallback.onlyMistakes)),
                        onlyWithDiagram=fallback.onlyWithDiagram,
                        returnAll=eff_return_all,
                        shuffle=True,
                        durationMinutes=max(0, min(300, int(parsed.get("durationMinutes") or fallback.durationMinutes))),
                        correctScore=c_def if (set(eff_exams) & RRB_EXAM_IDS) else float(parsed.get("correctScore") or c_def),
                        negativeScore=n_def if (set(eff_exams) & RRB_EXAM_IDS) else float(parsed.get("negativeScore") if parsed.get("negativeScore") is not None else n_def),
                        sections=[
                            BlueprintSection(
                                name=s.name,
                                subject=s.subject,
                                topics=s.topics,
                                count=500 if eff_return_all else s.count,
                            )
                            for s in secs
                        ],
                    )
                    return {"blueprint": bp.model_dump(), "usedAi": used_ai}
        except Exception:
            pass

    return {"blueprint": fallback.model_dump(), "usedAi": False}


async def _get_user_question_sets(user: AuthUser, need_mistakes: bool = True) -> tuple[set[str], set[str]]:
    """Return (attempted_quids, active_mistake_quids) for the user across full history."""
    attempted_rows, _ = await db.select(
        "attempts",
        select="quiz_id,response_stream,sections",
        filters={"user_id": f"eq.{user.id}", "status": "eq.completed"},
        order="created_at.desc",
        limit=1500,
    )
    resolved_rows, _ = await db.select(
        "mistake_resolutions",
        select="quid",
        filters={"user_id": f"eq.{user.id}"},
        limit=5000,
    )
    resolved_set = {str(r["quid"]) for r in resolved_rows if r.get("quid")}

    attempted_quids: set[str] = set()
    mistake_quids: set[str] = set()
    latest_ok: set[str] = set()

    # Load unique manifests concurrently (covers migrated MMH accounts cleanly)
    sem = asyncio.Semaphore(24)
    qids_ordered = list(dict.fromkeys(str(r.get("quiz_id") or "") for r in attempted_rows if r.get("quiz_id")))[:250]

    indexed = await indexed_papers(qids_ordered) if not need_mistakes else {}

    async def _get_man(qid: str):
        if qid in indexed:
            return indexed[qid], None
        async with sem:
            return await _load_manifest_for_quiz(qid, user_id=user.id)

    manifests = await asyncio.gather(*[_get_man(qid) for qid in qids_ordered])
    man_map = dict(zip(qids_ordered, manifests))
    pack_keys: set[str] = set()
    for man, _ in manifests:
        if need_mistakes and man:
            pack_keys.update(man.get("pack_keys") or [])

    async def _get_pack(pk: str):
        async with sem:
            try:
                return await b2_storage.get_json("private", pk, ttl=BUILDER_B2_TTL_SEC)
            except Exception:
                return None

    packs = await asyncio.gather(*[_get_pack(pk) for pk in sorted(pack_keys)[:200]])
    qbank: dict[str, dict[str, Any]] = {}
    for pd in packs:
        if isinstance(pd, dict):
            qbank.update(pd)

    for r in attempted_rows:
        qid = str(r.get("quiz_id") or "")
        man, sec_filter = man_map.get(qid, (None, None))
        if not man:
            continue
        toks = parse_response_stream(str(r.get("response_stream") or ""))
        slots = _ordered_slots(man, sec_filter, r.get("sections"), len(toks))
        for i, (_, _, quid) in enumerate(slots):
            if i >= len(toks):
                break
            ans, t_sec, _ = toks[i]
            if ans and ans != "0":
                attempted_quids.add(quid)
            qb = qbank.get(quid)
            if not qb:
                continue
            corr = str(qb.get("answer") or "1")
            if ans == corr and quid not in latest_ok:
                latest_ok.add(quid)
            elif ((ans and ans != "0" and ans != corr) or t_sec >= TIME_SINK_SEC) and quid not in resolved_set:
                mistake_quids.add(quid)

    return attempted_quids, mistake_quids


def _score_candidate_entry(
    entry: dict[str, Any],
    exams: set[str],
    years: set[str],
    sec: BlueprintSection,
    topic_terms: list[str],
    excluded_tests: set[str] | None = None,
) -> int:
    if excluded_tests and entry["test_id"] in excluded_tests:
        return -1

    # Check exam & year match
    if exams and entry["exam"] not in exams:
        if entry["exam"] not in ("ssc", "ssc-sub", "exam-ssc-sub", "rrb", "rrb-sub", "rrb-sci-chapter", "rrb-gc-maths"):
            return -1
        wanted_pkgs = {EXAM_CATALOG_LABELS.get(e, ("", ""))[1] for e in exams}
        if entry["pkg"] not in wanted_pkgs:
            return -1

    if years and entry["year"] != "all" and entry["year"] not in years:
        return -1

    # Subject match
    sec_subj = sec.subject
    if sec_subj != "ALL" and (entry["kind"] == "chapter" or entry["topic"]):
        if entry["subject"] != sec_subj:
            if not ({entry["subject"], sec_subj} <= {"Science", "General Awareness"}):
                return -1

    # Strict word-boundary topic scoring (never substring leak like "di" in "discount"/"distance")
    if topic_terms:
        if entry["kind"] == "chapter" or entry["topic"]:
            tp_text = f"{entry['topic_l']} {entry['title'].lower()}"
            if any(has_term(tp_text, term) for term in topic_terms):
                score = 140
                if entry["exam"] in exams:
                    score += 40
                if years and entry["year"] in years:
                    score += 30
                if not entry["is_paid"]:
                    score += 5
                return score
            return -1
        # Full mock or subject paper may contain matching topic questions inside its packs
        score = 30
        if entry["exam"] in exams:
            score += 30
        if years and entry["year"] in years:
            score += 20
        return score

    # No topic filter: full/subject/chapter all valid
    score = 50
    if entry["exam"] in exams:
        score += 30
    if years and entry["year"] in years:
        score += 20
    if entry["kind"] == "full":
        score += 10
    return score


def _question_matches_section(
    q: dict[str, Any],
    q_sec_name: str,
    sec: BlueprintSection,
    topic_terms: list[str],
    stem_phrases: list[str],
    norm_subj_override: str | None = None,
    stem_en_lower: str | None = None,
) -> str | None:
    q_subj = norm_subj_override or _norm_subject(q.get("subject"), q_sec_name)
    if sec.subject != "ALL":
        if q_subj != sec.subject:
            if not ({q_subj, sec.subject} <= {"Science", "General Awareness"}):
                return None

    return match_question_topic(q, topic_terms, stem_phrases, stem_en_lower=stem_en_lower)


FIND_BATCH = 60
FIND_LIMIT = 25


class FindQuestionsReq(BaseModel):
    query: str = Field(..., min_length=2, max_length=600)
    mode: Literal["exact", "similar", "pattern"] = "similar"
    globalSearch: bool = False
    source: Literal["", "ssc", "railway", "english", "ga", "papers"] = ""
    strictTopic: bool = False
    groupPatterns: bool = False
    includeMaterials: bool = False
    library: Literal["","saved","mistakes","attempted"] = ""
    repeatedFirst: bool = False
    pageSize: int = Field(default=25, ge=1, le=100)
    concepts: list[str] = Field(default_factory=list)
    exam: str = Field(default="", max_length=60)
    year: str = Field(default="", max_length=4)
    offset: int = Field(default=0, ge=0)


def _finder_filters(req: FindQuestionsReq) -> tuple[list[str], list[str]]:
    exams = [req.exam] if req.exam else []
    years = [req.year] if req.year else []
    if req.mode == "similar":
        # Don't interpret a year mentioned in a history question as an exam date.
        exam_ref = re.search(
            r"\b(?:(?:ssc\s+)?(?:cgl|chsl|mts|cpo|steno|gd)|ssc\s+je|(?:rrb\s+)?(?:ntpc(?:\s+(?:ug|graduate))?|group[ -]d|alp)|rrb\s+je)\b"
            r"(?:\s*[-,·]?\s*(?:tier[ -]?[12i]+\s+)?(20[12]\d)\b)?",
            req.query, re.I,
        )
        if exam_ref:
            if not exams:
                name = exam_ref.group(0).lower()
                exams = ["gd"] if re.search(r"\bgd\b", name) else _deterministic_parse_prompt(name).exams
            if not years and exam_ref.group(1):
                years = [exam_ref.group(1)]
    return exams, years


def _finder_paper_score(entry: dict[str, Any], hints: set[str], topics: set[str]) -> int:
    # Titles help order the search, but only matching question text/metadata produces a hit.
    title = f"{entry['topic_l']} {entry['title'].lower()}"
    words = set(re.findall(r"[a-z0-9]+|[\u0900-\u097f]+", title))
    score = 10 * len(words & hints)
    if any(t in title for t in topics):
        score += 15
    if entry["kind"] == "full":
        score += 4
    return score


@router.post("/materials")
async def find_materials(req: material_search.MaterialQuery, user: AuthUser = Depends(require_user)):
    await enforce_rate_limit("builder_materials",user.id,limit=30,window_sec=60.0)
    if len(req.query.strip()) < 2 or not any(c.isalnum() for c in req.query):
        raise HTTPException(400,"Enter at least two characters.")
    return await material_search.search(user,req)


@router.post("/find")
async def find_questions(req: FindQuestionsReq, user: AuthUser = Depends(require_user)):
    await enforce_rate_limit("builder_find", user.id, limit=12, window_sec=60.0)
    req.query = req.query.strip()
    if len(req.query) < 2 or not any(c.isalnum() for c in req.query):
        raise HTTPException(status_code=400, detail="Enter a question fragment or describe a problem.")
    if len(req.concepts) > 6 or any(len(c) > 80 for c in req.concepts):
        raise HTTPException(status_code=400, detail="Use up to six short search phrases.")
    if req.mode == "exact":
        req.concepts = []
    if req.library and (not req.globalSearch or not getattr(get_settings(),"strg_enabled",False)):
        raise HTTPException(503,"Your library requires indexed search.")
    exams, years = _finder_filters(req)
    if req.mode=="similar" and req.globalSearch:
        req.query=material_search.clean_query(req.query)
    correct, penalty = infer_marking_scheme(exams, req.query.lower())
    bp = QuizBlueprint(
        title=f"PYQ practice · {req.query[:80]}", exams=exams, years=years, shuffle=False,
        onlyMistakes=req.library=="mistakes",
        correctScore=correct, negativeScore=penalty,
        sections=[BlueprintSection(name="Matches", count=FIND_LIMIT)],
    )
    return await _assemble_mock(bp, user, req)


@router.post("/generate")
async def generate_ai_mock(bp: QuizBlueprint, user: AuthUser = Depends(require_user)):
    await enforce_rate_limit("builder_generate", user.id, limit=12, window_sec=60.0)
    return await _assemble_mock(bp, user)


async def _assemble_mock(bp: QuizBlueprint, user: AuthUser, finder: FindQuestionsReq | None = None):
    if not bp.sections:
        raise HTTPException(status_code=400, detail="Add at least one section to generate a test.")

    index = await _get_catalog_index()
    if not index:
        raise HTTPException(status_code=503, detail="Catalog index is temporarily empty.")

    exams_set = {e.lower() for e in bp.exams if e}
    years_set = {y.lower() for y in bp.years if y}
    excluded_set = {str(t).strip() for t in (bp.excludedTests or []) if str(t).strip()}

    attempted_quids: set[str] = set()
    mistake_quids: set[str] = set()
    if finder and finder.library=="saved":
        from app.routers.saved import get_saved_tree
        tree=await get_saved_tree(user)
        attempted_quids={item["quid"] for item in tree["items"]}
    elif bp.excludeAttempted or bp.onlyMistakes or (finder and finder.library=="attempted"):
        attempted_quids, mistake_quids = await _get_user_question_sets(user, bp.onlyMistakes)

    locked_test_ids: set[str] = set()
    locked_qs_est = 0
    locked_pkgs: set[str] = set()
    selected_sources = {}
    sources_used: dict[str, dict[str, Any]] = {}
    used_pack_keys: set[str] = set()
    used_paid_pkgs: set[str] = set()
    any_paid_picked = False

    sections_out: dict[str, Any] = {}
    section_order: list[str] = []
    warnings: list[str] = []
    global_seen_quids: set[str] = set()
    global_seen_stems: set[str] = set()

    total_requested = 0 if bp.returnAll else sum(s.count for s in bp.sections)
    total_matched = 0
    total_pool_matched = 0
    total_tests_scanned = 0
    total_tests_matched = 0
    match_breakdown = {"topic": 0, "stem": 0}
    sem = asyncio.Semaphore(24)

    paper_info: dict[str, Any] = {}
    extended = None
    if (finder.globalSearch if finder else bp.globalSearch) and getattr(get_settings(), "strg_enabled", False):
        from app.services import bank_search
        extended = await bank_search.open_index(index, user)
    used_groups = set()
    result_pages = []
    if finder and not extended:
        search = prepare_search(finder.query, finder.mode, finder.concepts)
        hits = await matching_papers(search)
        prompt = " ".join([finder.query, *finder.concepts]).lower()
        topics = set(detect_topics_in_prompt(prompt))
        hints = set(re.findall(r"[a-z]{4,}|[\u0900-\u097f]{3,}", prompt))
        hints -= {"find", "question", "questions", "asked", "show", "from", "with", "where", "that", "this", "type"}
        paper_info = {"offset": finder.offset, "exams": bp.exams, "years": bp.years, "missingPacks": 0}

    indexed_count = 0
    for s_idx, sec in enumerate(bp.sections):
        sec_title = sec.name.strip() or f"Section {s_idx + 1}"
        while sec_title in sections_out:
            sec_title = f"{sec_title} ({s_idx + 1})"

        topic_terms, stem_phrases = _expand_topic_terms(sec.topics)
        # Per-section dedupe while collecting candidates; only questions actually
        # PICKED for this section are added to the global seen-sets below, so an
        # unpicked candidate stays available to later sections.
        sec_seen_quids: set[str] = set()
        sec_seen_stems: set[str] = set()
        cand_keys: dict[int, tuple[str, str, str, list[str]]] = {}
        scored_allowed: list[tuple[int, dict[str, Any]]] = []

        if extended:
            selected, page = await bank_search.select(
                extended,user,bp,sec,finder,_norm_subject,attempted_quids,mistake_quids,
                global_seen_quids,used_groups)
            if (finder and finder.includeMaterials and not finder.source and not finder.library
                    and finder.mode!="pattern" and not bp.exams and not bp.years):
                page["materials"]=await material_search.alongside_questions(user,finder,extended)
            result_pages.append(page)
            paper_info = page
            total_pool_matched += page["total"]
            total_tests_matched = len(extended[2])
            total_tests_scanned = total_tests_matched
            indexed_count = total_tests_scanned
            from app.services.overrides import load_overrides
            patches = await load_overrides() if selected else {}

            async def hydrate(key):
                async with sem:
                    return key, await b2_storage.get_json("private", key, ttl=BUILDER_B2_TTL_SEC)

            needed = sorted({src["pack"] for _,src,_ in selected})
            bodies = dict(await asyncio.gather(*(hydrate(k) for k in needed)))
            sections_out[sec_title] = []
            section_order.append(sec_title)
            for pos, (q,src,key) in enumerate(selected, 1):
                uid = q["quid"]
                raw = bodies[src["pack"]].get(uid)
                if not raw:
                    raise HTTPException(503, "Search pack unavailable. Please retry.")
                raw = {**raw, **(patches.get(uid, {}).get("patch") or {})}
                for field in LANG_FIELDS:
                    if not field.startswith("solution"):
                        q[field] = _fill_lang(raw.get(field))
                for field in STR_FIELDS:
                    if not field.startswith("solution"):
                        q[field] = raw.get(field, "")
                q.update(id=f"ab-{s_idx+1}-{pos}", answer="", solution_text={"en":"","hi":""},
                         solution_image="",solution_video="")
                sections_out[sec_title].append(q)
                used_groups.add(key)
                global_seen_quids.add(uid)
                used_pack_keys.add(src["pack"])
                selected_sources[q["id"]] = src
                if src["access"] == "paid":
                    any_paid_picked = True
                    used_paid_pkgs.update(src["packages"])
                rec = sources_used.setdefault(src["id"],dict(testId=src["id"], title=q["sourceTitle"],
                                                picked=0,available=0,matchType=q["matchType"]))
                rec["picked"] += 1
                rec["available"] += q["repeatCount"]
                if q["matchType"] in match_breakdown:
                    match_breakdown[q["matchType"]] += 1
            total_matched += len(selected)
            if len(selected)<sec.count and not finder and not bp.returnAll:
                warnings.append(f"{sec_title}: found {len(selected)} of {sec.count} requested.")
            continue

        for entry in index:
            if finder:
                if (exams_set and entry["exam"] not in exams_set) or (years_set and entry["year"] not in years_set):
                    continue
                sc = _finder_paper_score(entry, hints, topics)
            else:
                sc = _score_candidate_entry(entry, exams_set, years_set, sec, topic_terms, excluded_set)
            if sc < 0:
                continue
            if _user_has_entry_access(entry, user):
                scored_allowed.append((sc, entry))
            else:
                if entry["test_id"] not in locked_test_ids:
                    locked_test_ids.add(entry["test_id"])
                    locked_qs_est += int(entry.get("qs") or 25)
                    locked_pkgs.add(str(entry.get("pkg") or "ssc"))

        if bp.broadenIfShort and len(scored_allowed) < 3 and years_set:
            existing_tids = {e["test_id"] for _, e in scored_allowed}
            for entry in index:
                if entry["test_id"] in existing_tids:
                    continue
                sc = _score_candidate_entry(entry, exams_set, set(), sec, topic_terms, excluded_set)
                if sc >= 0 and _user_has_entry_access(entry, user):
                    scored_allowed.append((sc - 15, entry))

        if finder:
            if hits is not None:
                known = await inventory()
                scored_allowed = [(sc + (10000 if e["test_id"] in hits else 0), e)
                                  for sc, e in scored_allowed if e["test_id"] in hits or e["test_id"] not in known]
                paper_info["indexed"] = True
                paper_info["unindexed"] = sum(e["test_id"] not in known for _, e in scored_allowed)
            # Deterministic pages keep the search bounded even with no exam filter.
            scored_allowed.sort(key=lambda x: (-x[0], x[1]["year"] == "all", -int(x[1]["year"]) if x[1]["year"].isdigit() else 0, x[1]["test_id"]))
            end = finder.offset + FIND_BATCH
            if hits is not None:
                # Serve indexed hits without triggering a legacy scan to fill the page.
                boundary = sum(e["test_id"] in hits for _, e in scored_allowed)
                if finder.offset < boundary:
                    end = min(end, boundary)
                else:
                    end = min(end, finder.offset + 12)
            chosen_entries = [entry for _, entry in scored_allowed[finder.offset:end]]
            if hits is not None and finder.offset > boundary:
                paper_info["previousOffset"] = max(boundary, finder.offset - 12)
            elif hits is not None and finder.offset == boundary and boundary:
                paper_info["previousOffset"] = ((boundary - 1) // FIND_BATCH) * FIND_BATCH
            else:
                paper_info["previousOffset"] = max(0, finder.offset - FIND_BATCH)
            paper_info["nextOffset"] = end if end < len(scored_allowed) else None
            paper_info["batchSize"] = len(chosen_entries)
        else:
            scored_allowed.sort(key=lambda x: (-x[0], -x[1]["qs"]))
            exact_chapter_entries = [e for sc, e in scored_allowed if sc >= 140]
            other_entries = [e for sc, e in scored_allowed if sc < 140]
            chosen_entries = exact_chapter_entries + other_entries[:240]
            if get_settings().question_index_enabled:
                known = await inventory()
                ready = [e for _, e in scored_allowed if e["test_id"] in known]
                pending = [e for e in chosen_entries if e["test_id"] not in known]
                # Bound old paper reads during backfill. Keep coverage explicit.
                chosen_entries = ready[:240] + (pending[:12] if len(ready) < 12 else [])
                if len(chosen_entries) < len(scored_allowed):
                    warnings.append(f"{sec_title}: searched {len(chosen_entries)} of {len(scored_allowed)} candidate papers.")
        total_tests_matched += len(scored_allowed)

        if not chosen_entries:
            sections_out[sec_title] = []
            section_order.append(sec_title)
            warnings.append(f"{sec_title}: no matching papers found for the selected exam/year filters.")
            continue

        indexed = await indexed_papers([entry["test_id"] for entry in chosen_entries])
        indexed_count += len(indexed)

        async def _load_man(tid: str, indexed=indexed):
            if tid in indexed:
                return indexed[tid], None
            async with sem:
                return await _load_manifest_for_quiz(tid, user_id=user.id)

        man_results = await asyncio.gather(*[_load_man(e["test_id"]) for e in chosen_entries])
        valid_mans: list[tuple[dict[str, Any], dict[str, Any], str | None]] = []
        pack_keys: set[str] = set()
        policies = {}
        quiz_ids_for_stats: list[str] = []

        for entry, (man, part_sec) in zip(chosen_entries, man_results):
            if not man:
                continue
            tid = entry["test_id"]
            for name in man.get("sections", {}):
                if part_sec and name.lower() != part_sec.lower():
                    continue
                try:
                    policies[tid, name] = await enforce_effective_quiz_access(tid, man, user, name)
                except HTTPException as exc:
                    if exc.status_code == 402 and tid not in locked_test_ids:
                        locked_test_ids.add(tid)
                        locked_qs_est += int(entry.get("qs") or 25)
                        locked_pkgs.add(str(entry.get("pkg") or "ssc"))
                    elif exc.status_code not in (402, 403):
                        raise
            if not any((tid, name) in policies for name in man.get("sections", {})):
                continue
            valid_mans.append((entry, man, part_sec))
            quiz_ids_for_stats.append(tid)
            if tid not in indexed:
                pack_keys.update(man.get("pack_keys") or [])

        total_tests_scanned += len(valid_mans)

        async def _load_pack(pk: str) -> tuple[str, dict[str, Any] | None]:
            async with sem:
                try:
                    data = await b2_storage.get_json("private", pk, ttl=BUILDER_B2_TTL_SEC)
                    return pk, data if isinstance(data, dict) else None
                except HTTPException:
                    raise
                except Exception:
                    return pk, None

        loaded_pairs = await asyncio.gather(*[_load_pack(pk) for pk in sorted(pack_keys)])
        packs = {pk: data for pk, data in loaded_pairs if data}
        if finder:
            paper_info["missingPacks"] += len(loaded_pairs) - len(packs)
        candidate_sources = {}

        # Fetch question_stats in chunks of 40 across ALL scanned quizzes (no [:40] cap)
        stats_by_quiz_lid: dict[tuple[str, str], float] = {}
        if bp.difficulty in ("easy", "medium", "hard") and quiz_ids_for_stats:
            chunks = [quiz_ids_for_stats[i:i + 40] for i in range(0, len(quiz_ids_for_stats), 40)]

            async def _get_stat_chunk(ch: list[str]):
                try:
                    rows, _ = await db.select(
                        "question_stats",
                        select="quiz_id,local_id,correct_count,wrong_count,skip_count",
                        filters={"quiz_id": db.in_(ch)},
                        limit=5000,
                    )
                    return rows
                except Exception:
                    return []

            chunk_rows = await asyncio.gather(*[_get_stat_chunk(ch) for ch in chunks])
            for rows in chunk_rows:
                for qr in rows:
                    tot = int(qr.get("correct_count") or 0) + int(qr.get("wrong_count") or 0) + int(qr.get("skip_count") or 0)
                    if tot >= 2:
                        acc_pct = (int(qr.get("correct_count") or 0) / tot) * 100.0
                        stats_by_quiz_lid[(str(qr["quiz_id"]), str(qr["local_id"]))] = acc_pct

        # Extract strictly matching candidate questions
        candidates: list[tuple[float, int, dict[str, Any], str, str, str]] = []
        avail_by_tid: dict[str, int] = {}
        ranks: dict[str, int] = {}
        for entry, man, part_sec in valid_mans:
            tid = entry["test_id"]
            is_exact_chapter_paper = (entry["kind"] == "chapter" or bool(entry["topic"])) and bool(topic_terms)
            raw_secs = man.get("sections") or {}
            for s_name, s_val in raw_secs.items():
                if part_sec and s_name.lower() != part_sec.lower():
                    continue
                if (tid, s_name) not in policies:
                    continue
                access_type, access_pkgs = policies[tid, s_name]
                items = s_val if isinstance(s_val, list) else s_val.get("questions", [])
                for pair in items:
                    if not isinstance(pair, (list, tuple)) or len(pair) < 2:
                        continue
                    lid, quid = str(pair[0]), str(pair[1])
                    if quid in global_seen_quids or quid in sec_seen_quids:
                        continue
                    if bp.excludeAttempted and quid in attempted_quids:
                        continue
                    if bp.onlyMistakes and quid not in mistake_quids:
                        continue

                    if tid in indexed:
                        body = man["questions"].get(quid)
                        pk = man["locations"].get(quid)
                    else:
                        pk = next((k for k in man.get("pack_keys", []) if quid in packs.get(k, {})), None)
                        body = packs.get(pk, {}).get(quid)
                    if not pk or not isinstance(body, dict):
                        continue
                    norm_s = _norm_subject(body.get("subject"), s_name)
                    has_diag = body["diagram"] if tid in indexed else question_has_diagram(body)
                    stem_l = clean_html_text(body.get("question"))

                    if bp.onlyWithDiagram and not has_diag:
                        continue

                    if finder:
                        if quid not in ranks:
                            ranks[quid] = rank_question(search, body)
                        if not ranks[quid]:
                            continue
                        match_kind = "exact" if ranks[quid] == 100 else "similar"
                    elif is_exact_chapter_paper and (sec.subject == "ALL" or norm_s == sec.subject or {norm_s, sec.subject} <= {"Science", "General Awareness"}):
                        match_kind = "topic"
                    else:
                        match_kind = _question_matches_section(
                            body,
                            s_name,
                            sec,
                            topic_terms,
                            stem_phrases,
                            norm_subj_override=norm_s,
                            stem_en_lower=stem_l,
                        )
                    if not match_kind:
                        continue

                    peer_acc = stats_by_quiz_lid.get((tid, lid))
                    priority = 1.0
                    if bp.difficulty == "hard":
                        if peer_acc is not None and peer_acc >= 50.0:
                            continue
                        priority = 2.0 if peer_acc is not None else 0.5
                    elif bp.difficulty == "medium":
                        if peer_acc is not None and (peer_acc < 45.0 or peer_acc > 78.0):
                            continue
                        priority = 2.0 if peer_acc is not None else 0.5
                    elif bp.difficulty == "easy":
                        if peer_acc is not None and peer_acc < 70.0:
                            continue
                        priority = 2.0 if peer_acc is not None else 0.5

                    stem_fp = stem_l if finder else stem_l[:140]
                    if stem_fp and (stem_fp in global_seen_stems or stem_fp in sec_seen_stems):
                        continue

                    q_out = {
                        "id": f"ab-{s_idx + 1}-{len(candidates) + 1}",
                        "quid": quid,
                        "quiz_id": tid,
                        "subject": body.get("subject") or sec_title,
                        "topic": body.get("topic") or sec_title,
                        "matchType": match_kind,
                        "hasDiagram": has_diag,
                        "sourceTitle": entry["title"],
                        "correct_score": bp.correctScore,
                        "negative_score": bp.negativeScore,
                        **{f: _fill_lang(body.get(f)) for f in LANG_FIELDS},
                        **{f: body.get(f, "") for f in STR_FIELDS},
                        # Answer keys and solutions are never sent with a generated mock
                        "answer": "",
                        "solution_text": {"en": "", "hi": ""},
                        "solution_image": "",
                        "solution_video": "",
                    }
                    # Exact topic tag matches always rank ahead of stem-phrase matches
                    rank_tier = 2 if match_kind == "topic" else (1 if match_kind == "all" else 0)
                    if finder:
                        rank_tier = ranks[quid]
                        q_out["sourceExam"] = entry["exam"]
                        q_out["sourceYear"] = entry["year"]
                    candidates.append((priority, rank_tier, q_out, tid, entry["title"], match_kind))
                    avail_by_tid[tid] = avail_by_tid.get(tid, 0) + 1
                    source_meta = man.get("meta") or {}
                    candidate_sources[id(q_out)] = {
                        "id": tid, "section": s_name, "pack": pk,
                        "meta": {k: source_meta[k] for k in ("id", "live_from", "type", "catalogType", "pkg") if k in source_meta},
                        "access": access_type, "packages": access_pkgs,
                    }
                    cand_keys[id(q_out)] = (quid, stem_fp, access_type, access_pkgs)
                    sec_seen_quids.add(quid)
                    if stem_fp:
                        sec_seen_stems.add(stem_fp)

        total_pool_matched += len(candidates)

        if bp.shuffle:
            random.shuffle(candidates)
        # Always keep exact topic tag matches ahead of stem keyword matches and peer-matched difficulty ahead
        candidates.sort(key=lambda x: (-x[1], -x[0]))

        limit_cnt = 500 if bp.returnAll else sec.count
        picked = candidates[:limit_cnt]
        # Search only the index first. Hydrate exactly the selected immutable packs.
        needed = {candidate_sources[id(p[2])]["pack"] for p in picked if p[3] in indexed}
        if needed:
            from app.services.overrides import load_overrides
            overrides = await load_overrides()
            loaded = dict(await asyncio.gather(*[_load_pack(pk) for pk in sorted(needed)]))
            for _, _, q, tid, _, _ in picked:
                if tid not in indexed:
                    continue
                pack = loaded[candidate_sources[id(q)]["pack"]] or {}
                raw = pack.get(q["quid"])
                if not isinstance(raw, dict):
                    raise HTTPException(503, "Question pack missing. Please try again later.")
                raw = {**raw, **(overrides.get(q["quid"], {}).get("patch") or {})}
                for field in LANG_FIELDS:
                    if not field.startswith("solution"):
                        q[field] = _fill_lang(raw.get(field))
                for field in STR_FIELDS:
                    if not field.startswith("solution"):
                        q[field] = raw.get(field, "")
        for _p in picked:
            p_quid, p_stem, access_type, access_pkgs = cand_keys[id(_p[2])]
            if access_type == "paid":
                any_paid_picked = True
                used_paid_pkgs.update(access_pkgs)
            if p_quid:
                global_seen_quids.add(p_quid)
            if p_stem:
                global_seen_stems.add(p_stem)
        sec_qs: list[dict[str, Any]] = []
        for idx_q, (_, _, q_obj, tid, ttitle, mk) in enumerate(picked):
            q_obj["id"] = f"ab-{s_idx + 1}-{idx_q + 1}"
            sec_qs.append(q_obj)
            if mk == "topic":
                match_breakdown["topic"] += 1
            elif mk == "stem":
                match_breakdown["stem"] += 1
            src_rec = sources_used.setdefault(
                tid,
                {
                    "testId": tid,
                    "title": ttitle,
                    "picked": 0,
                    "available": avail_by_tid.get(tid, 0),
                    "matchType": mk,
                },
            )
            src_rec["picked"] += 1
            src = candidate_sources[id(q_obj)]
            selected_sources[q_obj["id"]] = src
            used_pack_keys.add(src["pack"])

        sections_out[sec_title] = sec_qs
        section_order.append(sec_title)
        total_matched += len(sec_qs)
        if not finder and not bp.returnAll and len(sec_qs) < sec.count:
            warnings.append(
                f"{sec_title}: found {len(sec_qs)} exact matching PYQs of {sec.count} requested (no unrelated chapters added)."
            )

    if bp.durationMinutes > 0:
        duration_sec = bp.durationMinutes * 60
    else:
        duration_sec = max(300, total_matched * 45)

    status = "ready"
    if total_matched == 0 and locked_test_ids and (not finder or not total_tests_matched):
        status = "locked"
    elif total_matched == 0:
        status = "empty"
    elif not finder and not bp.returnAll and total_matched < total_requested:
        status = "partial"

    meta_obj: dict[str, Any] = {
        "id": "saved-custom",
        "title": bp.title or "Custom AI Mock",
        "attemptsKey": "ai-builder",
        "type": "paid" if any_paid_picked else "free",
        "pkg": sorted(used_paid_pkgs) if any_paid_picked else [],
        "duration_seconds": duration_sec,
        "total_questions": total_matched,
        "correct_score": bp.correctScore,
        "negative_score": bp.negativeScore,
        "section_order": section_order,
    }

    quiz_payload = {
        "meta": meta_obj,
        "sections": sections_out,
    }

    # Browsers serialize integer-valued scores (2.0) as 2 when saving a preview.
    # Emit that same representation before signing the manifest.
    def score(value):
        return int(value) if isinstance(value, float) and value.is_integer() else value

    # Lightweight pointer manifest (stores ONLY [lid, quid, c_score, n_score] + pack_keys — zero HTML duplication)
    manifest_skeleton: dict[str, Any] = {
        "meta": meta_obj,
        "sources": selected_sources,
        "pack_keys": sorted(used_pack_keys),
        "sections": {
            sec_name: [[q["id"], q["quid"], score(q["correct_score"]), score(q["negative_score"])] for q in sec_qs]
            for sec_name, sec_qs in sections_out.items()
        },
    }
    manifest_skeleton["meta"]["_builder_sig"] = _sign_builder_manifest(user.id, manifest_skeleton)

    return {
        "status": status,
        "quiz": quiz_payload,
        "manifest": manifest_skeleton,
        "report": {
            "totalRequested": total_pool_matched if bp.returnAll else total_requested,
            "totalMatched": total_matched,
            "totalPoolMatched": total_pool_matched,
            "returnAll": bp.returnAll,
            "totalTestsScanned": total_tests_scanned,
            "indexedPapers": indexed_count,
            "totalTestsMatched": total_tests_matched,
            "matchBreakdown": match_breakdown,
            "lockedTestsCount": len(locked_test_ids),
            "lockedQsEstimate": locked_qs_est,
            "lockedPkgs": sorted(locked_pkgs),
            **({"search": paper_info} if finder else {}),
            **({"resultPages": result_pages} if extended else {}),
            "totalSourcesUsed": len(sources_used),
            "sourcesUsed": sorted(sources_used.values(), key=lambda x: -x["picked"])[:40],
            "warnings": warnings,
        },
    }


class SaveCustomMockReq(BaseModel):
    id: str = ""
    title: str
    blueprint: dict[str, Any] = Field(default_factory=dict)
    manifest: dict[str, Any] = Field(default_factory=dict)
    totalQuestions: int = 0
    isPinned: bool = False
    selectedIds: list[str] | None = None


class PatchCustomMockReq(BaseModel):
    isPinned: bool | None = None
    title: str | None = None


@router.get("/saved")
async def list_saved_custom_mocks(user: AuthUser = Depends(require_user)):
    mocks_rows, _ = await db.select(
        "custom_mocks",
        select="id,title,blueprint,total_questions,is_pinned,created_at",
        filters={"user_id": f"eq.{user.id}"},
        order="created_at.desc",
        limit=100,
    )
    att_rows, _ = await db.select(
        "attempts",
        select="quiz_id,status,at_no,score,total_marks,correct,wrong,time_taken,created_at",
        filters={"user_id": f"eq.{user.id}", "attempts_key": "eq.ai-builder"},
        order="at_no.desc",
        limit=500,
    )

    best_att: dict[str, dict[str, Any]] = {}
    att_counts: dict[str, int] = {}
    for r in att_rows:
        qid = str(r.get("quiz_id") or "")
        if not qid:
            continue
        if str(r.get("status") or "completed") == "completed":
            att_counts[qid] = att_counts.get(qid, 0) + 1
        prev = best_att.get(qid)
        # Prefer showing in-progress paused status first, else newest completed
        if not prev or (str(r.get("status")) == "in_progress" and prev.get("status") != "in_progress"):
            best_att[qid] = {
                "status": str(r.get("status") or "completed"),
                "atNo": int(r.get("at_no") or 1),
                "score": float(r.get("score") or 0),
                "totalMarks": float(r.get("total_marks") or 0),
                "correct": int(r.get("correct") or 0),
                "wrong": int(r.get("wrong") or 0),
                "timeTaken": int(r.get("time_taken") or 0),
                "createdAt": r.get("created_at"),
            }

    items = []
    for m in mocks_rows:
        mid = str(m["id"])
        items.append(
            {
                "id": mid,
                "title": m.get("title") or mid,
                "blueprint": m.get("blueprint") or {},
                "totalQuestions": int(m.get("total_questions") or 0),
                "isPinned": bool(m.get("is_pinned")),
                "createdAt": m.get("created_at"),
                "attemptCount": att_counts.get(mid, 0),
                "latestAttempt": best_att.get(mid),
            }
        )
    return {"items": items}


@router.post("/save")
async def save_custom_mock(body: SaveCustomMockReq, user: AuthUser = Depends(require_user)):
    clean_existing = "".join(c for c in body.id if c.isalnum() or c in ("-", "_"))
    if clean_existing.startswith("CUSTOM-"):
        existing, _ = await db.select(
            "custom_mocks",
            select="id",
            filters={"id": f"eq.{clean_existing}", "user_id": f"eq.{user.id}"},
            limit=1,
        )
        if existing:
            await db.update(
                "custom_mocks",
                filters={"id": f"eq.{clean_existing}", "user_id": f"eq.{user.id}"},
                payload={"title": body.title[:120], "is_pinned": body.isPinned},
            )
            return {"ok": True, "id": clean_existing, "isPinned": body.isPinned}

    manifest = dict(body.manifest or {})
    sections = manifest.get("sections") or {}
    pack_keys = [str(pk) for pk in (manifest.get("pack_keys") or [])]
    if not sections:
        raise HTTPException(status_code=400, detail="Manifest sections cannot be empty.")
    if not _verify_builder_manifest(user.id, manifest):
        raise HTTPException(
            status_code=403,
            detail="Invalid or tampered custom mock manifest. Please regenerate the mock first.",
        )
    if any(not pk.startswith(("qb/", "packs/")) or ".." in pk for pk in pack_keys):
        raise HTTPException(status_code=400, detail="Invalid pack_keys in custom mock manifest.")
    enforce_quiz_access(manifest, user)

    meta = dict(manifest.get("meta") or {})
    # Retried starts of the same signed preview must resolve to the same test.
    chat = bool(meta.get("_chatNonce"))
    if chat and body.selectedIds is not None:
        raise HTTPException(400, "Update your quiz preview first.")
    new_id = "CUSTOM-" + (meta["_builder_sig"][:24] if chat else uuid4().hex[:10]).upper()
    meta.pop("_builder_sig", None)
    if body.selectedIds is not None:
        # Filter the verified server-issued list. Never accept replacement question or pack IDs.
        selected = set(body.selectedIds)
        matches = sections.get("Matches")
        if not selected or len(selected) > 100 or not isinstance(matches, list) or len(sections) != 1:
            raise HTTPException(status_code=400, detail="Select questions from one search result.")
        rows = [row for row in matches if row[0] in selected]
        if len(rows) != len(selected):
            raise HTTPException(status_code=400, detail="The selection no longer matches. Search again.")
        sections = {"Matches": rows}
        manifest["sections"] = sections
        meta["total_questions"] = len(rows)
        meta["duration_seconds"] = max(300, len(rows) * 45)
    meta["id"] = new_id
    meta["title"] = (body.title or meta.get("title") or new_id)[:120]
    meta["attemptsKey"] = "ai-builder"
    manifest["meta"] = meta
    if manifest.get("sources"):
        keep = {row[0] for rows in sections.values() for row in rows}
        manifest["sources"] = {k: v for k, v in manifest["sources"].items() if k in keep}
        pack_keys = sorted({v["pack"] for v in manifest["sources"].values()})
        paid = [v for v in manifest["sources"].values() if v["access"] == "paid"]
        meta["type"] = "paid" if paid else "free"
        meta["pkg"] = sorted({pkg for v in paid for pkg in v["packages"]})
    manifest["pack_keys"] = pack_keys
    await enforce_effective_quiz_access(new_id, manifest, user)

    q_total = sum(len(v if isinstance(v, list) else v.get("questions", [])) for v in sections.values())

    inserted = await db.insert(
        "custom_mocks",
        {
            "id": new_id,
            "user_id": user.id,
            "title": meta["title"],
            "blueprint": body.blueprint,
            "manifest": manifest,
            "total_questions": int(q_total),
            "is_pinned": bool(body.isPinned),
        },
        **({"ignore_duplicates": True} if chat else {}),
    )
    if chat and not inserted:
        existing, _ = await db.select("custom_mocks", select="id",
                                      filters={"id": db.eq_(new_id), "user_id": db.eq_(user.id)}, limit=1)
        if not existing:
            raise HTTPException(409, "Please refresh the quiz preview.")
        return {"ok": True, "id": new_id, "isPinned": False}

    # Auto-prune unpinned & unattempted custom drafts beyond latest 12 so DB stays tidy
    try:
        unpinned, _ = await db.select(
            "custom_mocks",
            select="id",
            filters={"user_id": f"eq.{user.id}", "is_pinned": "eq.false"},
            order="created_at.desc",
            limit=60,
        )
        if len(unpinned) > 12:
            att_rows, _ = await db.select(
                "attempts",
                select="quiz_id",
                filters={"user_id": f"eq.{user.id}", "attempts_key": "eq.ai-builder"},
                limit=500,
            )
            attempted_ids = {str(a.get("quiz_id") or "") for a in att_rows}
            kept_unattempted = 0
            for row in unpinned:
                rid = str(row["id"])
                if rid == new_id or rid in attempted_ids:
                    continue
                kept_unattempted += 1
                if kept_unattempted > 12:
                    await db.delete("custom_mocks", {"id": f"eq.{rid}", "user_id": f"eq.{user.id}"})
    except Exception:
        pass

    return {"ok": True, "id": new_id, "isPinned": bool(body.isPinned)}


@router.patch("/saved/{mock_id}")
async def patch_saved_custom_mock(mock_id: str, body: PatchCustomMockReq, user: AuthUser = Depends(require_user)):
    clean_id = "".join(c for c in mock_id if c.isalnum() or c in ("-", "_"))
    payload: dict[str, Any] = {}
    if body.isPinned is not None:
        payload["is_pinned"] = body.isPinned
    if body.title is not None and body.title.strip():
        payload["title"] = body.title.strip()[:120]
    if not payload:
        return {"ok": True}
    rows = await db.update(
        "custom_mocks",
        filters={"id": f"eq.{clean_id}", "user_id": f"eq.{user.id}"},
        payload=payload,
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Custom mock not found.")
    return {"ok": True, "item": rows[0]}


@router.delete("/saved/{mock_id}")
async def delete_saved_custom_mock(mock_id: str, user: AuthUser = Depends(require_user)):
    clean_id = "".join(c for c in mock_id if c.isalnum() or c in ("-", "_"))
    await db.delete("custom_mocks", {"id": f"eq.{clean_id}", "user_id": f"eq.{user.id}"})
    return {"ok": True}
