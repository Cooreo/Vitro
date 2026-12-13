#!/bin/sh
# Xvfb has no window manager. Real minimize/focus changes need one.
set -eu
openbox --sm-disable >/dev/null 2>&1 &
wm=$!
trap 'kill "$wm" 2>/dev/null || true' EXIT
for attempt in $(seq 1 100); do
  if xprop -root _NET_SUPPORTING_WM_CHECK | grep -q 'window id'; then
    node test/launch.js
    exit $?
  fi
  sleep 0.05
done
echo 'Openbox did not start' >&2
exit 1
