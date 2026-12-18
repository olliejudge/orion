#!/bin/sh
# Install orion-reporter as a launchd user agent on this Mac.
#
#   scripts/macos/install-reporter.sh --url https://BOX.TAILNET.ts.net [--name NAME]
#       [--binary PATH] [--orca PATH] [--interval 5s] [--refresh-token]
#   scripts/macos/install-reporter.sh --print-plist --url URL [...]   # render only
#
# It puts the binary in ~/.local/bin, the token in the login Keychain
# (service "orion-reporter"), logs in ~/Library/Logs/orion-reporter, and the
# agent in ~/Library/LaunchAgents. The token comes from 1Password (`op`) or,
# without op, a hidden prompt. It is never written to a file, put in argv
# or printed. Running it again upgrades in place. See docs/city/reporter.md.
set -eu

LABEL=io.github.olliejudge.orion-reporter
SERVICE=orion-reporter
OP_ITEM="Orion reporter token"
OP_VAULT=Chapterists
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)

url='' name='' binary='' orca='' interval=5s refresh=0 print_only=0
while [ $# -gt 0 ]; do
  case "$1" in
    --url) url=$2; shift 2 ;;
    --name) name=$2; shift 2 ;;
    --binary) binary=$2; shift 2 ;;
    --orca) orca=$2; shift 2 ;;
    --interval) interval=$2; shift 2 ;;
    --refresh-token) refresh=1; shift ;;
    --print-plist) print_only=1; shift ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "install-reporter: unknown argument $1" >&2; exit 2 ;;
  esac
done
[ -n "$url" ] || { echo "install-reporter: --url is required" >&2; exit 2; }

home=${HOME:?}
bin_dir=$home/.local/bin
bin=$bin_dir/orion-reporter
log_dir=$home/Library/Logs/orion-reporter
log=$log_dir/orion-reporter.log
plist=$home/Library/LaunchAgents/$LABEL.plist

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

render() {
  args="    <string>$(xml "$bin")</string>"
  for a in --url "$url" --token-keychain "$SERVICE" --interval "$interval"; do
    args="$args
    <string>$(xml "$a")</string>"
  done
  if [ -n "$name" ]; then
    args="$args
    <string>--name</string>
    <string>$(xml "$name")</string>"
  fi
  if [ -n "$orca" ]; then
    args="$args
    <string>--orca</string>
    <string>$(xml "$orca")</string>"
  fi
  # Plain string replacement (no regex, no & expansion) of the @...@ fields.
  ARGS=$args LABEL_V=$(xml "$LABEL") LOG_V=$(xml "$log") awk '
    function rep(s, k, v,   i) {
      while ((i = index(s, k)) > 0) s = substr(s, 1, i - 1) v substr(s, i + length(k))
      return s
    }
    /^@ARGS@$/ { print ENVIRON["ARGS"]; next }
    { s = rep($0, "@LABEL@", ENVIRON["LABEL_V"]); print rep(s, "@LOG@", ENVIRON["LOG_V"]) }
  ' "$here/orion-reporter.plist.in"
}

if [ "$print_only" = 1 ]; then
  render
  exit 0
fi

[ "$(uname -s)" = Darwin ] || { echo "install-reporter: this is for macOS" >&2; exit 1; }
uid=$(id -u)

# 1. The binary, built from this checkout unless --binary names one.
mkdir -p "$bin_dir" "$log_dir" "$home/Library/LaunchAgents"
tmp=$(mktemp "$bin_dir/.orion-reporter.XXXXXX")
trap 'rm -f "$tmp"' EXIT
if [ -n "$binary" ]; then
  cp "$binary" "$tmp"
else
  command -v go >/dev/null || { echo "install-reporter: no go; build elsewhere and pass --binary" >&2; exit 1; }
  (cd "$repo" && CGO_ENABLED=0 go build -trimpath -o "$tmp" ./cmd/orion-reporter)
fi
chmod 755 "$tmp"
xattr -d com.apple.quarantine "$tmp" 2>/dev/null || true
# A new file, renamed into place: overwriting a signed binary in place can
# get it killed by the kernel's code-signing cache.
mv -f "$tmp" "$bin"
trap - EXIT
echo "install-reporter: installed $bin"

# 2. The token, into the login Keychain.
have_token() { /usr/bin/security find-generic-password -s "$SERVICE" >/dev/null 2>&1; }
if [ "$refresh" = 1 ] || ! have_token; then
  token=''
  if command -v op >/dev/null; then
    for field in credential password; do
      token=$(op read "op://$OP_VAULT/$OP_ITEM/$field" 2>/dev/null) && [ -n "$token" ] && break
      token=''
    done
    [ -n "$token" ] || echo >&2 "install-reporter: could not read \"$OP_ITEM\" from 1Password vault $OP_VAULT (signed in?)"
  fi
  if [ -z "$token" ] && [ -t 0 ]; then
    printf 'Reporter token (input hidden): ' >&2
    stty -echo; IFS= read -r token || true; stty echo; echo >&2
  fi
  [ -n "$token" ] || { echo "install-reporter: no token; nothing loaded" >&2; exit 1; }
  case "$token" in
    *[!A-Za-z0-9._~+/=-]*) token=''; echo "install-reporter: the token has characters a token should not; not stored" >&2; exit 1 ;;
  esac
  # `security -i` reads the command from stdin, so the token is never in a
  # process's argv. printf is the shell's builtin.
  printf 'add-generic-password -U -s "%s" -a "%s" -l "Orion reporter token" -T /usr/bin/security -w "%s"\n' \
    "$SERVICE" "$(id -un)" "$token" | /usr/bin/security -i >/dev/null 2>&1 || true
  token=''
  have_token || { echo "install-reporter: could not store the token in the Keychain" >&2; exit 1; }
  echo "install-reporter: token stored in the login Keychain (service $SERVICE)"
fi

# 3. The machine name: Orca's own, fixed now so the city shows the same
#    name while Orca is closed. Skipped if Orca is not running.
if [ -z "$name" ]; then
  set -- --print
  [ -n "$orca" ] && set -- "$@" --orca "$orca"
  name=$(PATH="/usr/local/bin:/opt/homebrew/bin:$PATH" "$bin" "$@" 2>/dev/null |
    /usr/bin/plutil -extract machine.name raw -o - - 2>/dev/null) || name=''
  if [ -n "$name" ]; then
    echo "install-reporter: machine name $name (from Orca)"
  fi
fi

# 4. The launchd agent: replace any loaded copy, then start it.
render > "$plist.tmp"
/usr/bin/plutil -lint "$plist.tmp" >/dev/null
mv -f "$plist.tmp" "$plist"
launchctl bootout "gui/$uid/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$uid" "$plist"
launchctl enable "gui/$uid/$LABEL"
launchctl kickstart -k "gui/$uid/$LABEL"
echo "install-reporter: loaded $LABEL; log: $log"
echo "install-reporter: check with: tail -n 20 \"$log\"; launchctl print gui/$uid/$LABEL | grep -E 'state|last exit'"
