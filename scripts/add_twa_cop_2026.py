"""Add the Target with Ankit 'UP Police Computer Operator 2026' mock series.

Reads captured attempt-analysis JSONs (app.targetwithankit.com), converts the
questions into StudyPlanner's v4 format, writes private packs + test manifests,
and adds a date-wise 2026 branch (year -> month -> tests) to the COP board.

Usage:
    python3 scripts/add_twa_cop_2026.py [--src DIR] [--upload]

--src     directory holding twa_att_<attempt>.json (default: opencode temp dir)
--upload  also push changed files to Backblaze B2 (needs B2_* env vars)
"""
from __future__ import annotations

import argparse
import json
import os
import re
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SRC = Path('/data/user/0/ai.antigem/files/usr/tmp/opencode')
V2 = ROOT / 'b2-seed/public/catalog/v2'
PRIV = ROOT / 'b2-seed/private'
BOARD = 'cop'
AK = 'upp-cop'
PACK_KEY = 'qb/packs/upp-cop-twa-2026-001.json'
SERIES_ID = 'twa-cop'
SERIES_TITLE = 'TWA COMPUTER OPERATOR 2026'
SERIES_FILE = V2 / 'twa-cop-data.json'
COP_BOARD_FILE = V2 / 'cop.json'

MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']


def clean_html(s: str) -> str:
    s = str(s or '')
    s = re.sub(r'<style[^>]*>.*?</style>', '', s, flags=re.S | re.I)
    s = re.sub(r'<script[^>]*>.*?</script>', '', s, flags=re.S | re.I)
    s = re.sub(r'\s(on\w+|href)\s*=\s*(["\']).*?\2', '', s, flags=re.I | re.S)
    return s.strip()


def txt(x) -> dict:
    if isinstance(x, dict):
        return {'en': clean_html(x.get('en') or ''), 'hi': clean_html(x.get('hi') or '')}
    return {'en': clean_html(x), 'hi': ''}


def qid_of(raw: str) -> str:
    return f'TWA-{raw}'


def convert(q: dict) -> dict:
    opts = []
    for o in q.get('options') or []:
        opts.append(txt(o.get('option')))
    while len(opts) < 4:
        opts.append({'en': '', 'hi': ''})
    return {
        'subject': 'Computer Operator',
        'topic': '',
        'question': txt(q.get('question')),
        'option_1': opts[0], 'option_2': opts[1], 'option_3': opts[2], 'option_4': opts[3],
        'option_5': {'en': '', 'hi': ''},
        'answer': str(q.get('answer') or ''),
        'solution_text': txt(q.get('solution_text')),
        'solution_video': '',
    }


def test_date(title: str) -> tuple[int, int, int]:
    """'Computer Operator 22 NOV 2026' -> (2026, 10, 22) for sorting."""
    m = re.search(r'(\d{1,2})\s+([A-Z]{3})\s+(\d{4})', title.upper())
    if not m:
        return (0, 0, 0)
    return (int(m.group(3)), MONTHS.index(m.group(2)) + 1 if m.group(2) in MONTHS else 1, int(m.group(1)))


DEFAULT_SECTIONS = [
    {'id': 'COMPUTER', 'name': 'Computer', 'backendName': 'Computer', 'qs': 80, 'time': '60 Min', 'marks': 100.0},
    {'id': 'GA', 'name': 'General Awareness', 'backendName': 'General Awareness', 'qs': 40, 'time': '30 Min', 'marks': 50.0},
    {'id': 'REASONING', 'name': 'Mental Reasoning and Intelligence', 'backendName': 'Mental Reasoning and Intelligence', 'qs': 40, 'time': '30 Min', 'marks': 50.0},
]


def _year_config() -> dict:
    """Reuse the COP 2026 section config from any existing series board."""
    for f in (SERIES_FILE, V2 / 'rwa-cop-data.json', V2 / 'upp-cop-data.json'):
        if not f.exists():
            continue
        try:
            board = json.loads(f.read_text(encoding='utf-8'))
        except ValueError:
            continue
        year = next((c for c in board.get('children') or [] if str(c.get('id')) == '2026'), None)
        if year and year.get('config'):
            return json.loads(json.dumps(year['config']))
    return {'sections': [dict(s) for s in DEFAULT_SECTIONS]}


def _ensure_series_card() -> None:
    cop = json.loads(COP_BOARD_FILE.read_text(encoding='utf-8'))
    items = cop.setdefault('items', [])
    card = {
        'id': SERIES_ID,
        'title': SERIES_TITLE,
        'subtitle': 'Target With Ankit · UP Police Computer Operator 2026 · 160-Q Series',
        'icon': 'computer',
        'badge': 'TWA',
        'src': SERIES_FILE.name,
    }
    items[:] = [i for i in items if str(i.get('id')) != SERIES_ID]
    pos = next((n for n, i in enumerate(items) if str(i.get('id')) == 'upp-cop'), -1) + 1
    items.insert(pos, card)
    COP_BOARD_FILE.write_text(json.dumps(cop, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'{COP_BOARD_FILE.name}: cards', [i['id'] for i in items])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', type=Path, default=DEFAULT_SRC)
    ap.add_argument('--upload', action='store_true')
    args = ap.parse_args()

    files = sorted(args.src.glob('twa_att_*.json'))
    if not files:
        raise SystemExit(f'no twa_att_*.json in {args.src}')

    bank: dict[str, dict] = {}
    tests: list[dict] = []
    for f in files:
        a = json.loads(f.read_text(encoding='utf-8'))['pageProps']['analysisAttempt']
        tid = str(a.get('id') or '')
        title = str(a.get('title') or tid)
        if not tid:
            continue
        secs, ordered, total = {}, [], 0
        correct_score, neg_score = 1.25, 0.0
        for sec in a.get('test_sections') or []:
            qlist = []
            for q in sec.get('questions') or []:
                raw = str(q.get('question_id') or '')
                if not raw:
                    continue
                qid = qid_of(raw)
                bank[qid] = convert(q)
                qlist.append(qid)
                try:
                    correct_score = float(q.get('positive_marks') or correct_score)
                    neg_score = float(q.get('negative_marks') or neg_score)
                except (TypeError, ValueError):
                    pass
            if not qlist:
                continue
            name = str(sec.get('section_title') or 'Section')
            ordered.append(name)
            secs[name] = {
                'time_seconds': max(60, round(len(qlist) * 45)),
                'questions': [[f'{name[:12]}-{i+1}', q] for i, q in enumerate(qlist)],
            }
            total += len(qlist)
        if not ordered:
            continue
        manifest = {
            'meta': {
                'id': tid,
                'title': title,
                'attemptsKey': AK,
                'type': 'free',
                'pkg': 'cop',
                'duration_seconds': int(float(a.get('time') or 120) * 60),
                'total_questions': total,
                'correct_score': correct_score,
                'negative_score': neg_score,
                'section_order': ordered,
                'qualifying_sections': [],
                'optional_subject': '',
            },
            'pack_keys': [PACK_KEY],
            'sections': secs,
        }
        (PRIV / 'tests').mkdir(parents=True, exist_ok=True)
        (PRIV / 'tests' / f'{tid}.json').write_text(json.dumps(manifest, ensure_ascii=False), encoding='utf-8')
        tests.append({'id': tid, 'title': title, 'qs': total, 'kind': 'full', 'date_time': a.get('date_time') or ''})
        print(f'{tid:>8} {title:28} sections={len(ordered)} qs={total}')

    (PRIV / 'qb' / 'packs').mkdir(parents=True, exist_ok=True)
    (PRIV / PACK_KEY).write_text(json.dumps(bank, ensure_ascii=False), encoding='utf-8')
    print(f'pack {PACK_KEY}: {len(bank)} questions')

    # date-wise catalog: separate TWA folder, year -> month (newest first)
    by_year: dict[str, dict[str, list[dict]]] = {}
    for t in tests:
        dt = None
        try:
            dt = datetime.fromisoformat(str(t.get('date_time') or '').replace('Z', '+00:00'))
        except ValueError:
            dt = None
        if dt is not None:
            y, mo, d = dt.year, dt.month, dt.day
        else:
            y, mo, d = test_date(t['title'])
        key = f'{y}-{mo:02d}-{d:02d}'
        by_year.setdefault(str(y), {}).setdefault(f'{y}-{mo:02d}', []).append({**t, '_sort': key})
    year_nodes = []
    for y in sorted(by_year, reverse=True):
        months = []
        for ym in sorted(by_year[y], reverse=True):
            mo = ym.split('-')[1]
            label = f'{MONTHS[int(mo) - 1]} {y}'
            items = sorted(by_year[y][ym], key=lambda x: x['_sort'], reverse=True)
            months.append({
                'id': ym,
                'title': label,
                'lists': {'full_mocks': {'label': label, 'kind': 'full', 'items': [
                    {'id': i['id'], 'title': i['title'], 'type': 'free', 'releaseDate': '',
                     'qs': i['qs'], 'time': '120 Min', 'marks': 200.0, 'pkg': 'cop'} for i in items]}},
            })
        year_nodes.append({
            'id': y, 'title': y, 'view': 'chips', 'unit': 'months',
            'config': _year_config(), 'children': months,
        })
    board = {
        'attemptsKey': AK, 'view': 'chips', 'unit': 'years',
        'title': SERIES_TITLE, 'pageTitle': SERIES_TITLE,
        'children': year_nodes,
        'pkg': 'cop',
    }
    SERIES_FILE.write_text(json.dumps(board, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'{SERIES_FILE.name}: years', [(y['id'], sum(len(m['lists']['full_mocks']['items']) for m in y['children'])) for y in year_nodes])
    _ensure_series_card()

    if args.upload:
        from add_rwa_cop_2026 import upload_to_b2
        jobs = [('public', 'catalog/v2/cop.json', COP_BOARD_FILE),
                ('public', f'catalog/v2/{SERIES_FILE.name}', SERIES_FILE),
                ('private', PACK_KEY, PRIV / PACK_KEY)]
        for t in tests:
            jobs.append(('private', f"tests/{t['id']}.json", PRIV / 'tests' / f"{t['id']}.json"))
        upload_to_b2(jobs)


if __name__ == '__main__':
    main()
