# Orion city: the front end

The city is Orion's main view (`/`). The original star map is at `/stars`, linked quietly from the city's bottom-right corner. Code: `web/src/city/`. Data contract: [feed.md](feed.md). Look: [art-direction.md](art-direction.md).

## Layers

Each layer only reads the one above it, so the look can be replaced without touching the rest.

| Layer | Files | What it does |
| --- | --- | --- |
| Feed | `feed/wire.ts`, `feed/world.ts`, `feed/adapter.ts`, `feed/mock.ts` | `adapter.ts` asks `/api/city/session`, then follows the private or public SSE stream. `World` holds the snapshot plus deltas and derives the city's view (`feed/types.ts`): one figure per bot and per worker agent (a bot's chat agents are the bot), agents on an offline machine read `offline`, private text only in the private view. Without a city feed (Orion run without `--city`) the page shows a demo city in the same wire format, labelled **demo city**. |
| Plan | `plan/layout.ts`, `plan/neighbourhood.ts`, `plan/streets.ts`, `plan/landmarks.ts` | Pure and seeded from project ids: a river along x, one plot per project on the banks (stable across reloads; adding a project moves at most the plots it collides with), one landmark per plot (no repeats until all 15 are used; the tall ship is always moored on the river), crooked street rings, terraces, lamps, and a street graph with embankment roads and bridges. |
| Simulation | `sim/crowd.ts`, `sim/display.ts` | One figure per agent. Working: walks the streets to its project's landmark and gathers there. Idle: wanders its neighbourhood or goes home. Finished: walks home. Waiting on the owner: stops at the next corner and lifts its lantern (waves) until answered. Waiting on anything else: stops at the next corner. Stuck: stands still where it is. Offline: stands dimmed at home, never an error. Each figure carries `display` (`sim/display.ts`): its status colour (amber waiting on the owner, red stuck, else none), gesture, state label and verb (the activity, or why it is stuck or waiting), and `lift` (0..1, eased) for the wave. |
| Look | `look/` | Everything visual, behind `CityLook` (`look/index.ts`): materials, sky, moon, fog banks, ground, river, bridges, houses, landmarks, lamps, figures, smoke, boats, birds, and the event moments. The current look is a **placeholder** built from primitives while the new art direction is written. |
| View | `view/CityView.ts`, `view/camera.ts`, `view/tier.ts`, `view/post.ts`, `view/heightFog.ts` | Renderer, render loop, quality tiers, camera rig (map controls, clamps, attract orbit, fixed shots), clicks, post-processing. |
| UI | `ui/CityApp.svelte`, `ui/LabelCard.svelte`, `ui/StatusLine.svelte`, `ui/HoodMenu.svelte`, `ui/hoods.ts`, `ui/reload.ts` | Title; counts from the feed's totals (working, waiting on you, stuck); offline machines, demo chip, tier, the `/stars` link, the label card. Hovering a lantern, or tabbing to an agent (an off-screen list, the ones that need the owner first), shows one quiet status line: name, state, verb; the private view adds the task (or the owner's question). The neighbourhood menu (below). Reloads the page after a redeploy (below). |

### Events

| Feed event | Moment |
| --- | --- |
| `agent.started` | a lamp flares where the worker sets off; it walks to the landmark |
| `agent.finished` | a puff of its lantern colour at the landmark; it walks home |
| `agent.waiting` | a pulse; it stops at the next corner. On the owner (`needsOwner`) it is amber and lifts its lantern until answered; on anything else it just waits |
| `agent.stuck` | it stands still, red |
| `agent.reported` | the worker walks to its lead bot's home (`Crowd.report`) |
| `bot.handoff` | a courier in the sender's colour walks from one bot to the other and is gone on arrival (`Crowd.handoff`, at most 6 at once; not pickable) |
| `version` | no moment: the page reloads at a quiet moment (below) |
| `commit` | sparks rise from a chimney; the foundry door flares |
| `pr.opened` | a paper lantern lifts from a house and hovers; windows brighten |
| `pr.closed` | a red lantern sinks over the landmark |
| `pr.merged`, `merge` | a burst of light over the landmark, windows brighten, the lighthouse sweeps, the ship unfurls |
| `machine.offline` / `online` | its figures dim or return |

A neighbourhood's lit-window share follows how many agents work in it.

A bot's figure speaks for its chats: a chat waiting on the owner, stuck or working shows on the bot; a worker's wait or stuck shows only on the worker.

### The neighbourhood menu

**neighbourhoods**, among the bottom-right controls (or <kbd>N</kbd> or <kbd>/</kbd>), lists every project's neighbourhood alphabetically (`ui/hoods.ts`), each with its live agent count and a dot when an agent there waits on the owner (amber) or is stuck (red). From eight neighbourhoods up a filter box shows: names that start with what is typed first, then a word inside that does, then anywhere. Arrows, Home, End and the page keys move, <kbd>Enter</kbd> or a click picks, <kbd>Escape</kbd> closes and gives the keys back to the city. On a touch screen the rows are 44 px and the filter is not focused on open, so no keyboard covers the list. It shows names and counts only, never a task or a branch, in either view, and rows come and go with the projects.

Picking one flies the camera there (`view/flight.ts`): the orbit point on the landmark, the camera far enough out for the plot (further on a screen held upright), turned as near the visitor's heading as the staging allows. The move is a smootherstep in time, like the ride's glide, with a small lift on a long hop, so it starts and stops with no jolt at any frame rate; every pose stays inside the camera's hard limits and it ends inside the visitor's. Any input (a key, the wheel, a press on the city) stops it where it is; reduced motion cuts straight there. The attract ride waits its 30 s from the arrival.

The pick names the neighbourhood in the URL, `#n=<name>` (an id works too), replacing the history entry rather than adding one. A link with that hash opens the city there; a hash change while open flies there.

### Reloading after a deploy

Orion redeploys on each merge. The page keeps the version of the first snapshot it gets (`CitySnapshot.version`, kept by `World` from snapshots, deltas and `version` events). When another one shows up, `VersionWatch` (`ui/reload.ts`) reloads the page once the tab is hidden or nothing on the page has had input for two minutes (the attract camera is orbiting by then), and never while the login form or the neighbourhood menu is open or a text field has focus. The login session is an HttpOnly cookie and the URL stays the same, so it survives the reload. The demo city never reloads.

### What the look reads

`Figure` (`sim/crowd.ts`): `agent` (with `state`, `stuck`, `needsOwner`, `waitCode`, `activity`), `display` (`key`, `tone`, `colour`, `label`, `verb`, `gesture`), `lift`, `courier`, plus position, heading, mode, glow and presence. Still to draw with them:

- the amber mark and the lantern lift (`f.lift`) only for `display.key === "owner"`; a wait on someone else (`display.key === "waiting"`) gets a quieter mark, not amber;
- the wave itself: an arm or pole raise driven by `f.lift`;
- a stuck figure (`state === "stuck"`) in red, standing, with no walk cycle;
- the hand-off courier (`f.courier`): a smaller figure, or one carrying a letter;
- optional: the activity verb as a pose or prop (reading a book, a hammer for editing) from `f.agent.activity`.

### Swapping the look

Implement `CityLook.build(layout, options)` returning a `CityScene` (update, setActivity, moment, lanternOf, landmarkTop) and pass it as `look` to `CityView`. Single pieces can be replaced in place: a landmark builder in `look/landmarks.ts` returns the same `Landmark` handles (top, smoke stacks, lights, `update`, `react`) whatever it is built from, so a modelled clock tower can replace the primitive one alone.

## Quality tiers

| Tier | Starts when | Renders |
| --- | --- | --- |
| high | a real GPU | PBR, moon shadows (4096 map), image-based light, height fog, bloom, ambient occlusion (GTAO), depth of field, up to 2× pixel ratio |
| mid | stepped down from high | same scene, no shadows, bloom only, up to 1.5× pixel ratio |
| low | software WebGL (`render/gpu.ts`), a touch-only device, or the first visit | no shadows or post-processing, 0.55× resolution, at most 10 frames a second, static fog banks, no lantern trails or real lamp lights |

`QualityGovernor` (`view/tier.ts`) watches frame times: when the median of 90 frames (or of 3 s of frames, when they are that slow) is over 1.25× the tier's budget it steps down, and after a long calm stretch under half the budget it tries one step up, never back into a tier it left for being slow. `?tier=high|mid|low` forces a tier and turns the governor off. The current tier is shown, small, next to the star-map link. A touch-only device (a phone, or a tablet without a trackpad or mouse: `(pointer: coarse)` and no `(any-pointer: fine)`) stays on low, as software WebGL does.

## Who can open it, and phones

The page and its files need no token, only Orion's Host check, so a phone on the tailnet opens the public city; the star map and its data still need Orion's token, and the star-map link shows only where it will open (see [feed.md, The page and who can open it](feed.md#the-page-and-who-can-open-it)). On a narrow or touch screen the title wraps, the text is at least 13 px, the controls are finger-sized, and the login field is 16 px so iOS does not zoom the page on focus. One finger drags the city; two pinch to zoom and twist to turn; a tap on a lantern or a neighbourhood goes there.

## Budgets

| Budget | Target | Now |
| --- | --- | --- |
| Initial download (gzip): HTML, entry, Svelte, city chunk with three.js | ≤ 250 KB | ≈ 190 KB (entry 1.4 KB + Svelte 15.7 KB + city 170 KB) |
| Post-processing chunk | loaded after the first frame, only for mid and high | 13 KB |
| Shipped model and texture files | ≤ 5 MB (assets.md) | 0: everything is generated at load |
| Time to first frame, laptop GPU | ≤ 1 s after the page script runs | see measured numbers below |
| Frame time, high and mid | 16.7 ms (60 fps) with ~20 neighbourhoods and ~150 figures | governed |
| Frame time, low | ≤ 90 ms render cost per frame, at most 10 fps | see below |

Measured on this repo's CI-like box (no GPU: Chromium on SwiftShader, 1440×900, Vite dev server, so first-frame times include Vite's on-demand transforms): first frame 1.8 s in low, 1.1 s in mid; low renders a frame in about 167 ms at 0.75× resolution, which is why low now draws at 0.55×. Mid and high take 1.6 s and 4.4 s a frame there, which the governor steps down from within a few seconds. Laptop-GPU numbers still need measuring on real hardware.

The first frame never waits for data that isn't needed to draw: the scene is built from the first snapshot, drawn, and only then is the post-processing chunk fetched.

## Screenshots

`pnpm -C web city:shots` renders the still demo city in three fixed shots (overview, river, neighbourhood) into [screens/](screens/), via Vite and headless Chromium. `-- --url 'http://127.0.0.1:PORT/?t=TOKEN'` shoots a running Orion's live feed instead (for example `bin/orion --no-open --city-replay synthetic .`), `-- --tier low` the fallback tier. Headless Chromium here renders with SwiftShader, so a high-tier shot takes seconds: that is the software path, not the city's frame rate.

Useful query parameters: `?demo` (the demo city even when a feed exists), `?still` (freeze it), `?seed=N` (another demo city), `?view=private` (the demo's private view), `?tier=`, `?shot=overview|river|neighbourhood`.

## Not done yet

- The look is a placeholder until the new art direction lands.
- No login form: the private view opens with Orion's token cookie (a tokenised link), or a session from `POST /api/city/login`.
