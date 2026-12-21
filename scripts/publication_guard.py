#!/usr/bin/env python3
"""Inspect staged Git blobs or outgoing history. Never print matched secret values."""
from __future__ import annotations

import fnmatch
from functools import lru_cache
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

LIMIT = 1024 * 1024
BLOCKED = frozenset("""
svgz dng dmp ppk kdbx exe dll dylib bin node wasm so ttf otf woff woff2 bundle gguf onnx safetensors pack diff patch caf cr2 cr3 nef arw xcf dib jp2 b64 base64 traces
png jpg jpeg jfif gif webp svg ico icns apng avif heic heif bmp jxl tif tiff pdf psd
mp4 m4v mkv mov webm avi flv mpg mpeg wmv m3u8 mp3 wav aac flac ogg opus m4a aiff aif pcm raw
srt vtt recordly arec trace jsonl ndjson har pcap pcapng log dump crash ips etl prof cpuprofile
heapsnapshot db sqlite sqlite3 tmp zip gz tar tgz 7z rar xz bak pyc env key keys pem der cer crt
p8 p12 pfx jks keystore keychain keychain-db mobileprovision provisionprofile token dmg
""".split())
PRIVATE = """
*.recordly-session.json *.recording-session.json *.recording-diagnostics.json *.webcam-ranges.json
*.system.wav.json *.mic.wav.json *.recordly.* cursor.json capture.json cursor-telemetry.json
hud-overlay-settings.json recordings-settings.json countdown-settings.json shortcuts.json
.claude.json mcp.json opencode.json claude_desktop_config.json .pypirc id_ecdsa* id_dsa*
.trace .traces screenshot
token tokens secret *.traces.* *.secrets.* *.secret.* *.token.* *.tokens.* *.keys.* *.credentials.*
*.auth.json private_key* private-key* access_token* access-token*
key keys key.json keys.json *-key.json *_key.json *.secret *.secrets .secrets* *.envrc
tokens.json auth.json .env .env.* *.env.* .dev.vars* .npmrc .netrc .git-credentials .ssh .aws .codex .claude
.mcp.json clients.json app-settings.json library.json recent-projects.json credentials*
*credentials.json secret.* secrets secrets.* token.json *.key.* *api-key* *api_key* *apikey*
*.local *.local.json *.cursor.json *.capture.json id_rsa* id_ed25519* *.app *.bundle
trace traces trace.* trace-* trace_* *.trace.* *trace*.json *.log.* *.sqlite* screenshots
recordings captures exports previews playwright-report test-results logs __pycache__ .ds_store
""".split()
EXPORTED_CREDENTIAL = re.compile(r"(?:^|[._-])(?:key|token|secret)s?\.(?:txt|json)$")
RULES = {
    "machine-specific path": re.compile(r"(?i)(?:/(?:Users|home)/[^\s/]+/|[/]var/folders/|[A-Z]:\\+Users\\+)"),
    "private key": re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"),
    "credential": re.compile(r"(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[\w]{20,}|sk-[\w-]{20,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{15,})"),
    # A bare expression such as a keychain lookup is code. Match complete literals.
    "literal secret": re.compile(
        r"""(?im)\b(?:api[_-]?key|[\w-]*token|secret|password|passwd|access[_-]?key)\b['"]?"""
        r"""\s*[:=]\s*['"]?(?!process\.|import\.|os\.|window\.|config\.)"""
        r"""[A-Za-z0-9+/_.=-]{18,}(?![A-Za-z0-9+/_.=(\-])"""
    ),
    "secret assignment": re.compile(
        r"""(?im)\b(?:[\w-]*api[_-]?key|[\w-]*secret(?:[_-]?key)?|password|passwd|access[_-]?key|token)"""
        r"""\b['"]?\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{12,}(?![A-Za-z0-9+/_.=(\-])"""
    ),
    "authorization": re.compile(r"(?i)\b(?:bearer|basic)\s+[A-Za-z0-9_.+/=-]{18,}|https?://[^\s/:@]+:[^\s/@]+@"),
    "embedded binary": re.compile(r"(?im)^GIT binary patch$|data:[^\s,]{1,96};base64,[a-z0-9+/]{30,}|iVBORw0KGgo[a-z0-9+/]{12,}|[a-z0-9+/]{500,}"),
}
SOURCE_SUFFIXES = {
    ".c", ".cjs", ".cpp", ".css", ".cu", ".gpl", ".h", ".html", ".js", ".jsx",
    ".json", ".json5", ".lock", ".md", ".mjs", ".nsh", ".plist", ".ps1", ".py",
    ".rb", ".rs", ".sh", ".swift", ".toml", ".ts", ".tsx", ".txt", ".yml",
}
SPECIAL_NAMES = {".gitattributes", ".gitignore", "LICENSE", "NOTICE", "AUTHORS",
                 "COPYING", "Makefile"}
SOURCE_DIRS = {"build", "docs", "icons", "electron", "public", "scripts", "skills", "src", "tests", "tools"}


def git(*args):
    return subprocess.check_output(["git", *args])


def inspect_text(data, label):
    if len(data) > LIMIT or b"\0" in data:
        raise ValueError(f"{label}: binary or oversized file")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise ValueError(f"{label}: not UTF-8 text") from None
    for reason, rule in RULES.items():
        for match in rule.finditer(text):
            # The agent client reads a property, never a quoted token literal.
            if (reason == "literal secret" and label.endswith(".ts")
                    and re.fullmatch(r"token = (?:\w+\.)+env\.RECORDLY_AGENT_TOKEN", match[0])
                    and text[match.end():match.end() + 1] == ";"):
                continue
            # Synthetic home and rejected URL userinfo in upstream TypeScript tests.
            if label.endswith(".test.ts") and (
                (reason == "machine-specific path" and match[0] == "/home/" + "test/")
                or (reason == "authorization" and match[0] == "https://" + "user:pass@")
            ):
                continue
            line = text.count("\n", 0, match.start()) + 1
            raise ValueError(f"{label}:{line}: {reason}")


# Only the upstream translation resources share names with local recording metadata.
LOCALE_RESOURCE = re.compile(r"src/i18n/locales/[A-Za-z0-9-]+/(capture|shortcuts)\.json")


@lru_cache(maxsize=None)
def check_path(name):
    path = Path(name)
    if (not name or name != path.as_posix() or path.is_absolute() or ".." in path.parts
            or any(c in name for c in ("\\", "\r", "\n", "\t"))):
        raise ValueError("Unsafe source path")
    if (len(path.parts) > 1 and path.parts[0] not in SOURCE_DIRS
            and not name.startswith("services/recordly-mcp/")
            and name not in {".github/workflows/verify.yml", ".github/workflows/upstream.yml"}):
        raise ValueError(f"Not a project source directory: {name}")
    if (path.suffix.lower() not in SOURCE_SUFFIXES and path.name not in SPECIAL_NAMES
            and not name.endswith(".d.mts") and name != "scripts/recordly"):
        raise ValueError(f"Not a source file: {name}")
    if LOCALE_RESOURCE.fullmatch(name):
        return
    for part in name.casefold().split("/"):
        if (("." in part and part.rsplit(".", 1)[-1] in BLOCKED)
                or EXPORTED_CREDENTIAL.search(part)
                or any(fnmatch.fnmatchcase(part, p) for p in PRIVATE)):
            raise ValueError(f"Local artifact refused: {name}")


def entries(rev):
    if rev:
        records = git("ls-tree", "-rz", rev)
    else:
        records = git("ls-files", "-s", "-z")
    result = {}
    for row in records.split(b"\0"):
        if not row:
            continue
        fields, raw = row.split(b"\t", 1)
        mode, kind, sha = fields.decode().split()
        result[os.fsdecode(raw)] = (mode, sha if rev else kind)
    return result


def check_files(rev, checked):
    items = entries(rev)
    if "upstream.lock.json" in items:
        lock = json.loads(git("cat-file", "blob", items["upstream.lock.json"][1]))
        overlap = items.keys() & {row["path"] for row in lock["local_files"]}
        if overlap:
            raise ValueError(f"Upstream-only resource: {sorted(overlap)[0]}")
    if not rev:
        changed = git("diff", "--cached", "--no-renames", "--name-only", "-z",
                      "--diff-filter=ACMRT").split(b"\0")
        items = {os.fsdecode(p): items[os.fsdecode(p)] for p in changed if p}
    pending = {}
    for name, (mode, sha) in items.items():
        check_path(name)
        if mode not in ("100644", "100755"):
            raise ValueError(f"Link or submodule refused: {name}")
        key = sha
        if key not in checked:
            pending[key] = name
    if not pending:
        return
    # One batch per tree keeps pre-commit checks fast. Read the size before the content.
    proc = subprocess.Popen(["git", "cat-file", "--batch"], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE)
    try:
        for key, name in pending.items():
            sha = key
            proc.stdin.write(sha.encode() + b"\n")
            proc.stdin.flush()
            header = proc.stdout.readline().split()
            if len(header) != 3 or header[:2] != [sha.encode(), b"blob"]:
                raise ValueError(f"Cannot read blob: {name}")
            size = int(header[2])
            if size > LIMIT:
                raise ValueError(f"Oversized blob refused: {name}")
            data = proc.stdout.read(size)
            if len(data) != size or proc.stdout.read(1) != b"\n":
                raise ValueError(f"Truncated blob: {name}")
            inspect_text(data, name)
            checked.add(key)
    finally:
        proc.stdin.close()
        proc.stdout.close()
        proc.wait()
    if proc.returncode:
        raise ValueError("Git blob inspection failed")


def history(refs):
    blobs, commits = set(), set()
    for spec in refs:
        for rev in git("rev-list", spec, "--").decode().splitlines():
            if rev in commits:
                continue
            commits.add(rev)
            info = git("show", "-s", "--format=%an%n%ae%n%cn%n%ce%n%B", rev)
            inspect_text(info, rev[:10])
            emails = info.splitlines()[1:4:2]
            if not all(x.endswith(b"@users.noreply.github.com")
                               or x == b"noreply@github.com" for x in emails):
                raise ValueError(f"{rev[:10]}: use a GitHub noreply email")
            check_files(rev, blobs)
    print(f"Verified {len(commits)} commits, {len(blobs)} text blobs.")


def gitleaks(*flags):
    if not shutil.which("gitleaks"):
        raise ValueError("Install Gitleaks 8.30+ to enable publication checks")
    subprocess.run(["gitleaks", "git", "--no-banner", "--redact=100", "--ignore-gitleaks-allow",
                    *flags, "."], check=True)


def install():
    # Git's named hooks coexist with the user's hooks directory. Pin the reviewed code locally.
    help_text = subprocess.run(["git", "hook", "-h"], capture_output=True)
    if b"hook list" not in help_text.stdout + help_text.stderr:
        raise ValueError("Use Git with named hook support or run the checks manually")
    if not shutil.which("gitleaks"):
        raise ValueError("Install Gitleaks 8.30+ first")
    dest = Path(git("rev-parse", "--git-path", "capture-publication-guard.py").decode().strip())
    dest.write_bytes(Path(__file__).read_bytes())
    for event, op in (("pre-commit", "staged"), ("pre-push", "push")):
        prefix = f"hook.capture-guard-{op}."
        command = 'python3 "$(git rev-parse --git-path capture-publication-guard.py)" ' + op
        git("config", "--local", prefix + "command", command)
        git("config", "--local", "--replace-all", prefix + "event", event)
        if f"capture-guard-{op}".encode() not in git("hook", "list", event):
            raise ValueError(f"Check named hook registration for {event}")


def main():
    op = sys.argv[1] if len(sys.argv) > 1 else ""
    if op == "install":
        install()
    elif op == "staged":
        check_files(None, set())
        gitleaks("--pre-commit", "--staged")
    elif op == "audit":
        history(["HEAD"])
        gitleaks("--log-opts=HEAD --full-history")
    elif op == "push":
        refs = []
        for line in sys.stdin:
            _, new, remote, _ = line.split()
            if not new.strip("0"):
                continue
            if not remote.startswith("refs/heads/") or git("cat-file", "-t", new) != b"commit\n":
                raise ValueError("Publish explicit branch commits only")
            refs.append(new)
        if refs:
            history(refs)
            gitleaks("--log-opts=" + " ".join(refs) + " --full-history")
    else:
        raise ValueError("Use install, staged, audit or push")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as exc:
        sys.exit(f"Publication stopped: {exc}")
