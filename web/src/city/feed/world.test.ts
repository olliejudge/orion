import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MockCity } from "./mock";
import type { Snapshot } from "./wire";
import { cityEvent, World } from "./world";

const fixture = (name: string): Snapshot =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../docs/city/fixtures", name), "utf8")) as Snapshot;

describe("World", () => {
  it("reads the recorded public fixture: one figure per bot and worker, no private text", () => {
    const snap = fixture("snapshot-public.json");
    const w = new World();
    w.reset(snap);
    const city = w.city();
    expect(city.projects).toHaveLength(snap.projects.length);
    const workers = snap.agents.filter((a) => a.role === "worker").length;
    expect(city.agents).toHaveLength(snap.bots.length + workers);
    for (const a of city.agents) {
      expect(a.task).toBeUndefined();
      expect(a.branch).toBeUndefined();
    }
  });

  it("carries task text and branches in the private view", () => {
    const w = new World();
    w.reset(fixture("snapshot-private.json"));
    expect(w.city().agents.some((a) => a.task && a.branch)).toBe(true);
  });

  it("shows agents on an offline machine as offline, not gone", () => {
    const mock = new MockCity({ seed: 3 });
    const snap = mock.snapshot();
    for (const m of snap.machines) m.online = false;
    const w = new World();
    w.reset(snap);
    expect(w.city().agents.every((a) => a.state === "offline")).toBe(true);
  });

  it("applies the mock's deltas and turns its events into city events", () => {
    const mock = new MockCity({ seed: 5 });
    const w = new World(true);
    w.reset(mock.snapshot());
    const kinds = new Set<string>();
    for (let i = 0; i < 200; i++) for (const e of w.apply(mock.step())) kinds.add(cityEvent(e).kind);
    expect(kinds.has("agent.started")).toBe(true);
    expect(kinds.has("commit")).toBe(true);
    expect(w.city().demo).toBe(true);
  });
});
