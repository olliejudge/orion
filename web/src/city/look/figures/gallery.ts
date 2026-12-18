// The figure gallery (web/figures.html, dev only): every state and costume
// side by side on a dark blue stage, lit as the city lights them (the moon
// behind, a cold fill, each figure's own lantern), with a far view below at
// the size figures have in the city's overview. Not part of the app bundle.
//
//   ?sheet=states|costumes|activities|crowd   which lineup (default states)
//   ?t=SECONDS&still                           freeze at a time, for shots
//   ?snow                                      open the umbrellas

import { ACESFilmicToneMapping, Color, DirectionalLight, HemisphereLight, Mesh, PCFSoftShadowMap, PerspectiveCamera, PlaneGeometry, MeshBasicMaterial, MeshLambertMaterial, Scene, Vector3, WebGLRenderer } from "three";
import type { CityAgent } from "../../feed/types";
import type { Figure } from "../../sim/crowd";
import { COURIER, displayOf } from "../../sim/display";
import { rng } from "../../rand";
import { MOON_DIR } from "../nocturne/atmo";
import { LADDER, P, setBots } from "../nocturne/style";
import { OPTIONS } from "./kit";
import { buildFigures } from "./layer";

interface Cell {
  label: string;
  f: Figure;
  /** Costume override: [hat, coat, hand, neck]. */
  dress?: [number, number, number, number];
}

const q = new URLSearchParams(location.search);
const sheet = q.get("sheet") ?? "states";
const still = q.has("still");
const t0 = Number(q.get("t") ?? 2.2);
const BOTS = ["bot-a", "bot-b", "bot-c", "bot-d", "bot-e"];
setBots(BOTS);

function make(id: string, role: "bot" | "worker", a: Partial<CityAgent>, f: Partial<Figure> = {}): Figure {
  const agent: CityAgent = { id, name: id, bot: a.bot ?? BOTS[0] ?? "bot-a", role, host: "h", state: "idle", projectId: "p", ...a };
  return {
    id,
    agent,
    display: displayOf(agent),
    lift: 0,
    courier: false,
    isBot: role === "bot",
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    mode: "stand",
    glow: 1,
    targetGlow: 1,
    presence: 1,
    dim: 1,
    visible: 1,
    inside: false,
    enter: false,
    leaving: false,
    stride: 0,
    path: [],
    node: "",
    px: 0,
    pz: 0,
    side: 0,
    lane: 1,
    spot: null,
    pause: 0,
    goingHome: false,
    speed: 2.4,
    r: rng(1),
    ...f,
  };
}

/** The states the feed carries, for a lead and for a worker. */
function states(): Cell[][] {
  const row = (role: "bot" | "worker", bot: string): Cell[] => {
    const id = (s: string): string => `${role}-${s}`;
    const self = (s: string): Partial<CityAgent> => ({ bot: role === "bot" ? id(s) : bot, ...({ agentType: "claude" } as object) });
    const cells: Cell[] = [
      { label: "walking", f: make(id("walk"), role, { ...self("walk"), state: "working" }, { mode: "walk" }) },
      { label: "idle", f: make(id("idle"), role, { ...self("idle"), state: "idle" }) },
      { label: "working", f: make(id("work"), role, { ...self("work"), state: "working", activity: "running" }) },
      { label: "waiting on Ollie", f: make(id("owner"), role, { ...self("owner"), state: "waiting", needsOwner: true }, { lift: 1 }) },
      { label: "waiting on CI", f: make(id("wait"), role, { ...self("wait"), state: "waiting", waitCode: "ci" }) },
      { label: "stuck", f: make(id("stuck"), role, { ...self("stuck"), state: "stuck", stuck: true, stuckCode: "error" }) },
      { label: "finished", f: make(id("fin"), role, { ...self("fin"), state: "finished" }) },
    ];
    if (role === "worker") {
      cells.push({ label: "reporting back", f: make(id("report"), role, { bot, state: "finished" }, { mode: "walk", goingHome: true }) });
      cells.push({ label: "courier (hand-off)", f: { ...make("handoff:1", "worker", { bot, state: "working" }, { mode: "walk", courier: true }), display: COURIER } });
      cells.push({ label: "handing over", f: { ...make("handoff:2", "worker", { bot, state: "working" }, { courier: true }), display: COURIER } });
    }
    return cells;
  };
  return [row("bot", ""), row("worker", BOTS[1] ?? "")];
}

/** Every costume option: the three lead hats (agent types), worker hats, coats and hand items. */
function costumes(): Cell[][] {
  const typeOf = ["claude", "codex", "other types"];
  const leads: Cell[] = OPTIONS.lead.hat.map((name, i) => ({
    label: `${typeOf[i]}: ${name.split(" + ")[0]}`,
    f: make(`lead-hat-${i}`, "bot", { bot: BOTS[i] ?? "", state: "idle" }),
    dress: [i, i, i === 1 ? 1 : 0, i === 2 ? 1 : 0],
  }));
  const coats: Cell[] = OPTIONS.lead.coat.map((name, i) => ({ label: name, f: make(`lead-coat-${i}`, "bot", { bot: BOTS[3] ?? "", state: "idle" }), dress: [0, i, 0, 2] }));
  const hats: Cell[] = OPTIONS.worker.hat.map((name, i) => ({ label: name, f: make(`w-hat-${i}`, "worker", { bot: BOTS[i % 5] ?? "", state: "idle" }), dress: [i, (i + 1) % 3, 0, i % 3] }));
  const hands: Cell[] = OPTIONS.worker.hand.map((name, i) => ({ label: name, f: make(`w-hand-${i}`, "worker", { bot: BOTS[(i + 2) % 5] ?? "", state: "idle" }), dress: [(i * 2) % 6, i % 3, i, (i + 1) % 3] }));
  const wcoats: Cell[] = OPTIONS.worker.coat.map((name, i) => ({ label: name, f: make(`w-coat-${i}`, "worker", { bot: BOTS[4] ?? "", state: "idle" }), dress: [0, i, 0, 0] }));
  return [[...leads, ...coats], [...hats, ...wcoats], hands];
}

function activities(): Cell[][] {
  const verbs = ["reading", "editing", "running", "testing", "reviewing", "talking", "thinking"] as const;
  return (["bot", "worker"] as const).map((role) =>
    verbs.map((v) => ({ label: v, f: make(`${role}-${v}`, role, { bot: role === "bot" ? `${role}-${v}` : (BOTS[2] ?? ""), state: "working", activity: v }) })),
  );
}

/** A street crowd: four leads and their workers, mixed states, for the far view. */
function crowd(): Cell[][] {
  const out: Cell[] = [];
  const r = rng(7);
  const st = ["working", "working", "idle", "waiting", "finished", "stuck", "working"] as const;
  BOTS.slice(0, 4).forEach((bot, b) => {
    out.push({ label: "", f: make(bot, "bot", { bot, state: b === 1 ? "waiting" : "working", needsOwner: b === 1, ...({ agentType: ["claude", "codex", "other", "claude"][b] } as object) }, { lift: b === 1 ? 1 : 0 }) });
    for (let i = 0; i < 6; i++) {
      const s = st[Math.floor(r() * st.length)] ?? "idle";
      out.push({ label: "", f: make(`${bot}-w${i}`, "worker", { bot, projectId: `p${b}`, state: s, stuck: s === "stuck", needsOwner: s === "waiting" && r() < 0.5, activity: "editing" }, { mode: r() < 0.3 ? "walk" : "stand", lift: 1, stride: r() * 10 }) });
    }
  });
  return [out.slice(0, 14), out.slice(14)];
}

const rows = sheet === "costumes" ? costumes() : sheet === "activities" ? activities() : sheet === "crowd" ? crowd() : states();

// Lay the rows out on the stage: columns along x, rows stepping back in z.
const GAP = 2.3;
const ROW = 40;
const cells = rows.flatMap((row, ri) =>
  row.map((c, ci) => {
    c.f.x = (ci - (row.length - 1) / 2) * GAP;
    c.f.z = -ri * ROW;
    c.f.heading = sheet === "crowd" ? ((ci * 1.7 + ri) % 6.28) - 3.14 : 0.45;
    if (c.f.mode === "walk") c.f.heading = 1.2;
    return c;
  }),
);
const capacity = cells.length + 4;

const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.toneMapping = ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFSoftShadowMap;
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(new Color(P.skyMid));
renderer.autoClear = false;
document.body.appendChild(renderer.domElement);

const scene = new Scene();
const ground = new Mesh(new PlaneGeometry(240, 400), new MeshLambertMaterial({ color: P.street }));
ground.rotation.x = -Math.PI / 2;
ground.position.z = -150;
ground.receiveShadow = true;
scene.add(ground);
// A painted flat behind each row, in the city's slate blue: figures are ink against it, as on the set.
rows.forEach((_, ri) => {
  const flat = new Mesh(new PlaneGeometry(120, 14), new MeshBasicMaterial({ color: LADDER[3] }));
  flat.position.set(0, 7, -ri * ROW - 3.2);
  scene.add(flat);
});
const moon = new DirectionalLight(P.moonlight, 2.4);
moon.position.copy(MOON_DIR).multiplyScalar(60).add(new Vector3(8, 10, 0));
moon.castShadow = true;
moon.shadow.mapSize.set(2048, 2048);
Object.assign(moon.shadow.camera, { left: -40, right: 40, top: 200, bottom: -200, near: 1, far: 600 });
const fill = new DirectionalLight(P.fill, 1.0);
fill.position.set(20, 30, 50);
scene.add(moon, fill, new HemisphereLight("#35539a", "#060a18", 2.2));

// Cells that pin a costume dress that way; the rest dress by seed, as in the city.
const pinned = new Map(cells.filter((c) => c.dress).map((c) => [c.f.id, c]));
const figures = buildFigures(capacity, {
  snow: q.has("snow"),
  dress: (f) => {
    const c = pinned.get(f.id);
    return c?.dress ? { kind: f.isBot ? "lead" : "worker", opts: c.dress, scale: f.isBot ? 1.14 : 0.92 } : undefined;
  },
});
scene.add(figures.root);

const near = new PerspectiveCamera(30, 1, 0.5, 400);
const far = new PerspectiveCamera(34, 1, 0.5, 2000);
const labels = document.createElement("div");
labels.style.cssText = "position:fixed;inset:0;pointer-events:none;font:12px Georgia,serif;color:#9fb8e8";
document.body.appendChild(labels);
const title = document.createElement("div");
title.style.cssText = "position:fixed;left:12px;top:8px;font:14px Georgia,serif;color:#c9dbff";
title.textContent = `Orion figures: ${sheet}${q.has("snow") ? " (snow)" : ""}. Below: the same lineup far away.`;
document.body.appendChild(title);
const farLabel = document.createElement("div");
farLabel.style.cssText = "position:fixed;left:12px;font:12px Georgia,serif;color:#9fb8e8";
farLabel.textContent = "the same lineup far away: a worker about 28 px tall";
document.body.appendChild(farLabel);

function frame(t: number): void {
  const W = innerWidth;
  const H = innerHeight;
  const top = 30;
  const nearH = Math.round(H * 0.8) - top;
  const band = Math.floor(nearH / rows.length);
  const farH = H - top - nearH;
  for (const c of cells) if (c.f.mode === "walk") c.f.stride = t;
  near.aspect = W / band;
  near.updateProjectionMatrix();
  const pxScale = band / (2 * Math.tan((near.fov / 2) * (Math.PI / 180)));
  figures.update(
    cells.map((c) => c.f),
    t,
    1 / 60,
    pxScale,
  );
  renderer.setScissorTest(true);
  renderer.setClearColor(new Color(P.skyTop));
  renderer.setViewport(0, 0, W, H);
  renderer.setScissor(0, 0, W, H);
  renderer.clear();
  const els: HTMLElement[] = [];
  rows.forEach((row, ri) => {
    // One band per row, its own camera: a little above eye level, the row filling the width.
    const z = -ri * ROW;
    const rowW = row.length * GAP;
    const tanH = Math.tan((near.fov * Math.PI) / 360);
    // Fit the row's width, and the height of a lead with its pole and mark (about 4.6 units).
    const d = Math.max(4.8 / (2 * tanH), (rowW / 2 / (tanH * near.aspect)) * 1.04);
    near.position.set(0, 2.1 + d * 0.18, z + d);
    near.lookAt(0, 2.0, z);
    near.updateMatrixWorld();
    const y0 = H - top - (ri + 1) * band;
    renderer.setViewport(0, y0, W, band);
    renderer.setScissor(0, y0, W, band);
    renderer.render(scene, near);
    for (const c of row) {
      if (!c.label) continue;
      const p = new Vector3(c.f.x, -0.15, c.f.z + 0.3).project(near);
      const el = document.createElement("div");
      el.textContent = c.label;
      el.style.cssText = `position:absolute;left:${((p.x + 1) / 2) * W}px;top:${top + ri * band + ((1 - p.y) / 2) * band}px;transform:translateX(-50%);white-space:nowrap;max-width:${(W / row.length) * 0.98}px;overflow:hidden;text-overflow:ellipsis;text-align:center`;
      els.push(el);
    }
  });
  // The far view: each row in its own panel, a worker about 28 px tall.
  const pw = Math.floor(W / rows.length);
  far.aspect = pw / farH;
  far.updateProjectionMatrix();
  const farScale = farH / (2 * Math.tan((far.fov / 2) * (Math.PI / 180)));
  const farDist = (1.9 * 0.92 * farScale) / 28;
  rows.forEach((_, ri) => {
    far.position.set(0, farDist * 0.45, -ri * ROW + farDist * 0.89);
    far.lookAt(0, 0.9, -ri * ROW);
    far.updateMatrixWorld();
    renderer.setViewport(ri * pw, 0, pw, farH);
    renderer.setScissor(ri * pw, 0, pw, farH);
    renderer.render(scene, far);
  });
  farLabel.style.top = `${top + nearH + 4}px`;
  labels.replaceChildren(...els);
}

const start = performance.now();
const loop = (): void => {
  frame(still ? t0 : t0 + (performance.now() - start) / 1000);
  if (!still) requestAnimationFrame(loop);
  else document.documentElement.dataset.ready = "1";
};
loop();
addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight);
  if (still) frame(t0);
});
