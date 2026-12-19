// The figures: one per bot and worker. Each follows its agent's state:
// working agents walk to their project's landmark and take a spot in its
// forecourt (or go inside, when the forecourt is full), idle ones wander their
// neighbourhood or go home, waiting ones stop at the next corner (and wave,
// when they wait on the owner), stuck ones stand still where they are,
// offline ones stand dimmed at home. A worker that reports back walks to its
// lead's home; a hand-off sends a courier from one bot to the other.
//
// Everyone walks the plan's nav graph (plan/nav.ts): along the pavements,
// kept left, over a bridge to cross the river, and in and out of buildings
// only through their doors, with a short fade in the doorway. Routes are
// worked out when a figure's plans change, never per frame; per frame each
// walker steps along its line and sidesteps anyone close (a coarse grid, so
// the cost grows with the figures, not their square).
// Pure state; the look draws it.

import type { AgentState, CityAgent, CitySnapshot } from "../feed/types";
import { COURIER, displayOf, type Display } from "./display";
import type { Point } from "../plan/geom";
import { groundY } from "../plan/layout";
import type { PathPt } from "../plan/nav";
import type { CityLayout } from "../plan/streets";
import { hash, pick, range, rng, type Rng } from "../rand";

export type Mode = "walk" | "stand";

/** Hand-off couriers walking at once, at most. */
export const MAX_COURIERS = 6;
/** Seconds a figure takes to fade in or out of a doorway. */
export const DOOR_FADE = 0.5;
/** Figures closer than this sidestep each other. */
const PERSONAL = 0.9;

export interface Figure {
  id: string;
  agent: CityAgent;
  /** What it shows: status colour, gesture and the status line's words (sim/display.ts). */
  display: Display;
  /** How far its lantern is lifted (0..1, eased): 1 while it waves for the owner. */
  lift: number;
  /** A hand-off courier: not an agent, gone when it arrives. */
  courier: boolean;
  /** Whether this is a coordinator (taller hat, brighter lantern). */
  isBot: boolean;
  x: number;
  /** Height of the ground under it: above 0 on a bridge. */
  y: number;
  z: number;
  heading: number;
  mode: Mode;
  /** Lantern brightness, eased towards `targetGlow`. */
  glow: number;
  targetGlow: number;
  /** Visibility, eased: offline figures fade to a dim ghost, and everyone fades in a doorway (`dim` times `visible`). */
  presence: number;
  /** The state's part of `presence`: 1, or about 0.28 when offline. */
  dim: number;
  /** Out in the street (1) or inside a building (0), eased over DOOR_FADE in its doorway. */
  visible: number;
  /** Inside a building, at the door it went in by (`node`). */
  inside: boolean;
  /** Goes in at the end of its walk. */
  enter: boolean;
  /** Its agent is gone: it goes in at the nearest door and is dropped. */
  leaving: boolean;
  /** Seconds walked, for the bob. */
  stride: number;
  /** Remaining walking line. */
  path: PathPt[];
  /** The graph node it last passed or stands at: a straight, clear step from where it is. */
  node: string;
  /** Where it walks along the line, before sidestepping. */
  px: number;
  pz: number;
  /** Sidestep to the left of its way (negative: right), eased. */
  side: number;
  /** How far left of the centre it keeps, as a share of the pavement (about 0.6..1.15). */
  lane: number;
  /** Its spot in a forecourt, while working. */
  spot: { hood: string; index: number } | null;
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
  /** Who stands at each forecourt spot, per project. */
  readonly #spots = new Map<string, (string | null)[]>();
  readonly #grid = new Map<number, Figure[]>();
  #first = true;
  #couriers = 0;

  constructor(layout: CityLayout) {
    this.#layout = layout;
    for (const h of layout.hoods) {
      this.#hoodOf.set(h.plot.project.id, h);
      this.#spots.set(h.plot.project.id, h.gather.map(() => null));
    }
  }

  /** The door a bot (and its workers) call home: a house near the guildhall. */
  home(bot: string): string {
    const known = this.#homes.get(bot);
    if (known) return known;
    const hoods = this.#layout.hoods;
    const guild = hoods.find((h) => h.plot.landmark === "guildhall");
    const hood = guild ?? hoods[hash(bot) % Math.max(1, hoods.length)];
    const id = hood?.plot.project.id;
    const doors = id ? this.#layout.nav.doors.filter((d) => d.startsWith(`${id}:door`) && !d.endsWith(":step")) : [];
    const k = doors[hash(`${bot}/home`) % Math.max(1, doors.length)] ?? hood?.hub ?? this.#layout.nav.doors[0] ?? "";
    this.#homes.set(bot, k);
    return k;
  }

  /** The figures out in the street, for drawing: those inside a building are left out. */
  *shown(): IterableIterator<Figure> {
    for (const f of this.figures.values()) if (f.visible > 0.02) yield f;
  }

  /** Brings the figures in line with a snapshot. */
  sync(s: CitySnapshot): void {
    const seen = new Set<string>();
    for (const a of s.agents) {
      seen.add(a.id);
      const f = this.figures.get(a.id);
      if (!f) this.#add(a, this.#first);
      else {
        const changed = f.agent.state !== a.state || f.agent.projectId !== a.projectId || f.agent.needsOwner !== a.needsOwner || f.leaving;
        f.agent = a;
        f.display = displayOf(a);
        f.leaving = false;
        if (changed) this.#plan(f, false);
      }
    }
    for (const [id, f] of this.figures) if (!seen.has(id) && !f.courier && !f.leaving) this.#leave(f);
    this.#first = false;
  }

  /** A worker finished: it walks home and goes in before doing anything else. */
  sendHome(id: string): void {
    const f = this.figures.get(id);
    if (!f || f.agent.state === "offline") return;
    this.#release(f);
    f.goingHome = true;
    this.#walkTo(f, this.home(f.agent.bot), null, true);
  }

  /**
   * A worker reported back to its lead: it walks to the lead bot's home. A
   * worker that waits, is stuck or is offline stays where it is.
   */
  report(id: string, lead?: string): void {
    const f = this.figures.get(id);
    const to = lead ?? f?.agent.lead ?? f?.agent.bot;
    if (!f || !to || f.courier || f.agent.role !== "worker") return;
    const s = f.agent.state;
    if (s === "offline" || s === "waiting" || s === "stuck") return;
    this.#release(f);
    f.goingHome = true;
    this.#walkTo(f, this.home(to), null, true);
  }

  /**
   * A bot handed work to another: a courier in the sender's colour comes out
   * of the door nearest the sender, walks to the door nearest the receiver
   * and goes in. At most MAX_COURIERS at once, so the look's capacity holds.
   */
  handoff(from: string, to: string, key: string | number): void {
    if (from === to || this.#couriers >= MAX_COURIERS) return;
    const id = `handoff:${key}`;
    if (this.figures.has(id)) return;
    const sender = this.figures.get(from);
    const receiver = this.figures.get(to);
    if (sender?.agent.state === "offline") return;
    const nav = this.#layout.nav;
    const startKey = sender && !sender.inside ? nav.nearestDoor(sender) : (sender?.node ?? this.home(from));
    const target = receiver && receiver.agent.state !== "offline" ? (receiver.inside ? receiver.node : nav.nearestDoor(receiver)) : this.home(to);
    const agent: CityAgent = {
      id,
      name: `${sender?.agent.name ?? "A bot"} to ${receiver?.agent.name ?? "another bot"}`,
      bot: from,
      lead: from,
      role: "worker",
      host: sender?.agent.host ?? "",
      state: "working",
      projectId: null,
    };
    const f = this.#figure(id, agent, startKey, rng(hash(id)), 3.4);
    f.courier = true;
    f.display = COURIER;
    f.glow = 1;
    this.figures.set(id, f);
    this.#couriers++;
    this.#walkTo(f, target, null, true);
  }

  step(dt: number): void {
    const fade = Math.min(1, dt / DOOR_FADE);
    for (const f of this.figures.values()) {
      const offline = f.agent.state === "offline";
      f.dim += ((offline ? 0.28 : 1) - f.dim) * Math.min(1, dt * 1.5);
      f.visible = f.inside ? Math.max(0, f.visible - fade) : Math.min(1, f.visible + fade);
      f.presence = f.dim * f.visible;
      f.glow += (f.targetGlow - f.glow) * Math.min(1, dt * 2);
      const lift = f.display.gesture === "wave" && f.mode === "stand" && !offline ? 1 : 0;
      f.lift += (lift - f.lift) * Math.min(1, dt * 3);
      if (f.inside && f.visible <= 0 && (f.courier || f.leaving)) {
        this.#drop(f);
        continue;
      }
      // Coming out of a door: wait in the doorway until it is through.
      if (f.mode === "walk" && f.visible > 0.85) this.#advance(f, dt);
      else if (f.mode === "stand" && !offline && f.agent.state === "idle" && !f.courier && !f.leaving) {
        f.pause -= dt;
        if (f.pause <= 0) this.#plan(f, false);
      }
    }
    this.#avoid(dt);
  }

  #figure(id: string, a: CityAgent, at: string, r: Rng, speed: number): Figure {
    const p = this.#layout.nav.point(at);
    return {
      id,
      agent: a,
      display: displayOf(a),
      lift: 0,
      courier: false,
      isBot: a.role === "bot",
      x: p.x,
      y: 0,
      z: p.z,
      heading: r() * 6.28,
      mode: "stand",
      glow: 0,
      targetGlow: 1,
      presence: 0,
      dim: a.state === "offline" ? 0.28 : 1,
      visible: 0,
      inside: true,
      enter: false,
      leaving: false,
      stride: r() * 10,
      path: [],
      node: at,
      px: p.x,
      pz: p.z,
      side: 0,
      lane: range(r, 0.6, 1.15),
      spot: null,
      pause: range(r, 0, 4),
      goingHome: false,
      speed,
      r,
    };
  }

  #add(a: CityAgent, settled: boolean): void {
    const r = rng(hash(a.id) ^ 0x9e3779b9);
    // Everyone starts at home, indoors; a newcomer comes out of its door.
    const f = this.#figure(a.id, a, this.home(a.bot), r, range(r, 2.1, 2.8) * (a.role === "bot" ? 1 : 1.08));
    this.figures.set(a.id, f);
    this.#plan(f, settled);
    f.glow = f.targetGlow;
    if (settled) f.visible = f.inside ? 0 : 1;
    f.presence = f.dim * f.visible;
  }

  /** Its agent is gone: it walks to the nearest door, goes in and is dropped. */
  #leave(f: Figure): void {
    this.#release(f);
    f.leaving = true;
    if (f.inside) return;
    this.#walkTo(f, this.#layout.nav.nearestDoor({ x: f.px, z: f.pz }), null, true);
  }

  /** Decides where a figure goes for its current state. `settled`: place it there at once. */
  #plan(f: Figure, settled: boolean): void {
    const a = f.agent;
    const hood = a.projectId ? this.#hoodOf.get(a.projectId) : undefined;
    f.goingHome = false;
    this.#release(f);
    switch (a.state as AgentState) {
      case "offline": {
        // A dim ghost outside its own front door.
        f.targetGlow = 0;
        const k = this.home(a.bot);
        if (settled) this.#place(f, k, null, false);
        else this.#walkTo(f, k, null, false);
        return;
      }
      case "working": {
        f.targetGlow = f.isBot ? 1.25 : 1;
        if (!hood) {
          f.inside = false;
          return;
        }
        const id = hood.plot.project.id;
        const taken = this.#spots.get(id) ?? [];
        const i = taken.indexOf(null);
        const spot = i >= 0 ? hood.gather[i] : undefined;
        if (spot) {
          taken[i] = f.id;
          f.spot = { hood: id, index: i };
          if (settled) this.#place(f, hood.approach, spot, false);
          else this.#walkTo(f, hood.approach, spot, false);
        } else if (settled) this.#place(f, hood.hub, null, true);
        // The forecourt is full: it works inside.
        else this.#walkTo(f, hood.hub, null, true);
        return;
      }
      case "stuck": {
        // Stands still where it is (outdoors, so it can be seen), until it is unstuck.
        f.targetGlow = 0.6;
        if (settled && hood) this.#place(f, pick(f.r, hood.wander), null, false);
        else {
          f.path = [];
          f.mode = "stand";
          f.enter = false;
          f.inside = false;
        }
        return;
      }
      case "waiting": {
        // On the owner it waves at the next corner until answered; on
        // anything else it just stops there.
        f.targetGlow = a.needsOwner ? 1 : 0.8;
        if (settled && hood) this.#place(f, pick(f.r, hood.wander), null, false);
        else {
          const i = f.path.findIndex((p) => p.key !== undefined);
          f.path = i >= 0 ? f.path.slice(0, i + 1) : [];
          f.enter = false;
          f.inside = false;
          if (f.path.length === 0) f.mode = "stand";
        }
        return;
      }
      case "finished": {
        // Done for now: walk home with the lantern turned down, and go in.
        f.targetGlow = 0.7;
        const k = this.home(a.bot);
        if (settled) this.#place(f, k, null, true);
        else this.#walkTo(f, k, null, true);
        f.goingHome = true;
        f.pause = range(f.r, 10, 30);
        return;
      }
      case "idle": {
        f.targetGlow = 0.55;
        const homeKey = this.home(a.bot);
        const homeHood = this.#layout.hoods.find((h) => homeKey.startsWith(`${h.plot.project.id}:`));
        const area = hood && f.r() < 0.75 ? hood : homeHood;
        if (!area) return;
        const goHome = f.r() < 0.12;
        const k = goHome ? homeKey : pick(f.r, area.wander);
        if (settled) this.#place(f, k, null, goHome);
        else this.#walkTo(f, k, null, goHome);
        f.pause = range(f.r, 4, 14);
      }
    }
  }

  /** Puts a figure straight at a node (or a spot off it), outdoors or in. */
  #place(f: Figure, key: string, spot: Point | null, inside: boolean): void {
    const p = spot ?? this.#layout.nav.point(key);
    Object.assign(f, { px: p.x, pz: p.z, x: p.x, z: p.z, side: 0, node: key, path: [], mode: "stand" as Mode, inside, enter: false });
  }

  #release(f: Figure): void {
    if (!f.spot) return;
    const list = this.#spots.get(f.spot.hood);
    if (list && list[f.spot.index] === f.id) list[f.spot.index] = null;
    f.spot = null;
  }

  /** Sends a figure along the graph to `key` (then on to `end`, off the graph); `enter`: go in there. */
  #walkTo(f: Figure, key: string, end: Point | null, enter: boolean): void {
    const nav = this.#layout.nav;
    let kept: PathPt[] = [];
    let from = f.node;
    if (f.mode === "walk" && !f.inside) {
      // Carry on to the next corner, then turn.
      const i = f.path.findIndex((p) => p.key !== undefined);
      if (i >= 0) {
        kept = f.path.slice(0, i + 1);
        from = f.path[i]?.key ?? from;
      }
    }
    // Already in there.
    if (f.inside && from === key && enter && !end) return;
    // Indoors it comes out of the door it went in by.
    f.inside = false;
    const keys = nav.route(from, key);
    const line = keys.length > 0 ? nav.walk(keys, f.lane, end, kept.length > 0) : [];
    f.path = [...kept, ...line];
    f.enter = enter;
    f.mode = f.path.length > 0 ? "walk" : "stand";
    if (f.mode === "stand") this.#arrive(f);
  }

  #advance(f: Figure, dt: number): void {
    let left = f.speed * dt;
    f.stride += dt;
    let dx = 0;
    let dz = 0;
    while (left > 0 && f.path.length > 0) {
      const t = f.path[0] as PathPt;
      dx = t.x - f.px;
      dz = t.z - f.pz;
      const d = Math.hypot(dx, dz);
      if (d <= left) {
        f.px = t.x;
        f.pz = t.z;
        left -= d;
        if (t.key) f.node = t.key;
        f.path.shift();
      } else {
        f.px += (dx / d) * left;
        f.pz += (dz / d) * left;
        left = 0;
      }
    }
    if (dx * dx + dz * dz > 1e-8) {
      // Turn towards the way it walks, quickly but not in one frame.
      const want = Math.atan2(dx, dz);
      let turn = want - f.heading;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      f.heading += turn * Math.min(1, dt * 10);
    }
    if (f.path.length === 0) {
      f.mode = "stand";
      this.#arrive(f);
    }
  }

  #arrive(f: Figure): void {
    if (f.enter) {
      f.inside = true;
      f.enter = false;
    }
    if (f.goingHome) {
      f.goingHome = false;
      f.pause = range(f.r, 6, 16);
    }
  }

  /**
   * Sidestepping: a walker eases left or right of its line, away from anyone
   * within PERSONAL, never past the edge of the pavement (a line's ends have no
   * room, so it always reaches its door or spot exactly). Standing figures
   * hold still. Neighbours come from a 1 m grid, rebuilt each step.
   */
  #avoid(dt: number): void {
    const grid = this.#grid;
    for (const list of grid.values()) list.length = 0;
    const cell = (x: number, z: number): number => (Math.floor(x) + 4096) * 8192 + (Math.floor(z) + 4096);
    for (const f of this.figures.values()) {
      if (f.visible < 0.5) continue;
      const k = cell(f.x, f.z);
      const list = grid.get(k);
      if (list) list.push(f);
      else grid.set(k, [f]);
    }
    const bridges = this.#layout.plan.bridges;
    for (const f of this.figures.values()) {
      const lx = Math.cos(f.heading);
      const lz = -Math.sin(f.heading);
      if (f.mode === "walk" && f.visible >= 0.5) {
        let push = 0;
        const cx = Math.floor(f.x);
        const cz = Math.floor(f.z);
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++)
            for (const o of grid.get((cx + i + 4096) * 8192 + (cz + j + 4096)) ?? []) {
              if (o === f) continue;
              const ox = f.x - o.x;
              const oz = f.z - o.z;
              const d = Math.hypot(ox, oz);
              if (d >= PERSONAL) continue;
              // Head-on or level: step to its own left (the keep-left side).
              const across = ox * lx + oz * lz;
              push += (Math.abs(across) < 0.05 ? 1 : Math.sign(across)) * (PERSONAL - d);
            }
        const room = f.path[0]?.room ?? 0;
        const want = Math.max(-room, Math.min(room, f.side + push * 0.8));
        f.side += (want - f.side) * Math.min(1, dt * (Math.abs(f.side) > room ? 8 : 4));
      } else if (f.mode === "stand" && f.side !== 0 && f.agent.state !== "stuck" && f.agent.state !== "waiting") {
        // Arrived: settle onto its spot (a stuck or waiting figure holds still).
        f.side *= Math.max(0, 1 - dt * 6);
        if (Math.abs(f.side) < 1e-4) f.side = 0;
      }
      // Left of the way it faces: (cos h, -sin h) for heading h = atan2(dx, dz).
      f.x = f.px + lx * f.side;
      f.z = f.pz + lz * f.side;
      f.y = groundY(f.x, f.z, bridges);
    }
  }

  #drop(f: Figure): void {
    this.#release(f);
    if (this.figures.delete(f.id) && f.courier) this.#couriers--;
  }
}
