// Summary mode: the server sends collapsed folders as single tree entries
// (FileEntry.files) and folds each worktree's changes inside one into an
// entry at its path (ChangeEntry.files). These tests cover the client end:
// the store, the layouts, the visuals, the counts and which folders to open.
// Synthetic paths only.
import { describe, expect, it } from "vitest";
import { encodeAll } from "./layout/encoding";
import { makeState, wt } from "./layout/fixtures";
import { computeFrame } from "./layout/frame";
import { buildTree } from "./layout/nodes";
import { behindStub, foldersToOpen, OPEN_PX } from "./layout/opener";
import { cullLayout, packTree, type Circle } from "./layout/pack";
import { computeRectFrame } from "./layout/rects";
import type { Snapshot } from "./protocol";
import { RepoStore } from "./store";
import { folderStats } from "./ui/folderStats";
import { legendModel, tooltipInfo } from "./ui/models";

function summarySnapshot(): Snapshot {
  return {
    type: "snapshot",
    seq: 1,
    repo: { name: "sample-app", base: "origin/main", baseSha: "b1" },
    worktrees: [
      { id: "w0", path: "/r", label: "main", head: "h0", isMain: true, locked: false, colorIndex: 0 },
      { id: "w1", path: "/r.wt/a", label: "feat/a", head: "h1", isMain: false, locked: false, colorIndex: 1 },
    ],
    tree: [
      { path: "README.md", size: 100, touched: 10 },
      { path: "lib", size: 9000, touched: 70, files: 30, weight: 2400 },
      { path: "src/app.ts", size: 900, touched: 20 },
    ],
    overlays: {
      w1: [
        { path: "lib", kind: "modified", stage: "uncommitted", size: 0, touched: 80, files: 3 },
        { path: "src/app.ts", kind: "modified", stage: "committed", size: 950 },
      ],
    },
    activity: [],
  };
}

describe("summary mode: store", () => {
  it("keeps collapsed folders apart from files", () => {
    const store = new RepoStore();
    store.apply(summarySnapshot());
    const s = store.state!;
    expect([...s.stubs]).toEqual([["lib", { files: 30, weight: 2400 }]]);
    expect(s.tree.get("lib")).toBe(9000);
  });

  it("swaps a folder's summary for its contents without reading it as a merge", () => {
    const store = new RepoStore();
    store.apply(summarySnapshot());
    const merged: string[][] = [];
    store.subscribe((_, c) => merged.push(c.merged));
    store.apply({
      type: "patch",
      seq: 2,
      base: { sha: "b1", upsert: [{ path: "lib/a.ts", size: 10 }, { path: "lib/deep", size: 8990, files: 29, weight: 2300 }], remove: ["lib"] },
      overlays: { w1: { upsert: [{ path: "lib/deep", kind: "modified", stage: "uncommitted", size: 0, files: 3 }], remove: ["lib"] } },
    });
    const s = store.state!;
    expect([...s.stubs.keys()]).toEqual(["lib/deep"]);
    expect(s.tree.has("lib")).toBe(false);
    expect(merged).toEqual([[]]);
  });

  it("shimmers a collapsed folder when a committed change inside it merges", () => {
    const store = new RepoStore();
    const snap = summarySnapshot();
    snap.overlays = { w1: [{ path: "lib", kind: "modified", stage: "committed", size: 0, files: 1 }] };
    store.apply(snap);
    const merged: string[][] = [];
    store.subscribe((_, c) => merged.push(c.merged));
    store.apply({
      type: "patch",
      seq: 2,
      base: { sha: "b2", upsert: [{ path: "lib", size: 9100, touched: 90, files: 30, weight: 2410 }], remove: [] },
      overlays: { w1: { upsert: [], remove: ["lib"] } },
    });
    expect(merged).toEqual([["lib"]]);
  });
});

function summaryState() {
  const store = new RepoStore();
  store.apply(summarySnapshot());
  return store.state!;
}

describe("summary mode: layout and visuals", () => {
  it("builds a collapsed folder as an empty folder carrying its summary", () => {
    const lib = buildTree(summaryState()).children!.find((c) => c.name === "lib")!;
    expect(lib).toMatchObject({ isDir: true, stub: { files: 30, weight: 2400 }, children: [] });
  });

  it("packs it as an aggregate counting the files it holds, sized by its weight", () => {
    const s = summaryState();
    const layout = cullLayout(packTree(buildTree(s), 800, 800));
    const lib = layout.get("lib")!;
    expect(lib.aggregate).toBe(30);
    expect(lib.r).toBeGreaterThan(layout.get("src")!.r); // 2400 vs one 900-byte file
  });

  it("rolls the folded changes and the latest base commit up into its visual", () => {
    const s = summaryState();
    const lib = encodeAll(s, computeFrame(s, 800, 800, 1).layout).get("lib")!;
    expect(lib.touches).toEqual([{ worktree: "w1", colorIndex: 1, stage: "uncommitted", kind: "modified", touched: 80 }]);
    expect(lib.state).toBe("edited");
    expect(lib.touched).toBe(70);
  });

  it("shows it as an aggregate in the tree map and the partition too", () => {
    const s = summaryState();
    for (const kind of ["treemap", "partition"] as const) {
      const lib = computeRectFrame(s, kind, "", 800, 600).layout.get("lib");
      expect(lib?.aggregate, kind).toBe(30);
    }
  });

  it("counts its files and its folded changes in tooltips and the legend", () => {
    const s = summaryState();
    expect(folderStats(s, "lib")).toEqual({ files: 30, changed: new Map([["w1", { count: 3, stage: "uncommitted" }]]) });
    expect(tooltipInfo(s, { path: "lib", x: 0, y: 0, r: 5, depth: 1, isDir: true, aggregate: 30 })?.detail).toBe("30 files");
    const w1 = legendModel(s, 0).active.find((w) => w.id === "w1");
    expect(w1?.changed).toBe(4); // three in lib, one in src
  });
});

describe("summary mode: which folders to open", () => {
  const stubState = () =>
    makeState({ "a/x": 1, big: 100, small: 1, "deep/er": 1 }, {}, [wt("w0", 0)], {}, { big: { files: 9, weight: 9 }, small: { files: 1, weight: 1 }, "deep/er": { files: 4, weight: 4 } });
  const at = (path: string, r: number, x = 0, y = 0): [string, Circle] => [path, { path, x, y, r, depth: 1, isDir: true, aggregate: 1 }];

  it("opens collapsed folders once they are big enough on screen and in view", () => {
    const layout = new Map([at("big", OPEN_PX / 2), at("small", OPEN_PX / 4, 500, 500)]);
    const s = stubState();
    expect(foldersToOpen(s, layout, 1, null, [], new Set())).toEqual([]);
    expect(foldersToOpen(s, layout, 2, null, [], new Set())).toEqual(["big"]);
    expect(foldersToOpen(s, layout, 4, null, [], new Set())).toEqual(["big", "small"]);
    // Off screen, or already asked for: left alone.
    expect(foldersToOpen(s, layout, 4, { x0: 400, y0: 400, x1: 600, y1: 600 }, [], new Set())).toEqual(["small"]);
    expect(foldersToOpen(s, layout, 4, null, [], new Set(["big"]))).toEqual(["small"]);
  });

  it("opens whatever holds the folder in view or a navigation's goal, however small", () => {
    const layout = new Map([at("big", 1), at("deep/er", 1)]);
    expect(foldersToOpen(stubState(), layout, 1, null, ["deep/er/x/y.go", "big"], new Set())).toEqual(["big", "deep/er"]);
  });

  it("knows when a goal still waits on a collapsed folder", () => {
    const s = stubState();
    const layout = new Map([at("big", 1), at("a", 1), at("a/x", 1)]);
    expect(behindStub(s, "big/inner/file.go", layout)).toBe(true);
    expect(behindStub(s, "a/x", layout)).toBe(false);
    expect(behindStub(s, "big", layout)).toBe(false);
  });
});
