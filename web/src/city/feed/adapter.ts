// Where the city's data comes from: Orion's live city feed
// (docs/city/feed.md) when it is on, else a built-in demo city that is
// labelled as such. Both arrive in the wire format and go through World.

import { MockCity } from "./mock";
import type { CityEvent, CityFeed, CitySnapshot } from "./types";
import type { Delta, Session, Snapshot } from "./wire";
import { cityEvent, World } from "./world";

export interface FeedOptions {
  /** The page's query string: `?demo` forces the demo city, `?still` freezes it, `?seed=N` picks another. */
  search?: string;
  fetch?: typeof fetch;
}

export function openCityFeed(opts: FeedOptions = {}): CityFeed {
  const q = new URLSearchParams(opts.search ?? "");
  const demo = { seed: Number(q.get("seed") ?? "7") || 7, still: q.has("still") || q.has("shot"), view: q.get("view") === "private" ? ("private" as const) : ("public" as const) };
  // Screenshots use the still demo city unless `feed=live` asks for the real feed.
  if (q.has("demo") || (q.has("shot") && q.get("feed") !== "live")) return demoFeed(demo);
  return {
    subscribe(onSnapshot, onEvent) {
      let stop: () => void = () => {};
      let stopped = false;
      void session(opts.fetch ?? fetch).then((s) => {
        if (stopped) return;
        stop = s ? liveFeed(s.private ? "private" : "public").subscribe(onSnapshot, onEvent) : demoFeed(demo).subscribe(onSnapshot, onEvent);
      });
      return () => {
        stopped = true;
        stop();
      };
    },
  };
}

/** The feed's session, or null when Orion serves no city feed. */
export async function session(f: typeof fetch = fetch): Promise<Session | null> {
  try {
    const res = await f("/api/city/session", { credentials: "same-origin" });
    if (!res.ok) return null;
    return (await res.json()) as Session;
  } catch {
    return null;
  }
}

/** The live stream: a snapshot, then deltas; EventSource reconnects by itself. */
export function liveFeed(view: "public" | "private"): CityFeed {
  return {
    subscribe(onSnapshot, onEvent) {
      const world = new World();
      const es = new EventSource(`/api/city/${view}/stream`);
      es.addEventListener("snapshot", (m) => {
        world.reset(JSON.parse((m as MessageEvent<string>).data) as Snapshot);
        onSnapshot(world.city());
      });
      es.addEventListener("delta", (m) => {
        const events = world.apply(JSON.parse((m as MessageEvent<string>).data) as Delta);
        onSnapshot(world.city());
        for (const e of events) onEvent(cityEvent(e));
      });
      return () => es.close();
    },
  };
}

export function demoFeed(opts: { seed: number; still: boolean; view: "public" | "private" }): CityFeed {
  return {
    subscribe(onSnapshot: (s: CitySnapshot) => void, onEvent: (e: CityEvent) => void) {
      const mock = new MockCity({ seed: opts.seed, view: opts.view });
      const world = new World(true);
      world.reset(mock.snapshot());
      onSnapshot(world.city());
      if (opts.still) return () => {};
      const timer = setInterval(() => {
        const events = world.apply(mock.step());
        onSnapshot(world.city());
        for (const e of events) onEvent(cityEvent(e));
      }, 2000);
      return () => clearInterval(timer);
    },
  };
}

export type LoginResult = "ok" | "wrong" | "busy" | "unset" | "failed";

/** Logs in to the private view with the owner password (docs/city/feed.md, "Logging in"). */
export async function login(password: string, f: typeof fetch = fetch): Promise<LoginResult> {
  try {
    const res = await f("/api/city/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.status === 204 || res.ok) return "ok";
    if (res.status === 401) return "wrong";
    if (res.status === 429) return "busy";
    if (res.status === 503) return "unset";
    return "failed";
  } catch {
    return "failed";
  }
}

/** Ends the private session. */
export async function logout(f: typeof fetch = fetch): Promise<void> {
  try {
    await f("/api/city/logout", { method: "POST", credentials: "same-origin" });
  } catch {
    // The page reloads the public view either way.
  }
}
