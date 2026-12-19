# City feed: the data contract

The city view draws every machine, project, Orca bot, workspace and agent, live. This document is the contract between Orion's back end (`internal/city`) and the city front end. The back end serves the whole world as a **snapshot**, then a **stream** of deltas and events. It comes in two **views**:

- **public**: no login. Machine, project, bot and agent names, states, codes (why an agent is stuck, what it waits on, what it is doing), counts, PR numbers, times and events. No task text, prompts, replies, questions, statuses, branch names, workspace names, PR titles, commit subjects or paths.
- **private**: behind a login. The same data, plus a `private` object on workspaces, agents and events that holds that text.

The feed is on when Orion runs with `--city` (or any other `--city-*` flag). Without it, every `/api/city/` route answers `404`.

## The page and who can open it

The city page itself is public too, so anyone who can reach Orion (on a tailnet, through `tailscale serve` and `--allow-host`) can open it on any device, a phone included, without Orion's token. Every request still passes Orion's Host check. What needs what:

| Route | Auth | Answer |
|---|---|---|
| `GET /` | none | the city page (the built UI's `index.html`) |
| `GET` a file of the built UI (`/assets/*.js`, `/assets/*.css`, `/favicon.svg`, `/favicon-32.png`, `/apple-touch-icon.png`, …) | none | the file; a path that is not one of its files needs the token |
| `GET /api/city/public/*`, `/api/city/session`, `POST /api/city/login`, `/api/city/logout` | none | see [Routes](#routes) |
| `GET /api/city/private/*` | session or Orion token | see [Routes](#routes) |
| `GET /stars` (the star map), and every other page path | Orion token | the star map's page; `403` without the token |
| `GET /ws` (the star map's data: file names, paths, diffs) | Orion token | the WebSocket; `403` without the token |
| `GET /healthz` | none, loopback `Host` only | `orion VERSION` |

The built UI is this repository's front end and carries no data, so serving its files publicly gives nothing away; the data comes from `/api/city/` (redacted unless logged in) and `/ws` (token only). Orion's token works as before: `?t=TOKEN` on `/` or `/stars` swaps it for the `orion_t_PORT` cookie and redirects to the same page, and the query parameter or the cookie opens every route. With `--dev` the page comes from Vite, so none of the UI is served, public or not.

Without a session the page starts in the public view and asks only for public routes: `/api/city/session`, then `/api/city/public/stream`. It offers the star map link only when the session says `starMap: true` (this browser has Orion's token; a city login does not open the star map), or when this Orion serves no city feed at all (then the page was opened locally, with the token).

## Routes

All routes are under `/api/city/`, on Orion's own port, and pass Orion's usual Host check (loopback, or a name given with `--allow-host`). Every response is `Cache-Control: no-store`. Errors are JSON: `{"error": "..."}`.

| Route | Auth | Answer |
|---|---|---|
| `GET /api/city/public/snapshot` | none | `Snapshot`, public view |
| `GET /api/city/public/stream` | none | Server-Sent Events, public view |
| `GET /api/city/private/snapshot` | session or Orion token | `Snapshot`, private view; `401` without auth |
| `GET /api/city/private/stream` | session or Orion token | Server-Sent Events, private view |
| `GET /api/city/session` | none | `{"private": bool, "loginEnabled": bool, "reportEnabled": bool, "starMap": bool}`; `starMap` is true when the request carries Orion's token, so `/stars` opens |
| `POST /api/city/login` | password | body `{"password": "..."}`; `204` and a session cookie, `401` wrong password, `429` rate-limited, `503` no password set |
| `POST /api/city/logout` | none | `204`; ends the session and clears the cookie |
| `POST /api/city/report` | reporter token | a machine's `Report` (see [Push protocol](#push-protocol)); `204`, `400`, `401`, `413` |

### Logging in

The private view takes either of two credentials:

1. **A city session.** `POST /api/city/login` with the owner password sets `orion_city_session`: `HttpOnly`, `SameSite=Strict`, `Path=/api/city`, `Secure` when the page came over https (directly or through tailscale serve), and valid for 30 days. Sessions are kept in memory, so restarting Orion logs everyone out. After 5 failed logins in a minute, from anyone, login answers `429` until the minute has passed.
2. **Orion's own token.** A browser that already opened the map with `?t=TOKEN` has Orion's `orion_t_PORT` cookie, and that cookie opens the private view too. The reverse does not hold: a city session opens the private view only, never `/stars` or `/ws`.

On a phone through `tailscale serve`, the page is `https://NAME/`, so the login's `Origin` is `https://NAME` (accepted when `NAME` is an `--allow-host`) and the session cookie is `Secure`.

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

### Reloading after a deploy

Every `snapshot` and every `delta` carries `version`, the serving Orion's version. A page notes the version of the first snapshot it gets; when a later snapshot or delta (or a `version` event) names another one, the server it talks to has been replaced, and the page should reload itself to pick up the matching front end. A deploy restarts Orion, so the stream drops, `EventSource` reconnects after 3 s, and the new snapshot carries the new version.

```js
es.addEventListener("snapshot", (m) => { const s = JSON.parse(m.data); if (loaded && s.version !== loaded) location.reload(); loaded ??= s.version; /* … */ });
```

## Types

TypeScript, as the front end would declare them. Times are unix milliseconds (`number`). Fields marked `?` are left out when empty. Every id is an opaque string with a kind prefix (`m-`, `p-`, `b-`, `w-`, `a-`) and is stable across server restarts.

```ts
type State = "idle" | "working" | "waiting" | "finished" | "stuck";

type StuckCode = "failed" | "stopped" | "usage-limit" | "error";
type WaitCode = "owner" | "ci" | "review" | "bot" | "deploy" | "paused" | "other";
type Activity = "reading" | "editing" | "running" | "testing" | "reviewing" | "talking" | "thinking";

// Every agent is in exactly one of idle, working, waiting, finished, stuck.
// needsOwner counts the waiting agents that wait on the owner: it is part of waiting.
interface Counts { idle: number; working: number; waiting: number; finished: number; stuck: number; needsOwner: number }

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
  version?: string;        // the serving Orion's version, as on the snapshot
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
  lead?: string;           // a worker's lead: the Bot id that dispatched it, when Orca knows
  role: "chat" | "worker"; // chat: in a bot's home; worker: anywhere else
  agentType?: string;
  name: string;            // its bot's name, else its agent type
  state: State;
  stuck?: StuckCode;       // why, when state is "stuck"
  needsOwner?: boolean;    // true when state is "waiting" on the owner
  waitCode?: WaitCode;     // what it waits on, when state is "waiting" ("owner" with needsOwner)
  activity?: Activity;     // what it is doing, when state is "working"
  since?: number;          // when it entered its current Orca state
  lastActivity?: number;
  private?: {
    title?: string; task?: string; lastSaid?: string; branch?: string;
    status?: string;       // one line on what it is doing (a worker's progress note)
    question?: string;     // what it waits on: the question to the owner, or the wait note
  };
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
  toBot?: string;          // agent.reported: the lead's Bot id; bot.handoff: the Bot it went to
  toAgent?: string;        // agent.reported: the lead's Agent id, when known
  code?: string;           // agent.stuck: a StuckCode; agent.waiting: a WaitCode
  pr?: number;             // pr.* events
  files?: number;          // commit, merge
  version?: string;        // version
  private?: { text?: string; branch?: string; sha?: string; url?: string };
}
```

An event's ids may name an entity that has since gone (a closed workspace, say); draw it from the event alone then. Private text is cut to 500 characters.

### States

| State | Agent | Workspace, bot, project |
|---|---|---|
| `working` | taking a turn; `activity` says how | some agent is working |
| `waiting` | waits: on the owner (`needsOwner`, `waitCode: "owner"`) or on something else (another `waitCode`) | some agent is waiting |
| `stuck` | failed, stopped, errored or held by a usage limit; `stuck` says which | some agent is stuck |
| `finished` | finished a turn in the last 10 minutes | some agent finished, none busier |
| `idle` | anything else, or its machine is offline | no agent busier than idle |

A rollup takes its busiest member, in the order `waiting` > `stuck` > `working` > `finished` > `idle`: a project with one waiting agent reads `waiting` so the city can call for attention. To tell whether the owner is needed, read `agents.needsOwner` on a project or bot (or `totals.needsOwner`), not its state.

An agent's state is decided in this order: Orca's own state first (`working` is working, whatever else is known; Orca's `blocked` and `waiting`, a permission prompt or a question in the chat, are waiting on the owner); then a wait on the owner; then a stuck code; then any other wait; then finished or idle.

**Stuck codes.** `failed`: its dispatch failed (it could not start, or Orca lost it). `stopped`: a worker that was interrupted or stopped before it reported back (a chat the owner stopped is just idle). `usage-limit`: held by a provider usage limit that has not reset yet. `error`: its last turn ended in an error.

**Wait codes.** `owner`: an Orca item set to Needs you on the bot's chat, or a permission prompt; the question is `private.question`. `bot`: it asked another agent or bot a question that has no answer yet. Otherwise from an Orca item set to Waiting (its note, read on the reporting machine and never sent public) or a background command the agent waits on: `ci` (checks, builds), `review`, `deploy` (deploys, releases, go-lives), `paused` (the owner paused it), `bot` (another bot), else `other`.

**Activities.** From the tool the agent is using right now, never from its text: `reading` (Read, Grep, Glob, web fetches, read-only commands), `editing` (Edit, Write), `testing` (a test command), `reviewing` (`git diff`, `gh pr view`, review tools), `talking` (messages to people or agents, sub-agents), `running` (any other command or tool), `thinking` (working, between tools).

**Leads.** A worker's `lead` is the bot whose chat dispatched it (Orca's dispatch record), else the bot whose home the workspace was made from. `parent` is the agent itself, when Orca knows it.

### Events

| Kind | When | Ids | Private |
|---|---|---|---|
| `machine.online` | a machine reports after being offline or unknown | machine | |
| `machine.offline` | a machine has not reported for 3 of its intervals (at least 15 s) | machine | |
| `project.added` / `project.removed` | Orion's repos file gained or lost a repo | project | |
| `bot.added` / `bot.removed` | a bot appeared on or left a machine | machine, bot | |
| `workspace.opened` / `workspace.closed` | an Orca workspace appeared or went away | machine, project, bot, workspace | name, branch |
| `agent.started` | an agent started a turn (new, or from any other state) | …, agent | title or task, branch |
| `agent.waiting` | an agent started waiting, or what it waits on changed; `code` is the wait code | …, agent | the question, else title or task; branch |
| `agent.finished` | an agent finished a turn | …, agent | title or task, branch |
| `agent.closed` | an agent session went away | …, agent | title or task, branch |
| `agent.stuck` | an agent became stuck, or its reason changed; `code` is the stuck code | …, agent | title or task, branch |
| `agent.reported` | a worker reported back to its lead (Orca's `worker_done`); walk it from `agent` to `toAgent` | machine, project, bot, workspace, agent, `toBot`, `toAgent` | |
| `bot.handoff` | a bot handed work to another bot (Orca's `handoff` mail) | machine, `bot` (from), `toBot` | |
| `version` | the serving Orion's version changed; `version` is the new one | | |
| `pr.opened` / `pr.merged` / `pr.closed` | a workspace's linked PR appeared or changed state | …, workspace, `pr` | PR title, URL, branch |
| `commit` | Orion saw commits on a branch of a mapped repo | project (+ machine, bot, workspace when an Orca workspace is on that branch), `files` | subject, sha, branch |
| `merge` | Orion saw work merged into a mapped repo's base branch | project, `files` | sha |

Entity events come only from machines that were online before and after the change. A machine coming online, or Orion restarting, gives one `machine.online` rather than an event for everything it has; the same goes for the mail behind `agent.reported` and `bot.handoff`, which is news only once, from a machine that was already online.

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
      "agents": { "idle": 0, "working": 0, "waiting": 0, "finished": 3, "stuck": 0, "needsOwner": 0 }, "lastActivity": 1800000058000 }
  ],
  "bots": [
    { "id": "b-4b6a5d005286", "name": "Cartographer", "machine": "m-81c05a962eff", "agentType": "claude", "paused": false,
      "state": "working", "project": "p-f5c5074eded9", "workspaces": 2,
      "agents": { "idle": 0, "working": 1, "waiting": 0, "finished": 2, "stuck": 0, "needsOwner": 0 }, "lastActivity": 1800000058000 }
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

Agents in each of the new states, private view (public: the same without `private`):

```json
[
  { "id": "a-0881b2778981", "machine": "m-500714291add", "workspace": "w-d09996f279c7", "project": "p-df802c1566d9",
    "bot": "b-279f8176311a", "lead": "b-279f8176311a", "role": "worker", "agentType": "claude", "name": "Tinker",
    "state": "working", "activity": "reviewing", "since": 1800000054000, "lastActivity": 1800000058000,
    "private": { "title": "Synthetic task 32: Light the lamp posts", "branch": "synthetic/task-32",
                 "status": "Synthetic status: reviewing for Synthetic task 32: Light the lamp posts" } },
  { "id": "a-72c94064e9fa", "machine": "m-81c05a962eff", "workspace": "w-91edb3b6265f", "bot": "b-3a8ba902b7d1",
    "role": "chat", "agentType": "claude", "name": "Ferryman",
    "state": "waiting", "needsOwner": true, "waitCode": "owner", "since": 1800000054000,
    "private": { "title": "Ferryman home chat", "question": "Synthetic question for the owner from Ferryman" } },
  { "id": "a-5b0c7e2d6f11", "machine": "m-500714291add", "workspace": "w-1f0e3a9b7c42", "project": "p-404fcc583b21",
    "bot": "b-88677dd59b91", "lead": "b-88677dd59b91", "role": "worker", "agentType": "claude", "name": "Clockmaker",
    "state": "waiting", "waitCode": "ci", "since": 1800000040000,
    "private": { "title": "Synthetic task 19: Chart the fog index", "question": "Synthetic wait note on Synthetic task 19: Chart the fog index" } },
  { "id": "a-a21ad58a9ecd", "machine": "m-81c05a962eff", "workspace": "w-b41c9901e1c4", "project": "p-f5c5074eded9",
    "bot": "b-4b6a5d005286", "lead": "b-4b6a5d005286", "role": "worker", "agentType": "claude", "name": "Cartographer",
    "state": "stuck", "stuck": "stopped", "since": 1800000028000 }
]
```

(Some fields are left out above for space; `private.task` and `private.lastSaid` are as before.) Events for a worker reporting back, a hand-off and a stuck agent, public view:

```json
[
  { "id": 41, "ts": 1800000022000, "kind": "agent.reported", "machine": "m-500714291add", "project": "p-0076ce7b30ab",
    "bot": "b-88677dd59b91", "workspace": "w-df5d9ae95bef", "agent": "a-58a8a1f97c52",
    "toBot": "b-88677dd59b91", "toAgent": "a-b22599b1d3ed" },
  { "id": 46, "ts": 1800000024000, "kind": "bot.handoff", "machine": "m-500714291add",
    "bot": "b-88677dd59b91", "toBot": "b-279f8176311a" },
  { "id": 56, "ts": 1800000028000, "kind": "agent.stuck", "machine": "m-81c05a962eff", "project": "p-f5c5074eded9",
    "bot": "b-4b6a5d005286", "workspace": "w-b41c9901e1c4", "agent": "a-a21ad58a9ecd", "code": "stopped" },
  { "id": 90, "ts": 1800000060000, "kind": "version", "version": "1.4.0" }
]
```

A delta carrying one commit, public view:

```json
{
  "type": "delta", "view": "public", "seq": 14, "ts": 1797620683209, "version": "1.3.0",
  "upsert": { "machines": [], "projects": [], "bots": [], "workspaces": [], "agents": [] },
  "remove": {},
  "events": [
    { "id": 19, "ts": 1797620683208, "kind": "commit", "machine": "m-500714291add", "project": "p-9ad3945bb05e",
      "bot": "b-88677dd59b91", "workspace": "w-33f3ebf11080", "files": 4 }
  ],
  "totals": { "idle": 0, "working": 6, "waiting": 0, "finished": 7, "stuck": 0, "needsOwner": 0 }
}
```

The same event in the private view adds `"private": { "text": "Synthetic commit on …", "branch": "synthetic/task-13", "sha": "6ca0959" }`.

## Where the data comes from

- **Projects** are the repos Orion maps (its `--repos-file`), plus any repo Orca has a workspace in. They match by name, ignoring case.
- **Commits and merges** are the ones Orion's map already sees, in every worktree of every mapped repo.
- **Machines, bots, workspaces and agents** come from each machine's **report**: its Orca state, read through the `orca` CLI (`orca host list`, `orca bot list`, `orca worktree ps`, all with `--json`) and normalized. A report comes either from Orion itself polling the local Orca (`--city-orca orca`) or from a reporter pushing to `POST /api/city/report` (see [reporter.md](reporter.md)).
- **Activity** comes from `orca worktree ps`: each agent's current `toolName` (and, for a shell tool, its command preview, read on the reporting machine only to tell tests and reviews apart).
- **Stuck, waits, leads and mail** come also from Orca's own stores in its data folder (`$ORCA_USER_DATA_PATH`, else `~/.config/orca` on Linux and `~/Library/Application Support/orca` on a Mac), which the CLI does not show. The reporter reads them **read-only** with the `sqlite3` CLI (`-readonly`, `mode=ro`; on a Mac `/usr/bin/sqlite3` when none is on `PATH`; version 3.33 or later, for `-json`) and never writes to Orca. It waits up to 2 s for a store Orca is writing to:
  - `bot-items.sqlite`: items set to Needs you (the owner's question) or Waiting (the wait note), on the bot chat that owns them; snoozed items are left out.
  - `orchestration.db`: dispatches (a worker's lead, whether it failed, was stopped or reported, its progress note), the last 10 minutes of `worker_done` and `handoff` mail, and questions of the last day that have no answer yet.
  - `agent-session-domain.db`: sessions held by a usage limit until a reset time, and sessions whose last turn failed or was interrupted.

  Without `sqlite3` or those files, a report simply lacks these fields. A missing store is skipped silently; a locked, broken or differently shaped one leaves its part out whole (never half of it), and the reporter warns once and sends the rest. A store whose shape changes in a new Orca makes that part empty, never wrong text in public: every public value derived from them is one of the fixed codes above, and a code the server does not know is dropped.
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
      lead?: string;             // the name of the bot that dispatched this worker
      activity?: Activity;       // derived from its current tool on the reporting machine
      stuck?: StuckCode;
      wait?: { owner?: boolean; code?: WaitCode; question?: string };  // question: private
      status?: string;           // private: one line, e.g. a worker's progress note
    }[];
  }[];
  peers?: { name: string; bots?: { id: string; name: string; agent?: string }[] }[];  // `orca bot list` clients
  mail?: {                       // the last few minutes of hand-overs; each id becomes an event once
    id: string;                  // Orca's message id (hashed by the server)
    kind: "report" | "handoff";  // report: a worker reported to its lead; handoff: bot to bot
    at: number;
    agent?: string;              // report: the worker's paneKey
    bot?: string;                // the sender's bot name
    toBot?: string;              // the lead (report) or the receiving bot (handoff)
    toAgent?: string;            // report: the lead's paneKey
  }[];
}
```

The new agent fields and `mail` are optional, so a reporter that sends none of them is still a valid version 1 reporter. A code (`activity`, `stuck`, `wait.code`) the server does not know is dropped; `wait.owner` makes the code `owner`.

Leave out archived workspaces and rows that `orca worktree ps` gives for another host (`hostId` other than `local`). Limits: 500 bots, 5000 workspaces, 50 agents per workspace, 1000 mail; names over 120 characters and text over 500 are cut, and `status` to its first line. The reference reporter, `cmd/orion-reporter`, builds exactly this from the CLI (`city.BuildReport`); `orion-reporter --print` shows what it would send.

## Fixtures and replay

For building and screenshot-testing the front end without live data:

```sh
make build
bin/orion --no-open --city-replay synthetic .          # an invented city that keeps changing (seed 1)
bin/orion --no-open --city-replay synthetic:7 .        # another seed: the same seed gives the same story
bin/orion --no-open --city-replay docs/city/fixtures/recording.jsonl .   # plays a recording, then holds its last state
```

`.` is any repo for the map itself; in replay mode the city ignores it. The synthetic city has two machines (`harbour`, a Linux server, and `attic`, a Mac that sleeps for 24 s every 160 s), six bots, six projects, and workers that start, wait, finish, commit, and open and merge PRs, one step every 2 s. A replayed report has its times moved to now, so it reads live.

For a fixed state, serve or mock with [`fixtures/snapshot-public.json`](fixtures/snapshot-public.json) and [`fixtures/snapshot-private.json`](fixtures/snapshot-private.json): the synthetic city after 30 steps on a fixed clock. `go test ./internal/city -run TestSynthetic -update` rewrites all three fixtures; the test fails when they are stale, or when the public one holds any private text. The synthetic city has every state: workers that get stuck, wait on the owner or on CI, review or deploy, report back to their lead, and bots that hand work to each other.

[`fixtures/real-public.jsonl`](fixtures/real-public.jsonl) is **real** data: a few minutes of a live box with a dozen bots, cut down to the public stream (each public `delta`, then the final public `snapshot`, one per line) and made anonymous. Every machine, project and bot name is a stand-in (`machine-1`, `project-3`, `bot-7`), every id and PR number is renumbered, and times start at the synthetic epoch; the states, codes, counts, events and their timing are as they happened. Use it to check the city against real proportions: many idle agents, a few working, several waiting on the owner. `TestRealFixture` runs the public redaction over it and fails if that changes anything or if any string in it is not a stand-in, an id or a code.

To record the live feed for a replay later, add `--city-record FILE`: every input (reports, project list, commits) is appended as a line of JSON. The file holds private data (task text, branches), is created `0600`, and must never be committed. To turn one into the real fixture: `ORION_CITY_REAL_RECORDING=FILE go test ./internal/city -run TestRealFixture -update`, which also fails if any name or text from the recording would survive.

With `make dev`, Vite proxies `/api` to Orion as well as `/ws`, so a dev UI can use the same paths.

## Box setup

The flags and secrets the server takes:

| Flag | Meaning |
|---|---|
| `--city` | Serve the feed. |
| `--city-orca CLI` | Poll this machine's Orca through this CLI (e.g. `orca`) every `--city-poll` (default 5s). Needs the CLI and Orca's runtime reachable from Orion's process. |
| `--city-orca-data DIR` | The folder of Orca's stores that `--city-orca` also reads, read-only, with `sqlite3`. Default: Orca's folder for this OS; `-` to skip. `orion-reporter --orca-data` is the same. |
| `--city-reporter-tokens FILE` | Reporter tokens, as above. Default: the systemd credential `orion-city-reporter-tokens`, else `$ORION_CITY_REPORTER_TOKEN` (one shared token). |
| `--city-password-file FILE` | The login password. Default: the systemd credential `orion-city-password`, else `$ORION_CITY_PASSWORD`. |
| `--city-replay SOURCE` | `synthetic`, `synthetic:SEED` or a recording, instead of live data. |
| `--city-record FILE` | Append every input to FILE. |

A secret file must not be readable by group or others, or Orion refuses to start. The one exception is a file inside systemd's credentials directory (`$CREDENTIALS_DIRECTORY`, after resolving `..` and symlinks): there the directory and the file must each be owned by root or by Orion's own user and give others no access, and the group bits are not checked. systemd leaves `LoadCredential=` files group-readable (often `0440`, in a `0550` directory) and they cannot be chmodded; it may also let the unit's user in through a POSIX ACL, and with an ACL the group bits show the ACL mask rather than the owning group. With `LoadCredential=` systemd hands the service a private copy of a root-owned file, so the secret is never in argv, the environment or the journal. Without a password, only Orion's token opens the private view; without reporter tokens, `POST /api/city/report` refuses everything.

## Privacy rules for changes

- Anything that may hold task text, a prompt, a reply, a branch, a workspace name, a PR title or URL, a commit subject or sha, or a path goes in a `private` object, never on the entity itself.
- `internal/city/redact_test.go` runs every kind of change with marker text in every private input and fails if any public payload carries it. It also lists every string field a public payload can hold: adding one fails the test until it is either moved under `private` or added to that list on purpose.
- Fixtures are synthetic, except `real-public.jsonl`, which is public view only and anonymous (see [Fixtures and replay](#fixtures-and-replay)). Never commit a recording, or a real name of a box's projects, bots or machines.
- A public field that is derived from private text (a wait note, a command) must be one of a fixed set of codes, checked by the server (`Report.Validate`).
