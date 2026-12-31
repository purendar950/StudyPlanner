"""Restore private originals to a temporary folder outside the checkout for tests."""
import gzip
import os
from pathlib import Path
from check_strg import client

s3 = client("https://s3.us-east-1.strg.net", "us-east-1", "STRG_ACCESS_KEY_ID", "STRG_SECRET_ACCESS_KEY")
root = Path(os.environ["BANK_SOURCE"]).resolve()
if root.is_relative_to(Path.cwd()):
    raise ValueError("Use a temporary folder outside the repository")
for subject, names in (("maths", ["ssc", "railway"]), ("english", ["grammar", "comprehension", "vocabulary"]), ("maths-best", ["ssc-best"])):
    if subject == "english" and os.environ.get("MATHS_ONLY"):
        continue
    folder = root / (subject + "-pyqs")
    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        try:
            body = s3.get_object(Bucket="studyplanner", Key=f"private/bank-source/v1/{name}.json.gz")["Body"].read()
        except Exception:
            if name == "ssc-best":
                continue
            raise
        (folder / (name + ".json")).write_bytes(gzip.decompress(body))
