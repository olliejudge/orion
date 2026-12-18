# City figures

The agents in the city are lamplighters: tall, thin, slightly crooked
silhouettes in Victorian and Edwardian London street dress, each with its own
light. The code is in `web/src/city/look/figures/`. Renders are in
`docs/city/figures/`. The reference study is kept outside the repo, because
the images are other people's work.

## Lead and worker

- **A lead (bot)** is about 1.25× a worker's height. It wears a tall hat and
  carries a pole with the lantern hung from its hook. The hat and pole together
  hint at the agent type:
  - Claude: a tall topper with a hook pole.
  - Codex: a crooked stovepipe with a staff lantern.
  - Any other type: a flared beaver with a gibbet pole, or one of the first
    two, chosen by hash.

  The coat is a frock with tails, a caped greatcoat or a long flared coat. A
  cane is added by seed.
- **A worker** is shorter and holds a hand lantern out in front. Its hat is
  drawn about 1.3× life size so that it reads at a few dozen pixels:
  - mostly bowlers and flat caps;
  - sometimes a deerstalker or a low crooked topper;
  - rarely a constable's helmet or a postman's peaked cap (a postman always
    has a satchel).

  Each project has a favourite hat, so its neighbourhood leans one way and no
  two neighbourhoods look cloned. Coats are short, long or caped. In the hand
  is nothing, a furled umbrella, a cane or a newspaper; the umbrella opens in
  the snow. At the neck is a scarf, a high collar or a satchel.
- **A courier** (`f.courier`) is small and carries a satchel and a letter.

Lanterns are warm gaslight. Each bot's glass adds only a faint,
low-saturation tint of its hue (`lanternColor` in `layer.ts`), like
coloured glass in an old lantern. The light at a figure's feet is a small
warm spill, never a coloured pool. Light carries meaning only through state:

- amber when waiting on Ollie;
- dim red when stuck;
- cool and pale when finished.

The only thing that floats is the small amber mark for "waiting on Ollie".

All of this is silhouette: flat Lambert, a few tones per figure, no faces. The
dress choice is in `dress.ts`, and `FigureOptions.dress` can override it, as
the gallery does.

## States and poses

`actionOf(f)` in `pose.ts` reads the Figure interface in
`docs/city/frontend.md` ("What the look reads"):

| action    | when                                    | pose                                              |
|-----------|-----------------------------------------|---------------------------------------------------|
| walk      | moving                                  | stride; lantern swings                            |
| idle      | standing                                | breathing sway, small quirks per id               |
| work      | `display` is an activity verb           | reading, editing, running, testing, reviewing, talking, thinking: one short pose each |
| owner     | waiting on Ollie (`display` = `owner`)  | lantern lifted high (or a wave), driven by `f.lift`; the lantern turns amber and pulses slowly; one small amber mark overhead |
| wait      | any other wait key                      | still, head down; lantern dimmed                  |
| stuck     | `display` stuck or `agent.stuck`        | slumped and still, no walk cycle; a dim red lantern |
| finished  | done                                    | at ease; a cool, pale, dimmer lantern             |
| report    | a worker walking home                   | walk, carrying a letter                           |
| courier   | courier walking / standing              | brisk walk / handing the letter over              |

Poses are procedural. Each is twelve floats per instance, which the vertex
shader applies through a small bone hierarchy (body, head, legs, arms, skirt,
lantern, pole). They step on twos (12 a second), like stop-motion, and blend
over 0.35 s when the action changes. There is no skinned rig.

## Cost

- One instanced mesh per (kind, hat), so 9 bodies. Only bodies with figures
  in view are drawn; a frame usually has 2 to 9 draw calls for every figure.
  There is one more for the owner marks (a `Points` sprite). Glows, pools and
  spots reuse the nocturne sprites.
- Full detail is at most 460 triangles per figure; low detail is at most 380.
  Unworn options collapse to a point. Figures under 40 px tall on screen use
  the low kit. The low tier uses it for every figure.
- `figures.test.ts` fills every slot (demo agents + 32) around each shot and
  checks the tier budgets in `view/tier.ts`. Mid tier on the river shot is
  the tightest, at 597k of 600k triangles.
- There are no textures or assets to load: everything is built at start-up
  from code.

## Integration

The branch already makes the swap (commit `feat: draw the city's agents with
the new figures`). In `look/nocturne/index.ts`:

```ts
import { buildFigures } from "../figures";            // was "./figures"
const figures = buildFigures(opts.capacity, { detail: opts.tier === "low" ? "low" : "full", trails: opts.rich });
```

`FigureLayer` has the same shape as before. `look/figures/layer.ts` imports
the following from `../nocturne`, so keep these paths in step if they move:

- `Glows`, `Pools` and `Spots` from `sprites`;
- `botColor`, `MAX_SPOTS` and `P` from `style`.

After the swap, `look/nocturne/figures.ts` can be deleted.

Follow-ups:

- `figures.setSnow?.(on)` opens the umbrellas; call it where the snow theme
  is switched on.
- `dress.ts` reads `agentType` from the agent duck-typed. Carrying it into
  `CityAgent` in `feed/world.ts` makes the lead's hat follow the agent type.
  Until then every lead falls back to a hash.

## Seeing them

- `pnpm -C web dev`, then `/figures.html` shows the gallery:
  - `?sheet=states|activities|costumes|crowd`
  - `?snow`
  - `?still&t=1.2`
- `pnpm -C web figures:shots` writes `docs/city/figures/01..05`.
- `pnpm -C web city:shots -- --only 07` writes the crowd shot in the city.
  The demo city spreads its agents thinly, so the gallery's crowd sheet
  (`05-crowd.png`) is the better crowd showcase.
