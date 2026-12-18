# Orion city: the front end

The city is Orion's main view (`/`). The original star map is at `/stars`, linked quietly from the city's bottom-right corner. Code: `web/src/city/`. Data contract: [feed.md](feed.md). Look: [art-direction.md](art-direction.md).

## Layers

Each layer only reads the one above it, so the look can be replaced without touching the rest.

| Layer | Files | What it does |
| --- | --- | --- |
| Feed | `feed/wire.ts`, `feed/world.ts`, `feed/adapter.ts`, `feed/mock.ts` | `adapter.ts` asks `/api/city/session`, then follows the private or public SSE stream. `World` holds the snapshot plus deltas and derives the city's view (`feed/types.ts`): one figure per bot and per worker agent (a bot's chat agents are the bot), agents on an offline machine read `offline`, private text only in the private view. Without a city feed (Orion run without `--city`) the page shows a demo city in the same wire format, labelled **demo city**. |
| Plan | `plan/layout.ts`, `plan/neighbourhood.ts`, `plan/streets.ts`, `plan/landmarks.ts` | Pure and seeded from project ids: a river along x, one plot per project on the banks (stable across reloads; adding a project moves at most the plots it collides with), one landmark per plot (no repeats until all 15 are used; the tall ship is always moored on the river), crooked street rings, terraces, lamps, and a street graph with embankment roads and bridges. |
| Simulation | `sim/crowd.ts` | One figure per agent. Working: walks the streets to its project's landmark and gathers there. Idle: wanders its neighbourhood or goes home. Finished: walks home. Waiting: stops at the next corner, lantern blinking, a sea-glass `?` above. Offline: stands dimmed at home, never an error. |
| Look | `look/` | Everything visual, behind `CityLook` (`look/index.ts`): materials, sky, moon, fog banks, ground, river, bridges, houses, landmarks, lamps, figures, smoke, boats, birds, and the event moments. The current look is a **placeholder** built from primitives while the new art direction is written. |
| View | `view/CityView.ts`, `view/camera.ts`, `view/tier.ts`, `view/post.ts`, `view/heightFog.ts` | Renderer, render loop, quality tiers, camera rig (map controls, clamps, attract orbit, fixed shots), clicks, post-processing. |
| UI | `ui/CityApp.svelte`, `ui/LabelCard.svelte` | Title, counts, offline machines, demo chip, tier, the `/stars` link, the label card. |

### Events

| Feed event | Moment |
| --- | --- |
| `agent.started` | a lamp flares where the worker sets off; it walks to the landmark |
| `agent.finished` | a puff of its lantern colour at the landmark; it walks home |
| `agent.waiting` | sea-glass pulse; it stops with a blinking lantern and a `?` |
| `commit` | sparks rise from a chimney; the foundry door flares |
| `pr.opened` | a paper lantern lifts from a house and hovers; windows brighten |
| `pr.closed` | a red lantern sinks over the landmark |
| `pr.merged`, `merge` | a burst of light over the landmark, windows brighten, the lighthouse sweeps, the ship unfurls |
| `machine.offline` / `online` | its figures dim or return |

A neighbourhood's lit-window share follows how many agents work in it.

### Swapping the look

Implement `CityLook.build(layout, options)` returning a `CityScene` (update, setActivity, moment, lanternOf, landmarkTop) and pass it as `look` to `CityView`. Single pieces can be replaced in place: a landmark builder in `look/landmarks.ts` returns the same `Landmark` handles (top, smoke stacks, lights, `update`, `react`) whatever it is built from, so a modelled clock tower can replace the primitive one alone.

## Quality tiers

| Tier | Starts when | Renders |
| --- | --- | --- |
| high | a real GPU | PBR, moon shadows (4096 map), image-based light, height fog, bloom, ambient occlusion (GTAO), depth of field, up to 2× pixel ratio |
| mid | stepped down from high | same scene, no shadows, bloom only, up to 1.5× pixel ratio |
| low | software WebGL (`render/gpu.ts`) | no shadows or post-processing, 0.55× resolution, at most 10 frames a second, static fog banks, no lantern trails or real lamp lights |

`QualityGovernor` (`view/tier.ts`) watches frame times: when the median of 90 frames (or of 3 s of frames, when they are that slow) is over 1.25× the tier's budget it steps down, and after a long calm stretch under half the budget it tries one step up, never back into a tier it left for being slow. `?tier=high|mid|low` forces a tier and turns the governor off. The current tier is shown, small, next to the star-map link.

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
- The page itself still needs Orion's token, like the star map; only the feed's public routes are open. Serving the city page publicly is a server decision left open.
