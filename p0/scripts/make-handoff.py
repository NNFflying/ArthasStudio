from __future__ import annotations
import os
import zipfile
from pathlib import Path

P0 = Path(__file__).resolve().parents[1]
WORKSPACE = P0.parent
OUT = WORKSPACE / "arthas-studio-p1-handoff.zip"

EXCLUDE_DIRS = {"node_modules", "target", ".git", "gen"}
EXCLUDE_APP_PREFIXES = [
    "app/node_modules/",
    "app/src-tauri/target/",
    "app/src-tauri/gen/",
]
EXCLUDE_ARTIFACT_PREFIXES = ["artifacts/tmp/", "artifacts/run/"]

def included(rel: str) -> bool:
    if rel == "scripts/make-handoff.py":
        return False
    if rel == "demo-app/target/demo-app.jar":
        return True
    for pref in EXCLUDE_APP_PREFIXES + EXCLUDE_ARTIFACT_PREFIXES:
        if rel.startswith(pref):
            return False
    parts = rel.split("/")
    if any(p in EXCLUDE_DIRS for p in parts):
        return False
    return True

count = 0
with zipfile.ZipFile(OUT, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for dirpath, dirnames, filenames in os.walk(P0):
        rel_dir = Path(dirpath).relative_to(P0).as_posix()
        def keep_dir(d: str) -> bool:
            if d not in EXCLUDE_DIRS:
                return True
            return rel_dir == "demo-app" and d == "target"
        dirnames[:] = sorted(d for d in dirnames if keep_dir(d))
        for name in sorted(filenames):
            full = Path(dirpath) / name
            rel = full.relative_to(P0).as_posix()
            if not included(rel):
                continue
            zf.write(full, arcname="arthas-studio-p1/" + rel)
            count += 1
print(f"wrote {OUT} ({OUT.stat().st_size / 1024:.1f} KB, {count} files)")
