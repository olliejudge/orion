# Orion city: visual references

Links only; no images are copied into this repo. Gathered 2026-12-18. Each line says what the reference teaches for the direction in [art-direction.md](art-direction.md). These are for mood and technique. Nothing here is to be copied as a design.

## Mood: moonlit river cities in painting

1. [John Atkinson Grimshaw, paintings (Wikimedia Commons)](https://commons.wikimedia.org/wiki/Category:Paintings_by_John_Atkinson_Grimshaw): the core mood. Green-gold moon haze, wet streets, gaslight as small warm points in a cold field.
2. [Grimshaw, *The Thames by Moonlight with Southwark Bridge*](https://en.wikipedia.org/wiki/The_Thames_by_Moonlight_with_Southwark_Bridge): moon low over the river with a glitter path; ships and bridge as pure silhouette.
3. [Grimshaw, *Nightfall down the Thames* (Victorian Web)](https://victorianweb.org/painting/grimshaw/paintings/22.html): masts and rigging against the sky leading the eye to a landmark dome.
4. [Whistler, *Nocturne: Blue and Gold – Old Battersea Bridge*](https://en.wikipedia.org/wiki/Nocturne:_Blue_and_Gold_%E2%80%93_Old_Battersea_Bridge): how little detail is needed. Two colours, a huge simplified bridge pier, sparks of gold.
5. [Tate Papers: Whistler's twilight Thames nocturnes](https://www.tate.org.uk/research/tate-papers/39/process-temporality-and-material-experiment-in-whistlers-twilight-thames-nocturnes-of-the-1870s): painting from memory rather than observation, which is the "misremembered" brief exactly.
6. [Art UK: the enduring appeal of Grimshaw](https://artuk.org/discover/stories/moonlight-and-northern-towns-the-enduring-appeal-of-john-atkinson-grimshaw): lit shop windows spilling onto pavements; warm light used sparingly.

## Stylised cities and dioramas in three.js

7. [Windland case study (Codrops)](https://tympanus.net/codrops/2022/04/25/case-study-windland-an-immersive-three-js-experience/): a low-poly mini-city with post effects and a night mode, with notes on keeping it fast.
8. [The Sleepers (Codrops)](https://tympanus.net/codrops/2026/07/10/the-sleepers-creating-an-atmospheric-webgl-experience-with-lightweight-techniques/): atmosphere from cheap tricks. Its fog is a colour effect on materials, not volumetrics.
9. [Kage: a night walk through a mountain temple](https://raw.githubusercontent.com/MengTo/kage/main/README.md): lanterns, moon, fog and rain all built at runtime with no model files; proof that procedural night scenes can look rich.
10. [Mistwood Cottage (three.js forum)](https://discourse.threejs.org/t/mistwood-cottage-a-small-stylized-world/85649): a small stylised world with night fog, and the lesson that built-in fog has to match the sky colour.
11. [Zippy Town (three.js forum)](https://discourse.threejs.org/t/title-zippy-town-a-toy-city-with-live-traffic-day-night-lighting-and-a-scroll-driven-camera/94955): a toy city with moving traffic and day/night lighting; how small moving things make a city feel alive.
12. [Infinity Town, evening weather set (three.js forum)](https://discourse.threejs.org/t/infinity-town-evening-weather-set-three-js-infinite-town-showcase/88581): evening and weather variations over one tiled town.
13. [Littlest Tokyo (Sketchfab)](https://sketchfab.com/3d-models/littlest-tokyo-94b24a60dc1b48248de50bf087c0f042): the density and charm a single diorama block can hold; used as a model in the official three.js examples.
14. [three.js example: keyframe animation](https://threejs.org/examples/webgl_animation_keyframes.html): that diorama running in three.js with baked animation.
15. [Bruno Simon's portfolio](https://bruno-simon.com/): a toy-like world as an interface; camera feel and playful interaction.

## Procedural towns and neighbourhood composition

16. [Townscaper (browser demo)](https://oskarstalberg.com/Townscaper/): crooked, characterful houses from a small rule set; roofs and chimneys do most of the work.
17. [How Townscaper works (Game Developer)](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making): irregular grids and tile rules that produce organic streets.
18. [Creating a moody Victorian city with modular pieces (80 Level)](https://80.lv/articles/creating-a-moody-victorian-city-with-modular-pieces/): building a whole district from a small modular set and letting lighting unify it.
19. [A Victorian street at night in Unreal (80 Level)](https://80.lv/articles/learn-how-to-create-a-victorian-era-environment-in-unreal-engine): lamp-lit street composition, fog placement, where to put warm light.

## Technique: fog, light, water, scale

20. [Inigo Quilez: better fog](https://iquilezles.org/articles/fog/): height fog and sun-tinted fog in a few lines of shader; the basis for the height-fog layer.
21. [three.js example: WebGPU volumetric lighting](https://threejs.org/examples/webgpu_volume_lighting.html): the optional high-tier look for the lighthouse beam.
22. [three.js example: selective bloom](https://threejs.org/examples/webgl_postprocessing_unreal_bloom_selective.html): bloom on emissives only, for lamps and windows.
23. [three.js example: ocean shader](https://threejs.org/examples/webgl_shaders_ocean.html): reflective water with a light glitter path.
24. [Stylized water effects (Codrops)](https://tympanus.net/codrops/2025/03/04/creating-stylized-water-effects-with-react-three-fiber/): cartoon water with moving highlights, and fading the ground plane into fog.
25. [Toon water with depth fog and intersection foam (three.js forum)](https://discourse.threejs.org/t/toon-water-shader-with-depth-based-fog-and-intersection-foam/35978): foam lines where hulls and embankments meet the river.
26. [three.js example: instancing performance](https://threejs.org/examples/webgl_instancing_performance.html): instancing for houses, windows, lamps and figures.
27. [pmndrs/postprocessing](https://github.com/pmndrs/postprocessing): a maintained effects library if the high tier wants bloom, vignette and grain in one pass.

## What the references agree on

- Night scenes read through silhouette and a few warm points, not through surface detail.
- Fog colour and sky colour must be the same at the horizon.
- Small moving lights (boats, lanterns, windows) are what make a still city feel inhabited.
- A handful of rules with random variation gives more character than a large asset library.
