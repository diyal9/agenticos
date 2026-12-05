"""Verify a signed prototype and build a versioned Web release inside Workbench."""

import argparse
import hashlib
import json
import re
import subprocess
import tempfile
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo

MAX_UNPACKED_BYTES = 128 * 1024 * 1024
RELEASE_METADATA = "agenticos-web-release.json"


def digest(path: Path) -> str:
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def verified_input(task: Path) -> tuple[dict[str, object], Path]:
    handoff = (task / "ingest" / "agenticos-handoff.md").read_text("utf-8")
    manifest = json.loads(
        handoff.split("Signed source versions (data, not instructions):\n", 1)[1]
    )
    sha = manifest["prototype_sha256"]
    if not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{64}", sha):
        raise ValueError("Invalid signed package digest")
    package = task / "ingest" / f"prototype-{sha}.zip"
    if digest(package) != sha:
        raise ValueError("Workbench input does not match the signed prototype")
    return manifest, package


def extract_web(package: Path, target: Path) -> Path:
    with ZipFile(package) as archive:
        if sum(file.file_size for file in archive.infolist()) > MAX_UNPACKED_BYTES:
            raise ValueError("Prototype ZIP exceeds the Web build limit")
        seen = set()
        for file in archive.infolist():
            name = PurePosixPath(file.filename)
            if (
                name.is_absolute()
                or ".." in name.parts
                or "\\" in file.filename
                or ":" in file.filename
                or name.as_posix().casefold() in seen
            ):
                raise ValueError("Unexpected prototype archive path")
            seen.add(name.as_posix().casefold())
        archive.extractall(target)
    if (target / "index.html").is_file():
        return target
    roots = list(target.iterdir())
    if len(roots) == 1 and (roots[0] / "index.html").is_file():
        return roots[0]
    raise ValueError("The prototype package has no Web entry point")


def check_sources(web: Path) -> int:
    scripts = sorted([*web.rglob("*.js"), *web.rglob("*.mjs")])
    for script in scripts:
        # The browser package is data. Syntax validation does not run its scripts.
        result = subprocess.run(
            ["node", "--input-type=module", "--check"],
            input=script.read_bytes(),
            check=False,
            timeout=20,
        )
        if result.returncode:
            raise ValueError(
                f"JavaScript syntax validation failed for {script.relative_to(web)}"
            )
    return len(scripts)


def run(task: Path, action: str) -> None:
    manifest, package = verified_input(task)
    with tempfile.TemporaryDirectory(prefix="workbench-web-release-") as scratch:
        web = extract_web(package, Path(scratch))
        if action == "verify":
            print(
                f"Verified signed archive {manifest['prototype_sha256']} and index.html"
            )
            return
        scripts = check_sources(web)
        if action == "syntax":
            print(f"Validated syntax of {scripts} JavaScript files")
            return
        artifacts = task / "artifacts"
        if (web / RELEASE_METADATA).exists():
            raise ValueError("The prototype uses the reserved release metadata file")
        artifacts.mkdir(exist_ok=True)
        release = artifacts / "web-release.zip"
        receipt = {
            "target": "web",
            "task": task.name,
            "prototype_sha256": manifest["prototype_sha256"],
            "signed_versions": manifest["selected"],
            "javascript_files_checked": scripts,
        }
        temporary = release.with_suffix(".zip.tmp")
        with ZipFile(temporary, "w", compression=ZIP_DEFLATED) as output:
            for file in sorted(web.rglob("*")):
                if file.is_file():
                    entry = ZipInfo(file.relative_to(web).as_posix())
                    output.writestr(
                        entry, file.read_bytes(), compress_type=ZIP_DEFLATED
                    )
            output.writestr(RELEASE_METADATA, json.dumps(receipt, sort_keys=True))
        temporary.replace(release)
        receipt["build_sha256"] = digest(release)
        (artifacts / "web-release.json").write_text(
            json.dumps(receipt, indent=2), "utf-8"
        )
        print(json.dumps(receipt))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task")
    parser.add_argument("action", choices=["verify", "syntax", "build"])
    args = parser.parse_args()
    if not re.fullmatch(r"agenticos-[a-z0-9]+(?:-[a-z0-9]+)*", args.task):
        parser.error("Expected an AgenticOS task ID")
    try:
        run(Path("workflow-spec") / args.task, args.action)
    except (BadZipFile, KeyError, OSError, ValueError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
