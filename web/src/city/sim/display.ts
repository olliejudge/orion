// What a figure shows about its agent, in one place: the status colour, the
// gesture, and the words for the status line. The look reads it from
// `Figure.display`; the UI reads the same words, so the two never disagree.

import type { CityAgent } from "../feed/types";

/**
 * Display states, most urgent first. "owner": waiting on the owner (amber,
 * waves); "stuck": red, stands still; "waiting": on something else (CI, a
 * review, another bot); "courier": a hand-off walking between two bots.
 */
export type DisplayKey = "owner" | "stuck" | "waiting" | "working" | "finished" | "idle" | "offline" | "courier";

/** The status colours: the only two the city uses for state. */
export const TONES = {
  /** Waiting on the owner. */
  amber: "#ffb04a",
  /** Stuck. */
  red: "#ff3b3b",
} as const;

export type Tone = keyof typeof TONES;

export interface Display {
  key: DisplayKey;
  /** The status colour the figure carries besides its lantern, or null for none. */
  tone: Tone | null;
  /** The status colour as hex, when `tone` is set. */
  colour: string | null;
  /** The state in a few words: "working", "waiting on you", "stuck". */
  label: string;
  /** What it is doing (the activity verb), or why it is stuck or waiting; null when nothing to add. */
  verb: string | null;
  /** "wave": it stops and waves (lifts its lantern) until answered. */
  gesture: "wave" | null;
}

const WAIT_LABEL: Record<string, string> = {
  ci: "waiting on CI",
  review: "waiting on a review",
  bot: "waiting on another bot",
  deploy: "waiting on a deploy",
  paused: "paused",
  other: "waiting",
};

const STUCK_VERB: Record<string, string> = {
  failed: "failed to start",
  stopped: "stopped before reporting back",
  "usage-limit": "held by a usage limit",
  error: "its last turn ended in an error",
};

export function displayOf(a: CityAgent): Display {
  const d = (key: DisplayKey, label: string, verb: string | null = null, tone: Tone | null = null, gesture: "wave" | null = null): Display => ({
    key,
    tone,
    colour: tone ? TONES[tone] : null,
    label,
    verb,
    gesture,
  });
  switch (a.state) {
    case "offline":
      return d("offline", "away", "its machine is offline");
    case "stuck":
      return d("stuck", "stuck", a.stuckCode ? (STUCK_VERB[a.stuckCode] ?? null) : null, "red");
    case "waiting":
      if (a.needsOwner) return d("owner", "waiting on you", null, "amber", "wave");
      return d("waiting", WAIT_LABEL[a.waitCode ?? "other"] ?? "waiting");
    case "working":
      return d("working", "working", a.activity ?? null);
    case "finished":
      return d("finished", "finished");
    default:
      return d("idle", "idle");
  }
}

/** The display of a hand-off courier. */
export const COURIER: Display = { key: "courier", tone: null, colour: null, label: "carrying a hand-off", verb: null, gesture: null };

/** One quiet line: name, state, verb. */
export function statusLine(name: string, d: Display): string {
  return [name, d.label, d.verb].filter(Boolean).join(" · ");
}
