// The static city demo's entry (pnpm -C web city:demo, vite.demo.config.ts):
// the city's own app, public view only, playing a bundled replay of the
// synthetic city's feed. Nothing here talks to Orion; the page only polls
// its own folder's version.json, to reload when a new build is served. Never imported by the
// production entry (src/main.ts), so it stays out of Orion's bundle.

import { mount } from "svelte";
import CityApp from "../ui/CityApp.svelte";
import { parseReplay, replayFeed } from "./replay";
import recording from "./synthetic-public.jsonl?raw";

// The git sha scripts/city-demo.mjs bakes in (absent under a plain vite run).
declare const __CITY_DEMO_SHA__: string | undefined;
const build = typeof __CITY_DEMO_SHA__ === "string" ? __CITY_DEMO_SHA__ : "";

const target = document.getElementById("app");
if (!target) throw new Error("#app element missing");
const still = new URLSearchParams(location.search).has("still");
mount(CityApp, { target, props: { feed: replayFeed(parseReplay(recording), { still }), standalone: true, build } });
