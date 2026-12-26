#!/usr/bin/env python3
"""Hash the tracked inputs of Android's final Core/bridge native artifacts."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import subprocess


REPO_ROOT = Path(__file__).resolve().parents[2]
TRACKED_ROOTS = (
    "core/Cargo.toml",
    "core/crates",
    "core/generated",
    "core/thirdparty",
    "core/vendor",
    "hosts",
    "apps/flutter/native/operit-flutter-bridge",
    "apps/android-module/src",
    "plugins",
)
TRACKED_FILES = (
    "apps/flutter/app/android/app/build.gradle.kts",
    "tools/build_scripts/android_native_cache_key.py",
    "tools/build_scripts/cargo_build.py",
    "tools/build_scripts/build_flutter_android.py",
    "tools/build_scripts/build_android_module_release.py",
    "tools/build_scripts/models_dev_bundle.py",
    "tools/build_scripts/prepare_android_v8.py",
    "tools/build_scripts/v8_prebuilt.py",
    "tools/build_scripts/v8_prebuilts.json",
    "plugins/tools/sync_plugin_packages.py",
    "tools/runtime/alpine-rootfs.json",
)
EXCLUDED_PARTS = {"target", "build", ".dart_tool", ".gradle", "node_modules", "__pycache__"}


def source_digest() -> str:
    listed = subprocess.run(
        ["git", "ls-files", "-z", "--", *TRACKED_ROOTS, *TRACKED_FILES],
        cwd=REPO_ROOT,
        check=True,
        stdout=subprocess.PIPE,
    ).stdout
    paths = sorted(set(filter(None, listed.decode().split("\0"))))
    digest = hashlib.sha256()
    count = 0
    for name in paths:
        path = Path(name)
        if EXCLUDED_PARTS.intersection(path.parts):
            continue
        source = REPO_ROOT / path
        if source.is_symlink():
            data = source.readlink().as_posix().encode()
        elif source.is_file():
            data = source.read_bytes()
        else:
            raise RuntimeError(f"Tracked Android native input is missing: {name}")
        digest.update(name.encode())
        digest.update(b"\0")
        digest.update(len(data).to_bytes(8, "big"))
        digest.update(data)
        count += 1
    print(f"Hashed {count} tracked Android native input files")
    return digest.hexdigest()


def main() -> None:
    digest = source_digest()
    root = REPO_ROOT / ".ci-tools/android-native-cache"
    keys = root / "keys"
    keys.mkdir(parents=True, exist_ok=True)
    prefix = f"Linux-android-core-{digest}"
    (keys / "app").write_text(f"{prefix}-app\n")
    (keys / "module").write_text(f"{prefix}-module\n")
    (root / "metadata.json").write_text(json.dumps({
        "sourceDigest": digest,
        "abi": "arm64-v8a",
        "rustTarget": "aarch64-linux-android",
    }, indent=2) + "\n")


if __name__ == "__main__":
    main()
