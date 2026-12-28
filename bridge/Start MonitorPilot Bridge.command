#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ "$#" -gt 0 ]; then
  if [ -f "$HOME/.cargo/env" ]; then . "$HOME/.cargo/env"; fi
  exec cargo run --quiet --locked --release --manifest-path bridge/rust/Cargo.toml -- "$@"
fi
if [ ! -x "bridge/MonitorPilot Bridge.app/Contents/MacOS/MonitorPilot Bridge" ]; then
  bridge/macos/build.sh
fi
exec open "bridge/MonitorPilot Bridge.app"
