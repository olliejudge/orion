// Puts the city on screen: builds the layout from the feed's projects, has
// the look build the scene, runs the crowd, the camera and the render loop,
// picks the rendering tier and answers clicks.

import { ACESFilmicToneMapping, Color, FogExp2, PCFSoftShadowMap, PMREMGenerator, Plane, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from "three";
import type { CityAgent, CityEvent, CityProject, CitySnapshot } from "../feed/types";
import { placeholderLook, type CityLook, type CityScene } from "../look";
import { PALETTE } from "../look/palette";
import { environmentScene } from "../look/sky";
import { ARCHETYPE_NAMES } from "../plan/landmarks";
import { planCity } from "../plan/layout";
import { buildLayout, type CityLayout } from "../plan/streets";
import { Crowd } from "../sim/crowd";
import { CameraRig, shotFor, type ShotName } from "./camera";
import { installHeightFog } from "./heightFog";
import type { Post } from "./post";
import { QualityGovernor, TIERS, type Tier } from "./tier";

export const FIRST_FRAME_MARK = "orion:city-first-frame";

export interface CityViewOptions {
  tier: Tier;
  /** The tier was forced: don't adapt it. */
  fixedTier: boolean;
  shot: ShotName | null;
  look?: CityLook;
  reducedMotion?: boolean;
}

export type Pick =
  | { kind: "agent"; agent: CityAgent; project: CityProject | null; x: number; y: number }
  | { kind: "hood"; project: CityProject; landmark: string; agents: number; x: number; y: number };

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
  #raf = 0;
  #last = 0;
  #lastRender = 0;
  #t = 0;
  #first = true;
  #resize = new ResizeObserver(() => this.#onResize());
  onTier: (t: Tier) => void = () => {};

  constructor(el: HTMLElement, opts: CityViewOptions) {
    this.#el = el;
    this.#opts = opts;
    this.#look = opts.look ?? placeholderLook;
    this.#tier = opts.tier;
    this.#governor = opts.fixedTier || opts.shot ? null : new QualityGovernor(opts.tier);
    installHeightFog();
    this.#renderer = new WebGLRenderer({ antialias: opts.tier === "low" ? false : !TIERS[opts.tier].bloom, powerPreference: "high-performance", preserveDrawingBuffer: !!opts.shot });
    const r = this.#renderer;
    r.toneMapping = ACESFilmicToneMapping;
    r.toneMappingExposure = 1.15;
    r.shadowMap.enabled = TIERS[opts.tier].shadows;
    r.shadowMap.type = PCFSoftShadowMap;
    r.setClearColor(new Color(PALETTE.skyTop));
    r.domElement.style.display = "block";
    r.domElement.dataset.testid = "city-canvas";
    el.appendChild(r.domElement);
    this.#scene.fog = new FogExp2(PALETTE.fog, 0.0026);
    if (opts.tier !== "low") {
      const pmrem = new PMREMGenerator(r);
      this.#scene.environment = pmrem.fromScene(environmentScene(), 0.02).texture;
      this.#scene.environmentIntensity = 0.45;
      pmrem.dispose();
    }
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
    this.#crowd?.sync(s);
    this.#activity();
  }

  event(e: CityEvent): void {
    if (!this.#layout || !this.#city) return;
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
    this.#rig.jump(shotFor(this.#opts.shot ?? "overview", this.#layout, this.#busiest()));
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
      this.#city.update(this.#t, dt, this.#rig.camera, this.#crowd?.figures.values() ?? [], this.#el.clientHeight);
    }
    this.#rig.camera.updateMatrixWorld();
    this.#render(dt);
    this.#render(dt);
  }

  pick(clientX: number, clientY: number): Pick | null {
    if (!this.#rig || !this.#layout || !this.#snap || !this.#city) return null;
    const rect = this.#renderer.domElement.getBoundingClientRect();
    const cam = this.#rig.camera;
    const projects = new Map(this.#snap.projects.map((p) => [p.id, p]));
    let best: Pick | null = null;
    let bestD = 22;
    const v = new Vector3();
    for (const f of this.#crowd?.figures.values() ?? []) {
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
    this.#renderer.dispose();
    this.#renderer.domElement.remove();
  }

  #rebuild(s: CitySnapshot): void {
    if (this.#city) this.#scene.remove(this.#city.root);
    this.#layout = buildLayout(planCity(s.projects));
    this.#city = this.#look.build(this.#layout, { tier: this.#tier, shadows: TIERS[this.#tier].shadows, rich: TIERS[this.#tier].rich, capacity: Math.max(64, s.agents.length + 32) });
    this.#scene.add(this.#city.root);
    this.#crowd = new Crowd(this.#layout);
    const fresh = !this.#rig;
    if (!this.#rig) this.#rig = new CameraRig(this.#renderer.domElement, this.#aspect(), this.#layout);
    else this.#rig.layout = this.#layout;
    if (fresh) this.#rig.home(this.#busiest());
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
    this.#layout.hoods.forEach((h, i) => {
      const p = byId.get(h.plot.project.id);
      const ratio = p ? 0.16 + 0.55 * Math.min(1, p.working / 4) + 0.12 * Math.min(1, p.agents / 6) : 0.16;
      this.#city?.setActivity(i, ratio);
    });
  }

  #frame(now: number): void {
    const s = TIERS[this.#tier];
    if (s.fpsCap > 0 && now - this.#lastRender < 1000 / s.fpsCap - 2) return;
    const dt = Math.min(0.1, this.#last ? (now - this.#last) / 1000 : 0.016);
    this.#last = now;
    this.#lastRender = now;
    if (!this.#city || !this.#rig) return;
    this.#t += dt;
    this.#crowd?.step(dt);
    this.#rig.update(dt, this.#t, !this.#opts.reducedMotion);
    this.#city.update(this.#t, dt, this.#rig.camera, this.#crowd?.figures.values() ?? [], this.#el.clientHeight * this.#renderer.getPixelRatio());
    const t0 = performance.now();
    this.#render(dt);
    if (this.#first) {
      this.#first = false;
      performance.mark(FIRST_FRAME_MARK);
      // Post-processing loads after the first frame, so it never delays it.
      void this.#ensurePost();
    }
    const cost = s.fpsCap > 0 ? performance.now() - t0 : dt * 1000;
    const next = this.#governor?.sample(cost);
    if (next) this.#setTier(next);
  }

  #render(dt: number): void {
    if (!this.#rig) return;
    const s = TIERS[this.#tier];
    if (this.#post && (s.bloom || s.ao || s.dof)) this.#post.render(dt, this.#rig.camera.position.distanceTo(this.#rig.controls.target));
    else this.#renderer.render(this.#scene, this.#rig.camera);
  }

  async #ensurePost(): Promise<void> {
    const s = TIERS[this.#tier];
    if (this.#post || this.#postLoading || !(s.bloom || s.ao || s.dof) || !this.#rig) return;
    this.#postLoading = true;
    const { makePost } = await import("./post");
    const w = Math.max(1, this.#el.clientWidth);
    const h = Math.max(1, this.#el.clientHeight);
    this.#post = makePost(this.#renderer, this.#scene, this.#rig.camera, w, h);
    this.#post.setSize(w, h);
    this.#post.configure(s);
    this.#postLoading = false;
  }

  #setTier(t: Tier): void {
    this.#tier = t;
    const s = TIERS[t];
    this.#renderer.shadowMap.enabled = s.shadows;
    if (this.#city) this.#city.moonLight.castShadow = s.shadows;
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
