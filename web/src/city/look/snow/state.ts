// Whether it is snowing: on by default from 1 December to 6 January, off
// otherwise. `?snow=1` / `?snow=0` decide for one visit, and a fixed `?shot=`
// is snow-free unless it says `?snow=1`. The corner toggle decides and is
// remembered. A remembered choice belongs to the season it was made in, so
// turning snow off one Christmas does not keep it off the next, and turning
// it on in July lasts until the winter default takes over.

const KEY = "orion.city.snow";

/** Midwinter: 1 December to 6 January, inclusive. */
export function inSeason(d: Date): boolean {
  const m = d.getMonth();
  return m === 11 || (m === 0 && d.getDate() <= 6);
}

/** Which stretch of the year a date is in: a winter (named by its December's year) or the time between. */
export function seasonOf(d: Date): string {
  // Out of season is 7 January to 30 November: all in one calendar year.
  if (!inSeason(d)) return `off-${d.getFullYear()}`;
  return `winter-${d.getMonth() === 11 ? d.getFullYear() : d.getFullYear() - 1}`;
}

function stored(season: string, storage: Storage | undefined): boolean | null {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { on?: unknown; season?: unknown };
    return v.season === season && typeof v.on === "boolean" ? v.on : null;
  } catch {
    return null;
  }
}

/** The snow setting at page load. */
export function initialSnow(search: string, now = new Date(), storage: Storage | undefined = globalThis.localStorage): boolean {
  const params = new URLSearchParams(search);
  const q = params.get("snow");
  if (q === "1" || q === "on") return true;
  if (q === "0" || q === "off") return false;
  // Fixed screenshots stay comparable all year: snow only when asked for.
  if (params.has("shot")) return false;
  return stored(seasonOf(now), storage) ?? inSeason(now);
}

type Listener = (on: boolean) => void;

/** The page's snow setting: one value, read by the view and the toggle. */
export class SnowSetting {
  #on: boolean;
  readonly #listeners = new Set<Listener>();
  readonly #now: () => Date;
  readonly #storage: Storage | undefined;

  constructor(on: boolean, now: () => Date = () => new Date(), storage: Storage | undefined = globalThis.localStorage) {
    this.#on = on;
    this.#now = now;
    this.#storage = storage;
  }

  get on(): boolean {
    return this.#on;
  }

  /** Sets snow on or off and remembers the choice for this season. */
  set(on: boolean): void {
    if (on === this.#on) return;
    this.#on = on;
    try {
      this.#storage?.setItem(KEY, JSON.stringify({ on, season: seasonOf(this.#now()) }));
    } catch {
      // Private mode: the choice lasts this visit.
    }
    for (const l of this.#listeners) l(on);
  }

  /** Calls `l` now and on every change; returns an unsubscribe. */
  subscribe(l: Listener): () => void {
    this.#listeners.add(l);
    l(this.#on);
    return () => this.#listeners.delete(l);
  }
}

/** The one setting for this page. */
export const snow = new SnowSetting(initialSnow(globalThis.location?.search ?? ""));
