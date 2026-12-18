// The nocturne look (docs/city/art-direction.md, round 3): a crooked blue
// stage set. Flat-shaded silhouettes staged in depth layers that step from
// ink to pale mist blue, painted light (warm windows and gas lamps, black-light
// lanterns for the agents, ghost-light on the Crooked Hour), and wet
// reflections on the river and the streets. Every tier draws the same set;
// the higher ones add planar reflections, shadows and (in view/post.ts) bloom
// and a grade.

import {
  AmbientLight,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  DataTexture,
  DirectionalLight,
  Float32BufferAttribute,
  HemisphereLight,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  type Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  RGBAFormat,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Camera,
  type PerspectiveCamera,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RIVER, riverZ } from "../../plan/layout";
import type { Point } from "../../plan/neighbourhood";
import { rng } from "../../rand";
import type { CityLook, CityScene, Moment } from "../index";
import { buildSky, installAtmosphere, MOON_DIR } from "./atmo";
import { buildFabric, towerFoot } from "./fabric";
import { buildFigures } from "./figures";
import { Sparks } from "./fx";
import { buildGround } from "./ground";
import { house } from "./houses";
import { BOX, K, Kit, mul, RY, S, seg, T, type Instance } from "./kit";
import { buildLandmark, crookedHour, type LandmarkInfo } from "./landmarks";
import { Mirror } from "./mirror";
import { NightFx } from "./nightfx";
import { buildCards, buildShafts, buildSmoke, buildStreaks, Glows, Pools } from "./sprites";
import { botColor, P, setBots, SHAPE } from "./style";
import { dressWindows, HoodLights, lookAttribute, windowMaterial } from "./windows";
import { windAt } from "./wind";

export { MOON_DIR, installAtmosphere };

/**
 * A gas lamp post, too tall and a little crooked: a post that kinks once, an
 * arm that bends out over the street, and a lantern hanging from it. Its
 * glass is self-lit. No curls (art direction, "Restraint").
 */
function lampPost(kit: Kit, x: number, z: number, s = 1, yaw = kit.rr(0, 6.28)): void {
  const m = mul(T(x, 0, z), RY(yaw));
  const h = 3.1 * s;
  const lean = kit.rr(-0.12, 0.12) * s;
  const at = (px: number, py: number, pz: number): Vector3 => new Vector3(px, py, pz).applyMatrix4(m);
  const iron = new Color(P.iron);
  kit.box(mul(m, T(0, 0.12, 0)), 0.28 * s, 0.24, 0.28 * s, P.iron, 0);
  const k1 = at(lean * 0.4, h * 0.55, 0);
  const k2 = at(lean, h, 0);
  const arm = at(lean + 0.75 * s, h + 0.18 * s, 0);
  kit.add(seg(at(0, 0.2, 0), k1, 0.07 * s, 0.055 * s, 4), mul(), iron, 0);
  kit.add(seg(k1, k2, 0.055 * s, 0.045 * s, 4), mul(), iron, 0);
  kit.add(seg(k2, arm, 0.04 * s, 0.035 * s, 4), mul(), iron, 0);
  const lx = arm.x;
  const lz = arm.z;
  const ly = arm.y - 0.42 * s;
  kit.box(T(lx, arm.y - 0.1 * s, lz), 0.03, 0.2 * s, 0.03, P.iron, 0);
  kit.addLit(BOX, mul(T(lx, ly, lz), RY(yaw), S(0.2 * s, 0.32 * s, 0.2 * s)), new Color(P.gaslight).multiplyScalar(2.2));
  kit.box(mul(T(lx, ly + 0.2 * s, lz), RY(yaw + 0.78)), 0.28 * s, 0.07, 0.28 * s, P.iron, 0);
  kit.glow(lx, ly, lz, P.gaslight, 4.6 * s * K * 2 * 0.7, 1.7, 1);
  kit.pool(lx, lz, 3.8 * s, P.gaslight, 0.15);
}

/** The Crooked Hour's dial: thirteen hours, crooked hands, a pale warm face. */
function dialTexture(): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#fff3d6";
  g.beginPath();
  g.arc(128, 128, 126, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "#1a1530";
  g.fillStyle = "#1a1530";
  g.lineWidth = 7;
  g.beginPath();
  g.arc(128, 128, 116, 0, Math.PI * 2);
  g.stroke();
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * Math.PI * 2 + 0.07 * Math.sin(i * 3.1);
    const r0 = i % 3 === 0 ? 82 : 94;
    g.lineWidth = i % 3 === 0 ? 11 : 6;
    g.beginPath();
    g.moveTo(128 + Math.sin(a) * r0, 128 - Math.cos(a) * r0);
    g.lineTo(128 + Math.sin(a) * 108, 128 - Math.cos(a) * 108);
    g.stroke();
  }
  // The hands: long and thin, one kinked, both wrong.
  const hand = (a: number, len: number, w: number, kink: number): void => {
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(128, 128);
    const mx = 128 + Math.sin(a) * len * 0.55;
    const my = 128 - Math.cos(a) * len * 0.55;
    g.lineTo(mx, my);
    g.lineTo(mx + Math.sin(a + kink) * len * 0.45, my - Math.cos(a + kink) * len * 0.45);
    g.stroke();
  };
  hand(-0.6, 70, 9, 0.3);
  hand(2.3, 98, 5, -0.15);
  g.beginPath();
  g.arc(128, 128, 9, 0, Math.PI * 2);
  g.fill();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export const nocturneLook: CityLook = {
  build(layout, opts) {
    installAtmosphere();
    const root = new Object3D();
    const kit = new Kit(rng(20261218));
    const dummy = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, RGBAFormat);
    dummy.needsUpdate = true;
    const reflections = opts.tier === "high" ? 2 : opts.tier === "mid" ? 1 : 0;
    const river = reflections >= 1 ? new Mirror(RIVER.waterY, 0.5) : null;
    const street = reflections >= 2 ? new Mirror(0, 0.5) : null;
    const mirrors = {
      river: river ? { texture: river.rt.texture, matrix: river.matrix } : null,
      street: street ? { texture: street.rt.texture, matrix: street.matrix } : null,
    };

    const ground = buildGround(layout, kit, mirrors, dummy);
    const fabric = buildFabric(layout, kit);

    // The Crooked Hour, at the end of the vanishing street, the moon behind it.
    const dials: { m: Matrix4; r: number }[] = [];
    crookedHour(kit, towerFoot(), (m, r) => dials.push({ m, r }));

    // Neighbourhoods: houses (whose windows the project relights), landmark, lamps.
    kit.detail = 2;
    const marks: LandmarkInfo[] = layout.hoods.map((h, i) => {
      kit.hood = i;
      const layer = Math.abs(h.plot.z - riverZ(h.plot.x)) < 42 ? 1 : 2;
      for (const hs of h.houses) {
        // The inner band rings the landmark, where agents gather: kept low
        // (two or three storeys) so lanterns and follow spots show over it.
        const inner = Math.hypot(hs.x - h.plot.x, hs.z - h.plot.z) < h.plot.radius * 0.78;
        const floors = inner ? Math.max(2, Math.min(3, Math.round(hs.h / 2.2))) : Math.max(3, Math.min(4, Math.round(hs.h / 1.6)));
        house(kit, hs.x, hs.z, hs.rotY, Math.min(hs.w, SHAPE.width[1] * 1.3), Math.max(3, hs.d), floors, { layer, lean: [hs.lean * 2, 0], shop: hs.jetty, endL: true, endR: true, litness: 0, smoke: hs.chimney ? 0.12 : 0 });
      }
      kit.hood = -1;
      const lm = buildLandmark(kit, h.plot.landmark, mul(T(h.landmark.x, 0, h.landmark.z), RY(h.landmark.rotY)), layer + 1);
      return lm;
    });
    kit.detail = 1;
    const lampFeet: (Point & { s?: number; yaw?: number })[] = [...ground.lamps, ...fabric.lamps, ...layout.hoods.flatMap((h) => h.lamps)];
    for (const l of lampFeet) lampPost(kit, l.x, l.z, l.s ?? 1, l.yaw);
    // Chimney smoke: only some stacks, fewer on the low tier.
    const smoke = buildSmoke(kit.smokes, rng(1888), { lamps: lampFeet, share: opts.tier === "low" ? 0.35 : 0.55 });
    if (smoke) root.add(smoke);

    // Solids, chunked for culling.
    const solidMat = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
    // Settled snow (look/snow, patchLook) patches this material and the ground's
    // the first time snow is switched on, so a snowless city compiles nothing extra.
    for (const [key, g] of kit.merged()) {
      const mesh = new Mesh(g, solidMat);
      // The far flats are too distant to throw a shadow anyone sees.
      mesh.castShadow = opts.shadows && !key.endsWith(":f");
      mesh.receiveShadow = opts.shadows;
      root.add(mesh);
    }
    const litGeo = mergeGeometries(kit.lit);
    if (litGeo) root.add(new Mesh(litGeo, new MeshBasicMaterial({ vertexColors: true })));
    if (kit.twigs.length) {
      const g = new BufferGeometry();
      g.setAttribute("position", new Float32BufferAttribute(kit.twigs, 3));
      root.add(new LineSegments(g, new LineBasicMaterial({ color: P.iron })));
    }
    for (const o of kit.extras) root.add(o);
    const shafts = buildShafts(kit.shafts);
    if (shafts) root.add(shafts);
    const dialTex = dialTexture();
    if (dials.length) {
      const g = mergeGeometries(dials.map(({ m, r }) => new CircleGeometry(r, 32).applyMatrix4(m)));
      if (g) root.add(new Mesh(g, new MeshBasicMaterial({ map: dialTex, color: new Color("#ffe0a8").multiplyScalar(1.25) })));
    }
    root.add(ground.ground, ground.water);

    // Windows: one instanced mesh per chunk.
    // Moving light (window cycles and flicker, cloud, bats, the boat) is off on
    // the low tier and under reduced motion: a still night (nightfx.ts).
    const motion = opts.tier !== "low" && !opts.reducedMotion;
    const winMat = windowMaterial(!opts.reducedMotion);
    dressWindows(kit);
    const winMeshes = new Map<string, InstancedMesh>();
    for (const [key, list] of kit.windows) {
      const pane = new PlaneGeometry(1, 1);
      pane.setAttribute("look", lookAttribute(list));
      const im = new InstancedMesh(pane, winMat, list.length);
      list.forEach((o: Instance, i) => {
        im.setMatrixAt(i, o.m);
        im.setColorAt(i, o.c);
      });
      im.computeBoundingSphere();
      winMeshes.set(key, im);
      root.add(im);
    }

    // Painted light.
    const statics = new Glows(kit.glows.length);
    statics.fill(kit.glows);
    const pools = new Pools(kit.pools.length);
    pools.fill(kit.pools);
    root.add(statics.points, pools.mesh);
    const streaks = buildStreaks(kit.glows);
    if (streaks) root.add(streaks);
    const cards = buildCards(kit.cards, kit.r);
    if (cards) root.add(cards);

    // Sky and light: the moon is a low back light, so everything is rim-lit.
    const sky = buildSky();
    root.add(sky);
    const moon = new DirectionalLight(P.moonlight, opts.tier === "low" ? 2.0 : 2.4);
    moon.position.copy(MOON_DIR).multiplyScalar(400).add(new Vector3(0, 0, -20));
    moon.target.position.set(0, 0, -20);
    moon.castShadow = opts.shadows;
    moon.shadow.mapSize.set(2048, 2048);
    Object.assign(moon.shadow.camera, { left: -260, right: 260, top: 200, bottom: -200, near: 50, far: 900 });
    moon.shadow.bias = -0.0006;
    moon.shadow.normalBias = 0.2;
    const fill = new DirectionalLight(P.fill, 1.0);
    fill.position.set(60, 80, 130);
    root.add(moon, moon.target, fill, new HemisphereLight("#35539a", "#060a18", 2.2), new AmbientLight("#000000", 0));

    const figures = buildFigures(opts.capacity);
    root.add(figures.root);
    const sparks = new Sparks(400);
    root.add(sparks.glows.points);

    // Hood windows, lit from the data (windows.ts).
    const lights = new HoodLights(kit, layout.hoods.length, winMeshes, botColor);
    layout.hoods.forEach((_, i) => lights.relight(i));
    const fx = new NightFx(root, moon, { motion, halfLength: layout.plan.halfLength });
    root.add(fx.root);
    const wind = { x: 1, z: 0 };
    let nextWorked = 0;

    const fr = rng(21);
    const top = (i: number): Vector3 => marks[i]?.top.clone() ?? new Vector3();
    let pxScale = 500;
    let botKey = "";

    const scene: CityScene = {
      root,
      moonLight: moon,
      lampFeet,
      lanternOf: figures.lanternOf,
      landmarkTop: top,
      setBots(ids) {
        const key = [...new Set(ids)].sort().join(",");
        if (key === botKey) return;
        botKey = key;
        setBots(ids);
        figures.clearColors();
        layout.hoods.forEach((_, i) => lights.relight(i));
      },
      setActivity(hood, ratio, bots = []) {
        lights.setActivity(hood, ratio, bots);
      },
      moment(mo: Moment) {
        const color = mo.bot ? botColor(mo.bot) : new Color(P.win[0]);
        const lm = mo.hood !== null ? marks[mo.hood] : undefined;
        const brighten = (amount: number): void => {
          const h = mo.hood;
          if (h === null) return;
          lights.setBoost(h, amount);
          setTimeout(() => lights.setBoost(h, 0), 4000);
        };
        switch (mo.kind) {
          case "agent.started": {
            const at = mo.at ?? lm?.beacon;
            if (at) sparks.emit({ x: at.x, y: 2.4, z: at.z, color: new Color(P.gaslight).multiplyScalar(3), life: 2.5, size: 4 });
            break;
          }
          case "agent.waiting":
            if (mo.at) sparks.emit({ x: mo.at.x, y: 2.2, z: mo.at.z, color: new Color(P.waiting).multiplyScalar(2), life: 1.8, size: 3 });
            break;
          case "agent.finished": {
            // A brief warm flare in the house where it worked, as if a lamp were turned up, then back.
            const h = mo.hood;
            const house = h !== null && mo.at ? lights.nearest(h, mo.at.x, mo.at.z) : null;
            if (h !== null && house !== null) {
              lights.flare(h, house, true);
              setTimeout(() => lights.flare(h, house, false), 2600);
            } else if (lm) sparks.emit({ x: lm.top.x, y: lm.top.y - 1, z: lm.top.z, color, life: 2, size: 2.5, vy: 0.6 });
            break;
          }
          case "commit":
            if (lm) for (let i = 0; i < 6; i++) sparks.emit({ x: lm.beacon.x, y: lm.beacon.y + 1, z: lm.beacon.z, vx: (fr() - 0.5) * 0.8, vy: 3 + fr() * 2, vz: (fr() - 0.5) * 0.8, drag: 0.7, color: new Color(P.furnace).multiplyScalar(2.5), life: 2.4, size: 0.8 });
            break;
          case "pr.opened":
            if (lm) sparks.emit({ x: lm.beacon.x, y: lm.beacon.y, z: lm.beacon.z, vy: 1.2, drag: 0.6, hoverAt: 4, color: new Color(P.win[2]).multiplyScalar(2.2), life: 30, size: 1.8 });
            brighten(0.25);
            break;
          case "pr.closed":
            if (lm) sparks.emit({ x: lm.top.x, y: lm.top.y + 4, z: lm.top.z, vy: -0.8, color: new Color(P.furnace).multiplyScalar(2), life: 6, size: 1.8 });
            break;
          case "pr.merged":
          case "merge":
            // A single paper lantern lifts from the landmark and drifts off with the wind, fading.
            if (lm) sparks.emit({ x: lm.top.x, y: lm.top.y + 1, z: lm.top.z, vx: wind.x * 0.5, vy: 0.9, vz: wind.z * 0.5, color: new Color(P.gaslight).multiplyScalar(2.4), life: 16, size: 1.6 });
            brighten(0.35);
            break;
          default:
            break;
        }
      },
      beforeRender(renderer, sc, camera) {
        river?.update(renderer, sc, camera);
        street?.update(renderer, sc, camera);
      },
      update(t, dt, camera: Camera, figs, viewportHeight) {
        const fov = (camera as PerspectiveCamera).fov ?? 35;
        pxScale = viewportHeight / (2 * Math.tan(((fov / 2) * Math.PI) / 180));
        statics.update(t, pxScale);
        sky.position.copy((camera as PerspectiveCamera).position);
        const su = (sky.material as ShaderMaterial).uniforms.time;
        if (su) su.value = t;
        const wu = ground.waterMaterial.uniforms.time;
        if (wu) wu.value = t;
        if (streaks) {
          const u = (streaks.material as ShaderMaterial).uniforms.time;
          if (u) u.value = t;
        }
        windAt(t, wind);
        for (const m of [cards, smoke]) {
          if (!m) continue;
          const u = (m.material as ShaderMaterial).uniforms;
          if (u.time) u.time.value = t;
          if (u.wind) (u.wind.value as Vector2).set(wind.x, wind.z);
        }
        const wt = winMat.uniforms.time;
        if (wt) wt.value = t;
        fx.update(t, dt, camera, pxScale);
        // The figures come as an iterator: read them once when the houses need them too.
        const all = t >= nextWorked ? [...figs] : null;
        figures.update(all ?? figs, t, dt, pxScale, camera);
        // Houses with an agent at work beside them are lit (checked every second or so).
        if (all) {
          nextWorked = t + 1.2;
          const worked = layout.hoods.map(() => new Set<number>());
          for (const f of all) {
            if (f.courier || f.agent.state !== "working" || !f.agent.projectId) continue;
            const h = layout.hoods.findIndex((hd) => hd.plot.project.id === f.agent.projectId);
            const house = h >= 0 ? lights.nearest(h, f.x, f.z, 9) : null;
            if (house !== null) worked[h]?.add(house);
          }
          worked.forEach((ids, h) => lights.setWorked(h, ids));
        }
        sparks.update(dt, t, pxScale);
      },
    };
    return scene;
  },
};
