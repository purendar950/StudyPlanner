"""One-shot migration for StudyPlanner. Run in the storage checkout."""
import hashlib
import json
import os
from pathlib import Path
import sys
import urllib.request
import urllib.error

URL = "https://api.supabase.com/v1/projects/zfjbhazcohkdcztijzwv/database/query"
SQL_SHA = "5f2e6190415621a0b28034d46a306b5f7e1fd30b7c0079e8aa1b672e2046a9fa"
VERIFY = """
select count(*)=4 and bool_and(c.relrowsecurity
  and not has_table_privilege('anon',c.oid,'select,insert,update,delete')
  and not has_table_privilege('authenticated',c.oid,'select,insert,update,delete')
  and has_table_privilege('service_role',c.oid,'select'))
  and to_regclass('public.sp_pyq_words') is not null
  and exists(select 1 from pg_trigger where tgrelid='public.sp_pyq_index'::regclass
    and tgname='sp_version' and tgenabled='O')
  and has_function_privilege('service_role','public.sp_reserve_read(text)','execute')
  and has_function_privilege('service_role','public.sp_matching_papers(text[],integer)','execute')
  and not has_function_privilege('anon','public.sp_reserve_read(text)','execute')
  and not has_function_privilege('authenticated','public.sp_matching_papers(text[],integer)','execute')
  as ready, pg_database_size(current_database())::bigint as db_bytes
from pg_class c where c.relnamespace='public'::regnamespace
and c.relname in ('sp_catalog_docs','sp_read_usage','sp_pyq_index','sp_pyq_previous')
"""
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

def run():
    sql = Path("supabase/pack_delivery.sql").read_bytes()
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
