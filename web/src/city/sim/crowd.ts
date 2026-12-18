// The figures: one per bot and worker. Each follows its agent's state:
// working agents walk to their project's landmark and gather there, idle ones
// wander their neighbourhood or go home, waiting ones stop where they are,
// offline ones stand dimmed at home. Pure state; the look draws it.

import type { AgentState, CityAgent, CitySnapshot } from "../feed/types";
import type { Point } from "../plan/neighbourhood";
import { nearestNode, route, type CityLayout } from "../plan/streets";
import { hash, pick, range, rng, type Rng } from "../rand";

export type Mode = "walk" | "stand";

export interface Figure {
  id: string;
  agent: CityAgent;
  /** Whether this is a coordinator (taller hat, brighter lantern). */
  isBot: boolean;
  x: number;
  z: number;
  heading: number;
  mode: Mode;
  /** Lantern brightness, eased towards `targetGlow`. */
  glow: number;
  targetGlow: number;
  /** Visibility, eased: offline figures fade to a dim ghost. */
  presence: number;
  /** Seconds walked, for the bob. */
  stride: number;
  /** Remaining route as points. */
  path: Point[];
  /** Node key last reached or nearest. */
  node: string;
  pause: number;
  goingHome: boolean;
  speed: number;
  r: Rng;
}

export class Crowd {
  readonly figures = new Map<string, Figure>();
  readonly #layout: CityLayout;
  readonly #homes = new Map<string, string>();
  readonly #hoodOf = new Map<string, CityLayout["hoods"][number]>();
  readonly #routes = new Map<string, string[]>();
  #first = true;

  constructor(layout: CityLayout) {
    this.#layout = layout;
    for (const h of layout.hoods) this.#hoodOf.set(h.plot.project.id, h);
  }

  /** The node a bot (and its workers) call home. */
  home(bot: string): string {
    const known = this.#homes.get(bot);
    if (known) return known;
    const hoods = this.#layout.hoods;
    const guild = hoods.find((h) => h.plot.landmark === "guildhall");
    const hood = guild ?? hoods[hash(bot) % Math.max(1, hoods.length)];
    const k = hood ? (hood.wander[hash(`${bot}/home`) % Math.max(1, hood.wander.length)] ?? hood.hub) : [...this.#layout.graph.nodes.keys()][0] ?? "";
    this.#homes.set(bot, k);
    return k;
  }

  /** Brings the figures in line with a snapshot. */
  sync(s: CitySnapshot): void {
    const seen = new Set<string>();
    for (const a of s.agents) {
      seen.add(a.id);
      const f = this.figures.get(a.id);
      if (!f) this.#add(a, this.#first);
      else {
        const changed = f.agent.state !== a.state || f.agent.projectId !== a.projectId;
        f.agent = a;
        if (changed) this.#plan(f, false);
      }
    }
    for (const id of this.figures.keys()) if (!seen.has(id)) this.figures.delete(id);
    this.#first = false;
  }

  /** A worker finished: it walks home before doing anything else. */
  sendHome(id: string): void {
    const f = this.figures.get(id);
    if (!f || f.agent.state === "offline") return;
    f.goingHome = true;
    this.#walkTo(f, this.home(f.agent.bot), null);
  }

  step(dt: number): void {
    for (const f of this.figures.values()) {
      const offline = f.agent.state === "offline";
      f.presence += ((offline ? 0.28 : 1) - f.presence) * Math.min(1, dt * 1.5);
      f.glow += (f.targetGlow - f.glow) * Math.min(1, dt * 2);
      if (f.mode === "walk") this.#advance(f, dt);
      else if (!offline && f.agent.state === "idle") {
        f.pause -= dt;
        if (f.pause <= 0) this.#plan(f, false);
      }
    }
  }

  #add(a: CityAgent, settled: boolean): void {
    const r = rng(hash(a.id) ^ 0x9e3779b9);
    const homeKey = this.home(a.bot);
    const home = this.#point(homeKey);
    const f: Figure = {
      id: a.id,
      agent: a,
      isBot: a.role === "bot",
      ...home,
      heading: r() * 6.28,
      mode: "stand",
      glow: 0,
      targetGlow: 1,
      presence: a.state === "offline" ? 0.28 : 1,
      stride: r() * 10,
      path: [],
      node: homeKey,
      pause: range(r, 0, 4),
      goingHome: false,
      speed: range(r, 2.1, 2.8) * (a.role === "bot" ? 1 : 1.08),
      r,
    };
    this.figures.set(a.id, f);
    this.#plan(f, settled);
    f.glow = f.targetGlow;
  }

  /** Decides where a figure goes for its current state. `settled`: place it there at once. */
  #plan(f: Figure, settled: boolean): void {
    const a = f.agent;
    const hood = a.projectId ? this.#hoodOf.get(a.projectId) : undefined;
    f.goingHome = false;
    switch (a.state as AgentState) {
      case "offline": {
        f.targetGlow = 0;
        const k = this.home(a.bot);
        Object.assign(f, this.#point(k), { node: k, path: [], mode: "stand" as Mode });
        return;
      }
      case "working": {
        f.targetGlow = f.isBot ? 1.25 : 1;
        if (!hood) return;
        const spot = hood.gather[hash(a.id) % hood.gather.length] ?? hood.plot;
        const jitter = { x: spot.x + range(f.r, -0.4, 0.4), z: spot.z + range(f.r, -0.4, 0.4) };
        if (settled) Object.assign(f, jitter, { node: hood.hub, mode: "stand" as Mode, path: [] });
        else this.#walkTo(f, hood.hub, jitter);
        return;
      }
      case "waiting": {
        f.targetGlow = 0.8;
        if (settled && hood) {
          const k = pick(f.r, hood.wander);
          Object.assign(f, this.#point(k), { node: k, mode: "stand" as Mode, path: [] });
        } else {
          f.path = f.path.slice(0, 1); // stop at the next corner
          if (f.path.length === 0) f.mode = "stand";
        }
        return;
      }
      case "finished": {
        // Done for now: walk home with the lantern turned down.
        f.targetGlow = 0.7;
        const k = this.home(a.bot);
        if (settled) Object.assign(f, this.#point(k), { node: k, mode: "stand" as Mode, path: [] });
        else this.#walkTo(f, k, null);
        f.goingHome = true;
        f.pause = range(f.r, 10, 30);
        return;
      }
      case "idle": {
        f.targetGlow = 0.55;
        const homeHood = this.#layout.hoods.find((h) => h.nodes.some((n) => n.key === this.home(a.bot)));
        const area = hood && f.r() < 0.75 ? hood : homeHood;
        if (!area) return;
        const k = f.r() < 0.12 ? this.home(a.bot) : pick(f.r, area.wander);
        if (settled) Object.assign(f, this.#point(k), { node: k, mode: "stand" as Mode, path: [] });
        else this.#walkTo(f, k, null);
        f.pause = range(f.r, 4, 14);
      }
    }
  }

  #walkTo(f: Figure, key: string, end: Point | null): void {
    const from = f.mode === "walk" && f.path.length > 0 ? nearestNode(this.#layout.graph, f.path[0] as Point) : f.node || nearestNode(this.#layout.graph, f);
    const rk = `${from}>${key}`;
    let keys = this.#routes.get(rk);
    if (!keys) {
      keys = route(this.#layout.graph, from, key);
      if (this.#routes.size > 4000) this.#routes.clear();
      this.#routes.set(rk, keys);
    }
    const pts = keys.map((k) => this.#point(k));
    if (end) pts.push(end);
    f.path = pts;
    f.node = key;
    f.mode = pts.length > 0 ? "walk" : "stand";
  }

  #advance(f: Figure, dt: number): void {
    let left = f.speed * dt;
    f.stride += dt;
    while (left > 0 && f.path.length > 0) {
      const t = f.path[0] as Point;
      const dx = t.x - f.x;
      const dz = t.z - f.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-4) f.heading = Math.atan2(dx, dz);
      if (d <= left) {
        f.x = t.x;
        f.z = t.z;
        left -= d;
        f.path.shift();
      } else {
        f.x += (dx / d) * left;
        f.z += (dz / d) * left;
        left = 0;
      }
    }
    if (f.path.length === 0) {
      f.mode = "stand";
      if (f.goingHome) {
        f.goingHome = false;
        f.pause = range(f.r, 6, 16);
      }
    }
  }

  #point(key: string): Point {
    const n = this.#layout.graph.nodes.get(key);
    return n ? { x: n.x, z: n.z } : { x: 0, z: 0 };
  }
}
