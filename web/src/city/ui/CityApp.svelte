<script lang="ts">
  import { onMount } from "svelte";
  import { openCityFeed, session } from "../feed/adapter";
  import type { Session } from "../feed/wire";
  import type { CityFeed, CitySnapshot } from "../feed/types";
  import { SHOT_NAMES, type ShotName } from "../view/camera";
  import { CityView, type Pick } from "../view/CityView";
  import { pickTier, type Tier } from "../view/tier";
  import LabelCard from "./LabelCard.svelte";
  import Login from "./Login.svelte";
  import SnowToggle from "./SnowToggle.svelte";

  // `feed` replaces Orion's feed, and `standalone` drops everything that
  // needs Orion (the session, login and the star-map link): the static
  // city demo (src/city/demo) passes both.
  let { feed = null, standalone = false }: { feed?: CityFeed | null; standalone?: boolean } = $props();
  let el: HTMLDivElement;
  let pick = $state.raw<Pick | null>(null);
  let snap = $state.raw<CitySnapshot | null>(null);
  let tier = $state<Tier | null>(null);
  let failed = $state(false);
  let sess = $state.raw<Session | null>(null);
  let loginOpen = $state(false);
  const search = location.search;
  const shotParam = new URLSearchParams(search).get("shot");
  const shot: ShotName | null = SHOT_NAMES.find((n) => n === shotParam) ?? null;

  const working = $derived(snap ? snap.agents.filter((a) => a.state === "working").length : 0);
  const offline = $derived(snap ? snap.machines.filter((m) => !m.online).map((m) => m.name) : []);

  onMount(() => {
    if (!shot && !standalone) void session().then((s) => (sess = s));
    let view: CityView;
    try {
      const picked = pickTier(search);
      view = new CityView(el, {
        tier: picked.tier,
        fixedTier: picked.forced,
        ceiling: picked.ceiling,
        shot,
        reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
      tier = view.tier;
      view.onTier = (t) => (tier = t);
    } catch (err) {
      console.error("Orion: could not start the city", err);
      failed = true;
      return;
    }
    let ready = false;
    const stop = (feed ?? openCityFeed({ search })).subscribe(
      (s) => {
        snap = s;
        view.setSnapshot(s);
        if (!ready) {
          ready = true;
          if (shot)
            void view.still().then(() => {
              document.documentElement.dataset.cityReady = "1";
            });
          else view.start();
        }
      },
      (e) => view.event(e),
    );
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent): void => {
      down = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent): void => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || e.button !== 0) return;
      pick = view.pick(e.clientX, e.clientY);
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") pick = null;
    };
    window.addEventListener("keydown", onKey);
    return () => {
      stop();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey);
      view.destroy();
    };
  });
</script>

<div class="city" data-testid="city" bind:this={el} role="img" aria-label="Orion city: every project as a neighbourhood, every agent as a lantern"></div>

{#if failed}
  <div class="note" role="alert">This browser couldn’t start WebGL, so the city can’t be drawn.{#if !standalone} <a href="/stars">Open the star map</a>{/if}</div>
{/if}

{#if !shot}
  <header class="title">
    <span class="name">Orion</span>
    {#if snap}
      <span class="sub">{snap.projects.length} neighbourhoods · {working} at work{#if offline.length} · {offline.join(", ")} away{/if}</span>
    {/if}
    {#if snap?.demo}<span class="chip" data-testid="city-demo">demo city</span>{/if}
  </header>
  <nav class="links">
    {#if sess?.private}
      <Login private onDone={() => location.reload()} />
    {:else if sess?.loginEnabled && !snap?.demo}
      {#if loginOpen}
        <Login private={false} onDone={() => location.reload()} onCancel={() => (loginOpen = false)} />
      {:else}
        <button class="linkish" data-testid="city-login-open" onclick={() => (loginOpen = true)}>log in</button>
      {/if}
    {/if}
    <SnowToggle />
    {#if tier}<span class="tier" title="Rendering quality, picked from this machine's frame times">{tier}</span>{/if}
    {#if !standalone}<a href="/stars" data-testid="stars-link">star map</a>{/if}
  </nav>
{/if}

{#if pick}
  <LabelCard {pick} privateView={!standalone && (sess?.private === true || snap?.demo === true)} onClose={() => (pick = null)} />
{/if}

<style>
  :global(html),
  :global(body) {
    margin: 0;
    background: #070b1c;
    overflow: hidden;
  }
  .city {
    position: fixed;
    inset: 0;
    cursor: grab;
  }
  .city:active {
    cursor: grabbing;
  }
  .title {
    position: fixed;
    top: 16px;
    left: 20px;
    display: flex;
    align-items: baseline;
    gap: 12px;
    color: #e6e2cf;
    font-family: Georgia, "Times New Roman", serif;
    pointer-events: none;
    text-shadow: 0 1px 8px rgba(0, 0, 0, 0.6);
  }
  .name {
    font-size: 20px;
    letter-spacing: 0.06em;
  }
  .sub {
    font-size: 12.5px;
    opacity: 0.7;
  }
  .chip {
    font-size: 11px;
    padding: 1px 8px;
    border: 1px solid rgba(127, 230, 196, 0.4);
    border-radius: 9px;
    color: #7fe6c4;
  }
  .links {
    position: fixed;
    right: 18px;
    bottom: 14px;
    display: flex;
    gap: 12px;
    font: 11.5px Georgia, serif;
    color: rgba(230, 226, 207, 0.45);
  }
  .links a {
    color: rgba(230, 226, 207, 0.5);
    text-decoration: none;
  }
  .linkish {
    border: 0;
    padding: 0;
    background: none;
    font: inherit;
    color: rgba(230, 226, 207, 0.5);
    cursor: pointer;
  }
  .linkish:hover,
  .links a:hover {
    color: #e6e2cf;
  }
  .note {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    color: #e6e2cf;
    font: 14px Georgia, serif;
  }
  .note a {
    color: #7fe6c4;
  }
</style>
