#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
if [ -f "$HOME/.cargo/env" ]; then . "$HOME/.cargo/env"; fi
app="${BRIDGE_APP:-bridge/MonitorPilot Bridge.app}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
contents="$tmp/MonitorPilot Bridge.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources" "$tmp/Bridge.iconset"
cp bridge/macos/Info.plist "$contents/"
export MACOSX_DEPLOYMENT_TARGET=14.0
build_slice() {
  arch=$1
  target=$2
  cargo build --locked --release --manifest-path bridge/rust/Cargo.toml --target "$target"
  cp "bridge/rust/target/$target/release/monitorpilot-bridge" "$tmp/core-$arch"
  xcrun swiftc -target "$arch-apple-macosx14.0" -parse-as-library -O \
    bridge/macos/Bridge.swift bridge/macos/Preferences.swift -o "$tmp/app-$arch"
}
if [ "${UNIVERSAL:-0}" = 1 ]; then
  build_slice arm64 aarch64-apple-darwin
  build_slice x86_64 x86_64-apple-darwin
  xcrun lipo -create "$tmp"/core-* -output "$contents/MacOS/monitorpilot-bridge-core"
  xcrun lipo -create "$tmp"/app-* -output "$contents/MacOS/MonitorPilot Bridge"
else
  arch=$(uname -m)
  build_slice "$arch" "$(rustc -vV | sed -n 's/^host: //p')"
  mv "$tmp/core-$arch" "$contents/MacOS/monitorpilot-bridge-core"
  mv "$tmp/app-$arch" "$contents/MacOS/MonitorPilot Bridge"
fi
if [ -n "${BRIDGE_VERSION:-}" ]; then
  plutil -replace CFBundleShortVersionString -string "$BRIDGE_VERSION" "$contents/Info.plist"
  plutil -replace CFBundleVersion -string "$BRIDGE_VERSION" "$contents/Info.plist"
fi
logo=ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png
for n in 16 32 128 256 512; do
  sips -z "$n" "$n" "$logo" --out "$tmp/Bridge.iconset/icon_${n}x$n.png" >/dev/null
  sips -z "$((n*2))" "$((n*2))" "$logo" --out "$tmp/Bridge.iconset/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil -c icns "$tmp/Bridge.iconset" -o "$contents/Resources/Bridge.icns"
if [ -n "${SIGN_IDENTITY:-}" ]; then
  set -- --options runtime --timestamp --sign "$SIGN_IDENTITY"
else
  set -- --sign -
fi
codesign --force "$@" "$contents/MacOS/monitorpilot-bridge-core"
codesign --force "$@" "$tmp/MonitorPilot Bridge.app"
codesign --verify --deep --strict "$tmp/MonitorPilot Bridge.app"
if [ -e "$app" ]; then mv "$app" "$tmp/previous.app"; fi
mv "$tmp/MonitorPilot Bridge.app" "$app"
echo "Built $app"
