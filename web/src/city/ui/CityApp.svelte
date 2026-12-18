<script lang="ts">
  import { onMount } from "svelte";
  import { openCityFeed, session } from "../feed/adapter";
  import type { Session } from "../feed/wire";
  import type { CityAgent, CityFeed, CitySnapshot } from "../feed/types";
  import { displayOf } from "../sim/display";
  import { SHOT_NAMES, type ShotName } from "../view/camera";
  import { CityView, type Hover, type Pick } from "../view/CityView";
  import { pickTier, type Tier } from "../view/tier";
  import LabelCard from "./LabelCard.svelte";
  import Login from "./Login.svelte";
  import { VersionWatch } from "./reload";
  import SnowToggle from "./SnowToggle.svelte";
  import StatusLine from "./StatusLine.svelte";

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
  let hover = $state.raw<Hover | null>(null);
  let focused: string | null = null;
  let view: CityView | null = null;
  const search = location.search;
  const shotParam = new URLSearchParams(search).get("shot");
  const shot: ShotName | null = SHOT_NAMES.find((n) => n === shotParam) ?? null;

  const totals = $derived(snap?.totals ?? { working: 0, needsOwner: 0, stuck: 0, waiting: 0 });
  const privateView = $derived(!standalone && (sess?.private === true || snap?.demo === true));
  // The keyboard's way to the figures: the most urgent first.
  const URGENCY: Record<string, number> = { owner: 0, stuck: 1, waiting: 2, working: 3, finished: 4, idle: 5, offline: 6 };
  const focusable = $derived(snap ? [...snap.agents].sort((a, b) => (URGENCY[displayOf(a).key] ?? 9) - (URGENCY[displayOf(b).key] ?? 9) || a.name.localeCompare(b.name)) : []);

  /** The status line for an agent, at its lantern. */
  function hoverOf(a: CityAgent): Hover | null {
    const at = view?.screenOf(a.id);
    return at ? { agent: a, display: view?.displayOf(a.id) ?? displayOf(a), ...at } : null;
  }
  function onFocus(a: CityAgent): void {
    focused = a.id;
    hover = hoverOf(a);
  }
  function onBlur(): void {
    focused = null;
    hover = null;
  }
  function openCard(a: CityAgent): void {
    const at = view?.screenOf(a.id);
    if (!at || !snap) return;
    pick = { kind: "agent", agent: a, project: snap.projects.find((p) => p.id === a.projectId) ?? null, ...at };
  }
  const offline = $derived(snap ? snap.machines.filter((m) => !m.online).map((m) => m.name) : []);

  onMount(() => {
    if (!shot && !standalone) void session().then((s) => (sess = s));
    let v: CityView;
    try {
      const picked = pickTier(search);
      v = view = new CityView(el, {
        tier: picked.tier,
        fixedTier: picked.forced,
        ceiling: picked.ceiling,
        shot,
        reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
      tier = v.tier;
      v.onTier = (t) => (tier = t);
    } catch (err) {
      console.error("Orion: could not start the city", err);
      failed = true;
      return;
    }
    // A redeployed Orion reloads the page at a quiet moment (ui/reload.ts).
    let lastInput = performance.now();
    const input = (): void => {
      lastInput = performance.now();
    };
    const watch = new VersionWatch({
      hidden: () => document.hidden,
      idleMs: () => Math.min(performance.now() - lastInput, v.idle().ms),
      busy: () => loginOpen || document.activeElement instanceof HTMLInputElement,
      reload: () => location.reload(),
    });
    const tick = (): void => void watch.tick();
    for (const ev of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"]) window.addEventListener(ev, input, { passive: true, capture: true });
    document.addEventListener("visibilitychange", tick);
    const ticker = setInterval(tick, 5000);
    // The status line follows the figure it is about.
    const follow = setInterval(() => {
      if (!hover || !snap) return;
      const a = snap.agents.find((x) => x.id === hover?.agent.id);
      hover = a ? hoverOf(a) : null;
    }, 200);

    let ready = false;
    const stop = (feed ?? openCityFeed({ search })).subscribe(
      (s) => {
        snap = s;
        v.setSnapshot(s);
        // The static demo has no Orion to redeploy.
        if (!s.demo && !shot && !standalone) watch.see(s.version);
        if (!ready) {
          ready = true;
          if (shot)
            void v.still().then(() => {
              document.documentElement.dataset.cityReady = "1";
            });
          else v.start();
        }
      },
      (e) => v.event(e),
    );
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent): void => {
      down = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent): void => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || e.button !== 0) return;
      pick = v.pick(e.clientX, e.clientY);
    };
    let hoverFrame = 0;
    const onMove = (e: PointerEvent): void => {
      if (focused || e.buttons !== 0 || e.pointerType === "touch") return;
      cancelAnimationFrame(hoverFrame);
      hoverFrame = requestAnimationFrame(() => (hover = v.hover(e.clientX, e.clientY)));
    };
    const onLeave = (): void => {
      if (!focused) hover = null;
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") pick = null;
    };
    window.addEventListener("keydown", onKey);
    return () => {
      stop();
      clearInterval(ticker);
      clearInterval(follow);
      cancelAnimationFrame(hoverFrame);
      for (const ev of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"]) window.removeEventListener(ev, input, { capture: true });
      document.removeEventListener("visibilitychange", tick);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("keydown", onKey);
      v.destroy();
      view = null;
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
      <span class="sub">{snap.projects.length} neighbourhoods{#if offline.length} · {offline.join(", ")} away{/if}</span>
      <span class="counts" data-testid="city-counts">
        <span data-testid="city-count-working">{totals.working} working</span>
        · <span class:owner={totals.needsOwner > 0} data-testid="city-count-owner">{totals.needsOwner} waiting on you</span>
        · <span class:stuck={totals.stuck > 0} data-testid="city-count-stuck">{totals.stuck} stuck</span>
      </span>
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

{#if hover}
  <StatusLine agent={hover.agent} display={hover.display} x={hover.x} y={hover.y} {privateView} />
{/if}

{#if pick}
  <LabelCard {pick} {privateView} onClose={() => (pick = null)} />
{/if}

{#if !shot && snap}
  <ul class="agents" aria-label="Agents, the ones that need you first">
    {#each focusable as a (a.id)}
      <li><button onfocus={() => onFocus(a)} onblur={onBlur} onclick={() => openCard(a)}>{a.name}</button></li>
    {/each}
  </ul>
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
  .counts {
    font-size: 12.5px;
    opacity: 0.7;
  }
  .counts .owner {
    color: #ffb04a;
    opacity: 1;
  }
  .counts .stuck {
    color: #ff3b3b;
  }
  /* Off screen until focused: the keyboard's way to each figure's status line. */
  .agents {
    position: fixed;
    left: 0;
    bottom: 0;
    margin: 0;
    padding: 0;
    list-style: none;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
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
