from copy import deepcopy
from typing import Any

LANG_FIELDS = ("question", "option_1", "option_2", "option_3", "option_4", "solution_text")
STR_FIELDS = (
    "option_5",
    "option_image_1",
    "option_image_2",
    "option_image_3",
    "option_image_4",
    "option_image_5",
    "question_image",
    "solution_image",
    "solution_video",
)


def _fill_lang(val: Any) -> Any:
    if val is None:
        return {"en": "", "hi": ""}
    if isinstance(val, dict):
        return {"en": val.get("en", ""), "hi": val.get("hi", ""), **{k: v for k, v in val.items() if k not in ("en", "hi")}}
    return val


def assemble_question_bank_v4(
    manifest: dict[str, Any],
    question_bank: dict[str, dict[str, Any]],
    section_filter: str | None = None,
    allow_missing: bool = False,
    include_answers: bool = True,
) -> dict[str, Any]:
    """Hydrate Question Bank v4 manifest + packs into full {meta, sections} payload (optionally withholding keys)."""
    meta = deepcopy(manifest.get("meta") or {})
    raw_sections: dict[str, Any] = manifest.get("sections") or {}

    order: list[str] = list(meta.get("section_order") or [])
    ordered_names = [n for n in order if n in raw_sections] + [n for n in raw_sections if n not in order]
    if section_filter:
        ordered_names = [n for n in ordered_names if n.lower() == section_filter.lower()]
        if not ordered_names:
            raise KeyError(f"Section '{section_filter}' not found")

    sections_out: dict[str, Any] = {}
    for sec_name in ordered_names:
        sec_val = raw_sections[sec_name]
        items = sec_val if isinstance(sec_val, list) else sec_val.get("questions", [])
        hydrated: list[dict[str, Any]] = []

        for entry in items:
            lid, quid = entry[0], entry[1]
            q_body = question_bank.get(quid)
            if not q_body:
                if allow_missing:
                    continue
                raise KeyError(f"Question {quid} missing from question bank")

            q = deepcopy(q_body)
            q["id"] = lid
            q["quid"] = quid
            q["quiz_id"] = meta.get("id")

            c_score = entry[2] if len(entry) >= 3 and entry[2] is not None else meta.get("correct_score", 2)
            n_score = entry[3] if len(entry) >= 4 and entry[3] is not None else meta.get("negative_score", 0.5)
            q["correct_score"] = c_score
            q["negative_score"] = n_score

            if len(entry) >= 5 and isinstance(entry[4], dict):
                for k, v in entry[4].items():
                    if v is None:
                        q.pop(k, None)
                    else:
                        q[k] = v

            for f in LANG_FIELDS:
                q[f] = _fill_lang(q.get(f))
            for f in STR_FIELDS:
                q.setdefault(f, "")

            if not include_answers:
                q["answer"] = ""
                q["solution_text"] = {"en": "", "hi": ""}
                q["solution_image"] = ""
                q["solution_video"] = ""

            hydrated.append(q)

        if isinstance(sec_val, list):
            sections_out[sec_name] = hydrated
        else:
            sec_copy = deepcopy(sec_val)
            sec_copy["questions"] = hydrated
            sections_out[sec_name] = sec_copy
            if section_filter and sec_val.get("time_seconds"):
                meta["duration_seconds"] = int(sec_val["time_seconds"])

    if section_filter:
        total_q = sum(len(v if isinstance(v, list) else v.get("questions", [])) for v in sections_out.values())
        meta["total_questions"] = total_q

    return {"meta": meta, "sections": sections_out}


def parse_response_stream(stream: str) -> list[tuple[str, int, bool]]:
    """Decode 'ans:time[:Y]|...' wire format."""
    if not stream:
        return []
    parsed: list[tuple[str, int, bool]] = []
    for token in stream.split("|"):
        parts = token.split(":")
        ans = parts[0] if parts else "0"
        try:
            t_sec = int(parts[1]) if len(parts) > 1 and parts[1] else 0
        except ValueError:
            t_sec = 0
        is_marked = len(parts) > 2 and parts[2] == "Y"
        parsed.append((ans, t_sec, is_marked))
    return parsed
