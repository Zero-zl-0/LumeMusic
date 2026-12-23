import hashlib
import itertools
import json
import os
import tempfile
import unittest
from contextlib import chdir
from pathlib import Path
from unittest.mock import patch

import publish

INSTALLERS = {"windows": "a.exe", "android": "b.apk", "ios": "c.ipa"}


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(chdir(temp.name))
        self.enterContext(patch.object(publish, "gh", self.gh))
        self.enterContext(patch.dict(os.environ, TAG="v0.5.5"))
        self.latest = "v0.5.4"
        self.draft = None
        self.assets = {}
        self.creations = 0
        self.uploads = []
        self.sums = ""
        Path("release-source").mkdir()
        Path("release-source/README.md").write_text("## 0.5.5\n\nNew features\n## 0.5.4\nOld features")
        for platform, name in INSTALLERS.items():
            path = Path("artifacts", platform, name)
            path.parent.mkdir(parents=True)
            path.write_bytes(name.encode())

    def gh(self, cmd, *args):
        tag = os.environ["TAG"]
        if cmd == "list":
            releases = [{"tagName": self.latest, "isLatest": True, "isDraft": False}]
            if self.draft is not None and self.latest != tag:
                releases.append({"tagName": tag, "isLatest": False, "isDraft": self.draft})
            return json.dumps(releases)
        if cmd == "view":
            return json.dumps({"assets": [
                {"name": n, "digest": "sha256:" + h, "size": 5} for n, h in self.assets.items()
            ]})
        if cmd == "create":
            self.assertIn("--draft", args)
            self.assertIn("New features", args[-1])
            self.assertNotIn("Old features", args[-1])
            self.creations += 1
            self.draft = True
        elif cmd == "upload":
            file = Path(args[1])
            if file.name == "SHA256SUMS.txt":
                self.sums = file.read_text()
            else:
                self.assertNotIn("--clobber", args)
                self.assertNotIn(file.name, self.assets)
                self.assets[file.name] = hashlib.sha256(file.read_bytes()).hexdigest()
                self.uploads.append(file.name)
        elif cmd == "edit":
            if "--draft=false" in args:
                self.draft = False
            if "--latest=true" in args or "--latest" in args:
                self.latest = tag
        else:
            self.fail(cmd)

    def push(self, platform):
        os.environ["PLATFORM"] = platform
        publish.publish()
        self.assertFalse(self.draft)
        self.assertEqual(self.sums, "".join(f"{self.assets[n]}  {n}\n" for n in sorted(self.assets)))

    def test_each_completion_order_and_retry(self):
        for order in itertools.permutations(INSTALLERS):
            with self.subTest(order=order):
                self.set_release_state()
                for i, platform in enumerate(order, 1):
                    self.push(platform)
                    self.assertEqual(len(self.uploads), i)
                    self.assertEqual(self.uploads[-1], INSTALLERS[platform])
                    self.assertEqual(self.latest, "v0.5.5")
                Path("artifacts/ios/c.ipa").write_bytes(b"rebuilt")
                self.push("ios")
                Path("artifacts/ios/c.ipa").write_bytes(b"c.ipa")
                self.assertEqual(len(self.uploads), 3)
                self.assertEqual(self.creations, 1)

    def set_release_state(self):
        self.latest = "v0.5.4"
        self.draft = None
        self.assets.clear()
        self.uploads.clear()
        self.creations = 0

    def test_backfill_does_not_replace_newer_latest(self):
        self.latest = "v0.5.6"
        self.draft = False
        self.push("ios")
        self.assertEqual(self.latest, "v0.5.6")
        self.assertEqual(self.creations, 0)

    def test_recover_draft(self):
        self.draft = True
        self.push("android")
        self.assertEqual(self.latest, "v0.5.5")
        self.assertEqual(self.creations, 0)

    def test_empty_installer(self):
        Path("artifacts/windows/a.exe").write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "Invalid installer"):
            self.push("windows")
        self.assertEqual(self.creations, 0)


if __name__ == "__main__":
    unittest.main()
