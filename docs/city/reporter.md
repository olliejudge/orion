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
orion-reporter --url URL [--token-file FILE] [--orca CLI] [--orca-data DIR] [--interval 5s] [--name NAME] [--once] [--print]
```

| Flag | Meaning |
|---|---|
| `--url` | The Orion server: `http://127.0.0.1:7070` on the box itself, `https://<box>.<tailnet>.ts.net` from another machine on the tailnet. |
| `--token-file` | File holding the reporter token, mode `0600`. Default: the systemd credential `orion-city-reporter-token`, else `$ORION_CITY_REPORTER_TOKEN`. |
| `--orca` | The `orca` CLI. Default `orca` on `PATH`. |
| `--orca-data` | The folder of Orca's stores, read read-only with `sqlite3`. Default: Orca's folder for this OS (`~/.config/orca`, or `~/Library/Application Support/orca` on a Mac); `-` to skip. Without `sqlite3` or the stores, the reporter warns and sends the rest. |
| `--interval` | How often to report (default 5s). The server marks the machine offline after 3 intervals without a report. |
| `--name` | The machine name to report. Default: Orca's own name for this machine. A per-machine token overrides both. |
| `--once` | Report once and exit (exit status 1 if it failed). |
| `--print` | Print the report as JSON instead of sending it. It holds task text, branches and the owner's questions, so don't paste it anywhere public. |

It logs one line when reporting starts failing (Orca not running, server unreachable, token refused) and one when it works again, not one per attempt. It stops on `SIGINT` or `SIGTERM`.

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

## On a paired Mac

Until a dedicated Mac app exists, the reference reporter can run by hand to test the Mac side:

```sh
mkdir -p ~/.config/orion && umask 077
printf '%s\n' 'THE-TOKEN' > ~/.config/orion/reporter-token     # from the server's owner; never commit it
./orion-reporter --url https://<server>.<tailnet>.ts.net --token-file ~/.config/orion/reporter-token
```

The Mac must reach the server (on a tailnet, say, with the server's name given to Orion with `--allow-host`). While it reports, the city shows it online with its bots and agents; when it sleeps or the reporter stops, it goes offline within 15 s and its agents read idle. That is the normal state for an away laptop, not an error.

The machine name is Orca's own (`orca host list --json`, the `local` row's `machineName`). The server's Orca also lists the Mac as a paired computer, under the name in `orca bot list --json`'s `clients`; if the two names differ, the city shows two machines. Pass `--name` with the name the server shows, or give the Mac a per-machine token (`NAME TOKEN` in the server's tokens file), which fixes the name on the server side.
