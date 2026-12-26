"""One-shot migration for StudyPlanner. Run in the storage checkout."""
import hashlib
import json
import os
from pathlib import Path
import sys
import urllib.request
import urllib.error

URL = "https://api.supabase.com/v1/projects/zfjbhazcohkdcztijzwv/database/query"
SQL_SHA = "ea60cd7ae654427e0d1ff226d9387cfb0f67c5baf7eb96a023a560da07d9081e"
VERIFY = """
select has_function_privilege('service_role','public.sp_database_bytes()','execute')
  and not has_function_privilege('anon','public.sp_database_bytes()','execute')
  and not has_function_privilege('authenticated','public.sp_database_bytes()','execute') as ready,
  public.sp_database_bytes() as db_bytes
"""
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

def run():
    sql = Path("supabase/index_capacity.sql").read_bytes()
    if hashlib.sha256(sql).hexdigest() != SQL_SHA:
        sys.exit("Migration changed. Review before running.")
    token = os.getenv("SUPABASE_ACCESS_TOKEN", "").strip()
    if not token:
        sys.exit("SUPABASE_ACCESS_TOKEN missing. No SQL sent.")
    if token.startswith(('eyJ','sb_secret_', 'sb_publishable_')):
        sys.exit("A management token is required. No SQL sent.")
    opener = urllib.request.build_opener(NoRedirect)
    for stage, query in [('apply',sql.decode()),('verify',VERIFY)]:
        req = urllib.request.Request(URL, data=json.dumps({'query':query}).encode(),
            headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'})
        try:
            with opener.open(req,timeout=60) as response:
                result = response.read()
        except urllib.error.HTTPError as e:
            sys.exit(f"{stage} returned HTTP {e.code}. Check live state before retrying.")
        except OSError:
            sys.exit(f"{stage} connection failed. Check live state before retrying.")
        if stage == 'verify':
            rows = json.loads(result)
            if not isinstance(rows,list) or len(rows)!=1 or rows[0].get('ready') is not True:
                sys.exit("Schema verification failed. Keep rollout disabled.")
            print("Database size in bytes", int(rows[0]["db_bytes"]))
    print("Storage schema and access checks passed.")

if __name__ == '__main__':
    run()
