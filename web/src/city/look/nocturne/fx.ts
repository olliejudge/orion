// Short-lived lights for events: sparks, bursts over a landmark, a paper
// lantern that lifts and hovers, an ember that falls. Integrated on the CPU
// (a few hundred at most) and drawn as glow points.

import { Color } from "three";
import { Glows } from "./sprites";

export interface Spark {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  gravity?: number;
  drag?: number;
  /** Stops rising this high above where it started. */
  hoverAt?: number;
  color: Color;
  life: number;
  size: number;
}

interface Live extends Required<Omit<Spark, "hoverAt">> {
  age: number;
  y0: number;
  hoverAt: number;
}

export class Sparks {
  readonly glows: Glows;
  readonly #live: Live[] = [];
  readonly #cap: number;
  readonly #c = new Color();

  constructor(capacity: number) {
    this.#cap = capacity;
    this.glows = new Glows(capacity, true);
  }

  emit(s: Spark): void {
    if (this.#live.length >= this.#cap) this.#live.shift();
    this.#live.push({ vx: 0, vy: 0, vz: 0, gravity: 0, drag: 0, ...s, hoverAt: s.hoverAt ?? Infinity, age: 0, y0: s.y });
  }

  update(dt: number, t: number, pxScale: number): void {
    let n = 0;
    for (let i = this.#live.length - 1; i >= 0; i--) {
      const p = this.#live[i] as Live;
      p.age += dt;
      if (p.age >= p.life) {
        this.#live.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      const k = Math.max(0, 1 - p.drag * dt);
      p.vx *= k;
      p.vy *= k;
      p.vz *= k;
      p.x += p.vx * dt;
      p.y = Math.min(p.y + p.vy * dt, p.y0 + p.hoverAt + Math.sin(t * 1.3 + i) * 0.15);
      p.z += p.vz * dt;
    }
    for (const p of this.#live) {
      const fade = Math.min(1, p.age * 6) * (1 - p.age / p.life);
      this.glows.set(n++, p.x, p.y, p.z, this.#c.copy(p.color).multiplyScalar(fade), p.size, 0.2);
    }
    this.glows.commit(n);
    this.glows.update(t, pxScale);
  }
}
