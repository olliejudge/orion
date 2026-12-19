<script lang="ts">
  import { onMount } from "svelte";
  import { openCityFeed, session } from "../feed/adapter";
  import type { Session } from "../feed/wire";
  import type { CityAgent, CityFeed, CitySnapshot } from "../feed/types";
  import { displayOf } from "../sim/display";
  import { SHOT_NAMES, type ShotName } from "../view/camera";
  import { CityView, type Hover, type Pick } from "../view/CityView";
  import { pickTier, touchOnly, type Tier } from "../view/tier";
  import LabelCard from "./LabelCard.svelte";
  import Login from "./Login.svelte";
  import HoodMenu from "./HoodMenu.svelte";
  import { hoodEntries, hoodFromHash, hoodHash, type HoodEntry } from "./hoods";
  import { BUILD_POLL_MS, BuildPoll, fetchBuild, VersionWatch } from "./reload";
  import SnowToggle from "./SnowToggle.svelte";
  import StatusLine from "./StatusLine.svelte";

  // `feed` replaces Orion's feed, and `standalone` drops everything that
  // needs Orion (the session, login and the star-map link): the static
  // city demo (src/city/demo) passes both. `build` is the demo's baked git
  // sha: with it, the demo polls ./version.json and reloads for a new build.
  let { feed = null, standalone = false, build = "" }: { feed?: CityFeed | null; standalone?: boolean; build?: string } = $props();
  let el: HTMLDivElement;
  let pick = $state.raw<Pick | null>(null);
  let snap = $state.raw<CitySnapshot | null>(null);
  let tier = $state<Tier | null>(null);
  let failed = $state(false);
  let sess = $state.raw<Session | null>(null);
  let sessKnown = $state(false);
  let loginOpen = $state(false);
  let hover = $state.raw<Hover | null>(null);
  let helpOpen = $state(false);
  let hoodsOpen = $state(false);
  /** The neighbourhood last flown to from the menu or a link. */
  let currentHood = $state<string | null>(null);
  // A one-line hint on the first visit only; the "?" stays for later.
  const HINT_KEY = "orion:city-keys-seen";
  let firstHint = $state(false);
  let focused: string | null = null;
  let view: CityView | null = null;
  const search = location.search;
  const shotParam = new URLSearchParams(search).get("shot");
  const shot: ShotName | null = SHOT_NAMES.find((n) => n === shotParam) ?? null;

  const totals = $derived(snap?.totals ?? { working: 0, needsOwner: 0, stuck: 0, waiting: 0 });
  // The star map takes Orion's token, which a visitor to the public city
  // lacks: offer it only where it will open. No session at all means this
  // Orion serves no city feed, so it was opened locally, with the token.
  const starMap = $derived(!standalone && sessKnown && (sess === null || sess.starMap === true));
  const touch = touchOnly();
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
    view?.focusAgent(a.id);
    hover = hoverOf(a);
  }
  /** Where a card belongs now: on its agent's lantern or its neighbourhood, as the camera moves. */
  function pickAt(p: Pick): Pick {
    const at = p.kind === "agent" ? view?.screenOf(p.agent.id) : view?.hoodScreenOf(p.project.id);
    return at ? { ...p, ...at } : p;
  }
  function onBlur(): void {
    focused = null;
    hover = null;
  }
  function openCard(a: CityAgent): void {
    const at = view?.screenOf(a.id);
    if (!at || !snap) return;
    pick = { kind: "agent", agent: a, project: snap.projects.find((p) => p.id === a.projectId) ?? null, ...at };
    view?.focusAgent(a.id);
  }
  // The neighbourhood menu: names and counts only, live as projects come and go.
  const hoods = $derived(hoodEntries(snap));

  /** Flies to a neighbourhood and names it in the URL, replacing the entry: one per pick, never one per frame. */
  function goToHood(e: HoodEntry): void {
    hoodsOpen = false;
    el.focus({ preventScroll: true });
    // Set first: under reduced motion the camera arrives before flyToHood returns.
    el.dataset.flight = "flying";
    el.dataset.flightHood = e.id;
    if (!view?.flyToHood(e.id)) {
      delete el.dataset.flight;
      return;
    }
    currentHood = e.id;
    const hash = hoodHash(e.name);
    if (location.hash !== hash) history.replaceState(history.state, "", `${location.pathname}${location.search}${hash}`);
  }
  /** Back to the city: the camera keys and Escape work there. */
  function closeHoods(): void {
    hoodsOpen = false;
    el.focus({ preventScroll: true });
  }
  const offline = $derived(snap ? snap.machines.filter((m) => !m.online).map((m) => m.name) : []);

  onMount(() => {
    if (!shot && !standalone)
      void session().then((s) => {
        sess = s;
        sessKnown = true;
      });
    let v: CityView;
    try {
      const picked = pickTier(search);
      v = view = new CityView(el, {
        tier: picked.tier,
        fixedTier: picked.forced,
        ceiling: picked.ceiling,
        shot,
        rideAt: Number(new URLSearchParams(search).get("ride") ?? 0) || 0,
        reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
      tier = v.tier;
      v.onTier = (t) => (tier = t);
      // For the e2e test and tools: where a flight to a neighbourhood stands.
      v.onFlight = (id, end) => {
        el.dataset.flight = end;
        el.dataset.flightHood = id;
        const at = end === "arrived" ? v.hoodScreenOf(id) : null;
        if (at) el.dataset.flightAt = `${Math.round(at.x)},${Math.round(at.y)}`;
        else delete el.dataset.flightAt;
      };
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
      busy: () => loginOpen || hoodsOpen || document.activeElement instanceof HTMLInputElement,
      reload: () => location.reload(),
    });
    const tick = (): void => void watch.tick();
    for (const ev of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"]) window.addEventListener(ev, input, { passive: true, capture: true });
    document.addEventListener("visibilitychange", tick);
    const ticker = setInterval(tick, 5000);
    // The static demo: its folder is swapped to each new build, which
    // writes version.json beside index.html. location.reload keeps the query.
    const poll = standalone && build && !shot ? new BuildPoll(build, watch, () => fetchBuild((u, i) => fetch(u, i))) : null;
    const checkBuild = (): void => void poll?.check();
    const pollTimer = poll ? setInterval(() => document.hidden || checkBuild(), BUILD_POLL_MS) : 0;
    if (poll) document.addEventListener("visibilitychange", checkBuild);
    // The status line follows the figure it is about.
    const follow = setInterval(() => {
      if (pick) pick = pickAt(pick);
      if (!hover || !snap) return;
      const a = snap.agents.find((x) => x.id === hover?.agent.id);
      hover = a ? hoverOf(a) : null;
    }, 200);

    // A link that names a neighbourhood (#n=<name>) opens the city there: at
    // once on the first snapshot, else by flight once the project shows up,
    // unless the visitor has taken the camera by then.
    let linked = shot ? null : location.hash;
    const followLink = (cut: boolean): void => {
      if (!linked || !snap) return;
      const id = hoodFromHash(linked, hoodEntries(snap));
      if (!id) return;
      linked = null;
      el.dataset.flight = "flying";
      el.dataset.flightHood = id;
      if (v.flyToHood(id, cut)) currentHood = id;
      else delete el.dataset.flight;
    };
    const onHash = (): void => {
      linked = location.hash;
      followLink(false);
    };
    window.addEventListener("hashchange", onHash);
    const dropLink = (): void => {
      linked = null;
    };
    el.addEventListener("pointerdown", dropLink);
    el.addEventListener("wheel", dropLink, { passive: true });

    let ready = false;
    const stop = (feed ?? openCityFeed({ search })).subscribe(
      (s) => {
        snap = s;
        v.setSnapshot(s);
        followLink(!ready);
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
      hoodsOpen = false;
    };
    const onUp = (e: PointerEvent): void => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || e.button !== 0) return;
      pick = v.pick(e.clientX, e.clientY);
      if (pick?.kind === "agent") v.focusAgent(pick.agent.id);
      else if (pick?.kind === "hood") v.focusHood(pick.project.id);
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
      const onCity = document.activeElement === el;
      const t = e.target;
      const typing = t instanceof HTMLElement && (t.isContentEditable || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement);
      if ((e.key === "n" || e.key === "N" || e.key === "/") && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !failed) {
        e.preventDefault();
        if (hoodsOpen) closeHoods();
        else {
          helpOpen = false;
          hoodsOpen = true;
        }
        return;
      }
      if (e.key === "Escape") {
        if (hoodsOpen) closeHoods();
        else if (helpOpen) helpOpen = false;
        else if (pick) pick = null;
        else if (onCity) v.tour();
      } else if (e.key === "?" && onCity) helpOpen = !helpOpen;
    };
    try {
      if (!shot && !localStorage.getItem(HINT_KEY)) {
        firstHint = true;
        localStorage.setItem(HINT_KEY, "1");
      }
    } catch {
      // Storage blocked: no hint, the "?" is still there.
    }
    const hintOff = setTimeout(() => (firstHint = false), 12_000);
    window.addEventListener("keydown", onKey);
    return () => {
      stop();
      clearInterval(ticker);
      clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", checkBuild);
      clearInterval(follow);
      clearTimeout(hintOff);
      cancelAnimationFrame(hoverFrame);
      for (const ev of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"]) window.removeEventListener(ev, input, { capture: true });
      document.removeEventListener("visibilitychange", tick);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("pointerdown", dropLink);
      el.removeEventListener("wheel", dropLink);
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("keydown", onKey);
      v.destroy();
      view = null;
    };
  });
</script>

<!-- The city takes the camera keys, so it must hold focus: an ARIA application is meant to. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="city"
  data-testid="city"
  bind:this={el}
  role="application"
  tabindex="0"
  aria-roledescription="city map"
  aria-label="Orion city: every project as a neighbourhood, every agent as a lantern"
  aria-describedby="city-keys"
></div>
<p id="city-keys" class="sr-only">
  Camera: W A S D or the arrow keys move, Q and E turn, R and F or plus and minus zoom, Shift goes faster, Home or Escape returns to the tour. N or slash opens a list of the neighbourhoods to go to. Question mark lists the keys.
</p>

{#if failed}
  <div class="note" role="alert">This browser couldn’t start WebGL, so the city can’t be drawn.{#if starMap} <a href="/stars">Open the star map</a>{/if}</div>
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
    {#if !failed}<HoodMenu entries={hoods} bind:open={hoodsOpen} current={currentHood} {touch} onPick={goToHood} onClose={closeHoods} />{/if}
    <SnowToggle />
    {#if firstHint && !helpOpen}<span class="hint" data-testid="city-keys-hint">{touch ? "drag to move · pinch to zoom and turn" : "drag to move · scroll to zoom · ? for keys"}</span>{/if}
    <button
      class="linkish help"
      data-testid="city-keys-open"
      aria-expanded={helpOpen}
      aria-controls="city-help"
      aria-label="Camera controls"
      title="Camera controls"
      onclick={() => {
        helpOpen = !helpOpen;
        if (helpOpen) hoodsOpen = false;
      }}>?</button
    >
    {#if tier}<span class="tier" title="Rendering quality, picked from this machine's frame times">{tier}</span>{/if}
    {#if starMap}<a href="/stars" data-testid="stars-link">star map</a>{/if}
  </nav>
{/if}

{#if helpOpen && !shot}
  <div id="city-help" class="help-panel" data-testid="city-help" role="region" aria-label="Camera controls">
    <dl>
      <dt><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows</dt>
      <dd>move</dd>
      <dt><kbd>Q</kbd> <kbd>E</kbd></dt>
      <dd>turn</dd>
      <dt><kbd>R</kbd> <kbd>F</kbd> or <kbd>+</kbd> <kbd>−</kbd></dt>
      <dd>zoom in, out</dd>
      <dt><kbd>Shift</kbd></dt>
      <dd>faster</dd>
      <dt><kbd>Home</kbd> or <kbd>Esc</kbd></dt>
      <dd>back to the tour</dd>
      <dt><kbd>N</kbd> or <kbd>/</kbd></dt>
      <dd>go to a neighbourhood: arrows and <kbd>Enter</kbd> pick</dd>
      <dt>drag</dt>
      <dd>move</dd>
      <dt>right-drag, <kbd>Ctrl</kbd>/<kbd>Alt</kbd>-drag</dt>
      <dd>turn and tilt</dd>
      <dt>scroll, pinch</dt>
      <dd>zoom</dd>
      <dt>touch</dt>
      <dd>one finger moves; two pinch and twist</dd>
      <dt>click a lantern or a neighbourhood</dt>
      <dd>go there</dd>
    </dl>
    <p>The tour comes back after half a minute without input. Click the city first for the keys.</p>
  </div>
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
  .city:focus {
    outline: none;
  }
  .city:focus-visible {
    outline: 1px solid rgba(230, 226, 207, 0.35);
    outline-offset: -3px;
  }
  .sr-only {
    position: fixed;
    width: 1px;
    height: 1px;
    margin: 0;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .help {
    width: 16px;
    height: 16px;
    border: 1px solid rgba(230, 226, 207, 0.3);
    border-radius: 50%;
    line-height: 14px;
    text-align: center;
    font-size: 10.5px;
  }
  .help:focus-visible {
    outline: 1px solid #e6e2cf;
  }
  .hint {
    opacity: 0.8;
    animation: hint-out 1.2s ease 10s forwards;
  }
  @keyframes hint-out {
    to {
      opacity: 0;
    }
  }
  .help-panel {
    position: fixed;
    right: 18px;
    bottom: 38px;
    max-width: 300px;
    padding: 10px 14px;
    background: rgba(7, 11, 28, 0.82);
    border: 1px solid rgba(230, 226, 207, 0.14);
    border-radius: 6px;
    color: rgba(230, 226, 207, 0.78);
    font: 11.5px/1.5 Georgia, serif;
  }
  .help-panel dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 12px;
    margin: 0;
  }
  .help-panel dt {
    color: #e6e2cf;
  }
  .help-panel dd {
    margin: 0;
  }
  .help-panel p {
    margin: 8px 0 0;
    opacity: 0.7;
  }
  kbd {
    display: inline-block;
    min-width: 1.1em;
    padding: 0 3px;
    margin-right: 2px;
    border: 1px solid rgba(230, 226, 207, 0.25);
    border-radius: 3px;
    font: 10.5px ui-monospace, Menlo, monospace;
    text-align: center;
  }
  @media (prefers-reduced-motion: reduce) {
    .hint {
      animation: none;
    }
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
  /* Phones: the title wraps instead of running off the screen, text is
     readable at arm's length, and every control is a finger-sized target. */
  @media (max-width: 640px), (pointer: coarse) {
    .title {
      top: 12px;
      left: 14px;
      right: 14px;
      flex-wrap: wrap;
      row-gap: 2px;
    }
    .sub,
    .counts {
      font-size: 14px;
    }
    .links {
      left: 10px;
      right: 10px;
      bottom: 8px;
      flex-wrap: wrap;
      justify-content: flex-end;
      align-items: center;
      gap: 4px 10px;
      font-size: 15px;
    }
    .links a,
    .linkish {
      padding: 10px 6px;
    }
    .help {
      width: 32px;
      height: 32px;
      padding: 0;
      line-height: 30px;
      font-size: 16px;
    }
    .tier {
      font-size: 13px;
    }
    .help-panel {
      left: 12px;
      right: 12px;
      bottom: 64px;
      max-width: none;
      font-size: 14px;
    }
    kbd {
      font-size: 13px;
    }
  }
</style>
