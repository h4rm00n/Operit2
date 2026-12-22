#!/usr/bin/env python3
"""Build the Linux desktop app bundle in Debian 12.

Host inputs that cannot change the glibc baseline are shared by bind mount: the
FVM Flutter SDK (its tooling and engine artifacts are prebuilt for older glibc),
the pub cache, cargo's source caches, and the ToolPkg provisioning under
.ci-tools. Every compilation output stays inside container-owned directories,
so the produced bundle keeps the Debian 12 glibc baseline and ships its own
FFmpeg runtime (see flutter_bundle_gate.py).
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPTS_DIR.parents[1]
sys.path.insert(0, str(SCRIPTS_DIR))

from build_cli_linux_debian12 import (
    DEB12_WORK_DIR,
    build_image,
    image_exists,
    native_ui_image_tag,
    run_in_container,
    select_runtime,
)
from common import DIST_DIR, compress_tar_gz, host_arch, release_asset_name

FLUTTER_APP_DIR = REPO_ROOT / "apps" / "flutter" / "app"
CONTAINER_FLUTTER_SDK = "/opt/flutter"
CONTAINER_PUB_CACHE = "/opt/operit-pub"
BUNDLE_EXPORT_RELATIVE = "tools/release/work/debian12/flutter-bundle"
# Mirrors, proxies and the pub endpoint are forwarded when present; mirrors keep
# restricted networks working while proxies only exist in the host namespace.
HOST_ENV_VARS = (
    "PUB_HOSTED_URL",
    "FLUTTER_STORAGE_BASE_URL",
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--build-name")
    parser.add_argument("--build-number")
    parser.add_argument("--enforce-lockfile", action="store_true")
    parser.add_argument("--runtime", default="auto", choices=["auto", "docker", "podman"])
    parser.add_argument("--base-image", default=None, help="Base image for the initial container build (default: docker.io/library/debian:12)")
    parser.add_argument("--apt-mirror", default=None, help="Scheme-less Debian mirror base used while building the image, e.g. mirrors.ustc.edu.cn (requires --rebuild-image to apply later)")
    parser.add_argument("--env", action="append", default=[], metavar="KEY=VALUE", help="Additional environment variable forwarded into the container")
    parser.add_argument("--rebuild-image", action="store_true", help="Rebuild the container image even when it already exists")
    parser.add_argument("--shell", action="store_true", help="Open an interactive shell in the container instead of building")
    return parser.parse_args()


def flutter_sdk_dir() -> Path:
    """Resolve the host FVM SDK the app pins through its .fvm/flutter_sdk link."""
    link = FLUTTER_APP_DIR / ".fvm" / "flutter_sdk"
    if not link.is_symlink():
        raise RuntimeError("Host FVM SDK is missing; run `fvm install` in apps/flutter/app first")
    sdk = link.resolve()
    if not (sdk / "bin" / "flutter").is_file():
        raise RuntimeError(f"FVM SDK does not contain bin/flutter: {sdk}")
    return sdk


def shared_host_mounts(args: argparse.Namespace) -> tuple[tuple[Path, str], ...]:
    """Bind mounts for host inputs that cannot alter the Debian 12 build output.

    ``.ci-tools`` is deliberately not mounted: the persistent workspace owns its
    own emsdk/typescript/build-cache directories, and the host checkout's
    ``.ci-tools/emsdk`` is a relative symlink into that same workspace which
    would dangle under an overlay mount."""
    mounts: list[tuple[Path, str]] = [(flutter_sdk_dir(), CONTAINER_FLUTTER_SDK)]
    pub_cache = Path.home() / ".pub-cache"
    pub_cache.mkdir(exist_ok=True)
    mounts.append((pub_cache, CONTAINER_PUB_CACHE))
    cargo = Path.home() / ".cargo"
    for name in ("registry", "git"):
        if (cargo / name).is_dir():
            mounts.append((cargo / name, f"/opt/operit-cargo/{name}"))
    return tuple(mounts)


def shared_host_env(args: argparse.Namespace) -> tuple[str, ...]:
    entries = [f"{name}={os.environ[name]}" for name in HOST_ENV_VARS if os.environ.get(name)]
    entries.append(f"FLUTTER_SDK_DIR={CONTAINER_FLUTTER_SDK}")
    if args.build_name:
        entries.append(f"OPERIT_BUILD_NAME={args.build_name}")
    if args.build_number:
        entries.append(f"OPERIT_BUILD_NUMBER={args.build_number}")
    if args.enforce_lockfile:
        entries.append("OPERIT_ENFORCE_LOCKFILE=1")
    return tuple(entries)


def main() -> int:
    args = parse_args()
    runtime = select_runtime(args.runtime)
    arch = host_arch()
    tag = native_ui_image_tag(arch)
    if args.rebuild_image:
        subprocess.run([runtime, "rmi", tag], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if args.rebuild_image or not image_exists(runtime, tag):
        build_image(runtime, args, arch)
    mounts = shared_host_mounts(args)
    env = shared_host_env(args)
    if args.shell:
        run_in_container(runtime, args, ["bash"], arch, extra_mounts=mounts, extra_env=env)
        return 0
    run_in_container(
        runtime, args,
        ["bash", "/work/tools/build_scripts/containers/debian12/container-build.sh", arch, "app"],
        arch, extra_mounts=mounts, extra_env=env,
        export_paths=(BUNDLE_EXPORT_RELATIVE,))
    bundle = DEB12_WORK_DIR / "flutter-bundle"
    archive_path = DIST_DIR / release_asset_name("app", "linux", arch, "tar.gz")
    compress_tar_gz(bundle, archive_path)
    print(f"Linux app archive: {archive_path}", flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(f"error: {error}", file=sys.stderr)
        raise SystemExit(1)
