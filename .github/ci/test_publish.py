import hashlib
import json
import os
import tempfile
import unittest
from contextlib import chdir
from pathlib import Path
from unittest.mock import patch

import publish


class ReleaseTests(unittest.TestCase):
    def run_case(self, windows, android, previous="", latest="v0.3.4", ios="failure"):
        tag = "v0.3.5"
        releases = [{"tagName": latest, "isLatest": True, "isDraft": False}]
        if previous and latest != tag:
            releases.append({"tagName": tag, "isLatest": False, "isDraft": False})
        old_hash = hashlib.sha256(b"old").hexdigest()
        assets = [{"name": previous, "size": 3, "digest": "sha256:" + old_hash}]
        calls = []

        def fake_gh(command, *args):
            calls.append((command, *args))
            if command == "list":
                return json.dumps(releases)
            if command == "view":
                return json.dumps({"assets": assets})
            return ""

        with tempfile.TemporaryDirectory() as tmp, chdir(tmp), patch.object(
            publish, "gh", fake_gh
        ), patch.dict(os.environ, TAG=tag, WINDOWS=windows, ANDROID=android, IOS=ios):
            expected = {previous: old_hash} if previous else {}
            for status, path in (
                (windows, "artifacts/windows/a.exe"),
                (android, "artifacts/android/b.apk"),
                (ios, "artifacts/ios/c.ipa"),
            ):
                if status == "success":
                    installer = Path(path)
                    installer.parent.mkdir(parents=True)
                    installer.write_bytes(b"new")
                    expected.setdefault(installer.name, hashlib.sha256(b"new").hexdigest())
            publish.publish()
            self.assertEqual(Path("SHA256SUMS.txt").read_text(),
                             "".join(f"{expected[n]}  {n}\n" for n in sorted(expected)))
            binaries = [Path(p).name for cmd, _, *args in calls if cmd == "upload"
                        for p in args if p.endswith((".exe", ".apk", ".ipa"))]
            self.assertEqual(set(binaries), set(expected) - {previous})
            self.assertEqual(any(c[0] == "create" for c in calls), not previous)
            return [c[-1] for c in calls if c[0] == "edit"]

    def test_partial_and_full(self):
        self.assertEqual(self.run_case("success", "failure"), ["--latest=true"])
        self.assertEqual(self.run_case("failure", "success"), ["--latest=false"])
        self.assertEqual(self.run_case("success", "success"), ["--latest=true"])
        self.assertEqual(self.run_case("failure", "success", ios="success"), ["--latest=false"])

    def test_backfill(self):
        self.assertEqual(self.run_case("success", "success", "a.exe", "v0.3.5"), [])
        self.assertEqual(self.run_case("success", "failure", "b.apk"), ["--latest"])
        self.assertEqual(self.run_case("success", "failure", "b.apk", "v0.3.6"), [])

    def test_no_build(self):
        with self.assertRaisesRegex(ValueError, "No successful builds"):
            self.run_case("failure", "failure")


if __name__ == "__main__":
    unittest.main()
