#!/usr/bin/env bash
# Renders receiver popover/setup/settings states to PNGs: bash tools/receiver-ui-snapshots/build.sh [out dir] [light|dark]
set -euo pipefail
cd "$(dirname "$0")/../.."
out_dir=build/receiver-ui; mkdir -p "$out_dir"
xcrun clang -fblocks -c apps/receiver/Sources/Gamepad.c -o "$out_dir/Gamepad.o"
sources=$(ls apps/receiver/Sources/*.swift | grep -v '/main.swift$')
xcrun swiftc -swift-version 5 -module-cache-path build/typecheck/cache -import-objc-header apps/receiver/Sources/Gamepad.h $sources tools/receiver-ui-snapshots/main.swift "$out_dir/Gamepad.o" \
  -framework AppKit -framework Network -framework Security -framework CryptoKit -framework IOKit -o "$out_dir/snapshots"
"$out_dir/snapshots" "${1:-build/receiver-ui-snapshots}" "${2:-light}"
