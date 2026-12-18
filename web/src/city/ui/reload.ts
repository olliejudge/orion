// Reloads the page when the serving Orion changes (it redeploys on each
// merge), so the front end matches the server. The first version seen is the
// page's own; when a snapshot, delta or `version` event names another, the
// reload waits for a quiet moment: the tab hidden, or no input for a while
// (the attract camera has been orbiting). Never while someone is using the
// page (the login form open, a key or pointer just used). A reload keeps the
// login session: it is an HttpOnly cookie, and the URL stays the same.

/** How long the page must have had no input before it reloads in view. */
export const RELOAD_IDLE_MS = 2 * 60_000;

export interface ReloadDeps {
  /** The tab is hidden. */
  hidden(): boolean;
  /** Milliseconds since the last input, on the map or anywhere on the page. */
  idleMs(): number;
  /** Someone is mid-interaction (a form open): never reload then. */
  busy(): boolean;
  reload(): void;
}

export class VersionWatch {
  readonly #deps: ReloadDeps;
  #loaded: string | undefined;
  #next: string | undefined;
  #done = false;

  constructor(deps: ReloadDeps) {
    this.#deps = deps;
  }

  /** The version the page was loaded with (the first one seen). */
  get loaded(): string | undefined {
    return this.#loaded;
  }

  /** The newer version waiting for a quiet moment, if any. */
  get pending(): string | undefined {
    return this.#next;
  }

  /** Notes the version the feed names now (from World: snapshot, delta or `version` event). */
  see(version: string | undefined): void {
    if (!version) return;
    if (this.#loaded === undefined) {
      this.#loaded = version;
      return;
    }
    this.#next = version === this.#loaded ? undefined : version;
    this.tick();
  }

  /** Reloads if a new version is waiting and the moment is quiet. Call on a timer and on visibility changes. */
  tick(): boolean {
    if (!this.#next || this.#done) return false;
    const d = this.#deps;
    if (d.busy()) return false;
    if (!d.hidden() && d.idleMs() < RELOAD_IDLE_MS) return false;
    this.#done = true;
    d.reload();
    return true;
  }
}

/** How often the static demo asks for its folder's version.json. */
export const BUILD_POLL_MS = 30_000;

/** Reads the sha from a demo folder's version.json; undefined when the fetch or the file fails. */
export async function fetchBuild(get: (url: string, init: RequestInit) => Promise<Response>, url = "./version.json"): Promise<string | undefined> {
  try {
    const res = await get(url, { cache: "no-store" });
    if (!res.ok) return undefined;
    const body: unknown = await res.json();
    const sha = (body as { sha?: unknown } | null)?.sha;
    return typeof sha === "string" && sha ? sha : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The static city demo has no Orion to name a version, so it polls the
 * version.json its build wrote next to index.html (scripts/city-demo.mjs)
 * and hands the sha to a VersionWatch, which reloads at a quiet moment.
 * The page's own build is the sha baked into the bundle.
 */
export class BuildPoll {
  readonly #watch: VersionWatch;
  readonly #get: () => Promise<string | undefined>;
  #inFlight = false;

  constructor(baked: string, watch: VersionWatch, get: () => Promise<string | undefined>) {
    this.#watch = watch;
    this.#get = get;
    watch.see(baked);
  }

  /** Fetches the served build once (never two at a time) and tells the watch. A failed fetch changes nothing. */
  async check(): Promise<void> {
    if (this.#inFlight) return;
    this.#inFlight = true;
    try {
      const sha = await this.#get();
      if (sha) this.#watch.see(sha);
    } finally {
      this.#inFlight = false;
    }
  }
}
