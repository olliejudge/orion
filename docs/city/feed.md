# City feed: the data contract

The city view draws every machine, project, Orca bot, workspace and agent, live. This document is the contract between Orion's back end (`internal/city`) and the city front end. The back end serves the whole world as a **snapshot**, then a **stream** of deltas and events. It comes in two **views**:

- **public**: no login. Machine, project, bot and agent names, states, counts, PR numbers, times and events. No task text, prompts, replies, branch names, workspace names, PR titles, commit subjects or paths.
- **private**: behind a login. The same data, plus a `private` object on workspaces, agents and events that holds that text.

The feed is on when Orion runs with `--city` (or any other `--city-*` flag). Without it, none of the `/api/city/` routes exist.

## Routes

All routes are under `/api/city/`, on Orion's own port, and pass Orion's usual Host check (loopback, or a name given with `--allow-host`). Every response is `Cache-Control: no-store`. Errors are JSON: `{"error": "..."}`.

| Route | Auth | Answer |
|---|---|---|
| `GET /api/city/public/snapshot` | none | `Snapshot`, public view |
| `GET /api/city/public/stream` | none | Server-Sent Events, public view |
| `GET /api/city/private/snapshot` | session or Orion token | `Snapshot`, private view; `401` without auth |
| `GET /api/city/private/stream` | session or Orion token | Server-Sent Events, private view |
| `GET /api/city/session` | none | `{"private": bool, "loginEnabled": bool, "reportEnabled": bool}` |
| `POST /api/city/login` | password | body `{"password": "..."}`; `204` and a session cookie, `401` wrong password, `429` rate-limited, `503` no password set |
| `POST /api/city/logout` | none | `204`; ends the session and clears the cookie |
| `POST /api/city/report` | reporter token | a machine's `Report` (see [Push protocol](#push-protocol)); `204`, `400`, `401`, `413` |

### Logging in

The private view takes either of two credentials:

1. **A city session.** `POST /api/city/login` with the owner password sets `orion_city_session`: `HttpOnly`, `SameSite=Strict`, `Path=/api/city`, `Secure` when the page came over https (directly or through tailscale serve), and valid for 30 days. Sessions are kept in memory, so restarting Orion logs everyone out. After 5 failed logins in a minute, from anyone, login answers `429` until the minute has passed.
2. **Orion's own token.** A browser that already opened the map with `?t=TOKEN` has Orion's `orion_t_PORT` cookie, and that cookie opens the private view too.

`login`, `logout` and the private routes refuse a request whose `Origin` is not one of Orion's own origins (`403`), so other sites can't use the cookie. A front end calls `GET /api/city/session` first: with `private: false` it shows the public city and offers a login if `loginEnabled` is true.

The password is set on the server only (see [Box setup](#box-setup)): at least 12 characters, from a file, a systemd credential or an environment variable. It is never in a URL or the page.

## The stream

The streams are [Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html), so `new EventSource("/api/city/public/stream")` works, and a closed connection reconnects by itself after 3 s (`retry: 3000`). Each connection gets:

1. `event: snapshot` with the whole world (a `Snapshot`).
2. `event: delta` for each change after that (a `Delta`).
3. A `: ping` comment line every 20 s, which `EventSource` ignores. It keeps proxies from closing a quiet stream.

Every `snapshot` and `delta` has `id: SEQ`. On a reconnect, or whenever the server sends a new `snapshot` (it does so when a client falls more than 64 messages behind), the client throws its state away and starts from the snapshot. `seq` only increases, and may skip numbers: a change that only touches private fields is not sent on the public stream. A private stream ends within 20 s of its session logging out or expiring.

```js
const es = new EventSource("/api/city/public/stream");
let world;
es.addEventListener("snapshot", (m) => { world = fromSnapshot(JSON.parse(m.data)); });
es.addEventListener("delta", (m) => { applyDelta(world, JSON.parse(m.data)); });
```

Applying a delta: for each kind, replace the entities in `upsert` by `id` (an upsert is always the whole entity), drop the ids in `remove`, append `events`, and take `totals` as the new totals.

## Types

TypeScript, as the front end would declare them. Times are unix milliseconds (`number`). Fields marked `?` are left out when empty. Every id is an opaque string with a kind prefix (`m-`, `p-`, `b-`, `w-`, `a-`) and is stable across server restarts.

```ts
type State = "idle" | "working" | "waiting" | "finished";

interface Counts { idle: number; working: number; waiting: number; finished: number }

interface Snapshot {
  type: "snapshot";
  view: "public" | "private";
  seq: number;
  ts: number;
  version?: string;        // the serving Orion's version
  machines: Machine[];     // each list sorted by id
  projects: Project[];
  bots: Bot[];
  workspaces: Workspace[];
  agents: Agent[];
  totals: Counts;          // every agent, by state
  events: Event[];         // the latest 200 at most, oldest first
}

interface Delta {
  type: "delta";
  view: "public" | "private";
  seq: number;
  ts: number;
  upsert: { machines: Machine[]; projects: Project[]; bots: Bot[]; workspaces: Workspace[]; agents: Agent[] };
  remove: { machines?: string[]; projects?: string[]; bots?: string[]; workspaces?: string[]; agents?: string[] };
  events: Event[];         // new events, oldest first
  totals: Counts;
}

interface Machine {
  id: string;
  name: string;            // Orca's name for the computer
  platform?: string;       // "linux", "darwin", …
  online: boolean;
  lastSeen?: number;       // its last report; absent if it never reported
}

interface Project {
  id: string;
  name: string;
  sources: ("git" | "orca")[];  // git: Orion maps it; orca: Orca has workspaces in it
  state: State;            // its busiest workspace
  workspaces: number;
  agents: Counts;
  lastActivity?: number;
}

interface Bot {
  id: string;
  name: string;
  machine: string;         // Machine id
  agentType?: string;      // "claude", "codex", …
  paused: boolean;
  state: State;            // its busiest workspace, home included
  project?: string;        // the project of its busiest, then latest, workspace
  workspaces: number;      // not counting its home
  agents: Counts;
  lastActivity?: number;
}

interface Workspace {
  id: string;
  machine: string;
  project?: string;        // absent for a bot's home
  bot?: string;
  home: boolean;           // the bot's home folder, where its chats live
  state: State;            // its busiest agent; idle with none
  agents: number;
  pr?: { number: number; state: "open" | "merged" | "closed" };
  createdAt?: number;
  lastActivity?: number;
  private?: { name?: string; branch?: string; prTitle?: string; prUrl?: string };
}

interface Agent {
  id: string;
  machine: string;
  workspace: string;
  project?: string;
  bot?: string;
  parent?: string;         // the agent that started it, when Orca knows
  role: "chat" | "worker"; // chat: in a bot's home; worker: anywhere else
  agentType?: string;
  name: string;            // its bot's name, else its agent type
  state: State;
  since?: number;          // when it entered its current Orca state
  lastActivity?: number;
  private?: { title?: string; task?: string; lastSaid?: string; branch?: string };
}

interface Event {
  id: number;              // increasing; unique per server run
  ts: number;
  kind: EventKind;
  machine?: string;        // ids of what it is about, where they apply
  project?: string;
  bot?: string;
  workspace?: string;
  agent?: string;
  pr?: number;             // pr.* events
  files?: number;          // commit, merge
  private?: { text?: string; branch?: string; sha?: string; url?: string };
}
```

An event's ids may name an entity that has since gone (a closed workspace, say); draw it from the event alone then. Private text is cut to 500 characters.

### States

| State | Agent | Workspace, bot, project |
|---|---|---|
| `working` | taking a turn | some agent is working |
| `waiting` | needs a person (Orca's `blocked` or `waiting`) | some agent is waiting |
| `finished` | finished a turn in the last 10 minutes | some agent finished, none working or waiting |
| `idle` | anything else, or its machine is offline | no agent busier than idle |

A rollup takes its busiest member, in the order `waiting` > `working` > `finished` > `idle`: a project with one waiting agent reads `waiting` so the city can call for attention.

### Events

| Kind | When | Ids | Private |
|---|---|---|---|
| `machine.online` | a machine reports after being offline or unknown | machine | |
| `machine.offline` | a machine has not reported for 3 of its intervals (at least 15 s) | machine | |
| `project.added` / `project.removed` | Orion's repos file gained or lost a repo | project | |
| `bot.added` / `bot.removed` | a bot appeared on or left a machine | machine, bot | |
| `workspace.opened` / `workspace.closed` | an Orca workspace appeared or went away | machine, project, bot, workspace | name, branch |
| `agent.started` | an agent started a turn (new, or from any other state) | …, agent | title or task, branch |
| `agent.waiting` | an agent needs a person | …, agent | title or task, branch |
| `agent.finished` | an agent finished a turn | …, agent | title or task, branch |
| `agent.closed` | an agent session went away | …, agent | title or task, branch |
| `pr.opened` / `pr.merged` / `pr.closed` | a workspace's linked PR appeared or changed state | …, workspace, `pr` | PR title, URL, branch |
| `commit` | Orion saw commits on a branch of a mapped repo | project (+ machine, bot, workspace when an Orca workspace is on that branch), `files` | subject, sha, branch |
| `merge` | Orion saw work merged into a mapped repo's base branch | project, `files` | sha |

Entity events come only from machines that were online before and after the change. A machine coming online, or Orion restarting, gives one `machine.online` rather than an event for everything it has.

## Example payloads

From the synthetic feed (every name and text is invented). The full files are in [`fixtures/`](fixtures/): [`snapshot-public.json`](fixtures/snapshot-public.json), [`snapshot-private.json`](fixtures/snapshot-private.json), and [`recording.jsonl`](fixtures/recording.jsonl), a recording to replay.

One of each entity, private view (the public view is the same without the `private` objects):

```json
{
  "machines": [
    { "id": "m-500714291add", "name": "attic", "platform": "darwin", "online": true, "lastSeen": 1800000058000 }
  ],
  "projects": [
    { "id": "p-f5c5074eded9", "name": "inkwell", "sources": ["git", "orca"], "state": "finished", "workspaces": 3,
      "agents": { "idle": 0, "working": 0, "waiting": 0, "finished": 3 }, "lastActivity": 1800000058000 }
  ],
  "bots": [
    { "id": "b-4b6a5d005286", "name": "Cartographer", "machine": "m-81c05a962eff", "agentType": "claude", "paused": false,
      "state": "working", "project": "p-f5c5074eded9", "workspaces": 2,
      "agents": { "idle": 0, "working": 1, "waiting": 0, "finished": 2 }, "lastActivity": 1800000058000 }
  ],
  "workspaces": [
    { "id": "w-04c42bc4acc6", "machine": "m-81c05a962eff", "project": "p-f5c5074eded9", "bot": "b-4b6a5d005286",
      "home": false, "state": "finished", "agents": 1, "pr": { "number": 122, "state": "open" },
      "createdAt": 1800000010000, "lastActivity": 1800000058000,
      "private": { "name": "Synthetic task 11: Survey the clock tower", "branch": "synthetic/task-11",
                   "prTitle": "Synthetic PR: Synthetic task 11: Survey the clock tower", "prUrl": "https://example.invalid/pr" } }
  ],
  "agents": [
    { "id": "a-26ea85dc35b8", "machine": "m-81c05a962eff", "workspace": "w-04c42bc4acc6", "project": "p-f5c5074eded9",
      "bot": "b-4b6a5d005286", "role": "worker", "agentType": "claude", "name": "Cartographer", "state": "finished",
      "since": 1800000054000, "lastActivity": 1800000054000,
      "private": { "title": "Synthetic task 11: Survey the clock tower",
                   "task": "Synthetic task 11: Survey the clock tower. Make it shine.",
                   "lastSaid": "Synthetic summary: done, tests pass.", "branch": "synthetic/task-11" } }
  ]
}
```

A delta carrying one commit, public view:

```json
{
  "type": "delta", "view": "public", "seq": 14, "ts": 1797620683209,
  "upsert": { "machines": [], "projects": [], "bots": [], "workspaces": [], "agents": [] },
  "remove": {},
  "events": [
    { "id": 19, "ts": 1797620683208, "kind": "commit", "machine": "m-500714291add", "project": "p-9ad3945bb05e",
      "bot": "b-88677dd59b91", "workspace": "w-33f3ebf11080", "files": 4 }
  ],
  "totals": { "idle": 0, "working": 6, "waiting": 0, "finished": 7 }
}
```

The same event in the private view adds `"private": { "text": "Synthetic commit on …", "branch": "synthetic/task-13", "sha": "6ca0959" }`.

## Where the data comes from

- **Projects** are the repos Orion maps (its `--repos-file`), plus any repo Orca has a workspace in. They match by name, ignoring case.
- **Commits and merges** are the ones Orion's map already sees, in every worktree of every mapped repo.
- **Machines, bots, workspaces and agents** come from each machine's **report**: its Orca state, read through the `orca` CLI (`orca host list`, `orca bot list`, `orca worktree ps`, all with `--json`) and normalized. A report comes either from Orion itself polling the local Orca (`--city-orca orca`) or from a reporter pushing to `POST /api/city/report` (see [reporter.md](reporter.md)).
- **Paired computers**: the bots a machine's Orca lists for its paired computers (`orca bot list`'s `clients`) make those computers machines in the city too, offline with their bots until they report themselves. An away laptop is simply offline, never an error.

## Push protocol

A reporter sends one machine's whole Orca state every few seconds. Each report replaces that machine's last one, and the report is the heartbeat: nothing else keeps a machine online.

```
POST /api/city/report
Authorization: Bearer <reporter token>
Content-Type: application/json

<Report>
```

Answers: `204` taken; `400` not a valid report (the body says why); `401` bad or missing token; `413` over 8 MiB. Send the next report at the next interval whatever the answer; nothing needs retrying sooner.

**Tokens.** The server reads its reporter tokens from a file (see [Box setup](#box-setup)), one per line:

- `TOKEN`: a shared token. A report sent with it names its own machine (`machine.name`).
- `MACHINE TOKEN`: a per-machine token. The server takes the machine name from the token and ignores the report's, so one machine's token can't report as another.

Tokens are at least 32 characters (use `openssl rand -hex 32`), compared in constant time, and never logged. Lines starting with `#` are comments.

**Going offline.** A machine is online while its last report is younger than 3 × its `intervalSec` (at least 15 s). Then it goes offline: a `machine.offline` event, and its agents read `idle`, but its bots and workspaces stay in the world, as last reported, so the city does not flicker when a laptop sleeps. The next report brings it back with `machine.online`. There is no explicit goodbye; a reporter that is shutting down can just stop.

**Report** (version 1). Times are unix ms on the reporter's clock. Everything here is private data; the server keeps the text for the private view only and hashes every id.

```ts
interface Report {
  version: 1;
  machine: { name: string; platform?: string };  // name: Orca's machineName for "local" in `orca host list`
  sentAt: number;
  intervalSec: number;           // 1–300: how often this reporter sends
  bots: { id: string; name: string; agent?: string; paused?: boolean }[];
  workspaces: {
    id: string;                  // Orca's worktreeId (hashed by the server)
    project?: string;            // Orca's repo name; leave out for a bot's home folder
    bot?: string;                // bot name
    botHome?: boolean;
    name?: string;               // Orca's displayName
    branch?: string;
    createdAt?: number;
    lastActivity?: number;
    pr?: { number: number; state: string; title?: string; url?: string };  // state: open, merged or closed, any case
    agents?: {
      id: string;                // Orca's paneKey
      parent?: string;           // parentPaneKey
      type?: string;             // agentType
      state: string;             // Orca's: working, blocked, waiting or done
      title?: string;            // taskTitle, else displayName, else conversationName
      task?: string;             // prompt
      lastSaid?: string;         // lastAssistantMessage
      stateSince?: number;       // stateStartedAt
      updatedAt?: number;
    }[];
  }[];
  peers?: { name: string; bots?: { id: string; name: string; agent?: string }[] }[];  // `orca bot list` clients
}
```

Leave out archived workspaces and rows that `orca worktree ps` gives for another host (`hostId` other than `local`). Limits: 500 bots, 5000 workspaces, 50 agents per workspace; names over 120 characters and text over 500 are cut. The reference reporter, `cmd/orion-reporter`, builds exactly this from the CLI (`city.BuildReport`); `orion-reporter --print` shows what it would send.

## Fixtures and replay

For building and screenshot-testing the front end without live data:

```sh
make build
bin/orion --no-open --city-replay synthetic .          # an invented city that keeps changing (seed 1)
bin/orion --no-open --city-replay synthetic:7 .        # another seed: the same seed gives the same story
bin/orion --no-open --city-replay docs/city/fixtures/recording.jsonl .   # plays a recording, then holds its last state
```

`.` is any repo for the map itself; in replay mode the city ignores it. The synthetic city has two machines (`harbour`, a Linux server, and `attic`, a Mac that sleeps for 24 s every 160 s), six bots, six projects, and workers that start, wait, finish, commit, and open and merge PRs, one step every 2 s. A replayed report has its times moved to now, so it reads live.

For a fixed state, serve or mock with [`fixtures/snapshot-public.json`](fixtures/snapshot-public.json) and [`fixtures/snapshot-private.json`](fixtures/snapshot-private.json): the synthetic city after 30 steps on a fixed clock. `go test ./internal/city -run TestSynthetic -update` rewrites all three fixtures; the test fails when they are stale, or when the public one holds any private text.

To record the live feed for a replay later, add `--city-record FILE`: every input (reports, project list, commits) is appended as a line of JSON. The file holds private data (task text, branches), is created `0600`, and must never be committed.

With `make dev`, Vite proxies `/api` to Orion as well as `/ws`, so a dev UI can use the same paths.

## Box setup

The flags and secrets the server takes:

| Flag | Meaning |
|---|---|
| `--city` | Serve the feed. |
| `--city-orca CLI` | Poll this machine's Orca through this CLI (e.g. `orca`) every `--city-poll` (default 5s). Needs the CLI and Orca's runtime reachable from Orion's process. |
| `--city-reporter-tokens FILE` | Reporter tokens, as above. Default: the systemd credential `orion-city-reporter-tokens`, else `$ORION_CITY_REPORTER_TOKEN` (one shared token). |
| `--city-password-file FILE` | The login password. Default: the systemd credential `orion-city-password`, else `$ORION_CITY_PASSWORD`. |
| `--city-replay SOURCE` | `synthetic`, `synthetic:SEED` or a recording, instead of live data. |
| `--city-record FILE` | Append every input to FILE. |

A secret file must not be readable by group or others, or Orion refuses to start. With `LoadCredential=` systemd hands the service a private copy of a root-owned file, so the secret is never in argv, the environment or the journal. Without a password, only Orion's token opens the private view; without reporter tokens, `POST /api/city/report` refuses everything.

## Privacy rules for changes

- Anything that may hold task text, a prompt, a reply, a branch, a workspace name, a PR title or URL, a commit subject or sha, or a path goes in a `private` object, never on the entity itself.
- `internal/city/redact_test.go` runs every kind of change with marker text in every private input and fails if any public payload carries it. It also lists every string field a public payload can hold: adding one fails the test until it is either moved under `private` or added to that list on purpose.
- Fixtures are synthetic. Never commit a recording of a real feed.
