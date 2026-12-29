"""Parse study turns without sending the conversation or private banks to a model."""
import re
from difflib import get_close_matches
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.services.news_search import is_news_request
from app.services.question_finder import _clean, _terms, _TOKEN


class Draft(BaseModel):
    topic: str = Field(default="", max_length=600)
    subject: Literal["ALL", "English", "Maths", "Reasoning", "General Awareness"] = "ALL"
    exam: str = Field(default="", max_length=50)
    year: str = Field(default="", max_length=4)
    count: int = Field(default=10, ge=1, le=100)
    exams: list[str] = Field(default_factory=list, max_length=12)
    years: list[str] = Field(default_factory=list, max_length=20)
    difficulty: Literal["all", "easy", "medium", "hard", "adaptive"] = "all"
    tier: Literal["", "1", "2"] = ""
    library: Literal["", "saved", "mistakes", "weak", "slow", "yesterday"] = ""
    unique: bool = False
    repeated: bool = False
    diagram: bool = False
    anchor: str = Field(default="", max_length=160)
    minutes: int = Field(default=0, ge=0, le=300)
    skip: bool = False
    run: Literal["practice", "practice_notimer", "cbt"] = "practice_notimer"


class Turn(BaseModel):
    message: str = Field(min_length=1, max_length=600)
    draft: Draft | None = None
    offset: int = Field(default=0, ge=0)
    anchor: str = Field(default="", max_length=160)
    concepts: list[str] = Field(default_factory=list, max_length=4)
    scanMode: Literal["pattern", "similar"] = "pattern"
    intent: Literal["guided", "scan", "auto", "quiz", "ask", "teacher", "progress", "mistake"] = "auto"


_QUIZ = re.compile(r"\b(?:quiz|mock(?: test)?|practice|test|drill|pyqs|questions|mcqs|sawal|sawaal|अभ्यास|क्विज़?|टेस्ट|सवाल|प्रश्न)\b")
_COUNT = re.compile(r"(?<![\d.])(\d+)[ -]*(?:questions?|ques|qs?|pyqs?|mcqs?|sawaal|sawal|प्रश्न|सवाल|का टेस्ट|question quiz)\b")
_DURATION = re.compile(r"(?<![\d.])(\d+)\s*(?:mins?|minutes?|मिनट)\b")
_SKIP = re.compile(r"\b(?:exclude|skip|remove|hide|avoid|without)\s+(?:my |the |already |previously )*(?:attempted|answered|solved)|\b(?:unattempted|unseen)\b|(?:attempt|solve|हल).*?(?:hatao|hata do|हटा|छोड़)")
_ALL = re.compile(r"\b(?:include|allow|keep)\s+(?:my |already )*(?:attempted|answered|solved)")
_EXAMS = {
    "ssc-top": r"ssc top(?: questions?)?",
    "rrb-sub-top": r"(?:rrb|railway) top(?: questions?)?",
    "atoz-v": r"a\s*(?:-|–|to)\s*z vocab(?:ulary)?",
    "rrb-technician-gr1": r"(?:rrb )?technician (?:grade|gr) (?:1|i)\b",
    "rrb-technician-gr3": r"(?:rrb )?technician (?:grade|gr) (?:3|iii)\b",
    "rrb-section-controller": r"(?:rrb )?section controller",
    "ntpc-ug": r"(?:rrb )?ntpc (?:ug|undergraduate)", "ntpcg": r"(?:rrb )?ntpc (?:graduate|grad)",
    "ntpc": r"(?:rrb )?ntpc", "group-d": r"(?:rrb )?group[ -]d", "rrb-je": r"rrb je",
    "alp": r"(?:rrb )?alp", "je": r"ssc je", "gd": r"(?:ssc )?gd(?: constable)?",
    "selection-post": r"(?:ssc )?selection post", "delhi-police": r"delhi police(?: constable)?",
    **{x: rf"(?:ssc )?{x}" for x in ("cgl", "chsl", "mts", "cpo", "steno")},
    "ssc": "ssc", "railway": "rrb|railways?",
}
_EXAM = re.compile(r"\b(?:" + "|".join(_EXAMS.values()) + r")\b")
_YEAR = re.compile(r"\b(20[12]\d)\b")
_FOLLOW = re.compile(r"^(?:now |and |instead |also )?(?:only |just |sirf |सिर्फ |make (?:that|it) |change |switch |same |set |use |instead |with |without |for |skip |exclude |include |timed|untimed|cbt|start\b)")
_FILLER = re.compile(r"\b(?:please|give me|show me|find me|make me|make it|make that|make a|create a|build a|give|show|find|create|build|make|generate|prepare|start|practice|quiz|test|mock|drill|from|for|only|just|instead|with|of|on|in|to|and|me|the|a|my|it|this|these|that|them|topic|set|use|now|same|change|switch|pyqs?|questions?|mcqs?|qs|sirf|mujhe|ke|ki|ka|par|do|banao|dikhao|sawal|sawaal|dijiye|chahiye|jo|hain|unko|se|bana|bnao|bna|karo|karwao)\b")


def plan(turn: Turn) -> tuple[str, Draft]:
    text = " ".join(turn.message.lower().translate(str.maketrans("०१२३४५६७८९", "0123456789")).split())
    previous = turn.draft
    if turn.intent == "quiz" or (turn.intent == "auto" and _QUIZ.search(text)):
        corrections = "discount percentage reasoning algebra geometry trigonometry probability history biology chemistry physics synonyms antonyms vocabulary railway".split()
        def correct(match):
            word = match[0]
            return next(iter(get_close_matches(word, corrections, n=1, cutoff=.84)), word)
        text = re.sub(r"\b[a-z]{5,}\b", correct, text)
        text = re.sub(r"(\d{4})\s*से\s*(\d{4})", r"\1 to \2", text)
        text = re.sub(r"सबसे (?:ज्यादा|ज़्यादा)|होने वाले|कल की गलतियों|धीमे सवाल|कमज़ोर विषयों",
                      lambda m: {"कल की गलतियों":"yesterday mistakes", "धीमे सवाल":"slow questions",
                                 "कमज़ोर विषयों":"weak topics"}.get(m[0]," "), text)
        text = re.sub(r"(\d{1,3})\s+(?:कठिन|आसान)\s+(?:प्रश्न|सवाल)", lambda m: ("hard " if "कठिन" in m[0] else "easy ")+m[1]+" questions", text)
        text = re.sub(r"\b(\d{1,3})\s+((?:(?:unique|hard|easy|medium|repeated|adaptive|most repeated) )+)(questions?|pyqs?|mcqs?|सवाल|प्रश्न)",r"\2\1 questions",text)

        for word, target in {
            "डिस्काउंट":"discount", "लाभ और हानि":"profit and loss", "प्रतिशत":"percentage",
            "चक्रवृद्धि ब्याज":"compound interest", "साधारण ब्याज":"simple interest",
            "कठिन":"hard", "आसान":"easy", "गलतियों":"mistakes", "कमजोर विषयों":"weak topics",
            "मेरी":"my", "मेरे":"my", "समान":"similar", "बनाइए":"बनाओ",
        }.items():
            text = text.replace(word, target)
        text = re.sub(r"(?<!\S)(?:मेरी|मुझे|दो|बनाओ|के|से|पर|की|का)(?=\s|[?।,]|$)", " ", text).strip()
        text = re.sub(r"(\d+)\s*(?:सवाल|प्रश्न|क्विज़?|टेस्ट)(?=\s|[?।,]|$)", r"\1 questions", text)
        text = re.sub(r"\b(\d{1,3})\s+(?:quiz|test|problems?)\b", r"\1 questions", text)
        text = re.sub(r"^(?:start|launch|please start|give me|make me|prepare|create|build)\s+(?:a\s+)?(?=\d{1,3}\s)", "", text)

    personal = re.fullmatch(r"(?:search|look in|find in|show|check) my (?:notes|courses)(?: for| about| on)?[ :]+(.+)", text)
    if personal and turn.intent != "quiz":
        return "personal", Draft(topic=personal[1].strip())
    count = _COUNT.search(text)
    # In "20 SSC CGL discount questions" the count is separated from the noun.
    # Don't consume percentages, amounts, exam years or a time limit as counts.
    if not count and _QUIZ.search(text):
        count = re.search(
            r"^(?:please )?(?:(?:give|show|find|get|create|build|make|generate|prepare) (?:me |a )?)?"
            r"(\d{1,3})\s+(?!%|percent\b|rs\b|rupees\b|min(?:ute)?s?\b|km\b|kg\b)", text,
        )
    if count:
        text = text[:count.start()] + " " + text[count.end():]
    duration = _DURATION.search(text)
    update = bool(previous and (text in ("all exams", "all years", "any exam", "any year") or _FOLLOW.search(text) or _SKIP.search(text) or _ALL.search(text)
                                or _EXAM.fullmatch(text) or _YEAR.fullmatch(text)
                                or _DURATION.fullmatch(text) or text.isdigit()))
    quiz = turn.intent == "quiz" or (turn.intent == "auto" and (count or update or _QUIZ.search(text)))
    if turn.intent == "ask" or not quiz:
        phrase = re.sub(r"^(?:(?:please |can you )?(?:show me|give me|explain|tell me about|find|show|tell me)\s+)", "", text)
        phrase = re.sub(r"\s+in (?:hindi|english|hinglish)$", "", phrase)
        phrase = re.sub(r"\b(?:kisne likh[ia]|ke lekhak(?: kaun hai)?)\b", "author", phrase)
        phrase = re.sub(r"(?<!\S)(?:किसने लिखा|किसने लिखी|के लेखक कौन हैं|के लेखक कौन है)(?=\s|[?।]|$)", "author", phrase)
        kind = "ask"
        if re.search(r"\b(?:formulas?|formulae|सूत्र)\b", phrase):
            kind = "formula"
            phrase = re.sub(r"\b(?:important|all|formulas?|formulae|sheet|सूत्र|for|of|on|the|ka|ke)\b", " ", phrase)
        elif is_news_request(phrase):
            kind = "news"
        elif re.search(r"^(?:meaning of|define|definition of)\s", phrase):
            kind = "word"
            phrase = re.sub(r"^(?:meaning of|define|definition of)\s+", "", phrase)
        return kind, Draft(topic=" ".join(phrase.split()).strip(" ?"))
    draft = previous.model_copy() if previous else Draft()
    if turn.anchor:
        draft.anchor = turn.anchor
        text = re.sub(r"ऐसे ही|इसी तरह|जैसे|और|वाले", " ", text)
        text = re.sub(r"\b(?:similar|like|same pattern|same type|this one|that one|this|that|more)\b", " ", text)
    text = re.sub(r"\b(?:meri|mere|apni|apne|pichli|pichle)\b", " ", text)
    for lib, pattern in (
        ("yesterday", r"(?:yesterday(?:'s)?|kal ki)\s+(?:mistakes?|galtiyan|galtiyon|wrong answers?)"),
        ("mistakes", r"\b(?:mistakes?|galtiyo[nm]?|galtiyan|wrong answers?|incorrect answers?)\b"),
        ("weak", r"\b(?:weak(?:est)? (?:areas?|topics?|chapters?)|kamzor topics?)\b"),
        ("slow", r"\b(?:slow(?:est)?|time sinks?|slow[- ]solving)\b"),
        ("saved", r"\b(?:saved|bookmarked|bookmarks)\b"),
    ):
        if re.search(pattern, text):
            draft.library = lib
            text = re.sub(pattern, " ", text)
            break
    level = re.search(r"\b(hard|easy|medium|adaptive|difficult|all levels)\b", text)
    if level:
        draft.difficulty = {"difficult":"hard", "all levels":"all"}.get(level[1], level[1])
        text = text.replace(level[0]," ").replace("difficulty"," ")
    tier = re.search(r"\btier[ -]?(1|2|ii?)\b", text)
    if tier:
        draft.tier = "1" if tier[1] in ("1","i") else "2"
        text = text.replace(tier[0]," ")
    for key, pattern in (
        ("unique",r"\b(?:unique|distinct|one per pattern|type wise)\b"),
        ("repeated",r"\b(?:most (?:asked|frequent|repeated)|repeated|frequent|high frequency|repeat)\b"),
        ("diagram",r"\b(?:diagrams?|figures?|charts?|image based)\b"),
    ):
        if re.search(pattern, text):
            setattr(draft,key,True)
            text = re.sub(pattern," ",text)
    if re.search(r"\b(?:all|any) exams?\b", text):
        draft.exam, draft.exams = "", []
        text = re.sub(r"\b(?:all|any) exams?\b", "", text)
    if re.search(r"\b(?:all|any) years?\b", text):
        draft.year, draft.years = "", []
        text = re.sub(r"\b(?:all|any) years?\b", "", text)
    exams = list(dict.fromkeys(next(k for k,v in _EXAMS.items() if re.fullmatch(v, exam))
                               for exam in _EXAM.findall(text)))
    if exams:
        draft.exam, draft.exams = exams[0], exams[1:]
        text = _EXAM.sub(" ", text)
    if not count and previous:
        count = re.fullmatch(r"(?:(?:make it|make that|change to|set count to)\s+)?(\d{1,3})[.!]?", text.strip())
        if count:
            text = ""
    if count:
        draft.count = int(count[1])
    if duration:
        draft.minutes = int(duration[1])
        text = _DURATION.sub(" ", text)
        if draft.run == "practice_notimer":
            draft.run = "practice"
    if not 1 <= draft.count <= 100 or duration and not 1 <= draft.minutes <= 300:
        raise HTTPException(400, "Choose 1–100 questions and 1–300 minutes.")
    def expand_years(match):
        lo, hi = int(match[1]), int(match[2])
        if hi < lo:
            raise HTTPException(400, "Use an ascending year range.")
        return " ".join(str(y) for y in range(lo, hi+1))
    text = re.sub(r"\b(20[12]\d)\s*(?:to|through|se|से|–|—|-)\s*(20[12]\d)\b", expand_years, text)
    years = list(dict.fromkeys(_YEAR.findall(text)))
    if years:
        draft.year, draft.years = years[0], years[1:]
        text = _YEAR.sub(" ", text)
    text = re.sub(r"\b(?:tak|between|based|across|mix|include only)\b|तक", " ", text)
    text = re.sub(r"(?<!\w)[+&](?!\w)", " and ", text)
    if _SKIP.search(text):
        draft.skip = True
        text = _SKIP.sub("", text)
    elif _ALL.search(text):
        draft.skip = False
        text = _ALL.sub("", text)
    if re.search(r"\b(?:untimed|no timer|without timer)\b", text):
        draft.run, draft.minutes = "practice_notimer", 0
    elif re.search(r"\bcbt\b", text):
        draft.run = "cbt"
    elif re.search(r"\b(?:timed|practice)\b", text):
        draft.run = "practice" if duration or draft.minutes or "timed" in text else "practice_notimer"
    text = re.sub(r"\b(?:untimed|no timer|without timer|timed|cbt|in hindi|in english|exam year|exam|year)\b", "", text)
    text = re.sub(r"(?<!\S)(?:सिर्फ|से|पर|के|की|का|दो|बनाओ|मुझे|प्रश्न|सवाल|अभ्यास|टेस्ट|क्विज़?)(?=\s|[?।,]|$)", " ", text)
    text = re.sub(r"\b(?:get me|quiz me|related to|based on|please|asked|previous year)\b", " ", text)
    text = text.replace("simple and compound interest", "simple interest, compound interest")
    for phrase in ("profit and loss", "time and work", "time and distance", "ratio and proportion",
                   "pipes and cisterns", "boats and streams", "speed and distance", "height and distance"):
        text = text.replace(phrase, phrase.replace(" and ", " "))
    text = re.sub(r"(?<=\w)\s+(?:and|और|aur)\s+(?=\w)", ", ", text)
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"(?<!\S)(?:और|aur|दोहराए|वाले)(?!\S)", " ", text)
    topic = " ".join(_FILLER.sub(" ", text).split()).strip(" ,:;.!?–-।")
    subject = re.search(r"\b(english|maths?|quantitative aptitude|reasoning|general awareness|gk)\b", topic)
    if subject:
        draft.subject = {"english":"English", "reasoning":"Reasoning", "general awareness":"General Awareness",
                         "gk":"General Awareness"}.get(subject[1],"Maths")
        topic = (topic[:subject.start()] + topic[subject.end():]).strip()
        if not topic and not previous and not draft.exam and not draft.library:
            raise HTTPException(400, "Add a topic within that subject, such as synonyms, discount or history.")
    elif topic and not update:
        draft.subject = "ALL"
    if topic:
        draft.topic = topic
    if len(draft.topic)>600 or len(draft.exams)>12:
        raise HTTPException(400,"Use a shorter topic or fewer exams.")
    if not draft.topic and (draft.library or draft.anchor or draft.exam or draft.diagram):
        return "quiz", draft
    if len(draft.topic.split(",")) > 5:
        raise HTTPException(400, "Choose up to five topics at a time.")
    if len(draft.topic) < 2 or not _terms(_TOKEN.findall(_clean(draft.topic))):
        raise HTTPException(400, "Which topic should I use? Try ‘10 questions on discount’.")
    if len(_TOKEN.findall(_clean(draft.topic))) > 50:
        raise HTTPException(400, "Please use a shorter quiz topic.")
    return "quiz", draft
