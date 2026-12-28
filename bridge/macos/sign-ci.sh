#!/bin/bash
# Run only for release tags on a disposable GitHub-hosted runner.
set -euo pipefail
umask 077
tmp=$(mktemp -d)
keychain="$tmp/signing.keychain-db"
cleanup() {
  security delete-keychain "$keychain" 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT
password=$(openssl rand -hex 32)
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
printf %s "${MAC_CERTIFICATE_BASE64:?}" | base64 -D > "$tmp/identity.p12"
security import "$tmp/identity.p12" -k "$keychain" -P "${MAC_CERTIFICATE_PASSWORD:?}" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain"
identity=$(security find-identity -v -p codesigning "$keychain" | awk '/"Developer ID Application:/ {print $2}')
[[ "$identity" =~ ^[A-F0-9]{40}$ ]] || { echo "Expected one Developer ID Application identity"; exit 1; }
app="bridge/MonitorPilot Bridge.app"
for target in "$app/Contents/MacOS/monitorpilot-bridge-core" "$app"; do
  codesign --force --timestamp --options runtime --sign "$identity" "$target"
done
export NOTARY_KEY_PATH="$tmp/AuthKey.p8"
printf %s "${NOTARY_KEY_BASE64:?}" | base64 -D > "$NOTARY_KEY_PATH"
unset MAC_CERTIFICATE_PASSWORD MAC_CERTIFICATE_BASE64 NOTARY_KEY_BASE64
bridge/macos/notarize.sh
