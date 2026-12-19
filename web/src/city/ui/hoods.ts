// The neighbourhood menu's data: one row per project, in a steady order,
// with its live agent count and whether any agent there is stuck or waiting
// on the owner; the type-to-filter match; and the deep link in the URL hash
// (#n=<project name>). Free of the DOM so it can be tested.
//
// Only what the public snapshot carries: project names and agent states.
// Never a task or a branch.

import type { CitySnapshot } from "../feed/types";
import { displayOf } from "../sim/display";

export interface HoodEntry {
  id: string;
  name: string;
  /** Agents in it now (every lantern there: bots and workers). */
  agents: number;
  working: number;
  /** Agents there waiting on the owner. */
  owner: number;
  stuck: number;
}

/** Show the filter box from this many neighbourhoods up. */
export const FILTER_FROM = 8;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * Every neighbourhood, alphabetical by name (numbers in order, case and
 * accents ignored; the id breaks a tie). The order stays put as agents come
 * and go, so a row is where the eye left it; the markers carry the urgency.
 */
export function hoodEntries(snap: Pick<CitySnapshot, "projects" | "agents"> | null): HoodEntry[] {
  if (!snap) return [];
  const byId = new Map<string, HoodEntry>();
  for (const p of snap.projects) byId.set(p.id, { id: p.id, name: p.name, agents: 0, working: 0, owner: 0, stuck: 0 });
  for (const a of snap.agents) {
    const e = a.projectId ? byId.get(a.projectId) : undefined;
    if (!e) continue;
    e.agents++;
    const key = displayOf(a).key;
    if (key === "owner") e.owner++;
    else if (key === "stuck") e.stuck++;
    else if (key === "working") e.working++;
  }
  return [...byId.values()].sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Lower case, accents off, for matching. */
function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * The rows that match a typed filter: names that start with it first, then
 * a word inside that starts with it ("works" finds "lantern-works"), then
 * anywhere; each group keeps the menu's order. Blank matches everything.
 */
export function filterHoods(entries: readonly HoodEntry[], query: string): HoodEntry[] {
  const q = fold(query.trim());
  if (!q) return [...entries];
  const groups: HoodEntry[][] = [[], [], []];
  for (const e of entries) {
    const n = fold(e.name);
    if (n.startsWith(q)) groups[0]?.push(e);
    else if (n.split(/[\s\-_./:]+/).some((w) => w.startsWith(q))) groups[1]?.push(e);
    else if (n.includes(q)) groups[2]?.push(e);
  }
  return groups.flat();
}

/** The hash that names a neighbourhood: `#n=<name>`, the name encoded. */
export function hoodHash(name: string): string {
  return `#n=${encodeURIComponent(name)}`;
}

/** The neighbourhood a hash names (by name, else by id), or null. */
export function hoodFromHash(hash: string, entries: readonly Pick<HoodEntry, "id" | "name">[]): string | null {
  const raw = new URLSearchParams(hash.replace(/^#/, "")).get("n");
  if (!raw) return null;
  const want = raw.trim();
  const exact = entries.find((e) => e.name === want) ?? entries.find((e) => e.id === want);
  if (exact) return exact.id;
  const folded = fold(want);
  return entries.find((e) => fold(e.name) === folded)?.id ?? null;
}

/** The row a key moves to: arrows step and wrap, Home and End go to the ends. Null for any other key. */
export function stepActive(key: string, active: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowDown":
      return active < 0 ? 0 : (active + 1) % count;
    case "ArrowUp":
      return active < 0 ? count - 1 : (active - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "PageDown":
      return Math.min(count - 1, Math.max(0, active) + 5);
    case "PageUp":
      return Math.max(0, active - 5);
    default:
      return null;
  }
}
