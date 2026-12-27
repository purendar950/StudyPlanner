"""Parse study turns without sending the conversation or private banks to a model."""
import re
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.services.question_finder import _clean, _terms, _TOKEN


class Draft(BaseModel):
    topic: str = Field(default="", max_length=600)
    subject: Literal["ALL", "English", "Maths", "Reasoning", "General Awareness"] = "ALL"
    exam: str = Field(default="", max_length=50)
    year: str = Field(default="", max_length=4)
    count: int = Field(default=10, ge=1, le=100)
    minutes: int = Field(default=0, ge=0, le=300)
    skip: bool = False
    run: Literal["practice", "practice_notimer", "cbt"] = "practice_notimer"


class Turn(BaseModel):
    message: str = Field(min_length=1, max_length=600)
    draft: Draft | None = None
    intent: Literal["auto", "quiz", "ask", "teacher", "progress"] = "auto"


_QUIZ = re.compile(r"\b(?:quiz|mock(?: test)?|practice|test|drill|pyqs|questions|mcqs|sawal|sawaal|अभ्यास|क्विज़?|टेस्ट|सवाल|प्रश्न)\b")
_COUNT = re.compile(r"(?<![\d.])(\d+)[ -]*(?:questions?|ques|qs?|pyqs?|mcqs?|sawaal|sawal|प्रश्न|सवाल|का टेस्ट|question quiz)\b")
_DURATION = re.compile(r"(?<![\d.])(\d+)\s*(?:mins?|minutes?|मिनट)\b")
_SKIP = re.compile(r"\b(?:exclude|skip|remove|hide|avoid|without)\s+(?:my |the |already |previously )*(?:attempted|answered|solved)|\b(?:unattempted|unseen)\b|(?:attempt|solve|हल).*?(?:hatao|hata do|हटा|छोड़)")
_ALL = re.compile(r"\b(?:include|allow|keep)\s+(?:my |already )*(?:attempted|answered|solved)")
_EXAMS = {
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
_FILLER = re.compile(r"\b(?:please|give me|show me|find me|make me|make it|make that|make a|create a|build a|give|show|find|create|build|make|generate|prepare|start|practice|quiz|test|mock|drill|from|for|only|just|instead|with|of|on|in|to|and|me|the|a|my|it|this|these|that|them|topic|set|use|now|same|change|switch|pyqs?|questions?|mcqs?|qs|sirf|mujhe|ke|ki|ka|par|do|banao|dikhao|sawal|sawaal|dijiye|chahiye|jo|hain|unko|सिर्फ|से|पर|के|की|का|दो|बनाओ|मुझे|प्रश्न|सवाल|अभ्यास|टेस्ट|क्विज़?)\b")


def plan(turn: Turn) -> tuple[str, Draft]:
    text = " ".join(turn.message.lower().translate(str.maketrans("०१२३४५६७८९", "0123456789")).split())
    previous = turn.draft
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
        elif re.search(r"\b(?:current affairs|news)\b", phrase):
            kind = "news"
            phrase = re.sub(r"\b(?:current affairs|news|about|on|for|latest)\b", " ", phrase)
        elif re.search(r"^(?:meaning of|define|definition of)\s", phrase):
            kind = "word"
            phrase = re.sub(r"^(?:meaning of|define|definition of)\s+", "", phrase)
        return kind, Draft(topic=" ".join(phrase.split()).strip(" ?"))
    draft = previous.model_copy() if previous else Draft()
    if re.search(r"\b(?:hard|easy|medium|difficult|tier[ -]?(?:[12]|ii?)|difficulty)\b", text):
        raise HTTPException(400, "This preview cannot verify tier or difficulty. Try a topic, exam and year.")
    if re.search(r"\b(?:all|any) exams?\b", text):
        draft.exam = ""
        text = re.sub(r"\b(?:all|any) exams?\b", "", text)
    if re.search(r"\b(?:all|any) years?\b", text):
        draft.year = ""
        text = re.sub(r"\b(?:all|any) years?\b", "", text)
    exams = _EXAM.findall(text)
    if len(exams) > 1:
        raise HTTPException(400, "Choose one exam or board per quiz.")
    if exams:
        draft.exam = next(k for k,v in _EXAMS.items() if re.fullmatch(v, exams[0]))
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
    years = _YEAR.findall(text)
    if len(years) > 1:
        raise HTTPException(400, "Choose one exam year at a time.")
    if years:
        draft.year = years[0]
        text = _YEAR.sub(" ", text)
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
    topic = " ".join(_FILLER.sub(" ", text).split()).strip(" ,:;.!?–-।")
    subject = re.search(r"\b(english|maths?|quantitative aptitude|reasoning|general awareness|gk)\b", topic)
    if subject:
        draft.subject = {"english":"English", "reasoning":"Reasoning", "general awareness":"General Awareness",
                         "gk":"General Awareness"}.get(subject[1],"Maths")
        topic = (topic[:subject.start()] + topic[subject.end():]).strip()
        if not topic and not previous:
            raise HTTPException(400, "Add a topic within that subject, such as synonyms, discount or history.")
    elif topic and not update:
        draft.subject = "ALL"
    if topic:
        draft.topic = topic
    if len(draft.topic) < 2 or not _terms(_TOKEN.findall(_clean(draft.topic))):
        raise HTTPException(400, "Which topic should I use? Try ‘10 questions on discount’.")
    if len(_TOKEN.findall(_clean(draft.topic))) > 50:
        raise HTTPException(400, "Please use a shorter quiz topic.")
    return "quiz", draft
