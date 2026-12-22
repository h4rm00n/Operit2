#!/usr/bin/env python3
"""Complete the desktop bundle with its FFmpeg runtime and verify the glibc baseline.

The vendored fvp plugin links the build host's FFmpeg (libavcodec/libavutil/libsw*)
for its live decoder. Shipping the bundle to machines without those exact sonames
repeats the upstream ``libavcodec.so.60`` failure, so this gate copies the closure
rooted at the referenced FFmpeg libraries into ``bundle/lib`` — excluding the OS
desktop stack — records distributor notices, gives every bundled library a
``$ORIGIN`` runpath (DT_RUNPATH does not cascade), and verifies every bundle ELF
resolves through loader semantics and stays within the Debian 12 glibc baseline.
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from linux_ui_runtime import SYSTEM_LIBRARIES, collect_notices, command

DEBIAN_GLIBC_VERSION = (2, 36)
FFMPEG_FAMILY = re.compile(r"^lib(?:av|sw|postproc)[^/]*\.so(?:\..*)?$")
# Codec libraries may use the machine's VA-API/DRM stack, which the OS owns like
# the GPU drivers excluded by SYSTEM_LIBRARIES.
GRAPHIC_STACK = re.compile(
    r"^lib(?:va|drm(?:_amdgpu)?|gbm|EGL|GL(?:X|ESv2|dispatch)?|wayland-[^/]*|xcb[^/]*|X11[^/]*|"
    r"Xau|Xdmcp|Xext|Xfixes|Xrender|OpenCL|xkbcommon)\.so(?:\..*)?$")
# The GLib/GTK ecosystem and the base image codecs ship with every desktop the
# app itself already requires (the executable links the system GTK stack).
# Bundling them would put two GLib copies in one process — the loader hands
# bundle/lib copies to anything resolved through a plugin's $ORIGIN runpath
# while the system stack keeps its own. Their versions are part of the same
# "Debian 12 / Ubuntu 22.04+" contract as the glibc baseline.
DESKTOP_BASE = re.compile(
    r"^lib(?:glib-2\.0|gobject-2\.0|gio-2\.0|gmodule-2\.0|gdk[^/]*|gtk-3|gdk_pixbuf[^/]*|"
    r"atk[^/]*|pango[^/]*|cairo[^/]*|harfbuzz[^/]*|freetype[^/]*|fontconfig|fribidi|"
    r"pixman-1|thai|datrie|graphite2|rsvg[^/]*|xml2|icu[^/]*|croco|brotli[^/]*|"
    r"selinux|mount|ffi|pcre2[^/]*|expat|snappy|lzma|md|numa|gomp|gcc_s|stdc\+\+|blkid|bsd|z)\.so(?:\..*)?$")


def bundle_executables(bundle: Path) -> list[Path]:
    """ELF candidates: executable files at the bundle root plus every bundled library."""
    top = [entry for entry in sorted(bundle.iterdir())
           if entry.is_file() and not entry.is_symlink() and entry.stat().st_mode & 0o111]
    libraries = sorted((bundle / "lib").glob("*.so*")) if (bundle / "lib").is_dir() else []
    return top + libraries


def ensure_executable(bundle: Path) -> None:
    """Restore execute bits on bundled libraries.

    Loading a shared object never needs the bit, but ``ldd`` silently skips
    ``$ORIGIN`` resolution when it cannot execute the file, which turns mdk's
    self-contained runtime into phantom "not found" entries."""
    libraries = (bundle / "lib").glob("*.so*") if (bundle / "lib").is_dir() else []
    for path in libraries:
        mode = path.stat().st_mode
        if not mode & 0o111:
            path.chmod(mode | 0o111)


def bundle_dependencies(source: Path, bundle_lib: Path) -> list[tuple[str, Path]]:
    """ldd resolution with a fallback to sibling copies already in bundle/lib."""
    resolved: list[tuple[str, Path]] = []
    for line in command(["ldd", source]).splitlines():
        if "=> not found" in line:
            match = re.match(r"\s*([^/\s]+)\s+=>", line)
            soname = match.group(1) if match else None
            fallback = bundle_lib / soname if soname else None
            if fallback is not None and fallback.is_file():
                resolved.append((soname, fallback))
                continue
            raise RuntimeError(f"Unresolved native desktop dependency in {source}: {line.strip()}")
        match = re.match(r"\s*([^/\s]+)\s+=>\s+(/\S+)", line)
        if match and not SYSTEM_LIBRARIES.fullmatch(match[1]):
            resolved.append((match[1], Path(match[2])))
    return resolved


def highest_glibc_version(text: str) -> tuple[int, ...] | None:
    versions = [tuple(int(part) for part in found.split(".")) for found in re.findall(r"GLIBC_([0-9.]+)", text)]
    return max(versions, default=None)


def elf_dynamic(path: Path) -> tuple[list[str], str]:
    """Return the direct NEEDED sonames and the RUNPATH (or legacy RPATH) tag."""
    needed: list[str] = []
    runpath = ""
    for line in command(["readelf", "-d", path]).splitlines():
        match = re.search(r"\((NEEDED)\)\s+Shared library: \[(.+)\]", line)
        if match:
            needed.append(match.group(2))
            continue
        match = re.search(r"\((?:RUNPATH|RPATH)\)\s+Library (?:run|r)path: \[(.+)\]", line)
        if match and not runpath:
            runpath = match.group(1)
    return needed, runpath


def ensure_origin_runpath(bundle: Path) -> list[str]:
    """Give every bundled library a $ORIGIN runpath so sibling imports resolve.

    ``DT_RUNPATH`` is consulted only for the direct imports of the object that
    carries it: a copied system library (Debian's libavcodec) without its own
    runpath cannot reach its bundled siblings on a target that lacks that
    soname — the loader reports the deepest miss as a startup failure of the
    executable. Patching every bundle library keeps each hop of the dependency
    chain self-contained.
    """
    patched: list[str] = []
    for library in sorted((bundle / "lib").glob("*.so*")) if (bundle / "lib").is_dir() else []:
        _, runpath = elf_dynamic(library)
        if "$ORIGIN" in runpath:
            continue
        subprocess.run(["patchelf", "--set-rpath", "$ORIGIN", library], check=True)
        patched.append(library.name)
    return patched


def verify_sibling_resolution(bundle: Path) -> None:
    """Fail when a bundle ELF imports a sibling that its own runpath cannot reach."""
    bundle_lib = bundle / "lib"
    siblings = {path.name for path in bundle_lib.glob("*.so*")} if bundle_lib.is_dir() else set()
    for source in bundle_executables(bundle):
        needed, runpath = elf_dynamic(source)
        origin = "$ORIGIN" in runpath
        for soname in needed:
            if soname in siblings and not origin:
                raise RuntimeError(
                    f"{source} imports bundled {soname} but has runpath '{runpath}' without $ORIGIN")


def resolve_ffmpeg_roots(executables: list[Path], bundle_lib: Path) -> list[tuple[str, Path]]:
    """Collect (soname, path) for the FFmpeg libraries the bundle links directly."""
    roots: list[tuple[str, Path]] = []
    for source in executables:
        for soname, dependency in bundle_dependencies(source, bundle_lib):
            if FFMPEG_FAMILY.fullmatch(soname):
                roots.append((soname, dependency))
    return roots


def package_ffmpeg_closure(bundle: Path, roots: list[tuple[str, Path]]) -> dict[str, str]:
    """Copy the closure below the FFmpeg roots, excluding OS-owned libraries."""
    libraries = bundle / "lib"
    libraries.mkdir(exist_ok=True)
    packaged: dict[str, Path] = {}
    queue = list(roots)
    while queue:
        soname, source = queue.pop()
        resolved = source.resolve()
        if (SYSTEM_LIBRARIES.fullmatch(soname) or GRAPHIC_STACK.fullmatch(soname)
                or DESKTOP_BASE.fullmatch(soname)):
            continue
        if soname in packaged:
            if packaged[soname].read_bytes() != resolved.read_bytes():
                raise RuntimeError(f"Conflicting FFmpeg runtime libraries: {soname}")
            continue
        destination = libraries / soname
        if not destination.exists():
            shutil.copy2(resolved, destination)
        packaged[soname] = destination
        queue.extend(bundle_dependencies(destination, libraries))
    return {soname: path.name for soname, path in sorted(packaged.items())}


def verify_bundle(bundle: Path, executables: list[Path]) -> dict[str, str]:
    """Fail when any ELF is unresolved or references a newer glibc than Debian 12 ships."""
    bundle_lib = bundle / "lib"
    report: dict[str, str] = {}
    for source in executables:
        bundle_dependencies(source, bundle_lib)
        output = command(["objdump", "-T", source])
        highest = highest_glibc_version(output)
        # Libraries built without versioned glibc imports (mdk, codec distributors
        # building for maximum compatibility) carry no baseline requirement at all.
        if highest is not None and highest > DEBIAN_GLIBC_VERSION:
            raise RuntimeError(
                f"{source} references GLIBC_{highest}, outside the Debian 12 baseline")
        report[str(source.relative_to(bundle))] = (
            ".".join(str(part) for part in highest) if highest else "unversioned")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--bundle", type=Path, required=True)
    args = parser.parse_args()
    bundle = args.bundle
    executables = bundle_executables(bundle)
    if not executables:
        raise RuntimeError(f"No executables or libraries found in {bundle}")
    ensure_executable(bundle)

    roots = resolve_ffmpeg_roots(executables, bundle / "lib")
    if roots:
        packaged = package_ffmpeg_closure(bundle, roots)
        (bundle / "ffmpeg-runtime-manifest.json").write_text(
            json.dumps({"packaged": packaged, "roots": [soname for soname, _ in roots]}, indent=2) + "\n",
            encoding="utf-8")
        collect_notices([path for _, path in roots], bundle / "licenses")
        (bundle / "THIRD_PARTY_NOTICES.txt").write_text(
            "This runtime bundles FFmpeg and its codec dependencies (LGPL-2.1-or-later and\n"
            "their per-library licenses) for the fvp live decoder. The libraries are\n"
            "dynamically linked from the build distribution; see licenses/ for distributor\n"
            "notices and ffmpeg-runtime-manifest.json for the packaged sonames.\n",
            encoding="utf-8")
        print(f"FFmpeg gate: packaged {len(packaged)} libraries", flush=True)

    patched = ensure_origin_runpath(bundle)
    if patched:
        print(f"Runpath gate: added $ORIGIN to {len(patched)} libraries", flush=True)

    verify_sibling_resolution(bundle)
    report = verify_bundle(bundle, bundle_executables(bundle))
    print(f"glibc baseline verified ({len(report)} ELFs):", flush=True)
    for name, version in sorted(report.items()):
        print(f"  {name}: GLIBC_<={version}", flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(f"error: {error}", file=sys.stderr)
        raise SystemExit(1)
