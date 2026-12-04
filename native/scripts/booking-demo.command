#!/bin/bash
# Relaunch the installed Debug builds without changing user preferences or data.
set -eu
args=(-EventEditorReferencePreview NO -ResetAndSeedSimulatorCalendars NO -ScreenshotMode NO)
case "${1:-demo}" in
  demo) args+=(--booking-demo) ;;
  normal) ;;
  *) echo 'Usage: booking-demo.command [demo|normal]'; exit 2 ;;
esac
app="$HOME/Applications/Cloud Calendars.app"
if [[ -d "$app" ]]; then
  if pgrep -f "^$app/Contents/MacOS/" >/dev/null; then
    osascript -e 'tell application id "Deksan.CalendarASD" to quit'
    for i in {1..30}; do
      if ! pgrep -f "^$app/Contents/MacOS/" >/dev/null; then break; fi
      sleep .2
    done
  fi
  open "$app" --args "${args[@]}"
fi
# This repository's two development devices only. No installation or seeding.
for device in 00008030-001204D12E04C02E 00008122-000240191451801C; do
  xcrun devicectl device process launch --device "$device" --timeout 25 --terminate-existing Deksan.CalendarASD -- "${args[@]}" ||
    echo "Could not launch on $device. Check that it is connected and unlocked." >&2
done
