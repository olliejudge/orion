# Orion

A live, beautiful map of your git repository. Watch files appear, change, move and get committed in real time, across every worktree, as you and your coding agents work.

![Orion in the Vision theme, mapping the synthetic "nebula" demo repo: nested folder circles with glowing clusters of changed files in eight worktree colours, a legend of worktree pills with change counts at the top left, the map key at the bottom left, and the activity stream on the right](docs/images/orion-demo.png)

Orion draws the repo as nested bubbles: folders are circles, files are bubbles sized by bytes. Each worktree gets a colour, and whatever it touches fills with that colour; a small mark says what happened to it, and brightness says how recently. New files get a +, deleted ones a ×, committed work a ring while it lives only on its branch, and everything shimmers back to grey once it is merged. It's a single binary that serves the map to your browser; nothing leaves your machine.

![Animation of Orion following seven simulated agents in the synthetic "nebula" demo repo: bubbles appear and glow in each worktree's colour, the change counts tick up, and commit rows, merge commits included, scroll into the activity stream](docs/images/orion-live.gif)

## Reading the map

The page has its own collapsible key in the bottom-left corner. It shows these marks, drawn the way the map draws them, and remembers whether you left it open. Here is the same thing in words:

- **Circles are folders**, nested as they are on disk, with the folder's name set along the top of its circle.
- **Bubbles are files.** A bubble's area grows with the file's size in bytes.
- **Colour is the worktree.** Unchanged files are quiet grey discs. Whatever a worktree touches is filled with that worktree's colour.
- **Brightness is recency.** Bubbles are brightest when touched within the hour and step down at a day, a week, a month and half a year, to faint after a year. Unchanged files fade by their last commit, so busy parts of the repo stand out from cold ones; changed files stay brighter than unchanged ones of the same age. Hover a file for the exact time.

Every change is shown relative to the **base branch**, and goes through three stages:

| On the map | Meaning |
|---|---|
| Filled in the worktree's colour, with a soft glow | An existing file with uncommitted edits |
| Filled in the worktree's colour with a **+** | A new file that isn't committed yet |
| Filled in the worktree's colour, thin solid ring | Committed on that worktree's branch, but not yet in the base branch |
| Hollow, smaller, with a **×** | Deleted (it stays until the deletion reaches the base branch) |
| Bubble gliding to a new place | Renamed or moved |
| Ring split into coloured arcs | Touched by more than one worktree |
| A brief shimmer, then back to grey | Merged into the base branch |

The main worktree is always blue ("you"). Other worktrees get colours in the order they first become active. With the default base (`origin`'s default branch), unpushed commits on `main` count as "on a branch" until they are pushed, because they haven't landed yet.

Around the map:

- **Legend** (top left): the repo, the branch it is compared with, and a pill for each active worktree with its count of changed files. Idle worktrees fold into "+N idle".
- **Activity stream** (right): the latest changes, commits ("Committed 4 files") and merges ("Merged 12 files into main"), newest first.
- **Key** (bottom left): what each kind of mark means. Click "Key" to fold it away or open it again.
- **Tooltip**: hover any bubble for its full path, its size, and which worktrees are touching it and at what stage.
- **Status pill** (bottom): "Live" while connected. If Orion stops, the pill says so, and the page picks up again when Orion restarts.

With `prefers-reduced-motion` set, bubbles and the camera jump instead of animating, and a merge gets a brief static highlight instead of the shimmer.

On a machine without a usable GPU, where the browser runs WebGL in software (SwiftShader, llvmpipe), every frame blocks the page for tens of milliseconds. There the map draws the same way, without antialiasing and with labels appearing at once, so each change costs one frame. To override the check, run `localStorage.setItem("orion.rendering", "gpu")` (always animate) or `"software"` in the browser console, then reload.

## Install

macOS and Linux, with `git` 2.30 or newer:

```sh
brew tap olliejudge/tap
brew trust --cask olliejudge/tap/orion-cli
brew install --cask olliejudge/tap/orion-cli
```

The trust step authorizes only this cask, on Homebrew versions that check tap trust; older versions without `brew trust` can skip it.

The cask is `orion-cli`, and the command it installs is `orion`. Always use the full name: Homebrew's own `orion` cask is the Kagi Orion browser, so a bare `brew install orion` or `brew upgrade orion` installs the browser. To upgrade, run `brew upgrade olliejudge/tap/orion-cli`.

You can also download a tarball for your platform from the [releases page](https://github.com/olliejudge/orion/releases), unpack it and put `orion` on your `PATH`. Releases from v0.1.0 on are signed and notarized, so macOS runs them without a Gatekeeper prompt. If you build from source or grab a snapshot build (e.g. from a fork), clear the download quarantine first: `xattr -d com.apple.quarantine ./orion`.

To build it yourself, see [Building from source](#building-from-source).

## Usage

```sh
cd your-repo
orion
```

Orion prints a URL like `http://127.0.0.1:7070/?t=…`, opens it in your browser and keeps the map live until you press Ctrl-C. The URL stays the same from run to run, so you can bookmark it (or, once it has loaded, just `http://127.0.0.1:7070/`, as long as Orion gets the same port). An open tab reconnects by itself when Orion restarts, and reloads if Orion was upgraded.

```
orion [path...] [--repos-file FILE] [--name NAME] [--port N] [--no-open] [--base BRANCH] [--allow-host HOST]... [--git-jobs N] [--city ...] [--dev] [--version]
```

| Flag | Meaning |
|---|---|
| `path` | Any directory inside the repo, including inside a linked worktree. Default: the current directory. Give several to map several repos together (see below). |
| `--repos-file FILE` | Also map the repos listed in this file, one path per line (blank lines and `#` comments are skipped; relative paths are relative to the file). Orion re-reads it on `SIGHUP`, so repos can join or leave the map without a restart (see below). |
| `--name NAME` | With several repos, the project name shown in the key. Default: the repo folders' common prefix (`acme-api` and `acme-web` give `acme`), else their names joined with ` + `. |
| `--port N` | Port to listen on. Default 7070; if it is taken, the next free port is used. With a socket from systemd, it must be that socket's port (see below). |
| `--no-open` | Don't open a browser, and print the URL without its token (see below). |
| `--base BRANCH` | Branch to compare against. Default: `origin`'s default branch, then `main`, then `master`, then the main worktree's current branch. |
| `--allow-host HOST` | Also accept requests for this exact hostname, e.g. when a reverse proxy such as `tailscale serve` forwards to Orion. Repeatable. No wildcards; the token is still required for the star map and its data. |
| `--git-jobs N` | The most git commands Orion runs at once, across every repo and worktree it maps. Default: half the CPUs, at least 2. `0` means no limit. |
| `--city`, `--city-*` | Serve the city feed: a live model of every machine, project, Orca bot and agent under `/api/city/`, with a public (redacted) view and a private one behind a login. Off by default. See [docs/city/feed.md](docs/city/feed.md). |
| `--dev` | Serve no embedded UI; expect Vite's dev server at `:5173` instead. A busy port is an error rather than falling back, because Vite proxies to that exact port. For contributors, see "Building from source" below. |
| `--version` | Print the version and exit. |

`orion -h` prints the usage.

### Several repos as one map

A project split across sibling repos can be watched in one map:

```sh
orion ~/acme-api ~/acme-web ~/acme-game
```

Each repo becomes a top-level folder of the map, with all of its worktrees, so every view, zoom and the folder filter work per repo. The key lists the worktrees under one heading per repo, worktrees in different repos never share a colour, and each repo is compared with its own base branch (`--base` applies to all of them). A path inside a repo that is already listed, such as one of its linked worktrees, is skipped with a warning.

To add or drop repos while Orion runs, list them in a file and pass `--repos-file`; any paths on the command line stay in the map as well. Edit the file, then send Orion `SIGHUP` (`kill -HUP <pid>`, or `systemctl reload` with `ExecReload=kill -HUP $MAINPID` in the unit). Repos it already maps keep running; new ones are opened, dropped ones are stopped, and open tabs redraw the map. A listed path that is not in a repo is skipped with a warning, at startup as on a reload (a bad path on the command line is still an error); if a reload would leave no repo, Orion keeps the ones it has. With `--repos-file`, even a single repo is shown as a project, so others can join it.

### Large repos

Orion never watches the folders git ignores, such as `node_modules` or build output: changes there cannot change what the map shows. On Linux, where every watched folder costs an inotify watch, this keeps big checkouts within the watch limit. A folder that a `.gitignore` change stops ignoring is watched from then on.

Each worktree is recomputed on its own when it changes, and `--git-jobs` caps how many git commands run at once across all of them, so a map of many repos and worktrees does not swamp the machine when several change together.

### Under systemd socket activation

Orion can serve on a listening socket that systemd passes it (`LISTEN_FDS`, see `sd_listen_fds(3)`), so systemd holds the port even while Orion restarts or upgrades, and no other process can take it. With a socket from systemd, Orion never binds or falls back to another port: it must get exactly one loopback TCP socket, and `--port` must match that socket's port. For example:

```ini
# orion.socket
[Socket]
ListenStream=127.0.0.1:7070

[Install]
WantedBy=sockets.target
```

```ini
# orion.service
[Service]
ExecStart=/usr/local/bin/orion --no-open --port 7070 /path/to/repo
```

## Getting around

<img src="docs/images/orion-zoom.png" alt="Orion zoomed into the internal folder of the synthetic &quot;nebula&quot; demo repo: breadcrumbs reading nebula / internal at the top, curved folder labels, ghost and glowing bubbles, and a tooltip on a file an agent worktree has moved away" width="600">

- **Zoom** with the mouse wheel, two-finger scroll or a trackpad pinch; the map zooms around the pointer. **Drag** to pan.
- **Click** a folder to zoom in one level towards it, or **double-click** to go straight there. Clicking the folder you're in steps out one level, and clicking outside the repo goes back to the whole repo.
- **Breadcrumbs** at the top show where you are; click one to jump back to it.
- **Esc** or **Backspace** steps out one level (if a worktree is isolated, the first press clears that).
- Click a worktree in the **legend** to isolate it; the others dim. Click it again, or press Esc, to show everything.
- Hover a row in the **activity stream** to find that file on the map. Click the row to zoom to it.
- Press **N** to switch between the Vision and Night themes, and **F** for full screen.

## Themes

Orion has two themes and remembers your choice:

- **Vision** (the default, above): frosted-glass panels, and files shaded in colours by file type.
- **Night** (below): a black background with idle files in graphite, so only worktree activity is in colour. The legend fades until you point at it, the key stays dim until you do, and the activity stream moves to the bottom right, its rows fading with age.

![Orion in the Night theme on the synthetic "nebula" demo repo: graphite bubbles on black, with each agent worktree's files glowing in its own colour, the legend revealed on hover, the map key at the bottom left and the activity stream fading at the bottom right](docs/images/orion-night.png)

## Privacy and security

- Orion runs entirely on your machine. It makes no network requests of its own and has no telemetry.
- The server binds to `127.0.0.1` only. The first run generates a random token and saves it, readable only by you, as `orion/token` in your user config directory (`~/Library/Application Support` on macOS, `~/.config` on Linux). The token is part of the URL Orion prints; the browser swaps it for a cookie (`orion_t_<port>`) on first load. Requests for the star map or its data without the token are refused, and so are requests with a foreign `Host` or `Origin`, so other websites can't read your repo through it (`--allow-host` adds exact hostnames you trust, such as your tailnet name, to the loopback ones). The token is reused by every Orion you run, so treat the URL like a password: anyone who has it can read your repos' file names while Orion is running. Orion prints the URL with its token only to a terminal, and not with `--no-open`: a service's output usually ends up in a log, so there it prints the URL without the token and names the token file instead. Delete the file to rotate the token (Orion also replaces it if its permissions let others read it); if Orion can't read or write it, it uses a one-off token for that run. As that token is printed only to a terminal, Orion refuses to start without a usable token file when it would neither print it nor open a browser (`--no-open` or `--dev` with output that is not a terminal), since nobody could open the map.
- The city page at `/` and the built UI's own files (scripts, styles, icons) answer without the token, on the same hosts as the map: they are this repository's front end and carry no data. The star map at `/stars` and its data at `/ws` need the token.
- With `--city`, the routes under `/api/city/public/` answer without the token, on the same hosts as the map. They carry only machine, project, bot and agent names, states, counts and events, never task text, branches or paths; the private view of the same feed needs Orion's token or a city login ([docs/city/feed.md](docs/city/feed.md)).
- `GET /healthz` answers `200` and `orion <version>` without the token, for service supervisors. It accepts only a `127.0.0.1:PORT` or `localhost:PORT` `Host`, refuses requests that came through a reverse proxy, and reveals nothing about the repo.
- It reads git metadata and file sizes. It never reads file contents.

## Try it on a demo repo

`scripts/demo` builds a synthetic repository (an invented project called "nebula") with several agent worktrees, then simulates agents and a human editing, moving, committing and merging:

```sh
go run ./scripts/demo            # prints the repo path, then keeps simulating until Ctrl-C
orion <the path it printed>      # in another terminal
```

Options: `--dir DIR`, `--agents N` (1–8), `--seed N`, `--speed X`, and `--once` (with `--steps N`, default 40) to set up, run a fixed number of steps and exit. The demo only ever deletes a directory it created itself.

The images in this README come from `go run ./scripts/demo --agents 7 --seed 7 --speed 3`, a minute or two in.

## Building from source

You need Go 1.27, Node 22.12 or newer (CI uses Node 24), pnpm and git.

```sh
make build   # builds the web UI into internal/webassets/static, then bin/orion
make test    # Go and web unit tests
make lint    # go vet, golangci-lint and the web linters
make dev     # Vite dev server with hot reload, proxied to `orion --dev`
```

`make dev` maps this checkout; use `REPO=/path/to/repo make dev` for another repo, and open the `dev UI (Vite)` URL it prints.

`go build ./...` also works without Node: the binary then serves a page asking you to run `make web`.

## Releasing

Push a `vX.Y.Z` tag. The release workflow runs GoReleaser on macOS, publishes the GitHub release, and updates the cask in [olliejudge/homebrew-tap](https://github.com/olliejudge/homebrew-tap). It needs a one-time setup: the `HOMEBREW_TAP_GITHUB_TOKEN` secret, plus the optional Apple secrets that sign and notarize the macOS binaries. [docs/RELEASING.md](docs/RELEASING.md) covers the setup and how to check a release. To try a release locally without publishing anything, run `goreleaser release --snapshot --clean`; the output lands in `dist/`.

## License

[MIT](LICENSE)
