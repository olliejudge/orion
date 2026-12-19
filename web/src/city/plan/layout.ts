// Where everything goes: the river, the banks, and one plot per project.
// Pure and deterministic: the same projects always give the same city, and
// adding a project moves at most the ones it collides with.

import type { CityProject } from "../feed/types";
import { hash, range, rng } from "../rand";
import { ARCHETYPES, archetypeFor, LOW, RIVERSIDE, type Archetype } from "./landmarks";

/** The river runs along x; north is -z (the moon side). */
export const RIVER = { halfWidth: 24, amplitude: 9, wavelength: 95, waterY: -1.4 } as const;
/** Width of the road along the top of each embankment. */
export const EMBANKMENT_ROAD = 5;
/** The embankment lamps: their spacing along x, how far past the city's ends the rows run, and the south row's shift (look/nocturne/ground.ts). */
export const EMBANKMENT_LAMPS = { step: 8.5, beyond: 60, southShift: 4 } as const;
/**
 * The bridges: each runs straight across the river at its x, from quay to
 * quay. `halfSpan` reaches past both quay walls onto the embankment roads;
 * `walk` is the half width figures may use between the parapets; `rise` is
 * how far the deck's crown stands above its ends (`deck`, the ground there).
 */
export const BRIDGE = { halfSpan: RIVER.halfWidth + 3, walk: 2.1, deck: 0.3, rise: 2.75 } as const;
/** Half the walkable width of an embankment road, kept clear of the quay parapet and the first row's fronts. */
export const ROAD_WALK = 1.9;
/**
 * The vanishing street runs up the north bank's middle from the quay to the
 * Crooked Hour (look/nocturne/fabric.ts, MAIN). It is scenery: no plot
 * stands in it and no lane crosses it, so nobody walks it. `clear` is half
 * the width it and its houses take, at its widest.
 */
export const VANISHING_STREET = { x: 0, clear: 15.5 } as const;

/** Height of the ground at (x, z): a bridge deck where one crosses, else 0. */
export function groundY(x: number, z: number, bridges: readonly number[]): number {
  const dz = z - riverZ(x);
  if (Math.abs(dz) >= BRIDGE.halfSpan) return 0;
  for (const bx of bridges) if (Math.abs(x - bx) < BRIDGE.walk + 0.6) return BRIDGE.deck + BRIDGE.rise * (1 - (dz / BRIDGE.halfSpan) ** 2);
  return 0;
}

const COLUMN_SPACING = 46;
const ROW_GAP = 12;
const PLOT_MIN = 11;
const PLOT_MAX = 15;
/** How far a plot may stand off its column, along the river. */
const PLOT_JITTER = 6;
/** How far a plot's exits and their lanes stand past its edge (neighbourhood.ts). */
const EXIT_REACH = 6.5;

/** The river's centre line at x. */
export function riverZ(x: number): number {
  return RIVER.amplitude * Math.sin(x / RIVER.wavelength);
}

/** Whether the ground point (x, z) is water. */
export function inRiver(x: number, z: number): boolean {
  return Math.abs(z - riverZ(x)) < RIVER.halfWidth;
}

export type Bank = "north" | "south";

export interface Plot {
  project: CityProject;
  x: number;
  z: number;
  radius: number;
  bank: Bank;
  /** 0 = facing the river, 1 = behind. */
  row: 0 | 1;
  landmark: Archetype;
  /** Seed for everything inside the plot. */
  seed: number;
}

export interface CityPlan {
  plots: Plot[];
  /** Half the city's length along the river. */
  halfLength: number;
  /** x of each bridge. */
  bridges: number[];
  columns: number;
}

interface Slot {
  column: number;
  bank: Bank;
  row: 0 | 1;
  /** Lower is better: near the river and the centre first. */
  rank: number;
}

function columnsFor(n: number): number {
  return n <= 20 ? 8 : Math.ceil((n * 1.6) / 4);
}

function slotsFor(columns: number): Slot[] {
  const slots: Slot[] = [];
  const mid = (columns - 1) / 2;
  for (let c = 0; c < columns; c++)
    for (const bank of ["north", "south"] as const)
      for (const row of [0, 1] as const) {
        // None that could reach the vanishing street, at its full jitter and size, with its exits.
        if (bank === "north" && Math.abs(columnX(c, columns) + (row === 1 ? COLUMN_SPACING * 0.25 : 0) - VANISHING_STREET.x) < VANISHING_STREET.clear + PLOT_JITTER + PLOT_MAX + EXIT_REACH) continue;
        slots.push({ column: c, bank, row, rank: Math.abs(c - mid) + row * 3.2 + (bank === "south" ? 0.3 : 0) });
      }
  return slots;
}

/** Each project's landmark: its kind's archetype if still free, else an unused one. */
export function assignLandmarks(projects: readonly CityProject[]): Map<string, Archetype> {
  const order = [...projects].sort((a, b) => hash(a.id) - hash(b.id) || a.id.localeCompare(b.id));
  const out = new Map<string, Archetype>();
  const used = new Map<Archetype, number>();
  const uses = (a: Archetype): number => used.get(a) ?? 0;
  for (const p of order) {
    const round = Math.floor(out.size / ARCHETYPES.length);
    const wanted = archetypeFor(p.kind);
    let chosen: Archetype;
    if (wanted && uses(wanted) <= round) chosen = wanted;
    else {
      // Probe from a hashed start, so one newcomer reshuffles as few others as possible.
      const start = hash(`${p.id}/landmark`) % ARCHETYPES.length;
      chosen = "townhouse";
      for (let i = 0; i < ARCHETYPES.length; i++) {
        const a = ARCHETYPES[(start + i) % ARCHETYPES.length];
        if (a && uses(a) <= round) {
          chosen = a;
          break;
        }
      }
    }
    used.set(chosen, uses(chosen) + 1);
    out.set(p.id, chosen);
  }
  return out;
}

/** Lays out one plot per project along both banks. */
export function planCity(projects: readonly CityProject[]): CityPlan {
  const columns = columnsFor(projects.length);
  const slots = slotsFor(columns).sort((a, b) => a.rank - b.rank);
  const taken = new Set<number>();
  const landmarks = assignLandmarks(projects);
  const order = [...projects].sort((a, b) => hash(a.id) - hash(b.id) || a.id.localeCompare(b.id));
  const plots: Plot[] = [];
  for (const p of order) {
    const landmark = landmarks.get(p.id) ?? "townhouse";
    const riverside = RIVERSIDE.has(landmark);
    // Biased towards good slots, but spread by the project's own hash.
    const u = hash(`${p.id}/slot`) / 4294967296;
    // The south slots in front of the overview (and the ride's way home) are for low landmarks.
    const fits = (i: number): boolean => LOW.has(landmark) || !inFront(slots[i], columns);
    let candidates = slots.map((_, i) => i).filter((i) => (!riverside || slots[i]?.row === 0) && fits(i));
    if (candidates.every((i) => taken.has(i))) candidates = slots.map((_, i) => i).filter((i) => !riverside || slots[i]?.row === 0);
    if (candidates.every((i) => taken.has(i))) candidates = slots.map((_, i) => i);
    let k = Math.floor(u * u * candidates.length);
    for (let tries = 0; tries < candidates.length; tries++) {
      const i = candidates[(k + tries) % candidates.length] ?? 0;
      if (!taken.has(i)) {
        k = i;
        break;
      }
    }
    if (taken.has(k)) k = slots.findIndex((_, i) => !taken.has(i));
    taken.add(k);
    const slot = slots[k];
    if (!slot) continue;
    plots.push(placePlot(p, slot, columns, landmark));
  }
  plots.sort((a, b) => a.x - b.x || a.z - b.z);
  const bridges: number[] = [];
  for (let c = 0; c < columns - 1; c += 2) bridges.push(columnX(c, columns) + COLUMN_SPACING / 2 + range(rng(`bridge${c}`), -5, 5));
  return { plots, halfLength: (columns / 2) * COLUMN_SPACING + 40, bridges, columns };
}

/** Whether a slot is on the south bank in front of the overview: its column within 50 of the middle. */
function inFront(slot: Slot | undefined, columns: number): boolean {
  return slot?.bank === "south" && Math.abs(columnX(slot.column, columns)) < 50;
}

function columnX(c: number, columns: number): number {
  return (c - (columns - 1) / 2) * COLUMN_SPACING;
}

function placePlot(project: CityProject, slot: Slot, columns: number, landmark: Archetype): Plot {
  const r = rng(`${project.id}/plot`);
  const radius = range(r, PLOT_MIN, PLOT_MAX);
  const x = columnX(slot.column, columns) + range(r, -PLOT_JITTER, PLOT_JITTER) + (slot.row === 1 ? COLUMN_SPACING * 0.25 : 0);
  const side = slot.bank === "north" ? -1 : 1;
  const near = RIVER.halfWidth + EMBANKMENT_ROAD + 2 + radius;
  const off = slot.row === 0 ? near : near + PLOT_MAX + ROW_GAP + radius;
  const z = riverZ(x) + side * (off + range(r, 0, 3));
  return { project, x, z, radius, bank: slot.bank, row: slot.row, landmark, seed: hash(project.id) };
}
