"""Build optional restore candidates offline. Only exact B2 matches can be used."""
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import urllib.request


def build(source, output):
    import migrate_ssc_from_rrb as ssc
    import migrate_railway_from_rrb as railway

    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        # Keep the generators' preview writes away from the working tree.
        ssc.STUDYPLANNER_ROOT = railway.STUDYPLANNER_ROOT = Path(tmp)
        for generate in (ssc.build_all_artifacts, railway.build_railway_artifacts):
            _, files = generate(source, Path(tmp) / 'b2-seed')
            for key, data in files.items():
                if not key.startswith('tests/') or not key.endswith('.json'):
                    continue
                # The original export predates the split between type and catalogType.
                # Keep both serializations as candidates only. Never change catalogType.
                legacy = data.replace(b'"type":"paid","catalogType":"paid"',
                                      b'"type":"free","catalogType":"paid"', 1)
                for blob in {data, legacy}:
                    (output / hashlib.sha256(blob).hexdigest()).write_bytes(blob)
            del files


def inventory(auth):
    api = auth['apiInfo']['storageApi']['apiUrl']

    def call(method, **params):
        request = urllib.request.Request(api + '/b2api/v3/' + method,
            headers={'Authorization': auth['authorizationToken'], 'Content-Type': 'application/json'},
            data=json.dumps(params).encode())
        with urllib.request.urlopen(request, timeout=90) as response:
            return json.load(response)

    buckets = call('b2_list_buckets', accountId=auth['accountId'])['buckets']
    bucket = next(b['bucketId'] for b in buckets if b['bucketName'] == os.environ['B2_PRIVATE_BUCKET'])
    start = {}
    while True:
        page = call('b2_list_file_names', bucketId=bucket, prefix='tests/', maxFileCount=10000, **start)
        yield from page['files']
        if not page.get('nextFileName'):
            break
        start = {'startFileName': page['nextFileName']}


def match(directory, records):
    # Use only plain JSON without any user metadata or special headers.
    # Match name, length, S3 ETag (at selection), B2 MD5 and B2 SHA-1.
    by_hash = {}
    for file in directory.iterdir():
        data = file.read_bytes()
        by_hash[len(data), hashlib.md5(data).hexdigest(), hashlib.sha1(data).hexdigest()] = data
    result = {}
    for row in records:
        name = row['fileName']
        if (not name.startswith('tests/') or not name.endswith('.json') or
                row.get('fileInfo') or row.get('contentType') != 'application/json'):
            continue
        digest = row.get('contentMd5')
        data = by_hash.get((row['contentLength'], digest, row.get('contentSha1')))
        if data is not None:
            result['private/' + name, '"' + digest + '"', len(data)] = data
    return result


if __name__ == '__main__':
    build(Path(sys.argv[1]), Path(sys.argv[2]))
