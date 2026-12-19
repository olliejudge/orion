import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../feed/testing";
import type { CityAgent, CityProject } from "../feed/types";
import { filterHoods, hoodEntries, hoodFromHash, hoodHash, stepActive, type HoodEntry } from "./hoods";

const project = (id: string, name: string): CityProject => ({ id, name, kind: name, state: "idle", working: 0, agents: 0, workspaces: 0 });
const agent = (id: string, projectId: string | null, extra: Partial<CityAgent> = {}): CityAgent => ({
  id,
  name: id,
  bot: "b",
  role: "worker",
  host: "h",
  state: "working",
  projectId,
  ...extra,
});
const entry = (id: string, name: string): HoodEntry => ({ id, name, agents: 0, working: 0, owner: 0, stuck: 0 });

describe("hoodEntries", () => {
  it("lists every neighbourhood alphabetically: case and accents ignored, numbers in order, the id breaking ties", () => {
    const projects = [project("p1", "tidewater"), project("p2", "Beacon"), project("p3", "app10"), project("p4", "app9"), project("p6", "Éclair"), project("p5", "beacon")];
    const names = hoodEntries({ projects, agents: [] }).map((e) => `${e.name}/${e.id}`);
    expect(names).toEqual(["app9/p4", "app10/p3", "Beacon/p2", "beacon/p5", "Éclair/p6", "tidewater/p1"]);
  });

  it("counts each neighbourhood's agents and marks the stuck and those waiting on the owner", () => {
    const projects = [project("a", "alpha"), project("b", "beta")];
    const agents = [
      agent("1", "a"),
      agent("2", "a", { state: "stuck", stuck: true }),
      agent("3", "a", { state: "waiting", needsOwner: true, waitCode: "owner" }),
      agent("4", "a", { state: "waiting", waitCode: "ci" }),
      agent("5", "b", { state: "idle" }),
      agent("6", null),
      agent("7", "gone"),
    ];
    const [a, b] = hoodEntries({ projects, agents });
    expect(a).toEqual({ id: "a", name: "alpha", agents: 4, working: 1, owner: 1, stuck: 1 });
    expect(b).toEqual({ id: "b", name: "beta", agents: 1, working: 0, owner: 0, stuck: 0 });
  });

  it("carries names and counts only, never a task or a branch, even from a private snapshot", () => {
    const snap = demoSnapshot({ view: "private" });
    const entries = hoodEntries(snap);
    expect(entries).toHaveLength(snap.projects.length);
    const text = JSON.stringify(entries);
    for (const a of snap.agents) {
      if (a.task) expect(text).not.toContain(a.task);
      if (a.branch) expect(text).not.toContain(a.branch);
    }
    for (const e of entries) expect(Object.keys(e).sort()).toEqual(["agents", "id", "name", "owner", "stuck", "working"]);
  });

  it("follows the projects live: one comes, one goes", () => {
    const before = hoodEntries({ projects: [project("a", "alpha"), project("b", "beta")], agents: [] });
    const after = hoodEntries({ projects: [project("b", "beta"), project("c", "gamma")], agents: [] });
    expect(before.map((e) => e.id)).toEqual(["a", "b"]);
    expect(after.map((e) => e.id)).toEqual(["b", "c"]);
    expect(hoodEntries(null)).toEqual([]);
  });
});

describe("filterHoods", () => {
  const all = [entry("1", "beacon-watch"), entry("2", "gasworks-infra"), entry("3", "lantern-works"), entry("4", "Wireline API"), entry("5", "kiln-ci"), entry("6", "Ölmühle")];

  it("puts names that start with the filter first, then a word that does, then anywhere", () => {
    expect(filterHoods(all, "w").map((e) => e.name)).toEqual(["Wireline API", "beacon-watch", "lantern-works", "gasworks-infra"]);
    expect(filterHoods(all, "works").map((e) => e.name)).toEqual(["lantern-works", "gasworks-infra"]);
  });

  it("ignores case, accents and surrounding space; blank keeps every row", () => {
    expect(filterHoods(all, "  API ").map((e) => e.id)).toEqual(["4"]);
    expect(filterHoods(all, "olm").map((e) => e.id)).toEqual(["6"]);
    expect(filterHoods(all, "")).toEqual(all);
    expect(filterHoods(all, "zzz")).toEqual([]);
  });
});

describe("the deep link", () => {
  const all = [entry("p-1", "lantern-works"), entry("p-2", "Night Market"), entry("p-3", "Ölmühle")];

  it("names a neighbourhood in the hash, and reads it back", () => {
    for (const e of all) expect(hoodFromHash(hoodHash(e.name), all)).toBe(e.id);
    expect(hoodHash("Night Market")).toBe("#n=Night%20Market");
  });

  it("takes an id, a looser spelling and other hash parameters; anything else names nothing", () => {
    expect(hoodFromHash("#n=p-2", all)).toBe("p-2");
    expect(hoodFromHash("#n=night%20market", all)).toBe("p-2");
    expect(hoodFromHash("#x=1&n=lantern-works", all)).toBe("p-1");
    expect(hoodFromHash("#n=nowhere", all)).toBeNull();
    expect(hoodFromHash("", all)).toBeNull();
    expect(hoodFromHash("#top", all)).toBeNull();
  });
});

describe("stepActive", () => {
  it("steps and wraps with the arrows and jumps with Home, End and the page keys", () => {
    expect(stepActive("ArrowDown", 0, 3)).toBe(1);
    expect(stepActive("ArrowDown", 2, 3)).toBe(0);
    expect(stepActive("ArrowUp", 0, 3)).toBe(2);
    expect(stepActive("ArrowUp", -1, 3)).toBe(2);
    expect(stepActive("End", 0, 3)).toBe(2);
    expect(stepActive("Home", 2, 3)).toBe(0);
    expect(stepActive("PageDown", 0, 30)).toBe(5);
    expect(stepActive("PageUp", 2, 30)).toBe(0);
    expect(stepActive("a", 0, 3)).toBeNull();
    expect(stepActive("ArrowDown", 0, 0)).toBeNull();
  });
});
