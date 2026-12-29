import { PIT } from '../utils/Constants.js';
import { toLocal, view } from '../utils/Viewport.js';

/**
 * Pit stop mini-game. Tyres are thrown up from the bottom of the screen; hit four of
 * them (click, tap or swipe through them) and the car is released. Missed tyres just
 * fall away and more keep coming, so a slow stop costs time, never the race.
 */
export function initPitGame(app) {
  const root = document.getElementById('pit-game');
  const canvas = document.getElementById('pit-canvas');
  const ctx = canvas.getContext('2d');
  const state = { active: false, tyres: [], bits: [], hits: 0, t: 0, nextSpawn: 0, doneAt: 0, onDone: null, down: false, lastKey: 0, trail: [] };
  let W = 0;
  let H = 0;
  let last = 0;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = view.w;
    H = view.h;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  window.addEventListener('resize', () => state.active && resize());

  const spawn = () => {
    const r = Math.max(38, Math.min(W, H) * 0.085);
    const x = W * (0.18 + Math.random() * 0.64);
    // Thrown towards the middle, peaking in the upper half of the screen.
    const peak = H * (0.5 + Math.random() * 0.25);
    const g = H * 1.5;
    state.tyres.push({ x, y: H + r, vx: (W / 2 - x) * (0.25 + Math.random() * 0.5), vy: -Math.sqrt(2 * g * peak), r, rot: 0, spin: (Math.random() - 0.5) * 9, hit: false });
  };

  const hitAt = (x, y) => {
    if (!state.active || state.doneAt) return false;
    for (const t of state.tyres) {
      if (t.hit || Math.hypot(t.x - x, t.y - y) > t.r * 1.15) continue;
      strike(t);
      return true;
    }
    return false;
  };

  const strike = (t) => {
    t.hit = true;
    state.hits++;
    app.audio.play('click');
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 120 + Math.random() * 420;
      state.bits.push({ x: t.x, y: t.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.5 });
    }
    if (state.hits >= PIT.TYRES) {
      state.doneAt = state.t;
      app.audio.play('go');
    }
  };

  const pos = (e) => {
    return toLocal(e.clientX, e.clientY);
  };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    state.down = true;
    const [x, y] = pos(e);
    state.trail.push({ x, y, life: 0.2 });
    hitAt(x, y);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.down && e.pointerType === 'mouse') return;
    const [x, y] = pos(e);
    state.trail.push({ x, y, life: 0.2 });
    hitAt(x, y);
  });
  const up = () => (state.down = false);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  // Keyboard players: Space takes the lowest tyre on screen, at a slower rate than clicking.
  // A gamepad button does the same (see main.js).
  const keyHit = () => {
    if (!state.active || state.doneAt || state.t - state.lastKey < 0.55) return;
    const t = state.tyres.filter((q) => !q.hit && q.y < H).sort((a, b) => b.y - a.y)[0];
    if (t) {
      state.lastKey = state.t;
      strike(t);
    }
  };
  window.addEventListener('keydown', (e) => {
    if (!state.active || state.doneAt || e.code !== 'Space' || e.repeat) return;
    e.preventDefault();
    keyHit();
  });

  const drawTyre = (t) => {
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.rotate(t.rot);
    ctx.globalAlpha = t.hit ? 0.35 : 1;
    ctx.fillStyle = '#0d0e11';
    ctx.beginPath();
    ctx.arc(0, 0, t.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = t.hit ? '#19c463' : '#ffd21a';
    ctx.lineWidth = t.r * 0.09;
    ctx.beginPath();
    ctx.arc(0, 0, t.r * 0.8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#8b919d';
    ctx.beginPath();
    ctx.arc(0, 0, t.r * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#23252b';
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * t.r * 0.27, Math.sin(a) * t.r * 0.27, t.r * 0.08, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  const frame = (ts) => {
    if (!state.active) return;
    const dt = Math.min(0.05, (ts - last) / 1000 || 0);
    last = ts;
    state.t += dt;
    const g = H * 1.5;

    if (!state.doneAt && state.t >= state.nextSpawn) {
      spawn();
      state.nextSpawn = state.t + 0.42;
    }
    for (const t of state.tyres) {
      t.vy += g * dt;
      t.x += t.vx * dt;
      t.y += t.vy * dt;
      t.rot += t.spin * dt;
      if (t.hit) t.r *= 1 - 2.2 * dt;
    }
    state.tyres = state.tyres.filter((t) => t.y < H + t.r * 2 && t.r > 6);
    for (const b of state.bits) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
    }
    state.bits = state.bits.filter((b) => b.life > 0);
    for (const p of state.trail) p.life -= dt;
    state.trail = state.trail.filter((p) => p.life > 0);

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(8, 9, 12, 0.55)';
    ctx.fillRect(0, 0, W, H);
    for (const t of state.tyres) drawTyre(t);
    ctx.fillStyle = '#ffd21a';
    for (const b of state.bits) {
      ctx.globalAlpha = b.life * 2;
      ctx.fillRect(b.x - 3, b.y - 3, 6, 6);
    }
    ctx.globalAlpha = 1;
    if (state.trail.length > 1) {
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      state.trail.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
    }
    // Heading, progress and stopwatch
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f1f3f6';
    ctx.font = `800 ${Math.max(26, W * 0.034)}px "Titillium Web", Arial, sans-serif`;
    ctx.fillText(state.doneAt ? 'GO! GO! GO!' : 'PIT STOP: HIT THE TYRES', W / 2, H * 0.13);
    ctx.font = `700 ${Math.max(15, W * 0.014)}px "Titillium Web", Arial, sans-serif`;
    ctx.fillStyle = '#b9bfca';
    ctx.fillText(app.touch ? 'Tap or swipe through them' : 'Click or swipe through them (Space also works)', W / 2, H * 0.13 + 30);
    const dotR = 13;
    for (let i = 0; i < PIT.TYRES; i++) {
      ctx.beginPath();
      ctx.arc(W / 2 + (i - (PIT.TYRES - 1) / 2) * 40, H * 0.13 + 66, dotR, 0, Math.PI * 2);
      ctx.fillStyle = i < state.hits ? '#19c463' : 'rgba(255,255,255,0.18)';
      ctx.fill();
    }
    ctx.fillStyle = '#ffd21a';
    ctx.font = `800 ${Math.max(20, W * 0.02)}px "Titillium Web", Arial, sans-serif`;
    ctx.fillText(`${(state.doneAt || state.t).toFixed(1)} s`, W / 2, H * 0.13 + 112);

    if (state.doneAt && state.t - state.doneAt > 0.45) {
      const cb = state.onDone;
      stop();
      if (cb) cb();
      return;
    }
    requestAnimationFrame(frame);
  };

  function start(onDone) {
    if (state.active) return;
    Object.assign(state, { active: true, tyres: [], bits: [], trail: [], hits: 0, t: 0, nextSpawn: 0, doneAt: 0, onDone, down: false, lastKey: -1 });
    root.classList.remove('hidden');
    resize();
    last = performance.now();
    requestAnimationFrame(frame);
  }

  function stop() {
    state.active = false;
    state.onDone = null;
    root.classList.add('hidden');
  }

  return { start, stop, state, keyHit };
}
