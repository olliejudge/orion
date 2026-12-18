# Orion city: art direction

A one-page direction for replacing Orion's main view with a real-time three.js city. Design only: nothing here is app code. Sources are in [references.md](references.md), shippable assets in [assets.md](assets.md).

## The idea

A misty, moonlit, *misremembered* London: the city as someone would describe it years after a childhood visit. Gaslight, river fog, crowded rooftops, a wide slow river. Nothing is quite plumb, landmarks are slightly too large, and a few things are simply wrong (a tall ship moored by a bridge, a lighthouse mid-river). Each project is a neighbourhood. Every bot and its workers are small lantern-carrying figures walking between buildings.

The look is original: flat-shaded low-poly silhouettes, one enormous low moon, two light colours only (cold moon, warm gas), and one "wrong" colour (sea-glass green) reserved for anything uncanny or agent-related. No characters, ships or designs are taken from any film, game or book.

## Style frames

Rendered from a throwaway scene ([frames/style-frame.html](frames/style-frame.html), primitives only, no assets, no post-processing). They set mood and palette; they are not a target for geometry quality.

| Overview (idle / attract shot) | River level | Neighbourhood (working view) |
| --- | --- | --- |
| ![Overview](frames/01-overview.png) | ![River](frames/02-river.png) | ![Neighbourhood](frames/03-neighbourhood.png) |

## Palette

| Role | Hex | Use |
| --- | --- | --- |
| Night sky, top | `#070B1C` | Zenith, UI background behind the canvas |
| Night sky, mid | `#16284A` | Sky gradient, deep shadow tint |
| Fog / horizon | `#2B4A5E` | Fog colour. Sky at the horizon must equal this |
| Horizon haze | `#6F9A94` | Thin green band at the horizon, moon halo |
| Moon disc | `#F4EECB` | Moon, clock faces |
| Moonlight | `#9DB9EE` | Key light, roof rims, water glitter |
| Slate roofs | `#161C2B` `#1B2434` `#231D2C` | All roofs: darker than walls |
| Soot brick | `#2B2433` `#3A2E3A` `#413845` `#4A3A3A` | Walls, warm-leaning |
| Wet stone | `#3A4658` `#4A5870` | Embankments, bridges, civic buildings |
| Ground | `#121824` (streets `#232D40`) | Kept dark so light pools read |
| River | `#163A50` | Water base |
| Gaslight | `#FF9A3A` | Street lamps, lamp pools on the ground |
| Window glow | `#FFA733` | Lit windows (about 40% lit) |
| Furnace | `#FF6A2A` | Foundries, forges, build activity |
| Sea-glass | `#7FE6C4` | The uncanny colour: mastheads, observatory, about 1 window in 12 |
| Agent lanterns | `#7FE6C4` `#FF8FB0` `#FFD76B` `#9FB8FF` `#C79BFF` | One colour per bot; its workers share it |

Rule of thumb: about 85% of the frame is cold and dark, 12% warm light, 3% sea-glass. Saturated colour appears only as light, never as paint.

## Lighting

- **Moon:** one directional light (`#9DB9EE`) placed behind the city relative to the default camera, so buildings are rim-lit silhouettes and cast long shadows toward the viewer. The moon disc itself is a huge billboard sitting low on the horizon; its position is art-directed and need not match the light's elevation.
- **Fill:** a hemisphere light (sky `#5B78B0`, ground `#0A0D18`) so shadowed faces stay blue rather than black.
- **Gas lamps:** not real lights. Each is an emissive lantern, an additive glow sprite, and an additive disc on the ground. Only the nearest 8 to 12 lamps get an actual point light. Lamps flicker with per-lamp noise of a few percent, plus an occasional gutter.
- **Windows:** instanced emissive quads. Lit state is data: a building's lit-window ratio tracks recent activity in that part of the project.
- **Bloom:** a light selective bloom on emissives only. The frames above use sprites instead and already read well, so bloom is a nicety and belongs in the high tier.

## Fog and atmosphere

Three cheap layers, no volumetrics by default:

1. **Distance fog:** exponential fog in `#2B4A5E`. The sky gradient meets exactly this colour at the horizon, otherwise the ground reads as a slab.
2. **Height fog:** a shader term that thickens fog below roof level, so streets dissolve and rooftops float. This is what makes the city feel like a diorama in a bank of mist.
3. **Fog banks:** 30 to 50 large soft billboards drifting slowly along the river and between neighbourhoods.

Optional high tier: volumetric light for the lighthouse beam and the moon. Orion already has to behave when WebGL runs in software, so the city needs a low tier from day one: no shadows, no post-processing, static fog banks, render on change.

## Camera

- Perspective with a narrow field of view (30 to 36 degrees) for a miniature, model-railway feel. Map-style controls: drag to pan, wheel to zoom, right-drag to orbit.
- **Default working view:** pitch about 35 degrees, looking north-west across the river, framed on the most active neighbourhood.
- **Zoom range:** from the whole city (every neighbourhood in frame) down to street level, where a figure is about 40 px tall and its label is readable. Pitch eases from about 55 degrees when far out to about 12 degrees when close in, so zooming in lowers you into the streets.
- **Idle / attract shot:** after a minute without input, a slow orbit at low pitch with the moon in frame (frame 1). This is the showpiece view for a wall screen.
- Clamps: never below ground, never inside a building, never facing away from the moon by more than 90 degrees, so the rim lighting always holds.

## Composing a neighbourhood

Deterministic from the project's name (seeded), so a project always looks the same.

1. **Plot:** each project gets a plot on one of the two banks. Plot radius grows with project size (roughly the square root of file count). Related projects sit next to each other; bridges join related neighbourhoods across the river.
2. **Landmark:** one landmark building at the centre, chosen by project type (table below). It is the tallest thing in the plot and has a unique silhouette and its own light.
3. **Streets:** two or three crooked rings around the landmark plus a few radial lanes, one leading to the embankment. Streets are slightly too narrow.
4. **Filler:** tall narrow houses on the rings, facing the landmark: 3 to 9 units high, steep roofs, chimneys, the odd jettied upper storey. Each leans by up to 2 degrees. Top-level directories map to blocks of filler; worktrees map to scaffolded or half-built houses.
5. **Props:** lamps at junctions, barrels and crates near the river, washing lines, a market stall or two.
6. **Edge:** plots do not touch. The gaps are fog, which hides the absence of a continuous street grid and keeps the draw count down.

Filler houses, windows, lamps and figures are all instanced.

## Landmark archetypes

| Landmark | Project type | Distinguishing light or motion |
| --- | --- | --- |
| Clock tower | Schedulers, cron, orchestration | Lit faces show real time; chimes on the hour |
| Tall ship moored on the river | Games, anything that ships to players | Sea-glass masthead light; sails unfurl on release |
| Lighthouse | Monitoring, alerting, status | Sweeping beam; turns red on incident |
| Observatory | Analytics, data, research | Dome slit glows sea-glass; telescope tracks the moon |
| Foundry | Build systems, CI, compilers | Furnace door flares during builds; two smoking stacks |
| Gasworks | Infrastructure, platform, hosting | Gasholder rises and falls with load |
| Crooked bookshop | Docs, content, knowledge bases | Large lit bay window; each storey overhangs more |
| Printing house | Publishing, websites, marketing | Paper bundles leave by cart on deploy |
| Telegraph office | APIs, messaging, integrations | Wires to other neighbourhoods pulse on calls |
| Bank / counting house | Billing, payments, finance | Columns, vault-door glow |
| Clockmaker's workshop | Libraries, SDKs, tooling | Many small lit windows, turning shop sign |
| Lamplighters' guildhall | The agent platform itself | Where bots idle; lanterns hang outside |
| Customs house and docks | Data pipelines, import/export | Cranes, barges arriving and leaving |
| Glasshouse / botanical garden | Experiments, prototypes | Glows green from inside |
| Theatre | Front-ends, apps, demos | Marquee bulbs chase when users are online |

Fifteen are listed so that twelve can be picked. Unknown project types get a tall, lit but otherwise ordinary townhouse. No two neighbourhoods share a landmark until all have been used.

## Agents

- **Look:** a figure is a coat, a head and a hat, about 1.7 times true scale so it reads from the overview. It carries a lantern in its bot's colour, with a small pool of that colour on the ground. A bot (coordinator) has a brighter lantern and a taller hat; its workers are smaller and follow it. Nobody has a face.
- **Idle:** stands under a lamp or outside the guildhall, lantern dimmed, small sway.
- **Walking:** follows streets and bridges between buildings; the lantern bobs and leaves a short fading trail, so routes are visible from far out.
- **Working:** goes inside. The figure disappears and a window on that building takes its lantern colour and pulses gently. Many workers in one building means many coloured windows.
- **Dispatch:** when a bot starts workers, they leave the guildhall together and split at junctions.
- **Blocked / waiting:** stops in the street, lantern blinks slowly; a small sea-glass question mark hangs above.

Events as visual moments:

| Event | Moment |
| --- | --- |
| Commit | A spark rises from the building's chimney |
| PR opened | A paper lantern lifts from the building and hovers above it |
| Review requested | A second figure walks over and stands beneath the lantern |
| Checks running | The foundry door flares; the hovering lantern flickers |
| Checks failed | The lantern turns furnace-red and sinks to roof height |
| Merge | The lantern drifts to the landmark, bursts into a ring of light, and the neighbourhood's windows brighten for a few seconds |
| Release | The ship's sails drop and a bell rings; a barge leaves downriver |
| Incident | The lighthouse beam turns red and sweeps that neighbourhood |

## Ambient motion

Always something moving, never fast:

- **River:** barges and rowing boats with a single lamp each, drifting downstream; moon glitter shimmers on the water.
- **Smoke:** every chimney breathes a little; foundry and gasworks stacks more. Smoke leans with one shared wind direction.
- **Birds:** a skein crosses the moon every minute or so; pigeons scatter from a roof when a figure arrives.
- **Lamps:** flicker; a lamplighter figure walks a slow circuit.
- **Fog banks:** drift with the wind, thicker along the river.
- **Clock:** hands move; faces brighten on the hour.
- **Sky:** stars twinkle faintly, the moon creeps along the horizon across a real day, and around dawn (local time) the haze band warms slightly without it ever becoming day.

## Five recommendations

1. **Build landmarks procedurally or by kitbashing, and use kits only for filler and props.** No free kit contains a gasholder, observatory or crooked bookshop, and the landmarks are where the original look lives.
2. **Unify everything with one material treatment.** Kits from different authors clash; recolour all of them to the palette above with flat shading, and let fog and rim light do the rest.
3. **Fake the lights.** Sprites, ground discs and instanced emissive windows carry the whole mood in the frames above with no bloom and almost no real lights. Spend the budget on fog instead.
4. **Lock the sky to the fog colour and keep the moon behind the city.** These two rules are what make the scene read as moonlit mist rather than a dark map.
5. **Design the low tier first.** The service runs in places where WebGL is software-rendered; the city should look right with no shadows or post-processing, and get richer from there.
