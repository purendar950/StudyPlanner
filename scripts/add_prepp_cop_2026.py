"""Add the Prepp 'UP Police Computer Operator 2026' full tests.

Reads captured Prepp analysis pages (prepp_analysis_*.json, the __NEXT_DATA__
of /practice/<test>/analysis) from --src, converts each test into StudyPlanner's
v4 format, writes a private pack + test manifests and adds a separate PREPP
folder on the Computer Operator board.

Usage:
    python3 scripts/add_prepp_cop_2026.py [--src DIR] [--upload]

--src      directory with prepp_analysis_*.json captures
           (default: /sdcard/Download/prepp-cop-2026)
--upload   also push changed catalog/manifest/pack files to Backblaze B2
           (needs B2_KEY_ID, B2_APPLICATION_KEY, B2_PUBLIC_BUCKET,
           B2_PRIVATE_BUCKET)

Only submitted attempts expose Prepp's solutions, so a test is imported once
the user has submitted it (even a blank submission).
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
V2 = ROOT / 'b2-seed/public/catalog/v2'
PRIV = ROOT / 'b2-seed/private'
BOARD_FILE = V2 / 'upp-cop-data.json'  # read-only: source of the 2026 section config
COP_BOARD_FILE = V2 / 'cop.json'
SERIES_ID = 'prepp-cop'
SERIES_TITLE = 'PREPP COMPUTER OPERATOR 2026'
SERIES_FILE = V2 / 'prepp-cop-data.json'
AK = 'upp-cop'
PACK_KEY = 'qb/packs/upp-cop-prepp-2026-001.json'

YEAR_NODE_ID = '2026'
MONTH_NODE_ID = 'full-tests'
MONTH_LABEL = 'FULL TESTS'
SECTION_ORDER = ['Computer', 'General Awareness', 'Mental Reasoning and Intelligence']


def clean_html(s: str) -> str:
    s = str(s or '')
    s = re.sub(r'<style[^>]*>.*?</style>', '', s, flags=re.S | re.I)
    s = re.sub(r'<script[^>]*>.*?</script>', '', s, flags=re.S | re.I)
    s = re.sub(r'\s(on\w+|href)\s*=\s*(["\']).*?\2', '', s, flags=re.I | re.S)
    return s.strip()


def lang(d, key: str = 'en') -> str:
    if isinstance(d, str):
        return clean_html(d)
    if isinstance(d, dict):
        return clean_html(d.get(key) or d.get('default') or next((v for v in d.values() if isinstance(v, str)), ''))
    return ''


def txt(d) -> dict:
    return {'en': lang(d, 'en'), 'hi': lang(d, 'hn')}


def map_section(title: str) -> str | None:
    t = str(title or '').lower()
    if 'computer' in t:
        return 'Computer'
    if 'general knowledge' in t or 'general awareness' in t or 'awareness' in t:
        return 'General Awareness'
    if 'mental' in t or 'reason' in t:
        return 'Mental Reasoning and Intelligence'
    return None


def test_number(title: str) -> int:
    m = re.search(r'(\d+)', str(title or ''))
    return int(m.group(1)) if m else 0


def load_tests(src: Path) -> dict[str, dict]:
    tests: dict[str, dict] = {}
    for f in sorted(src.glob('prepp_analysis_*.json')):
        d = json.loads(f.read_text(encoding='utf-8'))
        try:
            test = d['props']['initialProps']['pageProps']['multipleAttemptsData']['test']
        except (KeyError, TypeError):
            print(f'skip {f.name}: no attempt data')
            continue
        tests[str(test['id'])] = test
    return tests


def convert_question(tid: str, n: int, q: dict) -> dict:
    qd = q.get('questionData') or {}
    opts = []
    for o in qd.get('options') or []:
        opts.append(txt((o or {}).get('content')))
    while len(opts) < 4:
        opts.append({'en': '', 'hi': ''})
    if len(opts) > 5:
        print(f'  {tid} q{n}: {len(opts)} options, keeping first 5')
    return {
        'subject': 'Computer Operator',
        'topic': '',
        'question': txt(qd.get('text') or qd.get('shortText')),
        'option_1': opts[0], 'option_2': opts[1], 'option_3': opts[2], 'option_4': opts[3],
        'option_5': opts[4] if len(opts) > 4 else {'en': '', 'hi': ''},
        'answer': str(int(qd.get('answer') or 0) + 1),
        'solution_text': txt((qd.get('solution') or {}).get('text')),
        'solution_video': '',
    }


def build_test(test: dict) -> tuple[dict, dict]:
    tid = str(test['id'])
    title = str(((test.get('name') or {}).get('en')) or f'Full Test {tid}').strip()
    attempt = (test.get('attempts') or [{}])[0]
    result = attempt.get('result') or {}
    bank: dict[str, dict] = {}
    by_section: dict[str, list[str]] = {name: [] for name in SECTION_ORDER}
    n = 0
    cor = neg = None
    for swa in result.get('sectionWiseAttempts') or []:
        sec_name = map_section(lang(swa.get('name')))
        for q in swa.get('questions') or []:
            qd = q.get('questionData') or {}
            n += 1
            qid = f'PREPP-{tid}-{n:03d}'
            bank[qid] = convert_question(tid, n, q)
            if sec_name:
                by_section[sec_name].append(qid)
            if cor is None and qd.get('positiveMarks') is not None:
                cor = float(qd['positiveMarks'])
            if neg is None and qd.get('negativeMarks') is not None:
                neg = float(qd['negativeMarks'])

    secs: dict[str, dict] = {}
    ordered: list[str] = []
    total = 0
    total_time = int(test.get('totalTime') or 0)
    for name in SECTION_ORDER:
        qlist = by_section[name]
        if not qlist:
            continue
        ordered.append(name)
        secs[name] = {
            'time_seconds': max(60, round(total_time * len(qlist) / max(1, n))),
            'questions': [[f'{name[:12]}-{i + 1}', q] for i, q in enumerate(qlist)],
        }
        total += len(qlist)

    manifest = {
        'meta': {
            'id': tid,
            'title': title,
            'attemptsKey': AK,
            'type': 'free',
            'pkg': 'cop',
            'duration_seconds': total_time,
            'total_questions': total,
            'correct_score': cor if cor is not None else 1.25,
            'negative_score': neg if neg is not None else 0.0,
            'section_order': ordered,
            'qualifying_sections': [],
            'optional_subject': '',
        },
        'pack_keys': [PACK_KEY],
        'sections': secs,
    }
    return manifest, bank


def _year_config() -> dict:
    for f in (SERIES_FILE, V2 / 'rwa-cop-data.json', V2 / 'twa-cop-data.json', BOARD_FILE):
        if not f.exists():
            continue
        try:
            board = json.loads(f.read_text(encoding='utf-8'))
        except ValueError:
            continue
        year = next((c for c in board.get('children') or [] if str(c.get('id')) == YEAR_NODE_ID), None)
        if year and year.get('config'):
            return json.loads(json.dumps(year['config']))
    return {'sections': []}


def _ensure_series_card() -> None:
    cop = json.loads(COP_BOARD_FILE.read_text(encoding='utf-8'))
    items = cop.setdefault('items', [])
    card = {
        'id': SERIES_ID,
        'title': SERIES_TITLE,
        'subtitle': 'Prepp · UP Police Computer Operator 2026 · Full Tests',
        'icon': 'computer',
        'badge': 'PREPP',
        'src': SERIES_FILE.name,
    }
    items[:] = [i for i in items if str(i.get('id')) != SERIES_ID]
    pos = next((n for n, i in enumerate(items) if str(i.get('id')) == 'upp-cop'), -1) + 1
    items.insert(pos, card)
    COP_BOARD_FILE.write_text(json.dumps(cop, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'{COP_BOARD_FILE.name}: cards', [i['id'] for i in items])


def write_series_board(tests: list[dict]) -> None:
    entries = [{
        'id': t['meta']['id'],
        'title': t['meta']['title'],
        'type': 'free',
        'releaseDate': '',
        'qs': t['meta']['total_questions'],
        'time': f'{t["meta"]["duration_seconds"] // 60} Min',
        'marks': float(t['meta']['total_questions'] * t['meta']['correct_score']),
        'pkg': 'cop',
    } for t in tests]
    entries.sort(key=lambda x: test_number(x['title']), reverse=True)
    board = {
        'attemptsKey': AK, 'view': 'chips', 'unit': 'years',
        'title': SERIES_TITLE, 'pageTitle': SERIES_TITLE,
        'children': [{
            'id': YEAR_NODE_ID, 'title': YEAR_NODE_ID, 'view': 'chips', 'unit': 'months',
            'config': _year_config(),
            'children': [{
                'id': MONTH_NODE_ID, 'title': MONTH_LABEL,
                'lists': {'full_mocks': {'label': MONTH_LABEL, 'kind': 'full', 'items': entries}},
            }],
        }],
        'pkg': 'cop',
    }
    SERIES_FILE.write_text(json.dumps(board, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'{SERIES_FILE.name}: {len(entries)} tests', [e['id'][:8] for e in entries])
    _ensure_series_card()


def upload_to_b2(jobs: list[tuple[str, str, Path]]) -> None:
    import sys
    sys.path.insert(0, str(Path(__file__).parent))
    from add_rwa_cop_2026 import upload_to_b2 as _upload
    _upload(jobs)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', type=Path, default=Path('/sdcard/Download/prepp-cop-2026'))
    ap.add_argument('--upload', action='store_true')
    args = ap.parse_args()

    tests_raw = load_tests(args.src)
    if not tests_raw:
        raise SystemExit(f'no prepp_analysis_*.json in {args.src}')

    bank: dict[str, dict] = {}
    manifests: list[dict] = []
    for tid, test in sorted(tests_raw.items(), key=lambda kv: test_number(((kv[1].get('name') or {}).get('en')))):
        manifest, tbank = build_test(test)
        if not manifest['meta']['total_questions']:
            print(f'skip {tid}: no questions')
            continue
        bank.update(tbank)
        manifests.append(manifest)
        print(f'{tid[:8]} {manifest["meta"]["title"][:50]:52} qs={manifest["meta"]["total_questions"]}')

    (PRIV / 'tests').mkdir(parents=True, exist_ok=True)
    for man in manifests:
        (PRIV / 'tests' / f'{man["meta"]["id"]}.json').write_text(json.dumps(man, ensure_ascii=False), encoding='utf-8')
    (PRIV / 'qb' / 'packs').mkdir(parents=True, exist_ok=True)
    (PRIV / PACK_KEY).write_text(json.dumps(bank, ensure_ascii=False), encoding='utf-8')
    print(f'pack {PACK_KEY}: {len(bank)} questions')
    write_series_board(manifests)

    if args.upload:
        jobs: list[tuple[str, str, Path]] = [
            ('public', 'catalog/v2/cop.json', COP_BOARD_FILE),
            ('public', f'catalog/v2/{SERIES_FILE.name}', SERIES_FILE),
            ('private', PACK_KEY, PRIV / PACK_KEY),
        ]
        for man in manifests:
            jobs.append(('private', f'tests/{man["meta"]["id"]}.json', PRIV / 'tests' / f'{man["meta"]["id"]}.json'))
        upload_to_b2(jobs)


if __name__ == '__main__':
    main()
