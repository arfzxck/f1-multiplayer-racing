import { paint3D } from '../ui/CarPreview3D.js';
import { livery } from '../utils/Constants.js';

/**
 * Draw an open-wheel race car, nose pointing along +x, centred on the origin.
 * The car is 46 units long and 22 wide. Original artwork: no real team liveries.
 */
export function drawCarShape(ctx, colorId, design) {
  const { main, dark, accent } = livery(colorId);
  const tyre = '#111216';

  const rr = (x, y, w, h, r) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  };

  // Suspension arms
  ctx.strokeStyle = '#22242a';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  for (const [x1, x2] of [
    [11, 13],
    [15, 13],
    [-10, -12],
    [-14, -12],
  ]) {
    ctx.moveTo(x1, -3);
    ctx.lineTo(x2, -8.5);
    ctx.moveTo(x1, 3);
    ctx.lineTo(x2, 8.5);
  }
  ctx.stroke();

  // Tyres
  ctx.fillStyle = tyre;
  rr(-17.5, -11, 11, 5.6, 1.6);
  rr(-17.5, 5.4, 11, 5.6, 1.6);
  rr(8.5, -11, 9, 4.8, 1.5);
  rr(8.5, 6.2, 9, 4.8, 1.5);
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  rr(-16.5, -10.4, 9, 1.1, 0.5);
  rr(-16.5, 9.3, 9, 1.1, 0.5);
  rr(9.3, -10.4, 7.4, 1, 0.5);
  rr(9.3, 9.4, 7.4, 1, 0.5);

  // Rear wing
  ctx.fillStyle = dark;
  rr(-23, -9.5, 5, 19, 1);
  ctx.fillStyle = main;
  rr(-22.2, -8.2, 2.2, 16.4, 0.6);
  ctx.fillStyle = '#16171b';
  rr(-23, -10, 5.4, 1.5, 0.5);
  rr(-23, 8.5, 5.4, 1.5, 0.5);

  // Front wing
  ctx.fillStyle = design === 'titan' ? dark : main;
  ctx.beginPath();
  ctx.moveTo(18.2, -10.5);
  ctx.lineTo(22.6, -9.6);
  ctx.lineTo(23, 0);
  ctx.lineTo(22.6, 9.6);
  ctx.lineTo(18.2, 10.5);
  ctx.lineTo(19.4, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#16171b';
  rr(18, -11, 4.6, 1.4, 0.5);
  rr(18, 9.6, 4.6, 1.4, 0.5);

  // Floor
  ctx.fillStyle = '#191a1f';
  ctx.beginPath();
  ctx.moveTo(6, -6.4);
  ctx.lineTo(-13, -7.2);
  ctx.lineTo(-18, -4);
  ctx.lineTo(-18, 4);
  ctx.lineTo(-13, 7.2);
  ctx.lineTo(6, 6.4);
  ctx.closePath();
  ctx.fill();

  // Body
  const body = new Path2D();
  body.moveTo(22, -1.3);
  body.lineTo(9, -2.6);
  body.lineTo(4.5, -4.2);
  body.quadraticCurveTo(2, -6.6, -3, -6.6);
  body.lineTo(-11, -6);
  body.quadraticCurveTo(-16, -4.6, -19, -3);
  body.lineTo(-19, 3);
  body.quadraticCurveTo(-16, 4.6, -11, 6);
  body.lineTo(-3, 6.6);
  body.quadraticCurveTo(2, 6.6, 4.5, 4.2);
  body.lineTo(9, 2.6);
  body.lineTo(22, 1.3);
  body.closePath();
  const grad = ctx.createLinearGradient(0, -7, 0, 7);
  grad.addColorStop(0, dark);
  grad.addColorStop(0.28, main);
  grad.addColorStop(0.72, main);
  grad.addColorStop(1, dark);
  ctx.fillStyle = grad;
  ctx.fill(body);

  // Livery
  ctx.save();
  ctx.clip(body);
  if (design === 'arrow') {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(22, -0.55);
    ctx.lineTo(5, -0.9);
    ctx.lineTo(5, 0.9);
    ctx.lineTo(22, 0.55);
    ctx.fill();
    ctx.fillRect(-19, -1, 9, 2);
  } else if (design === 'viper') {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(4, -7);
    ctx.lineTo(-9, -7);
    ctx.lineTo(-12, -4.6);
    ctx.lineTo(1, -4.6);
    ctx.closePath();
    ctx.moveTo(4, 7);
    ctx.lineTo(-9, 7);
    ctx.lineTo(-12, 4.6);
    ctx.lineTo(1, 4.6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(-19, -2.2, 12, 4.4);
  } else {
    ctx.fillStyle = 'rgba(8,9,12,0.78)';
    ctx.beginPath();
    ctx.moveTo(-4, -8);
    ctx.lineTo(-20, -8);
    ctx.lineTo(-20, 8);
    ctx.lineTo(-4, 8);
    ctx.lineTo(-8, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(13, -3, 2.2, 6);
  }
  ctx.restore();

  // Engine intake, cockpit, halo, helmet
  ctx.fillStyle = '#0b0c0f';
  ctx.beginPath();
  ctx.ellipse(-7.5, 0, 2.6, 1.7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0.5, 0, 5.4, 3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffd21a';
  ctx.beginPath();
  ctx.arc(-0.8, 0, 2.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#15161a';
  ctx.fillRect(-0.4, -1.5, 1.5, 3);
  ctx.strokeStyle = '#2b2d33';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(-3.4, -2.9);
  ctx.quadraticCurveTo(4.6, -3, 5.4, 0);
  ctx.quadraticCurveTo(4.6, 3, -3.4, 2.9);
  ctx.stroke();
}

const cache = new Map();
const SPRITE_SCALE = 4;
export const SPRITE_W = 52;
export const SPRITE_H = 26;

/** Pre-rendered sprite (4x supersampled) for fast drawing. */
export function carSprite(colorId, design) {
  const key = `${colorId}|${design}`;
  let cv = cache.get(key);
  if (!cv) {
    cv = document.createElement('canvas');
    cv.width = SPRITE_W * SPRITE_SCALE;
    cv.height = SPRITE_H * SPRITE_SCALE;
    const ctx = cv.getContext('2d');
    ctx.translate(cv.width / 2, cv.height / 2);
    ctx.scale(SPRITE_SCALE, SPRITE_SCALE);
    drawCarShape(ctx, colorId, design);
    cache.set(key, cv);
  }
  return cv;
}

/** Draw a car into a small preview canvas (menus, lobby, results). */
export function paintCarPreview(canvas, colorId, design, angle = 0) {
  // The detailed 3D car when its model has loaded; this flat drawing until then.
  if (paint3D(canvas, colorId, design, () => canvas.isConnected && paintCarPreview(canvas, colorId, design, angle))) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const scale = Math.min(w / 54, h / 28);
  ctx.translate(w / 2, h / 2);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(1, 2.5, 23, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  drawCarShape(ctx, colorId, design);
}
