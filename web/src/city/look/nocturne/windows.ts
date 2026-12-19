// Window light, as it scatters across a real city at night (Grimshaw's Boar
// Lane, the Thames nocturnes): most panes dark, the lit ones in runs along a
// floor or one up a stair, whole houses dark, an attic lit alone. Each lit
// pane has a household's light: deep amber gas, a paler candle, the dim red
// of a hearth, rarely a cool one; some are half-curtained, a few have someone
// standing at them. A few go on and off over minutes, with a rare small
// flicker; nothing blinks.
//
// It works on whatever panes the builders lay with kit.win(), of any house
// type: after the build, dressWindows() groups the panes into households by
// where they stand (a cell of the ground plan, then the storey), decides
// which are lit and with what, and records the extras the window shader
// reads (curtain, figure, cycle, flicker). The builders' own lit flags are
// overruled. Neighbourhood windows are then lit from the data by HoodLights.

import { Color, InstancedBufferAttribute, type InstancedMesh, type Mesh, ShaderMaterial, Vector2, Vector3 } from "three";
import { rng } from "../../rand";
import { ATMO, lin, RAW_OUT } from "./atmo";
import type { Instance, Kit } from "./kit";
import { P, SHAPE } from "./style";

/** Per-pane extras: curtain cover (signed by side), figure (0 none, else its offset), cycle seed (0 = steady), flicker amount. */
export type Look = [number, number, number, number];

interface Meta {
  look: Look;
  /** The colour it has when lit, whether or not it is lit now. */
  warm: Color;
  /** Its household (a ground-plan cell). */
  house: number;
  /** 0..1: where it stands in its household's order of lighting (low lights first). */
  order: number;
}

/** Households are cells of the ground plan this wide: about one narrow house. */
const CELL = 2.8;

const meta = new WeakMap<Instance, Meta>();
const households = new WeakMap<Kit, { centres: Vector3[]; score: number[] }>();

/** The kinds of light behind a pane, and how often each is seen. */
const KINDS = [
  { p: 0.58, hex: "#ffa23c", k: [0.95, 1.7] },
  { p: 0.22, hex: "#ffd696", k: [0.6, 1.05] },
  { p: 0.17, hex: "#ff5d24", k: [0.32, 0.6] },
  // The rare cool one: pale and dim, a white-blue, never green or teal.
  { p: 0.03, hex: "#d6defa", k: [0.4, 0.6] },
] as const;

function lightKind(r: () => number): number {
  let u = r();
  for (let i = 0; i < KINDS.length; i++) {
    u -= KINDS[i]?.p ?? 0;
    if (u < 0) return i;
  }
  return 0;
}

function lightColor(r: () => number, kind: number, shop: boolean): Color {
  const k = KINDS[kind] ?? KINDS[0];
  const c = new Color(k.hex).multiplyScalar(k.k[0] + (k.k[1] - k.k[0]) * r());
  return shop ? c.multiplyScalar(1.5) : c;
}

/** A pane's extras, drawn once: curtains, a figure, a slow cycle, a flicker. */
function paneLook(r: () => number, kind: number, cycles: boolean): Look {
  const curtain = r() < 0.3 ? (0.25 + 0.35 * r()) * (r() < 0.5 ? 1 : -1) : 0;
  const figure = r() < 0.06 ? 0.25 + 0.5 * r() : 0;
  const cycle = cycles && r() < 0.14 ? 0.02 + 0.98 * r() : 0;
  const flicker = kind === 1 || kind === 2 ? (r() < 0.5 ? 0.04 + 0.06 * r() : 0) : r() < 0.08 ? 0.03 : 0;
  return [curtain, figure, cycle, flicker];
}

interface Household {
  id: number;
  /** 0 dark, 1 attic only, 2 a stair, 3 lit floors. */
  mode: number;
  litness: number;
  kind: number;
  top: number;
  floors: Map<number, boolean>;
  sum: Vector3;
  n: number;
}

/**
 * Lights every pane the builders laid (see the header). Call once, after
 * the build and before the window meshes are made.
 */
export function dressWindows(kit: Kit): void {
  const r = rng(1851);
  const hood = new Set(kit.hoodWindows.map((w) => `${w.chunk}/${w.index}`));
  const cells = new Map<string, Household>();
  const p = new Vector3();
  const col = new Vector3();
  const floorH = SHAPE.floor;
  const slots: { inst: Instance; h: Household; floor: number; shop: boolean; hood: boolean; x: number; z: number }[] = [];
  for (const [chunk, list] of kit.windows) {
    list.forEach((inst, i) => {
      p.setFromMatrixPosition(inst.m);
      const key = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
      let h = cells.get(key);
      if (!h) {
        const u = r();
        h = { id: cells.size, mode: u < 0.3 ? 0 : u < 0.4 ? 1 : u < 0.47 ? 2 : 3, litness: 0.15 + 0.4 * r(), kind: lightKind(r), top: -1, floors: new Map(), sum: new Vector3(), n: 0 };
        cells.set(key, h);
      }
      const floor = Math.max(0, Math.round((p.y - 1.08) / floorH));
      h.top = Math.max(h.top, floor);
      h.sum.add(p);
      h.n++;
      // Shop fronts are the wide panes.
      const shop = col.setFromMatrixColumn(inst.m, 0).length() > 1.15;
      slots.push({ inst, h, floor, shop, hood: hood.has(`${chunk}/${i}`), x: p.x, z: p.z });
    });
  }
  const dark = new Color(P.darkGlass);
  for (const s of slots) {
    const { h } = s;
    const kind = r() < 0.8 ? h.kind : lightKind(r);
    const warm = lightColor(r, kind, s.shop).multiplyScalar(0.75 + 0.35 * r());
    const look = s.shop ? ([0, 0, 0, 0] as Look) : paneLook(r, kind, !s.hood);
    meta.set(s.inst, { look, warm, house: h.id, order: r() });
    if (s.hood) {
      s.inst.c.copy(dark).multiplyScalar(0.45);
      continue;
    }
    let lit: boolean;
    if (s.shop) lit = r() < 0.6;
    else if (h.mode === 0) lit = false;
    else if (h.mode === 1) lit = s.floor === h.top && r() < 0.6;
    else if (h.mode === 2) {
      // A stair: one bay lit up the house (bays by position along the front).
      lit = (Math.round(s.x * 1.3) + Math.round(s.z * 1.3)) % 3 === 0 && r() < 0.85;
    } else {
      let on = h.floors.get(s.floor);
      if (on === undefined) h.floors.set(s.floor, (on = r() < h.litness * 1.5));
      lit = on && r() < 0.7;
    }
    // Unlit glass is a shade darker than the walls' paint, so dark houses read as dark, not as a grid.
    s.inst.c.copy(lit ? warm : dark.clone().multiplyScalar(0.3 + 0.3 * r()));
  }
  const centres: Vector3[] = [];
  const score: number[] = [];
  for (const h of cells.values()) {
    centres[h.id] = h.sum.divideScalar(Math.max(1, h.n));
    score[h.id] = r();
  }
  households.set(kit, { centres, score });
}

/** The extras for an instanced mesh of panes, in its order. */
export function lookAttribute(list: readonly Instance[]): InstancedBufferAttribute {
  const a = new Float32Array(list.length * 4);
  list.forEach((o, i) => a.set(meta.get(o)?.look ?? [0, 0, 0, 0], i * 4));
  return new InstancedBufferAttribute(a, 4);
}

/**
 * The panes' material. `minPx` (the low tier's): a pane smaller than this on
 * screen is drawn at this size, a little dimmer, and without its glazing bars,
 * so at a low resolution with no antialiasing the small, far windows stay
 * as many as on mid instead of falling between the pixels. `bufferH`, the
 * height in pixels of what is being drawn, is set as each window mesh renders
 * (trackBuffer).
 */
export function windowMaterial(motion: boolean, minPx = 0): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { time: { value: 0 }, motion: { value: motion ? 1 : 0 }, minPx: { value: minPx }, bufferH: { value: 900 } },
    vertexShader: /* glsl */ `
      attribute vec4 look;
      uniform float time; uniform float motion; uniform float minPx; uniform float bufferH;
      varying vec2 vUv; varying vec3 vC; varying vec3 vW; varying vec4 vLook; varying float vOn; varying float vBars;
      void main() {
        vUv = uv; vC = instanceColor; vLook = look;
        vec3 local = position;
        vBars = 1.0;
        if (minPx > 0.0) {
          // The pane's size on screen, from its world size and its distance.
          vec4 centre = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float perUnit = projectionMatrix[1][1] * bufferH * 0.5 / max(centre.w, 0.01);
          vec2 px = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz)) * perUnit;
          vec2 grow = clamp(minPx / max(px, vec2(0.01)), vec2(1.0), vec2(4.0));
          local.xy *= grow;
          vC /= sqrt(grow.x * grow.y);
          vBars = smoothstep(4.0, 8.0, min(px.x, px.y));
        }
        vec4 wp = modelMatrix * instanceMatrix * vec4(local, 1.0);
        vW = wp.xyz;
        // A slow cycle: on for a while, off for a while, over minutes, with a fade of a few seconds.
        float on = 1.0;
        if (look.z > 0.0) {
          float period = 200.0 + 500.0 * look.z;
          float f = fract(time * motion / period + fract(look.z * 13.7) + 0.35 * (1.0 - motion));
          on = smoothstep(0.0, 4.0 / period, f) * (1.0 - smoothstep(0.62, 0.62 + 5.0 / period, f));
        }
        // A rare, small flicker: a slow wander and now and then a dip.
        float ph = wp.x * 1.7 + wp.z * 0.9 + wp.y * 3.1;
        float wander = sin(time * 1.3 + ph) * sin(time * 0.37 + ph * 2.0);
        float dip = smoothstep(0.93, 1.0, sin(time * 0.21 + ph * 5.0)) * sin(time * 9.0 + ph);
        vOn = on * (1.0 - motion * look.w * (0.5 + 0.5 * wander + 1.5 * dip));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader:
      ATMO +
      RAW_OUT +
      /* glsl */ `
      varying vec2 vUv; varying vec3 vC; varying vec3 vW; varying vec4 vLook; varying float vOn; varying float vBars;
      void main() {
        // Glazing bars: a frame, a mullion and a transom.
        vec2 q = abs(vUv - 0.5);
        float bar = vBars * max(step(0.42, max(q.x, q.y)), max(step(abs(vUv.x - 0.5), 0.035), step(abs(vUv.y - 0.62), 0.03)));
        vec3 dark = ${lin(P.darkGlass)} * 0.45;
        vec3 light = mix(dark, vC, vOn);
        float lum = dot(light, vec3(0.3, 0.5, 0.2));
        float lit = smoothstep(0.08, 0.3, lum);
        // Lit panes are brighter at the bottom, as if lit by a lamp inside.
        vec3 glass = light * (1.0 - 0.35 * vUv.y * lit);
        // A curtain drawn across from one side: lit through, dim and red.
        float side = vLook.x > 0.0 ? vUv.x : 1.0 - vUv.x;
        float drawn = step(side, abs(vLook.x)) * step(0.001, abs(vLook.x));
        glass = mix(glass, glass * vec3(0.42, 0.26, 0.18), drawn * lit);
        // Someone at the window: head and shoulders against the light.
        if (vLook.y > 0.0) {
          vec2 p = vUv - vec2(vLook.y, 0.0);
          float head = step(length((p - vec2(0.0, 0.5)) * vec2(1.0, 0.8)), 0.12);
          float body = step(abs(p.x), 0.24 - 0.08 * smoothstep(0.0, 0.38, p.y)) * step(p.y, 0.38);
          glass = mix(glass, glass * 0.08, max(head, body) * lit);
        }
        // Dark panes keep a faint frame (moonlight on the paint) at the walls'
        // own level: brighter, it reads as a pale grid on the houses near the camera.
        vec3 barC = mix(vec3(0.0035, 0.0045, 0.01), vec3(0.003, 0.004, 0.01), lit);
        gl_FragColor = vec4(mix(glass, barC, bar), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // Fog as the solids get it (atmo.ts, installAtmosphere): in display
        // space, so a dark pane in the haze is no paler than the wall around it.
        #ifdef TONE_MAPPING
        gl_FragColor.rgb = applyAtmo(gl_FragColor.rgb, cameraPosition, vW);
        #else
        { vec3 lin = gl_FragColor.rgb; vec3 disp = toDisplay(lin);
          vec3 excess = max(lin - rawOut(disp), 0.0) * (1.0 - fogAmount(cameraPosition, vW));
          gl_FragColor.rgb = rawOut(applyAtmo(disp, cameraPosition, vW)) + excess; }
        #endif
      }`,
  });
}

/**
 * Lights a neighbourhood's windows from the data: how busy it is (more houses
 * lit, never all), and which houses have an agent at work (those lit). The
 * houses light in a fixed order per neighbourhood, so a busier one adds
 * houses rather than scattering single panes.
 */
export class HoodLights {
  readonly #wins: { im: InstancedMesh; index: number; m: Meta; hood: number }[][];
  readonly #score: number[];
  readonly #centres: Vector3[];
  readonly #ratio: number[];
  readonly #boost: number[];
  readonly #tint: string[][];
  readonly #worked: Set<number>[];
  readonly #flare = new Map<number, number>();
  readonly #dark = new Color(P.darkGlass).multiplyScalar(0.45);

  readonly #botColor: (bot: string) => Color;

  constructor(kit: Kit, hoods: number, meshes: Map<string, InstancedMesh>, botColor: (bot: string) => Color) {
    this.#botColor = botColor;
    const h = households.get(kit) ?? { centres: [], score: [] };
    this.#score = h.score;
    this.#centres = h.centres;
    this.#wins = Array.from({ length: hoods }, () => []);
    for (const w of kit.hoodWindows) {
      const im = meshes.get(w.chunk);
      const inst = kit.windows.get(w.chunk)?.[w.index];
      const m = inst && meta.get(inst);
      if (im && m) this.#wins[w.hood]?.push({ im, index: w.index, m, hood: w.hood });
    }
    this.#ratio = new Array<number>(hoods).fill(0.16);
    this.#boost = new Array<number>(hoods).fill(0);
    this.#tint = Array.from({ length: hoods }, () => []);
    this.#worked = Array.from({ length: hoods }, () => new Set<number>());
  }

  /** The houses of a neighbourhood, by id, with their centres. */
  housesOf(hood: number): Map<number, Vector3> {
    const out = new Map<number, Vector3>();
    for (const w of this.#wins[hood] ?? []) {
      const c = this.#centres[w.m.house];
      if (c) out.set(w.m.house, c);
    }
    return out;
  }

  setActivity(hood: number, ratio: number, bots: string[]): void {
    this.#ratio[hood] = ratio;
    this.#tint[hood] = bots;
    this.relight(hood);
  }

  setBoost(hood: number, amount: number): void {
    this.#boost[hood] = amount;
    this.relight(hood);
  }

  /** The houses an agent is working in (or beside). Relights only on a change. */
  setWorked(hood: number, ids: Set<number>): void {
    const was = this.#worked[hood];
    if (was && was.size === ids.size && [...ids].every((i) => was.has(i))) return;
    this.#worked[hood] = ids;
    this.relight(hood);
  }

  /** A brief warm flare in one house (an agent finished there), switched on and off by the caller. */
  flare(hood: number, house: number, on: boolean): void {
    if (on) this.#flare.set(house, 1);
    else this.#flare.delete(house);
    this.relight(hood);
  }

  /** The house of a neighbourhood nearest a point. */
  nearest(hood: number, x: number, z: number, within = 12): number | null {
    let best: number | null = null;
    let bd = within;
    for (const [id, c] of this.housesOf(hood)) {
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bd) {
        bd = d;
        best = id;
      }
    }
    return best;
  }

  relight(hood: number): void {
    // The feed's ratio (0.16 idle .. ~0.85 busy) becomes a share of houses
    // with any light: a quiet neighbourhood keeps a few, a busy one many.
    const r = Math.min(1, (this.#ratio[hood] ?? 0) + (this.#boost[hood] ?? 0));
    const share = 0.12 + 0.62 * r * r;
    const bots = this.#tint[hood] ?? [];
    const worked = this.#worked[hood] ?? new Set<number>();
    const touched = new Set<InstancedMesh>();
    const c = new Color();
    for (const w of this.#wins[hood] ?? []) {
      const s = this.#score[w.m.house] ?? 1;
      const at = worked.has(w.m.house);
      const flare = this.#flare.has(w.m.house);
      // In a lit house, its panes light in order, more of them the busier it is.
      const lit = flare || (at ? w.m.order < 0.75 : s < share && w.m.order < 0.25 + 0.5 * r);
      if (!lit) c.copy(this.#dark);
      else {
        c.copy(w.m.warm);
        // Where an agent works, now and then one pane takes its lantern's colour (rare: warm
        // light carries the city); elsewhere in a busy neighbourhood the panes dim, so lanterns read.
        const bot = at && bots.length > 0 && w.m.order < 0.06 ? bots[Math.floor(((w.m.order * 13.7) % 1) * bots.length)] : undefined;
        if (bot) c.copy(this.#botColor(bot)).multiplyScalar(0.9);
        else if (bots.length > 0 && !at) c.multiplyScalar(0.7);
        if (flare) c.copy(w.m.warm).multiplyScalar(2.4);
      }
      w.im.setColorAt(w.index, c);
      touched.add(w.im);
    }
    for (const im of touched) if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }
}

const drawn = new Vector2();

/** Keeps a window mesh's material told the height of what it is drawn into (windowMaterial's bufferH). */
export function trackBuffer(mesh: Mesh): void {
  mesh.onBeforeRender = (renderer) => {
    const u = (mesh.material as ShaderMaterial).uniforms.bufferH;
    if (!u) return;
    const rt = renderer.getRenderTarget();
    u.value = rt ? rt.height : renderer.getDrawingBufferSize(drawn).y;
  };
}
