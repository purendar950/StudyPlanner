"""Add the Rojgar With Ankit 'UP Police Computer Operator 2026' test series.

Reads captured RWA JSONs (question paper, answer sheet, result and assessment)
from --src, converts the paper into StudyPlanner's v4 format, writes a private
pack + test manifest, adds it to a separate RWA folder on the COP board and
exports the user's attempt as a Supabase `attempts` row (optionally pushing it).

Usage:
    python3 scripts/add_rwa_cop_2026.py [--src DIR] [--upload]
    python3 scripts/add_rwa_cop_2026.py --push-attempt --user-id <uuid>

--src          directory with questions_<test>.json, answers_<attempt>.json,
               result_<attempt>.json and assessment_<test>.json
               (default: /sdcard/Download/rwa-cop-2026)
--upload       also push changed catalog/manifest/pack files to Backblaze B2
               (needs B2_* env vars)
--push-attempt insert the exported attempt row into Supabase (needs
               SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, plus --user-id)

Only the 13 December 2026 test is imported: RWA only exposes a paper through an
attempt, and that is the only test this account has attempted.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
V2 = ROOT / 'b2-seed/public/catalog/v2'
PRIV = ROOT / 'b2-seed/private'
MIGRATIONS = ROOT / 'migrations/rwa'
BOARD_FILE = V2 / 'upp-cop-data.json'  # read-only: source of the 2026 section config
COP_BOARD_FILE = V2 / 'cop.json'
SERIES_ID = 'rwa-cop'
SERIES_TITLE = 'RWA COMPUTER OPERATOR 2026'
SERIES_FILE = V2 / 'rwa-cop-data.json'
BOARD = 'cop'
AK = 'upp-cop'
PACK_KEY = 'qb/packs/upp-cop-rwa-2026-001.json'

TEST_ID = '2934902'
ATTEMPT_ID = '56331545'
YEAR_NODE_ID = '2026'
MONTH_NODE_ID = '2026-12'
MONTH_LABEL = 'DEC 2026'

# RWA section id -> StudyPlanner section name (board config order below)
SECTION_MAP = {
    '1198242': 'General Awareness',
    '1198243': 'Mental Reasoning and Intelligence',
    '1198244': 'Computer',
}
SECTION_ORDER = ['Computer', 'General Awareness', 'Mental Reasoning and Intelligence']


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


def qid_of(raw) -> str:
    return f'RWA-{raw}'


def convert(q: dict) -> dict:
    opts = [txt(q.get(f'option_{i}')) for i in range(1, 5)]
    return {
        'subject': 'Computer Operator',
        'topic': '',
        'question': txt(q.get('question')),
        'option_1': opts[0], 'option_2': opts[1], 'option_3': opts[2], 'option_4': opts[3],
        'option_5': {'en': '', 'hi': ''},
        'answer': str(q.get('answer') or ''),
        'solution_text': txt(q.get('solution_text')),
        'solution_video': str(q.get('solution_video') or ''),
    }


def load(src: Path) -> tuple[list[dict], dict, dict, dict]:
    questions = json.loads((src / f'questions_{TEST_ID}.json').read_text(encoding='utf-8'))
    answers = json.loads((src / f'answers_{ATTEMPT_ID}.json').read_text(encoding='utf-8'))
    result = json.loads((src / f'result_{ATTEMPT_ID}.json').read_text(encoding='utf-8'))
    assessment = json.loads((src / f'assessment_{TEST_ID}.json').read_text(encoding='utf-8'))
    return questions, answers, result, assessment


def build_manifest(questions: list[dict], assessment: dict) -> tuple[dict, dict]:
    bank: dict[str, dict] = {}
    by_section: dict[str, list[str]] = {name: [] for name in SECTION_ORDER}
    for q in questions:
        raw = str(q.get('id') or '')
        if not raw:
            continue
        qid = qid_of(raw)
        bank[qid] = convert(q)
        sec_name = SECTION_MAP.get(str(q.get('section_id') or ''))
        if sec_name:
            by_section[sec_name].append(qid)

    secs: dict[str, dict] = {}
    ordered: list[str] = []
    total = 0
    for name in SECTION_ORDER:
        qlist = by_section[name]
        if not qlist:
            continue
        ordered.append(name)
        secs[name] = {
            'time_seconds': max(60, round(len(qlist) * 45)),
            'questions': [[f'{name[:12]}-{i + 1}', q] for i, q in enumerate(qlist)],
        }
        total += len(qlist)

    manifest = {
        'meta': {
            'id': TEST_ID,
            'title': str(assessment.get('title') or f'UP Police Computer Operator ({TEST_ID})'),
            'attemptsKey': AK,
            'type': 'free',
            'pkg': 'cop',
            'duration_seconds': int(float(assessment.get('durationMinutes') or 120) * 60),
            'total_questions': total,
            'correct_score': float(assessment.get('marksPerQuestion') or 1.25),
            'negative_score': float(assessment.get('negativeMarks') or 0),
            'section_order': ordered,
            'qualifying_sections': [],
            'optional_subject': '',
        },
        'pack_keys': [PACK_KEY],
        'sections': secs,
    }
    return manifest, bank


def answer_map(answers: dict) -> dict[str, tuple[str, int, bool]]:
    """question_id -> (selected option or '0', seconds, marked-for-review)."""
    out: dict[str, tuple[str, int, bool]] = {}
    for sec in answers.get('test_sections') or []:
        for qq in sec.get('questions') or []:
            sel = [str(o.get('option_number')) for o in (qq.get('options') or []) if o.get('selected')]
            out[qid_of(qq.get('question_id'))] = (
                sel[0] if sel else '0',
                int(qq.get('time_consumed') or 0),
                str(qq.get('state')) == '2',
            )
    return out


def build_attempt(manifest: dict, bank: dict, amap: dict, result: dict, username: str) -> dict:
    stream_tokens: list[str] = []
    sections: dict[str, dict] = {}
    total_score = total_correct = total_wrong = 0
    for s_name in manifest['meta']['section_order']:
        sec = manifest['sections'][s_name]
        s_score = 0.0
        s_cor = s_wr = s_time = 0
        cor_score = float(manifest['meta']['correct_score'])
        neg_score = float(manifest['meta']['negative_score'])
        for _label, qid in sec['questions']:
            ans, t_sec, marked = amap.get(qid, ('0', 0, False))
            stream_tokens.append(f'{ans}:{t_sec}' + (':Y' if marked else ''))
            s_time += t_sec
            if ans != '0':
                if ans == str(bank[qid].get('answer') or '').strip():
                    s_cor += 1
                    s_score += cor_score
                else:
                    s_wr += 1
                    s_score -= neg_score
        count = len(sec['questions'])
        sections[s_name] = {
            'score': round(s_score, 2),
            'total': round(count * cor_score, 2),
            'correct': s_cor,
            'wrong': s_wr,
            'unattempted': count - s_cor - s_wr,
            'timeTaken': s_time,
        }
        total_score += s_score
        total_correct += s_cor
        total_wrong += s_wr

    time_taken = int(round(float(result.get('totalTimeMs') or 0) / 1000))
    submitted = datetime.fromisoformat(str(result['submittedAt']).replace('Z', '+00:00'))
    created = (submitted - timedelta(seconds=time_taken)).isoformat()

    row = {
        'user_id': None,
        'username': username,
        'quiz_id': TEST_ID,
        'attempts_key': AK,
        'at_no': 1,
        'status': 'completed',
        'score': round(total_score, 2),
        'total_marks': round(sum(s['total'] for s in sections.values()), 2),
        'correct': total_correct,
        'wrong': total_wrong,
        'time_taken': time_taken,
        'response_stream': '|'.join(stream_tokens),
        'sections': sections,
        'resume_state': {},
        'created_at': created,
    }
    meta = {
        'platform': 'rojgarwithankit',
        'attempt_id': ATTEMPT_ID,
        'rank': result.get('rank'),
        'participants': result.get('participants'),
        'percentile': result.get('percentile'),
        'submitted_at': result.get('submittedAt'),
    }
    return {'table': 'attempts', 'row': row, 'source': meta}


def push_attempt(export: dict, user_id: str) -> None:
    url = os.environ['SUPABASE_URL'].rstrip('/') + '/rest/v1/attempts?on_conflict=user_id,quiz_id,at_no'
    key = os.environ['SUPABASE_SERVICE_ROLE_KEY']
    row = dict(export['row'])
    row['user_id'] = user_id
    req = urllib.request.Request(
        url,
        data=json.dumps(row).encode(),
        method='POST',
        headers={
            'apikey': key,
            'Authorization': f'Bearer {key}',
            'Content-Type': 'application/json',
            'Prefer': 'resolution=merge-duplicates,return=representation',
        },
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        print('pushed attempt:', r.status, r.read(200).decode())


def _year_config() -> dict:
    """Copy the 2026 section config from the main COP board (read-only)."""
    board = json.loads(BOARD_FILE.read_text(encoding='utf-8'))
    year = next((c for c in board.get('children') or [] if str(c.get('id')) == YEAR_NODE_ID), None)
    return json.loads(json.dumps((year or {}).get('config') or {}))


def _ensure_series_card() -> None:
    """Add the RWA folder card to the Computer Operator board landing page."""
    cop = json.loads(COP_BOARD_FILE.read_text(encoding='utf-8'))
    items = cop.setdefault('items', [])
    card = {
        'id': SERIES_ID,
        'title': SERIES_TITLE,
        'subtitle': 'Rojgar With Ankit · UP Police Computer Operator 2026 · 160-Q Series',
        'icon': 'computer',
        'badge': 'RWA',
        'src': SERIES_FILE.name,
    }
    items[:] = [i for i in items if str(i.get('id')) != SERIES_ID]
    pos = next((n for n, i in enumerate(items) if str(i.get('id')) == 'upp-cop'), -1) + 1
    items.insert(pos, card)
    COP_BOARD_FILE.write_text(json.dumps(cop, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'{COP_BOARD_FILE.name}: cards', [i['id'] for i in items])


def add_to_board(title: str, qs: int, marks: float, time_label: str) -> None:
    """Write the test into its own RWA folder, separate from the existing COP tree."""
    if SERIES_FILE.exists():
        board = json.loads(SERIES_FILE.read_text(encoding='utf-8'))
    else:
        board = {
            'attemptsKey': AK, 'view': 'chips', 'unit': 'years',
            'title': SERIES_TITLE, 'pageTitle': SERIES_TITLE, 'children': [], 'pkg': 'cop',
        }
    year = next((c for c in board.get('children') or [] if str(c.get('id')) == YEAR_NODE_ID), None)
    if year is None:
        year = {
            'id': YEAR_NODE_ID, 'title': YEAR_NODE_ID, 'view': 'chips', 'unit': 'months',
            'config': _year_config(), 'children': [],
        }
        board['children'] = [year, *(board.get('children') or [])]
    item = {
        'id': TEST_ID, 'title': title, 'type': 'free', 'releaseDate': '',
        'qs': qs, 'time': time_label, 'marks': marks, 'pkg': 'cop',
    }
    month = next((c for c in year.get('children') or [] if str(c.get('id')) == MONTH_NODE_ID), None)
    if month is None:
        month = {
            'id': MONTH_NODE_ID, 'title': MONTH_LABEL,
            'lists': {'full_mocks': {'label': MONTH_LABEL, 'kind': 'full', 'items': []}},
        }
        year['children'] = [month, *(year.get('children') or [])]
    items = month['lists']['full_mocks']['items']
    items[:] = [i for i in items if str(i.get('id')) != TEST_ID]
    items.insert(0, item)
    SERIES_FILE.write_text(json.dumps(board, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'{SERIES_FILE.name}: {MONTH_LABEL} items', [i['id'] for i in items])
    _ensure_series_card()


def upload_to_b2(jobs: list[tuple[str, str, Path]]) -> None:
    """Upload via the B2 native API (S3 region names vary per account)."""
    import base64
    import hashlib
    import urllib.parse

    key_id, app_key = os.environ['B2_KEY_ID'], os.environ['B2_APPLICATION_KEY']
    pub, priv = os.environ['B2_PUBLIC_BUCKET'], os.environ['B2_PRIVATE_BUCKET']
    creds = base64.b64encode(f'{key_id}:{app_key}'.encode()).decode('ascii')
    req = urllib.request.Request(
        'https://api.backblazeb2.com/b2api/v3/b2_authorize_account',
        headers={'Authorization': f'Basic {creds}'},
    )
    auth = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
    api, token = auth['apiInfo']['storageApi']['apiUrl'], auth['authorizationToken']

    req = urllib.request.Request(
        api + '/b2api/v3/b2_list_buckets',
        data=json.dumps({'accountId': auth['accountId']}).encode(),
        headers={'Authorization': token, 'Content-Type': 'application/json'},
    )
    buckets = {b['bucketName']: b['bucketId'] for b in json.loads(urllib.request.urlopen(req, timeout=30).read())['buckets']}

    slots: dict[str, tuple[str, str]] = {}
    for kind, key, fp in jobs:
        bucket_name = pub if kind == 'public' else priv
        bucket_id = buckets[bucket_name]
        if bucket_id not in slots:
            req = urllib.request.Request(
                api + '/b2api/v3/b2_get_upload_url',
                data=json.dumps({'bucketId': bucket_id}).encode(),
                headers={'Authorization': token, 'Content-Type': 'application/json'},
            )
            res = json.loads(urllib.request.urlopen(req, timeout=30).read())
            slots[bucket_id] = (res['uploadUrl'], res['authorizationToken'])
        body = fp.read_bytes()
        upload_url, upload_token = slots[bucket_id]
        req = urllib.request.Request(upload_url, data=body, method='POST', headers={
            'Authorization': upload_token,
            'X-Bz-File-Name': urllib.parse.quote(key.lstrip('/'), safe='/-_.~'),
            'Content-Type': 'application/json',
            'X-Bz-Content-Sha1': hashlib.sha1(body).hexdigest(),
            'Content-Length': str(len(body)),
        })
        with urllib.request.urlopen(req, timeout=60) as r:
            print('uploaded', key, r.status)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', type=Path, default=Path('/sdcard/Download/rwa-cop-2026'))
    ap.add_argument('--upload', action='store_true')
    ap.add_argument('--push-attempt', action='store_true')
    ap.add_argument('--user-id', default='')
    ap.add_argument('--username', default='Purendar Chauhan')
    args = ap.parse_args()

    questions, answers, result, assessment = load(args.src)
    manifest, bank = build_manifest(questions, assessment)
    amap = answer_map(answers)
    export = build_attempt(manifest, bank, amap, result, args.username)

    # sanity checks against RWA's own result before writing anything
    row = export['row']
    assert row['score'] == float(result['score']), (row['score'], result['score'])
    assert row['correct'] == int(result['correct']), (row['correct'], result['correct'])
    assert row['wrong'] == int(result['incorrect']), (row['wrong'], result['incorrect'])
    assert len(bank) == manifest['meta']['total_questions'] == len(row['response_stream'].split('|'))

    (PRIV / 'tests').mkdir(parents=True, exist_ok=True)
    (PRIV / 'tests' / f'{TEST_ID}.json').write_text(json.dumps(manifest, ensure_ascii=False), encoding='utf-8')
    (PRIV / 'qb' / 'packs').mkdir(parents=True, exist_ok=True)
    (PRIV / PACK_KEY).write_text(json.dumps(bank, ensure_ascii=False), encoding='utf-8')
    print(f'pack {PACK_KEY}: {len(bank)} questions')
    print(f'manifest tests/{TEST_ID}.json: {manifest["meta"]["total_questions"]} questions, sections {manifest["meta"]["section_order"]}')

    meta = manifest['meta']
    time_label = f'{int(meta["duration_seconds"] // 60)} Min'
    add_to_board(meta['title'], meta['total_questions'], meta['total_questions'] * meta['correct_score'], time_label)

    MIGRATIONS.mkdir(parents=True, exist_ok=True)
    attempt_file = MIGRATIONS / f'attempt_{ATTEMPT_ID}.json'
    attempt_file.write_text(json.dumps(export, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'attempt export {attempt_file}: score={row["score"]} correct={row["correct"]} wrong={row["wrong"]} time={row["time_taken"]}s')

    if args.push_attempt:
        if not args.user_id:
            raise SystemExit('--push-attempt needs --user-id')
        push_attempt(export, args.user_id)

    if args.upload:
        upload_to_b2([
            ('public', 'catalog/v2/cop.json', COP_BOARD_FILE),
            ('public', f'catalog/v2/{SERIES_FILE.name}', SERIES_FILE),
            ('private', PACK_KEY, PRIV / PACK_KEY),
            ('private', f'tests/{TEST_ID}.json', PRIV / 'tests' / f'{TEST_ID}.json'),
        ])


if __name__ == '__main__':
    main()
