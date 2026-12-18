#!/usr/bin/env python3
"""Restore pinned resources or merge a new public upstream snapshot into the current checkout."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
LOCK = "upstream.lock.json"
REPOSITORY = "https://github.com/webadderallorg/Recordly.git"
# Project metadata belongs to this repository, independent of the app source.
OWNED = {LOCK, ".gitignore", ".gitattributes", "README.md", "README.zh-CN.md",
         ".github/workflows/verify.yml", "scripts/publication_guard.py"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def target(root, name):
    path = PurePosixPath(name)
    require(path.parts and not path.is_absolute() and str(path) == name
            and not any(c in name for c in ("\\", "\n", "\r", "\t", "\0"))
            and not any(part.casefold() in (".git", "..") for part in path.parts),
            f"Unsafe path: {name!r}")
    file = root / name
    require(file.resolve() == file, f"Refusing symlink path: {name}")
    return file


def blob(data):
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def git_run(folder, *args, data=None, check=True):
    # Isolate the index and object store. A detached repack can race temporary directory cleanup.
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(LC_ALL="C", GIT_TERMINAL_PROMPT="0")
    cmd = ["git", "-c", "maintenance.auto=false", "-c", "gc.auto=0",
           "-c", "gc.autoDetach=false", "-c", "core.autocrlf=false",
           "-c", "core.filemode=true", "-c", "merge.conflictStyle=merge",
           "-c", "rerere.enabled=false", "-c", "commit.gpgSign=false",
           "-c", "user.name=Source sync", "-c", "user.email=sync@example.org", *args]
    result = subprocess.run(cmd, cwd=folder, env=env, input=data, stdout=subprocess.PIPE)
    if check:
        result.check_returncode()
    return result


def remote_refs():
    refs = ["refs/heads/main", "refs/heads/codex/recordly-mcp"]
    lines = git_run(ROOT, "ls-remote", REPOSITORY, *refs).stdout.decode().splitlines()
    return {ref: sha for sha, ref in (line.split() for line in lines)}


class Assembly:
    def __init__(self, folder, repo, pins):
        self.folder = folder
        self.git("init", "-q", "--object-format=sha1")
        for sha in pins:
            require(re.fullmatch("[0-9a-f]{40}", sha), "Use full commit IDs")
        if repo:
            # Only the object store is shared. The temporary index is always private.
            objects = git_run(repo, "rev-parse", "--path-format=absolute", "--git-path",
                              "objects").stdout.decode().strip()
            require("\n" not in objects, "Unsupported object path")
            (folder / ".git/objects/info/alternates").write_text(objects + "\n")
            shallow = Path(objects).parent / "shallow"
            if shallow.is_file():
                (folder / ".git/shallow").write_bytes(shallow.read_bytes())
        else:
            self.fetch_pins(pins)
        for sha in pins:
            require(self.git("cat-file", "-t", sha) == b"commit\n", f"Missing commit {sha}")

    def fetch_pins(self, pins):
        # A long-lived topic branch can outlive the initial shallow window.
        # Deepen only this temporary clone, never a caller's offline --repo.
        for depth in ("--depth=96", "--depth=384", "--depth=1536", "--unshallow"):
            self.git("fetch", "--no-auto-maintenance", "--no-tags", "--no-recurse-submodules", depth,
                     REPOSITORY, *pins)
            if len(pins) == 1:
                return
            probe = git_run(self.folder, "merge-base", *pins, check=False)
            if probe.returncode == 0:
                return
            require(probe.returncode == 1, "Unable to inspect upstream ancestry")
            if self.git("rev-parse", "--is-shallow-repository").strip() == b"false":
                break
        raise ValueError("Pinned commits have no common ancestor. Review the upstream branches.")

    def git(self, *args, data=None):
        return git_run(self.folder, *args, data=data).stdout

    def put(self, path, mode, data):
        oid = self.git("hash-object", "-w", "--stdin", data=data).decode().strip()
        self.git("update-index", "--add", "--cacheinfo", f"{mode},{oid},{path}")

    def tree(self):
        return self.git("write-tree").decode().strip()

    def prepare(self, upstream):
        main, mcp = upstream["main"], upstream["mcp"]
        if mcp is None:
            self.git("read-tree", main)
            upstream["merge_base"] = None
        else:
            upstream["merge_base"] = self.git("merge-base", main, mcp).decode().strip()
            merge = git_run(self.folder, "merge-tree", "--write-tree", "--name-only",
                            main, mcp, check=False)
            require(merge.returncode in (0, 1), "Unable to merge pinned commits")
            records = merge.stdout.split(b"\n\n", 1)[0].decode().splitlines()
            self.git("read-tree", records[0])
            if merge.returncode:
                require(records[1:] == ["electron/main.ts"],
                        "Review new upstream conflicts: " + ", ".join(records[1:]))
                # The main line retired the immediate-update action. Keep the MCP import order.
                old = (f"<<<<<<< {main}\n=======\n\tinstallDownloadedUpdateNow,\n"
                       f"\tisOfficialRelease,\n>>>>>>> {mcp}\n").encode()
                data = self.git("show", ":electron/main.ts")
                require(data.count(old) == data.count(b"<<<<<<< ") == 1,
                        "The updater conflict changed. Review it before continuing.")
                self.put("electron/main.ts", "100644", data.replace(old, b"\tisOfficialRelease,\n"))
        upstream["merged_tree"] = self.tree()

    def entries(self, tree):
        files = {}
        for row in self.git("ls-tree", "-rz", tree).split(b"\0"):
            if row:
                header, name = row.decode().split("\t", 1)
                mode, kind, oid = header.split()
                require(kind == "blob" and mode in ("100644", "100755"),
                        f"Unexpected link or submodule: {name}")
                files[name] = (mode, oid)
        return files

    def projected(self, tree, hidden):
        self.git("read-tree", tree)
        if hidden:
            self.git("update-index", "--force-remove", "-z", "--stdin",
                     data=b"".join(x.encode() + b"\0" for x in sorted(hidden)))
        return self.tree()

    def merge(self, old, local, new):
        # The two snapshots share an explicit base. No synthetic commit can enter origin.
        parent = self.git("commit-tree", old, "-m", "Previous community tree").strip().decode()
        def child(tree):
            return self.git("commit-tree", tree, "-p", parent, "-m", "Candidate").strip().decode()
        result = git_run(self.folder, "merge-tree", "--write-tree", "--name-only",
                         child(local), child(new), check=False)
        records = result.stdout.split(b"\n\n", 1)[0].decode().splitlines()
        require(result.returncode == 0 and records,
                "Conflicts, no changes written: " + ", ".join(records[1:]))
        return records[0]

    def extract(self, tree, names, output):
        output.mkdir()
        if names:
            self.git("read-tree", tree)
            self.git("checkout-index", "--stdin", "-z", f"--prefix={output}/",
                     data=b"".join(x.encode() + b"\0" for x in sorted(names)))


def lock_bytes(lock):
    rows = [{"git_blob": oid, "path": name} for name, oid in sorted(lock["local_files"].items())]
    return (json.dumps(dict(lock, local_files=rows), indent=2, ensure_ascii=False) + "\n").encode()


def read_lock(root):
    lock = json.loads(target(root, LOCK).read_bytes())
    require(lock["schema"] == 1 and lock["upstream"]["repository"] == REPOSITORY,
            "Unrecognized upstream lock")
    rows = lock["local_files"]
    require(isinstance(rows, list), "Expected a list of pinned files")
    lock["local_files"] = {row["path"]: row["git_blob"] for row in rows}
    require(len(rows) == len(lock["local_files"]), "Duplicate resource path")
    for name, oid in lock["local_files"].items():
        require(not reserved(name) and re.fullmatch("[a-f0-9]{40}", oid), "Invalid local file")
        target(root, name)
    return lock


def pins(upstream):
    return [upstream["main"]] + ([upstream["mcp"]] if upstream["mcp"] else [])


def reserved(name):
    return name in OWNED or name.startswith("tools/")


def ignored(root, names):
    if not names:
        return set()
    result = git_run(root, "-c", "core.excludesFile=/dev/null", "-c", "core.ignoreCase=false",
                     "check-ignore", "--no-index", "--stdin", "-z", check=False,
                     data=b"".join(x.encode() + b"\0" for x in names))
    require(result.returncode in (0, 1), "Cannot check ignore rules")
    return set(filter(None, result.stdout.decode().split("\0")))


def read_files(root, files):
    missing = set()
    for name, expected in files.items():
        dest = target(root, name)
        if dest.exists():
            require(dest.is_file() and blob(dest.read_bytes()) == expected,
                    f"Locally changed pinned file, preserving it: {name}")
        else:
            missing.add(name)
    return missing


def replace_files(root, plan):
    # Preflight the entire batch before making a change. Roll back a failed install.
    previous = {}
    for name, (expected, _src) in plan.items():
        file = target(root, name)
        if file.exists():
            require(file.is_file() and expected and blob(file.read_bytes()) == expected,
                    f"Refusing to overwrite: {name}")
            previous[name] = (file.read_bytes(), file.stat().st_mode & 0o777)
        else:
            require(expected is None, f"File changed during sync: {name}")
            previous[name] = None

    def install(name, item):
        dest = target(root, name)
        if item is None:
            dest.unlink(missing_ok=True)
            return
        data, mode = item
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as fp:
            tmp = Path(fp.name)
            fp.write(data)
        try:
            tmp.chmod(mode)
            os.replace(tmp, dest)
        finally:
            tmp.unlink(missing_ok=True)

    written = []
    try:
        for name, (_, src) in plan.items():
            current = target(root, name)
            if previous[name] is None:
                require(not current.exists(), f"New file appeared: {name}")
            else:
                require(current.read_bytes() == previous[name][0], f"Concurrent edit: {name}")
            install(name, (src.read_bytes(), src.stat().st_mode & 0o777) if src else None)
            written.append(name)
    except BaseException:
        for name in reversed(written):
            install(name, previous[name])
        raise


def restore_archive(root, archive, files, missing, scratch):
    # Treat a build cache as untrusted. Write only the missing lock entries,
    # never honor ZIP paths, permissions or symlinks.
    stage = scratch / "resources"
    with zipfile.ZipFile(archive) as cache:
        names = cache.namelist()
        require(len(names) == len(files) and set(names) == files.keys(),
                "Cache must contain exactly the pinned resources")
        for name in sorted(missing):
            dest = target(stage, name)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with cache.open(name) as src, dest.open("xb") as out:
                while block := src.read(1024 * 1024):
                    out.write(block)
            require(blob(dest.read_bytes()) == files[name], f"Invalid cached resource: {name}")
    replace_files(root, {n: (None, stage / n) for n in sorted(missing)})


def setup(root, lock, scratch, repo, strict=False):
    files = lock["local_files"]
    indexed = set(git_run(root, "ls-files", "-z").stdout.decode().split("\0"))
    require(not files.keys() & indexed, "Local resources found in the Git index")
    exposed = files.keys() - ignored(root, files)
    require(not exposed, f"Missing ignore rules: {sorted(exposed)[:4]}")
    missing = read_files(root, files)
    archive = os.environ.get("RECORDLY_RESOURCE_ARCHIVE")
    if archive and missing and not (strict or repo):
        restore_archive(root, archive, files, missing, scratch)
    elif strict or missing:
        upstream = lock["upstream"].copy()
        db = Assembly(scratch, repo, pins(upstream))
        db.prepare(upstream)
        require(upstream == lock["upstream"], "Community merge differs from lock")
        entries = db.entries(upstream["merged_tree"])
        require(all(entries.get(n, (None, None))[1] == h for n, h in files.items()),
                "Resource list differs from upstream")
        if strict:
            require(not missing, "Missing local resources. Run npm run setup.")
            absent = set(entries) - indexed - files.keys()
            require(not absent, f"Community files missing from source: {sorted(absent)[:4]}")
        elif missing:
            stage = scratch / "resources"
            db.extract(upstream["merged_tree"], missing, stage)
            require(not read_files(stage, {n: files[n] for n in missing}), "Incomplete extraction")
            replace_files(root, {n: (None, stage / n) for n in sorted(missing)})
    print(f"Verified {len(files)} pinned files, restored {len(missing)}.")


def synchronize(root, lock, scratch, repo, new, write):
    old = lock["upstream"].copy()
    if pins(old) == pins(new):
        print("Already at the selected upstream commits.")
        return
    require(not git_run(root, "status", "--porcelain", "--untracked-files=normal").stdout,
            "Commit or set aside project edits before syncing.")
    starting_head = git_run(root, "rev-parse", "HEAD^{tree}").stdout.decode().strip()
    local = lock["local_files"]
    missing = read_files(root, local)
    db = Assembly(scratch, repo, pins(old))
    db.prepare(old)
    require(old == lock["upstream"], "Previous community merge differs from lock")
    if not repo:
        db.fetch_pins(pins(new))
    db.prepare(new)
    old_files, new_files = db.entries(old["merged_tree"]), db.entries(new["merged_tree"])
    require(all(old_files.get(n, (None, None))[1] == h for n, h in local.items()),
            "Invalid local resource in previous lock")
    new_names = new_files.keys() - old_files.keys()
    for name in new_names:
        target(root, name)
        require(not reserved(name), f"Upstream now ships a project-owned file: {name}")
    # New media stays upstream. A source file is always reviewed as a normal Git change.
    next_hidden = ((local.keys() & new_files.keys()) | ignored(root, new_names))
    next_local = {n: new_files[n][1] for n in sorted(next_hidden)}
    before = db.projected(old["merged_tree"], local.keys() | {x for x in old_files if reserved(x)})
    after = db.projected(new["merged_tree"], next_hidden | {x for x in new_files if reserved(x)})
    objects = git_run(root, "rev-parse", "--path-format=absolute", "--git-path",
                      "objects").stdout.decode().strip()
    require("\n" not in objects, "Unsupported object path")
    with (scratch / ".git/objects/info/alternates").open("a") as stream:
        stream.write(objects + "\n")
    merged = db.merge(before, starting_head, after)
    current, result = db.entries(starting_head), db.entries(merged)
    require(not next_local.keys() & result.keys(), "New resource overlaps local code")
    updated = {n for n in current.keys() | result.keys() if current.get(n) != result.get(n)}
    assets = {n for n in local.keys() | next_local.keys() if local.get(n) != next_local.get(n)}
    require(not updated & assets, "Review changes to resource ownership")
    print(db.git("diff", "--stat", starting_head, merged).decode().strip())
    print(f"Source files changed: {len(updated)}. Local resources changed: {len(assets)}.")
    if not write:
        print("Trial only. Add --write after reviewing these commits.")
        return
    source = scratch / "source"
    restored = scratch / "resources"
    db.extract(merged, updated & result.keys(), source)
    db.extract(new["merged_tree"], assets & next_local.keys(), restored)
    plan = {}
    for n in sorted(updated):
        path = target(source, n) if n in result else None
        plan[n] = (current[n][1] if n in current else None, path)
    for n in sorted(assets):
        path = target(restored, n) if n in next_local else None
        if path:
            require(blob(path.read_bytes()) == next_local[n], "Resource verification failed")
        plan[n] = (None if n in missing else local.get(n), path)
    updated_lock = scratch / LOCK
    updated_lock.write_bytes(lock_bytes(dict(lock, upstream=new, local_files=next_local)))
    plan[LOCK] = (current[LOCK][1], updated_lock)
    replace_files(root, plan)
    print("Updated files only. Review git diff and run the tests before committing.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["setup", "check", "sync"])
    parser.add_argument("--repo", type=Path, help="Read pinned commits from an existing clone")
    parser.add_argument("--main", help="Candidate main SHA")
    parser.add_argument("--mcp", help="Candidate MCP SHA")
    parser.add_argument("--main-only", action="store_true", help="Upstream now includes MCP")
    parser.add_argument("--write", action="store_true", help="Apply a conflict-free update")
    args = parser.parse_args()
    require(args.action == "sync" or not (args.write or args.main_only or args.main or args.mcp),
            "Only sync accepts update flags")
    require(not (args.main_only and args.mcp), "Select an MCP commit or --main-only")
    lock = read_lock(ROOT)
    with tempfile.TemporaryDirectory(prefix="recordly-sync-") as temp:
        scratch = Path(temp).resolve()
        if args.action != "sync":
            setup(ROOT, lock, scratch, args.repo, args.action == "check")
            return
        new = lock["upstream"].copy()
        if not (args.main or args.mcp):
            require(not args.repo, "Offline sync needs an explicit --main or --mcp commit")
            refs = remote_refs()
            args.main = refs["refs/heads/main"]
            if new["mcp"] and not args.main_only:
                args.mcp = refs.get("refs/heads/codex/recordly-mcp")
                require(args.mcp, "Inspect main before choosing --main-only")
        new.update(main=args.main or new["main"],
                   mcp=None if args.main_only else args.mcp or new["mcp"])
        print("main", new["main"], "mcp", new["mcp"] or "integrated")
        synchronize(ROOT, lock, scratch, args.repo, new, args.write)


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError, zipfile.BadZipFile, subprocess.CalledProcessError) as exc:
        sys.exit(f"Sync stopped: {exc}")
