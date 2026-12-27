from unittest.mock import Mock
import pytest
from app.core.strg import Strg
from app.core.config import Settings


def test_isolation():
    s = Settings(storage_origin="strg", strg_access_key_id="fake", strg_secret_access_key="fake")
    store = Strg(s)
    assert s.b2_enabled and s.strg_enabled
    args = dict(Bucket=s.b2_private_bucket, Key="qb/x")
    assert "/studyplanner/private/qb/x?" in store.generate_presigned_url("get_object", Params=args, ExpiresIn=90)
    store.s3 = Mock()
    store.get_object(**args)
    store.s3.get_object.assert_called_once_with(Bucket="studyplanner", Key="private/qb/x")
    with pytest.raises(ValueError):
        store.get_object(Bucket=s.b2_public_bucket, Key="../private/x")
    store.s3.list_objects_v2.return_value = {"Contents":[{"Key":"public/a"}]}
    assert store.list_objects_v2(Bucket=s.b2_public_bucket)["Contents"][0]["Key"] == "a"
