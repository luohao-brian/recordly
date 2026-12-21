"""Exercise the index and the complete commit history without publishing fixtures."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
GUARD = ROOT / "scripts/publication_guard.py"
RULES = runpy.run_path(str(GUARD))
ARTIFACTS = """
key.txt KEY.TXT secret_key.txt secret keys tokens token token.txt access-token.txt client-token.json
workspace.secrets.json trace traces sample.traces debug.TrAcE.JSON image.cr2 canvas.xcf audio.CAF
image.png screen.PnG shot.jpg photo.HEIC icon.svg scene.gif thumb.webp clip.Mp4 raw.mov
speech.wav project.recordly take.cursor.json take.recordly-session.json take.recording-diagnostics.json
take.webcam-ranges.json clients.json trace.zip traces/content info.trace trace.json trace-result.json
recording.har signing.p12 credentials.json signing.key sample.PEM .env .env.local key id_ed25519
secrets.json archive.kdbx auth.json screenshots/notes.txt recordings/notes.txt playwright-report/index.html
take.system.wav.json take.mic.wav.json cursor-telemetry.json session.capture.json demo.webm
agent.jsonl library.json .ssh/config private.pem data.sqlite capture.pfx clip.DNG source.bundle
""".split()


class PublicationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.git("init", "-q")
        (self.repo / ".gitignore").write_bytes((ROOT / ".gitignore").read_bytes())

    def git(self, *args, data=None):
        return subprocess.check_output(["git", "-c", "core.ignorecase=false",
                                        "-c", "core.excludesFile=/dev/null",
                                        "-c", "user.name=Fixture", "-c",
                                        "user.email=fixture@users.noreply.github.com", *args],
                                       cwd=self.repo, env=self.env, input=data)

    def test_ignore_and_guard_cover_artifacts(self):
        expected = {prefix + path for prefix in ("", "src/", "services/recordly-mcp/")
                    for path in ARTIFACTS}
        allowed = ["scripts/recordly", "skills/recordly/SKILL.md", "src/helpers/key.ts",
                   "electron/native/portal-cursor/src/token.rs", "src/i18n/locales/en/shortcuts.json",
                   "src/i18n/locales/zh-CN/capture.json", "services/recordly-mcp/server.mjs",
                   "services/recordly-mcp/permissions.d.mts"]
        expected.add(".github/workflows/release.yml")
        allowed += [".github/workflows/verify.yml", ".github/workflows/upstream.yml"]
        paths = "\n".join(sorted(expected) + allowed) + "\n"
        ignored = self.git("check-ignore", "--no-index", "--stdin", data=paths.encode())
        self.assertEqual(expected, set(ignored.decode().splitlines()))
        for path in expected:
            with self.subTest(path=path), self.assertRaises(ValueError):
                RULES["check_path"](path)
        for path in allowed:
            RULES["check_path"](path)

    def test_typescript_references_and_negative_url_fixtures(self):
        inspect = RULES["inspect_text"]
        with self.assertRaises(ValueError):
            RULES["check_path"]("src/video.mts")
        ref = b"const token = " + b"entry.env.RECORDLY_AGENT_TOKEN;"
        path = b"/home/" + b"test/.config"
        url = b"https://" + b"user:pass@wallpapers.recordly.test"
        inspect(ref, "electron/client.ts")
        inspect(path + b" " + url, "electron/client.test.ts")
        for data, label in [(path, "src/client.ts"), (url, "src/client.ts"),
                            (path.replace(b"test", b"alice"), "src/client.test.ts"),
                            (url.replace(b"pass", b"other"), "src/client.test.ts"),
                            (ref.replace(b"entry.env", b"'entry.env").replace(b";", b"';"), "src/client.ts"),
                            (ref + b"\\nconst token = " + b"x" * 32, "src/client.ts"),
                            (url + b" " + url.replace(b"pass", b"other"), "src/client.test.ts")]:
            with self.subTest(label=label), self.assertRaises(ValueError):
                inspect(data, label)

    def test_credentials_or_embedded_media_do_not_appear_in_errors(self):
        for payload in [b"\0", b"\xff", b"X" * (RULES["LIMIT"] + 1),
                        b"API_KEY=" + b"a7Zx" * 9, b"token = " + b"sk-" + b"x" * 32,
                        b"data:image/png;base64," + b"A" * 256]:
            with self.assertRaises(ValueError) as caught:
                RULES["inspect_text"](payload, "code.ts")
            self.assertNotIn(payload, str(caught.exception).encode())

    def test_force_add_and_cleaning_worktree_cannot_hide_index(self):
        lock = self.repo / "upstream.lock.json"
        lock.write_text(json.dumps({"local_files": [{"git_blob": "a" * 40, "path": "src/only.ts"}]}))
        for name, content in (("src/image.png", "text"), ("README.md", "sk-" + "X" * 36),
                              ("src/only.ts", "text"), ("private/other.py", "print(1)")):
            self.git("read-tree", "--empty")
            file = self.repo / name
            file.parent.mkdir(exist_ok=True)
            file.write_text(content)
            self.git("add", "-f", "--", name, lock.name)
            file.write_text("clean")
            result = subprocess.run([sys.executable, GUARD, "staged"], cwd=self.repo,
                                    capture_output=True, env=self.env)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"Publication stopped:", result.stderr)

    def test_clean_tip_cannot_hide_a_parent_recording(self):
        (self.repo / "demo.MOV").write_text("fixture")
        self.git("add", "-f", "demo.MOV")
        parent = self.git("commit-tree", self.git("write-tree").strip(), "-m", "Initial").strip()
        self.git("read-tree", "--empty")
        tip = self.git("commit-tree", self.git("write-tree").strip(), "-p", parent, "-m", "Clean").strip()
        line = b"refs/heads/main " + tip + b" refs/heads/main " + (b"0" * len(tip)) + b"\n"
        result = subprocess.run([sys.executable, GUARD, "push"], input=line, cwd=self.repo,
                                capture_output=True, env=self.env)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"demo.MOV", result.stderr)


if __name__ == "__main__":
    unittest.main()
