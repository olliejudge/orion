// The figure kit: one merged low-poly mesh per kind (lead or worker) that
// holds the body and every costume option. Each vertex says which bone moves
// it, which costume slot and option it belongs to, and its tone; an instance
// picks one option per slot and the shader collapses the rest to nothing, so
// every figure of a kind is one instanced draw however it is dressed.
//
// Figure space: feet at the origin, facing +z, about 1 unit to the top of
// the head. The figure's right hand (the lantern hand) is on -x. Everything
// is built from tapered prisms and lathes with four or five sides: at a few
// dozen pixels tall the silhouette is all that reads, so triangles go to the
// outline (hat, coat, pole, lantern) and none to faces or fingers.

import { BufferAttribute, BufferGeometry } from "three";

/** Bones: what moves a vertex (see material.ts for the hierarchy). */
export const BONE = { body: 0, head: 1, legL: 2, legR: 3, armL: 4, armR: 5, skirt: 6, lantern: 7, pole: 8 } as const;
export type Bone = (typeof BONE)[keyof typeof BONE];

/** Costume slots, in the order of the per-instance `opts` vector. */
export const SLOT = { hat: 0, coat: 1, hand: 2, neck: 3 } as const;

/** The worker hand option that is a letter (kept on every tier: it marks couriers and reports). */
export const LETTER_OPTION = 4;

/** Tones: multipliers on the coat colour; a negative tone is lantern glass. */
export const TONE = { coat: 1, dark: 0.7, trim: 1.9, skin: 3.2, brass: 2.6, glass: -1 } as const;

/** Joints, in figure space. */
export const J = {
  hip: 0.43,
  hipX: 0.04,
  shoulder: 0.745,
  shoulderX: 0.1,
  neck: 0.79,
  headTop: 0.905,
  /** Where a hanging hand lantern's ring sits in the right hand. */
  handR: [-0.132, 0.385, 0.03] as const,
  /** Where a lead grips its pole: the pole rides with the hand but stays upright. */
  grip: [-0.135, 0.395, 0.05] as const,
} as const;

export type Kind = "lead" | "worker";
export type Detail = "full" | "low";

/** Option names per slot and kind, in index order: what the gallery labels. */
export const OPTIONS = {
  lead: {
    hat: ["tall topper + hook pole", "crooked stovepipe + staff lantern", "flared beaver + gibbet pole"],
    coat: ["frock with tails", "caped greatcoat", "long flared coat"],
    hand: ["none", "cane"],
    neck: ["none"],
  },
  worker: {
    hat: ["bowler", "flat cap", "deerstalker", "constable's helmet", "postman's peaked cap", "low crooked topper"],
    coat: ["short jacket", "long coat", "caped coat"],
    hand: ["none", "furled umbrella", "cane", "newspaper", "letter", "open umbrella"],
    neck: ["none", "scarf", "high collar", "satchel"],
  },
} as const;

type V3 = readonly [number, number, number];

interface Tag {
  bone: Bone;
  /** -1: always drawn. */
  slot: number;
  option: number;
  tone: number;
}

/** Accumulates non-indexed triangles with their tags. */
class Builder {
  readonly pos: number[] = [];
  readonly meta: number[] = [];
  tag: Tag = { bone: BONE.body, slot: -1, option: 0, tone: TONE.coat };
  readonly sides: number;

  constructor(detail: Detail) {
    this.sides = detail === "low" ? 4 : 5;
  }

  with(t: Partial<Tag>, draw: () => void): void {
    const saved = this.tag;
    this.tag = { ...saved, ...t };
    draw();
    this.tag = saved;
  }

  /** Keep only this hat option (a kit per hat), and drop these slots (the low tier's extras). */
  onlyHat: number | null = null;
  dropSlots: number[] = [];

  tri(a: V3, b: V3, c: V3): void {
    const t = this.tag;
    if (t.slot === SLOT.hat && this.onlyHat !== null && t.option !== this.onlyHat) return;
    if (this.dropSlots.includes(t.slot) && t.option !== LETTER_OPTION) return;
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) this.meta.push(this.tag.bone, this.tag.slot, this.tag.option, this.tag.tone);
  }

  quad(a: V3, b: V3, c: V3, d: V3): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** A ring of `n` points around `c`, perpendicular to `axis`, with radii (rx, rz) and a turn. */
  ring(c: V3, axis: V3, rx: number, rz: number, n: number, turn = 0): V3[] {
    const len = Math.hypot(...axis) || 1;
    const w: V3 = [axis[0] / len, axis[1] / len, axis[2] / len];
    // A basis perpendicular to w that stays close to x and z for upright axes.
    const ref: V3 = Math.abs(w[0]) > 0.9 ? [0, 0, 1] : [1, 0, 0];
    const dot = ref[0] * w[0] + ref[1] * w[1] + ref[2] * w[2];
    const u0: V3 = [ref[0] - w[0] * dot, ref[1] - w[1] * dot, ref[2] - w[2] * dot];
    const ul = Math.hypot(...u0);
    const u: V3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
    const v: V3 = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
    const out: V3[] = [];
    for (let i = 0; i < n; i++) {
      const a = turn + (i / n) * Math.PI * 2;
      const x = Math.cos(a) * rx;
      const z = Math.sin(a) * rz;
      out.push([c[0] + u[0] * x + v[0] * z, c[1] + u[1] * x + v[1] * z, c[2] + u[2] * x + v[2] * z]);
    }
    return out;
  }

  /** Bands between successive rings; `cap0`/`cap1` close the ends (a zero radius makes a point). */
  loft(rings: V3[][], cap0: boolean, cap1: boolean): void {
    for (let r = 0; r + 1 < rings.length; r++) {
      const a = rings[r] as V3[];
      const b = rings[r + 1] as V3[];
      const n = a.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a0 = a[i] as V3, a1 = a[j] as V3, b0 = b[i] as V3, b1 = b[j] as V3;
        if (same(a0, a1)) this.tri(a0, b1, b0);
        else if (same(b0, b1)) this.tri(a0, a1, b0);
        else this.quad(a0, a1, b1, b0);
      }
    }
    const fan = (ring: V3[], flip: boolean): void => {
      if (ring.length < 3 || same(ring[0] as V3, ring[1] as V3)) return;
      for (let i = 1; i + 1 < ring.length; i++) {
        if (flip) this.tri(ring[0] as V3, ring[i + 1] as V3, ring[i] as V3);
        else this.tri(ring[0] as V3, ring[i] as V3, ring[i + 1] as V3);
      }
    };
    if (cap0) fan(rings[0] as V3[], true);
    if (cap1) fan(rings[rings.length - 1] as V3[], false);
  }

  /** A tapered prism from a to b. */
  limb(a: V3, b: V3, ra: number, rb: number, opts: { sides?: number; caps?: boolean; flat?: number; turn?: number } = {}): void {
    // Thin parts (poles, canes, straps) read the same with three sides.
    const n = opts.sides ?? (Math.max(ra, rb) < 0.0125 ? 3 : 4);
    const axis: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const f = opts.flat ?? 1;
    this.loft([this.ring(a, axis, ra, ra * f, n, opts.turn ?? Math.PI / 4), this.ring(b, axis, rb, rb * f, n, opts.turn ?? Math.PI / 4)], !!opts.caps, !!opts.caps);
  }

  /**
   * A lathe around a vertical axis: profile points [radius, y, dx?, dz?]
   * (dx, dz shift that ring's centre, for crooked shapes); `sz` flattens front
   * to back.
   */
  lathe(profile: readonly (readonly number[])[], opts: { sides?: number; sz?: number; at?: V3; caps?: [boolean, boolean]; turn?: number } = {}): void {
    const n = opts.sides ?? this.sides;
    const at = opts.at ?? [0, 0, 0];
    const rings = profile.map((p) => this.ring([at[0] + (p[2] ?? 0), at[1] + (p[1] ?? 0), at[2] + (p[3] ?? 0)], [0, 1, 0], p[0] ?? 0, (p[0] ?? 0) * (opts.sz ?? 1), n, opts.turn ?? Math.PI / 2));
    const caps = opts.caps ?? [true, true];
    this.loft(rings, caps[0], caps[1]);
  }

  /** A thin card (two-sided): for flaps, peaks, a newspaper. */
  card(a: V3, b: V3, c: V3, d: V3): void {
    this.quad(a, b, c, d);
    this.quad(a, d, c, b);
  }
}

const same = (a: V3, b: V3): boolean => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 1e-9;

/** Turns positions about a pivot: a small tilt for crooked hats, and a scale (hats a touch too big). */
function tilted(b: Builder, pivot: V3, rz: number, rx: number, draw: () => void, scale = 1): void {
  const start = b.pos.length;
  draw();
  const cz = Math.cos(rz), sz = Math.sin(rz), cx = Math.cos(rx), sx = Math.sin(rx);
  for (let i = start; i < b.pos.length; i += 3) {
    let x = ((b.pos[i] ?? 0) - pivot[0]) * scale;
    let y = ((b.pos[i + 1] ?? 0) - pivot[1]) * scale;
    let z = ((b.pos[i + 2] ?? 0) - pivot[2]) * scale;
    [x, y] = [x * cz - y * sz, x * sz + y * cz];
    [y, z] = [y * cx - z * sx, y * sx + z * cx];
    b.pos[i] = x + pivot[0];
    b.pos[i + 1] = y + pivot[1];
    b.pos[i + 2] = z + pivot[2];
  }
}

/** The body every figure shares: stilt legs, a narrow top-heavy coat, long arms, a sharp nose. */
function body(b: Builder, kind: Kind): void {
  const lead = kind === "lead";
  b.with({ bone: BONE.legL }, () => leg(b, 1));
  b.with({ bone: BONE.legR }, () => leg(b, -1));
  // The upper coat: narrow at the waist, widest at the shoulders, hunched forward and a little crooked.
  b.lathe(
    [
      [0.068, J.hip - 0.03, 0, -0.004],
      [0.09, 0.58, 0.004, 0.004],
      [lead ? 0.128 : 0.118, J.shoulder - 0.005, 0.012, 0.016],
      [0.05, J.neck + 0.004, 0.014, 0.03],
    ],
    { sz: 0.7, caps: [true, false] },
  );
  b.with({ bone: BONE.head }, () => {
    b.with({ tone: TONE.skin }, () => {
      b.lathe(
        [
          [0, J.neck - 0.005, 0, 0.03],
          [0.045, 0.835, 0, 0.032],
          [0.04, 0.88, 0, 0.03],
          [0, J.headTop, 0, 0.028],
        ],
        { sides: b.sides, sz: 0.92 },
      );
      // The nose: long and pointed, the one feature that reads in profile.
      b.limb([0, 0.85, 0.065], [0, 0.832, lead ? 0.13 : 0.118], 0.011, 0.0, { sides: 3 });
    });
  });
  b.with({ bone: BONE.armL }, () => arm(b, 1));
  b.with({ bone: BONE.armR }, () => arm(b, -1));
}

function leg(b: Builder, s: number): void {
  const hip: V3 = [s * J.hipX, J.hip, 0];
  const ankle: V3 = [s * 0.056, 0.035, -0.004];
  b.limb(hip, ankle, 0.028, 0.016);
  // A long pointed shoe.
  b.with({ tone: TONE.dark }, () => b.limb([ankle[0], 0.022, -0.03], [ankle[0] + s * 0.006, 0.012, 0.085], 0.024, 0.0, { sides: 3, caps: true, flat: 0.6 }));
}

function arm(b: Builder, s: number): void {
  const sh: V3 = [s * J.shoulderX, J.shoulder - 0.01, 0.01];
  const hand: V3 = [s * 0.132, J.handR[1] + 0.01, 0.03];
  b.limb(sh, hand, 0.027, 0.018);
  b.with({ tone: TONE.skin }, () => b.limb(hand, [hand[0], hand[1] - 0.04, hand[2] + 0.008], 0.017, 0.006, { sides: 3 }));
}

/** Coat skirts, tails and capes: slot 1. */
function coats(b: Builder, kind: Kind): void {
  const opt = (option: number, draw: () => void): void => b.with({ slot: SLOT.coat, option }, draw);
  const skirt = (to: number, r: number): void =>
    b.with({ bone: BONE.skirt }, () => b.lathe([[0.072, J.hip + 0.02, 0, -0.004], [r, to, 0.006, -0.03]], { sz: 0.78, caps: [false, false] }));
  const cape = (r: number, to: number): void => b.lathe([[0.05, J.neck - 0.005, 0.012, 0.026], [0.14, J.shoulder - 0.03, 0.012, 0.012], [r, to, 0.01, 0.0]], { sz: 0.8, caps: [false, false] });
  if (kind === "lead") {
    opt(0, () =>
      // Frock: two long tails behind, split, swinging from the waist.
      b.with({ bone: BONE.skirt }, () => {
        for (const s of [-1, 1]) b.limb([s * 0.032, J.hip + 0.03, -0.05], [s * 0.05, 0.13, -0.1], 0.036, 0.022, { flat: 0.25, turn: 0 });
      }),
    );
    opt(1, () => {
      skirt(0.12, 0.17);
      cape(0.17, 0.53);
    });
    opt(2, () => {
      skirt(0.08, 0.2);
      b.with({ tone: TONE.trim }, () => b.limb([0, J.hip + 0.02, 0.06], [0, 0.1, 0.11], 0.004, 0.004, { sides: 3 }));
    });
  } else {
    // 0: a short jacket, nothing below the waist but the legs.
    opt(1, () => skirt(0.17, 0.15));
    opt(2, () => {
      skirt(0.2, 0.14);
      cape(0.155, 0.56);
    });
  }
}

/** The hats, and for a lead the pole that goes with it: slot 0. */
function hats(b: Builder, kind: Kind): Float32Array {
  const top = J.headTop - 0.012;
  // Workers' hats are drawn a third oversize: at a few dozen pixels the hat is what tells them apart.
  const hatScale = kind === "lead" ? 1.05 : 1.32;
  const hat = (option: number, rz: number, rx: number, draw: () => void): void =>
    b.with({ bone: BONE.head, slot: SLOT.hat, option }, () => tilted(b, [0, top - 0.02, 0.028], rz, rx, draw, hatScale));
  const brim = (r: number, y = top, sz = 0.9): void => b.lathe([[r, y], [r * 0.72, y + 0.012]], { sz, caps: [false, false] });
  const at = (y: number): V3 => [0, y, 0.028];
  // Lantern hooks, per lead option: where its lantern hangs in figure space.
  const hooks: number[] = [];
  if (kind === "lead") {
    // 0: a tall topper, a touch too tall, knocked sideways; the classic hooked pole.
    hat(0, -0.16, -0.05, () => {
      brim(0.085);
      b.lathe([[0.05, 0.0], [0.054, 0.13, 0.006], [0.062, 0.27, 0.016]], { at: at(top + 0.008), sz: 0.9 });
    });
    // 1: a crooked stovepipe in three zig-zag sections.
    hat(1, 0.12, -0.03, () => {
      brim(0.075);
      b.lathe([[0.046, 0.0], [0.05, 0.12, -0.01], [0.046, 0.22, 0.016], [0.05, 0.34, -0.006]], { at: at(top + 0.008), sz: 0.9 });
    });
    // 2: a beaver hat that flares to the crown, with a curled brim.
    hat(2, -0.08, 0.04, () => {
      b.lathe([[0.1, top + 0.016], [0.08, top], [0.06, top + 0.01]], { sz: 0.85, caps: [false, true] });
      b.lathe([[0.04, 0.0], [0.05, 0.1], [0.078, 0.21, 0.01]], { at: at(top + 0.008), sz: 0.9 });
    });
    // The poles, held in the right hand, rising well above the hat.
    const foot: V3 = [-0.14, 0.18, 0.04];
    const pole = (option: number, draw: () => void): void => b.with({ bone: BONE.pole, slot: SLOT.hat, option, tone: TONE.dark }, draw);
    pole(0, () => {
      const mid: V3 = [-0.155, 0.95, 0.07];
      const tip: V3 = [-0.14, 1.36, 0.1];
      b.limb(foot, mid, 0.012, 0.011);
      b.limb(mid, tip, 0.011, 0.009);
      // The hook: out and over, then a short drop.
      b.limb(tip, [-0.29, 1.4, 0.12], 0.009, 0.008);
      b.limb([-0.29, 1.4, 0.12], [-0.31, 1.355, 0.12], 0.008, 0.006);
      hooks.push(-0.31, 1.35, 0.12);
    });
    pole(1, () => {
      // A shepherd's staff, crooked twice, with the lantern caged on top.
      const mid: V3 = [-0.12, 0.92, 0.05];
      const tip: V3 = [-0.16, 1.32, 0.08];
      b.limb(foot, mid, 0.013, 0.012);
      b.limb(mid, tip, 0.012, 0.01);
      for (const s of [-1, 1]) b.limb(tip, [-0.16 + s * 0.04, 1.42, 0.08], 0.006, 0.006);
      hooks.push(-0.16, 1.43, 0.08);
    });
    pole(2, () => {
      // A gibbet: straight up, a crossbar out, a brace.
      const tip: V3 = [-0.15, 1.3, 0.06];
      b.limb(foot, tip, 0.012, 0.01);
      b.limb([-0.15, 1.28, 0.06], [-0.34, 1.3, 0.06], 0.008, 0.008);
      b.limb([-0.15, 1.15, 0.06], [-0.27, 1.29, 0.06], 0.006, 0.006);
      hooks.push(-0.33, 1.29, 0.06);
    });
  } else {
    hat(0, 0.1, 0.02, () => {
      brim(0.072);
      b.lathe([[0.05, 0.0], [0.05, 0.035], [0.03, 0.06], [0, 0.066]], { at: at(top + 0.006), sz: 0.92, caps: [false, false] });
    });
    hat(1, -0.06, 0.12, () => {
      // A flat cap: a slumped crown pulled forward, a short peak.
      b.lathe([[0.05, 0.0], [0.062, 0.02, 0, 0.012], [0, 0.03, 0, 0.012]], { at: at(top), sz: 0.95, caps: [false, false] });
      b.card([-0.04, top + 0.006, 0.075], [0.04, top + 0.006, 0.075], [0.035, top - 0.004, 0.115], [-0.035, top - 0.004, 0.115]);
    });
    hat(2, 0.05, -0.02, () => {
      // Deerstalker: a round crown with a peak front and back.
      b.lathe([[0.052, 0.0], [0.05, 0.035], [0, 0.058]], { at: at(top), sz: 0.95, caps: [false, false] });
      b.card([-0.035, top + 0.01, 0.075], [0.035, top + 0.01, 0.075], [0.025, top - 0.006, 0.112], [-0.025, top - 0.006, 0.112]);
      b.card([0.035, top + 0.01, -0.02], [-0.035, top + 0.01, -0.02], [-0.025, top - 0.006, -0.057], [0.025, top - 0.006, -0.057]);
    });
    hat(3, 0.0, 0.06, () => {
      // A constable's helmet: tall, domed, with a small knob.
      b.lathe([[0.062, -0.025], [0.06, 0.05], [0.04, 0.12], [0.012, 0.15], [0, 0.155]], { at: at(top), sz: 0.95, caps: [true, false] });
    });
    hat(4, -0.04, 0.0, () => {
      // A postman's peaked cap: a short drum, sloping to the front, with a peak.
      b.lathe([[0.05, 0.0], [0.054, 0.05, 0, -0.008]], { at: at(top), sz: 0.95, caps: [false, true] });
      b.card([-0.035, top + 0.008, 0.07], [0.035, top + 0.008, 0.07], [0.03, top - 0.006, 0.1], [-0.03, top - 0.006, 0.1]);
    });
    hat(5, 0.2, -0.04, () => {
      // A low topper, crooked: the cabman's hat, a little too tall for him.
      brim(0.07);
      b.lathe([[0.045, 0.0], [0.052, 0.09, -0.008], [0.056, 0.15, 0.006]], { at: at(top + 0.008), sz: 0.9 });
    });
  }
  return new Float32Array(hooks);
}

/** What the free (left) hand holds or the coat carries: slot 2. */
function hands(b: Builder, kind: Kind): void {
  const hand: V3 = [0.132, J.handR[1] - 0.02, 0.04];
  const opt = (option: number, bone: Bone, draw: () => void): void => b.with({ slot: SLOT.hand, option, bone }, draw);
  const cane = (): void => {
    b.limb([hand[0] + 0.005, hand[1] + 0.03, hand[2] + 0.02], [hand[0] + 0.03, 0.0, hand[2] + 0.07], 0.007, 0.006);
    b.limb([hand[0] + 0.005, hand[1] + 0.03, hand[2] + 0.02], [hand[0] + 0.005, hand[1] + 0.04, hand[2] - 0.03], 0.008, 0.008);
  };
  if (kind === "lead") {
    opt(1, BONE.armL, () => b.with({ tone: TONE.dark }, cane));
    return;
  }
  opt(1, BONE.armL, () => {
    // A furled umbrella: a long thin spike with a crook.
    b.limb([hand[0], hand[1] + 0.05, hand[2]], [hand[0] + 0.03, 0.01, hand[2] + 0.08], 0.016, 0.003);
    b.limb([hand[0], hand[1] + 0.05, hand[2]], [hand[0], hand[1] + 0.07, hand[2] - 0.03], 0.006, 0.006);
  });
  opt(2, BONE.armL, () => b.with({ tone: TONE.dark }, cane));
  opt(3, BONE.body, () =>
    // A newspaper tucked under the arm: a pale folded card.
    b.with({ tone: TONE.skin }, () => b.card([0.1, 0.6, 0.06], [0.1, 0.6, -0.07], [0.105, 0.52, -0.08], [0.105, 0.52, 0.05])),
  );
  opt(4, BONE.armL, () =>
    // A letter, held out: a courier's hand-off, or a worker's report going back to its lead.
    b.with({ tone: TONE.skin * 1.4 }, () => b.card([hand[0] - 0.04, hand[1] - 0.005, hand[2] + 0.01], [hand[0] + 0.04, hand[1] - 0.005, hand[2] + 0.01], [hand[0] + 0.04, hand[1] - 0.06, hand[2] + 0.02], [hand[0] - 0.04, hand[1] - 0.06, hand[2] + 0.02])),
  );
  opt(5, BONE.body, () => {
    // An open umbrella held up over the hat (for snow): a shallow canopy.
    b.limb([0.09, 0.55, 0.06], [0.04, 1.12, 0.03], 0.006, 0.006, { sides: 3 });
    b.lathe([[0.23, 1.08, 0.04, 0.03], [0.0, 1.17, 0.04, 0.03]], { sides: 5, caps: [false, false] });
    b.lathe([[0.0, 1.075, 0.04, 0.03], [0.23, 1.08, 0.04, 0.03]], { sides: 5, caps: [false, false] });
  });
}

/** Scarves, collars and the satchel: slot 3 (workers only). */
function necks(b: Builder): void {
  b.with({ slot: SLOT.neck, option: 1, tone: TONE.trim }, () => {
    b.lathe([[0.058, J.neck - 0.035, 0.012, 0.022], [0.054, J.neck + 0.005, 0.012, 0.026]], { caps: [false, false], sz: 0.85 });
    // A long end, blown back.
    b.with({ bone: BONE.skirt }, () => b.limb([0.03, J.neck - 0.02, -0.02], [0.07, J.neck - 0.2, -0.12], 0.018, 0.014, { flat: 0.3, turn: 0 }));
  });
  b.with({ slot: SLOT.neck, option: 2 }, () => b.lathe([[0.05, J.neck - 0.02, 0.012, 0.02], [0.078, J.neck + 0.05, 0.012, 0.012]], { caps: [false, false], sz: 0.85 }));
  b.with({ slot: SLOT.neck, option: 3 }, () => {
    // A satchel on a strap across the chest, riding on the left hip: postmen and couriers.
    b.limb([0.105, 0.5, 0.0], [0.105, 0.42, 0.0], 0.045, 0.05, { caps: true, flat: 0.45, turn: 0 });
    b.with({ tone: TONE.trim }, () => b.limb([-0.08, J.shoulder, 0.07], [0.1, 0.5, 0.06], 0.006, 0.006, { sides: 3 }));
  });
}

/**
 * The lantern, modelled hanging from its ring at the origin (the shader
 * moves it to the hand or the hook and keeps it plumb). A lead's is larger.
 */
function lantern(b: Builder, kind: Kind): void {
  const k = kind === "lead" ? 1.45 : 1;
  const s = (v: number): number => v * k;
  b.with({ bone: BONE.lantern, tone: TONE.dark }, () => {
    b.limb([0, 0, 0], [0, s(-0.02), 0], s(0.008), s(0.008), { sides: 3 });
    b.lathe([[0, s(-0.012)], [s(0.034), s(-0.04)]], { sides: 4, caps: [false, true], turn: Math.PI / 4 });
    b.with({ tone: TONE.glass }, () => b.lathe([[s(0.026), s(-0.04)], [s(0.022), s(-0.098)]], { sides: 4, caps: [false, true], turn: Math.PI / 4 }));
  });
}

export interface FigureKit {
  geometry: BufferGeometry;
  /** Lantern hooks per hat option (x, y, z triples) for a lead; empty for a worker. */
  hooks: Float32Array;
  /** Triangles per figure, every option included (what the GPU is sent). */
  triangles: number;
  /** Triangles per option, per slot: what each option adds. */
  optionTriangles: number[][];
}

/**
 * Builds the kit for a kind at a detail level. `hat` builds the kit for one
 * hat option only (the layer draws one instanced mesh per kind and hat, so a
 * figure is sent only its own hat and pole); null keeps every hat. The low
 * tier drops what is carried and worn at the neck, all but the letter.
 */
export function buildKit(kind: Kind, detail: Detail = "full", hat: number | null = null): FigureKit {
  const b = new Builder(detail);
  b.onlyHat = hat;
  if (detail === "low") b.dropSlots = [SLOT.hand, SLOT.neck];
  body(b, kind);
  coats(b, kind);
  const hooks = hats(b, kind);
  hands(b, kind);
  if (kind === "worker") necks(b);
  lantern(b, kind);
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(b.pos), 3));
  g.setAttribute("meta", new BufferAttribute(new Float32Array(b.meta), 4));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const names = OPTIONS[kind];
  const optionTriangles = [names.hat, names.coat, names.hand, names.neck].map((list) => list.map(() => 0));
  for (let i = 0; i < b.meta.length; i += 12) {
    const slot = b.meta[i + 1] ?? -1;
    const option = b.meta[i + 2] ?? 0;
    const row = optionTriangles[slot];
    if (row && row[option] !== undefined) row[option] += 1;
  }
  return { geometry: g, hooks, triangles: b.pos.length / 9, optionTriangles };
}
