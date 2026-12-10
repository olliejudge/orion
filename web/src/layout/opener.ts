// Summary mode: which collapsed folders to ask the server to open. The server
// sends big projects with most folders collapsed (RepoState.stubs); the map
// opens one once it is big enough on screen for its contents to show, or
// once someone heads into it (a click, a link, an Activity row).
import type { RepoState } from "../store";
import type { FreeArea } from "./frame";
import type { Circle } from "./pack";

/**
 * A collapsed folder is opened once its circle's radius (a box's half short
 * side) reaches this many screen px: about where its files would start to
 * show as more than specks.
 */
export const OPEN_PX = 32;

/**
 * The collapsed folders in `layout` to open: those whose on-screen radius
 * (r × scale) reaches OPEN_PX and that overlap `visible` (layout px; null
 * means everything is in view), plus any that hold, or are, one of `focus`.
 * Paths in `skip` (already asked for) are left out. Shallowest first, so a
 * batch never names a folder before the one holding it.
 */
export function foldersToOpen(
  state: RepoState,
  layout: ReadonlyMap<string, Circle>,
  scale: number,
  visible: FreeArea | null,
  focus: readonly string[],
  skip: ReadonlySet<string>,
): string[] {
  if (state.stubs.size === 0) return [];
  const out = new Set<string>();
  for (const path of focus) {
    for (let p = path; p !== ""; p = p.slice(0, Math.max(0, p.lastIndexOf("/")))) {
      if (state.stubs.has(p) && !skip.has(p)) out.add(p);
    }
  }
  for (const path of state.stubs.keys()) {
    if (skip.has(path) || out.has(path)) continue;
    const c = layout.get(path);
    if (!c || c.hidden || c.r * scale < OPEN_PX) continue;
    if (visible && !overlaps(c, visible)) continue;
    out.add(path);
  }
  return [...out].sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0));
}

function overlaps(c: Circle, v: FreeArea): boolean {
  const b = c.box ?? { x0: c.x - c.r, y0: c.y - c.r, x1: c.x + c.r, y1: c.y + c.r };
  return b.x1 >= v.x0 && b.x0 <= v.x1 && b.y1 >= v.y0 && b.y0 <= v.y1;
}

function depth(path: string): number {
  let n = 0;
  for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) n++;
  return n;
}

/** Whether reaching `goal` on the map still waits on a collapsed folder: the nearest shown node on its way is one. */
export function behindStub(state: RepoState, goal: string, layout: ReadonlyMap<string, Circle>): boolean {
  for (let p = goal; p !== ""; p = p.slice(0, Math.max(0, p.lastIndexOf("/")))) {
    if (layout.has(p)) return p !== goal && state.stubs.has(p);
  }
  return false;
}
