"""Rehearse source upgrades using temporary Git objects, without a hosting account."""
from pathlib import Path
import json
import subprocess
import tempfile
import unittest
import zipfile
from unittest.mock import patch

import sync


class UpstreamTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.origin, self.root = self.base / "community", self.base / "project"
        for path in self.origin, self.root:
            path.mkdir()
            self.git(path, "init", "-q", "--object-format=sha1")
        self.text = "one\n" + "unmodified\n" * 10 + "two\n"
        self.first = self.upstream(self.text, b"first")
        self.pinned = dict(repository=sync.REPOSITORY, main=self.first, mcp=None,
                           merge_base=None,
                           merged_tree=self.git(self.origin, "rev-parse", "HEAD^{tree}"))
        self.lock = dict(schema=1, upstream=self.pinned, local_files={"asset.png": sync.blob(b"first")})
        (self.root / "module.ts").write_text(self.text.replace("one", "mine"))
        (self.root / "extra.py").write_text("print('local')\n")
        (self.root / ".gitignore").write_text("*.png\n")
        (self.root / sync.LOCK).write_bytes(sync.lock_bytes(self.lock))
        self.save(self.root)

    def git(self, path, *args, data=None):
        return sync.git_run(path, *args, data=data).stdout.decode().strip()

    def save(self, directory):
        self.git(directory, "add", "-A")
        tree = self.git(directory, "write-tree")
        tip = sync.git_run(directory, "rev-parse", "--verify", "--quiet", "HEAD",
                            check=False).stdout.strip()
        parent = ["-p", tip.decode()] if tip else []
        oid = self.git(directory, "commit-tree", tree, *parent, "-m", "Fixture")
        self.git(directory, "update-ref", "HEAD", oid)
        return oid

    def upstream(self, text, asset):
        (self.origin / "module.ts").write_text(text)
        (self.origin / "asset.png").write_bytes(asset)
        return self.save(self.origin)

    def scratch(self):
        path = Path(tempfile.mkdtemp(dir=self.base))
        return path

    def setup_project(self, strict=False):
        sync.setup(self.root, sync.read_lock(self.root), self.scratch(), self.origin, strict)

    def upgrade(self, commit, write=True):
        new = dict(self.pinned, main=commit)
        sync.synchronize(self.root, self.lock, self.scratch(), self.origin, new, write)

    def test_setup_is_repeatable_and_preserves_edited_resources(self):
        self.setup_project()
        self.setup_project(strict=True)
        self.assertEqual(self.git(self.root, "status", "--porcelain"), "")
        (self.root / "asset.png").write_bytes(b"unsaved")
        with self.assertRaisesRegex(ValueError, "preserving"):
            self.setup_project()
        self.assertEqual((self.root / "asset.png").read_bytes(), b"unsaved")

    def test_offline_cache_checks_names_and_hashes_before_install(self):
        cache = self.base / "cache.zip"
        def restore():
            with patch.dict("os.environ", RECORDLY_RESOURCE_ARCHIVE=str(cache)):
                sync.setup(self.root, self.lock, self.scratch(), None)
        for key, value in [("../escape", b"first"), ("asset.png", b"changed")]:
            with zipfile.ZipFile(cache, "w") as out:
                out.writestr(key, value)
            with self.assertRaises(ValueError):
                restore()
            self.assertFalse((self.root / "asset.png").exists())
            self.assertFalse((self.base / "escape").exists())
        with zipfile.ZipFile(cache, "w") as out:
            out.writestr("asset.png", b"first")
        restore()
        self.assertEqual((self.root / "asset.png").read_bytes(), b"first")
        (self.root / "asset.png").write_bytes(b"edited")
        with self.assertRaisesRegex(ValueError, "preserving"):
            restore()

    def test_trial_then_merge_preserves_local_fix_and_local_addition(self):
        self.setup_project()
        (self.origin / "new.ts").write_text("new\n")
        new = self.upstream(self.text.replace("two", "theirs"), b"second")
        self.upgrade(new, False)
        self.assertFalse((self.root / "new.ts").exists())
        self.assertEqual(sync.read_lock(self.root), self.lock)
        self.upgrade(new)
        self.assertEqual((self.root / "module.ts").read_text(),
                         self.text.replace("one", "mine").replace("two", "theirs"))
        self.assertEqual((self.root / "new.ts").read_text(), "new\n")
        self.assertTrue((self.root / "extra.py").is_file())
        self.assertEqual((self.root / "asset.png").read_bytes(), b"second")
        self.assertEqual(sync.read_lock(self.root)["upstream"]["main"], new)
        self.assertEqual(self.git(self.root, "diff", "--cached", "--name-only"), "")
        self.save(self.root)
        self.setup_project(strict=True)

    def test_exact_updater_conflict_and_changed_hunk(self):
        filename = self.origin / "electron/main.ts"
        filename.parent.mkdir()
        old = "\tinstallDownloadedUpdateNow,\n"
        keep = "\tisOfficialRelease,\n"
        def revision(body):
            filename.write_text("left\n" + body + "right\n")
            return self.save(self.origin)
        common = revision(old)
        main = revision("")
        for extra in (keep, "\tsomethingElse,\n"):
            self.git(self.origin, "update-ref", "HEAD", common)
            topic = revision(old + extra)
            pins = dict(main=main, mcp=topic)
            assembly = sync.Assembly(self.scratch(), self.origin, [main, topic])
            if extra == keep:
                assembly.prepare(pins)
                self.assertEqual(assembly.git("show", ":electron/main.ts").decode(),
                                 "left\n" + keep + "right\n")
            else:
                with self.assertRaisesRegex(ValueError, "conflict changed"):
                    assembly.prepare(pins)

    def test_overlapping_fix_fails_before_changes(self):
        self.setup_project()
        new = self.upstream(self.text.replace("one", "theirs"), b"second")
        with self.assertRaisesRegex(ValueError, "Conflicts"):
            self.upgrade(new)
        self.assertEqual(sync.read_lock(self.root), self.lock)
        self.assertEqual((self.root / "asset.png").read_bytes(), b"first")
        self.assertEqual(self.git(self.root, "status", "--porcelain"), "")

    def test_edited_checkout_and_invalid_digest_are_never_overwritten(self):
        new = self.upstream(self.text, b"second")
        (self.root / "extra.py").write_text("working\n")
        with self.assertRaisesRegex(ValueError, "project edits"):
            self.upgrade(new)
        self.lock["local_files"]["asset.png"] = "0" * 40
        with self.assertRaisesRegex(ValueError, "differs"):
            sync.setup(self.root, self.lock, self.scratch(), self.origin)
        self.assertFalse((self.root / "asset.png").exists())

    def test_unsafe_paths_and_links_are_never_followed(self):
        (self.root / "link").symlink_to(self.origin)
        for path in (".git/config", "../other", "/outside", "link/asset.png"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                sync.target(self.root, path)

    def test_upstream_with_mcp_already_merged(self):
        self.setup_project()
        (self.origin / "mcp.ts").write_text("mcp\n")
        integrated = self.save(self.origin)
        self.upgrade(integrated)
        self.assertIsNone(sync.read_lock(self.root)["upstream"]["mcp"])
        self.assertEqual((self.root / "mcp.ts").read_text(), "mcp\n")

    def test_deepen_shallow_history_for_a_long_lived_topic(self):
        self.git(self.origin, "update-ref", "refs/heads/topic", self.first)
        self.git(self.origin, "update-ref", "refs/heads/community", self.first)
        history = []
        for step in range(119):
            parent = self.first if step == 0 else f":{step}"
            history.append(f"commit refs/heads/community\nmark :{step + 1}\n"
                           f"committer Fixture <fixture@example.org> {1700000000 + step} +0000\n"
                           f"data 4\nstep\nfrom {parent}\n\n")
        self.git(self.origin, "fast-import", "--quiet", data="".join(history).encode())
        head = self.git(self.origin, "rev-parse", "community")
        with patch.object(sync, "REPOSITORY", self.origin.as_uri()):
            db = sync.Assembly(self.scratch(), None, [head, self.first])
            self.assertEqual(db.git("merge-base", head, self.first).decode().strip(), self.first)


if __name__ == "__main__":
    unittest.main()
