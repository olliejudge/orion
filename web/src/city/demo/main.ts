// The static city demo's entry (pnpm -C web city:demo, vite.demo.config.ts):
// the city's own app, public view only, playing a bundled replay of the
// synthetic city's feed. Nothing here talks to Orion. Never imported by the
// production entry (src/main.ts), so it stays out of Orion's bundle.

import { mount } from "svelte";
import CityApp from "../ui/CityApp.svelte";
import { parseReplay, replayFeed } from "./replay";
import recording from "./synthetic-public.jsonl?raw";

const target = document.getElementById("app");
if (!target) throw new Error("#app element missing");
const still = new URLSearchParams(location.search).has("still");
mount(CityApp, { target, props: { feed: replayFeed(parseReplay(recording), { still }), standalone: true } });
