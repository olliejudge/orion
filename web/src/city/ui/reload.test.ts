import { describe, expect, it } from "vitest";
import { BuildPoll, fetchBuild, RELOAD_IDLE_MS, VersionWatch } from "./reload";

const page = (o: { hidden?: boolean; idleMs?: number; busy?: boolean } = {}) => {
  const s = { hidden: false, idleMs: 0, busy: false, reloads: 0, ...o };
  const w = new VersionWatch({ hidden: () => s.hidden, idleMs: () => s.idleMs, busy: () => s.busy, reload: () => s.reloads++ });
  return { s, w };
};

describe("VersionWatch", () => {
  it("takes the first version as the page's own and never reloads for it", () => {
    const { s, w } = page({ hidden: true });
    w.see(undefined);
    w.see("1.3.0");
    w.see("1.3.0");
    expect(w.loaded).toBe("1.3.0");
    expect(s.reloads).toBe(0);
  });

  it("reloads at once for a new version when the tab is hidden", () => {
    const { s, w } = page({ hidden: true });
    w.see("1.3.0");
    w.see("1.4.0");
    expect(s.reloads).toBe(1);
  });

  it("waits while someone uses the page, then reloads once it has been idle a while", () => {
    const { s, w } = page({ idleMs: 5_000 });
    w.see("1.3.0");
    w.see("1.4.0");
    expect(s.reloads).toBe(0);
    expect(w.pending).toBe("1.4.0");
    s.idleMs = RELOAD_IDLE_MS + 1;
    expect(w.tick()).toBe(true);
    expect(s.reloads).toBe(1);
    // Only once.
    w.tick();
    w.see("1.5.0");
    expect(s.reloads).toBe(1);
  });

  it("never reloads mid-interaction, even hidden", () => {
    const { s, w } = page({ hidden: true, busy: true, idleMs: RELOAD_IDLE_MS * 10 });
    w.see("1.3.0");
    w.see("1.4.0");
    expect(s.reloads).toBe(0);
    s.busy = false;
    w.tick();
    expect(s.reloads).toBe(1);
  });

  it("forgets a pending reload when the server goes back to the page's version", () => {
    const { s, w } = page();
    w.see("1.3.0");
    w.see("1.4.0");
    w.see("1.3.0");
    s.hidden = true;
    w.tick();
    expect(s.reloads).toBe(0);
  });
});

describe("fetchBuild", () => {
  const ok = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });

  it("reads the sha, asking past the cache", async () => {
    const calls: [string, RequestInit][] = [];
    const sha = await fetchBuild(async (u, i) => {
      calls.push([u, i]);
      return new Response('{"sha":"abc123","built":"2026-12-18T00:00:00Z"}');
    });
    expect(sha).toBe("abc123");
    expect(calls).toEqual([["./version.json", { cache: "no-store" }]]);
  });

  it("is quiet about failures", async () => {
    expect(await fetchBuild(async () => Promise.reject(new Error("offline")))).toBeUndefined();
    expect(await fetchBuild(async () => new Response("nope", { status: 404 }))).toBeUndefined();
    expect(await fetchBuild(async () => new Response("<html>"))).toBeUndefined();
    expect(await fetchBuild(ok({ sha: 7 }))).toBeUndefined();
    expect(await fetchBuild(ok(null))).toBeUndefined();
  });
});

describe("BuildPoll", () => {
  const setup = (served: (string | undefined)[], o: { hidden?: boolean; idleMs?: number } = {}) => {
    const { s, w } = page(o);
    const poll = new BuildPoll("aaa", w, async () => served.shift());
    return { s, w, poll };
  };

  it("does nothing while the served build is the baked one, or the fetch fails", async () => {
    const { s, w, poll } = setup(["aaa", undefined, "aaa"], { hidden: true });
    await poll.check();
    await poll.check();
    await poll.check();
    expect(w.loaded).toBe("aaa");
    expect(s.reloads).toBe(0);
  });

  it("reloads for a new build at once when hidden", async () => {
    const { s, poll } = setup(["bbb"], { hidden: true });
    await poll.check();
    expect(s.reloads).toBe(1);
  });

  it("waits for the camera to be idle when visible", async () => {
    const { s, w, poll } = setup(["bbb"], { idleMs: 1_000 });
    await poll.check();
    expect(s.reloads).toBe(0);
    expect(w.pending).toBe("bbb");
    s.idleMs = RELOAD_IDLE_MS;
    w.tick();
    expect(s.reloads).toBe(1);
  });

  it("never runs two fetches at once", async () => {
    const { w } = page();
    let n = 0;
    let release: (v: string) => void = () => {};
    const poll = new BuildPoll("aaa", w, () => {
      n++;
      return new Promise((r) => (release = r));
    });
    const first = poll.check();
    await poll.check();
    expect(n).toBe(1);
    release("aaa");
    await first;
    void poll.check();
    expect(n).toBe(2);
  });
});
