// Who wears what. A lead's hat (and the pole that goes with it) hints at its
// agent type; everything else is chosen by seed, from the figure's own id and
// its project, so the same agent always dresses the same and no two
// neighbourhoods look cloned. London street dress, kept to silhouettes: the
// hat is the main tell, then the coat's outline, then what the hand carries.

import type { Figure } from "../../sim/crowd";
import { hash } from "../../rand";
import { LETTER_OPTION, OPTIONS, type Kind } from "./kit";

export interface Dress {
  kind: Kind;
  /** Option per slot: hat, coat, hand, neck. */
  opts: [number, number, number, number];
  /** Size against FIGURE_HEIGHT: leads tower over workers; couriers are smaller still. */
  scale: number;
}

/** The worker hand option that is a letter. */
export const LETTER = LETTER_OPTION;
/** The worker neck option that is a satchel. */
export const SATCHEL = 3;

/** Agent types with a fixed hat; any other type takes one by hash. */
const TYPE_HAT: Record<string, number> = { claude: 0, codex: 1 };

/** The lead's hat option for an agent type (0..2). */
export function leadHat(agentType: string | undefined, bot: string): number {
  const t = (agentType ?? "").toLowerCase();
  if (t in TYPE_HAT) return TYPE_HAT[t] as number;
  return hash(t || bot) % OPTIONS.lead.hat.length;
}

/** Weighted pick: `weights` need not sum to 1. */
function weighted(u: number, weights: readonly number[]): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = u * total;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i] ?? 0;
    if (x < 0) return i;
  }
  return weights.length - 1;
}

const unit = (h: number, shift: number): number => ((h >>> shift) % 1000) / 1000;

/**
 * Worker hats: bowlers and flat caps are common, the deerstalker and the
 * cabman's topper less so; the constable is rare and the postman's cap is
 * kept for couriers. A neighbourhood leans to one or two hats of its own.
 */
const WORKER_HATS = [3, 3, 1.2, 0.35, 0.25, 1.2];

/** What a figure wears. `snow` opens the umbrellas. */
export function dressOf(f: Pick<Figure, "id" | "isBot" | "courier" | "agent"> & { goingHome?: boolean; mode?: string }, snow = false): Dress {
  const a = f.agent;
  if (f.courier) return { kind: "worker", opts: [4, 0, LETTER, SATCHEL], scale: 0.82 };
  const h = hash(f.id);
  if (f.isBot) {
    const agentType = (a as { agentType?: string }).agentType;
    return { kind: "lead", opts: [leadHat(agentType, a.bot), h % 3, unit(h, 7) < 0.35 ? 1 : 0, 0], scale: 1.14 };
  }
  // The project's own lean: its favourite hat gets three times the weight.
  const ph = hash(a.projectId ?? a.bot);
  const weights = WORKER_HATS.map((w, i) => (i === ph % WORKER_HATS.length ? w * 3 : w));
  const hat = weighted(unit(h, 3), weights);
  const coat = weighted(unit(h, 11), [1, 1.4, 0.8]);
  let hand = weighted(unit(h ^ ph, 5), [2.2, 1.4, 0.7, 0.6]);
  if (snow && hand === 1) hand = 5;
  const reporting = f.goingHome === true && f.mode === "walk" && a.state !== "offline";
  if (reporting) hand = LETTER;
  // Postmen's caps come with a satchel; anyone else may carry one.
  const neck = hat === 4 ? SATCHEL : weighted(unit(h, 17), [2, 1.2, 0.8, 0.4]);
  return { kind: "worker", opts: [hat, coat, hand, neck], scale: 0.92 };
}
