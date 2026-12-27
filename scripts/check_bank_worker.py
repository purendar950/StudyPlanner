"""Verify deployed Worker delivery against the committed release catalogue."""
import hashlib
import json
import os
from urllib.request import Request, urlopen
from pathlib import Path
from check_strg import client

s3 = client("https://s3.us-east-1.strg.net", "us-east-1", "STRG_ACCESS_KEY_ID", "STRG_SECRET_ACCESS_KEY")
catalog = json.loads(Path("apps/api/app/routers/banks.json").read_text())
for topic in ["ssc/topic/discount", "english/comprehension/rc", "railway/topic/discount"]:
    digest = catalog[topic]
    key = "qb/banks/" + digest + ".json.gz"
    url = "https://studyplanner-pack-cache.purendarchauhan70.workers.dev/" + key
    signed = s3.generate_presigned_url("get_object", Params={"Bucket":"studyplanner","Key":"private/"+key}, ExpiresIn=90)
    headers = {"Authorization": "Bearer " + os.environ["PACK_SECRET"], "X-Signed-Source": signed,
               "User-Agent": "StudyPlanner-Verification/1.0"}
    with urlopen(Request(url, headers=headers, method="POST"), timeout=35) as response:
        assert hashlib.sha256(response.read()).hexdigest() == digest
    print("Verified", topic)
