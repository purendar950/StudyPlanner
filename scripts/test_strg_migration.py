import hashlib
from io import BytesIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock

from botocore.exceptions import ClientError
from migrate_strg import transfer
from strg_manifests import match


class MigrationTests(unittest.TestCase):
    def setUp(self):
        self.data = b'{"meta":{}}'
        self.src, self.dst = Mock(), Mock()
        self.src.get_object.return_value = {"Body": BytesIO(self.data), "ContentType": "application/json"}
        self.dst.get_object.return_value = {"Body": BytesIO(self.data)}
        self.obj = {"Size": len(self.data), "Key": "tests/a.json",
                    "ETag": '"' + hashlib.md5(self.data).hexdigest() + '"'}
        self.job = ("source", self.obj, "private/tests/a.json")
        self.dst.head_object.side_effect = self.error(404)

    def error(self, status):
        return ClientError({"Error": {"Code": str(status)},
                            "ResponseMetadata": {"HTTPStatusCode": status}}, "HeadObject")

    def test_copy(self):
        self.assertEqual(transfer(self.src, self.dst, self.job), "copied")
        args = self.dst.put_object.call_args.kwargs
        self.assertNotIn("IfNoneMatch", args)
        self.assertEqual(args["Metadata"]["sha256"], hashlib.sha256(self.data).hexdigest())
        self.assertEqual(args["Key"], self.job[2])
        self.assertEqual(self.src.get_object.call_args.kwargs["IfMatch"], self.obj["ETag"])

    def test_existing(self):
        self.dst.head_object.side_effect = None
        self.dst.head_object.return_value = {"Metadata": {"origin": "production"}}
        self.assertEqual(transfer(self.src, self.dst, self.job), "retained")
        self.dst.put_object.assert_not_called()

    def test_conflict(self):
        self.dst.head_object.side_effect = None
        self.dst.head_object.return_value = {"Metadata": {}}
        self.dst.get_object.return_value = {"Body": BytesIO(b"new")}
        with self.assertRaises(FileExistsError):
            transfer(self.src, self.dst, self.job)
        self.dst.put_object.assert_not_called()

    def test_unauthorized(self):
        self.dst.head_object.side_effect = self.error(403)
        with self.assertRaises(ClientError):
            transfer(self.src, self.dst, self.job)
        self.dst.put_object.assert_not_called()

    def test_bad_readback(self):
        self.dst.get_object.return_value = {"Body": BytesIO(b"bad")}
        with self.assertRaises(IOError):
            transfer(self.src, self.dst, self.job)

    def test_bad_source(self):
        with self.assertRaises(IOError):
            transfer(self.src, self.dst, self.job, b'x' * len(self.data))
        self.dst.put_object.assert_not_called()

    def test_cache_integrity(self):
        with tempfile.TemporaryDirectory() as path:
            directory = Path(path)
            (directory / "candidate").write_bytes(self.data)
            row = dict(fileName=self.obj["Key"], contentType="application/json",
                       contentLength=len(self.data), contentMd5=hashlib.md5(self.data).hexdigest(),
                       contentSha1=hashlib.sha1(self.data).hexdigest(), fileInfo={})
            key = self.job[2], self.obj["ETag"], len(self.data)
            candidate = match(directory, [row])[key]
            self.assertEqual(transfer(self.src, self.dst, self.job, candidate), "restored")
            self.src.get_object.assert_not_called()
            for attr in [dict(contentSha1="bad"), dict(contentMd5="bad"), dict(fileInfo={"k": "v"}),
                         dict(contentLength=1), dict(fileName="other.json")]:
                self.assertEqual(match(directory, [{**row, **attr}]), {})


if __name__ == "__main__":
    unittest.main()
