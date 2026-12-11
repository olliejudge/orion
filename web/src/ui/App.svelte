<script lang="ts">
  import { onMount } from "svelte";
  import { servedBuildChanged } from "../build";
  import { connect, repoIdentity, type Connection, type ConnectionStatus } from "../connection";
  import { directoryEntries, isExcluded, loadExcluded, nearestVisibleAncestor, saveExcluded } from "../layout/exclude";
  import { computeFrame, freeArea } from "../layout/frame";
  import { Linger } from "../layout/linger";
  import { buildTree } from "../layout/nodes";
  import type { Circle } from "../layout/pack";
  import { behindStub, foldersToOpen } from "../layout/opener";
  import { nearestShown } from "../layout/shown";
  import type { Snapshot, WorktreeId } from "../protocol";
  import { labelNames } from "../render/geometry";
  import { MapRenderer } from "../render/MapRenderer";
  import { RectRenderer } from "../render/RectRenderer";
  import { isPacked, type MapView, type ViewKind } from "../render/view";
  import { computeRectFrame, TREEMAP_HEADER_PX } from "../layout/rects";
  import { SHIMMER_MS } from "../render/scene";
  import { RepoStore, type Change, type RepoState } from "../store";
  import Activity from "./Activity.svelte";
  import Breadcrumbs from "./Breadcrumbs.svelte";
  import { FrameCoalescer } from "./coalesce";
  import DirFilter from "./DirFilter.svelte";
  import { keyAction } from "./keys";
  import Legend from "./Legend.svelte";
  import LivePill from "./LivePill.svelte";
  import MapKey from "./MapKey.svelte";
  import { decodeLocation, HashSync } from "./location";
  import {
    crumbsSlot,
    dirFilterTreeMaxHeight,
    hoverTip,
    mapInsets,
    rectInsets,
    shownFolder,
    stackFootprint,
    type CrumbsSize,
    type Footprint,
    type HoverTarget,
    type TooltipInfo,
  } from "./models";
  import { clickTarget, crumbs, doubleClickTarget, navigateTarget, stepIn, upOne } from "./nav";
  import { setNavigateHandler } from "./navigate";
  import { applyTheme, loadTheme, saveTheme, type Theme } from "./theme";
  import Tooltip from "./Tooltip.svelte";
  import { keyColorIndex, loadView, nextView, saveView } from "./view";
  import ViewSwitch from "./ViewSwitch.svelte";

  const DIRFILTER_GAP = 8; // gap between the map key and the filter panel stacked above it
  const FIRST_MAP_MARK = "orion:first-map"; // performance mark: the first map handed to the renderer

  const NO_CHANGE: Change = { kind: "patch", merged: [] };

  const store = new RepoStore();
  let repo: RepoState | null = $state.raw(null);
  let status: ConnectionStatus = $state("connecting");
  let theme: Theme = $state(loadTheme());
  // Bubbles and Stars zoom with a camera; the rectangle views re-lay out the folder in view to fill the map.
  let view: ViewKind = $state(loadView());
  let isolated: WorktreeId | null = $state(null);
  let now = $state(Date.now());
  let tip: { info: TooltipInfo; x: number; y: number } | null = $state.raw(null);
  let noWebGL = $state(false);
  let legendBox: Footprint = $state.raw({ width: 0, height: 0 });
  let keyBox: Footprint = $state.raw({ width: 0, height: 0 });
  let dirFilterBox: Footprint = $state.raw({ width: 0, height: 0 });
  let pillX: number | null = $state(null); // centre of the map's free area
  let viewW = $state(0);
  let viewH = $state(0);
  let crumbsBox: CrumbsSize = $state.raw({ full: 0, min: 0 });
  // The breadcrumbs keep clear of the legend (and Vision's activity panel).
  const crumbsAt = $derived(viewW > 0 ? crumbsSlot(theme, viewW, legendBox, pillX, crumbsBox) : null);
  // The map key and the folder filter both live bottom-left, stacked: mapInsets
  // (and the filter's own position) treat them as one combined obstacle.
  const bottomLeftBox = $derived(stackFootprint(keyBox, dirFilterBox, DIRFILTER_GAP));
  const dirFilterLift = $derived(keyBox.height > 0 ? keyBox.height + DIRFILTER_GAP : 0);
  // Caps the open filter's scrolling tree so it can never grow into the
  // legend above it, however tall the legend gets (more worktrees), however
  // the window is sized, and whichever way the map key (above `dirFilterLift`
  // folds in) is toggled.
  const dirFilterTreeMax = $derived(viewH > 0 ? dirFilterTreeMaxHeight(viewH, legendBox, dirFilterLift) : undefined);

  // Directories hidden from the map, persisted per repo (see layout/exclude.ts).
  let excluded: ReadonlySet<string> = $state.raw(new Set());
  let excludedFor: string | null = null; // the repo name `excluded` was loaded for
  const dirs = $derived(repo ? directoryEntries(buildTree(repo)) : []);

  function setExcluded(next: Set<string>): void {
    excluded = next;
    if (repo) saveExcluded(repo.repo.name, next);
  }

  let mapEl: HTMLDivElement;
  let renderer: MapView | null = null;
  let layout: Map<string, Circle> = $state.raw(new Map());
  // Folder names as the map shows them: the navigation levels (see nav.ts).
  let labels: Map<string, string> = $state.raw(new Map());
  let zoomPath = $state(""); // the folder in view: the last zoom target, or the focus after free zoom/pan
  let beforeClick = ""; // the folder in view before a double click's first click
  let scale = 1;
  let hovered: string | null = null; // the activity row's path under the pointer
  let mapHover: HoverTarget | null = null; // the map's path under the pointer (drives the tooltip)
  let locationSync: HashSync | null = null; // keeps the URL hash following zoomPath (see location.ts)
  let restoredHash = false; // the hash is read back at most once, on the first layout (see relayout)
  let conn: Connection | null = null;
  let markedMap = false;
  // Collapsed folders asked for on this connection (see openWanted); a new snapshot starts over.
  // Plain bookkeeping that nothing renders, so a SvelteSet's reactivity would be wasted.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const requested = new Set<string>();
  // A navigation whose target is still inside a collapsed folder: each
  // relayout zooms on toward it as folders open, until the user moves
  // elsewhere (zoomPath leaves `at`) or nothing collapsed is in the way.
  let chase: { goal: string; at: string; resolve: (l: Map<string, Circle>) => string } | null = null;
  // Relayouts (patches, resizes, theme and linger changes) run at most once per frame.
  const queue = new FrameCoalescer((c) => {
    try {
      relayout(c);
    } catch (err) {
      console.error("Orion: could not update the map", err);
    }
  });
  // Just-merged paths stay in the layout (even if now too small to show)
  // until their shimmer ends, so a merge never reads as a deletion.
  const linger = new Linger(SHIMMER_MS);
  let lingerTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => {
    applyTheme(theme);
    saveTheme(theme);
    renderer?.setTheme(theme);
    queue.request(NO_CHANGE); // the map's free area depends on the theme
  });

  $effect(() => {
    void legendBox; // the map keeps clear of the legend and the key/filter stack (see mapInsets)
    void bottomLeftBox;
    queue.request(NO_CHANGE);
  });

  $effect(() => {
    void excluded; // toggling a folder re-lays out the map like any other node-set change
    queue.request(NO_CHANGE);
  });

  $effect(() => {
    // Read `isolated` unconditionally: behind `renderer?.` it would not be
    // read while the renderer is starting, and the effect would never rerun.
    const id = isolated;
    renderer?.isolate(id);
  });

  $effect(() => {
    // A repo loads its own remembered exclusions once its name is known (a
    // reconnect that lands on a different repo reloads the page first, see
    // App's onSnapshot below, so `repo.repo.name` is stable for the rest of
    // this page's life).
    const name = repo?.repo.name;
    if (name !== undefined && name !== excludedFor) {
      excludedFor = name;
      excluded = loadExcluded(name);
    }
  });

  $effect(() => {
    // If the zoom focus just became (or already was, on load) excluded, back
    // out to the nearest ancestor still on the map. This is a correction, not
    // a navigation: it replaces the URL in place rather than pushing, so
    // hiding the folder you're in doesn't add a history entry.
    const ex = excluded;
    if (isExcluded(zoomPath, ex)) {
      const target = nearestVisibleAncestor(zoomPath, ex);
      zoom(target);
      locationSync?.replaceNow(target);
    }
  });

  /** The current view's frame for state `s` in a w×h map. */
  function frameFor(s: RepoState, w: number, h: number): ReturnType<typeof computeFrame> {
    return isPacked(view)
      ? computeFrame(s, w, h, scale, mapInsets(theme, w, h, legendBox, bottomLeftBox), linger.paths(), excluded)
      : computeRectFrame(s, view, zoomPath, w, h, rectInsets(theme, w, h, legendBox, bottomLeftBox), linger.paths(), excluded);
  }

  function relayout(change: Change): void {
    const s = store.state;
    if (!s || !renderer) return;
    const w = mapEl.clientWidth;
    const h = mapEl.clientHeight;
    if (w <= 0 || h <= 0) return; // nothing to lay out into (d3's pack throws on an empty rect)
    const f = frameFor(s, w, h);
    layout = f.layout;
    labels = labelNames(f.layout);
    pillX = (f.free.x0 + f.free.x1) / 2;
    renderer.setFreeArea(f.free, freeArea(w, h, rectInsets(theme, w, h, legendBox, bottomLeftBox)));
    renderer.update(f.layout, f.visuals, change);
    if (!markedMap && f.layout.size > 1) {
      markedMap = true;
      performance.mark(FIRST_MAP_MARK); // read by the e2e load test (e2e/scale.spec.ts)
    }
    if (!restoredHash) {
      restoredHash = true;
      restoreFromHash();
    }
    followChase(s);
    openWanted();
    highlight(hovered); // what stands in for the hovered path may have changed
    tip = hoverTip(s, layout, mapHover, zoomPath, excluded); // the file under a still pointer may have changed
  }

  /**
   * Reads the URL hash back once the first layout exists. Falls back to the
   * nearest existing, visible ancestor if the path is gone or the Folders
   * filter currently hides it — restoring a link never un-hides anything
   * (see navigateTo's `revealAndLayout`, below, for the one entry point that
   * does).
   */
  function restoreFromHash(): void {
    const decoded = decodeLocation(location.hash);
    if (decoded === null) return; // no location in the URL: stay home
    const target = decoded === "" ? "" : (nearestShown(decoded, layout) ?? "");
    zoom(target);
    if (target === decoded) locationSync?.sync(target);
    else locationSync?.replaceNow(target);
    startChase(decoded, target, (l) => nearestShown(decoded, l) ?? "");
  }

  /** Keeps heading for `goal` (see `chase`) if a collapsed folder stands in its way. */
  function startChase(goal: string, at: string, resolve: (l: Map<string, Circle>) => string): void {
    const s = store.state;
    chase = s && goal !== "" && behindStub(s, goal, layout) ? { goal, at, resolve } : null;
  }

  function followChase(s: RepoState): void {
    if (!chase) return;
    if (zoomPath !== chase.at) {
      chase = null; // the user went elsewhere meanwhile
      return;
    }
    const target = chase.resolve(layout);
    if (target !== chase.at) {
      chase.at = target;
      zoom(target);
      locationSync?.replaceNow(target);
    }
    if (!behindStub(s, chase.goal, layout)) chase = null;
  }

  /**
   * Summary mode: asks the server to open the collapsed folders that are now
   * big enough on screen to show their contents, or that hold the folder in
   * view or a navigation's goal (see foldersToOpen).
   */
  function openWanted(): void {
    const s = store.state;
    if (!s || !conn || !renderer || s.stubs.size === 0) return;
    const focus = chase ? [chase.goal, zoomPath] : [zoomPath];
    const want = foldersToOpen(s, layout, isPacked(view) ? scale : 1, renderer.visibleRect(), focus, requested);
    if (want.length > 0 && conn.open(want)) for (const p of want) requested.add(p);
  }

  /**
   * If `path` sits behind a folder the Folders filter hides, un-hides it and
   * returns a layout that already reflects that, so an explicit jump —
   * `navigateTo`, e.g. an Activity row, or `/` search once it lands — goes
   * exactly there instead of landing on the nearest ancestor the filter
   * still shows (`excluded` itself only takes effect on the next relayout,
   * which is too late for the zoom this same turn is about to make).
   * Otherwise returns the current layout unchanged. Unlike navigateTo, a
   * *stored* location (restoreFromHash, popstate/hashchange) never reveals:
   * hiding the folder you're in and pressing Back should land you on the
   * ancestor the filter still shows, not silently undo your filter choice.
   */
  function revealAndLayout(path: string): Map<string, Circle> {
    if (path === "" || !isExcluded(path, excluded)) return layout;
    setExcluded(new Set([...excluded].filter((dir) => dir !== path && !path.startsWith(`${dir}/`))));
    const s = store.state;
    const w = mapEl?.clientWidth ?? 0;
    const h = mapEl?.clientHeight ?? 0;
    if (!s || w <= 0 || h <= 0) return layout;
    return frameFor(s, w, h).layout;
  }

  // A file inside a collapsed folder is highlighted as the folder's aggregate.
  function highlight(path: string | null): void {
    hovered = path;
    renderer?.highlight(path === null ? null : nearestShown(path, layout));
  }

  function scheduleLinger(): void {
    if (lingerTimer !== null) clearTimeout(lingerTimer);
    lingerTimer = null;
    const next = linger.nextExpiry();
    if (next === null) return;
    lingerTimer = setTimeout(
      () => {
        lingerTimer = null;
        if (linger.expire(performance.now())) queue.request(NO_CHANGE);
        scheduleLinger();
      },
      Math.max(0, next - performance.now()) + 20,
    );
  }

  function onChange(s: RepoState, change: Change): void {
    // A throw here would unwind into the socket handler and freeze the map.
    try {
      repo = s;
      // A worktree that went away can't stay isolated (everything would stay dimmed).
      if (isolated !== null && !s.worktrees.has(isolated)) isolated = null;
      if (change.merged.length > 0) {
        linger.add(change.merged, performance.now());
        scheduleLinger();
      }
      queue.request(change);
    } catch (err) {
      console.error("Orion: could not apply an update", err);
    }
  }

  function zoom(path: string): void {
    zoomPath = path;
    renderer?.zoomTo(path);
    // The rectangle views have no camera: the folder in view is laid out afresh to fill the map.
    if (!isPacked(view)) queue.request(NO_CHANGE);
  }

  function setView(v: ViewKind): void {
    if (v === view) return;
    view = v;
    saveView(v);
    scale = 1;
    startRenderer();
  }

  /** A discrete navigation (click, double-click, a breadcrumb, Esc, an Activity row, navigateTo): zooms and pushes a history entry. */
  function goTo(path: string): void {
    zoom(path);
    locationSync?.push(path);
  }

  function toggleFullscreen(): void {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  function onKey(e: KeyboardEvent): void {
    const action = keyAction(e);
    if (action === "theme") theme = theme === "vision" ? "night" : "vision";
    else if (action === "view") {
      // A keyboard switch: don't leave a focus ring on the switch button that was last clicked.
      const el = document.activeElement;
      if (el instanceof HTMLElement && el.closest("[data-testid='view-switch']")) el.blur();
      setView(nextView(view));
    }
    else if (action === "zoomOut") {
      // Esc backs out one step: first the isolation, then the zoom.
      if (isolated !== null) isolated = null;
      else goTo(upOne(zoomPath, layout, labels));
    }
    else if (action === "fullscreen") toggleFullscreen();
    // + / = steps in toward the folder under the pointer, or the largest
    // child of the folder in view when the pointer isn't over the map.
    else if (action === "zoomIn") goTo(stepIn(mapHover?.path ?? null, layout, labels, zoomPath));
    else if (action === "home") goTo("");
    else if (action === "back") history.back();
    else if (action === "forward") history.forward();
  }

  let rendererGen = 0; // bumped per renderer, so a slow init of a replaced one is dropped

  /** (Re)creates the renderer for the current view, replacing any running one. */
  function startRenderer(): void {
    const gen = ++rendererGen;
    const old = renderer;
    renderer = null;
    old?.destroy();
    const r: MapView = isPacked(view) ? new MapRenderer(mapEl, view) : new RectRenderer(mapEl, view, { headerPx: TREEMAP_HEADER_PX, rootName: () => repo?.repo.name ?? "" });
    r.init().then(
      () => {
        if (gen !== rendererGen) {
          r.destroy();
          return;
        }
        renderer = r;
        noWebGL = false;
        r.setTheme(theme);
        r.isolate(isolated);
        r.onZoom((k) => {
          scale = k;
          // Culling follows the camera without a frame's lag.
          queue.request(NO_CHANGE);
          queue.flush();
        });
        r.onClick((path) => {
          beforeClick = zoomPath;
          goTo(clickTarget(path, layout, labels, zoomPath));
        });
        r.onDoubleClick((path) => goTo(doubleClickTarget(path, layout, labels, beforeClick)));
        // Free camera moves (wheel zoom, drag) update the hash in place, debounced (see location.ts).
        r.onFocus((path) => {
          zoomPath = path;
          locationSync?.replace(path);
          openWanted();
        });
        r.onHover((path, at) => {
          mapHover = path === null ? null : { path, at };
          tip = hoverTip(repo, layout, mapHover, zoomPath, excluded);
        });
        queue.request({ kind: "snapshot", merged: [] });
        if (zoomPath !== "") r.zoomTo(zoomPath);
      },
      (err: unknown) => {
        if (gen !== rendererGen) return;
        // Pixi found no usable WebGL, WebGPU or canvas context (or failed to
        // start one): say so instead of leaving a blank page. The panels still work.
        console.error("Orion: could not start the map renderer", err);
        noWebGL = true;
      },
    );
  }

  onMount(() => {
    let disposed = false;
    const off = store.subscribe(onChange);
    // Relative times ("2 min ago") follow the clock, but not while the tab is hidden.
    const tick = setInterval(() => {
      if (!document.hidden) now = Date.now();
    }, 5000);
    const onResize = (): void => queue.request(NO_CHANGE);
    let stop = (): void => {};
    locationSync = new HashSync(decodeLocation(location.hash) ?? "");
    // The browser changed the URL itself (Back/Forward, or a hand-edited
    // hash): zoom to match without pushing a new entry (see location.ts). A
    // path the Folders filter now hides (or that's simply gone) resolves to
    // the nearest ancestor still shown, same as restoreFromHash — landing on
    // a stale hash from before you hid a folder must not silently reveal it.
    const onLocationChange = (): void => {
      const decoded = decodeLocation(location.hash);
      // The browser already wrote `decoded` (that's what just changed);
      // record it before deciding whether to correct it further, or
      // `replaceNow` below could wrongly no-op against a stale `#written`
      // left over from an earlier, unrelated write.
      if (decoded !== null) locationSync?.sync(decoded);
      const target = decoded === null || decoded === "" ? "" : (nearestShown(decoded, layout) ?? "");
      zoom(target);
      if (decoded !== null && target !== decoded) locationSync?.replaceNow(target);
      else locationSync?.sync(target);
      if (decoded !== null) startChase(decoded, target, (l) => nearestShown(decoded, l) ?? "");
      openWanted();
    };
    window.addEventListener("popstate", onLocationChange);
    window.addEventListener("hashchange", onLocationChange);
    // A reload right after a scroll-zoom shouldn't lose the last debounced move.
    const onUnload = (): void => locationSync?.flush();
    window.addEventListener("pagehide", onUnload);
    const offNavigate = setNavigateHandler((path) => {
      const target = navigateTarget(path, revealAndLayout(path));
      goTo(target);
      startChase(path, target, (l) => navigateTarget(path, l));
      openWanted();
    });
    // The repo this page has shown since it loaded, so a reconnect that
    // lands on a different repo (orion restarted serving a different repo
    // on this port) can be told apart from one that lands back on the same
    // repo. Set from the first snapshot of this page load; never reloads on it.
    let shownRepo: string | null = null;
    const start = (): void => {
      if (!disposed)
        stop = conn = connect(store, {
          onStatus: (s) => (status = s),
          // Orion may have restarted on a newer build; if the served bundle
          // changed, reload so we pick up the new UI instead of running stale JS.
          onReconnect: () => {
            void servedBuildChanged(document).then((changed) => {
              if (changed) location.reload();
            });
          },
          // A restarted orion may now be serving a different repo on this
          // port. One token now covers every orion instance, so this tab
          // would otherwise silently switch repos with stale navigation
          // state. Reload before the snapshot is applied, so the page
          // starts clean instead of flashing the other repo's map.
          onSnapshot: (s: Snapshot) => {
            requested.clear(); // a new view: whatever is still collapsed in it is asked for again
            const id = repoIdentity(s);
            if (shownRepo === null) shownRepo = id;
            else if (id !== shownRepo) location.reload();
          },
        });
    };

    // Connect while the renderer starts: the store fills meanwhile (relayout
    // waits for the renderer), so the first map is drawn as soon as both are ready.
    start();
    startRenderer();
    window.addEventListener("resize", onResize);

    return () => {
      disposed = true;
      clearInterval(tick);
      if (lingerTimer !== null) clearTimeout(lingerTimer);
      queue.cancel();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("popstate", onLocationChange);
      window.removeEventListener("hashchange", onLocationChange);
      window.removeEventListener("pagehide", onUnload);
      offNavigate();
      off();
      stop();
      rendererGen++;
      renderer?.destroy();
      renderer = null;
    };
  });
</script>

<svelte:window onkeydown={onKey} bind:innerWidth={viewW} bind:innerHeight={viewH} />

<div class="map" data-testid="map" role="img" aria-label="Repository map" bind:this={mapEl}></div>

{#if noWebGL}
  <div class="fallback glass" role="alert">
    <h1>Can’t draw the map</h1>
    <p>This browser couldn’t start WebGL or a drawing canvas. Turn on hardware acceleration, or open this page in another browser.</p>
  </div>
{/if}

{#if repo}
  <Legend
    {repo}
    {now}
    {isolated}
    {excluded}
    onIsolate={(id) => (isolated = id)}
    onFootprint={(b) => (legendBox = b)}
    reserveBottom={Math.max(64, bottomLeftBox.height + 32)} />
  <Activity {repo} {now} {excluded} onHover={highlight} onSelect={(p) => goTo(shownFolder(p, layout))} />
{/if}
{#if repo && !noWebGL}
  <DirFilter
    {dirs}
    {excluded}
    onChange={setExcluded}
    onFootprint={(b) => (dirFilterBox = b)}
    lift={dirFilterLift}
    treeMaxHeight={dirFilterTreeMax} />
{/if}
{#if !noWebGL}
  <MapKey {theme} {view} colorIndex={keyColorIndex(repo, isolated)} version={repo?.version} onFootprint={(b) => (keyBox = b)} />
{/if}
{#if !noWebGL}
  <ViewSwitch {view} centerX={pillX} onSelect={setView} />
{/if}
<LivePill {status} centerX={pillX} />
{#if repo}
  <Breadcrumbs
    crumbs={crumbs(zoomPath, layout, labels, repo.repo.name)}
    slot={crumbsAt}
    onMeasure={(b) => (crumbsBox = b)}
    onSelect={goTo} />
{/if}
<Tooltip info={tip?.info ?? null} x={tip?.x ?? 0} y={tip?.y ?? 0} />

<style>
  .map {
    position: fixed;
    inset: 0;
  }
  .fallback {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    box-sizing: border-box;
    width: min(360px, calc(100vw - 2 * var(--gutter)));
    padding: 18px 20px;
    text-align: center;
    z-index: 1;
  }
  .fallback h1 {
    margin: 0 0 6px;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .fallback p {
    margin: 0;
    color: var(--text-dim);
    font-size: 12.5px;
  }
</style>
