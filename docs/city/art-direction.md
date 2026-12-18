# Orion city: art direction, round 2

Design only: nothing here is app code. Round 1 was judged too weak and blocky, and it was right: flat boxes under a white disc. This round starts from gathered references, picks a named look, and sets a quality bar, a rendering plan and a load budget for it.

Links for every reference are in [references.md](references.md). Shippable assets are in [assets.md](assets.md). The reference images themselves (about 270, most of them copyrighted) are kept outside this repo on purpose.

## The look, in one sentence

**A Grimshaw nocturne cut out of paper:** a moonlit, misremembered river city drawn as flat, layered silhouettes in a three-colour palette, where the only things allowed to shine are gaslight, lit windows, the moon and their long reflections in wet stone and water.

Each of the five named influences has a specific job, and the job is what we take, not the designs:

| Influence | What we take from it |
| --- | --- |
| John Atkinson Grimshaw | The light. A green-gold sky, a small bright moon in haze, wet streets that mirror shop windows as vertical gold streaks, bare trees and masts as black tracery |
| *Dredge* | The 3D language. Faceted, flat-shaded forms in two or three tones, flat cloud shapes, water with hard-edged highlights, heavy coloured fog, warm lamps as the only detail |
| *Alto's Adventure / Odyssey* | The depth. Layers of silhouette that get lighter and closer to the sky colour with distance, a big sun or moon, tiny lights, almost no texture |
| Olly Moss | The discipline. Three or four colours per image, shape before detail, print grain, and one visual idea per frame. *Firewatch* shows his posters surviving the move into real-time 3D |
| Chuck Jones backgrounds (Maurice Noble's layouts) | The crookedness. Nothing plumb, perspective pushed, architecture reduced to bold wedges, staging by pools of light rather than by drawing everything |

"Misremembered" is now a rule rather than a mood: every building is sheared a few degrees, chimneys are too tall, the clock is too big for its tower, and a tall ship sits where no ship would fit.

## Style frames

Rendered from a throwaway three.js scene ([frames/style-frame.html](frames/style-frame.html)). The ships and street lamps are real CC0 models from Poly Haven, restyled to flat silhouettes; the wet cobbles use a CC0 Poly Haven texture; houses, landmarks and trees are generated in code. Frames 1 to 3 use the high tier (planar reflections, shadows, bloom, grade, grain). Frame 4 is the same overview with all of that switched off.

| 1. Overview (idle / attract shot) | 2. River level |
| --- | --- |
| ![Overview](frames/01-overview.png) | ![River](frames/02-river.png) |

| 3. Neighbourhood (working view) | 4. Overview, low tier: no post-processing, no reflections, no shadows |
| --- | --- |
| ![Neighbourhood](frames/03-neighbourhood.png) | ![Overview, low tier](frames/04-overview-low-tier.png) |

What the frames prove: the look reads from silhouette, sky and fog alone (frame 4), and reflections and bloom then add richness rather than carry the image. What they do not reach yet, and the build must: the figures are crude, the neighbourhood view is too dark to read agents at a glance, barges are boxes, and the clock tower sits too close to a real one. See "Landmarks" and "Agents".

## Hero references: the quality bar

Match these in finish. Do not copy any of their designs.

1. **Grimshaw: [*Boar Lane, Leeds*](https://commons.wikimedia.org/wiki/File:John_Atkinson_Grimshaw_-_Boar_Lane,_Leeds.jpg), [*A Moonlit Lane*](https://commons.wikimedia.org/wiki/File:John_Atkinson_Grimshaw_-_A_moonlit_lane.jpg) and [*Nightfall down the Thames*](https://commons.wikimedia.org/wiki/File:John_Atkinson_Grimshaw_(1836-1893)_-_Nightfall_down_the_Thames_-_LEEAG.PA.1897.0059_-_Leeds_Art_Gallery.jpg).** The palette, the wet-street reflections, and masts against a luminous sky. Public domain, so these can be sampled directly for colour.
2. **[*Dredge*](https://store.steampowered.com/app/1562430/)** (Black Salt Games). The closest existing game to the target: low-poly, fog, lamps, a boat. Note how little geometry it uses and how much the sky does.
3. **[*The Alto Collection*](https://store.steampowered.com/app/2837600/)** (Team Alto). Depth from five flat layers and one gradient.
4. **Olly Moss: [portfolio](https://ollymoss.com/) and the [*Firewatch* key art](https://blog.camposanto.com/post/138965082204/firewatch-launch-wallpaper-when-we-launched)**, with [*Firewatch*](https://store.steampowered.com/app/383870/) itself as proof of the translation to 3D.
5. **Maurice Noble's layouts for Chuck Jones, e.g. [*What's Opera, Doc?*](https://animationbackgrounds.blogspot.com/2008/05/whats-opera-doc-warner-brothers.html)** Skewed architecture and spotlight staging.
6. **[*Tiny Glade*](https://store.steampowered.com/app/2198150/)** (Pounce Light). The bar for a small-team diorama: soft light, tilt-shift, nothing blocky, night scenes lit by a few windows.
7. **[Bruno Simon's portfolio](https://bruno-simon.com/)**. The bar for a web-native showpiece: a toy world that loads fast and feels finished in every interaction.
8. **[The Sleepers (Codrops)](https://tympanus.net/codrops/2026/07/10/the-sleepers-creating-an-atmospheric-webgl-experience-with-lightweight-techniques/)**. A three.js night city whose atmosphere comes from cheap tricks, not heavy passes. Closest to our constraints.
9. **[*Anno 1800*](https://store.steampowered.com/app/916440/) and [*Frostpunk*](https://store.steampowered.com/app/323190/) at night.** How a dense period city reads from above: warm points on a cold field, light pooling in streets.
10. **[A moody Victorian city from modular pieces (80 Level)](https://80.lv/articles/creating-a-moody-victorian-city-with-modular-pieces/)**. Fog placement and where warm light goes in a lamp-lit street.

## What makes a scene look expensive

Taken from the references above and from a sweep of AI-built three.js cities and agent visualisers (links in [references.md](references.md)). The best ones share these; the weak ones miss most of them.

- **A decided palette.** Three or four colours, one of them reserved for light. Cheap-looking scenes use default material colours and a blue sky.
- **Sky, fog and horizon are one colour system.** The fog colour in any direction is the sky colour in that direction. This single rule removes the "model on a plane" look.
- **Light has a hierarchy.** One key (the moon, behind the city), one fill, and many small emissive points. Scenes that light everything evenly look flat however much geometry they have.
- **Silhouette detail, not surface detail.** Chimney pots, masts, bare branches, lamp brackets, finials. A flat-coloured shape with a rich outline beats a textured box.
- **Something glows and something reflects.** Bloom on emissives and a reflective ground or water plane are the two effects that most reliably read as "high-end".
- **Imperfection.** Lean, shear, uneven spacing, varied heights. Grids and right angles are what make procedural cities look generated.
- **Small constant motion.** Smoke, flicker, water, a few walkers. Never fast.
- **A finishing pass.** Tone mapping, a slight grade, vignette and grain. Skipping this is the most common reason an otherwise good scene looks raw.

## Palette

| Role | Hex | Use |
| --- | --- | --- |
| Sky, zenith | `#07131C` | Top of the sky, UI background behind the canvas |
| Sky, mid | `#173A3C` | Sky gradient, cloud shadow |
| Haze, away from the moon | `#2F5A58` | Fog and horizon on the cool side |
| Haze, toward the moon | `#B9B56A` | Fog and horizon under the moon: the Grimshaw green-gold |
| Moon and halo | `#FFF7D6` / `#F1E3A0` | Moon disc, halo, glitter on water |
| Walls | `#1B222B` `#232831` `#2B262C` `#30282A` `#352B28` | Near-black, alternating cool and warm so terraces do not merge |
| Roofs | `#1B2931` `#22323A` `#263338` | Slightly lighter and bluer than walls: slate catches the sky |
| Stone and trim | `#3A4648` `#4A5552` | Quays, sills, cornices, the tower |
| Iron, trees, rigging | `#0B0E11` | Pure silhouette |
| Gaslight | `#FFAE45` | Street lamps and their pools |
| Windows | `#FFB347` `#FF9D3C` `#FFC867` `#FFD98A` | Lit windows; shopfronts are brighter |
| Sea-glass | `#7FE6C4` | The uncanny colour: mastheads, the tower lantern, about 1 window in 20 |
| Agent lanterns | `#7FE6C4` `#FF8FB0` `#FFD76B` `#9FB8FF` `#C79BFF` | One per bot; its workers share it |

Budget per frame: about 80% dark teal and near-black, 12% green-gold haze, 8% warm light. Saturated colour appears only as light.

## Rendering plan

The city must load fast and must not need strong hardware. So the look is built from things that cost nothing at run time, and the expensive effects are extras for machines that can afford them. Quality is chosen automatically from measured frame time.

### What carries the look on every tier (cheap by construction)

- **Flat-shaded, vertex-coloured geometry.** No textures on buildings. Each neighbourhood's static geometry is merged into one mesh. A height gradient and contact darkening are baked into the vertex colours, which stands in for ambient occlusion.
- **Analytic height fog in the material shader.** Three's fog chunk is replaced by a function that integrates height fog along the view ray and colours it from the same function the sky uses. No post pass, no volumetrics.
- **A procedural sky.** One full-screen shader: gradient, flat cloud bands, haloed moon, sparse stars.
- **Instancing for everything repeated:** windows, glazing bars, sills, lamps, chimney pots, figures. The frames draw 21,500 windows from four instanced meshes.
- **Painted light.** Lamps are an emissive point, an additive glow sprite and an additive pool on the ground. No real point lights anywhere.
- **Painted fog cards** over the river and between neighbourhoods, and stacked sprites for chimney smoke.

### Tiers

| | Low: "Poster" | Mid: "Lantern" | High: "Nocturne" |
| --- | --- | --- | --- |
| Target | Software WebGL, old integrated GPUs | Recent integrated GPUs, e.g. a five-year-old laptop | Discrete or Apple-silicon class GPUs |
| Frame budget | Render on change; under 100 ms a frame in software, 30 fps on old integrated | 60 fps at device pixel ratio up to 1.5 | 60 fps at device pixel ratio up to 2 |
| Draw calls / triangles | 150 / 300k | 250 / 600k | 400 / 1.2M |
| Lighting | Baked into vertex colours; one directional for rim light | Same, plus blob shadows under figures | One 2048 moon shadow map, redrawn only when the camera or the city changes |
| Reflections | Faked: each lamp and lit shopfront gets a stretched additive streak on water and wet stone | One half-resolution planar reflection for the river; streets keep the fake | Two half-resolution planar reflections (river and streets), smeared vertically |
| Glow | Sprites only | Sprites plus half-resolution bloom | Bloom with mip blur |
| Finish | Grade baked into the palette; vignette and grain as CSS overlays | Tone mapping, grade, vignette, grain in one pass | Same, plus antialiasing, optional god rays from the moon, optional tilt-shift on the attract shot |
| Motion | Static fog cards, flicker, walkers | Drifting fog and smoke | Same, plus water animation and birds |

Tier selection: start on Low so the first frame is immediate, measure the median frame time over a second of real frames, step up when it is under 9 ms and down when it is over 20 ms, and remember the result per device. A software renderer goes straight to Low and render-on-change, which Orion already does. `prefers-reduced-motion` stops ambient motion on any tier. A `?tier=` override is kept for testing.

### Load budget

| Stage | Budget | What arrives |
| --- | --- | --- |
| First paint | under 100 ms after HTML | A CSS gradient in the sky colours, so the page is never white or black |
| First 3D frame | under 1.5 s on a mid laptop; at most 600 KB gzipped beyond what Orion already ships | Engine, sky, fog, and the neighbourhoods as generated geometry. Nothing is downloaded for houses, lamps, trees or fog: they are code |
| Streamed detail | at most 2.5 MB more, loaded after the first frame, most active neighbourhood first | Landmark models, ships, the figure and its animation clips, one cobble texture |
| Total | 3 MB or less over the wire | All of the above; later visits come from cache |

Rules that keep this true: every model is decimated and compressed with Meshopt, ships at flat colour with no texture maps, and has a generated placeholder (a box in the right colour and size is invisible in fog). The post-processing code is loaded only on tiers that use it.

### The usual high-end stack, and where each piece lands

| Technique | Verdict for this look |
| --- | --- |
| PBR materials | Only where gloss is the point: water, wet cobbles, and brass or glass on a landmark at close zoom (High). Everything else is flat-shaded, which is both the style and the saving |
| HDRI / image-based light | No downloaded HDRI. On High, a tiny environment map is rendered once from our own sky so glossy surfaces reflect the right colours |
| Tone mapping | Yes, Mid and High. The frames use ACES filmic; test AgX, which keeps saturated gold from skewing orange |
| Bloom | Yes, Mid and High, emissives only. Low uses sprites, and frame 4 shows that is enough |
| SSAO / GTAO | Mostly replaced by baked vertex-colour occlusion, which is free and matches the flat style. Optional on High for close zoom |
| Volumetric or height fog | Height fog analytically on every tier. No ray-marched volumetrics: fog cards do that job in this style |
| God rays from the moon | High only, as a screen-space radial blur when the moon is in frame behind masts or the tower. Mid can use two painted shaft cards |
| Depth of field / tilt-shift | Tried in the frames and removed: it muddied the image at working zoom. Keep a light version for the far attract shot on High only |
| Colour grading LUT | The grade is small (teal shadows, gold highlights, lifted blacks). A 32-cubed LUT on Mid and High; Low bakes it into the palette |
| Instanced detail | Core to every tier |
| Decals / grime | No photographic grime. Soot is a vertex-colour gradient below chimneys and at wall bases; one tiling paper-grain texture gives the printed feel |
| Wet-cobble reflections | The signature effect. Planar reflection sampled several times along the vertical with a cobble normal map breaking it up; faked with streaks on Low |

The frame scene is not optimised and should not be used as a performance reference: its high tier draws about 7 million triangles in about 1,000 calls, mostly because glazing bars and full-resolution lamp models are drawn without level of detail. The budgets above are the target.

## Assets

Full tables and licences are in [assets.md](assets.md). The plan in brief:

- **Generated in code (zero download):** houses, terraces, chimneys, windows, quays, bridge, trees, fog, smoke, sky, water. The generator in the frame scene is short (one function of about 40 lines covers every terrace house) and is the right starting point.
- **CC0 models, restyled:** Poly Haven's *Dutch Ship Large 01*, *Dutch Ship Medium* and *Ship Pinnace* for tall ships, and *Street Lamp 01* for gas lamps, are used in the frames with their textures stripped and flat colours applied. Their silhouettes are excellent. Each needs decimating (the large ship from 110k to about 15k triangles, the lamp from 30k to under 1k).
- **CC0 kits for props and figures:** Quaternius (Fantasy Props MegaKit, Universal Base Characters and Animation Library), KayKit and Kenney for barrels, crates, carts, stalls and a rigged base figure. Flat-colour them to the palette; never ship their default colours.
- **CC0 textures:** Poly Haven *Cobblestone Floor 04* (used in the frames for the wet-street pattern). One paper-grain texture from ambientCG for the print feel.
- **Must be modelled or kitbashed:** the landmark set. No free kit has them at this quality, and they are where the original look lives. Budget 3k to 8k triangles each, vertex-coloured, authored silhouette-first. CC-BY models from Sketchfab are acceptable as a base if credited; avoid NC and SA licences.

## Landmarks

One per neighbourhood, chosen by project type as in round 1 (clock tower for schedulers, tall ship for games, lighthouse for monitoring, observatory for data, foundry for builds, gasworks for infrastructure, crooked bookshop for docs, printing house for publishing, telegraph office for APIs, counting house for billing, clockmaker's for libraries, lamplighters' guildhall for the agent platform, customs house for pipelines, glasshouse for experiments, theatre for front-ends).

What changes is the standard they are built to:

- **Designed as a silhouette first.** Each must be recognisable as a black shape at 64 pixels high against the sky. If two landmarks could be confused in silhouette, one is redrawn.
- **Wrong on purpose, and never a copy.** One exaggeration each: a clock face wider than its tower, a lighthouse that leans, a ship moored among chimneys. Nothing should be identifiable as a real building; the frame's tower is too close to a real one and needs its proportions and crown redesigned.
- **One light of its own.** A lit clock face, a sea-glass masthead, a furnace door. The landmark's light is the neighbourhood's status indicator and must read from the overview.
- **Twice the detail of the filler around it, in outline only:** finials, weathervanes, brackets, flags, rigging.
- **Staged by light.** A ring of lamps and a clear space around the base, so the landmark stands in a pool of gold the way a Noble background spotlights its subject.

## Agents

- **Silhouette figures about 1.7 times true scale:** greatcoat, head, hat, lantern arm. The frame's lathe-turned figure is a placeholder. The real one needs a modelled low-poly body with three or four hat and coat variants and a walk cycle, kept to about 300 triangles.
- **The lantern is the agent.** Each carries a lantern in its bot's colour: a glow, a coloured pool on the ground, a reflection on wet stone, and a short fading trail. A bot is taller with a brighter lantern; its workers follow in its colour. From the overview you read colour and movement, not bodies.
- **Readability rule:** an agent's lantern must be the most saturated thing within 20 metres of it. Gaslight stays amber and slightly dim so that sea-glass, rose and violet stand out. The neighbourhood frame fails this today; fix by raising lantern size with camera distance and dimming windows near active agents.
- **States:** idle under a lamp with the lantern dimmed; walking with a bob and a trail; working indoors, where a window of that building takes the lantern's colour; blocked, a slow blink and a hanging sea-glass mark.
- **Events** keep the round 1 vocabulary: a spark from a chimney for a commit, a paper lantern rising for a pull request, the neighbourhood's windows brightening on merge, sails dropping on release, the lighthouse beam turning red on an incident.

## Composition and camera

- The moon stays behind the city relative to the default view, low in the sky. Everything is rim-lit, shadows fall toward the viewer, and the brightest haze sits behind the landmarks.
- Neighbourhoods sit in rows that step back from the river so that each row overlaps the next as a separate layer. Far layers are cheap: houses without windows or detail, plus a few spires, domes and mill chimneys.
- Leave open ground. The frames improved most when a block of houses was removed to make a quay yard: wet stone needs room to reflect, and agents need somewhere to be seen.
- Narrow field of view (32 to 40 degrees) for the overview and neighbourhood views; a wide low shot (about 48 degrees) at river level.
- The idle shot is frame 1: a slow drift with the moon, the tower and the ship in frame.

## Recommendations

1. **Build the low tier first and make it beautiful.** Sky, fog, silhouettes, palette, sprites. If frame 4 is not good, no effect will rescue it. This is also what makes the city load fast.
2. **Treat the wet reflection as the signature.** It is the one effect worth paying for; give it the Mid and High budget before anything else.
3. **Spend modelling time on landmarks and the figure, and generate everything else.** Roughly fifteen landmark silhouettes and one good walking figure are the whole hand-made asset list.
4. **Keep the palette locked.** Three colour families and one accent. Review every new asset as a black shape and in palette before it goes in.
5. **Fix agent readability before adding more atmosphere.** The city exists to show agents working; they must win over the scenery in the working view.
6. **Hold the budget in CI.** Fail the build if the first-frame payload passes 600 KB or the Low tier exceeds its draw-call and triangle limits on the demo repo.
