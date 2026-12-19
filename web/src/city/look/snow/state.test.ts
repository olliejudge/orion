import { describe, expect, it } from "vitest";
import { initialSnow, inSeason, seasonOf, SnowSetting } from "./state";

class Mem implements Storage {
  #m = new Map<string, string>();
  get length(): number {
    return this.#m.size;
  }
  clear(): void {
    this.#m.clear();
  }
  getItem(k: string): string | null {
    return this.#m.get(k) ?? null;
  }
  key(i: number): string | null {
    return [...this.#m.keys()][i] ?? null;
  }
  removeItem(k: string): void {
    this.#m.delete(k);
  }
  setItem(k: string, v: string): void {
    this.#m.set(k, v);
  }
}

const day = (y: number, m: number, d: number): Date => new Date(y, m - 1, d, 12);

describe("snow season", () => {
  it("is on from 1 December to 6 January", () => {
    expect(inSeason(day(2026, 11, 30))).toBe(false);
    expect(inSeason(day(2026, 12, 1))).toBe(true);
    expect(inSeason(day(2026, 12, 25))).toBe(true);
    expect(inSeason(day(2027, 1, 6))).toBe(true);
    expect(inSeason(day(2027, 1, 7))).toBe(false);
    expect(inSeason(day(2027, 7, 1))).toBe(false);
  });

  it("names one winter across the new year", () => {
    expect(seasonOf(day(2026, 12, 20))).toBe(seasonOf(day(2027, 1, 3)));
    expect(seasonOf(day(2026, 12, 20))).not.toBe(seasonOf(day(2027, 12, 20)));
  });

  it("lets the query decide, then a remembered choice, then the date", () => {
    const st = new Mem();
    expect(initialSnow("", day(2026, 12, 18), st)).toBe(true);
    expect(initialSnow("", day(2026, 8, 18), st)).toBe(false);
    expect(initialSnow("?snow=0", day(2026, 12, 18), st)).toBe(false);
    expect(initialSnow("?snow=1", day(2026, 8, 18), st)).toBe(true);
    expect(initialSnow("?shot=overview", day(2026, 12, 18), st)).toBe(false);
    expect(initialSnow("?shot=overview&snow=1", day(2026, 8, 18), st)).toBe(true);
    new SnowSetting(true, () => day(2026, 12, 18), st).set(false);
    expect(initialSnow("", day(2027, 1, 2), st)).toBe(false);
    expect(initialSnow("?snow=1", day(2027, 1, 2), st)).toBe(true);
    // Next winter starts from the default again.
    expect(initialSnow("", day(2027, 12, 2), st)).toBe(true);
  });

  it("tells its listeners", () => {
    const s = new SnowSetting(false, () => day(2026, 12, 18), new Mem());
    const seen: boolean[] = [];
    const off = s.subscribe((v) => seen.push(v));
    s.set(true);
    s.set(true);
    off();
    s.set(false);
    expect(seen).toEqual([false, true]);
  });
});
