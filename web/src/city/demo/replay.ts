// Plays a recorded public stream (a snapshot line, then one delta per line,
// as docs/city/feed.md sends them) on a loop, for the static city demo. It
// goes through World like live data. At the end of each pass it walks the
// city back to the first snapshot instead of cutting: workers the start
// does not have finish and walk home, then leave, and everyone else takes
// their starting state. Every time is moved on by one pass per loop, so the
// city's clock (and with it "stuck") never runs backwards.

import type { CityEvent, CityFeed, CitySnapshot } from "../feed/types";
import type { Delta, Entities, Snapshot } from "../feed/wire";
import { cityEvent, World } from "../feed/world";

type Kind = keyof Entities;
const KINDS: Kind[] = ["machines", "projects", "bots", "workspaces", "agents"];

/** How long the walk home takes before the extra workers leave, ms. */
export const REWIND_MS = 6000;

export interface Replay {
  snapshot: Snapshot;
  deltas: Delta[];
  /** One pass, ms: the last delta's time less the snapshot's, plus one step. */
  period: number;
}

export function parseReplay(text: string): Replay {
  const lines = text
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Snapshot | Delta);
  const [first, ...rest] = lines;
  if (!first || first.type !== "snapshot") throw new Error("a replay starts with a snapshot");
  const deltas = rest.filter((l): l is Delta => l.type === "delta");
  const last = deltas.at(-1)?.ts ?? first.ts;
  // A step is the most common gap between distinct delta times.
  const gaps = new Map<number, number>();
  let prev = first.ts;
  for (const d of deltas) {
    if (d.ts > prev) gaps.set(d.ts - prev, (gaps.get(d.ts - prev) ?? 0) + 1);
    prev = d.ts;
  }
  const step = [...gaps].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 2000;
  return { snapshot: first, deltas, period: last - first.ts + step };
}

const TIME_KEYS = ["ts", "since", "lastActivity", "lastSeen", "createdAt"] as const;

/** A deep copy with every time moved on by `by` ms. */
export function shifted<T>(v: T, by: number): T {
  return JSON.parse(JSON.stringify(v), function (this: Record<string, unknown>, key, val: unknown) {
    return by !== 0 && (TIME_KEYS as readonly string[]).includes(key) && typeof val === "number" ? val + by : val;
  }) as T;
}

function emptyEntities(): Entities {
  return { machines: [], projects: [], bots: [], workspaces: [], agents: [] };
}

/** One pass's steps: deltas that share a time are sent together. */
interface Step {
  at: number; // ms from the start of the pass
  deltas: Delta[];
}

function steps(r: Replay): Step[] {
  const out: Step[] = [];
  for (const d of r.deltas) {
    const at = d.ts - r.snapshot.ts;
    const last = out.at(-1);
    if (last && last.at === at) last.deltas.push(d);
    else out.push({ at, deltas: [d] });
  }
  return out;
}

/**
 * The two deltas that take `now` (the entities as they stand at the end of
 * a pass) back to `start`: first the workers `start` lacks finish while all
 * else returns to its start; then, REWIND_MS later, they and every other
 * extra entity are removed.
 */
export function rewind(now: Entities, start: Snapshot, ts: number): [Delta, Delta] {
  const first = emptyEntities();
  const remove: Delta["remove"] = {};
  for (const k of KINDS) {
    const keep = new Set((start[k] as { id: string }[]).map((e) => e.id));
    (first[k] as unknown[]).push(...start[k]);
    const extra = (now[k] as { id: string }[]).filter((e) => !keep.has(e.id));
    if (extra.length) remove[k] = extra.map((e) => e.id);
    if (k === "agents")
      for (const a of now.agents) if (!keep.has(a.id) && a.state !== "finished") first.agents.push({ ...a, state: "finished", since: ts, lastActivity: ts });
  }
  const base = { type: "delta" as const, view: start.view, seq: 0, events: [], totals: start.totals };
  return [
    { ...base, ts, upsert: first, remove: {} },
    { ...base, ts: ts + REWIND_MS, upsert: emptyEntities(), remove },
  ];
}

export interface ReplayOptions {
  /** Schedules work; tests pass a fake clock. */
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
  /** Freeze on the first snapshot. */
  still?: boolean;
}

/** A CityFeed that plays `r` forever. */
export function replayFeed(r: Replay, opts: ReplayOptions = {}): CityFeed {
  const set = opts.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clear = opts.clearTimeout ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const pass = steps(r);
  return {
    subscribe(onSnapshot: (s: CitySnapshot) => void, onEvent: (e: CityEvent) => void) {
      const world = new World(true);
      // What the world holds, kept here too so the rewind can see it.
      const mirror = new Map<Kind, Map<string, { id: string }>>(KINDS.map((k) => [k, new Map()]));
      const track = (e: Entities, remove: Delta["remove"] = {}): void => {
        for (const k of KINDS) {
          const m = mirror.get(k)!;
          for (const x of e[k] as { id: string }[]) m.set(x.id, x);
          for (const id of remove[k] ?? []) m.delete(id);
        }
      };
      const send = (d: Delta): void => {
        track(d.upsert, d.remove);
        const events = world.apply(d);
        onSnapshot(world.city());
        for (const e of events) onEvent(cityEvent(e));
      };
      const start = shifted(r.snapshot, 0);
      world.reset(start);
      track(start);
      onSnapshot(world.city());
      if (opts.still) return () => {};

      let timer: unknown;
      let loop = 0;
      let i = 0;
      const next = (): void => {
        const offset = loop * (r.period + REWIND_MS);
        const s = pass[i];
        if (s) {
          const prevAt = i === 0 ? 0 : pass[i - 1]!.at;
          timer = set(() => {
            for (const d of s.deltas) send(shifted(d, offset));
            i++;
            next();
          }, s.at - prevAt);
          return;
        }
        // End of the pass: walk back to the start, then go round again.
        const lastAt = pass.at(-1)?.at ?? 0;
        const ts = r.snapshot.ts + offset + r.period;
        const now = emptyEntities();
        for (const k of KINDS) (now[k] as unknown[]).push(...mirror.get(k)!.values());
        const [home, leave] = rewind(now, shifted(r.snapshot, offset + r.period + REWIND_MS), ts);
        timer = set(() => {
          send(home);
          timer = set(() => {
            send(leave);
            loop++;
            i = 0;
            // The next pass's first step comes one step after the rewind.
            next();
          }, REWIND_MS);
        }, r.period - lastAt);
      };
      next();
      return () => clear(timer);
    },
  };
}
