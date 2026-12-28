"""Strict word-boundary topic matching, marking inference, and prompt helpers for AI PYQ Mock Builder."""
from __future__ import annotations

from functools import lru_cache
import re
from typing import Any

# Topic-level synonyms matched strictly by word boundary against chapter/topic titles.
TOPIC_SYNONYMS: dict[str, list[str]] = {
    "profit and loss": ["profit and loss", "profit & loss", "profite loss", "profit loss", "p&l"],
    "discount": ["discount", "marked price", "successive discount"],
    "simple interest": ["simple interest", "s.i."],
    "compound interest": ["compound interest", "c.i.", "installment", "installments"],
    "si and ci": ["si and ci", "si & ci"],
    "percentage": ["percentage", "percent", "percentages"],
    "ratio and proportion": ["ratio and proportion", "ratio & proportion", "proportion"],
    "mixture and alligation": ["mixture and alligation", "mixture", "alligation", "mixtures"],
    "partnership": ["partnership"],
    "average": ["average", "averages"],
    "time and work": ["time and work", "time & work", "work and wages"],
    "pipe and cistern": ["pipe and cistern", "pipes and cisterns", "pipes & cisterns"],
    "time speed and distance": [
        "time speed and distance",
        "time, speed and distance",
        "time, speed & distance",
        "speed and distance",
        "speed, time and distance",
        "boat and stream",
        "boats and streams",
        "trains",
    ],
    "number system": ["number system", "divisibility", "remainder theorem", "unit digit"],
    "lcm and hcf": ["lcm and hcf", "lcm & hcf", "hcf and lcm", "hcf & lcm"],
    "simplification": ["simplification", "approximation", "bodmas", "surds and indices", "surds", "indices"],
    "algebra": ["algebra", "algebraic", "polynomial", "quadratic equation"],
    "trigonometry": ["trigonometry", "trigonometric", "trignometry"],
    "height and distance": ["height and distance", "heights and distances", "angle of elevation"],
    "geometry": ["geometry", "triangle", "circle", "quadrilateral", "polygon", "line and angle", "coordinate geometry"],
    "mensuration": ["mensuration", "2d mensuration", "3d mensuration", "cylinder", "cone", "sphere", "cuboid", "prism", "pyramid"],
    "data interpretation": [
        "data interpretation",
        "di",
        "pie chart",
        "pie-chart",
        "bar graph",
        "bar chart",
        "line graph",
        "line chart",
        "histogram",
        "tabulation",
        "table graph",
        "frequency polygon",
        "ogive",
    ],
    "elementary statistics": ["elementary statistics", "statistics", "mean median mode", "standard deviation", "variance"],
    "coding decoding": ["coding decoding", "coding-decoding", "coding and decoding"],
    "syllogism": ["syllogism", "statement and conclusion", "statement & conclusion"],
    "blood relations": ["blood relation", "blood relations"],
    "direction and distance": ["direction and distance", "direction sense", "direction test"],
    "seating arrangement": ["seating arrangement", "sitting arrangement", "linear arrangement", "circular arrangement"],
    "number series": ["number series", "missing number"],
    "letter series": ["letter series", "alphanumeric series", "alphabet series"],
    "analogy": ["analogy", "number analogy", "word analogy", "letter analogy"],
    "odd one out": ["odd one out", "classification"],
    "venn diagrams": ["venn diagram", "venn diagrams"],
    "dice and cube": ["dice and cube", "cube and dice", "dice"],
    "clock and calendar": ["clock and calendar", "clock", "calendar"],
    "non-verbal": [
        "non-verbal",
        "mirror image",
        "water image",
        "counting figure",
        "counting figures",
        "embedded figure",
        "paper folding",
        "paper cutting",
        "figure series",
        "figure completing",
    ],
    "spotting errors": ["spotting error", "spotting errors", "error detection", "common error"],
    "sentence improvement": ["sentence improvement", "phrase replacement"],
    "fill in the blanks": ["fill in the blank", "fill in the blanks"],
    "cloze test": ["cloze test", "cloze passage"],
    "reading comprehension": ["reading comprehension", "comprehension passage"],
    "idioms and phrases": ["idioms and phrases", "idioms", "idiom"],
    "one word substitution": ["one word substitution", "ows"],
    "synonyms": ["synonym", "synonyms"],
    "antonyms": ["antonym", "antonyms"],
    "active passive voice": ["active passive", "active and passive", "passive voice", "active voice"],
    "direct indirect narration": ["direct indirect", "direct and indirect", "narration"],
    "para jumbles": ["para jumble", "para jumbles", "parajumble", "pqrs", "sentence rearrangement"],
    "spelling check": ["spelling check", "misspelt", "spelling correction", "correctly spelt"],
    "history": ["history", "ancient history", "medieval history", "modern history", "indus valley", "revolt of 1857", "mughal empire", "gandhian"],
    "polity": ["polity", "indian constitution", "constitution", "parliament", "fundamental rights", "dpsp", "constitutional amendment"],
    "geography": ["geography", "indian rivers", "mountain passes", "monsoon", "indian soils", "solar system"],
    "economics": ["economics", "indian economy", "five year plan", "fiscal policy", "monetary policy", "gdp", "rbi"],
    "static gk": ["static gk", "art and culture", "folk dance", "classical dance", "festivals", "musical instrument", "temples", "books and authors"],
    "current affairs": ["current affairs", "awards and honours", "appointments", "summits", "government schemes"],
    "physics": ["physics", "optics", "electricity", "laws of motion", "gravitation", "sound waves", "thermodynamics"],
    "chemistry": ["chemistry", "periodic table", "acids bases", "metals and non-metals", "chemical reaction", "carbon compounds"],
    "biology": ["biology", "cell biology", "human disease", "vitamins", "nutrition", "genetics", "plant kingdom"],
    "environment": ["environment", "ecology", "national park", "biosphere reserve", "biodiversity"],
    "computer": [
        "computer",
        "computer hardware",
        "computer memory",
        "operating system",
        "ms office",
        "ms word",
        "ms excel",
        "ms powerpoint",
        "networking",
        "dbms",
        "sql",
        "cyber security",
        "shortcut keys",
    ],
}

# Unambiguous multi-word phrases for scanning untagged full-mock question stems.
# Never include bare short words like "di", "table", "area", "mode", "word", "unit".
STEM_FALLBACK_PHRASES: dict[str, list[str]] = {
    "data interpretation": [
        "data interpretation",
        "pie chart",
        "pie-chart",
        "bar graph",
        "bar chart",
        "line graph",
        "line chart",
        "histogram",
        "frequency polygon",
        "study the following table",
        "study the table",
        "study the given table",
        "study the following graph",
        "study the graph",
        "study the given graph",
        "study the following chart",
        "study the chart",
        "study the given chart",
        "following bar graph",
        "following pie chart",
        "following line graph",
        "given pie chart",
        "given bar graph",
        "given line graph",
        "based on the table",
        "based on the graph",
        "based on the chart",
    ],
    "profit and loss": ["cost price", "selling price", "profit percent", "loss percent", "gain percent", "profit of"],
    "discount": ["marked price", "successive discount", "list price", "discount of"],
    "simple interest": ["simple interest"],
    "compound interest": ["compound interest", "compounded annually", "compounded half"],
    "time and work": ["complete the work", "finish the work", "work together", "working together", "alone can do"],
    "pipe and cistern": ["fill the tank", "empty the tank", "pipe a", "cistern"],
    "time speed and distance": ["average speed", "downstream", "upstream", "cross a pole", "cross a platform", "speed of the train"],
    "height and distance": ["angle of elevation", "angle of depression"],
    "trigonometry": ["trigonometric", "trigonometry", "cosec", "sin a", "cos a", "tan a", "cot a", "sec a"],
    "elementary statistics": ["standard deviation", "median of the", "mode of the", "mean of the"],
    "syllogism": ["statements:", "conclusions:", "all some", "no conclusion"],
    "blood relations": ["pointing to a", "maternal uncle", "paternal uncle", "maternal aunt", "paternal aunt", "brother of", "sister of", "daughter of"],
    "coding decoding": ["in a certain code", "code language"],
    "active passive voice": ["passive voice", "active voice"],
    "direct indirect narration": ["indirect speech", "direct speech"],
}

# Two-letter acronyms that are unsafe inside substrings or generic prose without word boundaries.
SHORT_ACRONYMS = {"di", "si", "ci", "gk", "gs", "gi", "ca", "2d", "3d"}

RRB_EXAM_IDS = {
    "ntpcg",
    "ntpc-ug",
    "group-d",
    "alp",
    "rrb-je",
    "rrb-technician-gr1",
    "rrb-technician-gr3",
    "rrb-section-controller",
    "rrb-sub",
    "rrb-sub-top",
    "rrb-sci-chapter",
    "rrb-gc-maths",
}

ALL_QUERY_TRIGGERS = (
    "find ",
    "all ",
    "every ",
    "list ",
    "show all",
    "give all",
    "fetch all",
    "collect ",
)


def clean_html_text(raw: Any) -> str:
    if isinstance(raw, dict):
        s = str(raw.get("en") or raw.get("hi") or "")
    else:
        s = str(raw or "")
    if not s:
        return ""
    s = re.sub(r"<[^>]+>", " ", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip().lower()


def normalize_match_text(text: str) -> str:
    s = str(text or "").lower()
    s = s.replace("&", " and ")
    s = re.sub(r"[^a-z0-9.\s-]+", " ", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip()


@lru_cache(maxsize=1024)
def _compiled_term_re(term: str) -> re.Pattern[str]:
    clean = normalize_match_text(term)
    # Match exact token/phrase boundaries so "di" never matches "discount" or "distance".
    return re.compile(rf"(?<![a-z0-9]){re.escape(clean)}(?![a-z0-9])", re.I)


def has_term(text: str, term: str) -> bool:
    """Word-boundary aware phrase match."""
    t_norm = normalize_match_text(term)
    if not t_norm:
        return False
    norm = normalize_match_text(text)
    if not norm:
        return False
    return bool(_compiled_term_re(t_norm).search(norm))


def expand_topic_terms(topics: list[str]) -> tuple[list[str], list[str]]:
    """Return (topic_terms, stem_phrases) with strict canonical mapping (no substring leak)."""
    topic_terms: list[str] = []
    stem_phrases: list[str] = []
    seen_t: set[str] = set()
    seen_s: set[str] = set()

    def add_t(v: str) -> None:
        vn = normalize_match_text(v)
        if vn and vn not in seen_t:
            seen_t.add(vn)
            topic_terms.append(vn)

    def add_s(v: str) -> None:
        vn = normalize_match_text(v)
        if vn and vn not in seen_s:
            seen_s.add(vn)
            stem_phrases.append(vn)

    for raw in topics:
        tl = normalize_match_text(raw)
        if not tl:
            continue
        add_t(tl)
        if len(tl) >= 5 and tl not in SHORT_ACRONYMS:
            add_s(tl)

        matched_canon: str | None = None
        for canon, syns in TOPIC_SYNONYMS.items():
            c_norm = normalize_match_text(canon)
            if tl == c_norm or any(tl == normalize_match_text(s) for s in syns):
                matched_canon = canon
                break
        if matched_canon is None:
            for canon, syns in TOPIC_SYNONYMS.items():
                if has_term(tl, canon) or any(has_term(tl, s) for s in syns if len(s) >= 4):
                    matched_canon = canon
                    break

        if matched_canon is not None:
            add_t(matched_canon)
            for s in TOPIC_SYNONYMS.get(matched_canon, []):
                add_t(s)
                if len(normalize_match_text(s)) >= 6 and s.lower() not in SHORT_ACRONYMS:
                    add_s(s)
            for sp in STEM_FALLBACK_PHRASES.get(matched_canon, []):
                add_s(sp)

    return topic_terms, stem_phrases


def detect_topics_in_prompt(prompt_lower: str) -> list[str]:
    """Detect canonical topic keys mentioned in prompt using strict word boundaries."""
    matched: list[str] = []
    # Check longest phrases first to avoid redundant subset triggers.
    for canon, syns in TOPIC_SYNONYMS.items():
        if any(has_term(prompt_lower, s) for s in syns) or has_term(prompt_lower, canon):
            matched.append(canon)
    # If both "data interpretation" and "di" triggered, it's already deduped by canon key.
    # Avoid false "discount" triggering "profit and loss" or vice versa — keep exact user mentions.
    return matched


def detect_return_all(prompt_lower: str, has_explicit_count: bool) -> bool:
    """Return True when the user wants every matching question rather than a fixed sample."""
    if has_explicit_count:
        return False
    # If user explicitly asks for a full mock / tier paper, keep standard mock count (not ALL).
    if any(w in prompt_lower for w in ("full mock", "full paper", "tier 1", "tier-1", "tier 2", "cbt 1", "cbt-1")):
        return False
    return True


def infer_marking_scheme(exams: list[str], prompt_lower: str) -> tuple[float, float]:
    """Return exam-accurate (correct_score, negative_score)."""
    ex_set = {e.lower() for e in exams}
    if "tier 2" in prompt_lower or "tier-2" in prompt_lower or "mts" in ex_set:
        return (3.0, 1.0)
    if ex_set & RRB_EXAM_IDS or ("rrb" in prompt_lower or "ntpc" in prompt_lower or "railway" in prompt_lower):
        return (1.0, 0.33)
    if ex_set & {"cpo", "steno", "delhi-police", "dp-head-constable"}:
        return (1.0, 0.25)
    return (2.0, 0.5)


def question_has_diagram(body: dict[str, Any]) -> bool:
    """Return True if a question body contains images, SVG diagrams, or chart markers."""
    for key in ("question_image", "image", "img", "diagram"):
        if body.get(key):
            return True
    parts: list[str] = []
    for f in ("question", "option_1", "option_2", "option_3", "option_4"):
        val = body.get(f)
        if isinstance(val, dict):
            parts.append(str(val.get("en") or ""))
            parts.append(str(val.get("hi") or ""))
        elif val:
            parts.append(str(val))
    blob = " ".join(parts).lower()
    return ("<img" in blob) or ("data:image/" in blob) or ("<svg" in blob)


def match_question_topic(
    body: dict[str, Any],
    topic_terms: list[str],
    stem_phrases: list[str],
    stem_en_lower: str | None = None,
) -> str | None:
    """Return 'topic' (exact topic tag), 'stem' (unambiguous stem phrase), or None."""
    if not topic_terms and not stem_phrases:
        return "all"

    q_tp = str(body.get("topic") or "").strip()
    if q_tp and any(has_term(q_tp, t) for t in topic_terms):
        return "topic"

    q_en = stem_en_lower if stem_en_lower is not None else clean_html_text(body.get("question"))
    if q_en and stem_phrases:
        for sp in stem_phrases:
            if has_term(q_en, sp):
                return "stem"
    return None
