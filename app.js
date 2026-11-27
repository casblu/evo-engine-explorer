import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';

// ---------- Units: inches. World axes: +X = right (cam/gearcase side), +Y = up, +Z = forward ----------
const D = {
  stroke: 3.812, rod: 6.926, compH: 1.21, deck: 4.65, cylLen: 5.375,
  bore: { '883': 3.000, '1200': 3.498 },
  valve: { '883': { in: 1.585, ex: 1.350 }, '1200': { in: 1.715, ex: 1.480 } },
  pin: 0.792, linerOD: 3.60, finR: 2.75, camX: 3.15,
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
const M = {
  alu: new THREE.MeshStandardMaterial({ color: 0xa9b0b8, metalness: 0.85, roughness: 0.34 }),
  aluCast: new THREE.MeshStandardMaterial({ color: 0x80868d, metalness: 0.7, roughness: 0.55 }),
  black: new THREE.MeshStandardMaterial({ color: 0x24272c, metalness: 0.35, roughness: 0.5 }),
  chrome: new THREE.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 1.0, roughness: 0.14 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x9aa2ab, metalness: 0.9, roughness: 0.3 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x4b5058, metalness: 0.8, roughness: 0.45 }),
  iron: new THREE.MeshStandardMaterial({ color: 0x5d5f63, metalness: 0.7, roughness: 0.6 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xc8a25a, metalness: 0.9, roughness: 0.3 }),
  copper: new THREE.MeshStandardMaterial({ color: 0xc77b4b, metalness: 0.9, roughness: 0.35 }),
  rubber: new THREE.MeshStandardMaterial({ color: 0x151618, metalness: 0.0, roughness: 0.85 }),
  ceramic: new THREE.MeshStandardMaterial({ color: 0xf1efe8, metalness: 0.0, roughness: 0.35 }),
  orange: new THREE.MeshStandardMaterial({ color: 0xff7a1a, metalness: 0.3, roughness: 0.4 }),
  spring: new THREE.MeshStandardMaterial({ color: 0x3e4a57, metalness: 0.85, roughness: 0.35 }),
};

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
  { n: 1, cyl: 'rear', kind: 'exhaust', yz: [2.0, -2.53] },
  { n: 2, cyl: 'rear', kind: 'intake', yz: [1.36, -0.634] },
  { n: 3, cyl: 'front', kind: 'intake', yz: [1.6, 1.35] },
  { n: 4, cyl: 'front', kind: 'exhaust', yz: [2.25, 3.24] },
];
const TDC = { front: THREE.MathUtils.degToRad(22.5), rear: THREE.MathUtils.degToRad(22.5 + 315) }; // compression TDC crank angles (720° cycle)
CAMS.forEach(c => {
  const T = TDC[c.cyl] + 2 * Math.PI; // overlap TDC
  c.center = T + THREE.MathUtils.degToRad(c.kind === 'intake' ? 105 : -105);
  c.pos = v3(D.camX, c.yz[0], c.yz[1]);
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
    const mesh = new THREE.Mesh(merged, m); mesh.userData.partId = p.id; mesh.castShadow = false; p.obj.add(mesh);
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

// ---------- Builders ----------
function buildStatic() {
  const V = state.variant, bore = D.bore[V];
  // cases
  setMeshes(byId['case-left'], [[sideExtrude(CASE_PTS, -3.1, -0.02, 0.25), M.alu]]);
  const camHoleless = sideExtrude(CASE_PTS, 0.02, 2.35, 0.2);
  const chestPts = [[-3.8, 1.9], [-2.6, 3.4], [0.2, 3.0], [2.2, 3.6], [4.3, 3.9], [5.6, 2.6], [5.6, 0.4], [3.2, -1.4], [0.6, -1.6], [-2.6, -1.4], [-4.0, 0.2]];
  const cz = chestPts.reduce((a, p) => a + p[0], 0) / chestPts.length, cy = chestPts.reduce((a, p) => a + p[1], 0) / chestPts.length;
  const hole = new THREE.Path(chestPts.map(p => new THREE.Vector2(cz + (p[0] - cz) * 0.86, cy + (p[1] - cy) * 0.8)).reverse());
  const chest = sideExtrude(chestPts, 2.3, 3.45, 0.05, [hole]);
  setMeshes(byId['case-right'], [[camHoleless, M.alu], [chest, M.aluCast]]);
  // cam cover with ribs
  const ccPts = [[-4.0, 1.9], [-2.7, 3.55], [0.2, 3.15], [2.2, 3.8], [4.3, 4.1], [5.8, 2.7], [5.8, 0.3], [3.3, -1.6], [0.6, -1.8], [-2.7, -1.6], [-4.2, 0.2]];
  setMeshes(byId['cam-cover'], [[sideExtrude(ccPts, 3.45, 4.05, 0.22), M.chrome]]);
  // flywheel halves (built at origin; rotated by kin)
  const fw = (x0, x1, shaftTo, shaftR) => {
    const disc = cyl(4.0, x1 - x0, 64); disc.rotateZ(Math.PI / 2); disc.translate((x0 + x1) / 2, 0, 0);
    const shaft = cyl(shaftR, Math.abs(shaftTo - (x0 + x1) / 2), 24); shaft.rotateZ(Math.PI / 2); shaft.translate((shaftTo + (x0 + x1) / 2) / 2, 0, 0);
    const hub = cyl(1.4, x1 - x0 + 0.3, 32); hub.rotateZ(Math.PI / 2); hub.translate((x0 + x1) / 2, 0, 0);
    return [[disc, M.steel], [shaft, M.steel], [hub, M.dark]];
  };
  setMeshes(byId['flywheel-left'], fw(-1.75, -0.62, -4.4, 0.6));
  setMeshes(byId['flywheel-right'], fw(0.62, 1.75, 3.3, 0.5));
  const cp = cyl(0.62, 3.7, 32); cp.rotateZ(Math.PI / 2);
  setMeshes(byId['crank-pin'], [[cp, M.chrome]]);
  setMeshes(byId['pinion-gear'], [[ (() => { const g = gearGeo(0.5, 0.4, 18, 0.055); g.translate(2.65, 0, 0); return g; })(), M.steel ]]);
  // rods built along +Y from big end at 0 to small end at L
  const L = D.rod;
  const rodBlade = [], rodFork = [];
  { const beam = new THREE.BoxGeometry(0.42, L - 1.6, 0.85); beam.translate(0, L / 2, 0); rodBlade.push([beam, M.steel]);
    const big = cyl(0.95, 0.5, 32); big.rotateZ(Math.PI / 2); rodBlade.push([big, M.steel]);
    const small = cyl(0.62, 0.5, 24); small.rotateZ(Math.PI / 2); small.translate(0, L, 0); rodBlade.push([small, M.steel]);
    const bush = cyl(0.4, 0.52, 20); bush.rotateZ(Math.PI / 2); bush.translate(0, L, 0); rodBlade.push([bush, M.brass]); }
  { const beam = new THREE.BoxGeometry(0.5, L - 1.6, 0.9); beam.translate(0, L / 2 + 0.3, 0); rodFork.push([beam, M.steel]);
    [-0.44, 0.44].forEach(x => { const prong = cyl(1.0, 0.36, 32); prong.rotateZ(Math.PI / 2); prong.translate(x, 0, 0); rodFork.push([prong, M.steel]);
      const leg = new THREE.BoxGeometry(0.3, 1.6, 0.9); leg.translate(x * 0.85, 1.0, 0); rodFork.push([leg, M.steel]); });
    const small = cyl(0.62, 0.95, 24); small.rotateZ(Math.PI / 2); small.translate(0, L, 0); rodFork.push([small, M.steel]);
    const bush = cyl(0.4, 0.97, 20); bush.rotateZ(Math.PI / 2); bush.translate(0, L, 0); rodFork.push([bush, M.brass]); }
  setMeshes(byId['rod-front'], rodBlade); setMeshes(byId['rod-rear'], rodFork);

  cylNames.forEach(cn => {
    // piston (local: along +Y, wrist-pin center at 0)
    const pr = bore / 2 - 0.004, top = D.compH, h = 2.35;
    const crown = cyl(pr, h, 48); crown.translate(0, top - h / 2, 0);
    const grooves = [0.22, 0.42, 0.66].map(a => { const t = new THREE.TorusGeometry(pr, 0.018, 6, 48); t.rotateX(Math.PI / 2); t.translate(0, top - a, 0); return t; });
    const boss = cyl(0.62, bore - 0.3, 24); boss.rotateZ(Math.PI / 2);
    setMeshes(byId[`piston-${cn}`], [[crown, M.alu], ...grooves.map(g => [g, M.dark]), [boss, M.aluCast]]);
    const wp = cyl(D.pin / 2, bore - 0.25, 24); wp.rotateZ(Math.PI / 2);
    setMeshes(byId[`wristpin-${cn}`], [[wp, M.chrome]]);
    [0.22, 0.42, 0.66].forEach((a, i) => {
      const id = `ring-${['top', 'second', 'oil'][i]}-${cn}`;
      const geos = i < 2 ? [new THREE.TorusGeometry(bore / 2 + 0.006, 0.035, 8, 64)] : [-0.05, 0, 0.05].map(o => { const g = new THREE.TorusGeometry(bore / 2 + 0.006, i === 2 && o === 0 ? 0.03 : 0.02, 6, 64); g.translate(0, 0, o); return g; });
      setMeshes(byId[id], geos.map(g => { g.rotateX(Math.PI / 2); g.translate(0, top - a, 0); return [g, i === 2 ? M.dark : M.iron]; }));
    });
    // liner & barrel (world placed via axis)
    const tubeLathe = (ri, ro, a0, a1) => new THREE.LatheGeometry([new THREE.Vector2(ri, a0), new THREE.Vector2(ro, a0), new THREE.Vector2(ro, a1), new THREE.Vector2(ri, a1), new THREE.Vector2(ri, a0)], 48);
    setMeshes(byId[`liner-${cn}`], [[toAxis(tubeLathe(bore / 2, D.linerOD / 2, D.deck - 0.5, D.cylTop), cn), M.iron]]);
    const barrel = [];
    barrel.push([toAxis(tubeLathe(D.linerOD / 2 + 0.002, 2.0, D.deck, D.cylTop), cn), M.aluCast]);
    for (let a = D.deck + 0.55; a < D.cylTop - 0.3; a += 0.43) barrel.push([toAxis(tubeLathe(1.95, D.finR, a - 0.05, a + 0.05), cn), M.alu]);
    barrel.push([toAxis(tubeLathe(D.linerOD / 2 + 0.002, 2.25, D.deck, D.deck + 0.35), cn), M.aluCast]);
    barrel.push([toAxis(tubeLathe(D.linerOD / 2 + 0.002, 2.3, D.cylTop - 0.3, D.cylTop), cn), M.aluCast]);
    setMeshes(byId[`cylinder-${cn}`], barrel);
    // head: finned block, local frame: Y=axis, X=world X, Z=OUT
    const headQ = headQuat(cn), zs = ZS(cn);
    const headG = [];
    const hb = roundedBox(4.7, 2.9, 5.0, 0.5); hb.translate(0.15, D.headBase + 1.45, 0); headG.push(hb);
    for (let a = D.headBase + 0.35; a < D.headTop - 0.25; a += 0.42) { const f = roundedBox(5.6, 0.1, 5.8, 0.7); f.translate(0.15, a, 0); headG.push(f); }
    const port = cyl(0.85, 1.3, 24); port.rotateZ(Math.PI / 2); port.translate(2.6, D.headBase + 1.3, -0.9 * zs); // intake port toward +X, inward(-Z local)
    const exPort = cyl(0.85, 1.2, 24); exPort.rotateX(Math.PI / 2); exPort.translate(0.8, D.headBase + 1.1, 2.8 * zs);
    setMeshes(byId[`head-${cn}`], [...headG.map(g => [g.applyQuaternion(headQ), M.alu]), [port.applyQuaternion(headQ), M.aluCast], [exPort.applyQuaternion(headQ), M.aluCast]]);
    // spark plug on left side
    { const body = cyl(0.42, 1.0, 6); const ins = cyl(0.25, 1.1, 20); ins.translate(0, 1.0, 0); const term = cyl(0.12, 0.3, 12); term.translate(0, 1.7, 0);
      const pq = new THREE.Quaternion().setFromUnitVectors(Y, v3(-1, 0.35, 0).normalize());
      const pos = onAxis(cn, D.headBase + 1.0, 0.2, -2.25);
      const g = [[body, M.steel], [ins, M.ceramic], [term, M.steel]].map(([geo, m]) => { geo.applyQuaternion(pq); geo.translate(pos.x, pos.y, pos.z); return [geo, m]; });
      setMeshes(byId[`plug-${cn}`], g); }
    // rocker boxes
    const rb = (a0, h, w, d, mat, rr) => { const g = roundedBox(w, h, d, rr); g.translate(0.55, a0 + h / 2, 0.15 * zs); return [g.applyQuaternion(headQ), mat]; };
    setMeshes(byId[`rbox-lower-${cn}`], [rb(D.headTop, 0.75, 5.6, 5.0, M.alu, 0.35)]);
    setMeshes(byId[`rbox-middle-${cn}`], [rb(D.headTop + 0.75, 0.85, 5.7, 5.1, M.alu, 0.3)]);
    setMeshes(byId[`rbox-cover-${cn}`], [rb(D.headTop + 1.6, 0.55, 5.5, 4.9, M.chrome, 0.27)]);
    { const g = cyl(0.5, 0.08, 24); g.translate(0, D.headTop + 1.15, 0); g.translate(0, 0, 0);
      const p = onAxis(cn, 0, -1.6, 1.4); g.applyQuaternion(qFromY(AX[cn])); g.translate(p.x, p.y, p.z);
      setMeshes(byId[`umbrella-${cn}`], [[g, M.rubber]]); }
    ['intake', 'exhaust'].forEach(kind => {
      const vi = valveInfo(cn, kind), vd = D.valve[V][kind === 'intake' ? 'in' : 'ex'];
      const stem = cyl(0.155, vi.len, 16); stem.translate(0, vi.len / 2, 0);
      const headv = cyl(vd / 2, 0.12, 40, 0.2); headv.translate(0, 0.06, 0); // tulip
      setMeshes(byId[`valve-${kind}-${cn}`], [[stem, M.steel], [headv, kind === 'exhaust' ? M.dark : M.steel]]);
      const sp = helix(0.62, 0, 1.45, 6, 0.07); const cap_ = cyl(0.68, 0.12, 24); cap_.translate(0, 1.5, 0);
      setMeshes(byId[`spring-${kind}-${cn}`], [[sp, M.spring], [cap_, M.steel]]);
      const sh = cyl(0.22, 1.4, 16); setMeshes(byId[`rshaft-${kind}-${cn}`], [[sh, M.chrome]]);
    });
  });
  // cams (local at cam center, axis X)
  CAMS.forEach(c => {
    const gear = gearGeo(1.0, 0.4, 36, 0.055); gear.translate(2.65 - D.camX, 0, 0);
    const pts = []; for (let i = 0; i < 96; i++) { const psi = i / 96 * Math.PI * 2, r = lobeR(psi); pts.push([Math.sin(psi) * r, Math.cos(psi) * r]); }
    const lobe = sideExtrude(pts, -0.22, 0.22, 0.03);
    const shaft = cyl(0.3, 1.6, 20); shaft.rotateZ(Math.PI / 2); shaft.translate(0.1, 0, 0);
    const list = [[gear, M.steel], [lobe, M.dark], [shaft, M.steel]];
    if (c.n === 2) { const ext = cyl(0.25, 1.4, 16); ext.rotateZ(Math.PI / 2); ext.translate(1.0, 0, 0); list.push([ext, M.steel]); }
    setMeshes(byId[`cam-${c.n}`], list);
    // lifter local: roller center at 0, body up +Y
    const body = cyl(0.3655, 2.0, 24); body.translate(0, 1.2, 0);
    const roller = cyl(0.4275, 0.36, 24); roller.rotateZ(Math.PI / 2);
    const fork = new THREE.BoxGeometry(0.5, 0.7, 0.55); fork.translate(0, 0.3, 0);
    setMeshes(byId[`lifter-${c.n}`], [[body, M.steel], [roller, M.chrome], [fork, M.dark]]);
    const top = pushrodTop(c), bot = c.pos.clone().add(c.dir.clone().multiplyScalar(camBase + 0.4275 + 2.25));
    const tube1 = between(l => cyl(0.36, l, 20), bot.clone().add(c.dir.clone().multiplyScalar(0.3)), bot.clone().lerp(top, 0.55));
    const tube2 = between(l => cyl(0.32, l, 20), bot.clone().lerp(top, 0.5), top.clone().sub(c.dir.clone().multiplyScalar(0.9)));
    setMeshes(byId[`ptube-${c.n}`], [[tube1, M.chrome], [tube2, M.chrome]]);
    { const g = cyl(0.17, 1, 12); g.translate(0, 0.5, 0); setMeshes(byId[`pushrod-${c.n}`], [[g, M.chrome]]); }
  });
  // oil pump
  const opC = v3(2.9, -3.1, -3.9);
  { const b = roundedBox(1.7, 2.0, 2.6, 0.25); b.translate(opC.x, opC.y, opC.z);
    const fit1 = cyl(0.18, 0.9, 12); fit1.rotateX(Math.PI / 2); fit1.translate(opC.x + 0.3, opC.y + 0.4, opC.z - 1.6);
    const fit2 = fit1.clone(); fit2.translate(0, -0.8, 0);
    setMeshes(byId['oil-pump'], [[b, M.aluCast], [fit1, M.brass], [fit2, M.brass]]); }
  const gerotor = (x, inner) => { const outer = []; const N = 5, n2 = 4; const o = [];
    for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2; const r = 0.72 + 0.07 * Math.cos(N * a); o.push([Math.sin(a) * r, Math.cos(a) * r]); }
    const ringG = sideExtrude([[0.95, 0], ...Array.from({ length: 48 }, (_, i) => { const a = i / 47 * Math.PI * 2; return [Math.sin(a) * 0.95, Math.cos(a) * 0.95]; })], x - 0.2, x + 0.2, 0.02);
    const inn = []; for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2; const r = 0.5 + 0.1 * Math.cos(n2 * a); inn.push([Math.sin(a) * r + 0.06, Math.cos(a) * r]); }
    const ig = sideExtrude(inn, x - 0.2, x + 0.2, 0.02); const og = sideExtrude(o, x - 0.21, x + 0.21, 0.02);
    [ig, og].forEach(g => g.translate(0, opC.y, opC.z));
    return [[og, M.steel], [ig, inner]]; };
  setMeshes(byId['gerotor-feed'], gerotor(opC.x + 0.3, M.brass));
  setMeshes(byId['gerotor-scav'], gerotor(opC.x - 0.3, M.copper));
  { const f = cyl(1.25, 2.6, 40); f.rotateX(Math.PI / 2); const q = new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), v3(0.15, -0.8, 0.6).normalize()); f.applyQuaternion(q); f.translate(2.3, -3.2, 5.6);
    setMeshes(byId['oil-filter'], [[f, M.black]]); }
  // ignition
  const c2 = CAMS[1].pos;
  { const r = cyl(0.55, 0.35, 32); r.rotateZ(Math.PI / 2); const slot = new THREE.BoxGeometry(0.37, 0.3, 0.5); slot.translate(0, 0.45, 0);
    setMeshes(byId['timing-rotor'], [[r, M.steel], [slot, M.dark]]); }
  { const p = cyl(1.05, 0.12, 36); p.rotateZ(Math.PI / 2); p.translate(4.25, c2.y, c2.z); const s = new THREE.BoxGeometry(0.3, 0.5, 0.35); s.translate(4.25, c2.y + 0.75, c2.z);
    setMeshes(byId['sensor-plate'], [[p, M.black], [s, M.orange]]); }
  { const cv = cyl(1.3, 0.3, 40); cv.rotateZ(Math.PI / 2); cv.translate(4.45, c2.y, c2.z); setMeshes(byId['ign-cover'], [[cv, M.chrome]]); }
  // fuel
  const intakePort = cn => onAxis(cn, D.headBase + 1.3, -0.9).add(v3(3.2, 0, 0));
  const carbP = v3(5.4, (intakePort('front').y + intakePort('rear').y) / 2 + 0.4, 0);
  { const body = roundedBox(2.2, 2.7, 2.4, 0.35); body.translate(carbP.x, carbP.y, carbP.z);
    const bore_ = cyl(0.8, 2.6, 32); bore_.rotateZ(Math.PI / 2); bore_.translate(carbP.x + 0.3, carbP.y, carbP.z);
    const bowl = roundedBox(1.9, 1.1, 2.0, 0.3); bowl.translate(carbP.x, carbP.y - 1.9, carbP.z);
    const top = cyl(1.05, 0.7, 32); top.translate(carbP.x, carbP.y + 1.6, carbP.z);
    const enr = cyl(0.15, 1.0, 12); enr.rotateX(Math.PI / 2); enr.translate(carbP.x - 0.5, carbP.y - 0.4, carbP.z + 1.5);
    setMeshes(byId['carb'], [[body, M.aluCast], [bore_, M.alu], [bowl, M.aluCast], [top, M.alu], [enr, M.black]]); }
  { const pts = cn => { const ip = intakePort(cn); return new THREE.CatmullRomCurve3([v3(carbP.x - 1.1, carbP.y, 0), v3(carbP.x - 1.8, carbP.y - 0.1, ip.z * 0.35), v3(ip.x + 0.2, ip.y, ip.z * 0.85), ip]); };
    const list = cylNames.map(cn => [new THREE.TubeGeometry(pts(cn), 24, 0.72, 20, false), M.alu]);
    const fl = cyl(1.1, 0.3, 32); fl.rotateZ(Math.PI / 2); fl.translate(carbP.x - 1.15, carbP.y, 0); list.push([fl, M.alu]);
    setMeshes(byId['manifold'], list); }
  { const v = cyl(0.35, 1.2, 20); v.rotateX(Math.PI / 2); v.translate(carbP.x - 1.9, carbP.y + 1.25, 0); const h = cyl(0.06, 1.0, 8); h.translate(carbP.x - 1.9, carbP.y + 0.7, 0.3);
    setMeshes(byId['voes'], [[v, M.black], [h, M.rubber]]); }
  // primary
  const ES = { y: 0, z: 0, r: 0.375 / Math.sin(Math.PI / 35) / 2 }, CS = { y: -0.6, z: -6.9, r: 0.375 / Math.sin(Math.PI / 56) / 2 };
  { const g = gearGeo(ES.r, 0.9, 35, 0.09); g.translate(-5.0, 0, 0); const hub = cyl(0.9, 1.4, 24); hub.rotateZ(Math.PI / 2); hub.translate(-5.0, 0, 0);
    setMeshes(byId['engine-sprocket'], [[g, M.steel], [hub, M.dark]]); }
  { const g = gearGeo(CS.r, 0.9, 56, 0.09); g.translate(-5.0, 0, 0); const basket = cyl(CS.r - 0.25, 1.6, 64); basket.rotateZ(Math.PI / 2); basket.translate(-4.0, 0, 0);
    const plates = []; for (let i = 0; i < 6; i++) { const p = cyl(CS.r - 0.6, 0.08, 48); p.rotateZ(Math.PI / 2); p.translate(-5.6 - i * 0.14, 0, 0); plates.push([p, i % 2 ? M.dark : M.brass]); }
    const ring = new THREE.TorusGeometry(CS.r - 0.15, 0.12, 8, 64); ring.rotateY(Math.PI / 2); ring.translate(-3.25, 0, 0);
    setMeshes(byId['clutch'], [[g, M.steel], [basket, M.aluCast], [ring, M.steel], ...plates]); }
  { // chain path: tangent lines + arcs around ES and CS
    const p1 = v3(0, ES.y, ES.z), p2 = v3(0, CS.y, CS.z); const dz = p2.z - p1.z, dy = p2.y - p1.y, dist = Math.hypot(dz, dy); const base = Math.atan2(dy, dz); const alpha = Math.acos((ES.r - CS.r) / dist);
    const pts = []; const arc = (c, r, a0, a1) => { const n = 40; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([c.z + r * Math.cos(a), c.y + r * Math.sin(a)]); } };
    arc(p1, ES.r + 0.05, base + alpha, base + 2 * Math.PI - alpha); arc(p2, CS.r + 0.05, base - alpha, base + alpha);
    const curve = new THREE.CatmullRomCurve3(pts.map(([z, y]) => v3(0, y, z)), true);
    const list = [-0.25, 0, 0.25].map(x => { const g = new THREE.TubeGeometry(curve, 240, 0.1, 6, true); g.translate(-5.0 + x, 0, 0); return [g, M.dark]; });
    const sides = [-0.38, 0.38].map(x => { const g = new THREE.TubeGeometry(curve, 240, 0.05, 4, true); g.translate(-5.0 + x, 0, 0); return [g, M.steel]; });
    setMeshes(byId['primary-chain'], [...list, ...sides]); CS.c = p2; }
  { const pts = []; const r1 = ES.r + 0.9, r2 = CS.r + 0.9; const p1 = v3(0, 0, 0), p2 = v3(0, CS.y, CS.z);
    const dz = p2.z - p1.z, dy = p2.y - p1.y, dist = Math.hypot(dz, dy), base = Math.atan2(dy, dz), alpha = Math.acos((r1 - r2) / dist);
    const arc = (c, r, a0, a1) => { for (let i = 0; i <= 30; i++) { const a = a0 + (a1 - a0) * i / 30; pts.push([c.z + r * Math.cos(a), c.y + r * Math.sin(a)]); } };
    arc(p1, r1, base + alpha, base + 2 * Math.PI - alpha); arc(p2, r2, base - alpha, base + alpha);
    setMeshes(byId['primary-cover'], [[sideExtrude(pts, -7.0, -6.2, 0.3), M.chrome]]); }
  { const s = cyl(1.25, 4.2, 40); s.rotateZ(Math.PI / 2); s.translate(3.4, 1.2, -7.6); const end = cyl(1.3, 0.4, 40); end.rotateZ(Math.PI / 2); end.translate(5.6, 1.2, -7.6);
    const sol = cyl(0.6, 2.6, 24); sol.rotateZ(Math.PI / 2); sol.translate(3.0, 2.6, -7.0);
    setMeshes(byId['starter'], [[s, M.black], [end, M.alu], [sol, M.black]]); }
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
    const cam = byId[`cam-${c.n}`]; cam.basePos.copy(c.pos); cam.baseQuat.copy(rotX(c.aDir - psi));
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
  byId['timing-rotor'].basePos.set(3.95, CAMS[1].pos.y, CAMS[1].pos.z); byId['timing-rotor'].baseQuat.copy(rotX(CAMS[1].aDir - camPsi(CAMS[1], th)));
}

// ---------- Scene ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.9;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0d0f12);
const pmrem = new THREE.PMREMGenerator(renderer); scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.55;
const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(10, 20, 14); scene.add(key);
const rim = new THREE.DirectionalLight(0xffa060, 0.6); rim.position.set(-14, 6, -12); scene.add(rim);
scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x202020, 0.35));
const grid = new THREE.Mesh(new THREE.CircleGeometry(26, 64), new THREE.MeshStandardMaterial({ color: 0x101317, roughness: 1, metalness: 0 }));
grid.rotation.x = -Math.PI / 2; grid.position.y = -7.5; scene.add(grid);
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 500);
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true; controls.dampingFactor = 0.08; controls.minDistance = 3; controls.maxDistance = 120;
const root = new THREE.Group(); scene.add(root);
parts.forEach(p => root.add(p.obj));

const HOME = { pos: v3(34, 14, 30), target: v3(0, 5.5, -1) };
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 50 : 38; camera.updateProjectionMatrix(); }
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
  html += '<p class="muted" style="margin-top:14px">The 3D model is procedural. Real dimensions are used for bore, stroke, rod length (6.926 in), piston pin, valve heads, cylinder length and deck height, the 45° V angle, and the factory cam numbering. Head, case, and cover shapes, cam-gear placement, and the animated valve timing are illustrative approximations.</p>';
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
  if (id && !isolated) byId[id].obj.children.forEach(m => { hoverMats.set(m, m.material); const hm = m.material.clone(); hm.emissive = new THREE.Color(0xff7a1a); hm.emissiveIntensity = 0.35; m.material = hm; });
}

// loop
let last = performance.now();
function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (state.spinning) { state.theta += dt * 2.2; updateKinematics(); applyTransforms(); }
  if (camAnim) { const t = Math.min(1, (now - camAnim.start) / camAnim.ms), e = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, e); controls.target.lerpVectors(camAnim.t0, camAnim.t1, e); if (t >= 1) camAnim = null; }
  controls.update(); renderer.render(scene, camera); requestAnimationFrame(tick);
}

async function init() {
  try { SPEC = await (await fetch('specs.json')).json(); } catch (e) { SPEC = { specs: [], sources: [] }; console.warn('specs.json failed', e); }
  SPEC.specs.forEach(s => specById[s.id] = s); SPEC.sources.forEach(s => srcById[s.id] = s);
  buildStatic(); updateKinematics(); applyTransforms(); home(true); buildList(); renderSpecTable();
  $('#loading').remove(); setTimeout(() => $('#hint').style.opacity = 0, 6000);
  requestAnimationFrame(tick);
}
// test hooks
window.__evo = { parts, byId, isolate, showAll, state, setExplode: k => { const el = $('#explode'); el.value = k; el.dispatchEvent(new Event('input')); }, setVariant: v => document.querySelector(`#variant button[data-v="${v}"]`).click(), renderer };
init();
