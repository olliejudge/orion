#!/bin/sh
# Remove the orion-reporter launchd agent and its binary from this Mac.
#
#   scripts/macos/uninstall-reporter.sh [--purge]
#
# --purge also deletes the token from the login Keychain and the logs.
set -eu

LABEL=io.github.olliejudge.orion-reporter
SERVICE=orion-reporter
purge=0
case "${1:-}" in
  --purge) purge=1 ;;
  "") ;;
  *) echo "uninstall-reporter: unknown argument $1" >&2; exit 2 ;;
esac
[ "$(uname -s)" = Darwin ] || { echo "uninstall-reporter: this is for macOS" >&2; exit 1; }

home=${HOME:?}
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$home/Library/LaunchAgents/$LABEL.plist" "$home/.local/bin/orion-reporter"
echo "uninstall-reporter: stopped and removed $LABEL"
if [ "$purge" = 1 ]; then
  /usr/bin/security delete-generic-password -s "$SERVICE" >/dev/null 2>&1 || true
  rm -rf "$home/Library/Logs/orion-reporter"
  echo "uninstall-reporter: deleted the Keychain token and the logs"
fi
