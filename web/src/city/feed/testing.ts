import { MockCity, type MockOptions } from "./mock";
import type { CitySnapshot } from "./types";
import { World } from "./world";

/** The demo city at rest, as the scene sees it. */
export function demoSnapshot(opts: MockOptions = {}): CitySnapshot {
  const w = new World(true);
  w.reset(new MockCity(opts).snapshot());
  return w.city();
}
