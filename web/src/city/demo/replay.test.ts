import { describe, expect, it } from "vitest";
import type { CitySnapshot } from "../feed/types";
import { parseReplay, REWIND_MS, replayFeed, shifted } from "./replay";
import recording from "./synthetic-public.jsonl?raw";

/** A fake clock that runs scheduled callbacks in time order. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const q = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimeout: (fn: () => void, ms: number): unknown => {
      const id = next++;
      q.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (id: unknown): void => void q.delete(id as number),
    advance(ms: number): void {
      const end = now + ms;
      for (;;) {
        const due = [...q].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        q.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
    get pending(): number {
      return q.size;
    },
  };
}

const states = (s: CitySnapshot): string =>
  s.agents
    .map((a) => `${a.id}:${a.state}${a.stuck ? "!" : ""}`)
    .sort()
    .join(" ");

describe("the city demo's replay", () => {
  const r = parseReplay(recording);

  it("is the synthetic city's public view, with the looks the demo is for", () => {
    expect(r.snapshot.view).toBe("public");
    expect(recording).not.toMatch(/"private"|Synthetic|synthetic\/|refs\/heads/);
    expect(r.snapshot.projects.length).toBeGreaterThanOrEqual(5);
    expect(r.snapshot.bots.length).toBeGreaterThanOrEqual(5);
    expect(r.period).toBe(150_000);
  });

  it("shows a stuck worker and a waiting one, and loops back to its start", () => {
    const clock = fakeClock();
    const seen: CitySnapshot[] = [];
    const stop = replayFeed(r, clock).subscribe(
      (s) => seen.push(s),
      () => {},
    );
    // The recording's first deltas share the snapshot's time, so they play at once.
    clock.advance(0);
    const start = seen.at(-1)!;
    expect(start.demo).toBe(true);
    expect(start.visibility).toBe("public");
    expect(start.agents.some((a) => a.stuck)).toBe(true);
    expect(start.agents.every((a) => a.task === undefined && a.branch === undefined && a.workspace === undefined)).toBe(true);

    clock.advance(r.period / 2);
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.some((s) => s.agents.some((a) => a.role === "worker" && a.state === "waiting"))).toBe(true);

    // The end of the pass: extra workers finish, then leave, and the city is
    // back where it started, stuck worker included.
    clock.advance(r.period / 2 - 1);
    const home = seen.length;
    clock.advance(1);
    expect(seen.length).toBe(home + 1);
    expect(seen.at(-1)!.agents.filter((a) => a.state === "finished").length).toBeGreaterThan(seen.at(-2)!.agents.filter((a) => a.state === "finished").length);
    clock.advance(REWIND_MS);
    const back = seen.at(-1)!;
    expect(states(back)).toBe(states(start));
    expect(back.projects.map((p) => `${p.id}:${p.state}`)).toEqual(start.projects.map((p) => `${p.id}:${p.state}`));

    // And it goes round again.
    const n = seen.length;
    clock.advance(r.period);
    expect(seen.length).toBeGreaterThan(n + 10);
    stop();
    expect(clock.pending).toBe(0);
  });

  it("moves every time on, so the clock never runs backwards", () => {
    const s = shifted(r.snapshot, 1000);
    expect(s.ts).toBe(r.snapshot.ts + 1000);
    expect(s.agents[0]!.since).toBe((r.snapshot.agents[0]!.since ?? 0) + 1000);
    expect(s.machines[0]!.name).toBe(r.snapshot.machines[0]!.name);
  });

  it("stands still when asked", () => {
    const clock = fakeClock();
    replayFeed(r, { ...clock, still: true }).subscribe(
      () => {},
      () => {},
    );
    expect(clock.pending).toBe(0);
  });
});
