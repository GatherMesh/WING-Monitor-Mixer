#!/bin/bash
# Package an already Developer ID signed app. Credentials stay outside the bundle.
set -euo pipefail
app=${BRIDGE_APP:-bridge/MonitorPilot Bridge.app}
out=MonitorPilot-Bridge-macOS-universal.zip
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for exe in "$app/Contents/MacOS/monitorpilot-bridge-core" "$app/Contents/MacOS/MonitorPilot Bridge"; do
  xcrun lipo "$exe" -verify_arch arm64 x86_64
  codesign --verify --strict --all-architectures "$exe"
  info=$(codesign -dvv "$exe" 2>&1)
  grep -q '^Authority=Developer ID Application:' <<<"$info"
  grep -q 'flags=.*(runtime)' <<<"$info"
  grep -q '^Timestamp=' <<<"$info"
done
ditto -c -k --keepParent "$app" "$tmp/submission.zip"
if [[ -n "${NOTARY_PROFILE:-}" ]]; then
  auth=(--keychain-profile "$NOTARY_PROFILE")
else
  auth=(--key "${NOTARY_KEY_PATH:?}" --key-id "${NOTARY_KEY_ID:?}")
  if [[ -n "${NOTARY_ISSUER_ID:-}" ]]; then
    auth+=(--issuer "$NOTARY_ISSUER_ID")
  fi
fi
xcrun notarytool submit "$tmp/submission.zip" "${auth[@]}" --wait --timeout 30m --output-format plist > "$tmp/result.plist"
plutil -p "$tmp/result.plist"
[[ $(plutil -extract status raw "$tmp/result.plist") == Accepted ]]
xcrun stapler staple "$app"
xcrun stapler validate "$app"
codesign --verify --deep --strict --all-architectures "$app"
spctl --assess --type execute --verbose=2 "$app"
ditto -c -k --keepParent "$app" "$tmp/$out"
mv "$tmp/$out" "$out"
