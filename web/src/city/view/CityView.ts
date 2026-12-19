// Puts the city on screen: builds the layout from the feed's projects, has
// the look build the scene, runs the crowd, the camera and the render loop,
// picks the rendering tier and answers clicks.

import { ACESFilmicToneMapping, Color, FogExp2, Mesh, PCFSoftShadowMap, Plane, Raycaster, Scene, Vector2, Vector3, WebGLRenderer, type Material, type Object3D } from "three";
import type { CityAgent, CityEvent, CityProject, CitySnapshot } from "../feed/types";
import type { CityLook, CityScene } from "../look";
import { installAtmosphere, nocturneLook } from "../look/nocturne";
import { P } from "../look/nocturne/style";
import { Snow, snow } from "../look/snow";
import { ARCHETYPE_NAMES } from "../plan/landmarks";
import { planCity } from "../plan/layout";
import { buildLayout, type CityLayout } from "../plan/streets";
import { Crowd } from "../sim/crowd";
import type { Display } from "../sim/display";
import { CameraRig, shotFor, type ShotName } from "./camera";
import { hoodFrame } from "./flight";
import type { Post } from "./post";
import { QualityGovernor, rememberTier, TIERS, type Tier } from "./tier";

export const FIRST_FRAME_MARK = "orion:city-first-frame";

/**
 * The governor's pacing: probe one frame in `every`; rest once a tier has
 * held for `settleMs`; after a switch, wait `quietMs` (its shaders compile)
 * before measuring again; probe again if the median frame interval over
 * the last 120 frames passes `slowMs`.
 */
const GOVERN = { every: 6, settleMs: 12_000, quietMs: 3_000, slowMs: 45 } as const;

export interface CityViewOptions {
  tier: Tier;
  /** The tier was forced: don't adapt it. */
  fixedTier: boolean;
  /** The highest tier the governor may climb to. */
  ceiling?: Tier;
  shot: ShotName | null;
  /** For the `ride` shot: where along the loop (0..1). */
  rideAt?: number;
  look?: CityLook;
  reducedMotion?: boolean;
}

export type Pick =
  | { kind: "agent"; agent: CityAgent; project: CityProject | null; x: number; y: number }
  | { kind: "hood"; project: CityProject; landmark: string; agents: number; x: number; y: number };

/** An agent under the pointer (or focused), for the status line. */
export interface Hover {
  agent: CityAgent;
  display: Display;
  /** Its lantern on screen, in client pixels. */
  x: number;
  y: number;
}

export class CityView {
  readonly #el: HTMLElement;
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #opts: CityViewOptions;
  readonly #look: CityLook;
  #tier: Tier;
  #governor: QualityGovernor | null;
  #layout: CityLayout | null = null;
  #city: CityScene | null = null;
  #crowd: Crowd | null = null;
  #rig: CameraRig | null = null;
  #post: Post | null = null;
  #postLoading = false;
  #snap: CitySnapshot | null = null;
  #projectKey = "";
  #waiting: Set<string> | null = null;
  readonly #called = new Map<number, number>();
  #raf = 0;
  #last = 0;
  #lastRender = 0;
  #t = 0;
  #first = true;
  #capacity = 64;
  #snow: Snow;
  readonly #pixel = new Uint8Array(4);
  #resize = new ResizeObserver(() => this.#onResize());
  onTier: (t: Tier) => void = () => {};
  /** A flight to a neighbourhood ended: it arrived, or input stopped it. */
  onFlight: (projectId: string, end: "arrived" | "stopped") => void = () => {};
  /** The neighbourhood a flight is heading for. */
  #flyingTo: string | null = null;

  constructor(el: HTMLElement, opts: CityViewOptions) {
    this.#el = el;
    this.#opts = opts;
    this.#look = opts.look ?? nocturneLook;
    this.#tier = opts.tier;
    this.#governor = opts.fixedTier || opts.shot ? null : new QualityGovernor(opts.tier, opts.ceiling);
    installAtmosphere();
    this.#renderer = new WebGLRenderer({ antialias: false, powerPreference: "high-performance", preserveDrawingBuffer: !!opts.shot });
    const r = this.#renderer;
    r.toneMapping = ACESFilmicToneMapping;
    r.toneMappingExposure = 1;
    r.shadowMap.enabled = TIERS[opts.tier].shadows;
    r.shadowMap.type = PCFSoftShadowMap;
    r.setClearColor(new Color(P.skyTop));
    r.domElement.style.display = "block";
    r.domElement.dataset.testid = "city-canvas";
    el.appendChild(r.domElement);
    // Only switches fog on: the atmosphere's shader chunks do the work.
    this.#scene.fog = new FogExp2(0x000000, 0.001);
    this.#snow = new Snow(snow, { reducedMotion: opts.reducedMotion, instant: !!opts.shot });
    this.#scene.add(this.#snow.object);
    this.#resize.observe(el);
    this.#applyPixelRatio();
  }

  get tier(): Tier {
    return this.#tier;
  }

  setSnapshot(s: CitySnapshot): void {
    this.#snap = s;
    const key = s.projects
      .map((p) => p.id)
      .sort()
      .join("|");
    if (key !== this.#projectKey) {
      this.#projectKey = key;
      this.#rebuild(s);
    }
    if (!this.#raf) {
      // No frame loop (a still, or before start): apply it all now.
      this.#crowd?.sync(s);
      this.#activity();
      this.#steerRide(s);
      return;
    }
    // In the frame loop the feed's work is spread over the next frames, one
    // part each, so a busy feed never lands a long frame in the ride.
    this.#feedStage = 0;
  }

  /** Which part of the latest snapshot's work is next (-1: none pending). */
  #feedStage = -1;

  #feedStep(): void {
    const s = this.#snap;
    if (this.#feedStage < 0 || !s) return;
    const stage = this.#feedStage;
    this.#feedStage = stage >= 2 ? -1 : stage + 1;
    if (stage === 0) this.#crowd?.sync(s);
    else if (stage === 1) this.#activity();
    else this.#steerRide(s);
  }

  /** The ride holds longer where agents work, and goes next to where one has just started waiting on the owner. */
  #steerRide(s: CitySnapshot): void {
    const layout = this.#layout;
    const rig = this.#rig;
    if (!layout || !rig) return;
    rig.setActivity(layout.hoods.map((_, i) => Math.min(1, this.#working(i) / 4)));
    const waiting = new Set(s.agents.filter((a) => a.needsOwner).map((a) => a.id));
    const before = this.#waiting;
    this.#waiting = waiting;
    if (!before) return;
    const fresh = s.agents.find((a) => a.needsOwner && !before.has(a.id) && a.projectId);
    if (!fresh) return;
    const hood = layout.hoods.findIndex((h) => h.plot.project.id === fresh.projectId);
    // One call per neighbourhood every two minutes: a busy feed must not hold the ride in one place.
    const now = performance.now();
    if (hood < 0 || now - (this.#called.get(hood) ?? -Infinity) < 120_000) return;
    this.#called.set(hood, now);
    rig.call(hood);
  }

  event(e: CityEvent): void {
    if (!this.#layout || !this.#city) return;
    if (e.kind === "version") return;
    if (e.kind === "agent.reported" && e.agentId) this.#crowd?.report(e.agentId, e.toBotId);
    if (e.kind === "bot.handoff" && e.botId && e.toBotId) this.#crowd?.handoff(e.botId, e.toBotId, `${e.at}:${e.botId}:${e.toBotId}`);
    const hood = e.projectId ? this.#layout.hoods.findIndex((h) => h.plot.project.id === e.projectId) : -1;
    const f = e.agentId ? this.#crowd?.figures.get(e.agentId) : undefined;
    this.#city.moment({ kind: e.kind, hood: hood >= 0 ? hood : null, at: f ? new Vector3(f.x, 0, f.z) : null, bot: f?.agent.bot ?? e.botId ?? null });
  }

  start(): void {
    const loop = (now: number): void => {
      this.#raf = requestAnimationFrame(loop);
      this.#frame(now);
    };
    this.#raf = requestAnimationFrame(loop);
  }

  /** Renders one fixed frame for a screenshot, `settle` seconds into the scene's life. */
  async still(settle = 1.5): Promise<void> {
    if (!this.#city || !this.#rig || !this.#layout) return;
    await this.#ensurePost();
    if (this.#opts.shot === "ride") this.#rig.rideShot(this.#opts.rideAt ?? 0);
    else this.#rig.jump(shotFor(this.#opts.shot ?? "overview", this.#layout, this.#busiest(), [...(this.#crowd?.figures.values() ?? [])]));
    // A few moments, so the still shows the city reacting.
    const order = this.#layout.hoods.map((_, i) => i).sort((a, b) => this.#working(b) - this.#working(a));
    const at = (i: number): string | undefined => this.#layout?.hoods[order[i] ?? 0]?.plot.project.id;
    this.event({ kind: "merge", at: 0, projectId: at(0) });
    this.event({ kind: "pr.opened", at: 0, projectId: at(1) });
    this.event({ kind: "commit", at: 0, projectId: at(2) });
    const dt = 1 / 30;
    for (let i = 0; i < settle / dt; i++) {
      this.#t = 20 + i * dt;
      this.#crowd?.step(dt);
      this.#city.update(this.#t, dt, this.#rig.camera, this.#crowd?.shown() ?? [], this.#el.clientHeight);
      this.#snow.update(dt, this.#rig.camera, this.#el.clientHeight);
    }
    this.#rig.camera.updateMatrixWorld();
    this.#render(dt);
    this.#render(dt);
  }

  /** The agent whose lantern is nearest a point on screen (within `radius` px), skipping hand-off couriers. */
  hover(clientX: number, clientY: number, radius = 18): Hover | null {
    let best: Hover | null = null;
    let bestD = radius;
    for (const f of this.#crowd?.shown() ?? []) {
      if (f.courier) continue;
      const p = this.screenOf(f.id);
      if (!p) continue;
      const d = Math.hypot(p.x - clientX, p.y - clientY);
      if (d < bestD) {
        bestD = d;
        best = { agent: f.agent, display: f.display, ...p };
      }
    }
    return best;
  }

  /** An agent's lantern on screen in client pixels, or null when it is behind the camera or unknown. */
  screenOf(id: string): { x: number; y: number } | null {
    const f = this.#crowd?.figures.get(id);
    if (!f || !this.#rig || !this.#city) return null;
    const v = new Vector3().copy(this.#city.lanternOf(f)).project(this.#rig.camera);
    if (v.z > 1) return null;
    const rect = this.#renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  /** An agent's display state, as its figure shows it. */
  displayOf(id: string): Display | null {
    return this.#crowd?.figures.get(id)?.display ?? null;
  }

  /** How long the map has had no input, and whether the attract orbit runs. */
  idle(): { ms: number; attract: boolean } {
    return { ms: this.#rig?.idleMs ?? 0, attract: this.#rig?.attracting ?? false };
  }

  /** Eases the camera to an agent. */
  focusAgent(id: string): void {
    const f = this.#crowd?.figures.get(id);
    if (f) this.#rig?.focusOn(f.x, f.z, 46);
  }

  /** Eases the camera to a project's neighbourhood. */
  focusHood(projectId: string): void {
    const h = this.#layout?.hoods.find((x) => x.plot.project.id === projectId);
    if (h) this.#rig?.focusOn(h.plot.x, h.plot.z, 70 + h.plot.radius * 2);
  }

  /**
   * Flies the camera to a project's neighbourhood, framing its landmark: an
   * eased move inside the camera's limits that any input stops. `cut`
   * places the camera there at once (a deep link on load). False when the
   * city has no such neighbourhood (yet).
   */
  flyToHood(projectId: string, cut = false): boolean {
    const h = this.#layout?.hoods.find((x) => x.plot.project.id === projectId);
    const rig = this.#rig;
    if (!h || !rig) return false;
    this.#flyingTo = projectId;
    rig.flyTo(hoodFrame(h, rig.pose.yaw, rig.limits, rig.camera.aspect), cut);
    return true;
  }

  /** A neighbourhood's centre on screen in client pixels, or null when behind the camera. */
  hoodScreenOf(projectId: string): { x: number; y: number } | null {
    const h = this.#layout?.hoods.find((x) => x.plot.project.id === projectId);
    if (!h || !this.#rig) return null;
    const v = new Vector3(h.plot.x, 0, h.plot.z).project(this.#rig.camera);
    if (v.z > 1) return null;
    const rect = this.#renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  /** Hands the camera back to the attract ride. */
  tour(): void {
    this.#rig?.tour();
  }

  pick(clientX: number, clientY: number): Pick | null {
    if (!this.#rig || !this.#layout || !this.#snap || !this.#city) return null;
    const rect = this.#renderer.domElement.getBoundingClientRect();
    const cam = this.#rig.camera;
    const projects = new Map(this.#snap.projects.map((p) => [p.id, p]));
    let best: Pick | null = null;
    let bestD = 22;
    const v = new Vector3();
    for (const f of this.#crowd?.shown() ?? []) {
      if (f.courier) continue;
      v.copy(this.#city.lanternOf(f)).project(cam);
      if (v.z > 1) continue;
      const sx = rect.left + ((v.x + 1) / 2) * rect.width;
      const sy = rect.top + ((1 - v.y) / 2) * rect.height;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (d < bestD) {
        bestD = d;
        best = { kind: "agent", agent: f.agent, project: f.agent.projectId ? (projects.get(f.agent.projectId) ?? null) : null, x: clientX, y: clientY };
      }
    }
    if (best) return best;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1), cam);
    const hit = ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
    if (!hit) return null;
    for (const h of this.#layout.hoods) {
      if (Math.hypot(hit.x - h.plot.x, hit.z - h.plot.z) > h.plot.radius + 4) continue;
      const p = projects.get(h.plot.project.id) ?? h.plot.project;
      const agents = this.#snap.agents.filter((a) => a.projectId === p.id && a.state === "working").length;
      return { kind: "hood", project: p, landmark: ARCHETYPE_NAMES[h.plot.landmark], agents, x: clientX, y: clientY };
    }
    return null;
  }

  destroy(): void {
    cancelAnimationFrame(this.#raf);
    this.#resize.disconnect();
    this.#rig?.dispose();
    this.#post?.dispose();
    this.#snow.dispose();
    this.#renderer.dispose();
    this.#renderer.domElement.remove();
  }

  #rebuild(s: CitySnapshot): void {
    this.#layout = buildLayout(planCity(s.projects));
    this.#buildLook(Math.max(64, s.agents.length + 32));
    this.#crowd = new Crowd(this.#layout);
    const fresh = !this.#rig;
    if (!this.#rig) {
      const rig = (this.#rig = new CameraRig(this.#renderer.domElement, this.#aspect(), this.#layout, { keys: this.#el, reducedMotion: this.#opts.reducedMotion }));
      rig.onFlight = (end) => {
        const id = this.#flyingTo;
        this.#flyingTo = null;
        if (id) this.onFlight(id, end);
      };
    } else {
      this.#rig.layout = this.#layout;
      // The city was laid out again mid-flight: its neighbourhood may have moved.
      if (this.#rig.flying && this.#flyingTo) this.flyToHood(this.#flyingTo);
    }
    if (fresh) {
      this.#rig.home(this.#busiest());
      this.#precompile();
    }
  }

  /** (Re)builds the look for the current layout and tier; the crowd and camera stay. */
  #buildLook(capacity: number): void {
    if (!this.#layout) return;
    if (this.#city) {
      this.#scene.remove(this.#city.root);
      disposeTree(this.#city.root);
    }
    const s = TIERS[this.#tier];
    this.#city = this.#look.build(this.#layout, { tier: this.#tier, shadows: s.shadows, rich: s.rich, capacity, reducedMotion: this.#opts.reducedMotion });
    this.#scene.add(this.#city.root);
    this.#snow.attach(this.#city.root, this.#layout, this.#tier, this.#city.lampFeet);
    this.#capacity = capacity;
    if (this.#snap) this.#activity();
    this.#precompile();
  }

  /**
   * Compiles every material in the scene now, including those on things not
   * yet shown (a moment's effect, a mark that appears later), so nothing
   * compiles a shader mid-ride when it first comes into view. Uses the
   * browser's parallel compile where it has one; lights are left as they
   * are, since their count is part of every lit shader.
   */
  #precompile(): void {
    const rig = this.#rig;
    if (!rig || this.#opts.shot) return;
    const hidden: Object3D[] = [];
    this.#scene.traverse((o) => {
      if (!o.visible && !(o as { isLight?: boolean }).isLight) {
        hidden.push(o);
        o.visible = true;
      }
    });
    try {
      void this.#renderer
        .compileAsync(this.#scene, rig.camera)
        // Then the snow's versions, so the first switch to snow does not hitch.
        .then(() => (this.#city ? this.#snow.prewarm(this.#renderer, rig.camera, this.#scene) : undefined))
        .catch(() => {});
    } finally {
      for (const o of hidden) o.visible = false;
    }
  }

  #working(i: number): number {
    const id = this.#layout?.hoods[i]?.plot.project.id;
    return this.#snap?.projects.find((p) => p.id === id)?.working ?? 0;
  }

  #busiest(): number {
    let best = 0;
    this.#layout?.hoods.forEach((_, i) => {
      if (this.#working(i) > this.#working(best)) best = i;
    });
    return best;
  }

  #activity(): void {
    if (!this.#layout || !this.#city || !this.#snap) return;
    const byId = new Map(this.#snap.projects.map((p) => [p.id, p]));
    this.#city.setBots?.([...new Set(this.#snap.agents.map((a) => a.bot))]);
    const bots = new Map<string, Set<string>>();
    for (const a of this.#snap.agents) {
      if (a.state !== "working" || !a.projectId) continue;
      let set = bots.get(a.projectId);
      if (!set) bots.set(a.projectId, (set = new Set()));
      set.add(a.bot);
    }
    this.#layout.hoods.forEach((h, i) => {
      const p = byId.get(h.plot.project.id);
      const ratio = p ? 0.16 + 0.55 * Math.min(1, p.working / 4) + 0.12 * Math.min(1, p.agents / 6) : 0.16;
      this.#city?.setActivity(i, ratio, [...(bots.get(h.plot.project.id) ?? [])].sort());
    });
  }

  #frame(now: number): void {
    const s = TIERS[this.#tier];
    if (s.fpsCap > 0 && now - this.#lastRender < 1000 / s.fpsCap - 2) return;
    const wall = this.#last ? now - this.#last : 16;
    const dt = Math.min(0.1, wall / 1000);
    this.#last = now;
    this.#lastRender = now;
    if (!this.#city || !this.#rig) return;
    this.#feedStep();
    this.#t += dt;
    this.#crowd?.step(dt);
    this.#rig.update(dt);
    this.#city.update(this.#t, dt, this.#rig.camera, this.#crowd?.shown() ?? [], this.#el.clientHeight * this.#renderer.getPixelRatio());
    this.#snow.update(dt, this.#rig.camera, this.#el.clientHeight * this.#renderer.getPixelRatio());
    const t0 = performance.now();
    this.#render(dt);
    if (this.#first) {
      this.#first = false;
      performance.mark(FIRST_FRAME_MARK);
      this.#probe(now);
      // Post-processing loads after the first frame, so it never delays it.
      void this.#ensurePost();
      return;
    }
    this.#govern(t0, wall, now);
  }

  /**
   * Feeds the quality governor without stalling the ride. Reading a pixel
   * back waits for the GPU to finish the frame, which on its own costs a
   * dropped frame now and then, so it is done on one frame in a few, only
   * while the tier is still being found (or frames have turned slow), and
   * never during a ride scene or for a while after a switch (whose shader
   * compiles would read as slowness). Once a tier has held for a while the
   * governor rests.
   */
  #govern(t0: number, wall: number, now: number): void {
    const gov = this.#governor;
    const rig = this.#rig;
    // Nowhere to go (software WebGL: low, and low is the ceiling): nothing to measure.
    if (!gov || !rig || (this.#tier === "low" && (this.#opts.ceiling ?? "high") === "low")) return;
    this.#wallSince += wall;
    // Watch the frame rate for free; probe again if it stays slow.
    this.#walls[this.#wallN++ % this.#walls.length] = wall;
    if (!this.#probing && this.#wallN >= this.#walls.length) {
      const sorted = [...this.#walls].sort((a, b) => a - b);
      if ((sorted[sorted.length >> 1] ?? 0) > GOVERN.slowMs && this.#tier !== "low") this.#probe(now);
      this.#wallN = 0;
    }
    if (!this.#probing || now < this.#quietUntil || rig.inRideScene) return;
    if (now - this.#tierSince > GOVERN.settleMs) {
      this.#probing = false;
      return;
    }
    const every = TIERS[this.#tier].fpsCap > 0 ? 2 : GOVERN.every;
    if (++this.#frameN % every) return;
    const gl = this.#renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.#pixel);
    const next = gov.sample(performance.now() - t0, this.#wallSince);
    this.#wallSince = 0;
    if (next) {
      this.#setTier(next);
      this.#probe(now);
      this.#quietUntil = now + GOVERN.quietMs;
    }
  }

  #probe(now: number): void {
    this.#probing = true;
    this.#tierSince = now;
    this.#wallSince = 0;
  }

  #probing = true;
  #tierSince = 0;
  #quietUntil = 0;
  #frameN = 0;
  #wallSince = 0;
  readonly #walls = new Float64Array(120);
  #wallN = 0;

  #render(dt: number): void {
    if (!this.#rig) return;
    this.#city?.beforeRender?.(this.#renderer, this.#scene, this.#rig.camera);
    const s = TIERS[this.#tier];
    if (this.#post && (s.bloom || s.grade || s.smaa)) this.#post.render(dt);
    else this.#renderer.render(this.#scene, this.#rig.camera);
  }

  async #ensurePost(): Promise<void> {
    const s = TIERS[this.#tier];
    if (this.#post || this.#postLoading || !(s.bloom || s.grade || s.smaa) || !this.#rig) return;
    this.#postLoading = true;
    const { makePost } = await import("./post");
    const w = Math.max(1, this.#el.clientWidth);
    const h = Math.max(1, this.#el.clientHeight);
    this.#post = makePost(this.#renderer, this.#scene, this.#rig.camera, w, h);
    this.#post.setPixelRatio(this.#renderer.getPixelRatio());
    this.#post.setSize(w, h);
    this.#post.configure(s);
    this.#postLoading = false;
  }

  #setTier(t: Tier): void {
    const before = TIERS[this.#tier];
    this.#tier = t;
    rememberTier(t);
    const s = TIERS[t];
    this.#renderer.shadowMap.enabled = s.shadows;
    // Reflections and shadows are built into the look: rebuild it.
    if (s.reflections !== before.reflections || s.shadows !== before.shadows) this.#buildLook(this.#capacity);
    this.#applyPixelRatio();
    this.#post?.configure(s);
    void this.#ensurePost();
    this.onTier(t);
  }

  #aspect(): number {
    return this.#el.clientWidth / Math.max(1, this.#el.clientHeight);
  }

  #applyPixelRatio(): void {
    const s = TIERS[this.#tier];
    this.#renderer.setPixelRatio(Math.min(s.maxPixelRatio, (window.devicePixelRatio || 1) * s.resolution));
    this.#onResize();
  }

  #onResize(): void {
    const w = this.#el.clientWidth;
    const h = this.#el.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.#renderer.setSize(w, h, false);
    this.#renderer.domElement.style.width = "100%";
    this.#renderer.domElement.style.height = "100%";
    if (this.#rig) {
      this.#rig.camera.aspect = w / h;
      this.#rig.camera.updateProjectionMatrix();
    }
    this.#post?.setPixelRatio(this.#renderer.getPixelRatio());
    this.#post?.setSize(w, h);
  }
}

function disposeTree(root: Object3D): void {
  root.traverse((o) => {
    const m = o as Mesh;
    m.geometry?.dispose();
    const mats: Material[] = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) mat.dispose();
  });
}
