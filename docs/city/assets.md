# Orion city: free assets we can ship

Checked 2026-12-18. Everything in the main tables is CC0 (public domain dedication): no credit is required and the files may be redistributed in the binary. Licence and format were read from each pack's own page unless the Notes column says otherwise. Re-check the licence file inside each download before committing it, and keep that file next to the asset.

Nothing has been downloaded into this repo.

## Shipped

| Asset | Source | Licence |
| --- | --- | --- |
| three.js 0.187.0 (renderer, controls, post-processing passes, geometry utils) | npm `three` | MIT |
| Every model, texture and sprite in the city | generated at load by `web/src/city/look/` (primitives, canvas textures, a procedural ripple normal map) | this repo's licence |

No model, texture or sound file from any kit is shipped yet. The placeholder look builds landmarks, houses, figures, boats and props from primitives; the kits below remain the candidates for filler and props once the new art direction picks them.

## Recommended set

| Use | Asset | Licence | Formats | Notes |
| --- | --- | --- | --- | --- |
| Filler houses, walls, roofs | [Quaternius: Medieval Village MegaKit](https://quaternius.com/packs/medievalvillagemegakit.html) | CC0 | glTF, FBX, OBJ | 304 modular grid-snapping pieces. Best base for crooked townhouses |
| Filler houses, alternative | [Kenney: Fantasy Town Kit](https://kenney.nl/assets/fantasy-town-kit) | CC0 | glTF/GLB, FBX, OBJ | 160 pieces: walls, roofs, stairs, stalls |
| Terraces, shopfronts | [Kenney: Modular Buildings](https://kenney.nl/assets/modular-buildings) | CC0 | glTF/GLB, FBX, OBJ | 100 pieces |
| Foundry, gasworks, warehouses | [Kenney: City Kit (Industrial)](https://kenney.nl/assets/city-kit-industrial) | CC0 | glTF/GLB, FBX, OBJ | 40 pieces: factories, chimneys, tanks. Modern in style; recolour |
| Civic and commercial blocks | [Quaternius: Downtown City MegaKit](https://quaternius.com/packs/downtowncitymegakit.html) | CC0 | glTF, FBX | 315 pieces. Modern; use selectively for banks and offices |
| Tall ship, docks, barrels | [Kenney: Pirate Kit](https://kenney.nl/assets/pirate-kit) | CC0 | glTF/GLB, FBX, OBJ | 70 pieces incl. ship parts, cannons, crates, palisades |
| Ship, crew, harbour props | [Quaternius: Pirate Kit](https://quaternius.com/packs/piratekit.html) | CC0 | glTF, FBX, OBJ | 71 models incl. animated characters |
| Barges, rowing boats | [Kenney: Watercraft Kit](https://kenney.nl/assets/watercraft-kit) | CC0 | glTF/GLB, FBX, OBJ | 45 pieces |
| Street props: barrels, crates, carts, signs | [Quaternius: Fantasy Props MegaKit](https://quaternius.com/packs/fantasypropsmegakit.html) | CC0 | glTF, FBX, OBJ | 211 props |
| Railings, lanterns, gates, gravestones | [Kenney: Graveyard Kit](https://kenney.nl/assets/graveyard-kit) | CC0 | glTF/GLB, FBX, OBJ | 90 pieces. Iron fences and lanterns suit back alleys |
| Trams, rails, viaducts | [Kenney: Train Kit](https://kenney.nl/assets/train-kit) | CC0 | glTF/GLB, FBX, OBJ | 100 pieces |
| Streets and junctions | [Kenney: City Kit (Roads)](https://kenney.nl/assets/city-kit-roads) | CC0 | glTF/GLB, FBX, OBJ | Probably replaced by procedural cobbles; useful for kerbs and bridges |
| Agent figures | [Kenney: Mini Characters](https://kenney.nl/assets/mini-characters) | CC0 | glTF/GLB, FBX, OBJ | 40 small rigged, animated figures. Right scale and poly count |
| Agent figures, alternative | [Quaternius: Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html) | CC0 | glTF, FBX | 26 models; pairs with the animation library below |
| Walk, idle, work animations | [Quaternius: Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html) | CC0 | GLB, FBX | Shared humanoid clips |
| Figures and animation, alternative | [KayKit: Character Animations](https://kaylousberg.itch.io/kaykit-character-animations) | CC0 | glTF, FBX | Humanoid running and walking clips |
| Smoke, sparks, glow sprites | [Kenney: Particle Pack](https://kenney.nl/assets/particle-pack) | CC0 | PNG | Chimney smoke, merge bursts, lamp flares |
| Night sky, image-based light | [Poly Haven HDRI: Cobblestone Street Night](https://polyhaven.com/a/cobblestone_street_night) | CC0 | HDR, EXR | Lamp-lit street. Use at low resolution for reflections only |
| Night sky, alternative | [Poly Haven HDRI: Courtyard Night](https://polyhaven.com/a/courtyard_night) | CC0 | HDR, EXR | Brick courtyard with moon and lamp |
| Starfield | [Poly Haven HDRI: Rogland Clear Night](https://polyhaven.com/a/rogland_clear_night) | CC0 | HDR, EXR | Clear starry sky. [Clarens Night 02](https://polyhaven.com/a/clarens_night_02) is a moonlit alternative |
| Cobbles, brick, slate | [ambientCG: cobblestone and paving materials](https://ambientcg.com/list?q=cobblestone) | CC0 | PNG/JPG PBR sets | Downsample to 512 px and tint; only if flat colour looks too plain |

Licence statements: [Poly Haven](https://polyhaven.com/license), [ambientCG](https://docs.ambientcg.com/license/). Kenney and Quaternius state CC0 on each pack page.

## Useful, with caveats

| Use | Asset | Licence | Formats | Caveat |
| --- | --- | --- | --- | --- |
| Hero tall ship | [Poly Haven: Dutch Ship Large 01](https://polyhaven.com/a/dutch_ship_large_01), [Ship Pinnace](https://polyhaven.com/a/ship_pinnace) | CC0 | glTF, FBX, Blend | Photoreal and heavy. Would need decimating and flat-shading to match the style; good as a proportion reference |
| Gas lamp | [Poly Haven: Street Lamp 01](https://polyhaven.com/a/street_lamp_01), [Street Lamp 02](https://polyhaven.com/a/street_lamp_02) | CC0 | glTF, FBX, Blend | Photoreal. A lamp is simple enough to model procedurally instead |
| Lanterns | [Poly Haven: Vintage Oil Lamp](https://polyhaven.com/a/vintage_oil_lamp), [Wooden Lantern 01](https://polyhaven.com/a/wooden_lantern_01) | CC0 | glTF, FBX, Blend | Same caveat |
| Gas lamp | [OpenGameArt: Street Lamp](https://opengameart.org/content/street-lamp-0) | CC0 | .blend only | Needs exporting to glTF |
| Extra ships | [Quaternius: Ships](https://quaternius.com/packs/ships.html) | CC0 | FBX, OBJ, Blend | No glTF; convert in Blender |
| Filler buildings, hex-style | [KayKit: Medieval Hexagon Pack](https://kaylousberg.itch.io/kaykit-medieval-hexagon) | CC0 | glTF, FBX | Designed for hex tiles; individual buildings are usable. Licence read from search results, not the page |
| City blocks | [KayKit: City Builder Bits](https://kaylousberg.itch.io/city-builder-bits) | CC0 | glTF, FBX | Modern, toy-like. Licence read from search results, not the page |
| Characters | [KayKit: Adventurers](https://kaylousberg.itch.io/kaykit-adventurers) | CC0 | glTF, FBX | Fantasy heroes; costume may not fit. Page was rate-limited when checked; licence from search results |

## Gaps: no suitable free asset found

These have to be made, which suits the brief since they carry the original look:

- Clock tower, observatory dome and telescope, gasholder frame, lighthouse, crooked bookshop, printing house, telegraph office, theatre. The style frames build the first six from primitives in a few dozen lines each.
- Fog banks, moon, glow sprites, lamp pools, water: all shader or canvas-generated; no asset needed.
- Period-correct street furniture (pillar boxes, gas lamps, railings) in a matching low-poly style: quick to model procedurally.

## CC-BY and other licences

No CC-BY asset is in the recommended set, so nothing currently needs a credit.

If one is added later (Sketchfab has many CC-BY lighthouses, ships and lamps), it needs: author name, title, source link and licence in a `CREDITS` file shipped with the binary and shown in the UI's about panel. Avoid CC-BY-NC and CC-BY-SA entirely, and avoid "royalty free" marketplace licences (CGTrader, Fab), which do not allow redistribution in an open-source repo.

One CC-BY item appears in [references.md](references.md) for inspiration only: *Littlest Tokyo* on Sketchfab. It is not proposed for shipping.

## Handling notes

- Convert everything to GLB with Draco or Meshopt compression, strip unused animations, and merge each kit's materials into one palette texture so houses can be instanced and recoloured in a shader.
- Budget: the whole city's static assets should stay under about 5 MB compressed, since they are embedded in the Go binary.
- Keep a `LICENSES/` folder with each pack's licence file, even for CC0, so provenance is clear.
