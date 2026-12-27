"""Add the Rojgar With Ankit 'UP Police Computer Operator 2026' test series.

Reads captured RWA JSONs from --src (series metadata, question papers,
assessment metadata, and the user's answer sheet/result), converts every paper
into StudyPlanner's v4 format, writes private packs + test manifests, rebuilds
the separate RWA folder on the COP board and exports the user's attempt as a
Supabase `attempts` row (optionally pushing it).

Expected --src layout:
    series_523_tests.json
    papers/<test_id>.json
    assessments/<test_id>.json
    answers_<attempt_id>.json
    result_<attempt_id>.json

Usage:
    python3 scripts/add_rwa_cop_2026.py [--src DIR] [--upload]
    python3 scripts/add_rwa_cop_2026.py --push-attempt --user-id <uuid>

--upload       also push changed catalog/manifest/pack files to Backblaze B2
               (needs B2_KEY_ID, B2_APPLICATION_KEY, B2_PUBLIC_BUCKET,
               B2_PRIVATE_BUCKET)
--push-attempt insert the exported attempt row into Supabase (needs
               SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, plus --user-id)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import urllib.parse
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
AK = 'upp-cop'
PACK_KEY = 'qb/packs/upp-cop-rwa-2026-001.json'

YEAR_NODE_ID = '2026'
ATTEMPT_TEST_ID = '2934902'
ATTEMPT_ID = '56331545'
MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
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


def map_section(title: str) -> str | None:
    t = str(title or '').lower()
    if 'computer' in t:
        return 'Computer'
    if 'general knowledge' in t or 'general awareness' in t or 'awareness' in t:
        return 'General Awareness'
    if 'mental' in t or 'reason' in t:
        return 'Mental Reasoning and Intelligence'
    return None


def load_sources(src: Path) -> tuple[list[dict], dict[str, list[dict]], dict[str, dict]]:
    """Series metadata plus whatever papers/assessments are present (subset ok)."""
    series = json.loads((src / 'series_523_tests.json').read_text(encoding='utf-8'))
    items = list(series.get('items') or [])
    papers: dict[str, list[dict]] = {}
    assessments: dict[str, dict] = {}
    for it in items:
        tid = str(it['id'])
        pp = src / 'papers' / f'{tid}.json'
        ap = src / 'assessments' / f'{tid}.json'
        if pp.exists():
            papers[tid] = json.loads(pp.read_text(encoding='utf-8'))
        if ap.exists():
            assessments[tid] = json.loads(ap.read_text(encoding='utf-8'))
    return items, papers, assessments


def build_manifests(items: list[dict], papers: dict, assessments: dict, seed_bank: dict | None = None) -> tuple[dict[str, dict], dict[str, dict]]:
    manifests: dict[str, dict] = {}
    bank: dict[str, dict] = dict(seed_bank or {})
    for it in items:
        tid = str(it['id'])
        if tid not in papers or tid not in assessments:
            continue
        ass = assessments[tid]
        paper = papers[tid]
        sec_map = {str(s.get('cmsSectionId') or s.get('id')): map_section(s.get('title')) for s in ass.get('sections') or []}
        by_section: dict[str, list[str]] = {name: [] for name in SECTION_ORDER}
        for q in paper:
            raw = str(q.get('id') or '')
            if not raw:
                continue
            sec_name = sec_map.get(str(q.get('section_id')))
            if not sec_name:
                raise SystemExit(f'test {tid}: unknown section_id {q.get("section_id")!r} for question {raw}')
            qid = qid_of(raw)
            bank[qid] = convert(q)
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

        manifests[tid] = {
            'meta': {
                'id': tid,
                'title': str(ass.get('title') or it.get('title') or tid),
                'attemptsKey': AK,
                'type': 'free',
                'pkg': 'cop',
                'duration_seconds': int(float(ass.get('durationMinutes') or it.get('durationMinutes') or 120) * 60),
                'total_questions': total,
                'correct_score': float(ass.get('marksPerQuestion') or it.get('marksPerQuestion') or 1.25),
                'negative_score': float(ass.get('negativeMarks') or it.get('negativeMarks') or 0),
                'section_order': ordered,
                'qualifying_sections': [],
                'optional_subject': '',
            },
            'pack_keys': [PACK_KEY],
            'sections': secs,
        }
    return manifests, bank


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
    cor_score = float(manifest['meta']['correct_score'])
    neg_score = float(manifest['meta']['negative_score'])
    for s_name in manifest['meta']['section_order']:
        sec = manifest['sections'][s_name]
        s_score = 0.0
        s_cor = s_wr = s_time = 0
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
        'quiz_id': str(manifest['meta']['id']),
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


def write_series_board(items: list[dict]) -> None:
    """Rebuild the RWA folder: 2026 -> month (newest first) -> tests."""
    by_month: dict[str, list[dict]] = {}
    for it in items:
        tid = str(it['id'])
        dt = datetime.fromisoformat(str(it.get('scheduledAt') or '').replace('Z', '+00:00'))
        ym = f'{dt.year}-{dt.month:02d}'
        by_month.setdefault(ym, []).append({
            'id': tid,
            'title': str(it.get('title') or tid),
            'type': 'free',
            'releaseDate': '',
            'qs': int(it.get('questionCount') or 0),
            'time': f'{int(it.get("durationMinutes") or 0)} Min',
            'marks': float(it.get('maxMarks') or 0),
            'pkg': 'cop',
            '_sort': dt.isoformat(),
        })

    months = []
    for ym in sorted(by_month, reverse=True):
        y, mo = ym.split('-')
        label = f'{MONTHS[int(mo) - 1]} {y}'
        entries = sorted(by_month[ym], key=lambda x: x['_sort'], reverse=True)
        for e in entries:
            e.pop('_sort', None)
        months.append({
            'id': ym,
            'title': label,
            'lists': {'full_mocks': {'label': label, 'kind': 'full', 'items': entries}},
        })

    board = {
        'attemptsKey': AK, 'view': 'chips', 'unit': 'years',
        'title': SERIES_TITLE, 'pageTitle': SERIES_TITLE,
        'children': [{
            'id': YEAR_NODE_ID, 'title': YEAR_NODE_ID, 'view': 'chips', 'unit': 'months',
            'config': _year_config(), 'children': months,
        }],
        'pkg': 'cop',
    }
    SERIES_FILE.write_text(json.dumps(board, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'{SERIES_FILE.name}: months', [(m['id'], len(m['lists']['full_mocks']['items'])) for m in months])
    _ensure_series_card()


def upload_to_b2(jobs: list[tuple[str, str, Path]]) -> None:
    """Upload via the B2 native API (S3 region names vary per account)."""
    import base64
    import hashlib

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
    ap.add_argument('--delta', action='store_true')
    ap.add_argument('--push-attempt', action='store_true')
    ap.add_argument('--user-id', default='')
    ap.add_argument('--username', default='Purendar Chauhan')
    args = ap.parse_args()

    items, papers, assessments = load_sources(args.src)
    pack_key = PACK_KEY
    pack_file = PRIV / pack_key
    seed_bank = json.loads(pack_file.read_text(encoding='utf-8')) if not args.delta and pack_file.exists() else {}
    manifests, bank = build_manifests(items, papers, assessments, seed_bank)

    if args.delta:
        import hashlib
        if not manifests:
            raise SystemExit("No complete papers")
        revision = hashlib.sha256(json.dumps(bank, sort_keys=True).encode()).hexdigest()
        pack_key = f"qb/packs/rwa-{revision}.json"
        pack_file = PRIV / pack_key
        for man in manifests.values():
            man["pack_keys"] = [pack_key]

    # sanity: every manifest is complete and unique inside the shared pack
    for tid, man in manifests.items():
        ids = [q for s in man['sections'].values() for _l, q in s['questions']]
        assert len(ids) == len(set(ids)) == man['meta']['total_questions'], tid
        assert all(q in bank for q in ids), tid
    print(f'{len(manifests)} new manifests, pack {pack_key}: {len(bank)} unique questions')

    (PRIV / 'tests').mkdir(parents=True, exist_ok=True)
    for tid, man in manifests.items():
        (PRIV / 'tests' / f'{tid}.json').write_text(json.dumps(man, ensure_ascii=False), encoding='utf-8')
    (PRIV / 'qb' / 'packs').mkdir(parents=True, exist_ok=True)
    pack_file.write_text(json.dumps(bank, ensure_ascii=False), encoding='utf-8')
    write_series_board(items)

    attempt_file = None
    answers_file = args.src / f'answers_{ATTEMPT_ID}.json'
    result_file = args.src / f'result_{ATTEMPT_ID}.json'
    if answers_file.exists() and result_file.exists():
        man = manifests.get(ATTEMPT_TEST_ID) or json.loads((PRIV / 'tests' / f'{ATTEMPT_TEST_ID}.json').read_text(encoding='utf-8'))
        answers = json.loads(answers_file.read_text(encoding='utf-8'))
        result = json.loads(result_file.read_text(encoding='utf-8'))
        export = build_attempt(man, bank, answer_map(answers), result, args.username)
        row = export['row']
        assert row['score'] == float(result['score']), (row['score'], result['score'])
        assert row['correct'] == int(result['correct']), (row['correct'], result['correct'])
        assert row['wrong'] == int(result['incorrect']), (row['wrong'], result['incorrect'])
        MIGRATIONS.mkdir(parents=True, exist_ok=True)
        attempt_file = MIGRATIONS / f'attempt_{ATTEMPT_ID}.json'
        attempt_file.write_text(json.dumps(export, ensure_ascii=False, indent=1), encoding='utf-8')
        print(f'attempt export {attempt_file}: score={row["score"]} correct={row["correct"]} wrong={row["wrong"]} time={row["time_taken"]}s')
        if args.push_attempt:
            if not args.user_id:
                raise SystemExit('--push-attempt needs --user-id')
            push_attempt(export, args.user_id)

    if args.upload:
        jobs: list[tuple[str, str, Path]] = [
            ('public', 'catalog/v2/cop.json', COP_BOARD_FILE),
            ('public', f'catalog/v2/{SERIES_FILE.name}', SERIES_FILE),

        ]
        for tid in manifests:
            jobs.append(('private', f'tests/{tid}.json', PRIV / 'tests' / f'{tid}.json'))
        ordered = [("private", pack_key, pack_file), *jobs[2:], *jobs[:2]]
        if os.getenv("STORAGE_ORIGIN") == "strg":
            import sys
            from types import SimpleNamespace
            sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))
            from app.core.strg import Strg
            client = Strg(SimpleNamespace(b2_public_bucket="public", b2_private_bucket="private",
                strg_access_key_id=os.environ["STRG_ACCESS_KEY_ID"],
                strg_secret_access_key=os.environ["STRG_SECRET_ACCESS_KEY"]))
            for scope, key, path in ordered:
                client.put_object(Bucket=scope, Key=key, Body=path.read_bytes(),
                                  ContentType="application/gzip" if key.endswith(".gz") else "application/json")
        else:
            upload_to_b2(ordered)


if __name__ == '__main__':
    main()
