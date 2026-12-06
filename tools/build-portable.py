#!/usr/bin/env python3
"""Build or verify the portable Prism Stage release folder. Standard library only.

The release folder holds START HERE.html, SHA256SUMS.txt, Documentation/,
Reference Apps/, the editable prism-stage/ folder and Prism Stage.zip.

    py -3 tools/build-portable.py "C:\\Apps\\Prism Stage"          (Windows)
    python3 tools/build-portable.py "/Volumes/USB/Prism Stage"    (macOS, Linux)

A build copies the committed files of this Git checkout into prism-stage/,
writes Prism Stage.zip from that folder, regenerates SHA256SUMS.txt for the
whole release and then verifies it. --check only verifies: every manifest entry
exists and matches, no release file is missing from the manifest, and every
local link in START HERE.html resolves.
"""
import argparse
import hashlib
import os
import pathlib
import shutil
import subprocess
import sys
import urllib.parse
import zipfile
from html.parser import HTMLParser

REPO = pathlib.Path(__file__).resolve().parent.parent
STUDIO = "prism-stage"
ZIP_NAME = "Prism Stage.zip"
MANIFEST = "SHA256SUMS.txt"
START = "START HERE.html"
# Repository files that are not part of the portable studio.
EXCLUDED_PREFIXES = (".git", "docs/history/")
# Finder, Windows and editor metadata that copying to removable media creates.
JUNK_NAMES = {".DS_Store", "Thumbs.db", "desktop.ini"}
ZIP_TIME = (2026, 1, 1, 0, 0, 0)
EXECUTABLE_SUFFIXES = (".command", ".py")


def executable(rel):
    return rel.endswith(EXECUTABLE_SUFFIXES)


def unix_script_bytes(source):
    return source.read_bytes().replace(b"\r\n", b"\n")


def is_junk(name):
    return name in JUNK_NAMES or name.startswith("._")


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def git(*args):
    return subprocess.run(["git", "-C", str(REPO), *args], check=True, capture_output=True, text=True).stdout


def studio_files(allow_dirty):
    if not allow_dirty:
        changed = [line for line in git("status", "--porcelain", "--untracked-files=no").splitlines() if line]
        if changed:
            raise SystemExit(
                "The checkout has uncommitted changes, so the release would differ from Git:\n  "
                + "\n  ".join(changed)
                + "\nCommit or discard them, or pass --allow-dirty."
            )
    files = [f for f in git("ls-files", "-z").split("\0") if f]
    return sorted(f for f in files if not f.startswith(EXCLUDED_PREFIXES) and not is_junk(f.rsplit("/", 1)[-1]))


def release_files(release):
    """Every file the manifest should cover, as POSIX paths relative to the release."""
    out = []
    for root, dirs, names in os.walk(release):
        base = pathlib.Path(root)
        # A Git working copy kept next to the release is not part of it.
        dirs[:] = sorted(d for d in dirs if not is_junk(d) and not (base / d / ".git").exists() and d != ".git")
        for name in names:
            if is_junk(name):
                continue
            rel = (base / name).relative_to(release).as_posix()
            if rel != MANIFEST:
                out.append(rel)
    return sorted(out)


def copy_studio(release, files):
    target = release / STUDIO
    staging = release / (STUDIO + ".building")
    previous = release / (STUDIO + ".previous")
    for leftover in (staging, previous):
        if leftover.exists():
            shutil.rmtree(leftover)
    for rel in files:
        dest = staging / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        source = REPO / rel
        if executable(rel):
            # A Windows checkout can contain CRLF even when the script's Git blob uses LF.
            dest.write_bytes(unix_script_bytes(source))
            dest.chmod(0o755)
        else:
            shutil.copyfile(source, dest)
    # Swap only after the new copy is complete, so a failed build leaves the old one.
    if target.exists():
        target.rename(previous)
    staging.rename(target)
    if previous.exists():
        shutil.rmtree(previous)


def write_zip(release, files):
    temp = release / (ZIP_NAME + ".building")
    with zipfile.ZipFile(temp, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for rel in files:
            info = zipfile.ZipInfo(STUDIO + "/" + rel, ZIP_TIME)
            info.create_system = 3  # Unix archive attributes, including when building on Windows.
            info.external_attr = ((0o755 if executable(rel) else 0o644) | 0o100000) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            with open(release / STUDIO / rel, "rb") as handle:
                archive.writestr(info, handle.read())
    os.replace(temp, release / ZIP_NAME)


def write_manifest(release):
    lines = [sha256(release / rel) + "  " + rel for rel in release_files(release)]
    with open(release / MANIFEST, "w", encoding="utf-8", newline="\n") as handle:
        handle.write("\n".join(lines) + "\n")
    return len(lines)


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hrefs = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key in ("href", "src") and value:
                self.hrefs.append(value)


def check(release, files=None):
    problems = []
    manifest = release / MANIFEST
    listed = {}
    if not manifest.exists():
        problems.append("missing " + MANIFEST)
    else:
        for number, line in enumerate(manifest.read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip():
                continue
            digest, sep, rel = line.partition("  ")
            if not sep or len(digest) != 64:
                problems.append(f"{MANIFEST} line {number} is malformed")
                continue
            listed[rel] = digest
            path = release / rel
            if not path.is_file():
                problems.append("listed but missing: " + rel)
            elif sha256(path) != digest:
                problems.append("checksum mismatch: " + rel)
        for rel in release_files(release):
            if rel not in listed:
                problems.append("not in " + MANIFEST + ": " + rel)
    start = release / START
    if not start.exists():
        problems.append("missing " + START)
    else:
        parser = Links()
        parser.feed(start.read_text(encoding="utf-8"))
        for href in parser.hrefs:
            parts = urllib.parse.urlsplit(href)
            if parts.scheme or parts.netloc or not parts.path:
                continue
            if not (release / urllib.parse.unquote(parts.path)).exists():
                problems.append(START + " links to a missing file: " + href)
    if files is not None:
        # The shipped studio matches the checkout, with LF line endings for executable scripts.
        for rel in files:
            shipped = release / STUDIO / rel
            source = REPO / rel
            expected = hashlib.sha256(unix_script_bytes(source)).hexdigest() if executable(rel) else sha256(source)
            if not shipped.is_file() or sha256(shipped) != expected:
                problems.append("prism-stage differs from Git: " + rel)
    zip_path = release / ZIP_NAME
    if zip_path.exists():
        with zipfile.ZipFile(zip_path) as archive:
            bad = archive.testzip()
            if bad:
                problems.append(ZIP_NAME + " is corrupt at " + bad)
            names = {n[len(STUDIO) + 1:] for n in archive.namelist() if n.startswith(STUDIO + "/") and not n.endswith("/")}
            on_disk = {p.relative_to(release / STUDIO).as_posix() for p in (release / STUDIO).rglob("*") if p.is_file() and not is_junk(p.name)}
            if names != on_disk:
                problems.append(ZIP_NAME + " does not match the prism-stage folder")
    return problems


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("release", type=pathlib.Path, help="the release folder that holds START HERE.html")
    parser.add_argument("--check", action="store_true", help="verify only, change nothing")
    parser.add_argument("--allow-dirty", action="store_true", help="build even with uncommitted changes")
    args = parser.parse_args()
    release = args.release.resolve()
    if not (release / START).exists():
        parser.error(f"{release} has no {START}. Pass the release folder itself.")
    if release == REPO or REPO in release.parents:
        parser.error("The release folder must be outside this Git checkout.")
    files = None
    if not args.check:
        files = studio_files(args.allow_dirty)
        copy_studio(release, files)
        write_zip(release, files)
        count = write_manifest(release)
        print(f"Copied {len(files)} files to {STUDIO}/, wrote {ZIP_NAME} and {count} checksums.")
    problems = check(release, files)
    if problems:
        print(f"{len(problems)} problem(s) in {release}:", file=sys.stderr)
        for problem in problems:
            print("  " + problem, file=sys.stderr)
        return 1
    print("Release verified: checksums, Start Here links and the portable ZIP all match.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
