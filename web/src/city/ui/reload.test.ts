import { describe, expect, it } from "vitest";
import { RELOAD_IDLE_MS, VersionWatch } from "./reload";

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
