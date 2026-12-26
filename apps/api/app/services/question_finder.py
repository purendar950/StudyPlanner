"""Rank PYQs by a literal stem fragment or by a description of the question."""

from __future__ import annotations

import html
import re
import unicodedata
from dataclasses import dataclass

from app.services.builder_matcher import TOPIC_SYNONYMS

# Both raw HTML and escaped HTML occur in the packs. Strip exam citations before
# matching so dates, paper names and shift numbers can't satisfy a query.
_TAG = re.compile(r"</?[a-zA-Z][^<>]*>")
_CITATION = re.compile(r"\[\s*(?:SSC|RRB|RRC|UPSC|UPP|IBPS|SBI)\b[^\]]{0,150}\]", re.I)
_EXAM = re.compile(
    r"\b(?:ssc|rrb|rrc|upsc|upp|ibps|sbi|cgl|chsl|cpo|mts|steno|gd|je|alp|ntpc(?:\s+(?:ug|graduate))?|group[ -]d)\b"
    r"(?:\s+tier[ -]?[12i]+\b)?(?:\s*[-,·]?\s*20\d\d\b)?"
)
_TOKEN = re.compile(r"\d+(?:\.\d+)?|[\w\u0900-\u0963\u0971-\u097f]+|[+%×÷/=<>^−-]")
_TRANSLATE = str.maketrans("०१२३४५६७८९−*／", "0123456789-×/")
_STOP = frozenset("""
    a an the and or of with to in on for from by at about as if is are were was be being been
    it this that these those i me my we you he she his her they their its has have had can do
    did does will would should could please want need give show get fetch list search find all
    similar related like type types based involving asks asked include including contains containing
    question questions ques problem problems pyq pyqs mcq mcqs previous year paper exam shift
    where when which who whose what how why following given correct choose answer calculate value
    then there such some any one only simplify evaluate same
    एक में का की के को से पर लिए और या है हैं था थी थे हो यदि तो यह वह उसे किस किसने कौन क्या
    कितनी कितना कितने निम्नलिखित बताइए ज्ञात करें करो करता करती वाले वाली मुझे ऐसे सभी प्रश्न
    प्रश्नों सवाल दिखाओ दिखाएं खोजें
""".split())
# Inflections and equivalents common in English and Hindi stems. These never
# change literal mode. Other alternatives are supplied per search by the caller.
_ALIASES = {
    word: group.split()[0]
    for group in (
        "author authors wrote write written writer authored लेखक लिखी लिखा रचित",
        "train trains ट्रेन रेल रेलगाड़ी रेलगाडी",
        "platform platforms प्लेटफॉर्म प्लेटफ़ॉर्म प्लेटफार्म",
        "cross crosses crossed crossing pass passes passed passing पार",
        "profit profits gain gains लाभ मुनाफा",
        "loss losses हानि नुकसान",
        "discount discounts rebate rebates छूट बट्टा",
        "successive consecutive double repeated क्रमिक लगातार दोहरी",
        "price prices मूल्य कीमत",
        "cost क्रय लागत",
        "selling sell sells sold विक्रय",
        "marked अंकित",
        "shopkeeper दुकानदार",
        "speed गति चाल",
        "second seconds सेकंड सेकण्ड",
        "% percent percentage प्रतिशत",
        "/ ÷",
    )
    for word in group.split()
}
_OPERATORS = frozenset("+×÷/=<>^-%")


def _clean(raw: str) -> str:
    if "&" in raw:
        raw = html.unescape(html.unescape(raw))
    if "<" in raw:
        raw = _TAG.sub(" ", raw)
    if "[" in raw:
        raw = _CITATION.sub(" ", raw)
    text = raw.casefold()
    if not text.isascii():
        text = unicodedata.normalize("NFC", text).translate(_TRANSLATE)
    if "," in text:
        text = re.sub(r"(?<=\d),(?=\d{3}\b|\d{2},\d)", "", text)
    return re.sub(r"(?<=[a-z]{2})-(?=[a-z]{2})", " ", text) if "-" in text else text


def _texts(field: object) -> list[str]:
    if isinstance(field, dict):
        return [v for v in (field.get("en"), field.get("hi")) if isinstance(v, str) and v]
    return [field] if isinstance(field, str) and field else []


def _terms(words: list[str]) -> frozenset[str]:
    terms = {_ALIASES.get(word, word) for word in words if word not in _STOP}
    if "discount" in terms:
        for i, word in enumerate(words[:-1]):
            if word in ("2", "two", "दो", "second", "another", "further", "additional") and (
                _ALIASES.get(words[i + 1]) in ("discount", "successive")
            ):
                terms.add("successive")
                terms.discard(word)
    return frozenset(terms)


# A chapter suggested by AI may improve paper selection, but it cannot
# substitute for the more specific description in a question-level match.
_CHAPTERS = frozenset(
    _terms(_TOKEN.findall(title))
    for titles in TOPIC_SYNONYMS.values() for title in titles
)


def _expression(tokens: list[str]) -> str:
    return " ".join(_ALIASES.get(t, t) for t in tokens if t not in _STOP)


@dataclass(frozen=True, slots=True)
class QuestionSearch:
    mode: str
    phrase: str
    terms: frozenset[str]
    expression: str
    concepts: tuple[frozenset[str], ...]


def prepare_search(query: str, mode: str, concepts: list[str]) -> QuestionSearch:
    """Prepare once, then reuse the result for every candidate in the packs."""
    text = _clean(query.strip())
    phrase = " ".join(_TOKEN.findall(text))
    tokens = _TOKEN.findall(_EXAM.sub(" ", text))
    terms = _terms(tokens)
    expression = _expression(tokens) if all(t in _OPERATORS or t[0].isdigit() for t in terms) else ""
    # E.g. "profit and loss questions with double discount" names a chapter
    # and a much narrower pattern. The chapter alone must never be sufficient.
    if {"profit", "loss"} < terms and terms - {"profit", "loss", "%"}:
        terms = terms - {"profit", "loss"}
    alternatives = {
        _terms(_TOKEN.findall(_clean(value[:120])))
        for value in concepts[:12] if isinstance(value, str)
    }
    concepts_to_match = tuple(
        alt for alt in alternatives
        if alt - terms and (len(terms) == 1 or (len(alt) >= 2 and alt not in _CHAPTERS))
    )
    return QuestionSearch(mode, phrase, terms, expression, concepts_to_match)


def rank_question(search: QuestionSearch, body: dict) -> int:
    """Return 100 for a contiguous stem match, 1–99 for similar, or 0 for a miss."""
    if not search.phrase or (search.mode == "similar" and not search.terms):
        return 0
    words = []
    math_match = False
    for raw in _texts(body.get("question")):
        tokens = _TOKEN.findall(_clean(raw[:16000]))
        if f" {search.phrase} " in f" {' '.join(tokens)} ":
            return 100
        if search.expression:
            math_match |= f" {search.expression} " in f" {_expression(tokens)} "
        words.extend(tokens)
    if not words or search.mode != "similar":
        return 0

    # Preserve operand order and repeated numbers, even in similar mode.
    if search.expression:
        return 85 if math_match else 0
    stem = _terms(words)
    query = search.terms

    metadata = _texts(body.get("topic"))
    tags = body.get("tags")
    for tag in (tags[:16] if isinstance(tags, list) else [tags]):
        metadata.extend(_texts(tag))
    labels = _terms(_TOKEN.findall(_clean(" ".join(value[:160] for value in metadata))))
    hits = query & stem
    label_hits = (query - hits) & labels
    matched = [alt for alt in search.concepts if alt <= stem]
    # Require all terms for short descriptions (e.g. train + cross + platform).
    # Allow longer pasted fragments to vary in up to a quarter of their terms.
    required = len(query) - len(query) // 4
    if len(hits) + len(label_hits) >= required and (hits or query <= labels):
        return min(99, (90 * len(hits) + 50 * len(label_hits)) // len(query) + 3 * len(matched))

    # Each alternative must stand on its own. Combining unrelated hints can
    # give a high score to a different question from the same chapter.
    if any(len(alt) >= required for alt in matched):
        return 55 + 20 * len(hits) // len(query)
    return 0


def index_words(body: dict) -> set[str]:
    """Superset of exact tokens, canonical terms and metadata used by rank_question."""
    words = []
    for raw in _texts(body.get("question")):
        words.extend(_TOKEN.findall(_clean(raw[:16000])))
    labels = _texts(body.get("topic"))
    tags = body.get("tags")
    for tag in (tags[:16] if isinstance(tags, list) else [tags]):
        labels.extend(_texts(tag))
    metadata = _TOKEN.findall(_clean(" ".join(value[:160] for value in labels)))
    return set(words) | _terms(words) | _terms(metadata)


def index_needles(search: QuestionSearch) -> list[str]:
    """One required token for exact/expressions, any matching term for similar search."""
    if search.mode == "exact":
        words = search.phrase.split()
        return [max(words, key=len)] if words else []
    if search.expression:
        return [max(search.expression.split(), key=len)]
    return sorted(search.terms.union(*search.concepts))
