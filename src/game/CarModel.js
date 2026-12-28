import * as THREE from 'three';

// An original open-wheel racing car, built from code. Axes: x forward, y up,
// z across. About 47 long and 22 wide, the same footprint as the physics car.

/**
 * Skin stretched over a row of cross-sections along the car. Each section is
 * { x, z, w, lo, hi }: position along the car, sideways centre, half width,
 * bottom and top height. `p` shapes the outline: 2 is an ellipse, higher is boxier.
 */
function loft(sections, p = 2.6, seg = 14) {
  const pos = [];
  const idx = [];
  const ring = (s) => {
    const cy = (s.lo + s.hi) / 2;
    const ry = (s.hi - s.lo) / 2;
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const c = Math.cos(a);
      const n = Math.sin(a);
      pos.push(s.x, cy + Math.sign(n) * Math.abs(n) ** (2 / p) * ry, (s.z || 0) + Math.sign(c) * Math.abs(c) ** (2 / p) * s.w);
    }
  };
  sections.forEach(ring);
  for (let k = 0; k < sections.length - 1; k++) {
    for (let i = 0; i < seg; i++) {
      const a = k * seg + i;
      const b = k * seg + ((i + 1) % seg);
      idx.push(a, a + seg, b, b, a + seg, b + seg);
    }
  }
  // Close both ends on a centre point.
  for (const [k, flip] of [[0, false], [sections.length - 1, true]]) {
    const s = sections[k];
    const c = pos.length / 3;
    pos.push(s.x, (s.lo + s.hi) / 2, s.z || 0);
    for (let i = 0; i < seg; i++) {
      const a = k * seg + i;
      const b = k * seg + ((i + 1) % seg);
      if (flip) idx.push(c, b, a);
      else idx.push(c, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** paint: { main, dark, accent } colours. design: 'arrow' | 'viper' | 'titan'. */
export function buildCarModel(paint, design) {
  const gloss = (color) => new THREE.MeshStandardMaterial({ color, metalness: 0.45, roughness: 0.26, side: THREE.DoubleSide });
  const main = gloss(paint.main);
  const dark = gloss(paint.dark);
  const accent = gloss(paint.accent);
  const carbon = new THREE.MeshStandardMaterial({ color: 0x15161a, metalness: 0.3, roughness: 0.5, side: THREE.DoubleSide });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x0e0f12, metalness: 0, roughness: 0.92 });
  const rim = new THREE.MeshStandardMaterial({ color: 0x2a2c33, metalness: 0.8, roughness: 0.38 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x9aa0ab, metalness: 0.9, roughness: 0.3 });

  const g = new THREE.Group();
  const add = (geo, mat, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  const box = (w, h, d, x, y, z, mat, tilt = 0) => {
    const m = add(new THREE.BoxGeometry(w, h, d), mat, x, y, z);
    m.rotation.z = tilt;
    return m;
  };
  /** Thin round bar between two points (suspension arms, stays). */
  const rod = (a, b, r, mat) => {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const m = add(new THREE.CylinderGeometry(r, r, va.distanceTo(vb), 6), mat);
    m.position.copy(va).add(vb).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
    return m;
  };
  const both = (fn) => {
    fn(1);
    fn(-1);
  };

  // --- floor: wide under the sidepods, narrow at the front ---
  const plan = new THREE.Shape();
  plan.moveTo(11, 2.2);
  plan.lineTo(6, 8.6);
  plan.lineTo(-17, 8.6);
  plan.lineTo(-21, 6.4);
  plan.lineTo(-21, -6.4);
  plan.lineTo(-17, -8.6);
  plan.lineTo(6, -8.6);
  plan.lineTo(11, -2.2);
  const floorGeo = new THREE.ExtrudeGeometry(plan, { depth: 0.7, bevelEnabled: false });
  floorGeo.rotateX(Math.PI / 2); // shape y becomes z, thickness goes down
  add(floorGeo, carbon, 0, 2.5, 0);

  // --- body: nose and survival cell, then engine cover ---
  const tail = design === 'titan' ? dark : main;
  add(
    loft([
      { x: 23.4, w: 0.9, lo: 2.7, hi: 3.7 },
      { x: 21.5, w: 1.4, lo: 2.7, hi: 4.3 },
      { x: 16, w: 1.9, lo: 2.9, hi: 5.4 },
      { x: 10, w: 2.5, lo: 2.8, hi: 6.5 },
      { x: 5, w: 3.6, lo: 2.5, hi: 7.6 },
      { x: 1, w: 4.1, lo: 2.5, hi: 7.9 },
      { x: -3.4, w: 4.1, lo: 2.5, hi: 8.1 },
    ]),
    main,
  );
  add(
    loft([
      { x: -3.4, w: 4.1, lo: 2.5, hi: 8.1 },
      { x: -5, w: 3.2, lo: 2.5, hi: 10.6 },
      { x: -7.5, w: 2.5, lo: 2.6, hi: 11.3 },
      { x: -12, w: 2.3, lo: 2.6, hi: 9.6 },
      { x: -17, w: 1.6, lo: 2.8, hi: 7.2 },
      { x: -21.5, w: 0.8, lo: 3.2, hi: 5.4 },
    ]),
    tail,
  );
  // Engine air intake above the driver's head, and the fin behind it
  box(0.5, 2.2, 3.2, -4.2, 9.9, 0, carbon);
  const fin = new THREE.Shape();
  fin.moveTo(-8, 10.8);
  fin.lineTo(-18.5, 11.4);
  fin.lineTo(-18.5, 6.6);
  fin.lineTo(-12, 9.2);
  add(new THREE.ExtrudeGeometry(fin, { depth: 0.36, bevelEnabled: false }), design === 'arrow' ? accent : tail, 0, 0, -0.18);
  box(1.6, 0.9, 1.1, -6.4, 11.9, 0, design === 'titan' ? accent : carbon); // camera pod

  // --- sidepods, pulled in tight at the back ---
  both((s) => {
    add(
      loft([
        { x: 4.4, z: s * 6.3, w: 2.5, lo: 3.3, hi: 7.4 },
        { x: 1, z: s * 6.4, w: 2.7, lo: 2.7, hi: 7.6 },
        { x: -6, z: s * 5.9, w: 2.7, lo: 2.6, hi: 6.9 },
        { x: -12, z: s * 4.6, w: 2.2, lo: 2.6, hi: 5.4 },
        { x: -18, z: s * 3, w: 1.3, lo: 2.7, hi: 4.2 },
      ]),
      main,
    );
    box(0.4, 2.6, 3.6, 4.5, 5.6, s * 6.3, carbon); // radiator inlet
    if (design === 'viper') {
      const stripe = box(13, 0.3, 2.4, -3.6, 7.35, s * 6.1, accent, 0.05);
      stripe.rotation.y = s * 0.08;
    }
    // Mirror on a stalk
    rod([4, 7.4, s * 3.6], [4.4, 8.6, s * 6.4], 0.16, carbon);
    box(0.7, 1.1, 2.2, 4.4, 8.9, s * 6.9, main);
  });

  // --- cockpit, driver, halo ---
  box(6.6, 0.5, 4.6, 0.4, 7.85, 0, carbon);
  box(1.6, 1.8, 4.4, -3.3, 8.7, 0, carbon); // headrest
  const helmet = add(new THREE.SphereGeometry(2.15, 16, 12), gloss(0xffd21a), -0.6, 9.1, 0);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(2.2, 12, 8, -0.9, 1.8, 1.05, 0.7), new THREE.MeshStandardMaterial({ color: 0x0a0b0e, metalness: 1, roughness: 0.08 }));
  visor.rotation.y = Math.PI / 2;
  helmet.add(visor);
  const haloGeo = new THREE.TorusGeometry(3.5, 0.42, 8, 20, Math.PI);
  haloGeo.rotateX(Math.PI / 2); // flat hoop, open to the rear
  haloGeo.rotateY(-Math.PI / 2);
  const halo = [add(haloGeo, carbon, -1.4, 10.1, 0), rod([2.1, 10.1, 0], [4.6, 7.5, 0], 0.42, carbon)]; // hoop and centre pillar
  both((s) => halo.push(rod([-1.4, 10.1, s * 3.5], [-3.6, 8.9, s * 3.6], 0.42, carbon)));
  if (design === 'arrow') {
    // Centre stripe down the nose
    const stripe = box(17.6, 0.25, 1.5, 13.2, 5.92, 0, accent, -0.186);
    stripe.scale.z = 1;
  } else if (design === 'titan') {
    box(2.4, 3.4, 4.9, 13, 4.5, 0, accent, -0.186); // nose band
  }

  // --- front wing: main plane, two flaps a side, endplates, nose pylons ---
  const wingF = design === 'titan' ? dark : main;
  box(4.6, 0.45, 21.6, 22.2, 1.9, 0, carbon);
  both((s) => {
    box(3.4, 0.4, 8.2, 21.1, 2.75, s * 6.5, wingF, 0.2);
    box(2.8, 0.4, 7.8, 19.9, 3.7, s * 6.7, design === 'viper' ? accent : wingF, 0.36);
    const ep = new THREE.Shape();
    ep.moveTo(24.6, 1.6);
    ep.lineTo(18.2, 1.6);
    ep.lineTo(18.2, 4.9);
    ep.lineTo(21.4, 4.6);
    add(new THREE.ExtrudeGeometry(ep, { depth: 0.4, bevelEnabled: false }), carbon, 0, 0, s * 10.9 - 0.2);
    rod([21.6, 2.2, s * 1], [21.6, 3.4, s * 1], 0.3, carbon);
  });

  // --- rear wing: two elements between tall endplates, beam wing, pylon ---
  box(4.8, 0.55, 17.4, -20.6, 12.1, 0, main, -0.14);
  box(2.8, 0.45, 17.4, -23.1, 13.3, 0, design === 'arrow' ? accent : main, -0.5);
  box(3.4, 0.45, 15.6, -20.8, 6.6, 0, carbon, -0.1);
  rod([-19.5, 6.8, 0], [-20.4, 11.8, 0], 0.5, carbon);
  both((s) => {
    const ep = new THREE.Shape();
    ep.moveTo(-17.6, 14.2);
    ep.lineTo(-24.6, 14.2);
    ep.lineTo(-24.6, 6.2);
    ep.lineTo(-21.4, 4.2);
    ep.lineTo(-18.4, 4.2);
    add(new THREE.ExtrudeGeometry(ep, { depth: 0.45, bevelEnabled: false }), dark, 0, 0, s * 8.9 - 0.22);
  });
  // Diffuser strakes
  for (const z of [-5, -2.5, 0, 2.5, 5]) box(4.6, 1.6, 0.25, -20.4, 3.3, z, carbon, 0.3);

  // --- wheels with rounded tyres, rims, and the arms that hold them ---
  const wheel = (r, w, x, z, steer) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, r, z);
    const e = Math.min(1.3, w * 0.25);
    const profile = [[r * 0.56, -w / 2], [r - e, -w / 2], [r, -w / 2 + e], [r, w / 2 - e], [r - e, w / 2], [r * 0.56, w / 2]].map(([a, b]) => new THREE.Vector2(a, b));
    const geo = new THREE.LatheGeometry(profile, 22);
    geo.rotateX(Math.PI / 2);
    const m = new THREE.Mesh(geo, tyre);
    const disc = new THREE.CylinderGeometry(r * 0.58, r * 0.58, w * 0.86, 18);
    disc.rotateX(Math.PI / 2);
    m.add(new THREE.Mesh(disc, rim));
    // Spokes and a coloured mark, so the spin can be seen
    for (let i = 0; i < 5; i++) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(r * 1.06, r * 0.13, w * 0.9), metal);
      sp.rotation.z = (i * Math.PI) / 5;
      m.add(sp);
    }
    const mark = new THREE.Mesh(new THREE.BoxGeometry(r * 0.2, r * 0.16, w * 0.92), accent);
    mark.position.x = r * 0.42;
    m.add(mark);
    const nut = new THREE.CylinderGeometry(r * 0.13, r * 0.13, w + 0.3, 8);
    nut.rotateX(Math.PI / 2);
    m.add(new THREE.Mesh(nut, metal));
    pivot.add(m);
    g.add(pivot);
    return { pivot, m, r, steer };
  };
  const wheels = [wheel(5.6, 6, -13, -8.4, false), wheel(5.6, 6, -13, 8.4, false), wheel(5.1, 4.9, 14, -8.7, true), wheel(5.1, 4.9, 14, 8.7, true)];
  both((s) => {
    // Front: upper and lower wishbones and a push rod
    rod([17, 5.2, s * 1.6], [14, 6.6, s * 6.4], 0.2, carbon);
    rod([10.5, 6, s * 2.3], [14, 6.6, s * 6.4], 0.2, carbon);
    rod([17, 3.1, s * 1.5], [14, 3.4, s * 6.4], 0.2, carbon);
    rod([10.5, 3.1, s * 2.3], [14, 3.4, s * 6.4], 0.2, carbon);
    rod([12, 6.4, s * 2.2], [14, 3.8, s * 6.2], 0.16, carbon);
    // Rear
    rod([-9.5, 6.4, s * 2.3], [-13, 7, s * 5.6], 0.2, carbon);
    rod([-16.5, 5.6, s * 1.6], [-13, 7, s * 5.6], 0.2, carbon);
    rod([-9.5, 3.2, s * 3], [-13, 3.8, s * 5.6], 0.2, carbon);
    rod([-16.5, 3.2, s * 1.8], [-13, 3.8, s * 5.6], 0.2, carbon);
  });

  return { group: g, wheels, helmet, halo };
}

// ---------------------------------------------------------------------------
// Detailed car from a model file (public/models/car.dat, a packed .glb): a body and four
// wheels named wheel_FL, wheel_FR, wheel_RL, wheel_RR, each wheel centred on
// its axle. Loaded once; every car shares the shapes and gets its own paint.

let template = null;
let loading = null;

/** Starts loading the model file; resolves to the shared shapes, or null if it is missing. */
export function loadCarTemplate(url) {
  if (template) return Promise.resolve(template);
  if (!loading) {
    loading = Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/utils/BufferGeometryUtils.js')])
      .then(([{ GLTFLoader }, utils]) =>
        fetch(url)
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.arrayBuffer();
          })
          .then((buf) => new GLTFLoader().parseAsync(unpack(buf), ''))
          .then((gltf) => prepare(gltf.scene, utils)),
      )
      .then((t) => (template = t))
      .catch((err) => {
        console.warn('Car model not loaded, keeping the built-in car:', err?.message || err);
        return null;
      });
  }
  return loading;
}

/**
 * The car model is licensed for use in this game only, so its file is kept
 * packed rather than as a plain .glb: an 8-byte header, then the bytes mixed
 * with a key stream.
 */
function unpack(buf) {
  const src = new Uint8Array(buf);
  if (String.fromCharCode(...src.subarray(0, 8)) !== 'F1MRCAR1') throw new Error('not a packed car file');
  const out = new Uint8Array(src.length - 8);
  let s = (0x9e3779b9 ^ out.length) >>> 0;
  for (let i = 0; i < out.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = src[i + 8] ^ (s >>> 24);
  }
  return out.buffer;
}

/**
 * Splits the body into paint, carbon and wing areas by position, and each wheel
 * into tyre and rim, then gives the faces crisp edges.
 */
function prepare(scene, utils) {
  const out = { body: null, wheels: [] };
  scene.updateMatrixWorld(true);
  const axles = [];
  scene.traverse((o) => o.isMesh && o.name.startsWith('wheel_') && axles.push(o.position));
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    const p = g.attributes.position;
    const idx = g.index.array;
    const groups = [[], [], []];
    const isWheel = o.name.startsWith('wheel_');
    for (let i = 0; i < idx.length; i += 3) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (let k = 0; k < 3; k++) {
        x += p.getX(idx[i + k]) / 3;
        y += p.getY(idx[i + k]) / 3;
        z += p.getZ(idx[i + k]) / 3;
      }
      let region;
      if (isWheel) region = Math.hypot(x, y) < 2.0 ? 1 : 0; // 0 tyre, 1 rim
      else if (axles.some((a) => Math.hypot(x - a.x, y - a.y) < 3.45 && Math.abs(z) > Math.abs(a.z) - 2.4)) region = 1; // bits of tyre left on the body
      else if (y < 1.7) region = 1; // floor
      else if (x > 17 && Math.abs(z) > 2.6) region = 2; // front wing
      else if (x < -20.5 && y > 3.6) region = 2; // rear wing
      else region = 0; // bodywork
      groups[region].push(idx[i], idx[i + 1], idx[i + 2]);
    }
    const sorted = new THREE.BufferGeometry();
    sorted.setAttribute('position', p);
    sorted.setIndex([...groups[0], ...groups[1], ...groups[2]]);
    let start = 0;
    groups.forEach((gr, m) => {
      if (gr.length) sorted.addGroup(start, gr.length, m);
      start += gr.length;
    });
    const crisp = utils.toCreasedNormals(sorted, Math.PI / 5);
    crisp.userData.shared = true;
    if (isWheel) out.wheels.push({ name: o.name, geo: crisp, at: o.position.clone() });
    else out.body = crisp;
  });
  if (!out.body || out.wheels.length !== 4) throw new Error('model file has no body and four wheels');
  return out;
}

/** A car from the loaded model file, in the same form as buildCarModel's. */
export function buildModelCar(paint, design) {
  const t = template;
  const std = (color, metalness, roughness) => new THREE.MeshStandardMaterial({ color, metalness, roughness, side: THREE.DoubleSide });
  const main = std(paint.main, 0.45, 0.26);
  const carbon = std(0x16171b, 0.3, 0.5);
  const wing = design === 'titan' ? std(paint.dark, 0.45, 0.3) : design === 'arrow' ? std(paint.accent, 0.45, 0.28) : carbon;
  const g = new THREE.Group();
  g.add(new THREE.Mesh(t.body, [main, carbon, wing]));
  const tyre = std(0x0f1013, 0, 0.9);
  const rim = std(design === 'viper' ? paint.accent : 0x30333b, 0.8, 0.35);
  const wheels = t.wheels.map((w) => {
    const pivot = new THREE.Group();
    pivot.position.copy(w.at);
    const m = new THREE.Mesh(w.geo, [tyre, rim]);
    pivot.add(m);
    g.add(pivot);
    return { pivot, m, r: 3.21, steer: w.name.startsWith('wheel_F') };
  });
  // The model's cockpit is empty: seat a driver in it.
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(1.35, 16, 12), std(0xffd21a, 0.2, 0.3));
  helmet.position.set(1.7, 7.15, 0);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(1.38, 12, 8, -0.9, 1.8, 1.05, 0.7), std(0x0a0b0e, 1, 0.08));
  visor.rotation.y = Math.PI / 2;
  helmet.add(visor);
  g.add(helmet);
  return { group: g, wheels, helmet, halo: [], model: true };
}
