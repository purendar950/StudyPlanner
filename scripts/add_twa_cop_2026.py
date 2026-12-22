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
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SRC = Path('/data/user/0/ai.antigem/files/usr/tmp/opencode')
V2 = ROOT / 'b2-seed/public/catalog/v2'
PRIV = ROOT / 'b2-seed/private'
BOARD = 'cop'
AK = 'upp-cop'
PACK_KEY = 'qb/packs/upp-cop-twa-2026-001.json'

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
    return (int(m.group(3)), MONTHS.index(m.group(2)) if m.group(2) in MONTHS else 0, int(m.group(1)))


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
        tests.append({'id': tid, 'title': title, 'qs': total, 'kind': 'full'})
        print(f'{tid:>8} {title:28} sections={len(ordered)} qs={total}')

    (PRIV / 'qb' / 'packs').mkdir(parents=True, exist_ok=True)
    (PRIV / PACK_KEY).write_text(json.dumps(bank, ensure_ascii=False), encoding='utf-8')
    print(f'pack {PACK_KEY}: {len(bank)} questions')

    # date-wise catalog: year -> month (newest first)
    by_month: dict[str, list[dict]] = {}
    for t in tests:
        y, mo, d = test_date(t['title'])
        key = f'{y}-{mo:02d}-{d:02d}'
        by_month.setdefault(f'{y}-{mo:02d}', []).append({**t, '_sort': key})
    months = []
    for ym in sorted(by_month, reverse=True):
        y, mo = ym.split('-')
        items = sorted(by_month[ym], key=lambda x: x['_sort'], reverse=True)
        months.append({
            'id': f'{y}-{mo}',
            'title': f"{MONTHS[int(mo)-1]} {y}",
            'lists': {'full_mocks': {'label': f"{MONTHS[int(mo)-1]} {y}", 'kind': 'full', 'items': [
                {'id': i['id'], 'title': i['title'], 'type': 'free', 'releaseDate': '',
                 'qs': i['qs'], 'time': '120 Min', 'marks': 200.0, 'pkg': 'cop'} for i in items]}},
        })
    year_node = {'id': '2026', 'title': '2026', 'view': 'chips', 'unit': 'months',
                 'config': {'sections': [
                     {'id': 'COMPUTER', 'name': 'Computer', 'backendName': 'Computer', 'qs': 80, 'time': '60 Min', 'marks': 100.0},
                     {'id': 'GA', 'name': 'General Awareness', 'backendName': 'General Awareness', 'qs': 40, 'time': '30 Min', 'marks': 50.0},
                     {'id': 'REASONING', 'name': 'Mental Reasoning and Intelligence', 'backendName': 'Mental Reasoning and Intelligence', 'qs': 40, 'time': '30 Min', 'marks': 50.0},
                 ]},
                 'children': months}
    up = json.loads((V2 / 'upp-cop-data.json').read_text(encoding='utf-8'))
    kids = [c for c in up.get('children') or [] if str(c.get('id')) != '2026']
    kids.insert(0, year_node)
    up['children'] = kids
    (V2 / 'upp-cop-data.json').write_text(json.dumps(up, ensure_ascii=False, indent=1), encoding='utf-8')
    print('upp-cop-data.json: years', [c.get('id') for c in kids])

    if args.upload:
        import boto3
        c = boto3.client('s3', endpoint_url=os.environ['B2_ENDPOINT'], region_name=os.environ.get('B2_REGION', 'us-east-005'),
                         aws_access_key_id=os.environ['B2_KEY_ID'], aws_secret_access_key=os.environ['B2_APPLICATION_KEY'])
        pub, priv = os.environ['B2_PUBLIC_BUCKET'], os.environ['B2_PRIVATE_BUCKET']
        jobs = [(pub, 'catalog/v2/upp-cop-data.json', V2 / 'upp-cop-data.json'),
                (priv, PACK_KEY, PRIV / PACK_KEY)]
        for t in tests:
            jobs.append((priv, f"tests/{t['id']}.json", PRIV / 'tests' / f"{t['id']}.json"))
        for bucket, key, fp in jobs:
            c.upload_file(str(fp), bucket, key, ExtraArgs={'ContentType': 'application/json'})
        print(f'uploaded {len(jobs)} files to B2')


if __name__ == '__main__':
    main()
