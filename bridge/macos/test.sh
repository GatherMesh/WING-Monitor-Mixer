#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
MACOSX_DEPLOYMENT_TARGET=14.0 xcrun swiftc -parse-as-library -D BRIDGE_TESTS \
  bridge/macos/Bridge.swift bridge/macos/Preferences.swift tests/bridge-preferences.swift \
  -o "$tmp/bridge-test"
"$tmp/bridge-test"
