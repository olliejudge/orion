// A small builder that merges primitives into one mesh with vertex colours:
// one draw call for a whole landmark's solid parts and one for its lit parts.

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type Material,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface Place {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  /** Lit (emissive) instead of solid. */
  lit?: boolean;
}

export interface KitMaterials {
  /** Vertex-coloured, lit by the scene. */
  solid: Material;
  /** Vertex-coloured, unlit, for glowing parts (colours above 1 bloom). */
  lit: Material;
}

const tmpM = new Matrix4();
const tmpQ = new Quaternion();
const tmpE = new Euler();
const tmpV = new Vector3();
const ONE = new Vector3(1, 1, 1);

export class Kit {
  #solid: BufferGeometry[] = [];
  #lit: BufferGeometry[] = [];

  add(g: BufferGeometry, color: number | Color, p: Place = {}): this {
    const geo = g.index ? g.toNonIndexed() : g;
    geo.deleteAttribute("uv");
    if (!geo.getAttribute("normal")) geo.computeVertexNormals();
    tmpE.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0);
    tmpM.compose(tmpV.set(p.x ?? 0, p.y ?? 0, p.z ?? 0), tmpQ.setFromEuler(tmpE), ONE);
    geo.applyMatrix4(tmpM);
    const c = color instanceof Color ? color : new Color(color);
    const n = geo.getAttribute("position").count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    geo.setAttribute("color", new BufferAttribute(col, 3));
    (p.lit ? this.#lit : this.#solid).push(geo);
    return this;
  }

  /** A box standing on y (its base at p.y). */
  box(w: number, h: number, d: number, color: number | Color, p: Place = {}): this {
    return this.add(new BoxGeometry(w, h, d).translate(0, h / 2, 0), color, p);
  }

  cyl(rTop: number, rBottom: number, h: number, color: number | Color, p: Place = {}, segments = 10): this {
    return this.add(new CylinderGeometry(rTop, rBottom, h, segments).translate(0, h / 2, 0), color, p);
  }

  cone(r: number, h: number, color: number | Color, p: Place = {}, segments = 8): this {
    return this.add(new ConeGeometry(r, h, segments).translate(0, h / 2, 0), color, p);
  }

  sphere(r: number, color: number | Color, p: Place = {}, half = false): this {
    return this.add(new SphereGeometry(r, 14, half ? 6 : 10, 0, Math.PI * 2, 0, half ? Math.PI / 2 : Math.PI), color, p);
  }

  torus(r: number, tube: number, color: number | Color, p: Place = {}): this {
    return this.add(new TorusGeometry(r, tube, 5, 24), color, p);
  }

  /** A gable roof: ridge along x, base w × d at p.y, height h. */
  gable(w: number, h: number, d: number, color: number | Color, p: Place = {}): this {
    return this.add(gableGeometry(w, h, d), color, p);
  }

  build(m: KitMaterials, shadows: boolean): Group {
    const g = new Group();
    if (this.#solid.length) {
      const mesh = new Mesh(mergeGeometries(this.#solid), m.solid);
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      g.add(mesh);
    }
    if (this.#lit.length) g.add(new Mesh(mergeGeometries(this.#lit), m.lit));
    return g;
  }
}

/** A unit-free gable prism: base w × d on y = 0, ridge along x at height h. */
export function gableGeometry(w: number, h: number, d: number): BufferGeometry {
  const x = w / 2;
  const z = d / 2;
  // prettier-ignore
  const v = [
    // two roof slopes
    -x, 0, z, x, 0, z, x, h, 0,  -x, 0, z, x, h, 0, -x, h, 0,
    x, 0, -z, -x, 0, -z, -x, h, 0,  x, 0, -z, -x, h, 0, x, h, 0,
    // gable ends
    x, 0, z, x, 0, -z, x, h, 0,
    -x, 0, -z, -x, 0, z, -x, h, 0,
    // underside
    -x, 0, z, -x, 0, -z, x, 0, -z,  -x, 0, z, x, 0, -z, x, 0, z,
  ];
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  return g;
}
