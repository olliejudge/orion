import { Frustum, InstancedMesh, Matrix4, PerspectiveCamera, ShaderLib, type WebGLProgramParametersWithUniforms } from "three";
import { describe, expect, it } from "vitest";
import type { CityAgent } from "../../feed/types";
import { displayOf, COURIER } from "../../sim/display";
import type { Figure } from "../../sim/crowd";
import { rng } from "../../rand";
import { demoSnapshot } from "../../feed/testing";
import { planCity } from "../../plan/layout";
import { buildLayout } from "../../plan/streets";
import { shotFor, type ShotName } from "../../view/camera";
import { FRAME_BUDGETS, TIERS, type Tier } from "../../view/tier";
import { passCost } from "../budget.test";
import { nocturneLook } from "../nocturne";
import { dressOf, LETTER } from "./dress";
import { buildKit, OPTIONS } from "./kit";
import { buildFigures } from "./layer";
import { figureMaterials, MOON_RIM } from "./material";
import { actionOf, poseFor, REST, STEPS, type Action } from "./pose";

function agent(over: Partial<CityAgent> = {}): CityAgent {
  return { id: "a1", name: "A", bot: "b1", role: "worker", host: "h", state: "idle", projectId: "p1", ...over };
}

function figure(over: Partial<Figure> = {}, a: Partial<CityAgent> = {}): Figure {
  const ag = agent(a);
  return {
    id: ag.id,
    agent: ag,
    display: displayOf(ag),
    lift: 0,
    courier: false,
    isBot: ag.role === "bot",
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
    speed: 2,
    r: rng(1),
    ...over,
  };
}

describe("the kit", () => {
  it("stays within its triangle budget per figure, every option included", () => {
    for (const kind of ["lead", "worker"] as const) {
      const full = buildKit(kind, "full");
      const low = buildKit(kind, "low");
      expect(full.triangles).toBeLessThanOrEqual(460);
      expect(low.triangles).toBeLessThan(full.triangles);
      expect(low.triangles).toBeLessThanOrEqual(380);
    }
  });

  it("gives every option of every slot some shape, except the deliberate 'none's", () => {
    for (const kind of ["lead", "worker"] as const) {
      const kit = buildKit(kind, "full");
      const names = OPTIONS[kind];
      [names.hat, names.coat, names.hand, names.neck].forEach((list, slot) =>
        list.forEach((name, i) => {
          const tris = kit.optionTriangles[slot]?.[i] ?? 0;
          if (name === "none" || name === "short jacket") expect(tris).toBe(0);
          else expect(tris, `${kind} ${name}`).toBeGreaterThan(0);
        }),
      );
    }
  });

  it("has a hook for every lead hat, so each lead's lantern hangs from its own pole", () => {
    expect(buildKit("lead").hooks.length).toBe(OPTIONS.lead.hat.length * 3);
    expect(buildKit("worker").hooks.length).toBe(0);
  });
});

describe("actions", () => {
  const cases: [string, Partial<Figure>, Partial<CityAgent>, Action][] = [
    ["walking", { mode: "walk" }, { state: "working" }, "walk"],
    ["working at a building", {}, { state: "working", activity: "editing" }, "work"],
    ["waiting on the owner", { lift: 1 }, { state: "waiting", needsOwner: true }, "owner"],
    ["waiting on CI", {}, { state: "waiting", waitCode: "ci" }, "wait"],
    ["stuck", {}, { state: "stuck", stuck: true, stuckCode: "error" }, "stuck"],
    ["stuck while its route is unfinished", { mode: "walk" }, { state: "stuck", stuck: true }, "stuck"],
    ["finished", {}, { state: "finished" }, "finished"],
    ["reporting back", { mode: "walk", goingHome: true }, { state: "finished" }, "report"],
    ["idle", {}, { state: "idle" }, "idle"],
  ];
  for (const [name, f, a, want] of cases) it(`${name} is ${want}`, () => expect(actionOf(figure(f, a))).toBe(want));

  it("a courier walks briskly with its letter and hands it over when it arrives", () => {
    expect(actionOf(figure({ courier: true, display: COURIER, mode: "walk" }))).toBe("courier");
    expect(actionOf(figure({ courier: true, display: COURIER, mode: "stand" }))).toBe("handover");
  });
});

describe("poses", () => {
  it("raise the lantern or wave with f.lift when waiting on the owner", () => {
    const down = poseFor("owner", "lead", 1, { lift: 0 });
    const up = poseFor("owner", "lead", 1, { lift: 1 });
    expect(up.armR).toBeLessThan(down.armR - 1.5);
    const wave = poseFor("owner", "worker", 1, { lift: 1 });
    expect(wave.armLOut).toBeGreaterThan(1.5);
  });

  it("hold a stuck figure still in a slump", () => {
    const a = poseFor("stuck", "worker", 1, { id: "x" });
    const b = poseFor("stuck", "worker", 7.3, { id: "x" });
    expect(a).toEqual(b);
    expect(a.lean).toBeGreaterThan(0.3);
    expect(a.head).toBeGreaterThan(0.4);
    expect(a.legL - a.legR).not.toBeCloseTo(0.55 * 2);
  });

  it("step on twos: the same pose within a step, a new one after", () => {
    const t0 = 3.0;
    const a = poseFor("work", "worker", t0, { id: "w", activity: "editing" });
    const b = poseFor("work", "worker", t0 + 0.2 / STEPS, { id: "w", activity: "editing" });
    expect(b).toEqual(a);
    const changed = [1, 2, 3, 4, 5].some((k) => poseFor("work", "worker", t0 + k / STEPS, { id: "w", activity: "editing" }).armL !== a.armL);
    expect(changed).toBe(true);
  });

  it("give each activity verb its own outline", () => {
    const verbs = ["reading", "editing", "running", "testing", "reviewing", "talking", "thinking"];
    const outlines = new Set(verbs.map((v) => JSON.stringify(poseFor("work", "worker", 0, { id: "same", activity: v }))));
    expect(outlines.size).toBe(verbs.length);
  });

  it("start from rest values that are all finite", () => {
    for (const v of Object.values(REST)) expect(Number.isFinite(v)).toBe(true);
  });
});

describe("dress", () => {
  it("gives leads a lead's kit and taller scale, workers a worker's", () => {
    const lead = dressOf(figure({ isBot: true }, { id: "b1", role: "bot" }));
    const worker = dressOf(figure());
    expect(lead.kind).toBe("lead");
    expect(worker.kind).toBe("worker");
    expect(lead.scale).toBeGreaterThan(worker.scale * 1.2);
  });

  it("hints at a lead's agent type with its hat", () => {
    const of = (agentType: string): number => dressOf(figure({ isBot: true }, { id: "b1", role: "bot", ...({ agentType } as object) })).opts[0];
    expect(of("claude")).toBe(0);
    expect(of("codex")).toBe(1);
  });

  it("is the same for the same agent, and varies across a crowd", () => {
    const hats = new Set<number>();
    for (let i = 0; i < 60; i++) {
      const f = figure({ id: `w${i}` }, { id: `w${i}`, projectId: `p${i % 5}` });
      expect(dressOf(f)).toEqual(dressOf(f));
      hats.add(dressOf(f).opts[0]);
    }
    expect(hats.size).toBeGreaterThanOrEqual(4);
  });

  it("puts couriers in a postman's cap with a letter, and reporting workers carry one too", () => {
    const c = dressOf(figure({ courier: true, display: COURIER }));
    expect(c.opts[0]).toBe(4);
    expect(c.opts[2]).toBe(LETTER);
    expect(c.scale).toBeLessThan(dressOf(figure()).scale);
    expect(dressOf(figure({ goingHome: true, mode: "walk" }, { state: "finished" })).opts[2]).toBe(LETTER);
  });
});

describe("the layer", () => {
  it("draws any crowd as one instanced mesh per kind and hat in use", () => {
    const layer = buildFigures(40);
    const crowd: Figure[] = [];
    for (let i = 0; i < 30; i++) {
      const bot = i % 6 === 0;
      crowd.push(figure({ id: `f${i}`, isBot: bot, x: i, mode: i % 3 === 0 ? "walk" : "stand", lift: 1 }, { id: `f${i}`, role: bot ? "bot" : "worker", state: (["working", "waiting", "stuck", "idle", "finished"] as const)[i % 5], needsOwner: i % 5 === 1 && i % 2 === 0 }));
    }
    const cam = new PerspectiveCamera(35, 16 / 9, 0.5, 2000);
    cam.position.set(0, 40, 80);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    layer.update(crowd, 1.5, 1 / 60, 600, cam);
    const meshes: InstancedMesh[] = [];
    layer.root.traverse((o) => {
      if (o instanceof InstancedMesh && o.name.startsWith("figures-")) meshes.push(o);
    });
    // One mesh per kind and hat in use.
    expect(meshes.filter((m) => m.visible).length).toBeLessThanOrEqual(9);
    expect(meshes.filter((m) => m.visible).length).toBeGreaterThanOrEqual(2);
    expect(meshes.reduce((n, m) => n + m.count, 0)).toBe(30);
    expect(layer.working().length).toBeGreaterThan(0);
    for (const f of crowd) {
      const p = layer.lanternOf(f);
      expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
      expect(p.y).toBeGreaterThan(0);
    }
  });

  it("traces each figure's edge with a faint cool rim of moonlight, and keeps the coat dark", () => {
    const { body } = figureMaterials(new Float32Array(9), false);
    const shader = { uniforms: {}, vertexShader: ShaderLib.lambert.vertexShader, fragmentShader: ShaderLib.lambert.fragmentShader } as unknown as WebGLProgramParametersWithUniforms;
    body.onBeforeCompile?.(shader, undefined as never);
    expect(shader.fragmentShader).toContain("totalEmissiveRadiance += moonRim");
    // The rim reads after the normal it needs.
    expect(shader.fragmentShader.indexOf("moonRim *")).toBeGreaterThan(shader.fragmentShader.indexOf("#include <normal_fragment_begin>"));
    const rim = (shader.uniforms as Record<string, { value: { r: number; g: number; b: number } }>).moonRim?.value;
    expect(rim && rim.b > rim.r).toBe(true);
    expect(MOON_RIM).toBeLessThanOrEqual(0.08);
  });

  it("lays a short warm streak under each lantern toward the eye, and none on snow", () => {
    const layer = buildFigures(4);
    const crowd = [0, 1, 2].map((i) => figure({ id: `s${i}`, x: i * 4 - 4, z: i * 3 }, { id: `s${i}`, state: "working" }));
    const cam = new PerspectiveCamera(35, 16 / 9, 0.5, 2000);
    cam.position.set(6, 5, 30);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    layer.update(crowd, 1, 1 / 60, 600, cam);
    let sheen: InstancedMesh | undefined;
    layer.root.traverse((o) => {
      if (o instanceof InstancedMesh && o.name === "lantern-sheen") sheen = o;
    });
    expect(sheen?.count).toBe(3);
    const m = new Matrix4();
    for (let i = 0; i < 3; i++) {
      sheen?.getMatrixAt(i, m);
      const e = m.elements;
      const at = { x: e[12] ?? 0, z: e[14] ?? 0 };
      const along = { x: e[8] ?? 0, z: e[10] ?? 0 };
      const to = { x: cam.position.x - at.x, z: cam.position.z - at.z };
      const len = Math.hypot(along.x, along.z);
      // Its long axis points at the eye, and it stays short.
      expect((along.x * to.x + along.z * to.z) / (len * Math.hypot(to.x, to.z))).toBeGreaterThan(0.999);
      expect(len).toBeLessThanOrEqual(2.6);
      expect(Math.hypot(e[0] ?? 0, e[2] ?? 0)).toBeLessThan(len);
    }
    layer.setSnow?.(true);
    layer.update(crowd, 1.1, 1 / 60, 600, cam);
    expect(sheen?.count).toBe(0);
  });

  it("puts a lead's lantern above its head and a worker's at its hand", () => {
    const layer = buildFigures(4);
    const lead = figure({ id: "L", isBot: true }, { id: "L", role: "bot", state: "idle" });
    const worker = figure({ id: "W" }, { id: "W", state: "idle" });
    layer.update([lead, worker], 0, 0, 600);
    expect(layer.lanternOf(lead).y).toBeGreaterThan(1.9 * 1.14);
    expect(layer.lanternOf(worker).y).toBeLessThan(1.9 * 0.92 * 0.5);
  });

  it("lights its follow spots from the palette: warm work, amber owner, red stuck, pale moon otherwise", () => {
    const layer = buildFigures(8);
    const lead = (id: string, a: Partial<CityAgent>, x: number) => figure({ id, isBot: true, x }, { id, role: "bot", bot: `bot-${id}`, ...a });
    const crowd = [
      lead("work", { state: "working" }, 0),
      lead("owner", { state: "waiting", needsOwner: true }, 10),
      lead("stuck", { state: "stuck", stuck: true }, 20),
      lead("ci", { state: "waiting", waitCode: "ci" }, 30),
      lead("done", { state: "finished" }, 40),
    ];
    layer.update(crowd, 0, 0, 600);
    let spots: InstancedMesh | undefined;
    layer.root.traverse((o) => {
      if (o instanceof InstancedMesh && o.geometry.getAttribute("spot")) spots = o;
    });
    if (!spots) throw new Error("no follow spots");
    expect(spots.count).toBe(4);
    const c = spots.geometry.getAttribute("spot");
    const byX = new Map<number, [number, number, number]>();
    const m = new Matrix4();
    for (let i = 0; i < spots.count; i++) {
      spots.getMatrixAt(i, m);
      byX.set(Math.round(m.elements[12] ?? 0), [c.getX(i), c.getY(i), c.getZ(i)]);
    }
    const [wr, wg, wb] = byX.get(0) ?? [0, 0, 0];
    expect(wr).toBeGreaterThan(wg);
    expect(wg).toBeGreaterThan(wb);
    const [or, og, ob] = byX.get(10) ?? [0, 0, 0];
    expect(or).toBeGreaterThan(og);
    expect(ob / or).toBeLessThan(wb / wr);
    const [sr, sg, sb] = byX.get(20) ?? [0, 0, 0];
    expect(sr).toBeGreaterThan(3 * Math.max(sg, sb));
    const [mr, , mb] = byX.get(30) ?? [0, 0, 0];
    expect(mb).toBeGreaterThan(mr);
    // Never neon green, magenta or violet.
    for (const [r, g, b] of byX.values()) {
      expect(g).toBeLessThanOrEqual(Math.max(r, b) + 1e-6);
      expect(Math.min(r, b)).toBeLessThan(g + 0.25 * Math.max(r, b));
    }
  });
});

describe("frame budgets with a full crowd of these figures", () => {
  const snap = demoSnapshot();
  const layout = buildLayout(planCity(snap.projects));
  for (const tier of ["low", "mid", "high"] as Tier[]) {
    it(`the ${tier} tier still fits with every figure slot filled`, () => {
      const s = TIERS[tier];
      const capacity = snap.agents.length + 32;
      const scene = nocturneLook.build(layout, { tier, shadows: s.shadows, rich: s.rich, capacity });
      // The new layer, filled to capacity, stands in for the nocturne figures (empty in this scene).
      const layer = buildFigures(capacity, { detail: tier === "low" ? "low" : "full", trails: s.rich });
      const crowd = Array.from({ length: capacity }, (_, i) => figure({ id: `c${i}`, isBot: i % 8 === 0, x: (i % 12) * 3, z: Math.floor(i / 12) * 3, mode: i % 3 ? "stand" : "walk" }, { id: `c${i}`, role: i % 8 === 0 ? "bot" : "worker", state: "working" }));
      for (const name of ["overview", "river", "neighbourhood", "crowd"] as ShotName[]) {
        const shot = shotFor(name, layout, 0);
        const cam = new PerspectiveCamera(shot.fov ?? 34, 16 / 9, 0.5, 4000);
        cam.position.copy(shot.position);
        cam.lookAt(shot.target);
        cam.updateMatrixWorld();
        // The crowd stands round the shot's target, as close as the camera looks (worst case for LOD).
        crowd.forEach((f, i) => {
          f.x = shot.target.x + (i % 12) * 3 - 18;
          f.z = shot.target.z + Math.floor(i / 12) * 3 - 18;
        });
        layer.update(crowd, 1, 1 / 60, 900 / (2 * Math.tan(((cam.fov / 2) * Math.PI) / 180)), cam);
        const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
        const city = passCost(scene.root, frustum);
        const figs = passCost(layer.root, frustum);
        const main = { drawCalls: city.drawCalls + figs.drawCalls, triangles: city.triangles + figs.triangles };
        const frame = { drawCalls: main.drawCalls * (1 + s.reflections), triangles: main.triangles * (1 + s.reflections) };
        if (s.shadows) {
          for (const root of [scene.root, layer.root]) {
            const shadow = passCost(root, null, true);
            frame.drawCalls += shadow.drawCalls;
            frame.triangles += shadow.triangles;
          }
        }
        console.info(`${tier} ${name} with ${capacity} figures: ${frame.drawCalls} draw calls, ${frame.triangles} triangles (figures ${figs.drawCalls} / ${figs.triangles} a pass)`);
        expect(frame.drawCalls).toBeLessThanOrEqual(FRAME_BUDGETS[tier].drawCalls);
        expect(frame.triangles).toBeLessThanOrEqual(FRAME_BUDGETS[tier].triangles);
      }
    });
  }
});
