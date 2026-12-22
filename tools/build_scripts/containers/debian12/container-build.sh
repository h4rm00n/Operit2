#!/usr/bin/env bash
# Runs inside the Debian 12 container (invoked by build_cli_linux_debian12.py).
# /work is the repository root; rustup and the cargo cache live in bind mounts
# configured by the driver, so repeated builds reuse downloaded artifacts.
set -euo pipefail

usage() {
  echo "usage: container-build.sh <x86_64|aarch64> [cli|app]" >&2
  exit 2
}

mode=cli
case $# in
  1) ;;
  2) mode="$2" ;;
  *) usage ;;
esac
arch="$1"

case "$arch" in x86_64|aarch64) ;; *) usage ;; esac
case "$mode" in cli|app) ;; *) usage ;; esac
rust_target="$arch-unknown-linux-gnu"
compiler="$arch-linux-gnu"
cc_target="${rust_target//-/_}"
export "CARGO_TARGET_${cc_target^^}_LINKER=$compiler-gcc"
export "CC_$cc_target=$compiler-gcc" "CXX_$cc_target=$compiler-g++" "AR_$cc_target=$compiler-ar"

rust_version="${RUST_TOOLCHAIN_VERSION:-1.95.0}"

# Nested package scripts call plain `pnpm`; expose the corepack shim on PATH
# (this directory is a bind mount, so the image itself stays read-only for
# the non-root build user). The mount starts empty on a first build, so the
# shim directory must exist before corepack touches it.
mkdir -p /opt/operit-cargo/bin
corepack enable --install-directory /opt/operit-cargo/bin pnpm

if ! command -v rustup >/dev/null 2>&1; then
  rustup_init="${RUSTUP_UPDATE_ROOT:-https://static.rust-lang.org/rustup}/dist/$(uname -m)-unknown-linux-gnu/rustup-init"
  curl --proto '=https' --tlsv1.2 -fsSL "$rustup_init" -o /tmp/rustup-init
  chmod +x /tmp/rustup-init
  /tmp/rustup-init -y --profile minimal --default-toolchain none --no-modify-path
fi
rustup toolchain install "$rust_version" --profile minimal
rustup target add --toolchain "$rust_version" "$rust_target"
export RUSTUP_TOOLCHAIN="$rust_version"

cd /work
python3 - <<'PYTHON'
import sys
sys.path.insert(0, "tools/build_scripts")
from common import ensure_typescript, prepare_python_command
ensure_typescript("5.9.3")
prepare_python_command()
PYTHON
# Provision the pinned compiler before packaging, without parsing build failures.
# arm64 builders reuse the module produced by the preceding x86_64 build.
if [ "$(uname -m)" = x86_64 ]; then
  emsdk=/work/.ci-tools/emsdk
  if [ ! -d "$emsdk" ]; then
    git clone --quiet --depth 1 --branch 4.0.10 https://github.com/emscripten-core/emsdk.git "$emsdk"
  fi
  "$emsdk/emsdk" install 4.0.10
  "$emsdk/emsdk" activate 4.0.10
fi
python3 tools/build_scripts/models_dev_bundle.py
# character_cards packs before workflow (alphabetical order) and borrows
# workflow's node_modules through createRequire; pre-install so plugin asset
# synchronization also works from a clean clone.
(cd plugins/packages/buildin/workflow && corepack pnpm install --frozen-lockfile)

if [ "$mode" = app ]; then
  # The Flutter app bundles its own FFmpeg runtime through flutter_bundle_gate.py
  # and runs the plugin sync itself (CMake target, with --flutter-assets), so the
  # CLI-only sync and cargo steps below are skipped. The Flutter SDK is a bind
  # mount of the host FVM cache: its tooling and engine artifacts are prebuilt
  # with an older glibc baseline, so sharing it cannot change what we link.
  flutter_dir="${FLUTTER_SDK_DIR:?driver must mount the host FVM SDK}"
  export PATH="$flutter_dir/bin:$PATH"
  export PUB_CACHE="${PUB_CACHE:-/opt/operit-pub}"
  # Ninja runs the Dart build concurrently with the bridge cargo build, and the
  # committed generated proxy can lag the scanned Rust surface; regenerate it up
  # front so the Dart build never reads a stale CoreProxyModels.g.dart.
  python3 tools/build_scripts/cargo_build.py cargo check --manifest-path core/crates/proxy/local/Cargo.toml --quiet
  # The desktop bundle's CMake installs liboperit_flutter_bridge.so from the
  # crate-local target directory; the driver-level redirect would break that path.
  unset CARGO_TARGET_DIR
  case "$(uname -m)" in x86_64) flutter_arch=x64 ;; aarch64) flutter_arch=arm64 ;; *) exit 1 ;; esac
  cd /work/apps/flutter/app
  # The native-assets hook and tooling resolve the SDK through the FVM link,
  # which is not a tracked file and therefore absent from the source-only copy.
  mkdir -p .fvm
  ln -sfn "$flutter_dir" .fvm/flutter_sdk
  pub_args=()
  if [ "${OPERIT_ENFORCE_LOCKFILE:-0}" = 1 ]; then pub_args+=(--enforce-lockfile); fi
  flutter pub get "${pub_args[@]}"
  build_args=(linux --release --no-pub)
  [ -z "${OPERIT_BUILD_NAME:-}" ] || build_args+=(--build-name "$OPERIT_BUILD_NAME")
  [ -z "${OPERIT_BUILD_NUMBER:-}" ] || build_args+=(--build-number "$OPERIT_BUILD_NUMBER")
  flutter build "${build_args[@]}"
  cd /work
  python3 tools/build_scripts/flutter_bundle_gate.py \
    --bundle "apps/flutter/app/build/linux/$flutter_arch/release/bundle"
  export_dir=/work/tools/release/work/debian12/flutter-bundle
  rm -rf "$export_dir"
  cp -r "apps/flutter/app/build/linux/$flutter_arch/release/bundle" "$export_dir"
  exit 0
fi

python3 plugins/tools/sync_plugin_packages.py --source runtime --no-hot-reload

cargo build --release --manifest-path apps/cli/Cargo.toml --target "$rust_target"
python3 tools/build_scripts/linux_ui_runtime.py \
  --architecture "$arch" \
  --destination "tools/release/work/debian12/target/$rust_target/release/operit-linux-ui"

objdump -T "tools/release/work/debian12/target/$rust_target/release/operit2" > "tools/release/work/debian12/target/$rust_target/release/operit2.symbols"
