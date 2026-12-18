// One material treatment for everything (art direction, recommendation 2):
// flat-shaded, rough, colour from vertices or instances. PBR on a GPU, Lambert
// on software WebGL.

import { MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, type Material } from "three";
import type { Tier } from "../view/tier";

export interface Materials {
  /** Vertex-coloured solids (landmarks, bridges, boats). */
  solid: Material;
  /** Instance-coloured solids (houses, figures). */
  instanced: Material;
  /** Unlit, vertex-coloured: windows, lanterns, clock faces. */
  lit: Material;
  /** Unlit, instance-coloured. */
  litInstanced: Material;
  surface(color: number, roughness?: number): Material;
}

export function makeMaterials(tier: Tier): Materials {
  const pbr = tier !== "low";
  const solid = (vertexColors: boolean, color = 0xffffff, roughness = 0.88): Material =>
    pbr ? new MeshStandardMaterial({ color, vertexColors, roughness, metalness: 0.02, flatShading: true }) : new MeshLambertMaterial({ color, vertexColors, flatShading: true });
  return {
    solid: solid(true),
    instanced: solid(false),
    lit: new MeshBasicMaterial({ vertexColors: true }),
    litInstanced: new MeshBasicMaterial(),
    surface: (color, roughness) => solid(false, color, roughness),
  };
}
