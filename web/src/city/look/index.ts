// The look: everything about how the city appears, behind one interface so
// the art direction can replace it piece by piece (or whole) without
// touching layout, simulation, feed or camera. This is the placeholder look:
// primitives, the round-1 palette, faked lights.

import { Color, MeshStandardMaterial, Object3D, PointLight, Vector2, Vector3, type Camera, type DirectionalLight } from "three";
import type { EventKind } from "../feed/wire";
import type { CityLayout } from "../plan/streets";
import { rng } from "../rand";
import type { Figure } from "../sim/crowd";
import type { Tier } from "../view/tier";
import { buildFigures } from "./figures";
import { Glows, Particles, Pools } from "./glow";
import { buildGround } from "./ground";
import { buildHouses } from "./houses";
import { buildLandmark, type Landmark } from "./landmarks";
import { buildLife } from "./life";
import { makeMaterials } from "./materials";
import { botColor, PALETTE as P } from "./palette";
import { buildAtmosphere, rippleNormals } from "./sky";

export interface LookOptions {
  tier: Tier;
  shadows: boolean;
  /** Drifting fog, lantern trails, real lamp lights. */
  rich: boolean;
  /** Figures to make room for. */
  capacity: number;
}

export interface Moment {
  kind: EventKind;
  /** Index into layout.hoods, when the event is about a project on the map. */
  hood: number | null;
  /** Where the agent is, when there is one. */
  at: Vector3 | null;
  bot: string | null;
}

export interface CityScene {
  root: Object3D;
  moonLight: DirectionalLight;
  update(t: number, dt: number, camera: Camera, figures: Iterable<Figure>, viewportHeight: number): void;
  /** How busy a neighbourhood is (0..1): its share of lit windows. */
  setActivity(hood: number, ratio: number): void;
  moment(m: Moment): void;
  lanternOf(f: Figure): Vector3;
  /** World position of a neighbourhood's landmark top. */
  landmarkTop(hood: number): Vector3;
}

export interface CityLook {
  build(layout: CityLayout, opts: LookOptions): CityScene;
}

const GAS = new Color(P.gas).multiplyScalar(1.15);

export const placeholderLook: CityLook = {
  build(layout, opts) {
    const m = makeMaterials(opts.tier);
    const root = new Object3D();
    const atmosphere = buildAtmosphere(layout, opts.rich, opts.shadows);
    const ground = buildGround(layout, m, opts.shadows);
    if (ground.water.material instanceof MeshStandardMaterial) {
      const normals = rippleNormals();
      normals.repeat.set(1, 1);
      ground.water.material.normalMap = normals;
      ground.water.material.normalScale = new Vector2(0.7, 0.7);
    }
    const houses = buildHouses(layout.hoods, m, opts.shadows);
    root.add(atmosphere.root, ground.root, houses.root);

    // Landmarks.
    const staticGlows = new Glows(ground.lamps.length + 400);
    const landmarks: { lm: Landmark; at: Vector3 }[] = layout.hoods.map((h) => {
      const lm = buildLandmark(h.plot.landmark, m, opts.shadows, h.plot.seed);
      lm.root.position.set(h.landmark.x, h.plot.landmark === "tallShip" ? -1 : 0, h.landmark.z);
      lm.root.rotation.y = h.landmark.rotY;
      // Landmarks are remembered larger than they were.
      if (h.plot.landmark !== "tallShip") lm.root.scale.setScalar(1.4);
      lm.root.updateMatrixWorld(true);
      for (const l of lm.lights) staticGlows.add({ at: l.at.clone().applyMatrix4(lm.root.matrixWorld), color: l.color, size: l.size, flicker: 0.2 });
      root.add(lm.root);
      return { lm, at: lm.root.position.clone() };
    });

    // Lamps: a glow and a ground pool each, flickering in the shader.
    for (const l of ground.lamps) staticGlows.add({ at: l, color: GAS, size: 2.6, flicker: 1 });
    const lampPools = new Pools(ground.lamps.length, 0.42);
    ground.lamps.forEach((l, i) => lampPools.set(i, l.x, 0.05 + (l.y > 3.3 ? l.y - 2.7 : 0), l.z, 3.4, new Color(P.gas)));
    lampPools.commit(ground.lamps.length);
    root.add(staticGlows.points, lampPools.mesh);

    // A few real lights, following the camera, for the lamps nearest it.
    const real: PointLight[] = [];
    if (opts.rich) for (let i = 0; i < 8; i++) {
      const pl = new PointLight(P.gas, 6, 14, 1.6);
      real.push(pl);
      root.add(pl);
    }

    const particles = new Particles(600);
    const figures = buildFigures(m, opts.capacity, opts.rich, particles);
    root.add(particles.glows.points, figures.root);

    // Smoke: a third of the chimneys, and every landmark stack.
    const r = rng(3);
    const stacks = houses.chimneys.filter(() => r() < 0.35).map((at) => ({ at, strength: 0.7 }));
    for (const { lm } of landmarks) for (const s of lm.stacks) stacks.push({ at: s.clone().applyMatrix4(lm.root.matrixWorld), strength: 1.6 });
    const boatGlows = new Glows(16, true);
    const life = buildLife(stacks, layout.plan.halfLength, m, boatGlows, opts.rich);
    root.add(life.root, boatGlows.points);

    const boost = layout.hoods.map(() => 0);
    const base = layout.hoods.map(() => 0.35);
    const fr = rng(21);
    const top = (i: number): Vector3 => {
      const l = landmarks[i];
      return l ? l.lm.top.clone().applyMatrix4(l.lm.root.matrixWorld) : new Vector3();
    };
    const burst = (at: Vector3, color: Color, n: number, speed: number, life = 2.2): void => {
      for (let i = 0; i < n; i++) {
        const a = fr() * Math.PI * 2;
        const el = (fr() - 0.3) * Math.PI;
        const v = speed * (0.7 + fr() * 0.3);
        particles.emit({ x: at.x, y: at.y, z: at.z, vx: Math.cos(a) * Math.cos(el) * v, vy: Math.sin(el) * v + 2, vz: Math.sin(a) * Math.cos(el) * v, gravity: -4, drag: 0.5, color: color.clone().multiplyScalar(2), life: life * (0.7 + fr() * 0.5), size: 1.4 });
      }
    };
    const camPos = new Vector3();
    let lightClock = 0;
    return {
      root,
      moonLight: atmosphere.moonLight,
      lanternOf: figures.lanternOf,
      landmarkTop: top,
      setActivity(hood, ratio) {
        base[hood] = ratio;
        houses.setLit(hood, Math.min(1, ratio + (boost[hood] ?? 0)));
      },
      moment(mo) {
        const color = mo.bot ? botColor(mo.bot) : new Color(P.window);
        const lm = mo.hood !== null ? landmarks[mo.hood] : undefined;
        const lmTop = mo.hood !== null ? top(mo.hood) : null;
        const near = mo.hood !== null ? houses.windowIn(mo.hood, fr()) : null;
        const brighten = (amount: number): void => {
          if (mo.hood === null) return;
          boost[mo.hood] = amount;
          houses.setLit(mo.hood, Math.min(1, (base[mo.hood] ?? 0) + amount));
          const h = mo.hood;
          setTimeout(() => {
            boost[h] = 0;
            houses.setLit(h, base[h] ?? 0);
          }, 4000);
        };
        switch (mo.kind) {
          case "agent.started": {
            // A lamp lights where the worker sets off.
            const at = mo.at ?? lmTop;
            if (at) particles.emit({ x: at.x, y: 3, z: at.z, color: GAS.clone().multiplyScalar(3), life: 2.5, size: 5 });
            break;
          }
          case "agent.waiting":
            if (mo.at) particles.emit({ x: mo.at.x, y: 2.5, z: mo.at.z, color: new Color(P.seaGlass).multiplyScalar(2), life: 1.8, size: 4 });
            break;
          case "agent.finished":
            if (lmTop) particles.emit({ x: lmTop.x, y: lmTop.y - 2, z: lmTop.z, color: color.clone(), life: 2, size: 3, vy: 0.6 });
            break;
          case "commit": {
            // A spark rises from a chimney; the foundry door flares.
            const from = near ?? lmTop;
            if (from) for (let i = 0; i < 6; i++) particles.emit({ x: from.x, y: from.y + 3, z: from.z, vx: (fr() - 0.5) * 0.8, vy: 3 + fr() * 2, vz: (fr() - 0.5) * 0.8, drag: 0.7, color: new Color(P.furnace).multiplyScalar(2.5), life: 2.4, size: 0.9 });
            for (const l of landmarks) l.lm.react("flare", 0.4);
            lm?.lm.react("flare", 0.8);
            break;
          }
          case "pr.opened": {
            // A paper lantern lifts from a house and hovers above it.
            const from = near ?? lmTop;
            if (from) particles.emit({ x: from.x, y: from.y, z: from.z, vy: 1.2, drag: 0.6, hoverAt: 4, color: new Color(P.window).multiplyScalar(2), life: 30, size: 2.2 });
            brighten(0.25);
            break;
          }
          case "pr.closed": {
            const from = lmTop;
            if (from) particles.emit({ x: from.x, y: from.y + 6, z: from.z, vy: -0.8, color: new Color(P.furnace).multiplyScalar(2), life: 6, size: 2.2 });
            break;
          }
          case "pr.merged":
          case "merge": {
            // A burst of light over the landmark, windows brighten, the lighthouse sweeps, the ship rings.
            if (lmTop) {
              burst(lmTop.clone().setY(lmTop.y + 6), color, 36, 9);
              burst(lmTop.clone().setY(lmTop.y + 6), new Color(P.window), 18, 6);
            }
            brighten(0.45);
            for (const l of landmarks) l.lm.react("sweep", 1);
            lm?.lm.react("bell", 1);
            break;
          }
          case "machine.online":
          case "machine.offline":
          default:
            break;
        }
      },
      update(t, dt, camera, figs, viewportHeight) {
        const fov = "fov" in camera ? (camera as unknown as { fov: number }).fov : 35;
        const px = viewportHeight / 2 / Math.tan(((fov / 2) * Math.PI) / 180);
        atmosphere.update(t, camera);
        ground.update(t);
        for (const { lm } of landmarks) lm.update(t, dt);
        staticGlows.update(t, px);
        boatGlows.update(t, px);
        particles.glows.update(t, px);
        figures.glows.update(t, px);
        particles.update(dt, t);
        figures.update(figs, t, dt);
        life.update(t, dt, px);
        lightClock -= dt;
        if (real.length > 0 && lightClock <= 0) {
          lightClock = 0.5;
          camera.getWorldPosition(camPos);
          const target = camPos.clone().add(camera.getWorldDirection(new Vector3()).multiplyScalar(40));
          const nearest = [...ground.lamps].sort((a, b) => a.distanceToSquared(target) - b.distanceToSquared(target));
          real.forEach((pl, i) => {
            const l = nearest[i];
            if (l) pl.position.copy(l);
          });
        }
      },
    };
  },
};
