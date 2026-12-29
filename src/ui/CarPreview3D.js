import * as THREE from 'three';
import { buildModelCar, loadCarTemplate } from '../game/CarModel.js';
import { livery } from '../utils/Constants.js';

// Menu, lobby and results pictures of the detailed car. One small renderer of
// its own draws each picture, which is then copied into the page's canvas, so
// any number of pictures cost a single WebGL context.

let gl = null;
let scene = null;
let camera = null;
let ready = false;
const waiting = new Set(); // repaints asked for before the model had loaded
const cars = new Map(); // one built car per colour and design, reused

loadCarTemplate(`${import.meta.env.BASE_URL}models/car.dat`).then((t) => {
  if (!t) return;
  ready = true;
  for (const fn of waiting) fn();
  waiting.clear();
});

function setup() {
  const canvas = document.createElement('canvas');
  gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  gl.setClearColor(0x000000, 0);
  scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xe4f0ff, 0x2a2c33, 1.3));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(30, 60, 40);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x9fc4ff, 1.1);
  rim.position.set(-50, 30, -40);
  scene.add(rim);
  // A soft studio for the paint to reflect
  const pmrem = new THREE.PMREMGenerator(gl);
  const room = new THREE.Scene();
  room.add(new THREE.Mesh(new THREE.SphereGeometry(50, 16, 12), new THREE.MeshBasicMaterial({ color: 0x5b6270, side: THREE.BackSide })));
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(60, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 6, 6), side: THREE.DoubleSide }));
  panel.position.set(0, 40, 0);
  panel.rotation.x = Math.PI / 2;
  room.add(panel);
  scene.environment = pmrem.fromScene(room).texture;
  pmrem.dispose();
  camera = new THREE.PerspectiveCamera(30, 2, 1, 1000);
}

function carFor(color, design) {
  const key = `${color}|${design}`;
  if (!cars.has(key)) {
    const c = buildModelCar(livery(color), design);
    c.wheels.forEach((w) => w.steer && (w.pivot.rotation.y = 0.28));
    cars.set(key, c.group);
  }
  return cars.get(key);
}

/**
 * Draws the car into the renderer at w x h (CSS pixels). yaw turns the car;
 * the default is a three-quarter view from the front left.
 */
function draw(color, design, w, h, dpr, yaw = -0.62, pitch = 0.32, zoom = 1.4) {
  if (!gl) setup();
  gl.setPixelRatio(dpr);
  gl.setSize(w, h, false);
  const car = carFor(color, design);
  scene.add(car);
  car.rotation.y = yaw;
  camera.aspect = w / h;
  // Fit the car (about 48 long, 21 wide) to the frame
  const dist = (Math.max(48 / camera.aspect, 26) / Math.tan((camera.fov * Math.PI) / 360)) * 0.62 / zoom;
  camera.position.set(Math.cos(pitch) * dist * 0.02, Math.sin(pitch) * dist, Math.cos(pitch) * dist);
  camera.lookAt(0, 4, 0);
  camera.updateProjectionMatrix();
  gl.render(scene, camera);
  scene.remove(car);
  return gl.domElement;
}

/**
 * Paints the detailed car into a page canvas. Returns false when the model has not
 * loaded yet (the caller draws its own picture meanwhile); `again` is then run once
 * it has, so the canvas can be repainted.
 */
export function paint3D(canvas, color, design, again, opts = {}) {
  if (!ready) {
    if (again) waiting.add(again);
    return false;
  }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(canvas.clientWidth || canvas.width));
  const h = Math.max(1, Math.round(canvas.clientHeight || canvas.height));
  const src = draw(color, design, w, h, dpr, opts.yaw, opts.pitch, opts.zoom);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  return true;
}

export const previewsReady = () => ready;
