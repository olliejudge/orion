// What a figure is doing, and the pose that shows it. Pure functions of a
// figure and the time: the layer turns each pose into twelve numbers per
// instance and the vertex shader bends the kit with them (material.ts).
//
// Motion is stepped on twos, like stop-motion: the clock a pose reads is
// floored to 12 poses a second, and a walk has eight poses a stride. Poses
// are drawn to read as silhouettes from far away: every action changes the
// outline (an arm up, a bow, a slump), not just a limb in front of the body.

import type { Figure } from "../../sim/crowd";
import { hash } from "../../rand";
import type { Kind } from "./kit";

/** What a figure is doing: one per animation. */
export type Action =
  | "walk"
  | "idle"
  | "work"
  /** Waiting on the owner: stops and lifts its lantern (a lead) or waves (a worker), amber. */
  | "owner"
  /** Waiting on something else: hands behind the back, a slow foot tap; no amber. */
  | "wait"
  | "stuck"
  | "finished"
  /** A worker walking back to its lead with its report: a letter held out. */
  | "report"
  /** A hand-off courier: brisk, a letter held up. */
  | "courier"
  /** A figure that has just arrived with a report or a hand-off: arm out, a bow. */
  | "handover";

/** The activity verbs the feed sends for a working agent. */
export type Activity = "reading" | "editing" | "running" | "testing" | "reviewing" | "talking" | "thinking";

/** The pose: angles in radians, offsets in figure units (1 = a figure's height). */
export interface Pose {
  legL: number;
  legR: number;
  /** Arm pitch: negative raises the arm forward and up (-π is straight up). */
  armL: number;
  armR: number;
  /** Arm roll: positive raises the arm out to the side. */
  armLOut: number;
  armROut: number;
  /** Upper body pitch about the hips: positive leans forward. */
  lean: number;
  head: number;
  bob: number;
  skirt: number;
  /** Upper body roll: the crook, a sideways list. */
  list: number;
  headTurn: number;
}

export const REST: Pose = { legL: 0, legR: 0, armL: 0, armR: 0, armLOut: 0.06, armROut: 0.06, lean: 0.05, head: 0, bob: 0, skirt: 0, list: 0, headTurn: 0 };

/** Pose clock steps a second ("on twos" at 24 fps). */
export const STEPS = 12;
const stepped = (t: number): number => Math.floor(t * STEPS) / STEPS;

/** Picks the action from what the crowd says about a figure. */
export function actionOf(f: Figure): Action {
  if (f.courier) return f.mode === "walk" ? "courier" : "handover";
  const key = f.display.key;
  if (key === "stuck" || f.agent.stuck === true) return "stuck";
  if (key === "owner") return f.mode === "walk" && f.lift < 0.05 ? "walk" : "owner";
  if (f.mode === "walk") return f.goingHome && !f.isBot && key !== "offline" ? "report" : "walk";
  if (key === "waiting") return "wait";
  if (key === "working") return "work";
  if (key === "finished") return "finished";
  return "idle";
}

/** Per-figure constants so a crowd never moves in step. */
export function quirk(id: string): { phase: number; rate: number; list: number } {
  const h = hash(id);
  return { phase: (h % 997) / 997 * 6.283, rate: 0.85 + ((h >>> 10) % 100) / 330, list: (((h >>> 17) % 100) / 100 - 0.5) * 0.12 };
}

/**
 * The pose for an action at time `t` (seconds). `stride` is the crowd's
 * walked time; `lift` the owner-wave amount (f.lift); `activity` shapes the
 * working pose.
 */
export function poseFor(action: Action, kind: Kind, t: number, o: { stride?: number; lift?: number; activity?: string | null; id?: string } = {}): Pose {
  const p = basePose(action, kind, t, o);
  // A worker holds its lantern out from the coat, so the light falls beside the figure, not on it.
  if (kind === "worker" && action !== "owner" && action !== "stuck") p.armROut += 0.22;
  return p;
}

function basePose(action: Action, kind: Kind, t: number, o: { stride?: number; lift?: number; activity?: string | null; id?: string }): Pose {
  const q = quirk(o.id ?? "");
  const p: Pose = { ...REST, list: q.list };
  const ts = stepped(t * q.rate) + q.phase;
  const lead = kind === "lead";
  // A lead carries its pole upright in the right hand: the arm stays forward and the pole plumb.
  const poleArm = (pitch: number): void => {
    if (lead) {
      p.armR = pitch;
      p.armROut = 0.0;
    }
  };
  switch (action) {
    case "walk":
    case "report":
    case "courier": {
      // Eight poses a stride; a long stilt stride with a bob on the passing pose.
      const brisk = action === "courier" ? 1.25 : 1;
      const ph = Math.floor(((o.stride ?? t) * 5 * brisk) / (Math.PI / 4)) * (Math.PI / 4);
      const s = Math.sin(ph);
      p.legL = s * 0.55;
      p.legR = -s * 0.55;
      p.armL = -s * 0.45;
      p.armR = lead ? -0.35 + s * 0.08 : s * 0.4;
      p.bob = Math.abs(Math.cos(ph)) * 0.018;
      p.skirt = 0.18 + Math.abs(s) * 0.15;
      p.lean = action === "courier" ? 0.2 : 0.1;
      p.head = -0.05;
      if (action === "report" || action === "courier") {
        // The letter held out in front, high enough to read over the coat.
        p.armL = -1.25 + s * 0.05;
        p.armLOut = 0.1;
      }
      return p;
    }
    case "idle": {
      // Weight on one leg, a slow look round; the lantern lowered.
      p.lean = 0.02;
      p.list = q.list + 0.04;
      p.legL = 0.05;
      p.legR = -0.08;
      p.headTurn = Math.sin(stepped(t * 0.35) + q.phase) * 0.6;
      p.bob = Math.sin(ts * 0.8) * 0.003;
      poleArm(-0.3);
      return p;
    }
    case "wait": {
      // Hands behind the back, a slow tap of one foot.
      p.armL = 0.45;
      p.armR = lead ? -0.3 : 0.45;
      p.armLOut = -0.12;
      p.armROut = lead ? 0 : -0.12;
      p.lean = -0.02;
      p.legR = Math.max(0, Math.sin(ts * 3)) * -0.12;
      p.head = 0.05;
      p.headTurn = Math.sin(stepped(t * 0.25) + q.phase) * 0.4;
      if (lead) p.armR = -0.3;
      return p;
    }
    case "owner": {
      // Waiting on the owner: a lead lifts its pole and lantern high and
      // sways it; a worker raises its free arm and waves, lantern held up.
      const l = Math.max(0, Math.min(1, o.lift ?? 1));
      const wave = Math.sin(ts * 7);
      p.lean = 0.05 - 0.15 * l;
      p.head = -0.35 * l;
      if (lead) {
        p.armR = -0.35 - 1.7 * l;
        p.armROut = 0.25 * l + wave * 0.12 * l;
        p.armL = -0.2 * l;
        p.armLOut = 0.5 * l;
      } else {
        p.armR = -1.9 * l;
        p.armROut = 0.15 * l;
        p.armL = -0.4 * l;
        p.armLOut = 0.06 + 2.3 * l + wave * 0.35 * l;
      }
      p.bob = Math.max(0, wave) * 0.008 * l;
      return p;
    }
    case "stuck": {
      // A slump: head down, shoulders forward, arms hanging, one knee gone. Still.
      p.lean = lead ? 0.2 : 0.36;
      p.head = lead ? 0.3 : 0.55;
      p.list = q.list * 2 + 0.1;
      p.armL = 0.15;
      p.armR = lead ? 0.1 : 0.15;
      p.armLOut = 0.0;
      p.armROut = 0.0;
      p.legL = -0.12;
      p.legR = 0.08;
      p.bob = -0.025;
      p.skirt = -0.05;
      return p;
    }
    case "finished": {
      // Upright, hands folded behind, a small satisfied tilt of the head.
      p.lean = -0.04;
      p.armL = 0.35;
      p.armR = lead ? -0.25 : 0.35;
      p.armLOut = -0.08;
      p.head = -0.12;
      p.list = q.list * 0.5;
      return p;
    }
    case "handover": {
      // Arm out with the letter, a short bow.
      const k = 0.5 + 0.5 * Math.sin(ts * 2.2);
      p.armL = -1.45;
      p.armLOut = 0.05;
      p.lean = 0.12 + 0.2 * k;
      p.head = 0.15 + 0.15 * k;
      poleArm(-0.3);
      return p;
    }
    case "work":
      return workPose(p, kind, ts, o.activity ?? null);
  }
}

/** The working pose, shaped by the activity verb where it reads at a distance. */
function workPose(p: Pose, kind: Kind, ts: number, activity: string | null): Pose {
  const lead = kind === "lead";
  const beat = Math.sin(ts * 6);
  const tap = Math.max(0, beat);
  p.lean = 0.25;
  p.head = 0.25;
  switch (activity as Activity | null) {
    case "reading":
      // Head bowed over a page held in both hands; a page turned now and then.
      p.armL = -0.9;
      p.armLOut = -0.25;
      p.armR = lead ? -0.6 : -0.9;
      p.armROut = lead ? 0 : -0.25;
      p.head = 0.45;
      p.headTurn = Math.sin(ts * 0.9) * 0.15;
      return p;
    case "editing":
      // Hammering: the free arm chops, the whole body follows.
      p.armL = -1.5 + tap * 1.1;
      p.lean = 0.3 + tap * 0.08;
      p.bob = -tap * 0.006;
      p.armR = lead ? -0.4 : -0.2;
      return p;
    case "testing":
      // Rapping on the work with the pole or the lantern, then stepping back to look.
      p.armR = (lead ? -0.9 : -0.7) + tap * 0.5;
      p.armL = 0.2;
      p.lean = 0.3 - Math.max(0, Math.sin(ts * 0.8)) * 0.25;
      return p;
    case "reviewing":
      // Leaning back, the lantern held up to the work, head tilted.
      p.armR = lead ? -1.2 : -1.5;
      p.armROut = 0.1;
      p.lean = -0.08;
      p.head = -0.2;
      p.headTurn = 0.3 + Math.sin(ts * 0.7) * 0.2;
      p.armL = 0.4;
      return p;
    case "talking":
      // Gesturing with the free hand, turning to an unseen listener.
      p.armL = -0.7 + beat * 0.35;
      p.armLOut = 0.45 + beat * 0.2;
      p.lean = 0.08;
      p.head = -0.05;
      p.headTurn = 0.5;
      p.armR = lead ? -0.35 : 0;
      return p;
    case "thinking":
      // Hands behind the back, looking up, a slow sway: the figure stops to think.
      p.armL = 0.5;
      p.armLOut = -0.14;
      p.armR = lead ? -0.3 : 0.5;
      p.armROut = lead ? 0 : -0.14;
      p.lean = -0.06;
      p.head = -0.35;
      p.headTurn = Math.sin(ts * 0.4) * 0.35;
      p.list += Math.sin(ts * 0.6) * 0.06;
      return p;
    default:
      // Running, or no verb: small busy work at the building, both hands at it.
      p.armL = -0.95 + tap * 0.35;
      p.armR = lead ? -0.5 : -0.95 + Math.max(0, -beat) * 0.35;
      p.armROut = lead ? 0 : -0.1;
      p.armLOut = -0.1;
      p.bob = -tap * 0.004;
      return p;
  }
}

/** Eases one pose toward another (a fraction `k` of the way). */
export function blendPose(from: Pose, to: Pose, k: number, out: Pose = { ...REST }): Pose {
  for (const key of Object.keys(REST) as (keyof Pose)[]) out[key] = from[key] + (to[key] - from[key]) * k;
  return out;
}

/** The twelve numbers the shader reads, in attribute order (pose0, pose1, pose2). */
export function packPose(p: Pose, out: Float32Array | number[], at = 0): void {
  out[at] = p.legL;
  out[at + 1] = p.legR;
  out[at + 2] = p.armL;
  out[at + 3] = p.armR;
  out[at + 4] = p.armLOut;
  out[at + 5] = p.armROut;
  out[at + 6] = p.lean;
  out[at + 7] = p.head;
  out[at + 8] = p.bob;
  out[at + 9] = p.skirt;
  out[at + 10] = p.list;
  out[at + 11] = p.headTurn;
}
