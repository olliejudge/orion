// Keeps Pixi from drawing frames on its own. The renderers run their own
// ticker only while something moves (see MapRenderer#frame), but Pixi also
// keeps two tickers of its own going for as long as a page is open: its
// pointer event system's, and Ticker.system, which drives the renderer's
// scheduled housekeeping (texture and renderable garbage collection). Either
// would wake the page every frame, so a still map would never go idle.
import { Ticker, type Application } from "pixi.js";

/** How often Pixi's scheduled housekeeping runs instead: its own tasks run every 30 s or so. */
export const HOUSEKEEPING_MS = 5_000;

let housekeeping: ReturnType<typeof setInterval> | null = null;

/** Quiets `app` (see above). Safe to call for every app: Ticker.system is shared. */
export function quietPixi(app: Application): void {
  // The map reads the pointer itself (see navigate.ts), so Pixi's event system is not needed.
  app.renderer.events.setTargetElement(null as unknown as HTMLElement);
  app.canvas.style.touchAction = "none"; // Pixi had set it, and pinch and drag still need it
  if (housekeeping !== null) return;
  const system = Ticker.system;
  system.autoStart = false;
  system.stop();
  housekeeping = setInterval(() => {
    if (!document.hidden) system.update();
  }, HOUSEKEEPING_MS);
}
