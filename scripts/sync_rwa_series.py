"""Sync the RWA UP Police Computer Operator series into the StudyPlanner catalog.

Logs into Rojgar With Ankit with RWA_LOGIN_ID / RWA_PASSWORD, lists the series,
and for every test that is not in the RWA folder yet (or has no manifest) it
opens/reuses an in-progress attempt to download the question paper, then runs
add_rwa_cop_2026.py to rebuild the catalog entry and (optionally) upload.

Nothing is ever submitted: opening an attempt is how RWA exposes a paper.

Usage:
    RWA_LOGIN_ID=... RWA_PASSWORD=... python3 scripts/sync_rwa_series.py [--series 523] [--upload]
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / 'b2-seed/public/catalog/v2/rwa-cop-data.json'
MANIFESTS = ROOT / 'b2-seed/private/tests'
API = 'https://api-prod.rojgarwithankit.co.in/api/v1'


class RwaClient:
    def __init__(self, identifier: str, password: str) -> None:
        dev = str(uuid.uuid4())
        self.base_headers = {
            'Client-Service': 'Appx',
            'Auth-Key': 'appxapi',
            'source': 'website',
            'x-device-id': dev,
            'x-device-hw-id': dev,
            'x-platform': 'web',
            'x-os-version': 'Linux',
            'x-device-model': 'Chrome 120.0.0',
            'x-app-version': '0.1.0',
            'x-app-build': 'web',
            'Accept': 'application/json',
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0.0.0 Safari/537.36',
        }
        status, body = self._request('POST', 'app/auth/login/password', {'identifier': identifier, 'password': password})
        if status != 200:
            raise SystemExit(f'RWA login failed ({status}): {body[:300]}')
        data = json.loads(body)
        self.token = data['accessToken']
        self.user_id = str((data.get('user') or {}).get('id') or '')
        self.headers = {**self.base_headers, 'Authorization': f'Bearer {self.token}', 'User-ID': self.user_id}

    def _request(self, method: str, path: str, body: dict | None = None, headers: dict | None = None) -> tuple[int, str]:
        data = json.dumps(body).encode() if body is not None else None
        h = dict(headers if headers is not None else getattr(self, 'headers', self.base_headers))
        if body is not None:
            h['Content-Type'] = 'application/json'
        req = urllib.request.Request(f'{API}/{path.lstrip("/")}', data=data, headers=h, method=method)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, r.read().decode()
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode()

    def get(self, path: str) -> tuple[int, str]:
        return self._request('GET', path)

    def post(self, path: str, body: dict, idempotency_key: str) -> tuple[int, str]:
        return self._request('POST', path, body, {**self.headers, 'Idempotency-Key': idempotency_key})

    def series_tests(self, series: str) -> list[dict]:
        items: list[dict] = []
        cursor = None
        for _ in range(20):
            q = f'storefront/test-series/{series}/tests?limit=50' + (f'&cursor={cursor}' if cursor else '')
            status, body = self.get(q)
            if status != 200:
                raise SystemExit(f'series list failed ({status}): {body[:300]}')
            data = json.loads(body)
            items.extend(data.get('items') or [])
            cursor = data.get('nextCursor')
            if not cursor:
                break
        return items


def existing_test_ids() -> set[str]:
    if not CATALOG.exists():
        return set()
    board = json.loads(CATALOG.read_text(encoding='utf-8'))
    ids: set[str] = set()
    for year in board.get('children') or []:
        for month in year.get('children') or []:
            for lst in (month.get('lists') or {}).values():
                for item in (lst.get('items') or []) if isinstance(lst, dict) else []:
                    ids.add(str(item.get('id')))
    return ids


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--series', default='523')
    ap.add_argument('--upload', action='store_true')
    args = ap.parse_args()

    identifier = os.environ.get('RWA_LOGIN_ID', '').strip()
    password = os.environ.get('RWA_PASSWORD', '').strip()
    if not identifier or not password:
        raise SystemExit('RWA_LOGIN_ID / RWA_PASSWORD not set')

    client = RwaClient(identifier, password)
    items = client.series_tests(args.series)
    have = existing_test_ids()
    todo = [
        it for it in items
        if str(it['id']) not in have or (not args.upload and not (MANIFESTS / f'{it["id"]}.json').exists())
    ]
    print(f'series {args.series}: {len(items)} tests, {len(todo)} to import')
    if not todo:
        return

    src = Path(tempfile.mkdtemp(prefix='rwa-sync-'))
    (src / 'papers').mkdir(parents=True, exist_ok=True)
    (src / 'assessments').mkdir(parents=True, exist_ok=True)
    (src / 'series_523_tests.json').write_text(json.dumps({'items': items}, ensure_ascii=False), encoding='utf-8')

    for it in todo:
        tid = str(it['id'])
        status, body = client.get(f'app/assessments/{tid}')
        if status != 200:
            print(f'  {tid}: assessment failed ({status}), skipping')
            continue
        (src / 'assessments' / f'{tid}.json').write_text(body, encoding='utf-8')

        status, body = client.post(f'app/assessments/{tid}/attempts', {'supports': ['bpsc']}, f'rwa-sync-{tid}')
        if status not in (200, 201):
            print(f'  {tid}: attempt failed ({status}), skipping')
            continue
        attempt = json.loads(body)
        qurl = attempt.get('questionsUrl')
        if not qurl:
            print(f'  {tid}: no questionsUrl, skipping')
            continue
        req = urllib.request.Request(qurl, headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(req, timeout=90) as r:
            paper = r.read()
        (src / 'papers' / f'{tid}.json').write_bytes(paper)
        print(f'  {tid}: paper captured ({len(json.loads(paper))} questions, attempt {attempt.get("attemptId")})')

    cmd = [sys.executable, str(ROOT / 'scripts/add_rwa_cop_2026.py'), '--src', str(src)]
    if args.upload:
        # The private directory is no longer committed. Publish only complete imports.
        complete = [it for it in items if str(it["id"]) in have or (src / "papers" / f'{it["id"]}.json').exists()]
        if len(complete) == len(have):
            raise SystemExit("No new complete RWA papers to publish")
        if not have.issubset({str(it["id"]) for it in complete}):
            raise SystemExit("Incomplete RWA feed. Keeping previous catalog.")
        (src / "series_523_tests.json").write_text(json.dumps({"items": complete}), encoding="utf-8")
        cmd.extend(["--upload", "--delta"])
    subprocess.run(cmd, check=True)


if __name__ == '__main__':
    main()
