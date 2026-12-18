// Dev only: see lineup.html.
import { InstancedMesh, Mesh, MeshBasicMaterial, MeshLambertMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderer, DirectionalLight, HemisphereLight, ACESFilmicToneMapping, Color, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ARCHETYPES } from "../src/city/plan/landmarks";
import { buildSky, installAtmosphere, MOON_DIR } from "../src/city/look/nocturne/atmo";
import { Kit, mul, RY, T } from "../src/city/look/nocturne/kit";
import { buildLandmark } from "../src/city/look/nocturne/landmarks";
import { Glows } from "../src/city/look/nocturne/sprites";
import { buildFigures } from "../src/city/look/nocturne/figures";
import { rng } from "../src/city/rand";
import type { Figure } from "../src/city/sim/crowd";

const q = new URLSearchParams(location.search);
const sil = q.has("sil");
const W = innerWidth, H = innerHeight;
installAtmosphere();
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H);
renderer.toneMapping = ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new Scene();
scene.fog = new (await import("three")).FogExp2(0, 0.001);
const kit = new Kit(rng(5));
const only = q.get("only");
const kinds = only ? ARCHETYPES.filter((k) => only.split(",").includes(k)) : ARCHETYPES;
const per = Number(q.get("per") ?? 8);
const SP = Number(q.get("sp") ?? 34);
kinds.forEach((k, i) => {
  const col = i % per, row = Math.floor(i / per);
  buildLandmark(kit, k, mul(T((col - (per - 1) / 2) * SP, 0, -row * 60), RY(Number(q.get("rot") ?? 0))));
});
const solid = sil ? new MeshBasicMaterial({ color: "#000000" }) : new MeshLambertMaterial({ vertexColors: true, flatShading: true });
for (const [, g] of kit.merged()) scene.add(new Mesh(g, solid));
const lit = mergeGeometries(kit.lit);
if (lit && !sil) scene.add(new Mesh(lit, new MeshBasicMaterial({ vertexColors: true })));
if (!sil) for (const [, list] of kit.windows) {
  const im = new InstancedMesh(new PlaneGeometry(1, 1), new MeshBasicMaterial(), list.length);
  list.forEach((o, i) => { im.setMatrixAt(i, o.m); im.setColorAt(i, o.c); });
  scene.add(im);
}
const ground = new Mesh(new PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: "#141b1f" }));
scene.add(ground);
const sky = buildSky();
scene.add(sky);
const moon = new DirectionalLight("#c9d6a8", 2.2);
moon.position.copy(MOON_DIR).multiplyScalar(400);
scene.add(moon, new HemisphereLight("#3a6670", "#0b1114", 2.3));
const fill = new DirectionalLight("#4a7d86", 1.15);
fill.position.set(60, 80, 130);
scene.add(fill);
const glows = new Glows(kit.glows.length);
glows.fill(kit.glows);
if (!sil) scene.add(glows.points);
// Figures: a bot and workers, walking and standing.
const figs = buildFigures(16);
scene.add(figs.root);
const list: Figure[] = [];
for (let i = 0; i < 8; i++) list.push({ x: -14 + i * 4, z: 30, heading: i < 4 ? Math.PI / 2 : 0.3 * i, stride: i * 0.7, mode: i % 2 ? "walk" : "stand", isBot: i === 0 || i === 4, glow: 1, presence: 1, agent: { id: `a${i}`, name: "", bot: ["b1", "b2", "b3", "b4"][i % 4] ?? "b1", role: "worker", host: "", state: "working", projectId: null } } as unknown as Figure);
const cam = new PerspectiveCamera(Number(q.get("fov") ?? 30), W / H, 0.5, 4000);
const view = q.get("view") ?? "landmarks";
if (view === "figures") { cam.position.set(0, 3, 42); cam.lookAt(0, 1.3, 30); }
else { const d = Number(q.get("d") ?? 230); cam.position.set(0, Number(q.get("y") ?? 14), d); cam.lookAt(0, Number(q.get("ly") ?? 18), -40); }
sky.position.copy(cam.position);
const pxScale = H / (2 * Math.tan(((cam.fov / 2) * Math.PI) / 180));
glows.update(0, pxScale);
figs.update(list, 1, 0.016, pxScale);
renderer.setClearColor(new Color("#05090c"));
renderer.render(scene, cam);
document.documentElement.dataset.ready = "1";
void Vector3;
