#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
if [ -f "$HOME/.cargo/env" ]; then . "$HOME/.cargo/env"; fi
cargo build --locked --release --manifest-path bridge/rust/Cargo.toml
app="bridge/WING Bridge.app"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
contents="$tmp/WING Bridge.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources" "$tmp/Bridge.iconset"
cp bridge/macos/Info.plist "$contents/"
cp bridge/rust/target/release/wing-bridge "$contents/MacOS/wing-bridge-core"
export MACOSX_DEPLOYMENT_TARGET=14.0
xcrun swiftc -parse-as-library -O bridge/macos/Bridge.swift bridge/macos/Preferences.swift -o "$contents/MacOS/WING Bridge"
logo=ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png
for n in 16 32 128 256 512; do
  sips -z "$n" "$n" "$logo" --out "$tmp/Bridge.iconset/icon_${n}x$n.png" >/dev/null
  sips -z "$((n*2))" "$((n*2))" "$logo" --out "$tmp/Bridge.iconset/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil -c icns "$tmp/Bridge.iconset" -o "$contents/Resources/Bridge.icns"
codesign --force --sign - "$contents/MacOS/wing-bridge-core"
codesign --force --sign - "$tmp/WING Bridge.app"
codesign --verify --deep --strict "$tmp/WING Bridge.app"
if [ -e "$app" ]; then mv "$app" "$tmp/previous.app"; fi
mv "$tmp/WING Bridge.app" "$app"
echo "Built $app"
