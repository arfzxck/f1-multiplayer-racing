import * as THREE from 'three';
import { view } from '../utils/Viewport.js';
import { buildCarModel, buildModelCar, loadCarTemplate } from './CarModel.js';
import { inRect } from './Tracks.js';
import { PHYS, TRACK, colorById, livery } from '../utils/Constants.js';
import { clamp, wrapAngle } from '../utils/Helpers.js';

// The game's renderer. The simulation is 2D: a point (x, y) on the circuit map
// becomes (x, height, y) here, so nothing about physics or networking changes.

const SKY = 0x8ec5f2;
const MAX_POINTS = 600;
const MAX_SKIDS = 1400;

const canvasTexture = (w, h, draw, repeat = false) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
};

/** Flat material for ground layers. `layer` keeps stacked layers from flickering. */
const flat = (opts, layer = 0) =>
  new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, polygonOffset: layer > 0, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer * 2, ...opts });

const CUE_MIN = 90; // the braking marker is never drawn closer to the car than this

export class Renderer3D {
  constructor(canvas, track) {
    this.canvas = canvas;
    this.track = track;
    this.quality = 'high';
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SKY);
    this.scene.fog = new THREE.Fog(0xb5d8f4, 1400, 5600);
    this.camera = new THREE.PerspectiveCamera(64, 1, 3, 9000);
    this.cars = new Map();
    this.camAngle = null;
    this.camZ = 0;
    this.flyDir = { x: 1, y: 0 };
    this.flyInit = false;
    this.skidVersion = -1;
    this._eye = new THREE.Vector3();

    // Sky: a gradient behind everything, and a small sky dome that the car paint reflects.
    const skyTex = canvasTexture(8, 256, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, '#3f8be0');
      gr.addColorStop(0.55, '#8ec5f2');
      gr.addColorStop(1, '#cfe6fa');
      g.fillStyle = gr;
      g.fillRect(0, 0, 8, 256);
    });
    this.scene.background = skyTex;
    this.skyDay = skyTex;
    const domeTex = canvasTexture(8, 256, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, '#2f78d2');
      gr.addColorStop(0.44, '#a9d3f5');
      gr.addColorStop(0.5, '#ffffff');
      gr.addColorStop(0.52, '#5a6068');
      gr.addColorStop(1, '#2a2c32');
      g.fillStyle = gr;
      g.fillRect(0, 0, 8, 256);
    });
    const dome = new THREE.Scene();
    dome.add(new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), new THREE.MeshBasicMaterial({ map: domeTex, side: THREE.BackSide })));
    const glow = new THREE.Mesh(new THREE.SphereGeometry(5, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 8.6, 7.6) }));
    glow.position.set(18, 40, 12);
    dome.add(glow);
    const pmrem = new THREE.PMREMGenerator(this.gl);
    this.scene.environment = pmrem.fromScene(dome).texture;
    this.scene.environmentIntensity = 0.75;
    pmrem.dispose();
    domeTex.dispose();

    // Sunlight with real shadows. The shadow area is a box that travels with the car.
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.hemi = new THREE.HemisphereLight(0xdcecff, 0x4a5a40, 1.0);
    this.scene.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -300, right: 300, top: 300, bottom: -300, near: 10, far: 2600 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.6;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    this.sunDir = new THREE.Vector3(0.42, 0.82, 0.3).normalize();
    // The road is drawn unlit, so shadows land on a see-through sheet just above it.
    this.shadowSheet = new THREE.Mesh(new THREE.PlaneGeometry(640, 640), new THREE.ShadowMaterial({ opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -20 }));
    this.shadowSheet.rotation.x = -Math.PI / 2;
    this.shadowSheet.receiveShadow = true;
    this.shadowSheet.renderOrder = 1;
    this.scene.add(this.shadowSheet);
    this._aimSun(0, 0, 0);

    this._buildEffects();
    this._buildWeather();
    this.setTrack(track);
    // Swap every car over to the detailed model as soon as its file has loaded.
    this.carModel = false;
    loadCarTemplate(`${import.meta.env.BASE_URL}models/car.dat`).then((t) => {
      if (!t) return;
      this.carModel = true;
      for (const e of this.cars.values()) this._disposeCar(e);
      this.cars.clear();
    });
    this.resize();
  }

  /** (Re)build the circuit and its scenery. Called again when the circuit changes. */
  setTrack(track) {
    if (this.world) {
      this.scene.remove(this.world);
      this.world.traverse((o) => {
        o.geometry?.dispose();
        for (const m of [].concat(o.material || [])) {
          m.map?.dispose();
          m.dispose();
        }
      });
    }
    this.track = track;
    this.trackVersion = track.version;
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this._buildGround();
    this._buildTrack();
    this._buildScenery();
    this._buildGantry();
    // Everything solid throws a shadow; the unlit ground layers and the fence do not.
    this.world.traverse((o) => {
      if (o.isMesh && ![].concat(o.material).some((m) => m.isMeshBasicMaterial || m.isShadowMaterial)) o.castShadow = true;
    });
    this.flyInit = false;
    this.camAngle = null;
  }

  /** Centre the sunlight's shadow box on a point (the car, or the menu fly-by). */
  _aimSun(x, h, y) {
    this.sun.target.position.set(x, h, y);
    this.sun.position.set(x, h, y).addScaledVector(this.sunDir, 1200);
    this.shadowSheet.position.set(x, h + 1.05, y);
  }

  setQuality(q) {
    this.quality = q;
    // Low quality keeps the soft blob under each car instead of real shadows.
    this.sun.castShadow = q !== 'low';
    this.shadowSheet.visible = q !== 'low';
    const size = q === 'high' ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.points.visible = q !== 'low';
    this.skidMesh.visible = q !== 'low';
    this.resize();
  }

  resize() {
    const cap = this.quality === 'high' ? 2 : this.quality === 'medium' ? 1.5 : 1;
    this.vw = view.w;
    this.vh = view.h;
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this.gl.setSize(this.vw, this.vh, false);
    this.camera.aspect = this.vw / this.vh;
    this.camera.updateProjectionMatrix();
  }

  resetCamera() {
    this.camAngle = null;
  }

  // --- static world --------------------------------------------------------

  _buildGround() {
    const tex = canvasTexture(256, 256, (g) => {
      g.fillStyle = this.track.theme.ground;
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = 'rgba(255,255,255,0.045)';
      g.fillRect(0, 0, 128, 256);
      g.fillStyle = 'rgba(0,0,0,0.06)';
      for (let i = 0; i < 160; i++) g.fillRect((i * 67) % 256, (i * 131) % 256, 3, 3);
    }, true);
    tex.repeat.set(60, 60);
    const b = this.track.bounds;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000), new THREE.MeshBasicMaterial({ map: tex }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set((b.minX + b.maxX) / 2, 0, (b.minY + b.maxY) / 2);
    this.world.add(ground);
  }

  /**
   * A strip following the centreline between two lateral offsets (positive = right of
   * travel). colorAt(i) gives the colour of segment i, so kerbs and walls can be striped.
   */
  _ribbon(from, to, o1, y1, o2, y2, colorAt) {
    const t = this.track;
    const n = t.n;
    const count = to - from;
    const pos = new Float32Array(count * 18);
    const col = new Float32Array(count * 18);
    const uv = new Float32Array(count * 12);
    // An offset may also be { side, extra }: the barrier line on that side (Track.wallLine),
    // which has the folds on the inside of tight corners cut out.
    const offAt = (k, o) => (typeof o === 'function' ? o(((k % n) + n) % n) : typeof o === 'object' ? o.side * (t.limit + o.extra) : o);
    const c = new THREE.Color();
    // Offsets and heights may be numbers or functions of the sample index.
    // Heights sit on top of the road's own height (bridges).
    const pt = (k, o, y, arr, at) => {
      const i = ((k % n) + n) % n;
      if (typeof o === 'object') {
        const w = t.wallLine(o.side, o.extra);
        arr[at] = w.x[i];
        arr[at + 1] = (typeof y === 'function' ? y(i) : y) + t.hgt[i];
        arr[at + 2] = w.y[i];
        return;
      }
      const off = typeof o === 'function' ? o(i) : o;
      arr[at] = t.px[i] - t.ty[i] * off;
      arr[at + 1] = (typeof y === 'function' ? y(i) : y) + t.hgt[i];
      arr[at + 2] = t.py[i] + t.tx[i] * off;
    };
    for (let s = 0; s < count; s++) {
      const k = from + s;
      const a = s * 18;
      pt(k, o1, y1, pos, a);
      pt(k, o2, y2, pos, a + 3);
      pt(k + 1, o1, y1, pos, a + 6);
      pt(k + 1, o1, y1, pos, a + 9);
      pt(k, o2, y2, pos, a + 12);
      pt(k + 1, o2, y2, pos, a + 15);
      // An open stretch of barrier (Track.wallLine gap): draw nothing there.
      const gapAt = (o, kk) => typeof o === 'object' && t.wallLine(o.side, o.extra).gap[((kk % n) + n) % n];
      if (gapAt(o1, k) || gapAt(o1, k + 1) || gapAt(o2, k) || gapAt(o2, k + 1)) for (let v = 1; v < 6; v++) pos.copyWithin(a + v * 3, a, a + 3);
      // Surface texture coordinates: across the road, and along the lap
      [[k, o1], [k, o2], [k + 1, o1], [k + 1, o1], [k, o2], [k + 1, o2]].forEach(([kk, o], v) => {
        uv[s * 12 + v * 2] = offAt(kk, o) / 64;
        uv[s * 12 + v * 2 + 1] = (kk * TRACK.SAMPLE_STEP) / 64;
      });
      c.set(colorAt(k));
      for (let v = 0; v < 6; v++) c.toArray(col, a + v * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return g;
  }

  _buildTrack() {
    const t = this.track;
    const n = t.n;
    // Grain for the asphalt and the grass, multiplied over their colours
    const grain = (lo, patches) =>
      canvasTexture(128, 128, (g) => {
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, 128, 128);
        let r = 7;
        for (let i = 0; i < 5200; i++) {
          r = (r * 1103515245 + 12345) & 0x7fffffff;
          const v = Math.round(255 * (lo + (1 - lo) * ((r >> 8) % 100) / 100));
          g.fillStyle = `rgb(${v},${v},${v})`;
          g.fillRect(r % 128, (r >> 7) % 128, 2, 2);
        }
        g.fillStyle = 'rgba(0,0,0,0.035)';
        for (let i = 0; i < patches; i++) {
          r = (r * 1103515245 + 12345) & 0x7fffffff;
          g.fillRect(r % 128, (r >> 7) % 128, 10 + (r % 14), 4 + (r % 6));
        }
      }, true);
    const asphalt = grain(0.72, 14);
    const turf = grain(0.8, 0);
    const add = (geo, layer, map = null) => {
      const m = new THREE.Mesh(geo, flat(map ? { vertexColors: true, map } : { vertexColors: true }, layer));
      m.frustumCulled = false;
      this.world.add(m);
      return m;
    };
    // Run-off grass, edge lines, asphalt, rubbered racing line
    add(this._ribbon(0, n, { side: -1, extra: 0 }, 0.2, { side: 1, extra: 0 }, 0.2, () => t.theme.verge), 1, turf);
    add(this._ribbon(0, n, -t.half - 4, 0.4, t.half + 4, 0.4, () => 0xf0f2f5), 2);
    add(this._ribbon(0, n, -t.half, 0.6, t.half, 0.6, () => 0x33353d), 4, asphalt);
    add(this._ribbon(0, n, -32, 0.7, 32, 0.7, () => 0x2a2c33), 5, asphalt);
    // Kerbs on both sides of every corner
    for (const r of t.cornerRanges) {
      const stripe = (k) => (Math.floor(k / 3) % 2 ? 0xd5152f : 0xf4f4f4);
      add(this._ribbon(r.start - 5, r.end + 5, t.half, 0.9, t.half + 16, 1.6, stripe), 3);
      add(this._ribbon(r.start - 5, r.end + 5, -t.half, 0.9, -t.half - 16, 1.6, stripe), 3);
    }
    // Barriers: striped walls on both sides
    // Barriers: concrete blocks along the straights, red and white impact
    // barriers around the corners, and a catch fence on posts above both.
    const bend = new Uint8Array(n);
    for (const r of t.cornerRanges) for (let k = r.start - 8; k <= r.end + 8; k++) bend[((k % n) + n) % n] = 1;
    const wall = (k) => {
      const i = ((k % n) + n) % n;
      if (bend[i]) return Math.floor(k / 3) % 2 ? 0xc8102e : 0xeef0f3;
      return k % 4 === 0 ? 0x8f949d : 0xb4b9c2; // a joint between blocks
    };
    const foot = (k) => (bend[((k % n) + n) % n] ? 0x23252b : 0x9aa0aa);
    const cap = () => 0x8b919c;
    const mesh = canvasTexture(64, 64, (c) => {
      c.clearRect(0, 0, 64, 64);
      c.strokeStyle = 'rgba(205,210,220,0.85)';
      c.lineWidth = 1.6;
      for (let d = -64; d <= 64; d += 16) {
        c.beginPath();
        c.moveTo(d, 0);
        c.lineTo(d + 64, 64);
        c.moveTo(d + 64, 0);
        c.lineTo(d, 64);
        c.stroke();
      }
      c.fillStyle = 'rgba(150,156,168,1)';
      c.fillRect(0, 0, 64, 4); // top cable
      c.fillRect(0, 30, 64, 2);
    }, true);
    const fenceMat = new THREE.MeshBasicMaterial({ map: mesh, transparent: true, side: THREE.DoubleSide, depthWrite: false });
    const tun = t.tunnel;
    const inTunnel = (i) => !!tun && (tun.from <= tun.to ? i >= tun.from && i <= tun.to : i >= tun.from || i <= tun.to);
    const posts = [];
    for (const side of [-1, 1]) {
      const o = { side, extra: 0 };
      const o7 = { side, extra: 7 };
      const fl = t.wallLine(side, 3.5);
      add(this._ribbon(0, n, o, 0, o, 4, foot), 0);
      add(this._ribbon(0, n, o, 4, o, 18, wall), 0);
      add(this._ribbon(0, n, o, 18, o7, 18, cap), 0);
      add(this._ribbon(0, n, o7, 18, o7, 0, cap), 0);
      // Fence panels, with a post every eighth sample
      const pos = [];
      const uv = [];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (inTunnel(i) || inTunnel(j)) continue;
        const a = [fl.x[i], t.hgt[i], fl.y[i]];
        const b = [fl.x[j], t.hgt[j], fl.y[j]];
        if ((a[0] === b[0] && a[2] === b[2]) || fl.gap[i] || fl.gap[j]) continue; // cut out on the inside of a tight corner
        const u0 = i * 0.3;
        const u1 = u0 + 0.3;
        pos.push(a[0], a[1] + 18, a[2], b[0], b[1] + 18, b[2], a[0], a[1] + 52, a[2], a[0], a[1] + 52, a[2], b[0], b[1] + 18, b[2], b[0], b[1] + 52, b[2]);
        uv.push(u0, 0, u1, 0, u0, 1, u0, 1, u1, 0, u1, 1);
        if (i % 8 === 0) posts.push(a);
      }
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      fg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      const fence = new THREE.Mesh(fg, fenceMat);
      fence.frustumCulled = false;
      fence.renderOrder = 2;
      this.world.add(fence);
    }
    const postMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 38, 1.6), new THREE.MeshLambertMaterial({ color: 0x7d838f }), posts.length);
    const pm = new THREE.Matrix4();
    posts.forEach((a, i) => postMesh.setMatrixAt(i, pm.makeTranslation(a[0], a[1] + 35, a[2])));
    postMesh.frustumCulled = false;
    this.world.add(postMesh);
    // Pit road: leaves the track before the start straight, runs behind the pit wall
    // and rejoins after the line.
    if (t.pit) {
      const p = t.pit;
      const q = {};
      const at = (i) => t.pitAt(t.lineDs(t.cum[i]), q);
      const edge = (k) => (i) => p.side * (at(i).c + k);
      add(this._ribbon(p.fromIdx, p.toIdx, edge(-p.w), 0.5, edge(p.w), 0.5, () => 0x3a3d46), 3);
      // Open apron between the track and the pit road, up to where the pit wall starts
      const apronTo = p.fromIdx + Math.round((p.wallDs + p.nose + p.before) / TRACK.SAMPLE_STEP);
      add(this._ribbon(p.fromIdx, apronTo, p.side * (t.half + 4), 0.5, (i) => p.side * Math.max(t.half + 4, at(i).c - p.w), 0.5, () => 0x3a3d46), 3);
      // The pit wall, and a white line along each side of the road behind it
      let a = -1;
      let b = -1;
      for (let k = p.fromIdx; k <= p.toIdx; k++) {
        if (!at(k % n).split) continue;
        if (a < 0) a = k;
        b = k;
      }
      if (a >= 0) {
        const trackFace = (i) => p.side * (at(i).split ? q.lo : q.wall);
        const laneFace = (i) => p.side * (at(i).split ? q.hi : q.wall);
        const stripe = (k) => (Math.floor(k / 6) % 2 ? 0x1c4fa0 : 0xe6e9ee);
        add(this._ribbon(a - 1, b + 1, trackFace, 0, trackFace, 15, stripe), 0);
        add(this._ribbon(a - 1, b + 1, laneFace, 0, laneFace, 15, stripe), 0);
        add(this._ribbon(a - 1, b + 1, trackFace, 15, laneFace, 15, () => 0x9aa1ad), 0);
        add(this._ribbon(a, b, edge(-p.w + 3), 0.6, edge(-p.w + 6), 0.6, () => 0xf0f2f5), 5);
        add(this._ribbon(a, b, edge(p.w - 6), 0.6, edge(p.w - 3), 0.6, () => 0xf0f2f5), 5);
      }
      const box = t.pointAt(t.length + p.boxDs);
      const ang = Math.atan2(box.ty, box.tx);
      const bx = box.x - box.ty * p.side * p.lane;
      const by = box.y + box.tx * p.side * p.lane;
      this._decal(bx, by, 64, 2 * p.w - 16, ang, new THREE.MeshBasicMaterial({ color: 0xffd21a }), 6);
      this._decal(bx, by, 56, 2 * p.w - 24, ang, new THREE.MeshBasicMaterial({ color: 0x3a3d46 }), 7);
      // Speed limit lines across the pit road
      for (const ds of [p.slowDs, p.fastDs]) {
        const l = t.pointAt(t.length + ds);
        const off = t.pitOffset(ds);
        this._decal(l.x - l.ty * off, l.y + l.tx * off, 5, 2 * p.w - 8, ang, new THREE.MeshBasicMaterial({ color: 0xf0f2f5 }), 6);
      }
      for (const [ds, text] of [[-p.before + 60, 'PIT ENTRY'], [p.boxDs, 'PIT STOP'], [p.after - 60, 'PIT EXIT']]) {
        const s = t.pointAt(t.length + ds);
        const sign = this._label(text, 110);
        sign.position.set(s.x - s.ty * p.side * (p.outer + 14), 44, s.y + s.tx * p.side * (p.outer + 14));
        this.world.add(sign);
      }
    }
    // Bridge: solid sides under the raised road, left open where it spans the road below
    if (t.bridge) {
      const b = t.bridge;
      const down = (i) => -t.hgt[i];
      for (const side of [-1, 1]) {
        const o = side * (t.limit + 7);
        let run = -1;
        for (let i = b.from; i <= b.to + 1; i++) {
          const solid = i <= b.to && !b.open[i] && t.hgt[i] > 0.5;
          if (solid && run < 0) run = i;
          if (!solid && run >= 0) {
            add(this._ribbon(run, i, o, down, o, 0, () => 0x8a8f99), 0);
            run = -1;
          }
        }
      }
      // Underside of the deck
      add(this._ribbon(b.from, b.to, -t.limit - 7, -4, t.limit + 7, -4, () => 0x5d616b), 0);
    }

    // Start / finish line
    const start = t.pointAt(0);
    const angle = Math.atan2(start.ty, start.tx);
    const checker = canvasTexture(32, 256, (g) => {
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 2; x++) {
          g.fillStyle = (x + y) % 2 ? '#101114' : '#f4f4f4';
          g.fillRect(x * 16, y * 16, 16, 16);
        }
      }
    });
    this._decal(start.x, start.y, 20, 2 * t.half, angle, new THREE.MeshBasicMaterial({ map: checker }), 6);
    // Grid boxes
    const white = new THREE.MeshBasicMaterial({ color: 0xf0f2f5 });
    for (let i = 0; i < 6; i++) {
      const s = t.gridSlot(i);
      const fx = Math.cos(s.angle);
      const fy = Math.sin(s.angle);
      this._decal(s.x + fx * 28, s.y + fy * 28, 2.5, 34, s.angle, white, 6);
      for (const side of [-1, 1]) this._decal(s.x + fx * 22 - fy * 17 * side, s.y + fy * 22 + fx * 17 * side, 12, 2.5, s.angle, white, 6);
    }
    // Direction arrows
    const arrowTex = canvasTexture(128, 64, (g) => {
      g.fillStyle = '#ffffff';
      for (let k = 0; k < 3; k++) {
        const x = 20 + k * 36;
        g.beginPath();
        g.moveTo(x + 22, 32);
        g.lineTo(x, 4);
        g.lineTo(x - 12, 4);
        g.lineTo(x + 10, 32);
        g.lineTo(x - 12, 60);
        g.lineTo(x, 60);
        g.closePath();
        g.fill();
      }
    });
    const arrowMat = new THREE.MeshBasicMaterial({ map: arrowTex, transparent: true, opacity: 0.22, depthWrite: false });
    for (const a of t.arrows) this._decal(a.x, a.y, 96, 48, a.angle, arrowMat, 6, a.z);
  }

  /** A flat rectangle painted on the road: `len` along the heading, `wid` across it. */
  _decal(x, y, len, wid, angle, material, layer, h = 0) {
    const m = material.clone();
    m.polygonOffset = true;
    m.polygonOffsetFactor = -layer;
    m.polygonOffsetUnits = -layer * 2;
    m.side = THREE.DoubleSide;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, wid), m);
    // Lay the plane flat, then turn it to the heading.
    mesh.rotation.set(-Math.PI / 2, -angle, 0, 'YXZ');
    mesh.position.set(x, 0.95 + h, y);
    this.world.add(mesh);
    return mesh;
  }

  _label(text, width) {
    const tex = canvasTexture(512, 96, (g) => {
      g.fillStyle = '#15161a';
      g.fillRect(0, 0, 512, 96);
      g.fillStyle = '#c8102e';
      g.fillRect(0, 0, 512, 8);
      g.fillStyle = '#f1f3f6';
      g.font = '700 58px "Titillium Web", Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, 256, 54, 480); // long names are squeezed to fit
    });
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex }));
    sprite.scale.set(width, (width * 96) / 512, 1);
    return sprite;
  }

  _buildScenery() {
    const t = this.track;
    // Crowd: rows of seated people, a shirt and a head each
    const crowd = canvasTexture(256, 128, (g) => {
      g.fillStyle = '#3a3d47';
      g.fillRect(0, 0, 256, 128);
      const shirts = ['#e3122b', '#f1f3f6', '#ffd21a', '#1f6dff', '#19c463', '#ff8a3d', '#0f1014', '#00a19b', '#c8102e', '#ffffff'];
      const skin = ['#f0c8a0', '#d9a577', '#a8704a', '#f4d7b8'];
      let k = 0;
      for (let y = 4; y < 128; y += 16) {
        g.fillStyle = '#2a2c34';
        g.fillRect(0, y + 11, 256, 3); // the step behind each row
        for (let x = (y / 16) % 2 ? 2 : 6; x < 252; x += 8) {
          k = (k * 31 + x * 7 + y * 13 + 5) % 997;
          if (k % 11 === 0) continue; // an empty seat
          g.fillStyle = shirts[k % shirts.length];
          g.fillRect(x, y + 4, 6, 7);
          g.fillStyle = skin[k % skin.length];
          g.beginPath();
          g.arc(x + 3, y + 2.5, 2.4, 0, Math.PI * 2);
          g.fill();
        }
      }
    }, true);
    const concrete = new THREE.MeshLambertMaterial({ color: 0xa9aeb8 });
    const steel = new THREE.MeshLambertMaterial({ color: 0x2a2c33 });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0xe9ecf1, side: THREE.DoubleSide });
    const fascia = new THREE.MeshLambertMaterial({ color: 0xc8102e });
    const near = {};
    for (const s of t.grandstands) {
      // Local frame: L along the stand, D from the front row to the back wall.
      const long = s.w >= s.h;
      const L = long ? s.w : s.h;
      const D = long ? s.h : s.w;
      const g = new THREE.Group();
      const cx = s.x + s.w / 2;
      const cy = s.y + s.h / 2;
      g.position.set(cx, 0, cy);
      const rot = (s.rot || 0) + (long ? 0 : Math.PI / 2);
      // The seats face the nearest piece of track.
      t.nearest(cx, cy, -1, near);
      const tx = t.px[near.idx] - cx;
      const ty = t.py[near.idx] - cy;
      const faceZ = -tx * Math.sin(rot) + ty * Math.cos(rot) >= 0 ? 1 : -1;
      g.rotation.y = -rot + (faceZ > 0 ? 0 : Math.PI);
      const H0 = 10;
      const H1 = 74;
      // Seating bank: a slope with the crowd on it, closed in below and behind
      const side = new THREE.Shape();
      side.moveTo(D / 2, 0);
      side.lineTo(D / 2, H0);
      side.lineTo(-D / 2 + 6, H1);
      side.lineTo(-D / 2, H1);
      side.lineTo(-D / 2, 0);
      const bank = new THREE.ExtrudeGeometry(side, { depth: L, bevelEnabled: false });
      bank.rotateY(-Math.PI / 2); // shape x becomes z (depth), extrusion runs along -x
      bank.translate(L / 2, 0, 0);
      g.add(new THREE.Mesh(bank, concrete));
      const slope = Math.hypot(D - 6, H1 - H0);
      const seatMat = new THREE.MeshBasicMaterial({ map: crowd.clone() });
      seatMat.map.repeat.set(Math.max(1, Math.round(L / 150)), 1);
      const seats = new THREE.Mesh(new THREE.PlaneGeometry(L - 4, slope - 2), seatMat);
      seats.rotation.x = -(Math.PI / 2 - Math.atan2(H1 - H0, D - 6));
      seats.position.set(0, (H0 + H1) / 2 + 0.6, 3 + 0.4);
      g.add(seats);
      // Front board in the track colours, roof on steel columns
      const board = new THREE.Mesh(new THREE.BoxGeometry(L, 3, 1.2), fascia);
      board.position.set(0, H0 + 0.5, D / 2 + 0.2);
      g.add(board);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(L + 10, 2.4, D * 0.95), roofMat);
      roof.position.set(0, H1 + 26, -D * 0.08);
      roof.rotation.x = 0.1;
      g.add(roof);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(L + 10, 5, 1.4), fascia);
      edge.position.set(0, H1 + 21.5, D * 0.4);
      g.add(edge);
      for (let x = -L / 2 + 4; x <= L / 2 - 3; x += (L - 8) / Math.max(2, Math.round(L / 140))) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(2.4, 32, 2.4), steel);
        col.position.set(x, H1 + 15, -D / 2 + 3);
        g.add(col);
      }
      this.world.add(g);
      const label = this._label(s.label, 300);
      label.position.set(cx, 138, cy);
      this.world.add(label);
    }
    // Buildings: the pit building has a row of garages under a glass upper floor
    const garages = canvasTexture(256, 128, (g) => {
      g.fillStyle = '#d6dae0';
      g.fillRect(0, 0, 256, 128);
      g.fillStyle = '#16304a';
      g.fillRect(0, 10, 256, 40); // upper-floor glass
      g.fillStyle = 'rgba(160,200,235,0.35)';
      for (let x = 0; x < 256; x += 16) g.fillRect(x + 1, 12, 13, 36);
      const teams = ['#00a19b', '#ff8000', '#e8002d', '#3671c6', '#f6f7f9', '#0b6b5d', '#ff87bc', '#1b3fa0'];
      for (let i = 0; i < 4; i++) {
        const x = i * 64;
        g.fillStyle = '#101116';
        g.fillRect(x + 6, 66, 52, 62); // garage opening
        g.fillStyle = teams[i % teams.length];
        g.fillRect(x + 6, 58, 52, 8);
        g.fillStyle = '#2b2e36';
        g.fillRect(x + 10, 100, 44, 28);
      }
    }, true);
    const windows = canvasTexture(128, 128, (g) => {
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, 128, 128);
      for (let y = 10; y < 120; y += 30) {
        for (let x = 8; x < 120; x += 30) {
          g.fillStyle = '#31465c';
          g.fillRect(x, y, 18, 20);
          g.fillStyle = 'rgba(190,220,245,0.5)';
          g.fillRect(x, y, 18, 7);
        }
      }
    }, true);
    for (const b of t.buildings) {
      const pit = b.kind === 'pit';
      const tall = b.tall || (pit ? 46 : 70);
      const plain = new THREE.MeshLambertMaterial({ color: b.color || (pit ? 0xc9ced6 : 0xb7bcc6) });
      const skin = (len) => {
        const m = new THREE.MeshLambertMaterial({ color: pit ? 0xffffff : b.color || 0xc3c8d1, map: (pit ? garages : windows).clone() });
        m.map.repeat.set(Math.max(1, Math.round(len / (pit ? 260 : 90))), pit ? 1 : Math.max(1, Math.round(tall / 60)));
        return m;
      };
      const body = new THREE.Mesh(new THREE.BoxGeometry(b.w, tall, b.h), [skin(b.h), skin(b.h), plain, plain, skin(b.w), skin(b.w)]);
      body.position.set(b.x + b.w / 2, tall / 2, b.y + b.h / 2);
      body.rotation.y = -(b.rot || 0);
      this.world.add(body);
      const band = new THREE.Mesh(new THREE.BoxGeometry(b.w + 4, 6, b.h + 4), new THREE.MeshLambertMaterial({ color: b.color ? 0x8d5a3b : 0xc8102e }));
      band.position.set(b.x + b.w / 2, tall - 2, b.y + b.h / 2);
      band.rotation.y = -(b.rot || 0);
      this.world.add(band);
      if (pit) {
        // Flat roof that overhangs the pit road, and a control tower at one end
        const top = new THREE.Mesh(new THREE.BoxGeometry(b.w + 16, 2.5, b.h + 44), new THREE.MeshLambertMaterial({ color: 0xeef0f3 }));
        top.position.copy(band.position).setY(tall + 3);
        top.rotation.y = band.rotation.y;
        this.world.add(top);
        const c = Math.cos(b.rot || 0);
        const sn = Math.sin(b.rot || 0);
        const tower = new THREE.Mesh(new THREE.BoxGeometry(70, 34, Math.min(70, b.h)), new THREE.MeshLambertMaterial({ color: 0x9fc4e4 }));
        tower.position.set(b.x + b.w / 2 + (b.w / 2 - 50) * c, tall + 21, b.y + b.h / 2 + (b.w / 2 - 50) * sn);
        tower.rotation.y = band.rotation.y;
        this.world.add(tower);
      }
    }
    // Lakes, harbour and sea
    const blue = flat({ color: 0x2a7fc4 }, 2);
    for (const l of t.lakes) {
      const lake = new THREE.Mesh(new THREE.CircleGeometry(1, 48), blue);
      lake.rotation.x = -Math.PI / 2;
      lake.scale.set(l.rx, l.ry, 1);
      lake.position.set(l.x, 0.3, l.y);
      this.world.add(lake);
    }
    for (const w of t.water) {
      const sea = new THREE.Mesh(new THREE.PlaneGeometry(w.w, w.h), blue);
      sea.rotation.x = -Math.PI / 2;
      sea.position.set(w.x + w.w / 2, 0.3, w.y + w.h / 2);
      this.world.add(sea);
    }
    // Tunnel: tall walls and a roof over part of the lap
    if (t.tunnel) {
      const { from } = t.tunnel;
      const to = t.tunnel.to > from ? t.tunnel.to : t.tunnel.to + t.n;
      const H = 62;
      const shell = (geo, color) => {
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, color }));
        m.frustumCulled = false;
        this.world.add(m);
      };
      const lit = (k) => (k % 12 < 2 ? 0xfff1c4 : 0x3a3d45);
      for (const side of [-1, 1]) shell(this._ribbon(from, to, side * (t.limit + 1), 18, side * (t.limit + 1), H, () => 0x4a4d56), 0xffffff);
      shell(this._ribbon(from, to, -t.limit - 1, H, t.limit + 1, H, lit), 0xffffff);
      shell(this._ribbon(from, to, -t.limit - 9, H + 6, t.limit + 9, H + 6, () => 0x7d8088), 0xffffff);
    }
    // Marshal posts: an orange hut behind the barrier every so often, with a
    // marshal and a flag board, kept clear of the pits, tunnel and bridge.
    const orange = new THREE.MeshLambertMaterial({ color: 0xff7a1a });
    const white = new THREE.MeshLambertMaterial({ color: 0xf2f4f7 });
    const flagGreen = new THREE.MeshBasicMaterial({ color: 0x1fd15a });
    const tunR = t.tunnel;
    const every = Math.round(1500 / TRACK.SAMPLE_STEP);
    const rects = [...t.grandstands, ...t.buildings, ...t.water];
    let postNo = 0;
    for (let i = Math.round(every / 2); i < t.n; i += every) {
      const side = postNo++ % 2 ? 1 : -1;
      if (t.limitIdx(i, side) !== t.limit || t.hgt[i] > 0.5) continue;
      if (tunR && (tunR.from <= tunR.to ? i >= tunR.from - 6 && i <= tunR.to + 6 : i >= tunR.from - 6 || i <= tunR.to + 6)) continue;
      const off = side * (t.limit + 26);
      const x = t.px[i] - t.ty[i] * off;
      const y = t.py[i] + t.tx[i] * off;
      if (t.nearest(x, y, -1, near).dist < t.limit + 18 || rects.some((r) => inRect(x, y, r, 24))) continue;
      const g = new THREE.Group();
      g.position.set(x, 0, y);
      g.rotation.y = -Math.atan2(t.ty[i], t.tx[i]);
      const part = (geo, mat, px, py, pz) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(px, py, pz);
        g.add(m);
      };
      part(new THREE.BoxGeometry(26, 20, 16), white, 0, 10, 0); // raised platform
      part(new THREE.BoxGeometry(16, 16, 12), orange, -3, 28, 0); // hut
      part(new THREE.BoxGeometry(20, 1.6, 16), white, -3, 37, 0); // roof
      part(new THREE.CylinderGeometry(1.6, 1.6, 9, 8), orange, 9, 24.5, -side * 3); // marshal
      part(new THREE.SphereGeometry(1.7, 8, 6), new THREE.MeshLambertMaterial({ color: 0xf0c8a0 }), 9, 30.6, -side * 3);
      part(new THREE.BoxGeometry(7, 5, 0.6), flagGreen, 9, 34, -side * 7.5); // light panel facing the road
      this.world.add(g);
    }
    // Trees: two instanced meshes (trunks and crowns)
    const count = t.trees.length;
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.2, 1, 6), new THREE.MeshLambertMaterial({ color: 0x5b3d24 }), count);
    const crowns = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 2.3, 8), new THREE.MeshLambertMaterial({ color: 0xffffff }), count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    t.trees.forEach((tr, i) => {
      const r = tr.r * 1.25;
      m.compose(new THREE.Vector3(tr.x, r * 0.6, tr.y), q, new THREE.Vector3(r, r * 1.2, r));
      trunks.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(tr.x, r * 2.2, tr.y), q, new THREE.Vector3(r, r, r));
      crowns.setMatrixAt(i, m);
      crowns.setColorAt(i, c.set(tr.tone > 0.5 ? 0x1f6a2b : 0x2a8238));
    });
    this.world.add(trunks, crowns);
  }

  _buildGantry() {
    const t = this.track;
    const p = t.pointAt(0);
    const g = new THREE.Group();
    g.position.set(p.x, 0, p.y);
    g.rotation.y = -Math.atan2(p.ty, p.tx);
    const dark = new THREE.MeshLambertMaterial({ color: 0x1a1b20 });
    const w = t.half + 30;
    for (const side of [-1, 1]) {
      // On the pit side the post stands on the pit wall, never on the pit road.
      const z = t.pit && t.pit.side === side ? side * (t.pit.wallIn + 5) : side * w;
      const post = new THREE.Mesh(new THREE.BoxGeometry(8, 70, 8), dark);
      post.position.set(0, 35, z);
      g.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(10, 16, 2 * w + 8), dark);
    beam.position.set(0, 68, 0);
    g.add(beam);
    const banner = this._label(t.name.toUpperCase(), 150);
    banner.position.set(0, 88, 0);
    g.add(banner);
    // Lamps face the grid (the cars approach from behind the line).
    this.lamps = [];
    for (let i = 0; i < 3; i++) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(5, 16, 12), new THREE.MeshBasicMaterial({ color: 0x33181b }));
      lamp.position.set(-6, 68, (i - 1) * 18);
      g.add(lamp);
      this.lamps.push(lamp);
    }
    this.world.add(g);
  }

  // --- cars ----------------------------------------------------------------

  _buildCar(car) {
    const built = this.carModel ? buildModelCar(livery(car.color), car.design) : buildCarModel(livery(car.color), car.design);
    const { group: g, wheels, helmet, halo } = built;

    const flameGeo = new THREE.ConeGeometry(2.4, 18, 10);
    flameGeo.rotateZ(Math.PI / 2);
    const flame = new THREE.Mesh(flameGeo, new THREE.MeshBasicMaterial({ color: 0x7fd0ff, transparent: true, opacity: 0.85, depthWrite: false }));
    flame.position.set(built.model ? -28.5 : -31, built.model ? 3.4 : 4.6, 0);
    g.add(flame);
    const brake = new THREE.Mesh(new THREE.BoxGeometry(0.7, 2.6, 1.3), new THREE.MeshBasicMaterial({ color: 0xff2a2a }));
    brake.position.set(built.model ? -23.9 : -22.2, built.model ? 3.4 : 4.6, 0);
    g.add(brake);

    if (!this.shadowTex) {
      this.shadowTex = canvasTexture(64, 64, (c) => {
        const gr = c.createRadialGradient(32, 32, 4, 32, 32, 32);
        gr.addColorStop(0, 'rgba(0,0,0,0.5)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = gr;
        c.fillRect(0, 0, 64, 64);
      });
    }
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(62, 34), new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -16 }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 1;
    g.add(shadow);

    // Name tag: constant size on screen
    const tagTex = canvasTexture(256, 64, (c) => {
      c.fillStyle = 'rgba(12,13,16,0.85)';
      c.beginPath();
      c.roundRect(0, 4, 256, 56, 12);
      c.fill();
      c.fillStyle = colorById(car.color).hex;
      c.fillRect(14, 16, 14, 32);
      c.fillStyle = '#ffffff';
      c.font = '700 34px "Titillium Web", Arial, sans-serif';
      c.textBaseline = 'middle';
      c.fillText(car.name, 40, 34, 204);
    });
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex, sizeAttenuation: false, depthTest: false, transparent: true }));
    tag.scale.set(0.13, 0.0325, 1);
    tag.position.set(0, 26, 0);
    tag.renderOrder = 10;
    g.add(tag);

    g.traverse((o) => {
      if (o.isMesh && !o.material.isMeshBasicMaterial) o.castShadow = true;
    });
    this.scene.add(g);
    return { group: g, wheels, flame, brake, tag, helmet, halo, shadow, model: !!built.model, spin: 0, z: car.z || 0, key: `${car.color}|${car.design}|${car.name}`, faded: false };
  }

  /**
   * What the driver sees in front of them: a steering wheel with a display,
   * and gloved hands. Built once and fitted to the player's car in cockpit view.
   */
  _cockpitRig() {
    if (this.rig) return this.rig;
    const carbon = new THREE.MeshPhongMaterial({ color: 0x17181d, shininess: 40, specular: 0x333333 });
    const rubber = new THREE.MeshLambertMaterial({ color: 0x0c0d10 });
    const glove = new THREE.MeshLambertMaterial({ color: 0xb3121f });
    const rig = new THREE.Group();
    rig.position.set(3.0, 8.95, 0);
    rig.scale.setScalar(0.9);
    rig.rotation.z = -0.3; // the top of the wheel leans away from the driver
    const wheel = new THREE.Group();
    rig.add(wheel);
    const part = (geo, mat, x, y, z, to = wheel) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      to.add(m);
      return m;
    };
    part(new THREE.BoxGeometry(0.45, 2.1, 4.2), carbon, 0, 0, 0);
    part(new THREE.BoxGeometry(0.45, 0.7, 3), carbon, 0, -1.3, 0);
    for (const s of [-1, 1]) {
      part(new THREE.BoxGeometry(0.85, 2.7, 0.85), rubber, 0, 0, s * 2.5); // grip
      part(new THREE.BoxGeometry(1.25, 1.7, 1.35), glove, -0.1, 0.15, s * 2.55); // hand
      part(new THREE.BoxGeometry(1.1, 1.1, 1.1), glove, 0.9, -0.8, s * 2.9).rotation.z = 0.5; // wrist
      part(new THREE.CylinderGeometry(0.2, 0.2, 0.2, 10), new THREE.MeshBasicMaterial({ color: s > 0 ? 0x27e36a : 0xffd21a }), -0.3, -0.55, s * 1.55).rotation.z = Math.PI / 2;
      part(new THREE.CylinderGeometry(0.2, 0.2, 0.2, 10), new THREE.MeshBasicMaterial({ color: s > 0 ? 0xff2a44 : 0x3aa0ff }), -0.3, 0.7, s * 1.75).rotation.z = Math.PI / 2;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const screen = part(new THREE.PlaneGeometry(2.5, 1.25), new THREE.MeshBasicMaterial({ map: tex }), -0.24, 0.2, 0);
    screen.rotation.y = -Math.PI / 2;
    part(new THREE.BoxGeometry(3, 0.5, 0.5), carbon, 1.7, 0, 0, rig); // steering column
    this.rig = Object.assign(rig, { wheel, tex, ctx: canvas.getContext('2d'), clock: 0 });
    return rig;
  }

  _drawDash(car) {
    const g = this.rig.ctx;
    const n = clamp(car.speed / PHYS.VTOP_BOOST, 0, 1);
    g.fillStyle = '#05060a';
    g.fillRect(0, 0, 256, 128);
    // Shift lights: green, then red, then blue as the speed climbs
    for (let i = 0; i < 12; i++) {
      g.fillStyle = i / 12 < n ? (i < 5 ? '#27e36a' : i < 9 ? '#ff2a44' : '#3aa0ff') : '#20232b';
      g.fillRect(10 + i * 20, 8, 15, 12);
    }
    g.fillStyle = '#ffffff';
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    g.font = '700 70px "Russo One", Arial, sans-serif';
    g.fillText(String(Math.max(1, Math.min(8, 1 + Math.floor(n * 8.4)))), 128, 74);
    g.font = '700 30px "Titillium Web", Arial, sans-serif';
    g.textAlign = 'left';
    g.fillText(String(Math.round(Math.abs(car.speed) * 0.45)), 12, 58);
    g.fillStyle = '#8b919d';
    g.font = '700 15px "Titillium Web", Arial, sans-serif';
    g.fillText('KM/H', 12, 84);
    g.textAlign = 'right';
    g.fillStyle = car.boosting ? '#5ad1ff' : '#8b919d';
    g.fillText('BOOST', 246, 84);
    g.fillStyle = '#1b1e26';
    g.fillRect(176, 46, 70, 22);
    g.fillStyle = car.boosting ? '#5ad1ff' : '#1f6dff';
    g.fillRect(178, 48, 66 * clamp(car.boostEnergy ?? 0, 0, 1), 18);
    this.rig.tex.needsUpdate = true;
  }

  _disposeCar(entry) {
    if (this.rig && this.rig.parent === entry.group) entry.group.remove(this.rig);
    this.scene.remove(entry.group);
    entry.group.traverse((o) => {
      if (!o.geometry?.userData.shared) o.geometry?.dispose();
      if (o.material) {
        for (const m of [].concat(o.material)) {
          if (m.map && m.map !== this.shadowTex) m.map.dispose();
          m.dispose();
        }
      }
    });
  }

  _syncCars(items, dt, time, mode) {
    const seen = new Set();
    for (const item of items) {
      const car = item.car;
      seen.add(car.id);
      let e = this.cars.get(car.id);
      const key = `${car.color}|${car.design}|${car.name}`;
      if (e && e.key !== key) {
        this._disposeCar(e);
        e = null;
      }
      if (!e) {
        e = this._buildCar(car);
        this.cars.set(car.id, e);
      }
      // Height and pitch follow the road (bridges).
      e.group.position.set(car.x, car.z || 0, car.y);
      e.group.rotation.set(0, -car.angle, car.pitch || 0, 'YZX');
      e.spin += car.vf * dt;
      for (const w of e.wheels) {
        w.m.rotation.z = -e.spin / w.r;
        if (w.steer) w.pivot.rotation.y = -car.steer * 0.42;
      }
      e.shadow.visible = this.quality === 'low';
      e.flame.visible = car.boosting;
      if (car.boosting) e.flame.scale.set(0.8 + Math.random() * 0.5, 0.9 + Math.sin(time * 50) * 0.15, 1);
      // In the rain every car flashes its red rear light, as in real wet races.
      e.brake.visible = car.braking || (this.weather === 'rain' && Math.floor(time * 4) % 2 === 0);
      e.tag.visible = !item.isMe;
      // From the cockpit the driver's own helmet would fill the screen.
      const inside = item.isMe && mode === 'cockpit';
      e.helmet.visible = !inside;
      // From the driver's seat the halo is left out, so the road ahead is clear.
      for (const h of e.halo) h.visible = !inside;
      if (inside) {
        const rig = this._cockpitRig();
        if (rig.parent !== e.group) {
          e.group.add(rig);
          // The detailed car sits lower, with its cockpit further forward.
          if (e.model) rig.position.set(4.0, 6.75, 0);
          else rig.position.set(3.0, 8.95, 0);
          rig.scale.setScalar(e.model ? 0.6 : 0.9);
        }
        rig.visible = true;
        rig.wheel.rotation.x = car.steer * 0.55;
        rig.clock -= dt;
        if (rig.clock <= 0) {
          rig.clock = 0.08;
          this._drawDash(car);
        }
      } else if (item.isMe && this.rig) this.rig.visible = false;
      const faded = item.connected === false;
      if (faded !== e.faded) {
        e.faded = faded;
        e.group.traverse((o) => {
          if (o.isMesh && (o.material.isMeshLambertMaterial || o.material.isMeshStandardMaterial)) {
            o.material.transparent = faded;
            o.material.opacity = faded ? 0.35 : 1;
          }
        });
      }
    }
    for (const [id, e] of this.cars) {
      if (!seen.has(id)) {
        this._disposeCar(e);
        this.cars.delete(id);
      }
    }
  }

  // --- effects -------------------------------------------------------------

  _buildEffects() {
    // Smoke, dirt, sparks and boost flame particles as soft points.
    const geo = new THREE.BufferGeometry();
    this.pPos = new Float32Array(MAX_POINTS * 3);
    this.pCol = new Float32Array(MAX_POINTS * 4);
    this.pSize = new Float32Array(MAX_POINTS);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('pcolor', new THREE.BufferAttribute(this.pCol, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('psize', new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { scale: { value: 600 } },
      vertexShader: `
        attribute vec4 pcolor; attribute float psize; uniform float scale; varying vec4 vColor;
        void main() {
          vColor = pcolor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = psize * scale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec4 vColor;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          if (d > 1.0) discard;
          gl_FragColor = vec4(vColor.rgb, vColor.a * (1.0 - d * d));
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.scene.add(this.points);

    // Skid marks as thin quads on the road.
    const sg = new THREE.BufferGeometry();
    this.sPos = new Float32Array(MAX_SKIDS * 18);
    sg.setAttribute('position', new THREE.BufferAttribute(this.sPos, 3).setUsage(THREE.DynamicDrawUsage));
    sg.setDrawRange(0, 0);
    this.skidMesh = new THREE.Mesh(sg, flat({ color: 0x0a0a0c, transparent: true, opacity: 0.4, depthWrite: false }, 7));
    this.skidMesh.frustumCulled = false;
    this.scene.add(this.skidMesh);
  }

  _syncEffects(fx) {
    if (!fx || this.quality === 'low') return;
    const ps = fx.particles;
    const n = Math.min(ps.length, MAX_POINTS);
    for (let i = 0; i < n; i++) {
      const p = ps[i];
      const u = p.life / p.max;
      this.pPos[i * 3] = p.x;
      this.pPos[i * 3 + 1] = p.z + (p.kind === 'smoke' ? 4 + (1 - u) * 10 : p.kind === 'spray' ? 3 + (1 - u) * 9 : p.kind === 'flame' ? 5.5 : 3 + (1 - u) * 4);
      this.pPos[i * 3 + 2] = p.y;
      const c = i * 4;
      if (p.kind === 'smoke') {
        this.pCol[c] = this.pCol[c + 1] = this.pCol[c + 2] = 0.9;
        this.pCol[c + 3] = 0.28 * u;
      } else if (p.kind === 'spray') {
        this.pCol[c] = 0.82;
        this.pCol[c + 1] = 0.85;
        this.pCol[c + 2] = 0.9;
        this.pCol[c + 3] = 0.3 * u;
      } else if (p.kind === 'dirt') {
        this.pCol[c] = 0.3;
        this.pCol[c + 1] = 0.42;
        this.pCol[c + 2] = 0.2;
        this.pCol[c + 3] = 0.85 * u;
      } else if (p.kind === 'flame') {
        this.pCol[c] = 0.4 + 0.6 * u;
        this.pCol[c + 1] = 0.8;
        this.pCol[c + 2] = 1;
        this.pCol[c + 3] = 0.8 * u;
      } else {
        this.pCol[c] = 1;
        this.pCol[c + 1] = 0.8;
        this.pCol[c + 2] = 0.35;
        this.pCol[c + 3] = u;
      }
      this.pSize[i] = p.size * 1.5;
    }
    const g = this.points.geometry;
    g.setDrawRange(0, n);
    g.attributes.position.needsUpdate = true;
    g.attributes.pcolor.needsUpdate = true;
    g.attributes.psize.needsUpdate = true;
    this.points.material.uniforms.scale.value = this.vh * this.gl.getPixelRatio() * 0.9;

    if (fx.skidVersion !== this.skidVersion) {
      this.skidVersion = fx.skidVersion;
      const a = fx.skids;
      const count = Math.min(fx.skidCount, MAX_SKIDS);
      const out = this.sPos;
      const hw = 1.9;
      for (let k = 0; k < count; k++) {
        const i = k * 4;
        const x1 = a[i];
        const y1 = a[i + 1];
        const x2 = a[i + 2];
        const y2 = a[i + 3];
        const len = Math.hypot(x2 - x1, y2 - y1) || 1;
        const nx = (-(y2 - y1) / len) * hw;
        const ny = ((x2 - x1) / len) * hw;
        const o = k * 18;
        const v = (at, x, y) => {
          out[o + at] = x;
          out[o + at + 1] = 1.05 + fx.skidZ[k];
          out[o + at + 2] = y;
        };
        v(0, x1 - nx, y1 - ny);
        v(3, x1 + nx, y1 + ny);
        v(6, x2 - nx, y2 - ny);
        v(9, x2 - nx, y2 - ny);
        v(12, x1 + nx, y1 + ny);
        v(15, x2 + nx, y2 + ny);
      }
      this.skidMesh.geometry.setDrawRange(0, count * 6);
      this.skidMesh.geometry.attributes.position.needsUpdate = true;
    }
  }

  // --- frame ---------------------------------------------------------------

  /**
   * @param {object} v { cars: [{car, isMe, connected}], effects, lights, camera, time }
   * @param {object} o { mode: 'chase' | 'cockpit' | 'fly', dt, focus: Car, fly: point }
   */
  /** Braking marker: chevrons on the racing line where the player must start braking. */
  // (CUE_MIN: the closest it is drawn to the car, in world units.)
  _buildCue() {
    const tex = canvasTexture(128, 64, (g) => {
      g.clearRect(0, 0, 128, 64);
      g.fillStyle = '#ffffff';
      for (let k = 0; k < 2; k++) {
        // Two bold chevrons pointing along the road (texture x runs along the heading).
        const x = 30 + k * 58;
        g.beginPath();
        g.moveTo(x + 34, 32);
        g.lineTo(x, 0);
        g.lineTo(x - 26, 0);
        g.lineTo(x + 8, 32);
        g.lineTo(x - 26, 64);
        g.lineTo(x, 64);
        g.closePath();
        g.fill();
      }
    });
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, color: 0xffb020, side: THREE.DoubleSide });
    m.polygonOffset = true;
    m.polygonOffsetFactor = -8;
    m.polygonOffsetUnits = -16;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(70, 64), m);
    mesh.visible = false;
    mesh.renderOrder = 3;
    this.scene.add(mesh);
    this.cue = { mesh, s: null };
  }

  _syncCue(cue, dt) {
    if (!this.cue) this._buildCue();
    const c = this.cue;
    const t = this.track;
    if (!cue) {
      c.mesh.visible = false;
      c.s = null;
      return;
    }
    // Glide to the new spot rather than jump, as the car's speed changes.
    // Already late: keep it just in front of the car, where it can still be seen.
    let s = cue.dist < CUE_MIN ? cue.carS + CUE_MIN : t.cum[cue.idx];
    if (c.s !== null) {
      let ds = s - c.s;
      if (ds > t.length / 2) ds -= t.length;
      if (ds < -t.length / 2) ds += t.length;
      s = Math.abs(ds) > 300 ? s : c.s + ds * (1 - Math.exp(-10 * dt));
    }
    c.s = ((s % t.length) + t.length) % t.length;
    const q = t.pointAt(c.s, this._cueQ || (this._cueQ = {}));
    const off = cue.off;
    c.mesh.position.set(q.x - q.ty * off, 1.05 + t.hgt[q.idx], q.y + q.tx * off);
    c.mesh.rotation.set(-Math.PI / 2, -Math.atan2(q.ty, q.tx), 0, 'YXZ');
    // Amber far away, red when it is time to brake.
    const near = clamp(1 - (cue.dist - CUE_MIN) / 380, 0, 1);
    c.mesh.material.color.setRGB(1, 0.69 * (1 - near) + 0.08 * near, 0.13 * (1 - near) + 0.1 * near);
    c.mesh.material.opacity = 0.55 + 0.4 * near;
    c.mesh.visible = true;
  }

  render(v, o) {
    const dt = o.dt || 0.016;
    this._syncCue(o.mode === 'fly' ? null : o.cue, dt);
    const w = o.weather || 'day';
    if (w !== this.weather || (w === 'night' && this.lightsVersion !== this.track.version)) this._weather(w);
    if (w === 'rain') {
      // Rain that has only just started (changing conditions) is lighter.
      const k = o.rainK ?? 1;
      this.rain.material.opacity = 0.45 * k;
      this.veil.material.opacity = 0.2 * k;
    }
    this._syncCars(v.cars, dt, v.time, o.mode);
    this._syncEffects(v.effects);

    const red = v.lights ? v.lights.red : 0;
    const green = v.lights ? v.lights.green : false;
    this.lamps.forEach((lamp, i) => lamp.material.color.set(green ? 0x27e36a : i < red ? 0xff2038 : 0x33181b));

    if (o.mode === 'fly' && o.fly) {
      // Menu background: glide above the circuit, looking down the road.
      const p = o.fly;
      const k = this.flyInit ? 1 - Math.exp(-1.6 * dt) : 1;
      this.flyInit = true;
      this.flyDir.x += (p.tx - this.flyDir.x) * k;
      this.flyDir.y += (p.ty - this.flyDir.y) * k;
      const cam = this.camera;
      const fh = this.track.hgt[p.idx];
      cam.position.set(p.x - this.flyDir.x * 240, 135 + fh, p.y - this.flyDir.y * 240);
      cam.lookAt(p.x + this.flyDir.x * 220, fh, p.y + this.flyDir.y * 220);
      cam.fov = 58;
      cam.updateProjectionMatrix();
      this._aimSun(p.x + this.flyDir.x * 150, fh, p.y + this.flyDir.y * 150);
      this._rainFall(dt);
      this.gl.render(this.scene, cam);
      return;
    }
    this.flyInit = false;
    const car = o.focus;
    if (car && o.mode === 'tv' && o.tv) {
      // Replay TV camera: fixed beside the road, turning and zooming to follow the car.
      const cam = this.camera;
      if (this.insideCam) {
        this.insideCam = false;
        document.body.classList.remove('cockpit-cam');
      }
      const h = car.z || 0;
      this._aimSun(car.x, h, car.y);
      cam.near = 3;
      cam.position.set(o.tv.x, o.tv.h, o.tv.y);
      cam.lookAt(car.x, 6 + h, car.y);
      const dist = Math.hypot(car.x - o.tv.x, car.y - o.tv.y, h - o.tv.h);
      cam.fov = clamp((2 * Math.atan(60 / Math.max(dist, 1)) * 180) / Math.PI, 14, 62);
      cam.updateProjectionMatrix();
      this.camAngle = car.angle;
    } else if (car) {
      // The camera heading trails the car a little, so slides and corners read clearly.
      if (this.camAngle === null) this.camAngle = car.angle;
      this.camAngle = wrapAngle(this.camAngle + wrapAngle(car.angle - this.camAngle) * (1 - Math.exp(-(o.mode === 'cockpit' ? 22 : 6.5) * dt)));
      const speedN = clamp(car.speed / PHYS.VTOP_BOOST, 0, 1);
      const fx = Math.cos(this.camAngle);
      const fy = Math.sin(this.camAngle);
      const cam = this.camera;
      const shake = v.camera ? v.camera.shake * 0.25 : 0;
      const jx = (Math.random() - 0.5) * shake;
      const jy = (Math.random() - 0.5) * shake;
      const h = car.z || 0;
      this._aimSun(car.x, h, car.y);
      const mine = o.mode === 'cockpit' ? this.cars.get(car.id) : null;
      cam.near = mine ? 0.5 : 3;
      if (!!mine !== this.insideCam) {
        // The wheel carries its own display, so the on-screen dial steps aside.
        this.insideCam = !!mine;
        document.body.classList.toggle('cockpit-cam', this.insideCam);
      }
      if (mine) {
        // A high seat: the wheel and hands along the bottom, the nose and front tyres below a clear road.
        // The view turns with the same slightly smoothed heading the old cockpit camera used,
        // rather than snapping to every small twitch of the car.
        const ex = mine.model ? 0.9 : -1.6;
        const ey = mine.model ? 9.4 : 11.7;
        cam.position.set(car.x + Math.cos(car.angle) * ex + jx * 0.4, ey + h + jy * 0.4, car.y + Math.sin(car.angle) * ex);
        cam.lookAt(cam.position.x + fx * 120, 1 + h, cam.position.z + fy * 120);
        cam.fov = 96 + speedN * 6; // ultra-wide, like a phone's 0.5x lens
      } else if (o.mode === 'cockpit') {
        cam.position.set(car.x + fx * 4 + jx, 13.5 + jy + h, car.y + fy * 4);
        cam.lookAt(car.x + fx * 120, 4 + h, car.y + fy * 120);
        cam.fov = 66 + speedN * 14;
      } else {
        // The detailed car is lower and slimmer than the built-in one, so the camera sits
        // closer and lower to frame it at the same size on screen.
        const m = this.cars.get(car.id)?.model;
        let dist = m ? 52 + speedN * 18 : 74 + speedN * 26;
        // Keep the camera inside the barriers: after a crash it would otherwise look
        // through the catch fence. Pull it in towards the car until it is clear.
        const t = this.track;
        const tmp = this._camNear || (this._camNear = {});
        for (let k = 0; k < 8; k++) {
          const near = t.nearest(car.x - fx * dist, car.y - fy * dist, car.near?.idx ?? -1, tmp);
          if (near.dist < t.limitIdx(near.idx, near.lat >= 0 ? 1 : -1) - 6 || dist < 22) break;
          dist *= 0.75;
        }
        cam.position.set(car.x - fx * dist + jx, (m ? 21 : 30) + speedN * (m ? 5 : 6) + jy + h, car.y - fy * dist);
        cam.lookAt(car.x + fx * 70, (m ? 5 : 8) + h, car.y + fy * 70);
        cam.fov = 60 + speedN * 16 + (car.boosting ? 5 : 0);
      }
      cam.updateProjectionMatrix();
    }
    this._rainFall(dt);
    this.gl.render(this.scene, this.camera);
  }

  // --- weather ---------------------------------------------------------------

  /** Night sky, rain sky, falling rain and the grey veil over a wet day. Built once. */
  _buildWeather() {
    this.weather = 'day';
    this.skyNight = canvasTexture(512, 256, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, '#02040b');
      gr.addColorStop(0.6, '#0a1226');
      gr.addColorStop(1, '#1d2a44');
      g.fillStyle = gr;
      g.fillRect(0, 0, 512, 256);
      // Stars, thinning out towards the horizon glow.
      let seed = 7;
      const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < 260; i++) {
        const y = r() * 170;
        g.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.65 * (1 - y / 200)})`;
        g.fillRect(r() * 512, y, r() < 0.15 ? 2 : 1, r() < 0.15 ? 2 : 1);
      }
    });
    this.skyRain = canvasTexture(8, 256, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, '#5b626b');
      gr.addColorStop(0.6, '#8a9199');
      gr.addColorStop(1, '#a9afb5');
      g.fillStyle = gr;
      g.fillRect(0, 0, 8, 256);
    });
    // Rain: short streaks in a box that travels with the camera.
    const N = 1800;
    this.rainBox = { w: 520, h: 260, n: N };
    const pos = new Float32Array(N * 6);
    this.rainDrops = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      this.rainDrops[i * 3] = (Math.random() - 0.5) * this.rainBox.w;
      this.rainDrops[i * 3 + 1] = Math.random() * this.rainBox.h;
      this.rainDrops[i * 3 + 2] = (Math.random() - 0.5) * this.rainBox.w;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.rain = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xc9d3dd, transparent: true, opacity: 0.45, depthWrite: false, fog: false }));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.scene.add(this.rain);
    // A grey veil in front of the camera: dims and greys the unlit road and grass on a wet day.
    this.veil = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ color: 0x59626c, transparent: true, opacity: 0.2, depthTest: false, depthWrite: false, fog: false }));
    this.veil.position.z = -1;
    this.veil.renderOrder = 10;
    this.veil.visible = false;
    this.camera.add(this.veil);
    this.scene.add(this.camera);
    this.nightLights = null;
  }

  /** Switch the scene to day, night or rain. */
  _weather(w) {
    this.weather = w;
    const night = w === 'night';
    const rain = w === 'rain';
    this.scene.background = night ? this.skyNight : rain ? this.skyRain : this.skyDay;
    // Night: the floodlit road stays bright while everything beyond fades into the dark.
    this.scene.fog.color.set(night ? 0x060a14 : rain ? 0x8d949c : 0xb5d8f4);
    this.scene.fog.near = night ? 700 : rain ? 420 : 1400;
    this.scene.fog.far = night ? 3800 : rain ? 2600 : 5600;
    this.hemi.intensity = night ? 0.55 : rain ? 0.75 : 1.0;
    this.hemi.color.set(night ? 0xb8c6e8 : 0xdcecff);
    this.sun.intensity = night ? 1.1 : rain ? 0.55 : 1.9;
    this.sun.color.set(night ? 0xe8efff : 0xfff1d6); // floodlights are white, the sun warm
    this.scene.environmentIntensity = night ? 0.35 : rain ? 0.45 : 0.75;
    this.shadowSheet.material.opacity = night ? 0.3 : rain ? 0.12 : 0.38;
    this.rain.visible = rain;
    this.veil.visible = rain;
    if (night && this.lightsVersion !== this.track.version) this._buildFloodlights();
    if (this.nightLights) this.nightLights.visible = night;
  }

  /** Floodlight towers along the lap, alternating sides, with glowing lamp heads. */
  _buildFloodlights() {
    if (this.nightLights) {
      this.scene.remove(this.nightLights);
      this.nightLights.traverse((o) => {
        o.geometry?.dispose();
        o.material?.dispose();
      });
    }
    const t = this.track;
    this.lightsVersion = t.version;
    const spots = [];
    const tmp = {};
    let side = 1;
    for (let s = 0; s < t.length; s += 230) {
      const p = t.pointAt(s);
      side = -side;
      const wall = Math.max(t.limit, t.limitIdx(p.idx, side));
      const off = side * (wall + 26);
      const x = p.x - p.ty * off;
      const y = p.y + p.tx * off;
      // Not on another part of the lap, or inside a grandstand or building.
      t.nearest(x, y, -1, tmp);
      if (tmp.dist < Math.max(t.limit, t.limitIdx(tmp.idx, tmp.lat >= 0 ? 1 : -1)) + 12) continue;
      if ([...t.grandstands, ...t.buildings].some((r) => inRect(x, y, r, 20))) continue;
      spots.push({ x, y, z: t.hgt[p.idx] || 0, face: Math.atan2(-(p.tx * off), p.ty * off) });
    }
    const g = new THREE.Group();
    const poleGeo = new THREE.CylinderGeometry(1.6, 2.4, 96, 6);
    poleGeo.translate(0, 48, 0);
    const headGeo = new THREE.BoxGeometry(16, 6, 3);
    const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshLambertMaterial({ color: 0x3a3f48 }), spots.length);
    // Brighter than white, so the lamps stay bright however dark the scene is.
    const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.6, 2.3), fog: false }), spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    spots.forEach((sp, i) => {
      m.makeTranslation(sp.x, sp.z, sp.y);
      poles.setMatrixAt(i, m);
      q.setFromAxisAngle(up, sp.face);
      m.compose(new THREE.Vector3(sp.x, sp.z + 96, sp.y), q, new THREE.Vector3(1, 1, 1));
      heads.setMatrixAt(i, m);
    });
    g.add(poles, heads);
    this.nightLights = g;
    this.scene.add(g);
  }

  /** Move the rain streaks with the camera; they fall and are blown back by the car's speed. */
  _rainFall(dt) {
    if (!this.rain.visible) return;
    const cam = this.camera.position;
    const B = this.rainBox;
    const d = this.rainDrops;
    const pos = this.rain.geometry.attributes.position.array;
    const fall = 900 * dt;
    for (let i = 0; i < B.n; i++) {
      let y = d[i * 3 + 1] - fall;
      if (y < 0) y += B.h;
      d[i * 3 + 1] = y;
      // Keep each drop inside the box around the camera as it moves.
      let x = d[i * 3] - cam.x;
      let z = d[i * 3 + 2] - cam.z;
      x = ((((x + B.w / 2) % B.w) + B.w) % B.w) - B.w / 2;
      z = ((((z + B.w / 2) % B.w) + B.w) % B.w) - B.w / 2;
      d[i * 3] = cam.x + x;
      d[i * 3 + 2] = cam.z + z;
      const k = i * 6;
      const wy = cam.y - B.h * 0.35 + y;
      pos[k] = d[i * 3];
      pos[k + 1] = wy;
      pos[k + 2] = d[i * 3 + 2];
      pos[k + 3] = d[i * 3] + 0.6;
      pos[k + 4] = wy + 9;
      pos[k + 5] = d[i * 3 + 2];
    }
    this.rain.geometry.attributes.position.needsUpdate = true;
  }
}
