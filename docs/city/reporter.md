# City reporters

A reporter tells an Orion server what one machine's Orca is doing: its bots, workspaces and agents. It reads the machine's Orca state through the `orca` CLI, and read-only from Orca's own stores with the `sqlite3` CLI (items, dispatches, mail, usage limits: see [feed.md](feed.md#where-the-data-comes-from)), every few seconds and pushes it to `POST /api/city/report`. The protocol (endpoint, token, payload, heartbeat, going offline) is in [feed.md](feed.md#push-protocol); anything that follows it can report, including the Mac menu-bar app planned for later.

`cmd/orion-reporter` is the reference reporter: a small Go program built from the same code Orion uses to poll its own machine (`internal/city`, `BuildReport`).

## Build

```sh
make build                      # also builds bin/orion-reporter
# or just the reporter:
go build -o bin/orion-reporter ./cmd/orion-reporter
```

For a Mac, from any machine with Go: `GOOS=darwin GOARCH=arm64 go build -o orion-reporter-darwin ./cmd/orion-reporter`. It is a plain binary with no cgo; an unsigned copy needs `xattr -d com.apple.quarantine` before macOS runs it.

## Run

```sh
orion-reporter --url URL [--token-file FILE | --token-keychain SERVICE] [--orca CLI] [--orca-data DIR] [--interval 5s] [--name NAME] [--once] [--print]
```

| Flag | Meaning |
|---|---|
| `--url` | The Orion server: `http://127.0.0.1:7070` on the box itself, `https://<box>.<tailnet>.ts.net` from another machine on the tailnet. |
| `--token-file` | File holding the reporter token, mode `0600` (a systemd credential may be group-readable, as `0440` in a `0550` directory or through a POSIX ACL, when the directory and file are owned by root or the reporter's user and shut to others). Default: the systemd credential `orion-city-reporter-token`, else `$ORION_CITY_REPORTER_TOKEN`. |
| `--orca-data` | The folder of Orca's stores, read read-only with `sqlite3`. Default: Orca's folder for this OS (`~/.config/orca`, or `~/Library/Application Support/orca` on a Mac); `-` to skip. Without `sqlite3` or the stores, the reporter warns and sends the rest. |
| `--token-keychain` | macOS: read the token from the login Keychain's generic password with this service name, through `/usr/bin/security`. Read again if the server refuses it, so a rotated token needs no restart. |
| `--orca` | The `orca` CLI. Default: `orca` on `PATH`, else where Orca installs it (`<Orca's data>/cli/bin/orca`, `/usr/local/bin/orca`, and on a Mac `/opt/homebrew/bin/orca` and `Orca.app/Contents/Resources/bin/orca`). Looked up again on every report. |
| `--interval` | How often to report (default 5s). The server marks the machine offline after 3 intervals without a report. |
| `--name` | The machine name to report. Default: Orca's own name for this machine. A per-machine token overrides both. |
| `--once` | Report once and exit (exit status 1 if it failed). |
| `--print` | Print the report as JSON instead of sending it. It holds task text, branches and the owner's questions, so don't paste it anywhere public. |

It logs one line when reporting starts failing (server unreachable, token refused) and one when it works again, not one per attempt; outside systemd each line carries the time. While reports fail it waits longer between attempts, doubling from `--interval` up to a minute, and goes back to `--interval` on the first success or when the machine wakes from sleep. When Orca is not running (its CLI is missing, or answers `runtime_unavailable`) it still reports the machine, with its last-seen name and bots and no workspaces, so the city shows it up and idle rather than offline. It stops on `SIGINT` or `SIGTERM`.

Try it against a local Orion:

```sh
openssl rand -hex 32 > /tmp/city-token && chmod 600 /tmp/city-token
bin/orion --no-open --city --city-reporter-tokens /tmp/city-token . &
bin/orion-reporter --url http://127.0.0.1:7070 --token-file /tmp/city-token --once
curl -s http://127.0.0.1:7070/api/city/public/snapshot | head -c 400
```

## On a server running Orion as a sandboxed service

When Orion runs as a sandboxed systemd service that cannot see Orca's runtime (as it should: Orca's data directory holds credentials), the server's own Orca is reported by a second, small unit running as the Orca user, pushing to Orion on loopback. Both read the same root-owned token file through `LoadCredential=`, so the token is never in argv, the environment or the journal. For example, with Orion on `127.0.0.1:7070` and Orca's user `orca`:

```ini
# /etc/systemd/system/orion-city-reporter.service
[Unit]
Description=Orion city reporter: this machine's Orca state to Orion's city feed
After=orion.service
Wants=orion.service

[Service]
Type=simple
User=orca
Group=orca
ExecStart=/usr/local/bin/orion-reporter --url http://127.0.0.1:7070 --orca /path/to/orca --interval 5s
LoadCredential=orion-city-reporter-token:/etc/orion/reporter-token
Restart=always
RestartSec=5
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

and in Orion's own unit, `--city` on its command line plus:

```ini
LoadCredential=orion-city-reporter-tokens:/etc/orion/reporter-token
LoadCredential=orion-city-password:/etc/orion/city-password
```

A token file with one line, the token alone, is a shared token that both units can use: the server's tokens file and the reporter's token file can be the same file. Make both files with `install -m 600 -o root -g root`.

Alternatively, `--city-orca /path/to/orca` makes Orion poll the local Orca itself, with no second unit, if Orion's process can run the CLI and reach Orca's runtime.

## On the Mac

On a Mac the reporter runs as a launchd user agent in the logged-in session. Orca keeps its data in `~/Library/Application Support/orca`; the reporter finds the `orca` CLI itself (launchd's `PATH` has none of the places it is installed), and reads its token from the login Keychain. The scripts are in [`scripts/macos`](../../scripts/macos).

The reporter also reads Orca's stores there (`bot-items.sqlite`, `orchestration.db`, `agent-session-domain.db`) for who needs you, stuck workers, leads and hand-offs, with the `sqlite3` the Mac ships (`/usr/bin/sqlite3`, macOS 12 or later; a `sqlite3` earlier on `PATH` wins). It opens them read-only and never writes. Paths with spaces are fine. A store Orca has not made yet is skipped silently; one that stays locked for 2 s, is not a database, or has a shape this reporter does not know (a newer Orca) is left out of that report and the log says so once. Either way the agents are still reported, just without that detail. `ORCA_USER_DATA_PATH` moves the folder, as it does for Orca; `--orca-data -` skips the stores.

### Install

On the Mac, from a checkout of this repo with Go installed, signed in to 1Password's CLI (`op`) with access to the item "Orion reporter token" in the Chapterists vault, and on the tailnet:

```sh
scripts/macos/install-reporter.sh --url https://<box>.<tailnet>.ts.net
```

It:

1. builds `cmd/orion-reporter` and installs it as `~/.local/bin/orion-reporter` (or copies `--binary PATH`, a build from elsewhere: `GOOS=darwin GOARCH=arm64 CGO_ENABLED=0 go build ./cmd/orion-reporter`, with the quarantine flag removed);
2. if the login Keychain has no `orion-reporter` item yet (or with `--refresh-token`), reads the token from 1Password (the item's `credential` field, else `password`) or, without `op`, a hidden prompt, and stores it with `security -i`, so it is never in argv, a file or the terminal;
3. takes the machine name from Orca if Orca is running (pass `--name` to set it), and fixes it in the agent so the city shows the same name while Orca is closed;
4. writes `~/Library/LaunchAgents/io.github.olliejudge.orion-reporter.plist` from [`orion-reporter.plist.in`](../../scripts/macos/orion-reporter.plist.in) and loads it: started at login, restarted if it exits (at most every 30 s), logging to `~/Library/Logs/orion-reporter/orion-reporter.log`.

Running it again upgrades the binary and reloads the agent; the token stays in the Keychain. `--print-plist` shows the agent it would write and changes nothing.

The Mac must reach the server over the tailnet, and the server must accept its name (`--allow-host`) and its token (in Orion's `--city-reporter-tokens` file; `NAME TOKEN` there fixes the machine's name on the server side).

### Check it is reporting

```sh
tail -n 20 ~/Library/Logs/orion-reporter/orion-reporter.log      # "reporting to …", then nothing while all is well
launchctl print gui/$(id -u)/io.github.olliejudge.orion-reporter | grep -E 'state|last exit'
~/.local/bin/orion-reporter --url https://<box>.<tailnet>.ts.net --token-keychain orion-reporter --once && echo sent
curl -s https://<box>.<tailnet>.ts.net/api/city/public/snapshot | head -c 400   # the Mac's machine, online
```

The log says when Orca is not running (the Mac is then reported up with no agents), when some of Orca's data is unreadable (reported without it), when the server cannot be reached, and when reports get through again. A laptop that sleeps or leaves the tailnet goes offline in the city within 15 s; the reporter retries with backoff and reports again within seconds of waking. That is the normal state for an away laptop, not an error.

The machine name is Orca's own (`orca host list --json`, the `local` row's `machineName`). The server's Orca also lists the Mac as a paired computer, under the name in `orca bot list --json`'s `clients`; if the two names differ, the city shows two machines. Install with `--name` set to the name the server shows, or give the Mac a per-machine token.

### Uninstall

```sh
scripts/macos/uninstall-reporter.sh           # stop the agent, remove it and the binary
scripts/macos/uninstall-reporter.sh --purge   # also delete the Keychain token and the logs
```
