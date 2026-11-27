import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import { EffectComposer } from './vendor/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/postprocessing/RenderPass.js';
import { GTAOPass } from './vendor/postprocessing/GTAOPass.js';
import { OutputPass } from './vendor/postprocessing/OutputPass.js';

// ---------- Units: inches. World axes: +X = right (cam/gearcase side), +Y = up, +Z = forward ----------
const D = {
  stroke: 3.812, rod: 6.926, compH: 1.21, deck: 4.65, cylLen: 5.375,
  bore: { '883': 3.000, '1200': 3.498 },
  valve: { '883': { in: 1.585, ex: 1.350 }, '1200': { in: 1.715, ex: 1.480 } },
  pin: 0.792, linerOD: 3.60, finR: 2.75, camX: 3.2,
};
D.throw = D.stroke / 2;
D.cylTop = D.deck + D.cylLen;            // 10.025
D.headBase = D.cylTop + 0.04;            // gasket
D.headTop = D.headBase + 2.9;
const HALF = THREE.MathUtils.degToRad(22.5);
const AX = {
  front: new THREE.Vector3(0, Math.cos(HALF), Math.sin(HALF)),
  rear: new THREE.Vector3(0, Math.cos(HALF), -Math.sin(HALF)),
};
const OUT = { // outward (away from other cylinder), perpendicular to axis, in YZ plane
  front: new THREE.Vector3(0, -Math.sin(HALF), Math.cos(HALF)),
  rear: new THREE.Vector3(0, -Math.sin(HALF), -Math.cos(HALF)),
};
const Y = new THREE.Vector3(0, 1, 0), XV = new THREE.Vector3(1, 0, 0);
const qFromY = (dir) => new THREE.Quaternion().setFromUnitVectors(Y, dir.clone().normalize());
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const onAxis = (cyl, a, w = 0, x = 0) => AX[cyl].clone().multiplyScalar(a).add(OUT[cyl].clone().multiplyScalar(w)).add(v3(x, 0, 0));

// ---------- Materials ----------
// Object-space procedural surface detail (no UVs needed): roughness/albedo variation and a micro bump.
const NOISE_GLSL = `
float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm3(vec3 p){ return 0.55 * vn(p) + 0.3 * vn(p * 2.13 + 7.1) + 0.15 * vn(p * 4.71 + 3.3); }`;
let matSerial = 0;
function surf(mat, o) {
  const key = 'surf' + (matSerial++);
  const apply = sh => {
    Object.assign(sh.uniforms, { uNS: { value: o.scale || 8 }, uRA: { value: o.rough || 0 }, uBA: { value: o.bump || 0 }, uTA: { value: o.tint || 0 }, uSt: { value: new THREE.Vector3(...(o.stretch || [1, 1, 1])) } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vOP;\nuniform float uNS, uRA, uBA, uTA; uniform vec3 uSt;' + NOISE_GLSL)
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat nz = fbm3(vOP * uSt * uNS);\ndiffuseColor.rgb *= 1.0 + uTA * (nz - 0.5);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + uRA * (nz - 0.5), 0.02, 1.0);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (uBA > 0.0) { float hh = uBA * fbm3(vOP * uSt * uNS * 3.0); vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
  vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx); float det = dot(dpx, r1);
  vec3 gr = sign(det) * (dFdx(hh) * r1 + dFdy(hh) * r2); normal = normalize(abs(det) * normal - gr); }`);
  };
  mat.onBeforeCompile = apply; mat.customProgramCacheKey = () => key; mat.userData.surf = { apply, key };
  return mat;
}
const PM = (o, sf) => { const m = new THREE.MeshPhysicalMaterial(o); return sf ? surf(m, sf) : m; };
const M = {
  // polished / machined aluminum (rocker boxes, primary cover, fin edges)
  alu: PM({ color: 0xc9cdd2, metalness: 1.0, roughness: 0.2 }, { scale: 3, rough: 0.05, tint: 0.015 }),
  // raw cast aluminum (case interior, cam chest, oil pump, carb body)
  aluCast: PM({ color: 0xb4b8bc, metalness: 0.75, roughness: 0.5 }, { scale: 3.5, rough: 0.18, tint: 0.06, bump: 0.004 }),
  // silver paint / powder (cylinders & heads, as on the 1990s XLH/XL1200C reference photos)
  paint: PM({ color: 0xa6abb1, metalness: 0.55, roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.5 }, { scale: 5, rough: 0.1, tint: 0.04, bump: 0.0015 }),
  edge: PM({ color: 0xd4d8dc, metalness: 1.0, roughness: 0.24 }, { scale: 2, rough: 0.06, stretch: [1, 6, 1] }),
  // black wrinkle finish (ignition module/sensor plate, VOES, coil bracket)
  wrinkle: PM({ color: 0x17181a, metalness: 0.15, roughness: 0.72 }, { scale: 30, rough: 0.2, bump: 0.035, tint: 0.2 }),
  black: PM({ color: 0x1a1b1e, metalness: 0.35, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.3 }, { scale: 6, rough: 0.08 }),
  chrome: PM({ color: 0xf5f7fa, metalness: 1.0, roughness: 0.05 }, { scale: 1.5, rough: 0.03 }),
  steel: PM({ color: 0xaab0b7, metalness: 1.0, roughness: 0.3 }, { scale: 5, rough: 0.1, tint: 0.05, stretch: [6, 1, 1] }),
  forged: PM({ color: 0x8a9096, metalness: 1.0, roughness: 0.42 }, { scale: 4, rough: 0.14, tint: 0.08, bump: 0.003 }),
  dark: PM({ color: 0x40444a, metalness: 0.95, roughness: 0.4 }, { scale: 8, rough: 0.12, tint: 0.08 }),
  iron: PM({ color: 0x56585c, metalness: 0.85, roughness: 0.55 }, { scale: 6, rough: 0.15, tint: 0.1, bump: 0.003 }),
  brass: PM({ color: 0xcfa654, metalness: 1.0, roughness: 0.3 }, { scale: 6, rough: 0.12, tint: 0.08 }),
  copper: PM({ color: 0xc8794a, metalness: 1.0, roughness: 0.33 }, { scale: 6, rough: 0.12, tint: 0.08 }),
  rubber: PM({ color: 0x141517, metalness: 0.0, roughness: 0.82, sheen: 0.3, sheenColor: 0x333333 }, { scale: 10, rough: 0.1 }),
  ceramic: PM({ color: 0xf1efe8, metalness: 0.0, roughness: 0.25, clearcoat: 0.8 }),
  orange: PM({ color: 0xd8641a, metalness: 0.1, roughness: 0.5 }),
  spring: PM({ color: 0x2f3b48, metalness: 0.9, roughness: 0.35 }),
  gasket: PM({ color: 0x5a4a3a, metalness: 0.0, roughness: 0.9 }, { scale: 20, tint: 0.2 }),
};

const QUALITY = (() => { const u = new URLSearchParams(location.search).get('q'); let saved = null; try { saved = localStorage.getItem('evoQ'); } catch (e) {}
  const lvl = u || saved || ((innerWidth <= 720 || matchMedia('(pointer: coarse)').matches) ? 'low' : 'high'); return { level: lvl === 'low' ? 'low' : 'high', shadows: lvl !== 'low', ao: lvl !== 'low' }; })();
// ---------- Geometry helpers ----------
const cyl = (r, h, seg = 32, r2 = r) => new THREE.CylinderGeometry(r2, r, h, seg); // along Y, centered
function along(geo, a0, a1) { // cylinder geometry along local Y placed from a0..a1
  const g = geo.clone(); g.translate(0, (a0 + a1) / 2, 0); return g;
}
function between(geoFactory, A, B) { // cylinder/box spanning A->B
  const dir = B.clone().sub(A), len = dir.length();
  const g = geoFactory(len); g.applyQuaternion(qFromY(dir)); const m = A.clone().add(B).multiplyScalar(0.5); g.translate(m.x, m.y, m.z); return g;
}
function toAxis(geo, cylName) { geo.applyQuaternion(qFromY(AX[cylName])); return geo; }
// 2D profile in (z,y) plane, extruded along X from x0 to x1
function sideExtrude(pts, x0, x1, bevel = 0.15, holes = []) {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
  holes.forEach(h => s.holes.push(h));
  const depth = Math.max(0.01, x1 - x0 - 2 * bevel);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 24 });
  const m = new THREE.Matrix4().makeBasis(v3(0, 0, 1), v3(0, 1, 0), v3(-1, 0, 0)); // local x->Z, y->Y, z->-X
  g.applyMatrix4(m); g.translate(x1 - bevel, 0, 0); return g;
}
function roundedRectPts(w, h, r, n = 6) {
  const pts = []; const cx = [w / 2 - r, -w / 2 + r, -w / 2 + r, w / 2 - r], cy = [h / 2 - r, h / 2 - r, -h / 2 + r, -h / 2 + r];
  for (let c = 0; c < 4; c++) for (let i = 0; i <= n; i++) { const a = (c * 90 + i * 90 / n) * Math.PI / 180; pts.push([cx[c] + r * Math.cos(a), cy[c] + r * Math.sin(a)]); }
  return pts;
}
function roundedBox(w, h, d, r) { // w along X, h along Y, d along Z ; via extrude of rect in XY then depth Z
  const s = new THREE.Shape(roundedRectPts(w, h, Math.min(r, w / 2 - 0.01, h / 2 - 0.01)).map(p => new THREE.Vector2(p[0], p[1])));
  const b = Math.min(r, d / 2 - 0.01);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.01, d - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b * 0.6, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -(d - 2 * b) / 2); return g;
}
function gearGeo(r, width, teeth, toothH = 0.08) { // gear with axis along X
  const pts = [];
  for (let i = 0; i < teeth; i++) {
    const a0 = i / teeth * Math.PI * 2, da = Math.PI * 2 / teeth;
    [[0, r - toothH], [0.2, r + toothH * 0.6], [0.5, r + toothH * 0.6], [0.7, r - toothH]].forEach(([f, rr]) => pts.push([Math.sin(a0 + f * da) * rr, Math.cos(a0 + f * da) * rr]));
  }
  return sideExtrude(pts, -width / 2, width / 2, 0.02);
}
function torusRing(r, tube, cylName, a) { const g = new THREE.TorusGeometry(r, tube, 8, 48); g.rotateX(Math.PI / 2); g.translate(0, a, 0); return toAxis(g, cylName); }
function helix(r, a0, a1, turns, wire) {
  const pts = []; const N = turns * 24;
  for (let i = 0; i <= N; i++) { const t = i / N, a = t * turns * Math.PI * 2; pts.push(v3(Math.cos(a) * r, a0 + (a1 - a0) * t, Math.sin(a) * r)); }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), N, wire, 6, false);
}

// ---------- Kinematics ----------
const state = { variant: '883', theta: THREE.MathUtils.degToRad(22.5), explode: 0, spinning: false };
const camLift = 0.49, camBase = 0.55, camDur = THREE.MathUtils.degToRad(125); // illustrative profile
function lobeR(psi) { // psi = cam angle from nose
  let p = ((psi + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return Math.abs(p) < camDur / 2 ? camBase + camLift * Math.cos(Math.PI * p / camDur) ** 2 : camBase;
}
function crankPin(theta) { return v3(0, D.throw * Math.cos(theta), D.throw * Math.sin(theta)); }
function wristPin(cylName, theta) {
  const P = crankPin(theta), d = AX[cylName], pd = P.dot(d), perp2 = P.lengthSq() - pd * pd;
  return d.clone().multiplyScalar(pd + Math.sqrt(D.rod * D.rod - perp2));
}
// Cams: factory numbering #1 rear exh, #2 rear int (pinion-driven), #3 front int, #4 front exh
const CAMS = [
  // Layout traced from cam-chest photos (Sportsterpedia, cover off): four cams in a shallow arch above the pinion,
  // #2/#3 highest, pinion below between #2 and #3. Centre distances follow the gear mesh (28T-28T, 18T pinion-36T #2).
  { n: 1, cyl: 'rear', kind: 'exhaust', yz: [0.686, -1.946], dirSign: 1, lobeX: 3.42 },
  { n: 2, cyl: 'rear', kind: 'intake', yz: [1.24, -0.6875], dirSign: -1, lobeX: 3.02 },
  { n: 3, cyl: 'front', kind: 'intake', yz: [1.24, 0.6875], dirSign: 1, lobeX: 3.42 },
  { n: 4, cyl: 'front', kind: 'exhaust', yz: [0.686, 1.946], dirSign: -1, lobeX: 3.02 },
];
const GEAR = { r28: 0.6875, r36: 0.95, rPin: 0.475, x28: 2.72, x36: 2.32 };
const TDC = { front: THREE.MathUtils.degToRad(22.5), rear: THREE.MathUtils.degToRad(22.5 + 315) }; // compression TDC crank angles (720° cycle)
CAMS.forEach(c => {
  const T = TDC[c.cyl] + 2 * Math.PI; // overlap TDC
  c.center = T + THREE.MathUtils.degToRad(c.kind === 'intake' ? 105 : -105);
  c.pos = v3(c.lobeX, c.yz[0], c.yz[1]);
  c.dir = AX[c.cyl];
  c.aDir = Math.atan2(c.dir.z, c.dir.y);
});
const camPsi = (c, theta) => (theta - c.center) / 2;
function lifterContact(c, theta) { return lobeR(camPsi(c, theta)); }
function pushrodTop(c) { const a0 = c.pos.dot(c.dir); return c.pos.clone().add(c.dir.clone().multiplyScalar(D.headTop + 0.5 - a0)); }
// valve geometry
const VANG = THREE.MathUtils.degToRad(29);
function valveInfo(cylName, kind) {
  const s = kind === 'exhaust' ? 1 : -1; // exhaust on outward side
  const dir = AX[cylName].clone().multiplyScalar(Math.cos(VANG)).add(OUT[cylName].clone().multiplyScalar(s * Math.sin(VANG)));
  const seat = onAxis(cylName, D.headBase + 0.35, s * 0.82, 0);
  return { dir, seat, len: 4.55 };
}

// ---------- Part registry ----------
const parts = []; const byId = {};
const SYS = { bottom: 'Bottom end', top: 'Cylinders & pistons', head: 'Heads & rocker boxes', valvetrain: 'Valve train & gearcase', oil: 'Lubrication', ignition: 'Ignition', fuel: 'Fuel & intake', drive: 'Primary & starter', engine: 'Cases' };
function part(o) {
  o.obj = new THREE.Group(); o.obj.name = o.id; o.basePos = new THREE.Vector3(); o.baseQuat = new THREE.Quaternion();
  o.explodeVec = o.explodeVec || v3(0, 0, 0);
  parts.push(o); byId[o.id] = o; return o;
}
function setMeshes(p, list) { // list of [geometry, material]
  p.obj.children.slice().forEach(ch => { p.obj.remove(ch); ch.geometry?.dispose(); });
  const groups = new Map();
  list.forEach(([g, m]) => { if (!groups.has(m)) groups.set(m, []); groups.get(m).push(g.index ? g.toNonIndexed() : g); });
  groups.forEach((gs, m) => {
    gs.forEach(g => { ['uv', 'uv1', 'uv2'].forEach(k => g.deleteAttribute(k)); if (!g.attributes.normal) g.computeVertexNormals(); });
    const merged = gs.length > 1 ? mergeGeometries(gs, false) : gs[0];
    const mesh = new THREE.Mesh(merged, m); mesh.userData.partId = p.id; mesh.castShadow = mesh.receiveShadow = QUALITY.shadows; p.obj.add(mesh);
  });
}

const cylNames = ['front', 'rear'];
const cap = s => s[0].toUpperCase() + s.slice(1);

// --- Cases
part({ id: 'case-left', name: 'Left crankcase (sprocket side)', sys: 'engine', specs: ['unit', 'mount'],
  fn: 'Left half of the split aluminum crankcase. In unit construction this one casting also forms the left wall of the transmission. It carries the sprocket-shaft main bearing that the primary drive runs from.',
  explodeVec: v3(-3.2, 0, 0) });
part({ id: 'case-right', name: 'Right crankcase (gearcase side)', sys: 'engine', specs: ['unit', 'sump'],
  fn: 'Right half of the crankcase. It holds the pinion-shaft bearing and the cam chest (gear case) with the four cam bores and lifter bores. The oil pump bolts to it.',
  explodeVec: v3(2.0, 0, 0) });
const CASE_PTS = [[4.0, 3.5], [5.3, 1.4], [5.5, -1.6], [4.4, -3.9], [2.0, -5.0], [-3.0, -5.0], [-6.5, -4.3], [-9.6, -3.3], [-10.3, -1.0], [-9.7, 1.7], [-7.4, 2.7], [-4.7, 2.7], [-3.7, 3.8], [-1.5, 4.7], [1.5, 4.7], [3.6, 4.3]];
// --- Cam cover
part({ id: 'cam-cover', name: 'Cam cover (gearcase cover)', sys: 'valvetrain', specs: ['cams', 'camgears', 'breather'],
  fn: 'Polished cover that closes the right-side gear case over the four cams and the pinion gear. It carries the outer cam bushings and oil passages. On 1986-90 engines it also houses the breather baffle. The round ignition cover sits on its face.',
  explodeVec: v3(6.5, 0, 0) });
// --- Flywheels & crank
part({ id: 'flywheel-left', name: 'Left flywheel + sprocket shaft', sys: 'bottom', specs: ['fly', 'stroke', 'nobal'], kin: true,
  fn: 'Left flywheel half with the sprocket (drive-side) shaft. The engine sprocket on this shaft drives the primary chain.', explodeVec: v3(-2.0, -1.5, 0) });
part({ id: 'flywheel-right', name: 'Right flywheel + pinion shaft', sys: 'bottom', specs: ['fly', 'stroke'], kin: true,
  fn: 'Right flywheel half with the pinion shaft. The pinion gear on this shaft drives the cam train, and the shaft also carries the oil-pump drive.', explodeVec: v3(2.0, -1.5, 0) });
part({ id: 'crank-pin', name: 'Crank pin', sys: 'bottom', specs: ['fly', 'stroke', 'rodtype'], kin: true,
  fn: 'Pressed into both flywheels at the 1.906 in throw (half the 3.812 in stroke). Both connecting rods share this one pin on roller bearings, which is why the cylinders are not offset.', explodeVec: v3(0, -3.5, 0) });
part({ id: 'pinion-gear', name: 'Pinion gear', sys: 'valvetrain', specs: ['camgears', 'camnum'], kin: true,
  fn: 'Small gear keyed to the pinion shaft. It turns at crank speed and drives the #2 (rear intake) cam gear at half speed, and #2 drives the rest of the train.', explodeVec: v3(4.2, -1.0, 0) });
part({ id: 'rod-front', name: 'Front connecting rod (blade)', sys: 'bottom', specs: ['rod', 'rodtype', 'forkrear'], kin: true,
  fn: 'Single-blade rod for the front cylinder. Its big end runs inside the fork of the rear rod on the shared crank pin. Length is 6.926 in center to center.', explodeVec: v3(0, 0, 0), explodeAxis: 'front', explodeAmt: 2.5 });
part({ id: 'rod-rear', name: 'Rear connecting rod (fork)', sys: 'bottom', specs: ['rod', 'rodtype', 'forkrear'], kin: true,
  fn: 'Forked rod for the rear cylinder. Its U-shaped big end straddles the front blade rod on the common crank pin. Length is 6.926 in center to center.', explodeVec: v3(0, 0, 0), explodeAxis: 'rear', explodeAmt: 2.5 });
// --- Cylinder stacks
cylNames.forEach(cn => {
  const C = cap(cn);
  part({ id: `piston-${cn}`, name: `${C} piston`, sys: 'top', specs: ['piston', 'bore', 'cr', 'comph'], kin: true, cyl: cn,
    fn: `Flat-top piston for the ${cn} cylinder. Diameter follows the selected bore (3.000 in for the 883, 3.498 in for the 1200).`, explodeAxis: cn, explodeAmt: 7.5 });
  part({ id: `wristpin-${cn}`, name: `${C} wrist pin`, sys: 'top', specs: ['pin'], kin: true, cyl: cn,
    fn: 'Hollow 0.792 in piston pin joining the piston to the rod small end. Retained by clips.', explodeAxis: cn, explodeAmt: 5.0, explodeVec: v3(-3.2, 0, 0) });
  ['top', 'second', 'oil'].forEach((r, i) => part({ id: `ring-${r}-${cn}`, name: `${C} ${r === 'oil' ? 'oil control ring (3-pc)' : r + ' compression ring'}`, sys: 'top', specs: ['rings'], kin: true, cyl: cn, ringIdx: i,
    fn: r === 'oil' ? 'Three-piece oil ring (two rails and an expander). It scrapes oil off the cylinder wall back into the crankcase.' : (r === 'top' ? 'Top compression ring. It seals combustion pressure.' : 'Second compression ring. It backs up the top ring and helps control oil.'),
    explodeAxis: cn, explodeAmt: 8.6 + i * 0.55 }));
  part({ id: `liner-${cn}`, name: `${C} cylinder liner`, sys: 'top', specs: ['liner', 'bore'], cyl: cn,
    fn: 'Ferrous liner cast into the aluminum barrel. It gives the piston rings a hard wearing surface. H-D Service Bulletin M-1267 calls it a steel liner.', explodeAxis: cn, explodeAmt: 3.2, explodeVec: v3(3.2, 0, 0) });
  part({ id: `cylinder-${cn}`, name: `${C} cylinder (barrel)`, sys: 'top', specs: ['headmat', 'liner', 'cyllen', 'bore'], cyl: cn,
    fn: 'Finned aluminum barrel. The 883 and 1200 barrels share outside dimensions and differ only in bore.', explodeAxis: cn, explodeAmt: 4.5 });
  part({ id: `head-${cn}`, name: `${C} cylinder head`, sys: 'head', specs: ['chamber', 'valves', 'vangle', 'headmat'], cyl: cn,
    fn: 'Aluminum head with a hemispherical chamber (49.5 cc on the 883, 67 cc on the 88-03 1200), two valves, and the spark plug. The intake port faces the carburetor on the right side.', explodeAxis: cn, explodeAmt: 9.5 });
  part({ id: `plug-${cn}`, name: `${C} spark plug`, sys: 'ignition', specs: ['plug', 'ign'], cyl: cn,
    fn: 'One spark plug per head on non-S models (the 1998-2003 1200S has two). Fired by the dual-fire coil.', explodeAxis: cn, explodeAmt: 9.5, explodeVec: v3(-3.0, 0, 0) });
  [['rbox-lower', 'lower rocker box', 13], ['rbox-middle', 'middle rocker box', 16.5], ['rbox-cover', 'rocker cover (top)', 19.5]].forEach(([k, n, amt]) =>
    part({ id: `${k}-${cn}`, name: `${C} ${n}`, sys: 'head', specs: k === 'rbox-middle' ? ['rbox', 'breather'] : ['rbox'], cyl: cn,
      fn: k === 'rbox-lower' ? 'Bottom section of the three-piece rocker box. It bolts to the head and holds the pushrod-tube sockets.' : k === 'rbox-middle' ? 'Middle section of the rocker box. It carries the rocker-arm shafts, and on 1991-2003 engines it holds the umbrella-valve breather on the intake side.' : 'Top cover of the rocker box. It seals the rocker arms.',
      explodeAxis: cn, explodeAmt: amt }));
  part({ id: `umbrella-${cn}`, name: `${C} breather umbrella valve`, sys: 'oil', specs: ['breather'], cyl: cn,
    fn: 'Rubber one-way valve in the middle rocker box (1991-2003). It lets crankcase pressure out through the head to the air cleaner and lets separated oil drain back.', explodeAxis: cn, explodeAmt: 17.5, explodeVec: v3(-2.5, 0, 0) });
  ['intake', 'exhaust'].forEach(kind => {
    const K = cap(kind);
    part({ id: `valve-${kind}-${cn}`, name: `${C} ${kind} valve`, sys: 'head', specs: ['valves', 'stem', 'vangle'], kin: true, cyl: cn, kind,
      fn: `${K} poppet valve. Head diameter: 883 ${kind === 'intake' ? '1.585' : '1.350'} in, 1200 ${kind === 'intake' ? '1.715' : '1.480'} in.`, explodeAxis: cn, explodeAmt: 12, explodeVec: v3(-1.8, 0, 0) });
    part({ id: `spring-${kind}-${cn}`, name: `${C} ${kind} valve spring`, sys: 'head', specs: ['valves'], kin: true, cyl: cn, kind,
      fn: 'Inner and outer valve springs (shown as one coil). They close the valve and keep the hydraulic-roller lifter on the cam lobe.', explodeAxis: cn, explodeAmt: 14 });
    part({ id: `rocker-${kind}-${cn}`, name: `${C} ${kind} rocker arm`, sys: 'valvetrain', specs: ['rbox', 'pushrods'], kin: true, cyl: cn, kind,
      fn: 'Rocker arm pivoting on its shaft in the rocker box. The pushrod lifts one end and the other end opens the valve.', explodeAxis: cn, explodeAmt: 18 });
    part({ id: `rshaft-${kind}-${cn}`, name: `${C} ${kind} rocker shaft`, sys: 'valvetrain', specs: ['rbox'], cyl: cn, kind,
      fn: 'Hardened shaft that the rocker arm pivots on, held in the rocker box.', explodeAxis: cn, explodeAmt: 18, explodeVec: v3(0, 0, 0) });
  });
});
// --- Cams, lifters, pushrods
CAMS.forEach(c => {
  const nm = `#${c.n} ${c.cyl} ${c.kind}`;
  part({ id: `cam-${c.n}`, name: `Cam ${nm}`, sys: 'valvetrain', specs: ['cams', 'camnum', 'camgears', c.n === 2 ? 'cam2teeth' : null].filter(Boolean), kin: true, cam: c,
    fn: `Single-lobe, gear-driven cam #${c.n}. It works only the ${c.cyl} ${c.kind} valve and turns at half crank speed.${c.n === 2 ? ' The pinion gear drives this cam directly, and it also turns the ignition timing rotor.' : ''}`, explodeVec: v3(4.6, 0, 0) });
  part({ id: `lifter-${c.n}`, name: `Lifter, ${c.cyl} ${c.kind}`, sys: 'valvetrain', specs: ['lifters', 'lifterdim'], kin: true, cam: c,
    fn: 'Hydraulic roller lifter (tappet). The roller follows the cam lobe, and the oil-filled plunger takes up valve-train clearance automatically.', explodeVec: v3(3.0, 0, 0), explodeAxis: c.cyl, explodeAmt: 1.5 });
  part({ id: `pushrod-${c.n}`, name: `Pushrod, ${c.cyl} ${c.kind}`, sys: 'valvetrain', specs: ['pushrods'], kin: true, cam: c,
    fn: 'Long tubular pushrod running parallel to the cylinder axis. It carries lifter motion up to the rocker arm.', explodeVec: v3(3.6, 0, 0), explodeAxis: c.cyl, explodeAmt: 3 });
  part({ id: `ptube-${c.n}`, name: `Pushrod tube, ${c.cyl} ${c.kind}`, sys: 'valvetrain', specs: ['pushrods'], cam: c,
    fn: 'Telescoping cover that seals the pushrod between the lifter area and the lower rocker box. Oil drains back down through it.', explodeVec: v3(5.4, 0, 0), explodeAxis: c.cyl, explodeAmt: 3 });
});
// --- Oil
part({ id: 'oil-pump', name: 'Oil pump body', sys: 'oil', specs: ['pump', 'sump', 'oilcap', 'oilpsi'],
  fn: 'Gerotor pump on the right-rear of the crankcase, driven from the pinion shaft. Its feed section sends tank oil to the filter and engine. Its larger scavenge section returns crankcase oil to the remote 3 qt tank.', explodeVec: v3(5.5, -2.5, -1) });
part({ id: 'gerotor-feed', name: 'Oil pump feed gerotor', sys: 'oil', specs: ['pump'],
  fn: 'Feed (pressure) gerotor set: an inner rotor turning inside an outer rotor with one more lobe. It pushes oil from the tank to the filter and engine.', explodeVec: v3(8.2, -2.5, -1) });
part({ id: 'gerotor-scav', name: 'Oil pump scavenge gerotor', sys: 'oil', specs: ['pump'],
  fn: 'Scavenge (return) gerotor set. It moves more oil than the feed side so the crankcase does not wet-sump, and returns the oil to the tank.', explodeVec: v3(9.6, -2.5, -1) });
part({ id: 'oil-filter', name: 'Oil filter (1991-2003 case pad)', sys: 'oil', specs: ['oilcap', 'pump'],
  fn: 'Spin-on filter. On 1991-2003 engines it mounts to a pad cast into the right case at the front, and filtered oil goes to the top end first.', explodeVec: v3(2.5, -1, 4) });
// --- Ignition
part({ id: 'timing-rotor', name: 'Ignition timing rotor (cup)', sys: 'ignition', specs: ['ign'], kin: true,
  fn: 'Slotted rotor on the end of the #2 cam. As it turns through the sensor, the sensor tells the ignition module where the crank is.', explodeVec: v3(8.2, 0, 0) });
part({ id: 'sensor-plate', name: 'Ignition sensor plate', sys: 'ignition', specs: ['ign', 'ign1200S'],
  fn: 'Hall-effect pickup plate in the cam-cover "nose cone". On 1998-2003 non-S models the ignition module is built into this plate. The system is dual-fire, and the VOES selects the advance curve.', explodeVec: v3(9.2, 0, 0) });
part({ id: 'ign-cover', name: 'Ignition (point) cover', sys: 'ignition', specs: ['ign'],
  fn: 'Round chrome cover over the sensor plate and timing rotor.', explodeVec: v3(10.6, 0, 0) });
// --- Fuel
part({ id: 'carb', name: 'Keihin CV40 carburetor', sys: 'fuel', specs: ['cv40', 'carb8687', 'accpump'],
  fn: '40 mm constant-velocity carburetor (1988-2003). A vacuum slide sets airflow and the enrichener handles cold starts. Accelerator pump fitted from 1989. The 1986-87 models used a Keihin butterfly carb instead.', explodeVec: v3(7.0, 1.5, 0) });
part({ id: 'manifold', name: 'Intake manifold', sys: 'fuel', specs: ['cv40'],
  fn: 'Y-shaped aluminum manifold joining the carburetor to both heads\' intake ports, sealed with rubber seals and flanges.', explodeVec: v3(4.2, 1.0, 0) });
part({ id: 'voes', name: 'VOES (vacuum-operated electric switch)', sys: 'ignition', specs: ['ign'],
  fn: 'Senses manifold vacuum and switches the ignition module between its two spark-advance curves (1983-2003). Mounted above the intake manifold.', explodeVec: v3(4.5, 4.0, 0) });
// --- Primary & starter
part({ id: 'engine-sprocket', name: 'Engine sprocket', sys: 'drive', specs: ['primary', 'primteeth'], kin: true,
  fn: 'Triple-row sprocket on the sprocket shaft (35T on 1991-2003). It drives the primary chain.', explodeVec: v3(-4.5, 0, 0) });
part({ id: 'primary-chain', name: 'Primary chain (triple-row)', sys: 'drive', specs: ['primary', 'primteeth'],
  fn: 'Triple-row chain from the engine sprocket to the clutch sprocket. It runs in the primary/transmission oil.', explodeVec: v3(-6.5, 0, 0) });
part({ id: 'clutch', name: 'Clutch & clutch sprocket', sys: 'drive', specs: ['primary', 'gearbox', 'primteeth'], kin: true,
  fn: 'Multi-plate wet clutch on the transmission mainshaft with its 56T sprocket (1991-2003). It feeds the 4-speed (86-90) or 5-speed (91-03) gearbox in the same cases.', explodeVec: v3(-8.5, 0, 0) });
part({ id: 'primary-cover', name: 'Primary cover', sys: 'drive', specs: ['primary', 'unit'],
  fn: 'Left-side cover over the primary chain and clutch. It also covers the shifter shaft.', explodeVec: v3(-11, 0, 0) });
part({ id: 'starter', name: 'Starter motor', sys: 'drive', specs: ['starter'],
  fn: '12 V electric starter on the right side behind the rear cylinder. It engages the clutch-side ring gear.', explodeVec: v3(5.0, 1.0, -2.5) });

// --- v2: covers, fasteners, oil lines, intake
SYS.fast = 'Fasteners';
part({ id: 'lifter-cover-rear', name: 'Rear lifter cover (tappet block cover)', sys: 'valvetrain', specs: ['lifters', 'pushrods'],
  fn: 'Cast cover on top of the gearcase at the base of the rear pushrod-tube pair. The lower ends of the tubes seat in it over the #1 and #2 lifter bores. Shown black as on the 1996 XL1200C reference photo.', explodeVec: v3(3.0, 0, 0), explodeAxis: 'rear', explodeAmt: 1.0 });
part({ id: 'lifter-cover-front', name: 'Front lifter cover (tappet block cover)', sys: 'valvetrain', specs: ['lifters', 'pushrods'],
  fn: 'Cast cover on top of the gearcase at the base of the front pushrod-tube pair, over the #3 and #4 lifter bores.', explodeVec: v3(3.0, 0, 0), explodeAxis: 'front', explodeAmt: 1.0 });
part({ id: 'derby-cover', name: 'Clutch (derby) cover', sys: 'drive', specs: ['primary'],
  fn: 'Round chrome cover with five screws on the rear of the primary cover. Removing it gives access to the clutch adjuster and the primary oil level.', explodeVec: v3(-13.5, 0, 0) });
part({ id: 'inspection-cover', name: 'Primary inspection cover', sys: 'drive', specs: ['primary'],
  fn: 'Small two-screw cover in the middle of the primary cover, used to check primary chain adjustment.', explodeVec: v3(-13, 1.0, 0) });
part({ id: 'air-cleaner', name: 'Air cleaner (oval cover, filter, backplate)', sys: 'fuel', specs: ['cv40'],
  fn: 'Stock oval chrome air-cleaner cover over a round paper element on a backplate bolted to the CV40 and the heads. The backplate also takes the head breather bolts on 1991-2003 engines. Size is approximate.', explodeVec: v3(11.5, 1.5, 0) });
part({ id: 'oil-hose-filter', name: 'Oil hose: pump to filter (1991-2003)', sys: 'oil', specs: ['pump'],
  fn: 'Short pressure hose from the lower-front fitting on the oil pump to the cam-side port of the oil-filter pad (H-D 62631-91, about 8.75 in). Filtered oil then goes into the engine through internal passages. Routing per Sportsterpedia (single source).', explodeVec: v3(5.5, -3.0, 1.5) });
part({ id: 'oil-hose-feed', name: 'Oil hose: tank feed to pump', sys: 'oil', specs: ['sump', 'oilcap'],
  fn: '3/8 in feed hose from the oil tank under the seat to the lower-rear fitting of the pump. Gravity fills the feed side. The tank itself is not modeled; the hose is cut short.', explodeVec: v3(6.5, -3.0, -3.0) });
part({ id: 'oil-hose-return', name: 'Oil hose: pump return to tank', sys: 'oil', specs: ['sump', 'pump'],
  fn: '3/8 in return hose from the upper-front fitting of the pump (scavenge side) back to the oil tank.', explodeVec: v3(7.0, -2.0, -3.0) });
part({ id: 'oil-hose-vent', name: 'Oil tank vent hose', sys: 'oil', specs: ['breather'],
  fn: '1/4 in vent hose from the 90-degree fitting at the rear of the cam cover to the oil tank.', explodeVec: v3(8.0, 0.5, -3.0) });
part({ id: 'bolts-camcover', name: 'Cam cover screws', sys: 'fast', specs: ['cams'],
  fn: 'Socket-head screws around the cam cover flange. The count and spacing follow the reference photos and are approximate.', explodeVec: v3(8.5, 0, 0) });
part({ id: 'bolts-primary', name: 'Primary cover screws', sys: 'fast', specs: ['primary'],
  fn: 'Socket-head screws around the primary cover flange (count approximate).', explodeVec: v3(-12.5, 0, 0) });
cylNames.forEach(cn => {
  const C = cap(cn);
  part({ id: `bolts-rbox-${cn}`, name: `${C} rocker cover screws`, sys: 'fast', specs: ['rbox'], cyl: cn,
    fn: 'Screws that hold the top cover and middle section of the rocker box to the lower section (count approximate).', explodeAxis: cn, explodeAmt: 22 });
  part({ id: `head-bolts-${cn}`, name: `${C} head bolts`, sys: 'fast', specs: ['headmat'], cyl: cn,
    fn: 'Head bolts on the cylinder studs (four per head). Tightening them clamps the head and cylinder to the case deck. They sit under the rocker box.', explodeAxis: cn, explodeAmt: 11.5 });
  part({ id: `gasket-head-${cn}`, name: `${C} head gasket`, sys: 'top', specs: ['bore'], cyl: cn,
    fn: 'Head gasket between barrel and head. Its fire ring matches the bore.', explodeAxis: cn, explodeAmt: 6.8 });
});

// ---------- Builders ----------
function superPts(a, b, n = 4, N = 56, cx = 0, cy = 0) { // superellipse (|x/a|^n + |y/b|^n = 1)
  const pts = []; for (let i = 0; i < N; i++) { const t = i / N * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
    pts.push([cx + a * Math.sign(c) * Math.abs(c) ** (2 / n), cy + b * Math.sign(s) * Math.abs(s) ** (2 / n)]); }
  return pts;
}
function smoothClosed(pts, N = 120) { const c = new THREE.SplineCurve(pts.map(p => new THREE.Vector2(p[0], p[1]))); c.closed = true;
  const cc = new THREE.CatmullRomCurve3(pts.map(p => v3(p[0], p[1], 0)), true, 'centripetal'); return cc.getSpacedPoints(N).slice(0, N).map(v => [v.x, v.y]); }
function circlePath(r, cx = 0, cy = 0, N = 32) { const p = new THREE.Path(); for (let i = 0; i <= N; i++) { const a = -i / N * Math.PI * 2; const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a); i ? p.lineTo(x, y) : p.moveTo(x, y); } return p; }
// horizontal slab in head-local frame (X = world X, Y = cylinder axis, Z = across), top at y1
function slab(pts2, thick, y1, holeR = 0, bevel = 0.03, cx = 0) {
  const sh = new THREE.Shape(pts2.map(p => new THREE.Vector2(p[0] + cx, p[1])));
  if (holeR) sh.holes.push(circlePath(holeR));
  const b = Math.min(bevel, thick / 2 - 0.005);
  const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.005, thick - 2 * b), bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 8 });
  g.translate(0, 0, b); g.rotateX(Math.PI / 2); g.translate(0, y1, 0); return g; // spans y1-thick .. y1
}
function socketScrew(pos, dir, r = 0.15, h = 0.17, mat = M.chrome) {
  const q = qFromY(dir);
  const head = cyl(r, h, 18); head.translate(0, h / 2, 0); head.applyQuaternion(q); head.translate(pos.x, pos.y, pos.z);
  const rec = cyl(r * 0.45, 0.02, 6); rec.translate(0, h + 0.005, 0); rec.applyQuaternion(q); rec.translate(pos.x, pos.y, pos.z);
  return [[head, mat], [rec, M.dark]];
}
function lathe(prof, seg = 48) { return new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg); }
function domeX(r, h, x0, y, z, sign = 1, seg = 48) { // shallow dome (scaled sphere cap) on a plane normal to X
  const g = new THREE.SphereGeometry(r, seg, 14, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(1, h / r, 1);
  g.rotateZ(-sign * Math.PI / 2); g.translate(x0, y, z); return g;
}
const tube = (pts, r, seg = 48, rs = 10) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, rs, false);
const CAM_COVER_PTS = [[-3.35, 0.2], [-3.25, 1.35], [-2.75, 2.0], [-1.8, 2.45], [-0.7, 2.6], [0, 2.45], [0.7, 2.6], [1.8, 2.45], [2.75, 2.0], [3.25, 1.35], [3.35, 0.2], [2.9, -0.75], [1.9, -1.25], [0.6, -1.15], [-0.6, -1.15], [-1.9, -1.25], [-2.9, -0.75]];
const CC = { x0: 3.72, x1: 4.32, nose: { r: 1.38, x1: 4.62 } };
const OP = v3(2.9, -3.1, -3.9); // oil pump centre
const FILTER_PORT = v3(3.0, -2.75, 4.2);
const PRIM = { x0: -7.25, x1: -6.45 };

function buildStatic() {
  const V = state.variant, bore = D.bore[V];
  // ---- cases: smoothed outline, parting-seam lip, deck pads, lifter bosses, filter pad
  const casePts = smoothClosed(CASE_PTS, 160);
  const deckPad = cn => { const g = slab(superPts(2.25, 2.35, 3.2, 64), 0.5, D.deck, D.linerOD / 2 + 0.05, 0.08); return [g.applyQuaternion(headQuat(cn)), M.aluCast]; };
  const seamL = sideExtrude(smoothClosed(CASE_PTS.map(([z, y]) => [z * 1.012, y * 1.012]), 160), -0.12, -0.02, 0.03);
  const ribsL = [-1.2, -2.2].map(x => sideExtrude(smoothClosed(CASE_PTS.map(([z, y]) => [z * 0.985 - 0.02, y * 0.985]), 120), x - 0.06, x + 0.06, 0.03));
  setMeshes(byId['case-left'], [[sideExtrude(casePts, -3.1, -0.02, 0.32), M.aluCast], [seamL, M.alu], ...ribsL.map(g => [g, M.aluCast]), ...cylNames.map(deckPad)]);
  const chestOuter = smoothClosed(CAM_COVER_PTS, 120);
  const cz = 0, cyC = 0.65;
  const chestHole = new THREE.Path(smoothClosed(CAM_COVER_PTS.map(([z, y]) => [cz + (z - cz) * 0.9, cyC + (y - cyC) * 0.84]), 120).map(p => new THREE.Vector2(p[0], p[1])).reverse());
  const chest = sideExtrude(chestOuter, 2.2, CC.x0, 0.05, [chestHole]);
  const floor = sideExtrude(chestOuter, 2.0, 2.25, 0.02);
  const lifterBoss = CAMS.map(c => { const a = c.pos.clone().add(c.dir.clone().multiplyScalar(1.3)), b = c.pos.clone().add(c.dir.clone().multiplyScalar(2.6)); return [between(l => cyl(0.56, l, 24), a, b), M.aluCast]; });
  const fpad = between(l => cyl(0.95, l, 32), v3(1.2, -2.2, 3.3), FILTER_PORT.clone().add(v3(-0.4, -0.5, 0.6)));
  const seamR = sideExtrude(smoothClosed(CASE_PTS.map(([z, y]) => [z * 1.012, y * 1.012]), 160), 0.02, 0.12, 0.03);
  setMeshes(byId['case-right'], [[sideExtrude(casePts, 0.02, 2.35, 0.28), M.aluCast], [chest, M.aluCast], [floor, M.aluCast], [seamR, M.alu], [fpad, M.aluCast], ...lifterBoss]);
  // ---- cam cover: domed polished cover, nosecone boss over #2 cam, vent fitting at the rear
  { const c2 = CAMS[1].pos;
    const body = sideExtrude(chestOuter, CC.x0, CC.x1, 0.26);
    const nose = new THREE.CylinderGeometry(CC.nose.r, CC.nose.r + 0.12, CC.nose.x1 - CC.x1 + 0.1, 64); nose.rotateZ(-Math.PI / 2); nose.translate((CC.nose.x1 + CC.x1 - 0.1) / 2, c2.y, c2.z);
    const ring = new THREE.TorusGeometry(CC.nose.r + 0.02, 0.06, 8, 64); ring.rotateY(Math.PI / 2); ring.translate(CC.nose.x1, c2.y, c2.z);
    const vent = between(l => cyl(0.16, l, 16), v3(4.0, 0.8, -3.25), v3(4.0, 0.8, -3.75)); const vent2 = between(l => cyl(0.13, l, 16), v3(4.0, 0.8, -3.75), v3(4.0, 1.35, -3.75));
    setMeshes(byId['cam-cover'], [[body, M.chrome], [nose, M.chrome], [ring, M.chrome], [vent, M.brass], [vent2, M.brass]]);
    const ptsS = smoothClosed(CAM_COVER_PTS.map(([z, y]) => [z * 0.92, cyC + (y - cyC) * 0.86]), 13 * 8).filter((_, i) => i % 8 === 0);
    setMeshes(byId['bolts-camcover'], ptsS.filter(([z, y]) => Math.hypot(z - c2.z, y - c2.y) > CC.nose.r + 0.15).flatMap(([z, y]) => socketScrew(v3(CC.x1 - 0.02, y, z), XV, 0.15, 0.16))); }
  // ---- flywheels & crank
  const fw = (x0, x1, shaftTo, shaftR) => {
    const prof = [[0.001, x0], [3.6, x0], [4.0, x0 + 0.12], [4.0, x1 - 0.12], [3.6, x1], [0.001, x1]];
    const disc = lathe(prof, 72); disc.rotateZ(-Math.PI / 2);
    const shaft = cyl(shaftR, Math.abs(shaftTo - (x0 + x1) / 2), 24); shaft.rotateZ(Math.PI / 2); shaft.translate((shaftTo + (x0 + x1) / 2) / 2, 0, 0);
    const hub = cyl(1.4, x1 - x0 + 0.3, 32); hub.rotateZ(Math.PI / 2); hub.translate((x0 + x1) / 2, 0, 0);
    const cwt = new THREE.CylinderGeometry(3.95, 3.95, (x1 - x0) * 0.5, 48, 1, false, Math.PI * 0.65, Math.PI * 0.7); cwt.rotateZ(Math.PI / 2); cwt.translate((x0 + x1) / 2 + Math.sign(x0) * (x1 - x0) * 0.5, 0, 0);
    return [[disc, M.forged], [shaft, M.steel], [hub, M.dark], [cwt, M.forged]];
  };
  setMeshes(byId['flywheel-left'], fw(-1.75, -0.62, -4.4, 0.6));
  setMeshes(byId['flywheel-right'], fw(0.62, 1.75, 3.3, 0.5));
  const cp = cyl(0.62, 3.7, 32); cp.rotateZ(Math.PI / 2);
  setMeshes(byId['crank-pin'], [[cp, M.chrome]]);
  { const g = gearGeo(GEAR.rPin, 0.3, 18, 0.045); g.translate(GEAR.x36, 0, 0); const nut = cyl(0.32, 0.25, 6); nut.rotateZ(Math.PI / 2); nut.translate(GEAR.x36 + 0.28, 0, 0);
    setMeshes(byId['pinion-gear'], [[g, M.steel], [nut, M.dark]]); }
  // rods (I-beam), built along +Y from big end at 0 to small end at L
  const L = D.rod;
  const ibeam = (w, depth) => { const web = new THREE.BoxGeometry(w * 0.45, L - 1.6, depth * 0.62); web.translate(0, L / 2, 0);
    const f1 = new THREE.BoxGeometry(w, L - 1.6, 0.14); f1.translate(0, L / 2, depth / 2 - 0.07); const f2 = f1.clone(); f2.translate(0, 0, -depth + 0.14); return [web, f1, f2]; };
  const rodBlade = [], rodFork = [];
  { ibeam(0.42, 0.85).forEach(g => rodBlade.push([g, M.forged]));
    const big = cyl(0.95, 0.5, 32); big.rotateZ(Math.PI / 2); rodBlade.push([big, M.forged]);
    const small = cyl(0.62, 0.5, 24); small.rotateZ(Math.PI / 2); small.translate(0, L, 0); rodBlade.push([small, M.forged]);
    const bush = cyl(0.4, 0.52, 20); bush.rotateZ(Math.PI / 2); bush.translate(0, L, 0); rodBlade.push([bush, M.brass]); }
  { ibeam(0.5, 0.9).forEach(g => { g.translate(0, 0.3, 0); rodFork.push([g, M.forged]); });
    [-0.44, 0.44].forEach(x => { const prong = cyl(1.0, 0.36, 32); prong.rotateZ(Math.PI / 2); prong.translate(x, 0, 0); rodFork.push([prong, M.forged]);
      const leg = new THREE.BoxGeometry(0.3, 1.6, 0.9); leg.translate(x * 0.85, 1.0, 0); rodFork.push([leg, M.forged]); });
    const small = cyl(0.62, 0.95, 24); small.rotateZ(Math.PI / 2); small.translate(0, L, 0); rodFork.push([small, M.forged]);
    const bush = cyl(0.4, 0.97, 20); bush.rotateZ(Math.PI / 2); bush.translate(0, L, 0); rodFork.push([bush, M.brass]); }
  setMeshes(byId['rod-front'], rodBlade); setMeshes(byId['rod-rear'], rodFork);

  cylNames.forEach(cn => {
    const headQ = headQuat(cn), zs = ZS(cn);
    const W = g => g.applyQuaternion(headQ);
    // piston (local: along +Y, wrist-pin center at 0)
    const pr = bore / 2 - 0.004, top = D.compH, h = 2.35;
    const crown = lathe([[0.001, top], [pr - 0.06, top], [pr, top - 0.05], [pr, top - h], [pr - 0.12, top - h], [pr - 0.12, top - 0.5], [0.001, top - 0.5]], 64);
    const grooves = [0.22, 0.42, 0.66].map(a => { const t = new THREE.TorusGeometry(pr, 0.018, 6, 64); t.rotateX(Math.PI / 2); t.translate(0, top - a, 0); return t; });
    const boss = cyl(0.62, bore - 0.3, 24); boss.rotateZ(Math.PI / 2);
    setMeshes(byId[`piston-${cn}`], [[crown, M.aluCast], ...grooves.map(g => [g, M.dark]), [boss, M.aluCast]]);
    const wp = cyl(D.pin / 2, bore - 0.25, 24); wp.rotateZ(Math.PI / 2);
    setMeshes(byId[`wristpin-${cn}`], [[wp, M.chrome]]);
    [0.22, 0.42, 0.66].forEach((a, i) => {
      const id = `ring-${['top', 'second', 'oil'][i]}-${cn}`;
      const geos = i < 2 ? [new THREE.TorusGeometry(bore / 2 + 0.006, 0.035, 8, 64)] : [-0.05, 0, 0.05].map(o => { const g = new THREE.TorusGeometry(bore / 2 + 0.006, o === 0 ? 0.03 : 0.02, 6, 64); g.translate(0, 0, o); return g; });
      setMeshes(byId[id], geos.map(g => { g.rotateX(Math.PI / 2); g.translate(0, top - a, 0); return [g, i === 2 ? M.dark : M.iron]; }));
    });
    // liner & barrel: 11 square-ish fins (count from reference photos), painted, with machined edges
    const tubeLathe = (ri, ro, a0, a1) => lathe([[ri, a0], [ro, a0], [ro, a1], [ri, a1], [ri, a0]], 64);
    setMeshes(byId[`liner-${cn}`], [[toAxis(tubeLathe(bore / 2, D.linerOD / 2, D.deck - 0.5, D.cylTop), cn), M.iron]]);
    const barrel = [[toAxis(tubeLathe(D.linerOD / 2 + 0.002, 2.05, D.deck, D.cylTop), cn), M.paint]];
    barrel.push([W(slab(superPts(2.3, 2.4, 3.2), 0.36, D.deck + 0.36, D.linerOD / 2, 0.05)), M.paint]);
    const nF = 11, a0 = D.deck + 0.62, a1 = D.cylTop - 0.36;
    for (let i = 0; i < nF; i++) { const t = i / (nF - 1), y = a0 + (a1 - a0) * t, ax = 2.55 + 0.22 * t, az = 2.68 + 0.22 * t;
      barrel.push([W(slab(superPts(ax, az, 3.4), 0.13, y + 0.065, D.linerOD / 2, 0.04)), M.paint]);
      barrel.push([W(slab(superPts(ax + 0.025, az + 0.025, 3.4), 0.06, y + 0.03, ax - 0.25, 0.02)), M.edge]); }
    barrel.push([W(slab(superPts(2.55, 2.65, 3.4), 0.3, D.cylTop, D.linerOD / 2, 0.05)), M.paint]);
    setMeshes(byId[`cylinder-${cn}`], barrel);
    // head gasket
    setMeshes(byId[`gasket-head-${cn}`], [[W(slab(superPts(2.5, 2.6, 3.4), 0.04, D.headBase, bore / 2 + 0.02, 0.01)), M.gasket],
      [W((() => { const t = new THREE.TorusGeometry(bore / 2 + 0.07, 0.035, 6, 64); t.rotateX(Math.PI / 2); t.translate(0, D.cylTop + 0.02, 0); return t; })()), M.steel]]);
    // head: core + 6 deep fins, plug boss, intake port (right) and exhaust port (outboard) with flange studs
    const headG = [];
    const hb = roundedBox(4.6, 2.7, 4.9, 0.5); hb.translate(0.15, D.headBase + 1.35, 0); headG.push([W(hb), M.paint]);
    for (let i = 0; i < 6; i++) { const y = D.headBase + 0.42 + i * 0.4, ax = 2.95 - (i > 3 ? (i - 3) * 0.12 : 0), az = 3.05 - (i > 3 ? (i - 3) * 0.1 : 0);
      headG.push([W(slab(superPts(ax, az, 3.6), 0.14, y + 0.07, 0, 0.045, 0.1)), M.paint]);
      headG.push([W(slab(superPts(ax + 0.025, az + 0.025, 3.6), 0.06, y + 0.03, 0, 0.02, 0.1)), M.edge]); }
    const port = cyl(0.85, 1.3, 24); port.rotateZ(Math.PI / 2); port.translate(2.6, D.headBase + 1.3, -0.9 * zs);
    const pflange = cyl(1.05, 0.2, 32); pflange.rotateZ(Math.PI / 2); pflange.translate(3.25, D.headBase + 1.3, -0.9 * zs);
    const exPort = cyl(0.85, 1.2, 24); exPort.rotateX(Math.PI / 2); exPort.translate(0.8, D.headBase + 1.1, 2.8 * zs);
    const exFl = cyl(1.0, 0.16, 32); exFl.rotateX(Math.PI / 2); exFl.translate(0.8, D.headBase + 1.1, 3.4 * zs);
    headG.push([W(port), M.aluCast], [W(pflange), M.aluCast], [W(exPort), M.paint], [W(exFl), M.aluCast]);
    [-0.85, 0.85].forEach(dx => { const st = cyl(0.13, 0.8, 12); st.rotateX(Math.PI / 2); st.translate(0.8 + dx, D.headBase + 1.1, 3.55 * zs); headG.push([W(st), M.steel]);
      const nut = cyl(0.21, 0.2, 6); nut.rotateX(Math.PI / 2); nut.translate(0.8 + dx, D.headBase + 1.1, 3.6 * zs); headG.push([W(nut), M.steel]); });
    const plugBoss = cyl(0.5, 0.9, 24); plugBoss.rotateZ(Math.PI / 2); plugBoss.translate(-2.2, D.headBase + 1.0, 0.2 * zs); headG.push([W(plugBoss), M.paint]);
    setMeshes(byId[`head-${cn}`], headG);
    // head bolts (under rocker box)
    setMeshes(byId[`head-bolts-${cn}`], [[-1.55, -1.7], [-1.55, 1.7], [1.75, -1.7], [1.75, 1.7]].flatMap(([x, z]) => {
      const p = new THREE.Vector3(x, D.headTop - 0.05, z).applyQuaternion(headQ); const hx = cyl(0.3, 0.35, 12); hx.translate(0, 0.175, 0); const wa = cyl(0.42, 0.06, 20);
      return [hx, wa].map(g => { g.applyQuaternion(qFromY(AX[cn])); g.translate(p.x, p.y, p.z); return [g, M.steel]; }); }));
    // spark plug on left side
    { const body = cyl(0.42, 1.0, 6); const ins = cyl(0.25, 1.1, 20); ins.translate(0, 1.0, 0); const term = cyl(0.12, 0.3, 12); term.translate(0, 1.7, 0);
      const pq = new THREE.Quaternion().setFromUnitVectors(Y, v3(-1, 0.35, 0).normalize());
      const pos = onAxis(cn, D.headBase + 1.0, 0.2, -2.55);
      const boot = cyl(0.3, 0.9, 20); boot.translate(0, 2.0, 0);
      const g = [[body, M.steel], [ins, M.ceramic], [term, M.steel], [boot, M.rubber]].map(([geo, m]) => { geo.applyQuaternion(pq); geo.translate(pos.x, pos.y, pos.z); return [geo, m]; });
      setMeshes(byId[`plug-${cn}`], g); }
    // three-piece rocker box: stepped/ribbed profile (lower and middle polished aluminum, chrome top cover)
    const RX = 0.75, RZ = 0.05 * zs, ht = D.headTop;
    const rs = (w, d, thick, y1, r = 0.45, n = 3.2) => W(slab(superPts(w / 2, d / 2, n, 64, 0, 0), thick, y1, 0, Math.min(0.06, thick / 3), RX).translate(0, 0, 0)).translate(...new THREE.Vector3(0, 0, RZ).applyQuaternion(headQ).toArray());
    const DD = 1.6; const lower = [[rs(6.0, 5.2 + DD, 0.26, ht + 0.26), M.alu], [rs(5.75, 4.95 + DD, 0.34, ht + 0.6), M.alu], [rs(5.95, 5.15 + DD, 0.08, ht + 0.68), M.edge], [rs(5.8, 5.0 + DD, 0.1, ht + 0.78), M.alu]];
    CAMS.filter(c => c.cyl === cn).forEach(c => { const tp = pushrodTop(c); lower.push([between(l => cyl(0.44, l, 20), tp.clone().sub(c.dir.clone().multiplyScalar(1.15)), tp.clone().sub(c.dir.clone().multiplyScalar(0.25))), M.alu]); });
    setMeshes(byId[`rbox-lower-${cn}`], lower);
    setMeshes(byId[`rbox-middle-${cn}`], [[rs(5.85, 5.05 + DD, 0.22, ht + 1.0), M.alu], [rs(6.0, 5.2 + DD, 0.07, ht + 1.07), M.edge], [rs(5.75, 4.95 + DD, 0.28, ht + 1.35), M.alu], [rs(5.95, 5.15 + DD, 0.07, ht + 1.42), M.edge], [rs(5.8, 5.0 + DD, 0.18, ht + 1.6), M.alu]]);
    setMeshes(byId[`rbox-cover-${cn}`], [[rs(5.9, 5.1 + DD, 0.14, ht + 1.74), M.chrome], [rs(5.45, 4.65 + DD, 0.3, ht + 2.04, 0.5, 3.0), M.chrome], [rs(4.3, 3.5 + DD, 0.18, ht + 2.2, 0.6, 2.6), M.chrome]]);
    setMeshes(byId[`bolts-rbox-${cn}`], [[-2.45, -2.6], [-2.45, 2.6], [0.4, -3.0], [0.4, 3.0], [2.75, -2.4], [2.75, 2.4]].flatMap(([x, z]) => {
      const p = new THREE.Vector3(x + RX, ht + 1.74, z * 1.0 + 0.15).applyQuaternion(headQ); return socketScrew(p, AX[cn], 0.14, 0.15); }));
    { const g = cyl(0.5, 0.08, 24); g.translate(0, D.headTop + 1.15, 0);
      const p = onAxis(cn, 0, -1.6, 1.4); g.applyQuaternion(qFromY(AX[cn])); g.translate(p.x, p.y, p.z);
      setMeshes(byId[`umbrella-${cn}`], [[g, M.rubber]]); }
    ['intake', 'exhaust'].forEach(kind => {
      const vi = valveInfo(cn, kind), vd = D.valve[V][kind === 'intake' ? 'in' : 'ex'];
      const stem = cyl(0.155, vi.len, 16); stem.translate(0, vi.len / 2, 0);
      const headv = lathe([[0.001, 0], [vd / 2, 0], [vd / 2, 0.06], [0.24, 0.32], [0.16, 0.6], [0.001, 0.6]], 48);
      const keeper = cyl(0.26, 0.25, 16, 0.2); keeper.translate(0, vi.len - 0.35, 0);
      setMeshes(byId[`valve-${kind}-${cn}`], [[stem, M.steel], [headv, kind === 'exhaust' ? M.dark : M.steel], [keeper, M.dark]]);
      const sp = helix(0.62, 0, 1.45, 6, 0.07); const sp2 = helix(0.45, 0, 1.45, 8, 0.05); const cap_ = cyl(0.68, 0.12, 24); cap_.translate(0, 1.5, 0);
      setMeshes(byId[`spring-${kind}-${cn}`], [[sp, M.spring], [sp2, M.spring], [cap_, M.steel]]);
      const sh = cyl(0.22, 1.4, 16); setMeshes(byId[`rshaft-${kind}-${cn}`], [[sh, M.chrome]]);
    });
    // lifter cover at the base of each pushrod-tube pair
    { const pair = CAMS.filter(c => c.cyl === cn); const d = AX[cn];
      const bots = pair.map(c => c.pos.clone().add(d.clone().multiplyScalar(2.6)));
      const mid = bots[0].clone().add(bots[1]).multiplyScalar(0.5); const zv = bots[1].clone().sub(bots[0]); const sep = zv.length(); zv.normalize();
      const xv = new THREE.Vector3().crossVectors(d, zv).normalize();
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xv, d.clone(), zv));
      const blk = roundedBox(1.3, 0.75, sep + 1.35, 0.25); blk.translate(0, 0.37, 0); blk.applyQuaternion(q); blk.translate(mid.x, mid.y, mid.z);
      const list = [[blk, M.black]];
      [-1, 1].forEach(sg => [-0.45, 0.45].forEach(o => { const sp = mid.clone().add(zv.clone().multiplyScalar(sg * (sep / 2 + 0.45))).add(xv.clone().multiplyScalar(o)).add(d.clone().multiplyScalar(0.75)); list.push(...socketScrew(sp, d, 0.11, 0.12)); }));
      setMeshes(byId[`lifter-cover-${cn}`], list); }
  });
  // cams (local at cam center, axis X): inner gear plane(s), lobe, journals; #2 carries the 36T drive gear and the rotor nose
  CAMS.forEach(c => {
    const x = c.pos.x;
    const g28 = gearGeo(GEAR.r28, 0.3, 28, 0.045); g28.translate(GEAR.x28 - x, 0, 0);
    const pts = []; for (let i = 0; i < 96; i++) { const psi = i / 96 * Math.PI * 2, r = lobeR(psi); pts.push([Math.sin(psi) * r, Math.cos(psi) * r]); }
    const lobe = sideExtrude(pts, -0.18, 0.18, 0.03);
    const shaft = cyl(0.3, 3.7 - 2.05, 20); shaft.rotateZ(Math.PI / 2); shaft.translate((2.05 + 3.7) / 2 - x, 0, 0);
    const hub = cyl(0.45, 0.2, 24); hub.rotateZ(Math.PI / 2); hub.translate(GEAR.x28 - x + 0.22, 0, 0);
    const list = [[g28, M.steel], [lobe, M.dark], [shaft, M.steel], [hub, M.dark]];
    if (c.n === 2) { const g36 = gearGeo(GEAR.r36, 0.28, 36, 0.045); g36.translate(GEAR.x36 - x, 0, 0); list.push([g36, M.steel]);
      const web = cyl(0.8, 0.12, 32); web.rotateZ(Math.PI / 2); web.translate(GEAR.x36 - x, 0, 0); list.push([web, M.dark]);
      const ext = cyl(0.25, 4.3 - 3.7, 16); ext.rotateZ(Math.PI / 2); ext.translate((4.3 + 3.7) / 2 - x, 0, 0); list.push([ext, M.steel]); }
    setMeshes(byId[`cam-${c.n}`], list);
    const body = cyl(0.3655, 2.0, 24); body.translate(0, 1.2, 0);
    const roller = cyl(0.4275, 0.36, 24); roller.rotateZ(Math.PI / 2);
    const fork = new THREE.BoxGeometry(0.5, 0.7, 0.55); fork.translate(0, 0.3, 0);
    const flat = new THREE.BoxGeometry(0.1, 0.9, 0.3); flat.translate(0.33, 1.0, 0);
    setMeshes(byId[`lifter-${c.n}`], [[body, M.steel], [roller, M.chrome], [fork, M.dark], [flat, M.dark]]);
    // pushrod tube: lower (larger) section with spring cup + retainer clip, upper section into the lower rocker box socket
    const top = pushrodTop(c), bot = c.pos.clone().add(c.dir.clone().multiplyScalar(3.35));
    const t1 = between(l => cyl(0.36, l, 24), bot, bot.clone().lerp(top, 0.52));
    const t2 = between(l => cyl(0.31, l, 24), bot.clone().lerp(top, 0.48), top.clone().sub(c.dir.clone().multiplyScalar(1.0)));
    const cup = between(l => cyl(0.45, l, 24), bot.clone().add(c.dir.clone().multiplyScalar(0.05)), bot.clone().add(c.dir.clone().multiplyScalar(0.45)));
    const clip = new THREE.TorusGeometry(0.47, 0.04, 6, 24); clip.rotateX(Math.PI / 2); clip.applyQuaternion(qFromY(c.dir)); const cp_ = bot.clone().add(c.dir.clone().multiplyScalar(0.5)); clip.translate(cp_.x, cp_.y, cp_.z);
    const seal = new THREE.TorusGeometry(0.33, 0.05, 6, 24); seal.rotateX(Math.PI / 2); seal.applyQuaternion(qFromY(c.dir)); const sp_ = top.clone().sub(c.dir.clone().multiplyScalar(1.02)); seal.translate(sp_.x, sp_.y, sp_.z);
    setMeshes(byId[`ptube-${c.n}`], [[t1, M.chrome], [t2, M.chrome], [cup, M.chrome], [clip, M.steel], [seal, M.rubber]]);
    { const g = cyl(0.17, 1, 12); g.translate(0, 0.5, 0); setMeshes(byId[`pushrod-${c.n}`], [[g, M.chrome]]); }
  });
  // oil pump with AN fittings (lower-front: to filter, upper-front: return, lower-rear: feed)
  const FIT = { lf: v3(OP.x + 0.35, OP.y - 0.5, OP.z + 1.3), uf: v3(OP.x + 0.35, OP.y + 0.55, OP.z + 1.3), lr: v3(OP.x + 0.35, OP.y - 0.5, OP.z - 1.3) };
  { const b = roundedBox(1.7, 2.0, 2.6, 0.25); b.translate(OP.x, OP.y, OP.z);
    const cover = roundedBox(0.3, 1.8, 2.4, 0.12); cover.translate(OP.x + 0.95, OP.y, OP.z);
    const list = [[b, M.aluCast], [cover, M.aluCast]];
    Object.entries(FIT).forEach(([k, p]) => { const s = k === 'lr' ? -1 : 1; const hx = cyl(0.22, 0.35, 6); hx.rotateX(Math.PI / 2); hx.translate(p.x, p.y, p.z + s * 0.12); list.push([hx, M.steel]); });
    [[0.6, 0.7], [-0.6, 0.7], [0.6, -0.7], [-0.6, -0.7]].forEach(([dy, dz]) => list.push(...socketScrew(v3(OP.x + 1.1, OP.y + dy, OP.z + dz), XV, 0.12, 0.12, M.steel)));
    setMeshes(byId['oil-pump'], list); }
  const gerotor = (x, inner) => {
    const o = []; for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2; const r = 0.72 + 0.07 * Math.cos(5 * a); o.push([Math.sin(a) * r, Math.cos(a) * r]); }
    const inn = []; for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2; const r = 0.5 + 0.1 * Math.cos(4 * a); inn.push([Math.sin(a) * r + 0.06, Math.cos(a) * r]); }
    const ig = sideExtrude(inn, x - 0.2, x + 0.2, 0.02); const og = sideExtrude(o, x - 0.21, x + 0.21, 0.02);
    [ig, og].forEach(g => g.translate(0, OP.y, OP.z));
    return [[og, M.steel], [ig, inner]]; };
  setMeshes(byId['gerotor-feed'], gerotor(OP.x + 0.3, M.brass));
  setMeshes(byId['gerotor-scav'], gerotor(OP.x - 0.3, M.copper));
  { const dir = v3(0.15, -0.8, 0.6).normalize(), base = v3(2.0, -2.9, 4.5);
    const f = mergeGeometries([cyl(1.25, 2.4, 48).translate(0, 1.2, 0).toNonIndexed(), new THREE.SphereGeometry(1.25, 48, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.2, 1).translate(0, 2.4, 0).toNonIndexed()], false);
    f.applyQuaternion(qFromY(dir)); f.translate(base.x, base.y, base.z);
    const flutes = []; for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; const g = new THREE.BoxGeometry(0.12, 0.5, 0.12); g.translate(Math.cos(a) * 1.25, 2.3, Math.sin(a) * 1.25); g.applyQuaternion(qFromY(dir)); g.translate(base.x, base.y, base.z); flutes.push([g, M.black]); }
    setMeshes(byId['oil-filter'], [[f, M.black], ...flutes]); }
  // oil hoses (1991-2003 routing): rubber hose, crimp ferrules, hose clamps
  const hose = (pts, r, ends = true) => { const list = [[tube(pts, r, 64, 12), M.rubber]];
    if (ends) [[pts[0], pts[1]], [pts[pts.length - 1], pts[pts.length - 2]]].forEach(([a, b]) => { const d = b.clone().sub(a).normalize(); list.push([between(l => cyl(r + 0.05, l, 16), a, a.clone().add(d.multiplyScalar(0.45))), M.steel]); });
    return list; };
  setMeshes(byId['oil-hose-filter'], hose([FIT.lf.clone().add(v3(0, 0, 0.3)), v3(3.55, -3.95, -1.6), v3(3.8, -4.1, 0.8), v3(3.7, -3.7, 3.0), FILTER_PORT], 0.2));
  setMeshes(byId['oil-hose-feed'], hose([FIT.lr.clone().add(v3(0, 0, -0.3)), v3(3.3, -3.9, -6.2), v3(3.0, -3.4, -7.8), v3(2.6, -2.2, -9.0)], 0.27));
  setMeshes(byId['oil-hose-return'], hose([FIT.uf.clone().add(v3(0, 0, 0.3)), v3(3.8, -2.1, -2.0), v3(4.1, -1.7, -4.6), v3(3.5, -0.4, -7.6), v3(2.8, 1.0, -9.2)], 0.27));
  setMeshes(byId['oil-hose-vent'], hose([v3(4.0, 1.35, -3.75), v3(4.0, 1.9, -4.3), v3(3.7, 2.2, -6.5), v3(3.1, 2.6, -9.0)], 0.18));
  // ignition (nosecone on the #2 cam)
  const c2 = CAMS[1].pos;
  { const cupG = lathe([[0.001, -0.1], [0.55, -0.1], [0.55, 0.32], [0.5, 0.32], [0.5, -0.02], [0.001, -0.02]], 48); cupG.rotateZ(-Math.PI / 2);
    const slots = [0, 1].map(i => { const g = new THREE.BoxGeometry(0.3, 0.12, 0.62); g.translate(0.18, 0.56 * (i ? 1 : -1), 0); if (i) g.rotateX(0); return g; });
    const bolt = cyl(0.15, 0.12, 6); bolt.rotateZ(Math.PI / 2); bolt.translate(-0.06, 0, 0);
    setMeshes(byId['timing-rotor'], [[cupG, M.steel], ...slots.map(g => [g, M.dark]), [bolt, M.steel]]); }
  { const p = cyl(1.1, 0.12, 48); p.rotateZ(Math.PI / 2); p.translate(4.4, c2.y, c2.z); const s = new THREE.BoxGeometry(0.42, 0.5, 0.4); s.translate(4.2, c2.y + 0.78, c2.z);
    const sc = [[0.8, 0.5], [-0.8, -0.5]].flatMap(([dy, dz]) => socketScrew(v3(4.46, c2.y + dy, c2.z + dz), XV, 0.09, 0.08, M.steel));
    const wire = tube([v3(4.4, c2.y - 1.0, c2.z + 0.2), v3(4.3, c2.y - 1.9, c2.z + 0.4), v3(3.9, c2.y - 3.0, c2.z + 0.8)], 0.08, 24, 8);
    setMeshes(byId['sensor-plate'], [[p, M.wrinkle], [s, M.orange], ...sc, [wire, M.rubber]]); }
  { const base = cyl(1.26, 0.1, 64); base.rotateZ(Math.PI / 2); base.translate(CC.nose.x1 + 0.05, c2.y, c2.z);
    const cv = domeX(1.2, 0.26, CC.nose.x1 + 0.1, c2.y, c2.z, 1, 64); const rimT = new THREE.TorusGeometry(1.22, 0.05, 8, 64); rimT.rotateY(Math.PI / 2); rimT.translate(CC.nose.x1 + 0.1, c2.y, c2.z);
    const sc = [[0.86, 0], [-0.86, 0]].flatMap(([dy, dz]) => socketScrew(v3(CC.nose.x1 + 0.2, c2.y + dy, c2.z + dz), XV, 0.1, 0.1));
    setMeshes(byId['ign-cover'], [[cv, M.chrome], [base, M.chrome], [rimT, M.chrome], ...sc]); }
  // fuel: Keihin CV40 (40 mm bore), manifold, air cleaner
  const intakePort = cn => onAxis(cn, D.headBase + 1.3, -0.9).add(v3(3.2, 0, 0));
  const carbP = v3(5.4, (intakePort('front').y + intakePort('rear').y) / 2 + 0.4, 0);
  { const P = carbP, list = [];
    const body = roundedBox(1.9, 2.3, 2.3, 0.3); body.translate(P.x, P.y, P.z); list.push([body, M.aluCast]);
    const bore_ = cyl(0.787, 2.4, 40); bore_.rotateZ(Math.PI / 2); bore_.translate(P.x + 0.25, P.y, P.z); list.push([bore_, M.aluCast]);
    const bell = lathe([[0.79, 0], [0.95, 0.25], [1.12, 0.38], [1.12, 0.45], [0.79, 0.45]], 48); bell.rotateZ(-Math.PI / 2); bell.translate(P.x + 1.35, P.y, P.z); list.push([bell, M.alu]);
    const dome = new THREE.SphereGeometry(1.3, 48, 12, 0, Math.PI * 2, 0, Math.PI / 2); dome.scale(1, 0.55, 1); dome.translate(P.x - 0.05, P.y + 1.12, P.z); list.push([dome, M.aluCast]);
    [[0.85, 0.85], [-0.85, 0.85], [0.85, -0.85], [-0.85, -0.85]].forEach(([dx, dz]) => list.push(...socketScrew(v3(P.x - 0.05 + dx * 0.95, P.y + 1.3, P.z + dz * 0.95), Y, 0.09, 0.09, M.steel)));
    const bowl = roundedBox(1.9, 0.95, 2.05, 0.3); bowl.translate(P.x, P.y - 1.55, P.z); list.push([bowl, M.aluCast]);
    [[0.8, 0.85], [-0.8, 0.85], [0.8, -0.85], [-0.8, -0.85]].forEach(([dx, dz]) => list.push(...socketScrew(v3(P.x + dx, P.y - 2.0, P.z + dz), v3(0, -1, 0), 0.08, 0.08, M.steel)));
    const ap = cyl(0.42, 0.55, 24); ap.translate(P.x + 0.2, P.y - 2.15, P.z + 0.75); list.push([ap, M.aluCast]);
    const apRod = between(l => cyl(0.04, l, 8), v3(P.x + 0.75, P.y - 2.1, P.z + 0.95), v3(P.x + 0.75, P.y - 0.2, P.z - 1.25)); list.push([apRod, M.steel]);
    const pul = cyl(0.85, 0.16, 40); pul.rotateX(Math.PI / 2); pul.translate(P.x + 0.4, P.y - 0.1, P.z - 1.3); list.push([pul, M.aluCast]);
    [0.4, 1.0].forEach(dx => list.push([tube([v3(P.x + dx, P.y + 0.6, P.z - 1.45), v3(P.x + dx, P.y + 1.6, P.z - 1.6), v3(P.x + dx - 0.5, P.y + 3.0, P.z - 1.0)], 0.07, 24, 8), M.rubber]));
    const enr = cyl(0.17, 0.9, 16); enr.rotateX(Math.PI / 2); enr.translate(P.x - 0.55, P.y - 0.55, P.z + 1.55); list.push([enr, M.black]);
    const knob = cyl(0.28, 0.35, 24); knob.rotateX(Math.PI / 2); knob.translate(P.x - 0.55, P.y - 0.55, P.z + 2.1); list.push([knob, M.chrome]);
    setMeshes(byId['carb'], list); }
  { const pts = cn => { const ip = intakePort(cn); return new THREE.CatmullRomCurve3([v3(carbP.x - 1.1, carbP.y, 0), v3(carbP.x - 1.8, carbP.y - 0.1, ip.z * 0.35), v3(ip.x + 0.2, ip.y, ip.z * 0.85), ip]); };
    const list = cylNames.map(cn => [new THREE.TubeGeometry(pts(cn), 32, 0.72, 24, false), M.aluCast]);
    const fl = cyl(1.1, 0.3, 32); fl.rotateZ(Math.PI / 2); fl.translate(carbP.x - 1.15, carbP.y, 0); list.push([fl, M.aluCast]);
    cylNames.forEach(cn => { const ip = intakePort(cn); const cl = cyl(0.86, 0.3, 32); cl.rotateZ(Math.PI / 2); cl.translate(ip.x + 0.15, ip.y, ip.z); list.push([cl, M.steel]); });
    setMeshes(byId['manifold'], list); }
  { const v = cyl(0.35, 1.2, 20); v.rotateX(Math.PI / 2); v.translate(carbP.x - 1.9, carbP.y + 1.25, 0); const h = cyl(0.06, 1.0, 8); h.translate(carbP.x - 1.9, carbP.y + 0.7, 0.3);
    setMeshes(byId['voes'], [[v, M.wrinkle], [h, M.rubber]]); }
  { const P = carbP, x0 = P.x + 1.85; // backplate, element, oval chrome cover
    const plate = sideExtrude(superPts(4.0, 2.55, 2.6, 72, 0, P.y - 0.15).map(([z, y]) => [z, y]), x0, x0 + 0.22, 0.05);
    const elem = cyl(2.35, 1.3, 64); elem.rotateZ(Math.PI / 2); elem.translate(x0 + 0.9, P.y - 0.1, 0);
    const pleats = []; for (let i = 0; i < 60; i++) { const a = i / 60 * Math.PI * 2; const g = new THREE.BoxGeometry(1.2, 0.06, 0.16); g.translate(x0 + 0.9, P.y - 0.1 + Math.cos(a) * 2.37, Math.sin(a) * 2.37); pleats.push([g, M.ceramic]); }
    const cover = sideExtrude(superPts(4.25, 2.75, 2.6, 96, 0, P.y - 0.1), x0 + 0.25, x0 + 1.75, 0.55);
    const face = sideExtrude(superPts(3.05, 1.65, 2.6, 96, 0, P.y - 0.1), x0 + 1.7, x0 + 1.86, 0.06);
    const bolts = [-1.2, 1.2].flatMap(dz => socketScrew(v3(x0 + 1.86, P.y - 0.1, dz), XV, 0.2, 0.12));
    setMeshes(byId['air-cleaner'], [[plate, M.black], [elem, M.black], ...pleats, [cover, M.chrome], [face, M.alu], ...bolts]); }
  // primary drive
  const ES = { y: 0, z: 0, r: 0.375 / Math.sin(Math.PI / 35) / 2 }, CS = { y: -0.6, z: -6.9, r: 0.375 / Math.sin(Math.PI / 56) / 2 };
  { const g = gearGeo(ES.r, 0.9, 35, 0.09); g.translate(-5.0, 0, 0); const hub = cyl(0.9, 1.4, 24); hub.rotateZ(Math.PI / 2); hub.translate(-5.0, 0, 0);
    const nut = cyl(0.75, 0.4, 6); nut.rotateZ(Math.PI / 2); nut.translate(-5.75, 0, 0);
    setMeshes(byId['engine-sprocket'], [[g, M.steel], [hub, M.dark], [nut, M.steel]]); }
  { const g = gearGeo(CS.r, 0.9, 56, 0.09); g.translate(-5.0, 0, 0); const basket = cyl(CS.r - 0.25, 1.6, 64); basket.rotateZ(Math.PI / 2); basket.translate(-4.0, 0, 0);
    const plates = []; for (let i = 0; i < 6; i++) { const p = cyl(CS.r - 0.6, 0.08, 48); p.rotateZ(Math.PI / 2); p.translate(-5.6 - i * 0.14, 0, 0); plates.push([p, i % 2 ? M.dark : M.brass]); }
    const ring = new THREE.TorusGeometry(CS.r - 0.15, 0.12, 8, 64); ring.rotateY(Math.PI / 2); ring.translate(-3.25, 0, 0);
    const pp = cyl(1.6, 0.18, 48); pp.rotateZ(Math.PI / 2); pp.translate(-6.42, 0, 0);
    setMeshes(byId['clutch'], [[g, M.steel], [basket, M.aluCast], [ring, M.steel], ...plates, [pp, M.steel]]); }
  { const p1 = v3(0, ES.y, ES.z), p2 = v3(0, CS.y, CS.z); const dz = p2.z - p1.z, dy = p2.y - p1.y, dist = Math.hypot(dz, dy); const base = Math.atan2(dy, dz); const alpha = Math.acos((ES.r - CS.r) / dist);
    const pts = []; const arc = (c, r, a0, a1) => { const n = 40; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([c.z + r * Math.cos(a), c.y + r * Math.sin(a)]); } };
    arc(p1, ES.r + 0.05, base + alpha, base + 2 * Math.PI - alpha); arc(p2, CS.r + 0.05, base - alpha, base + alpha);
    const curve = new THREE.CatmullRomCurve3(pts.map(([z, y]) => v3(0, y, z)), true);
    const list = [-0.25, 0, 0.25].map(x => { const g = new THREE.TubeGeometry(curve, 240, 0.1, 6, true); g.translate(-5.0 + x, 0, 0); return [g, M.dark]; });
    const sides = [-0.38, 0.38].map(x => { const g = new THREE.TubeGeometry(curve, 240, 0.05, 4, true); g.translate(-5.0 + x, 0, 0); return [g, M.steel]; });
    setMeshes(byId['primary-chain'], [...list, ...sides]); CS.c = p2; }
  { // primary cover: peanut outline around both sprockets with a pinched waist, rounded edge, raised front dome
    const r1 = ES.r + 1.0, r2 = CS.r + 0.85, out = [];
    for (let i = 0; i < 64; i++) { const a = i / 64 * Math.PI * 2; out.push([ES.z + Math.cos(a) * r1, ES.y + Math.sin(a) * r1, 0]); }
    for (let i = 0; i < 96; i++) { const a = i / 96 * Math.PI * 2; out.push([CS.z + Math.cos(a) * r2, CS.y + Math.sin(a) * r2, 1]); }
    // outline = convex-ish hull then pinch the lower waist slightly
    const hull = (P) => { const p = P.map(q => [q[0], q[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const lo = []; for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
      const up = []; for (const q of p.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
      return lo.slice(0, -1).concat(up.slice(0, -1)); };
    let H = hull(out).map(([z, y]) => { const w = Math.exp(-(((z - (CS.z + ES.z) / 2) / 1.6) ** 2)); return [z, y < -0.4 ? y + 0.55 * w : y]; });
    H = smoothClosed(H.filter((_, i) => i % 2 === 0), 160);
    const shell = sideExtrude(H, PRIM.x0, PRIM.x1, 0.42);
    const dome = domeX(r1 - 0.35, 0.45, PRIM.x0 + 0.05, ES.y, ES.z, -1, 64);
    const ridge = new THREE.TorusGeometry(r1 - 0.35, 0.07, 8, 64); ridge.rotateY(Math.PI / 2); ridge.translate(PRIM.x0 + 0.02, ES.y, ES.z);
    const shifter = between(l => cyl(0.4, l, 24), v3(PRIM.x0 + 0.2, -2.4, -2.6), v3(PRIM.x0 - 0.35, -2.4, -2.6));
    setMeshes(byId['primary-cover'], [[shell, M.alu], [dome, M.alu], [ridge, M.edge], [shifter, M.alu]]);
    const n = 15, ring = smoothClosed(H.map(([z, y]) => [z, y]), n * 10).filter((_, i) => i % 10 === 0);
    const cen = [(ES.z + CS.z) / 2, -0.3];
    setMeshes(byId['bolts-primary'], ring.map(([z, y]) => { const dz = cen[0] - z, dy = cen[1] - y, L_ = Math.hypot(dz, dy); return [z + dz / L_ * 0.42, y + dy / L_ * 0.42]; })
      .flatMap(([z, y]) => socketScrew(v3(PRIM.x0 + 0.02, y, z), v3(-1, 0, 0), 0.15, 0.16)));
    const derby = domeX(2.45, 0.42, PRIM.x0 + 0.02, CS.y, CS.z, -1, 72);
    const dRim = new THREE.TorusGeometry(2.45, 0.08, 8, 72); dRim.rotateY(Math.PI / 2); dRim.translate(PRIM.x0 - 0.02, CS.y, CS.z);
    const dScrews = Array.from({ length: 5 }, (_, i) => { const a = i / 5 * Math.PI * 2 + 0.3; return socketScrew(v3(PRIM.x0 - 0.12, CS.y + Math.sin(a) * 2.1, CS.z + Math.cos(a) * 2.1), v3(-1, 0, 0), 0.13, 0.14); }).flat();
    setMeshes(byId['derby-cover'], [[derby, M.chrome], [dRim, M.chrome], ...dScrews]);
    const ic = sideExtrude(superPts(0.95, 0.68, 2.4, 48, -3.35, 1.25), PRIM.x0 - 0.16, PRIM.x0 + 0.02, 0.06);
    const icS = [-0.55, 0.55].flatMap(dz => socketScrew(v3(PRIM.x0 - 0.16, 1.25, -3.35 + dz), v3(-1, 0, 0), 0.1, 0.1));
    setMeshes(byId['inspection-cover'], [[ic, M.chrome], ...icS]); }
  { const s = cyl(1.25, 4.2, 40); s.rotateZ(Math.PI / 2); s.translate(3.4, 1.2, -7.6); const end = cyl(1.3, 0.4, 40); end.rotateZ(Math.PI / 2); end.translate(5.6, 1.2, -7.6);
    const sol = cyl(0.6, 2.6, 24); sol.rotateZ(Math.PI / 2); sol.translate(3.0, 2.6, -7.0);
    const term = cyl(0.18, 0.4, 6); term.rotateZ(Math.PI / 2); term.translate(4.5, 2.6, -7.0);
    setMeshes(byId['starter'], [[s, M.black], [end, M.alu], [sol, M.black], [term, M.copper]]); }
}
function headQuat(cn) { // local X->world X, local Y->axis, local Z->X cross axis (proper rotation)
  const d = AX[cn], z = new THREE.Vector3().crossVectors(XV, d);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(XV.clone(), d.clone(), z));
}
function ZS(cn) { return Math.sign(new THREE.Vector3().crossVectors(XV, AX[cn]).dot(OUT[cn])); }

// ---------- Kinematic update ----------
const tmpQ = new THREE.Quaternion();
function updateKinematics() {
  const th = state.theta;
  const rotX = a => new THREE.Quaternion().setFromAxisAngle(XV, a);
  ['flywheel-left', 'flywheel-right', 'engine-sprocket'].forEach(id => byId[id].baseQuat.copy(rotX(th)));
  byId['pinion-gear'].baseQuat.copy(rotX(th));
  const P = crankPin(th);
  byId['crank-pin'].basePos.copy(P);
  byId['clutch'].baseQuat.copy(rotX(-th * 35 / 56)); byId['clutch'].basePos.set(0, -0.6, -6.9);
  cylNames.forEach(cn => {
    const W = wristPin(cn, th), d = AX[cn];
    const rod = byId[`rod-${cn}`]; rod.basePos.copy(P); rod.baseQuat.copy(qFromY(W.clone().sub(P)));
    const pq = qFromY(d);
    byId[`piston-${cn}`].basePos.copy(W); byId[`piston-${cn}`].baseQuat.copy(pq);
    byId[`wristpin-${cn}`].basePos.copy(W); byId[`wristpin-${cn}`].baseQuat.copy(pq);
    ['top', 'second', 'oil'].forEach(r => { const p = byId[`ring-${r}-${cn}`]; p.basePos.copy(W); p.baseQuat.copy(pq); });
  });
  CAMS.forEach(c => {
    const psi = camPsi(c, th);
    const cam = byId[`cam-${c.n}`]; cam.basePos.copy(c.pos); cam.baseQuat.copy(rotX(c.aDir + c.dirSign * psi));
    const contact = lifterContact(c, th); c.lift = contact - camBase;
    const rollC = c.pos.clone().add(c.dir.clone().multiplyScalar(contact + 0.4275));
    const lf = byId[`lifter-${c.n}`]; lf.basePos.copy(rollC); lf.baseQuat.copy(qFromY(c.dir));
    const top = pushrodTop(c).add(c.dir.clone().multiplyScalar(c.lift));
    const bot = rollC.clone().add(c.dir.clone().multiplyScalar(2.15));
    const pr = byId[`pushrod-${c.n}`]; pr.basePos.copy(bot); pr.baseQuat.copy(qFromY(top.clone().sub(bot))); pr.obj.scale.set(1, top.distanceTo(bot), 1);
    // rocker + valve
    const vi = valveInfo(c.cyl, c.kind);
    const vlift = c.lift * 1.6; // rocker ratio ~1.6 (illustrative)
    const seat = vi.seat.clone().sub(vi.dir.clone().multiplyScalar(vlift));
    const tip = seat.clone().add(vi.dir.clone().multiplyScalar(vi.len));
    const v = byId[`valve-${c.kind}-${c.cyl}`]; v.basePos.copy(seat); v.baseQuat.copy(qFromY(vi.dir));
    const sp = byId[`spring-${c.kind}-${c.cyl}`]; const spBase = vi.seat.clone().add(vi.dir.clone().multiplyScalar(vi.len - 2.15));
    sp.basePos.copy(spBase); sp.baseQuat.copy(qFromY(vi.dir)); sp.obj.scale.set(1, Math.max(0.3, (1.45 - vlift) / 1.45), 1);
    const ra = byId[`rocker-${c.kind}-${c.cyl}`];
    const a = top.clone().add(c.dir.clone().multiplyScalar(0.15)), b = tip.clone().add(vi.dir.clone().multiplyScalar(0.12));
    const mid = a.clone().lerp(b, 0.42).add(c.dir.clone().multiplyScalar(0.55));
    const armA = between(l => new THREE.BoxGeometry(0.5, l, 0.42), a, mid), armB = between(l => new THREE.BoxGeometry(0.45, l, 0.38), mid, b);
    const hub = cyl(0.38, 0.55, 20); const axisDir = new THREE.Vector3().crossVectors(b.clone().sub(a), c.dir).normalize();
    hub.applyQuaternion(qFromY(axisDir)); hub.translate(mid.x, mid.y, mid.z);
    const padA = new THREE.SphereGeometry(0.22, 12, 8); padA.translate(a.x, a.y, a.z);
    setMeshes(ra, [[armA, M.steel], [armB, M.steel], [hub, M.steel], [padA, M.chrome]]);
    const rs = byId[`rshaft-${c.kind}-${c.cyl}`]; rs.basePos.copy(mid); rs.baseQuat.copy(qFromY(axisDir));
  });
  byId['timing-rotor'].basePos.set(4.22, CAMS[1].pos.y, CAMS[1].pos.z); byId['timing-rotor'].baseQuat.copy(rotX(CAMS[1].aDir - camPsi(CAMS[1], th)));
}

// ---------- Scene ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0d0f12);
const pmrem = new THREE.PMREMGenerator(renderer);
function studioEnv() { // dark studio with soft boxes: gives chrome and polished alloy real reflections
  const sc = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(44, 24, 44), new THREE.MeshBasicMaterial({ color: 0x2b2e33, side: THREE.BackSide })); room.position.y = 6; sc.add(room);
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(44, 44), new THREE.MeshBasicMaterial({ color: 0x3a3836 })); fl.rotation.x = -Math.PI / 2; fl.position.y = -5.9; sc.add(fl);
  const box = (w, h, pos, look, k, col = 0xffffff) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(k), side: THREE.DoubleSide })); m.position.copy(pos); m.lookAt(look); sc.add(m); };
  const O = v3(0, 4, 0);
  box(26, 14, v3(0, 17.8, 2), O, 5.0);                 // overhead softbox
  box(8, 16, v3(21.8, 7, 6), O, 3.2); box(6, 14, v3(21.8, 5, -10), O, 1.8);                 // right strip (cam side)
  box(8, 16, v3(-21.8, 7, -6), O, 2.6); box(6, 14, v3(-21.8, 5, 10), O, 1.6);               // left strip (primary side)
  box(24, 8, v3(4, 5, 21.8), O, 2.0);                 // front fill
  box(12, 4, v3(-4, 3, -21.8), O, 0.9, 0xffd2a8);     // warm back kicker
  box(3, 3, v3(15, 15, 15), O, 6.0);                  // small hot spot for specular glints
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + 0.3; box(9, 1.2, v3(Math.cos(a) * 21, 11 + (i % 2) * 3, Math.sin(a) * 21), O, 3.0); } // strip lights -> chrome banding
  const t = pmrem.fromScene(sc, 0.025).texture; return t;
}
scene.environment = studioEnv(); scene.environmentIntensity = 1.0;
const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(12, 26, 16);
key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -17, right: 17, top: 20, bottom: -14, near: 2, far: 80 }); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.03; key.shadow.radius = 4;
scene.add(key);
const rim = new THREE.DirectionalLight(0xffb27a, 0.55); rim.position.set(-14, 6, -12); scene.add(rim);
scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x202020, 0.25));
const grid = new THREE.Mesh(new THREE.CircleGeometry(30, 72), new THREE.MeshStandardMaterial({ color: 0x14171b, roughness: 0.92, metalness: 0 }));
grid.rotation.x = -Math.PI / 2; grid.position.y = -6.0; grid.receiveShadow = true; scene.add(grid);
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 500);
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true; controls.dampingFactor = 0.08; controls.minDistance = 3; controls.maxDistance = 120;
const root = new THREE.Group(); scene.add(root);
// ---- quality (High: soft shadows + GTAO ambient occlusion, Low: plain render for phones)
let composer = null, gtao = null;
function ensureComposer() {
  if (composer) return;
  const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 });
  composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
  gtao.output = GTAOPass.OUTPUT.Default; gtao.blendIntensity = 1.0;
  gtao.updateGtaoMaterial({ radius: 1.1, distanceExponent: 1.4, thickness: 1.6, scale: 1.0, samples: 16, distanceFallOff: 1.0 });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 16 });
  composer.addPass(gtao); composer.addPass(new OutputPass());
}
function applyQuality() {
  const hi = QUALITY.level === 'high'; QUALITY.shadows = hi; QUALITY.ao = hi;
  renderer.setPixelRatio(Math.min(devicePixelRatio, hi ? 2 : 1.5));
  key.castShadow = hi;
  parts.forEach(p => p.obj.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = hi; }));
  if (hi) ensureComposer();
  resize();
  const b = document.getElementById('qualityBtn'); if (b) { b.textContent = innerWidth <= 720 ? (hi ? '◆ HQ' : '◇ Fast') : (hi ? '◆ High quality' : '◇ Fast mode'); b.title = hi ? 'High quality: soft shadows + ambient occlusion. Tap for fast mode.' : 'Fast mode for phones. Tap for high quality (shadows + ambient occlusion).'; b.classList.toggle('active', hi); }
}

parts.forEach(p => root.add(p.obj));

const HOME = { pos: v3(34, 14, 30), target: v3(0, 5.5, -1) };
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 50 : 38; camera.updateProjectionMatrix();
  if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); } }
addEventListener('resize', resize); resize();

let camAnim = null;
function flyTo(pos, target, ms = 650) { camAnim = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, start: performance.now(), ms }; }
function frameObject(obj) {
  const box = new THREE.Box3().setFromObject(obj); const s = box.getBoundingSphere(new THREE.Sphere());
  const r = Math.max(s.radius, 0.6); const dist = r / Math.sin(THREE.MathUtils.degToRad(camera.fov) / 2) * (camera.aspect < 1 ? 1.7 : 1.2);
  const dir = camera.position.clone().sub(controls.target).normalize();
  const pos = s.center.clone().add(dir.clone().multiplyScalar(dist));
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(pos, s.center, Y));
  const up = Y.clone().applyQuaternion(q), right = XV.clone().applyQuaternion(q);
  const halfH = dist * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const shift = innerWidth <= 720 ? up.multiplyScalar(-halfH * 0.42) : right.multiplyScalar(halfH * camera.aspect * 0.28);
  flyTo(pos.add(shift), s.center.clone().add(shift));
}
function home(instant) { const p = HOME.pos.clone(); if (camera.aspect < 1) p.multiplyScalar(1.3); if (instant) { camera.position.copy(p); controls.target.copy(HOME.target); } else flyTo(p, HOME.target.clone()); }

// explode application
function applyTransforms() {
  const k = state.explode;
  parts.forEach(p => {
    const off = p.explodeVec.clone();
    if (p.explodeAxis) off.add(AX[p.explodeAxis].clone().multiplyScalar(p.explodeAmt || 0));
    p.obj.position.copy(p.basePos).addScaledVector(off, k);
    p.obj.quaternion.copy(p.baseQuat);
  });
}

// ---------- UI ----------
let SPEC = null; const specById = {}; const srcById = {};
let selected = null, isolated = null, hovered = null;
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function variantValue(s) {
  if (!s.byVariant) return s.value;
  const V = state.variant, keys = Object.keys(s.byVariant);
  const pick = keys.filter(k => k.startsWith(V));
  const rows = (pick.length ? pick : keys).map(k => `${k}: ${s.byVariant[k]}`);
  return (s.value ? s.value + ' — ' : '') + rows.join(' · ');
}
function renderInfo(p) {
  $('#infoSys').textContent = SYS[p.sys]; $('#infoName').textContent = p.name; $('#infoFn').textContent = p.fn;
  const used = new Set();
  $('#infoSpecs').innerHTML = (p.specs || []).map(id => specById[id]).filter(Boolean).map(s => {
    s.sources.forEach(x => used.add(x));
    return `<div class="spec"><div class="k"><span>${esc(s.label)}</span><span class="badge ${s.status === 'verified' ? 'ok' : 'warn'}">${s.status === 'verified' ? '✓ verified' : '⚠ unverified'}</span></div><div class="v">${esc(variantValue(s))}</div>${s.note ? `<div class="n">${esc(s.note)}</div>` : ''}<div class="n">Sources: ${s.sources.map(esc).join(', ')}</div></div>`;
  }).join('') || '<div class="spec n">No spec values are linked to this part. Its shape is illustrative.</div>';
  $('#infoSrc').innerHTML = used.size ? `<div class="src"><b>Sources</b>${[...used].map(id => srcById[id]).filter(Boolean).map(s => s.urls.length ? `<a href="${s.urls[0]}" target="_blank" rel="noopener">[${s.id}] ${esc(s.title)}</a>` : `<div>[${s.id}] ${esc(s.title)}</div>`).join('')}</div>` : '';
  $('#info').hidden = false;
}
function isolate(id) {
  const p = byId[id]; if (!p) return;
  isolated = id; selected = id;
  parts.forEach(q => q.obj.visible = q.id === id);
  grid.visible = false;
  $('#isoBar').hidden = false; $('#isoName').textContent = p.name; $('#list').hidden = true;
  renderInfo(p); highlightList(); applyTransforms(); frameObject(p.obj);
}
function showAll(keepCam) {
  isolated = null; selected = null; parts.forEach(q => q.obj.visible = true); grid.visible = true;
  $('#isoBar').hidden = true; $('#info').hidden = true; highlightList(); if (!keepCam) home();
}
function buildList() {
  const q = ($('#search').value || '').toLowerCase();
  const html = Object.entries(SYS).map(([k, label]) => {
    const items = parts.filter(p => p.sys === k && (!q || p.name.toLowerCase().includes(q)));
    if (!items.length) return '';
    return `<div class="grp">${label} <small>(${items.length})</small></div>` + items.map(p => `<button class="item" data-id="${p.id}"><span>${esc(p.name)}</span></button>`).join('');
  }).join('');
  $('#listBody').innerHTML = html || '<p class="muted">No matches</p>';
  highlightList();
}
function highlightList() { document.querySelectorAll('.item').forEach(b => b.classList.toggle('sel', b.dataset.id === selected)); }
$('#listBody').addEventListener('click', e => { const b = e.target.closest('.item'); if (b) isolate(b.dataset.id); });
$('#search').addEventListener('input', buildList);
$('#partsBtn').onclick = () => { $('#list').hidden = !$('#list').hidden; if (!$('#list').hidden && innerWidth <= 720) $('#info').hidden = true; };
$('#listClose').onclick = () => $('#list').hidden = true;
$('#infoClose').onclick = () => { $('#info').hidden = true; };
$('#backBtn').onclick = () => showAll();
$('#resetBtn').onclick = () => { state.explode = 0; $('#explode').value = 0; state.spinning = false; $('#crankBtn').textContent = '▶ Turn crank'; $('#crankBtn').classList.remove('active'); state.theta = TDC.front; updateKinematics(); showAll(true); home(); };
$('#explode').addEventListener('input', e => { state.explode = +e.target.value; applyTransforms();
  if (!isolated && !camAnim) { const want = HOME.pos.distanceTo(HOME.target) * (camera.aspect < 1 ? 1.3 : 1) * (1 + 0.95 * state.explode), d = camera.position.distanceTo(controls.target);
    const t = v3(0, 5.5 + 4.5 * state.explode, -1); const dirc = camera.position.clone().sub(controls.target);
    controls.target.copy(t); camera.position.copy(t).add(dirc.setLength(Math.max(d, want))); } });
$('#crankBtn').onclick = () => { state.spinning = !state.spinning; $('#crankBtn').textContent = state.spinning ? '❚❚ Stop crank' : '▶ Turn crank'; $('#crankBtn').classList.toggle('active', state.spinning); };
$('#variant').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; state.variant = b.dataset.v; document.querySelectorAll('#variant button').forEach(x => x.classList.toggle('on', x === b)); buildStatic(); updateKinematics(); applyTransforms(); if (selected) renderInfo(byId[selected]); });
$('#specBtn').onclick = () => { $('#specSheet').hidden = false; };
$('#qualityBtn').onclick = () => { QUALITY.level = QUALITY.level === 'high' ? 'low' : 'high'; try { localStorage.setItem('evoQ', QUALITY.level); } catch (e) {} applyQuality(); };
$('#specClose').onclick = () => { $('#specSheet').hidden = true; };
$('#specSheet').addEventListener('click', e => { if (e.target.id === 'specSheet') $('#specSheet').hidden = true; });
addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('#specSheet').hidden) $('#specSheet').hidden = true; else if (isolated) showAll(); } });

function renderSpecTable() {
  const sysName = { engine: 'Engine', dims: 'Bore / stroke / displacement', bottom: 'Bottom end', top: 'Cylinders & pistons', head: 'Heads', valvetrain: 'Valve train', oil: 'Lubrication', ignition: 'Ignition', fuel: 'Fuel', drive: 'Primary / drive' };
  let cur = null, html = '<table><tr><th>Spec</th><th>Value</th><th>Status</th><th>Sources</th></tr>';
  SPEC.specs.forEach(s => {
    if (s.system !== cur) { cur = s.system; html += `<tr><th colspan="4" style="padding-top:14px">${sysName[cur] || cur}</th></tr>`; }
    const val = (s.value || '') + (s.byVariant ? (s.value ? '<br>' : '') + Object.entries(s.byVariant).map(([k, v]) => `<b>${esc(k)}</b>: ${esc(v)}`).join('<br>') : '');
    html += `<tr><td>${esc(s.label)}</td><td>${val}${s.note ? `<div class="muted" style="font-size:11.5px">${esc(s.note)}</div>` : ''}</td><td><span class="badge ${s.status === 'verified' ? 'ok' : 'warn'}">${s.status === 'verified' ? '✓ verified' : '⚠ unverified'}</span></td><td>${s.sources.map(id => { const x = srcById[id]; return x && x.urls[0] ? `<a href="${x.urls[0]}" target="_blank" rel="noopener" title="${esc(x.title)}">${id}</a>` : id; }).join(', ')}</td></tr>`;
  });
  html += '</table><h3 style="margin-top:18px">Sources</h3>' + SPEC.sources.map(s => `<div class="src" style="margin:4px 0"><b>${s.id}</b>: ${esc(s.title)} ${s.urls.map(u => `<a style="display:inline" href="${u}" target="_blank" rel="noopener">${esc(u)}</a>`).join(' ')}</div>`).join('');
  html += '<p class="muted" style="margin-top:14px">The 3D model is procedural. Real dimensions are used for bore, stroke, rod length (6.926 in), piston pin, valve heads, cylinder length and deck height, the 45° V angle, and the factory cam numbering. Cam-chest layout (four cams in an arch over the pinion, #2 carrying the 36T drive gear and the ignition rotor), the 1991-03 oil-hose routing, the 11-fin barrels, the three-piece rocker boxes, the nosecone points cover, the two-dome primary cover with five-screw derby and two-screw inspection cover, and the stock oval air cleaner were modeled from reference photos (listed in README). Exact case, cover and fin contours, fastener counts, and the animated valve timing remain approximations.</p>';
  $('#specTable').innerHTML = html;
}

// picking
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let down = null;
canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', e => {
  if (!down) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); const dt = performance.now() - down.t; down = null;
  if (moved > 6 || dt > 600) return;
  const hit = pick(e); if (hit) { if (isolated === hit) frameObject(byId[hit].obj); else isolate(hit); }
});
canvas.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse' || down) return; const h = pick(e); if (h !== hovered) { setHover(h); } });
function pick(e) {
  const r = canvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(parts.filter(p => p.obj.visible).map(p => p.obj), true);
  return hits.length ? hits[0].object.userData.partId : null;
}
const hoverMats = new Map();
function setHover(id) {
  if (hovered) byId[hovered]?.obj.children.forEach(m => { if (hoverMats.has(m)) { m.material = hoverMats.get(m); hoverMats.delete(m); } });
  hovered = id; canvas.style.cursor = id ? 'pointer' : 'default';
  if (id && !isolated) byId[id].obj.children.forEach(m => { hoverMats.set(m, m.material); const hm = m.material.clone(); if (m.material.onBeforeCompile) { hm.onBeforeCompile = m.material.onBeforeCompile; const k = m.material.customProgramCacheKey(); hm.customProgramCacheKey = () => k + 'h'; } hm.emissive = new THREE.Color(0xff7a1a); hm.emissiveIntensity = 0.35; m.material = hm; });
}

// loop
let last = performance.now();
function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (state.spinning) { state.theta += dt * 2.2; updateKinematics(); applyTransforms(); }
  if (camAnim) { const t = Math.min(1, (now - camAnim.start) / camAnim.ms), e = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, e); controls.target.lerpVectors(camAnim.t0, camAnim.t1, e); if (t >= 1) camAnim = null; }
  controls.update(); if (QUALITY.ao && composer) composer.render(); else renderer.render(scene, camera); requestAnimationFrame(tick);
}

async function init() {
  try { SPEC = await (await fetch('specs.json')).json(); } catch (e) { SPEC = { specs: [], sources: [] }; console.warn('specs.json failed', e); }
  SPEC.specs.forEach(s => specById[s.id] = s); SPEC.sources.forEach(s => srcById[s.id] = s);
  buildStatic(); updateKinematics(); applyTransforms(); applyQuality(); home(true); buildList(); renderSpecTable();
  $('#loading').remove(); setTimeout(() => $('#hint').style.opacity = 0, 6000);
  requestAnimationFrame(tick);
}
// test hooks
window.__evo = { parts, byId, isolate, showAll, state, QUALITY, view: (p, t) => { camAnim = null; camera.position.set(...p); controls.target.set(...t); controls.update(); }, setQuality: l => { QUALITY.level = l; applyQuality(); }, setExplode: k => { const el = $('#explode'); el.value = k; el.dispatchEvent(new Event('input')); }, setVariant: v => document.querySelector(`#variant button[data-v="${v}"]`).click(), renderer };
init();
