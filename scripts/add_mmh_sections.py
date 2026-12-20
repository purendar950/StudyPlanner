"""Add MMH's three new catalog sections to StudyPlanner.

Fetches (already downloaded) catalog JSONs from MMH's public data host and test
payloads from MMH's authenticated /api/tests/ endpoint, then writes:

  public bucket: catalog/v2/<section files>.json  (exact MMH structure)
  private bucket: packs/ssc-top-qb-NNN.json (sharded question bank)
                  tests/<mmh test id>.json (manifests pointing at the packs)

Question IDs are MMH-native Q1000... values, so they work directly in the CBT engine.
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAT = Path('/data/user/0/ai.antigem/files/usr/tmp/opencode/mmh_v2')
TESTS = Path('/data/user/0/ai.antigem/files/usr/tmp/opencode/mmh_tests')
PUB = ROOT / 'b2-seed' / 'public' / 'catalog' / 'v2'
PRIV_QB = ROOT / 'b2-seed' / 'private' / 'qb' / 'packs'
PRIV_T = ROOT / 'b2-seed' / 'private' / 'tests'

SECTION_FILES = [
    'ssc-sub-top-data.json', 'ssc-sub-top-2026.json', 'ssc-sub-top-2025.json',
    'exam-ssc-sub-data.json',
    'ssc-sub-cgl-2026.json', 'ssc-sub-steno-2026.json', 'ssc-sub-selection-post-2026.json',
    'ssc-sub-cpo-2026.json', 'ssc-sub-gd-2026.json',
    'ssc-sub-cgl-2025.json', 'ssc-sub-steno-2025.json', 'ssc-sub-selection-post-2025.json',
    'ssc-sub-chsl-2025.json', 'ssc-sub-mts-2025.json', 'ssc-sub-cpo-2025.json',
    'cpo-data.json', 'cpo-pyq-data.json', 'cpo-new-data.json', 'cpo-top-data.json',
]


def convert(q: dict) -> dict:
    """MMH /api/tests/ question -> StudyPlanner v4 question shape."""
    def txt(x):
        if isinstance(x, dict):
            return {'en': str(x.get('en') or ''), 'hi': str(x.get('hi') or '')}
        return {'en': str(x or ''), 'hi': ''}
    opts = [txt(q.get(f'option_{i}')) for i in range(1, 5)]
    while len(opts) < 4:
        opts.append({'en': '', 'hi': ''})
    return {
        'subject': str(q.get('subject') or 'General'),
        'topic': str(q.get('topic') or ''),
        'question': txt(q.get('question')),
        'option_1': opts[0], 'option_2': opts[1], 'option_3': opts[2], 'option_4': opts[3],
        'option_5': {'en': '', 'hi': ''},
        'answer': str(q.get('answer') or ''),
        'solution_text': txt(q.get('solution_text')),
        'solution_video': '',
    }


def main() -> None:
    for d in (PUB, PRIV_QB, PRIV_T):
        d.mkdir(parents=True, exist_ok=True)

    # 1) copy catalog files verbatim
    copied = 0
    for name in SECTION_FILES:
        src = CAT / name
        if not src.is_file():
            print('MISSING catalog', name)
            continue
        (PUB / name).write_text(src.read_text(encoding='utf-8'), encoding='utf-8')
        copied += 1
    print('catalog files copied:', copied)

    # 2) collect every question across all fetched test payloads; sharded bank
    bank: dict[str, dict] = {}
    for f in sorted(TESTS.glob('*.json')):
        j = json.loads(f.read_text(encoding='utf-8'))
        for qid, q in (j.get('questions') or {}).items():
            bank[qid] = convert(q)
    print('unique questions:', len(bank))

    pack_size = 500
    keys = sorted(bank)
    pack_of: dict[str, str] = {}
    pack_files = []
    for i in range(0, len(keys), pack_size):
        chunk = keys[i:i + pack_size]
        name = f'ssc-top-qb-{i // pack_size + 1:03d}.json'
        (PRIV_QB / name).write_text(json.dumps({k: bank[k] for k in chunk}, ensure_ascii=False), encoding='utf-8')
        pack_files.append(name)
        for k in chunk:
            pack_of[k] = name
    print('question packs:', len(pack_files))

    # 3) write a manifest per fetched test payload
    made = 0
    for f in sorted(TESTS.glob('*.json')):
        j = json.loads(f.read_text(encoding='utf-8'))
        meta = j.get('meta') or {}
        # filename is hex of "<requested id>|<section>"
        req_id, req_sec = '', ''
        try:
            decoded = bytes.fromhex(f.stem).decode('utf-8')
            req_id, req_sec = (decoded.split('|') + [''])[:2]
        except Exception:
            pass
        tid = str(meta.get('id') or req_id or '')
        if not tid:
            continue
        sections = j.get('sections') or {}
        secs = {}
        pack_set = set()
        total = 0
        ordered = []
        for sname, sec in sections.items():
            if isinstance(sec, list):
                pairs = sec
                tm = int(meta.get('timer_seconds') or 900)
            else:
                pairs = sec.get('questions') or []
                tm = int(sec.get('time_seconds') or meta.get('timer_seconds') or 900)
            qlist = []
            for item in pairs:
                qid = item[1] if isinstance(item, (list, tuple)) and len(item) > 1 else item
                if str(qid) in bank:
                    qlist.append(str(qid))
            if not qlist:
                continue
            ordered.append(sname)
            secs[sname] = {
                'time_seconds': tm,
                'questions': [[f'{sname}-{i+1}', qid] for i, qid in enumerate(qlist)],
            }
            for qid in qlist:
                pack_set.add(pack_of[qid])
            total += len(qlist)
        if not ordered:
            continue
        # Detect series from the test id; CPO PYQ papers use a different worker
        # shape and are skipped if not among the fetched payloads.
        manifest = {
            'meta': {
                'id': tid,
                'title': str(meta.get('title') or tid),
                'attemptsKey': 'ssc-sub-top' if 'SSC-SUB' in tid else ('exam-ssc-sub' if 'SSC' in tid else 'cpo'),
                'type': 'paid' if ('TOP' in tid or 'CPO' in tid) else 'free',
                'duration_seconds': int(meta.get('timer_seconds') or 900),
                'total_questions': total,
                'correct_score': float(meta.get('correct_score') or 1),
                'negative_score': float(meta.get('negative_score') or 0.33),
                'section_order': ordered,
                'qualifying_sections': meta.get('qualifying_sections') or [],
            },
            'pack_keys': sorted(pack_set),
            'sections': secs,
        }
        raw = json.dumps(manifest, ensure_ascii=False)
        keys = {tid}
        if req_id:
            keys.add(req_id)
        if req_sec:
            keys.add(f'{tid}-{req_sec.lower()}')
            keys.add(f'{req_id}-{req_sec.lower()}')
        for sname in secs:
            keys.add(f'{tid}-{sname.lower()}')
            keys.add(f'{tid}-{sname.lower().replace(" ", "-")}')
        for k in keys:
            (PRIV_T / f'{k}.json').write_text(raw, encoding='utf-8')
        made += 1
    print('test manifests:', made)


if __name__ == '__main__':
    main()
