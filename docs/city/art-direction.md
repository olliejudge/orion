# Orion city: art direction, round 3

Design only: nothing here is app code. Round 2 (a Grimshaw nocturne in flat silhouette) was liked. Round 3 keeps its method, flat silhouettes, painted light and a locked palette, and changes three things: the city is staged in depth like a miniature film set, its shapes turn crooked and spindly, and the palette becomes all blue with warm light as the only accent. A fourth request arrived during the round: it should feel like a dark ride, with scenes lit as tableaux along a route.

Links for every reference are in [references.md](references.md). Shippable assets are in [assets.md](assets.md). The reference images themselves (about 315, most of them copyrighted) are kept outside this repo on purpose.

## The look, in one sentence

**A crooked blue city built as a stage set:** tall, thin, leaning silhouettes in six shades of blue, ranked one behind another with mist between them, lit only by gaslight, windows, the moon and a few theatrical spots, and seen the way a rider sees a dark ride: one lit scene after another, coming out of the dark.

What each influence is for. We take the job, never the designs:

| Influence | What we take from it |
| --- | --- |
| Tim Burton's films and their production design | Shape language and proportion only: tall-and-thin, top-heavy, leaning, and the hand-made look of a stop-motion miniature. Inspired by, never a quotation: see [Restraint](#restraint). No character, set, prop or landmark from any film is to be copied or evoked closely enough to be named |
| German expressionist sets and toy theatres | The stage: painted flats that lean and overlap, wings at the sides, a street that narrows faster than it should |
| Gustave Doré, *London: A Pilgrimage* | Depth by value. A street as a deep slot, crowds and houses in ranks, each rank paler than the one in front, light arriving from the far end |
| Harry Clarke and Arthur Rackham | The line: needle-thin verticals, branches like fingers, ornament only at the edges of a black mass |
| Dark rides | The staging: tableaux lit by their own spots, darkness between them, scrims and painted backdrops, a pale ghost-light, colours that glow as if under black light, and a camera on a track |
| Grimshaw, *Dredge*, *Alto*, Olly Moss, Chuck Jones backgrounds (round 2) | Still the base: moon behind the city, reflections in wet stone and water, flat facets, layered silhouettes, few colours, pushed perspective |

"Misremembered" is still the rule, and it is stricter now: no wall is plumb, no two windows hang at the same angle, chimneys are too tall and bend halfway up, and the clock has thirteen hours.

## Style frames

Rendered from a throwaway three.js scene ([frames/style-frame.html](frames/style-frame.html)). Everything is generated in code except the three ships (CC0 models from Poly Haven, flat-coloured) and the cobble pattern (a CC0 Poly Haven texture). Frames 1, 2, 3 and 5 use the high tier (planar reflections, shadows, bloom, grade, grain). Frame 4 is the overview with all of that switched off.

| 1. Overview (idle / attract shot) | 2. River level |
| --- | --- |
| ![Overview](frames/01-overview.png) | ![River](frames/02-river.png) |

| 3. Neighbourhood (working view) | 4. Overview, low tier: no post-processing, no reflections, no shadows |
| --- | --- |
| ![Neighbourhood](frames/03-neighbourhood.png) | ![Overview, low tier](frames/04-overview-low-tier.png) |

| 5. A stop on the ride track: eye level in the square, looking up the vanishing street |
| --- |
| ![Ride track](frames/05-ride-track.png) |

What the frames show:

- **Depth.** In frames 1 and 4 you can count the layers: ink wings, the south bank, the river, six built rows, three far rows, two painted backdrops, the sky. Frame 5 shows the forced-perspective street pulling the eye to the tower.
- **Agents at a glance.** In frame 3 the three bots in view are found in under a second, because each stands in a follow spot of its own colour and nothing else in the frame uses those colours. This was the main failure of round 2.
- **The low tier holds.** Frame 4 has no post-processing and is arguably the crisper of the two overviews.

What they do not reach yet: the high tier's mist washes out the middle rows more than it should (frame 1 against frame 4); the figures are still stacked primitives; the ships are straight where everything else is crooked; barges are boxes; and fourteen spot cones in one view is close to the limit before they become noise.

## Hero references: the quality bar

Match these in finish and take the principle named. Do not copy any of their designs.

1. **Gustave Doré, [*London: A Pilgrimage*](https://en.wikipedia.org/wiki/London:_A_Pilgrimage) (1872, public domain), e.g. [*Wentworth Street, Whitechapel*](https://commons.wikimedia.org/wiki/File:Gustave_Dor%C3%A9_-_Wentworth_Street_Whitechapel_-_London,_a_Pilgrimage.jpg).** Streets as deep slots; ranks of houses fading back; a single lamp picking figures out of the dark.
2. **Harry Clarke, [illustrations to Poe's *Tales of Mystery and Imagination*](https://commons.wikimedia.org/wiki/File:Harry_Clarke_Poe_Tales_of_Mystery_and_Imagination_1.jpg) (1919 and 1923, public domain).** Elongated figures, spirals, ornament crowding the edge of solid black.
3. **[*The Cabinet of Dr. Caligari*](https://en.wikipedia.org/wiki/The_Cabinet_of_Dr._Caligari) (1920, public domain).** The source of the crooked painted set: leaning walls, wedge-shaped doors, light painted on the floor.
4. **Tim Burton: [*Vincent*](https://en.wikipedia.org/wiki/Vincent_(1982_film)) (1982) and the stop-motion features made from his designs.** Proportion and staging: a heavy top on thin supports, one hard key light, hand-made surfaces. Sensibility only.
5. **[*Lost in Random*](https://store.steampowered.com/app/1462570/)** (Zoink). The closest real-time match: a crooked town in violet-blue fog, stop-motion finish, light shafts through mist.
6. **[*Creaks*](https://store.steampowered.com/app/956030/)** (Amanita Design). Top-heavy houses on thin legs, hand-drawn edges, depth from three values.
7. **[*Tandem: A Tale of Shadows*](https://store.steampowered.com/app/1436920/)** (Monochrome Paris). An all-blue night with warm windows as the only warm thing: our palette rule in one screenshot.
8. **[*Little Nightmares*](https://store.steampowered.com/app/424840/)** (Tarsier). One small saturated figure in a very dark set: how an agent should read.
9. **[*Harold Halibut*](https://store.steampowered.com/app/924750/)** (Slow Bros.). A game photographed from real hand-built sets: the bar for "physical miniature".
10. **[*Dredge*](https://store.steampowered.com/app/1562430/), [*The Alto Collection*](https://store.steampowered.com/app/2837600/) and Grimshaw's [*Nightfall down the Thames*](https://commons.wikimedia.org/wiki/File:John_Atkinson_Grimshaw_(1836-1893)_-_Nightfall_down_the_Thames_-_LEEAG.PA.1897.0059_-_Leeds_Art_Gallery.jpg)** from round 2, for flat facets, layered silhouettes and reflections.
11. **[Dark rides](https://en.wikipedia.org/wiki/Dark_ride), [scrims](https://en.wikipedia.org/wiki/Scrim_(material)), [Pepper's ghost](https://en.wikipedia.org/wiki/Pepper%27s_ghost), [forced perspective](https://en.wikipedia.org/wiki/Forced_perspective) and [toy theatres](https://en.wikipedia.org/wiki/Toy_theatre).** Stagecraft, linked as techniques. No ride's scenes, characters or layout are a reference.
12. **[The Sleepers (Codrops)](https://tympanus.net/codrops/2026/07/10/the-sleepers-creating-an-atmospheric-webgl-experience-with-lightweight-techniques/) and [Bruno Simon's portfolio](https://bruno-simon.com/).** Still the bar for a web-native scene that loads fast.

## What makes a scene look expensive

Unchanged from round 2, and the new look leans harder on the first four:

- **A decided palette.** One hue family, one accent reserved for light.
- **Sky, fog and horizon are one colour system.** The fog colour in any direction is the sky colour in that direction.
- **Light has a hierarchy.** One key (the moon, behind the city), one fill, a handful of spots, and many small emissive points.
- **Silhouette detail, not surface detail.** A flat shape with a rich outline beats a textured box.
- **Something glows and something reflects.**
- **Imperfection.** Lean, shear, uneven spacing, varied heights.
- **Small constant motion.** Smoke, flicker, water, a few walkers. Never fast.
- **A finishing pass.** Tone mapping, a slight grade, vignette and grain.

## Palette: blue, with warm light as the only accent

Every solid surface is a blue. A building has no material colour of its own: its colour is its depth layer.

### The depth ladder

| Layer | Hex | What stands on it in the frames |
| --- | --- | --- |
| 0. Ink | `#03050C` | The wings at the frame edges, the south bank, iron, trees, rigging, figures |
| 1. Midnight | `#0A1024` | The first two rows across the river; the square |
| 2. Indigo | `#131C3A` | Rows three and four; the near half of the vanishing street |
| 3. Slate blue | `#1D2C55` | Rows five and six; the far half of the street; the clock tower |
| 4. Moonlit cobalt | `#2C4273` | Three far rows without detail, needle spires, the first painted backdrop |
| 5. Cold haze | `#44689C` | The last painted backdrop, almost the colour of the sky behind it |

Each step is about 1.5 times lighter than the one in front, and slightly less saturated. Within a layer, walls vary from 0.8 to 1.25 of the layer colour, roofs sit at 1.3 to 1.7 (slate catches the sky) and trim at 1.9, so a house still has three tones without leaving its layer. A scrim of mist (`#5F8FC6` at 6 to 20% opacity, thicker and paler with each step back) stands between every layer and the next.

### Sky, light and accents

| Role | Hex | Use |
| --- | --- | --- |
| Sky, zenith | `#040716` | Top of the sky; UI background behind the canvas |
| Sky, mid | `#0D1A3F` | Sky gradient, cloud shadow |
| Haze, away from the moon | `#1D3766` | Fog and horizon to the sides |
| Haze, toward the moon | `#7FB6DE` | Fog and horizon under the moon: cold cyan |
| Moon and halo | `#EEF8FF` / `#BFE2F5` | Moon disc, halo, glitter on water, spiral cloud arms |
| Moonlight / fill | `#A9CBFF` / `#4468B8` | The key light from behind the city, and the cool fill from the viewer's side |
| Ground, quay, stone, trim | `#0B1226` `#141F3D` `#26365C` `#34497A` | Wet cobbles, river walls, kerbs, bollards |
| Unlit glass | `#0C1836` | Dark windows |
| Gaslight | `#FFB04A` | Street lamps and their pools. The only warm colour on the ground |
| Windows | `#FFB347` `#FF9D3C` `#FFC867` `#FFD98A` `#FF8A2E` | Lit windows; shopfronts are brighter |
| Ghost-light | `#DFF4FF` | The dark-ride accent: the lantern on the tower's tip, cold spots on set pieces, mastheads, and anything that is a memory rather than live (finished work, history) |
| Agent lanterns | `#FF4FA3` `#B6FF3A` `#4DF3FF` `#FFF04A` `#C08CFF` | One per bot, shared by its workers. Black-light colours: nothing else in the city may use them |

Round 2's sea-glass green is gone; the ghost-light takes over its job without adding a hue.

Budget per frame: about 85% blue (most of it in the three darkest steps), 8% pale haze and moon, 5% warm light, 2% agent colour. Warm light must always sit on or next to a dark blue so it glows: never put a lit window on layer 4 or 5 at more than a few pixels.

## Depth staging

The city is built like a toy theatre, front to back. The frames use these distances, in metres from the river's centre line:

| Plane | Distance | Built as | Detail |
| --- | --- | --- | --- |
| Wings | 150 toward the viewer | One oversized ink house on the left, one oversized bare tree on the right | They frame the default view like a proscenium and are never lit |
| Foreground | 55 to 100 toward the viewer | South-bank rooftops, cranes, a quay yard | Ink; lamps and agents only |
| The river | 0 | Reflection, mist cards, ships and barges | The widest gap in the set: it separates foreground from city |
| Near city | 58 to 130 back | Four rows of full houses, the square, the bridge | Windows, shopfronts, lamps, agents |
| Middle city | 158 to 205 back | Two more rows; the far end of the vanishing street | Fewer lit windows |
| The landmark | 224 back | The clock tower, one layer paler than the houses at its foot | Cold spots from below |
| Far city | 222 to 310 back | Three rows of bare house shapes, nine needle spires, four bent mill chimneys | No windows worth counting |
| Backdrops | 372 and 470 back | Two painted skylines, each a single textured plane | Nothing; they are paint |
| Sky | | Gradient, flat cloud bands, spiral arms around the moon | |

Rules that make it read as a set you could walk into:

- **Overlap everything.** Every plane must be partly hidden by the one in front. A row that is fully visible reads as a diagram.
- **Mist between planes, not on them.** A scrim stands in each gap, so each silhouette is crisp and the plane behind it is paler. Fog that only thickens with distance gives a gradient; scrims give steps, and steps are what read as depth.
- **Forced perspective on the main street.** Over 113 metres the street narrows from 34 metres to 9, its houses shrink to half size and so do its lamps. It reads about twice as long as it is, and it costs fewer houses. Both sides lean in over it.
- **One vanishing line per view.** From the overview it is the street to the tower, with the moon behind the tower. At river level it is the river itself. Never two.
- **Nearer is darker.** The rule has one exception, light: a spot or a lamp may make a near thing bright, which is exactly why it draws the eye.
- **Big things in front.** The wings are the largest shapes in the frame and carry no information. That is what makes the rest look far away.
- **A miniature has a floor.** Wet ground and water reflect the planes behind them, which ties the layers to one surface. Without the reflection the flats float.

## Shape language

Every generated or modelled shape follows these. They are written as numbers so a generator can obey them.

- **Tall and thin.** Houses are 4 to 6.5 metres wide and four to seven storeys high: at least three times taller than wide, before the roof.
- **Top-heavy.** Walls widen toward the top by up to 22%. A house looks as if it is leaning over to look at you.
- **Leaning.** Each house is sheared up to 6 degrees sideways and 2 degrees forward; houses on the main street lean 3 to 9 degrees in over it. Neighbours lean different ways, so the gaps between them are wedges.
- **Steep hats.** Roofs are 5.5 to 11 metres tall: narrow gables, or a four-sided "witch hat" that tapers to a point bent off true.
- **Chimneys too tall and bent.** Two sections with a kink of up to 20 degrees halfway, a cap, one pot.
- **No window hangs straight.** Each is rotated a few degrees and is tall and narrow (0.85 by 1.95 metres).
- **One ornament, used once: the curl.** A tapering shaft that bends and ends in a spiral of a little more than one turn. It finishes the Crooked Hour's hat and almost nothing else (see [Restraint](#restraint)). Ordinary shapes get their character from lean, taper, kinks and bent points instead. No gargoyles, no tracery, no stripes.
- **Spindly supports.** Lamp posts, cranes, masts, legs and bridge railings are thinner than they could stand up on.
- **Hand-made.** Facets stay visible, edges are not perfectly parallel, and paper grain sits over the image. Walkers, flicker and smoke are animated on twos (12 steps a second) so movement looks like stop-motion; this also halves the work.
- **Nothing nameable.** No domes, no recognisable real building, no shape that belongs to a particular film. If a reviewer can say what something is copied from, it is redrawn.

## Restraint

Added after the round-3 review: the city is *inspired by* that sensibility, not a Tim Burton swirl on everything. A curl means something only if it is rare.

- **At most two curls in the whole city.** The Crooked Hour's hat carries one, with the ghost-light lantern hanging from its tip. At most one other landmark may carry a second. Today none does.
- **Never on ordinary things.** No curls on roofs, chimneys, chimney pots, lamp posts, trees, smoke, mist, clouds or the moon's halo. Houses get their character from lean, taper, a kinked chimney and a hat bent off true.
- **No ornament to replace it.** Don't swap the curl for another flourish (scrolls, spirals, curly brackets). Plain crooked silhouettes are the look.
- **Test:** squint at a frame. If the eye goes to the curls before it goes to the lit windows, the lanterns and the tower, there are too many.

## Rendering plan

The city must load fast and must not need strong hardware. So the look is built from things that cost nothing at run time, and the expensive effects are extras for machines that can afford them. Quality is chosen automatically from measured frame time.

### What carries the look on every tier (cheap by construction)

- **Flat-shaded, vertex-coloured geometry.** No textures on buildings. Each neighbourhood's static geometry is merged into one mesh. A height gradient and contact darkening are baked into the vertex colours, which stands in for ambient occlusion.
- **Analytic height fog in the material shader.** Three's fog chunk is replaced by a function that integrates height fog along the view ray and colours it from the same function the sky uses. No post pass, no volumetrics.
- **A procedural sky.** One full-screen shader: gradient, flat cloud bands, haloed moon, sparse stars.
- **Instancing for everything repeated:** windows, glazing bars, sills, lamps, chimney pots, figures. The frames draw 28,500 windows from four instanced meshes.
- **Painted light.** Lamps are an emissive point, an additive glow sprite and an additive pool on the ground. Spot cones are open cone meshes with an additive material that fades toward the top and the edges. No real point or spot lights anywhere.
- **Painted scrims and backdrops.** Fog cards stand between every depth layer and over the river, the last two skylines are single textured planes, and chimney smoke is stacked sprites. This is the depth of the scene, and it is a few dozen quads.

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
| Stage effects | Scrims, backdrops and spot cones, all static | Same, with drifting scrims and cones that follow their bot | Same, plus optional god rays from the moon |
| Attract ride | Cross-fades between the track's stops as stills | The full glide along the track | Same, with a light tilt-shift |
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
| God rays from the moon | High only, as a screen-space radial blur when the moon is in frame behind masts or the tower. Every tier already has the painted spot cones, which do most of this job |
| Depth of field / tilt-shift | Tried in the frames and removed: it muddied the image at working zoom. Keep a light version for the far attract shot on High only |
| Colour grading LUT | The grade is small (indigo shadows, slightly warm highlights, deepened mids, lifted blacks). A 32-cubed LUT on Mid and High; Low bakes it into the palette |
| Instanced detail | Core to every tier |
| Decals / grime | No photographic grime. Soot is a vertex-colour gradient below chimneys and at wall bases; one tiling paper-grain texture gives the printed feel |
| Wet-cobble reflections | The signature effect. Planar reflection sampled several times along the vertical with a cobble normal map breaking it up; faked with streaks on Low |

The frame scene is not optimised and should not be used as a performance reference: even its low tier draws about 3 million triangles in about 1,200 calls, mostly because glazing bars, tree branches and full-resolution ship models are drawn without level of detail. The budgets above are the target.

## Assets

Full tables and licences are in [assets.md](assets.md). The plan in brief:

- **Generated in code (zero download):** houses, chimneys, windows, quays, bridge, crooked lamp posts, bare forked trees, scrims, painted backdrops, spot cones, smoke, sky, water. The generator in the frame scene is short (one function covers every house) and is the right starting point; its "curl" function is now used only for the Crooked Hour (see [Restraint](#restraint)), so the frames show more curls than the city does.
- **CC0 models, restyled:** Poly Haven's *Dutch Ship Large 01*, *Dutch Ship Medium* and *Ship Pinnace* for tall ships are used in the frames with their textures stripped and flat colours applied. The rigging makes a fine silhouette, but the hulls are now the straightest things in the city: bend the masts and exaggerate the sterns when they are decimated (the large ship from 110k to about 15k triangles). The round 2 lamp model is gone; lamps are generated.
- **CC0 kits for props and figures:** Quaternius (Fantasy Props MegaKit, Universal Base Characters and Animation Library), KayKit and Kenney for barrels, crates, carts, stalls and a rigged base figure. Flat-colour them to the palette; never ship their default colours.
- **CC0 textures:** Poly Haven *Cobblestone Floor 04* (used in the frames for the wet-street pattern). One paper-grain texture from ambientCG for the hand-made feel.
- **Must be modelled or kitbashed:** the landmark set. No free kit has them at this quality, and they are where the original look lives. Budget 3k to 8k triangles each, vertex-coloured, authored silhouette-first. CC-BY models from Sketchfab are acceptable as a base if credited; avoid NC and SA licences.

## Landmarks

One per neighbourhood, chosen by project type as before (clock tower for schedulers, tall ship for games, lighthouse for monitoring, observatory for data, foundry for builds, gasworks for infrastructure, crooked bookshop for docs, printing house for publishing, telegraph office for APIs, counting house for billing, clockmaker's for libraries, lamplighters' guildhall for the agent platform, customs house for pipelines, glasshouse for experiments, theatre for front-ends).

### The clock tower, redesigned: "the Crooked Hour"

Round 2's tower sat too close to a real one. This one is ours, and the frames show it:

- **Eight-sided, not square**, on a squat flared foot.
- **Three stacked shafts that zig-zag:** the first leans about 4 degrees one way, the second 11 degrees back, the third 10 degrees forward again. It looks as if it was built from memory by three people.
- **A head too wide for its neck:** the shaft flares from 4.4 to 10.6 metres just under the clock.
- **Clock faces too wide for the head**, overhanging its edges. The dial has thirteen hours, and a spiral where the maker's name would be.
- **A second, small dial halfway down that tells a different time.**
- **A wart of a turret** stuck to the side of the neck, with its own pointed hat.
- **Slit windows that climb the shaft in a spiral.**
- **A tall hat that curls over**, with a ghost-light lantern hanging from the tip of the curl.

Nothing in it is taken from a real clock tower: no square plan, no belfry stage, no pinnacles, no straight line.

### Standard for the rest

- **Designed as a silhouette first.** Recognisable as a flat shape at 64 pixels high against the sky. If two landmarks could be confused in silhouette, one is redrawn.
- **Built from the shape language, pushed further:** stacked sections that disagree about which way is up and one proportion that is plainly wrong. No domes. A lighthouse that corkscrews; an observatory whose telescope is longer than the building; a ship moored among chimneys; a clock on an iron trestle with a pendulum longer than the trestle.
- **One layer paler than its surroundings**, so it separates from the houses at its foot.
- **One light of its own**, which is the neighbourhood's status indicator and must read from the overview: a lit dial, a ghost-light masthead, a furnace door.
- **Staged as a tableau:** two cold spots crossing on it from below, a clear space at its foot, and mist behind it.

## Agents

- **Spindly silhouettes about 1.7 times true scale:** stilt legs, a narrow coat, a stovepipe hat knocked sideways. The proportion is the charm, and it reads at any size. The frames' figure is still stacked primitives; the real one needs a modelled low-poly body with three or four hat and coat variants and a walk cycle on twos, kept to about 300 triangles. Design them as our own lamplighters: no borrowed character traits such as stripes, stitches or skull faces.
- **The lantern is carried high, on a crooked pole above the head,** so the body never hides it. It has a glow, a pool on the ground, a reflection in wet stone and a short fading trail, all in the bot's colour.
- **A bot gets a follow spot:** a soft cone of its colour, about 40 metres tall, standing over it. From the overview you count bots by counting cones; from the neighbourhood view the cone tells you where to look before you can see the figure. Workers are smaller, carry the same colour and have no cone.
- **Readability rule:** agent colours are the only saturated colours that are neither blue nor amber, so a lantern is always the odd one out. Gaslight pools are kept dim (the frames use 0.15 intensity) so the ground stays blue between lamps. Show cones only for bots that are active, and cap them at about twelve in view; beyond that, merge by neighbourhood.
- **States:** idle under a lamp with the lantern dimmed and no cone; walking with a bob and a trail; working indoors, where a window of that building takes the lantern's colour; blocked, a slow blink of the cone; finished, the figure fades to ghost-light for a while before it goes.
- **Events:** a spark from a chimney for a commit, a paper lantern rising for a pull request, the neighbourhood's windows brightening on merge, sails dropping on release, the lighthouse beam turning red on an incident.

## The dark ride: tableaux and the attract camera

The city is read as a sequence of lit scenes rather than as one evenly lit map.

- **Each neighbourhood is a tableau.** It has its landmark, its own pair of cold spots, a pool of lamps, and darkness around it. Streets between neighbourhoods are dimmer than the neighbourhoods themselves.
- **Scenes wake up.** When the camera or the pointer comes near, a neighbourhood's lamps and windows rise by about a fifth and its scrim thins, the way a ride scene lights as the car enters. An active neighbourhood is already awake.
- **Light is theatrical.** Rim light from the moon behind, spots from below and above, and deep shadow everywhere else. Resist the urge to fill.
- **Ghost-light is the one uncanny effect.** Pale, cold, slightly transparent, and reserved for things that are not live: finished agents, yesterday's activity replayed, the lantern on the tower.
- **The attract camera rides a track.** When idle, the camera glides along one fixed closed path at walking-to-cycling speed, with no cuts: it starts on the river at boat height (frame 2), passes under the bridge, climbs onto the quay square (frame 5), goes up the vanishing street between the leaning houses, turns round the tower at clock height, and drifts back out over the rooftops to the overview (frame 1). It slows at each tableau and speeds up between them, and it dwells longer where agents are working. One circuit takes 60 to 90 seconds. Any input hands the camera back at once.
- **Cost:** a spline, an easing table and sprites. On the low tier the ride becomes a slow cross-fade between its stops, rendered as stills.

The stagecraft is general technique. The route, the scenes and every design in them are ours; no existing ride is a model for them.

## Composition and camera

- The moon stays behind the city relative to the default view, low and large, directly behind the clock tower. Everything is rim-lit and shadows fall toward the viewer.
- Rows step back from the river so each overlaps the next. Far layers are cheap: house shapes without windows, then paint.
- Leave open ground. Wet stone needs room to reflect, and agents need somewhere to be seen: the square at the foot of the main street is where the working view looks first.
- Narrow field of view (32 to 44 degrees) for the overview and neighbourhood views; wide and low (54 to 56 degrees) at river and street level, where a wide lens exaggerates the lean.
- The idle view is the ride. Its resting frame is frame 1.

## Recommendations

1. **Build the low tier first and make it beautiful.** Sky, six blues, scrims, backdrops, silhouettes, glow sprites, spot cones. Frame 4 is that tier, and it is what makes the city load fast.
2. **Get the depth ladder into the generator, not the art.** A building's colour comes from its layer. This one rule produces most of the set look and cannot drift.
3. **Treat the wet reflection as the signature effect** on Mid and High, as before.
4. **Spend modelling time on landmarks and the figure, and generate everything else.** Start with the Crooked Hour and one lamplighter.
5. **Keep the curl rare and the palette locked.** Review every new asset as a flat shape in its layer colour before it goes in, and against [Restraint](#restraint).
6. **Give agents the follow spot before anything else in the working view.** It is what made frame 3 readable.
7. **Hold the budget in CI.** Fail the build if the first-frame payload passes 600 KB or the Low tier exceeds its draw-call and triangle limits on the demo repo.
8. **Have someone check originality before anything ships.** The brief is a sensibility, and the test is simple: nothing in the city should be nameable as coming from a particular film, ride or real place.
