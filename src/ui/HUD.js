import { PHYS, colorById } from '../utils/Constants.js';
import { clamp, formatTime, speedToKmh } from '../utils/Helpers.js';
import { $, $$ } from './Dom.js';
import { renderBoard } from './Leaderboard.js';

const ARC = 252; // length of the speedometer arc path

const CORNER_AHEAD = 900; // a corner's name shows from this far before it

export function initHUD(app) {
  const el = {
    pos: $('#hud-pos'),
    of: $('#hud-of'),
    ord: $('#hud-ord'),
    rev: $('#rev'),
    lap: $('#hud-lap'),
    laps: $('#hud-laps'),
    time: $('#hud-time'),
    last: $('#hud-last'),
    speed: $('#hud-speed'),
    arc: $('#speed-arc'),
    throttle: $('#bar-throttle'),
    brake: $('#bar-brake'),
    boost: $('#bar-boost'),
    boostBar: $('.boost-bar'),
    board: $('#board'),
    lights: $('#lights'),
    lightsText: $('#lights-text'),
    banner: $('#race-banner'),
    status: $('#hud-status'),
    map: $('#minimap'),
  };
  const lamps = $$('#lights i');
  // Phone HUD rev bar: a wedge of segments that fills with speed.
  const REV = 18;
  for (let i = 0; i < REV; i++) {
    const s = document.createElement('i');
    s.style.height = `${28 + (72 * i) / (REV - 1)}%`;
    s.style.setProperty('--c', i < 10 ? '#4db4ff' : i < 14 ? '#b06cff' : '#ff2a55');
    el.rev.appendChild(s);
  }
  const revs = [...el.rev.children];
  let revOn = -1;
  const ORD = ['TH', 'ST', 'ND', 'RD'];
  const track = app.track;

  // --- minimap: the outline is drawn once, the dots every frame ---
  const MW = 200;
  const MH = 150;
  const mdpr = Math.min(window.devicePixelRatio || 1, 2);
  el.map.width = MW * mdpr;
  el.map.height = MH * mdpr;
  const mctx = el.map.getContext('2d');
  const outline = document.createElement('canvas');
  outline.width = el.map.width;
  outline.height = el.map.height;
  let mscale = 1;
  let mox = 0;
  let moy = 0;
  let mapVersion = -1;
  const drawOutline = () => {
    mapVersion = track.version;
    const b = track.bounds;
    const pad = track.limit + 40;
    mscale = Math.min(MW / (b.maxX - b.minX - 2 * pad), MH / (b.maxY - b.minY - 2 * pad));
    mox = (MW - (b.maxX - b.minX - 2 * pad) * mscale) / 2 - (b.minX + pad) * mscale;
    moy = (MH - (b.maxY - b.minY - 2 * pad) * mscale) / 2 - (b.minY + pad) * mscale;
    const c = outline.getContext('2d');
    c.setTransform(mdpr, 0, 0, mdpr, 0, 0);
    c.clearRect(0, 0, MW, MH);
    c.beginPath();
    for (let i = 0; i < track.n; i += 2) c.lineTo(track.px[i] * mscale + mox, track.py[i] * mscale + moy);
    c.closePath();
    c.lineJoin = 'round';
    c.strokeStyle = 'rgba(255,255,255,0.85)';
    c.lineWidth = 6;
    c.stroke();
    c.strokeStyle = '#23252b';
    c.lineWidth = 3.6;
    c.stroke();
    // Named corners: a small dot on the outline
    c.fillStyle = 'rgba(255,255,255,0.9)';
    for (const k of track.cornerNames) {
      c.beginPath();
      c.arc(track.px[k.idx] * mscale + mox, track.py[k.idx] * mscale + moy, 1.6, 0, Math.PI * 2);
      c.fill();
    }
    // Start line, drawn across the road
    const s = track.pointAt(0);
    c.strokeStyle = '#e3122b';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(s.x * mscale + mox + s.ty * 6, s.y * mscale + moy - s.tx * 6);
    c.lineTo(s.x * mscale + mox - s.ty * 6, s.y * mscale + moy + s.tx * 6);
    c.stroke();
  };
  drawOutline();

  let boardTimer = 0;
  let bannerTimer = null;
  let lightsTimer = null;
  let lastLap = null;
  const deltaCell = $('#hud-delta-cell');
  const deltaEl = $('#hud-delta');
  let wrongWay = 0;
  let wrongShown = false;

  function banner(text, sub = '', ms = 2200, warn = false) {
    clearTimeout(bannerTimer);
    el.banner.className = `race-banner ${warn ? 'warn' : ''}`;
    el.banner.textContent = text;
    if (sub) {
      const s = document.createElement('small');
      s.textContent = sub;
      el.banner.appendChild(s);
    }
    if (ms) bannerTimer = setTimeout(() => el.banner.classList.add('hidden'), ms);
  }
  const hideBanner = () => {
    clearTimeout(bannerTimer);
    el.banner.classList.add('hidden');
  };

  function reset() {
    lastLap = null;
    wrongWay = 0;
    wrongShown = false;
    boardTimer = 0;
    el.last.textContent = '--';
    el.time.textContent = formatTime(0);
    hideBanner();
    clearTimeout(lightsTimer);
    el.lights.classList.add('hidden');
    $('#touch').classList.toggle('hidden', !app.touch);
  }

  function count(c) {
    clearTimeout(lightsTimer);
    el.lights.classList.remove('hidden');
    const red = c <= 3 ? 4 - c : 0;
    lamps.forEach((l, i) => (l.className = i < red ? 'red' : ''));
    el.lightsText.className = '';
    el.lightsText.textContent = c <= 3 ? String(c) : 'GET READY';
    if (c <= 3) {
      void el.lightsText.offsetWidth; // restart the pop animation
      el.lightsText.className = 'pop';
    }
  }

  function go() {
    el.lights.classList.remove('hidden');
    lamps.forEach((l) => (l.className = 'green'));
    el.lightsText.textContent = 'GO!';
    void el.lightsText.offsetWidth;
    el.lightsText.className = 'pop go';
    lightsTimer = setTimeout(() => el.lights.classList.add('hidden'), 1400);
  }

  function setLastLap(ms) {
    lastLap = ms;
    el.last.textContent = formatTime(ms);
  }

  function update(dt) {
    const race = app.race;
    const me = race.me;
    if (!me) return;
    const car = me.car;
    const rt = race.raceTime();

    el.time.textContent = formatTime(me.finished ? me.finishTime : Math.max(0, rt));
    // Practice with a ghost: ahead of my best lap (green, minus) or behind it (red, plus).
    const dl = race.ghostDelta;
    deltaCell.classList.toggle('hidden', dl === null);
    if (dl !== null) {
      deltaEl.textContent = (dl < 0 ? '−' : '+') + (Math.abs(dl) / 1000).toFixed(2);
      deltaEl.className = dl < 0 ? 'ahead' : 'behind';
    }
    const kmh = speedToKmh(car.speed);
    el.speed.textContent = kmh;
    el.arc.style.strokeDashoffset = String(ARC * (1 - clamp(car.speed / PHYS.VTOP_BOOST, 0, 1)));
    el.arc.classList.toggle('boost', car.boosting);
    const on = Math.round(REV * clamp(car.speed / PHYS.VTOP_BOOST, 0, 1));
    if (on !== revOn) {
      revOn = on;
      revs.forEach((s, i) => s.classList.toggle('on', i < on));
    }
    el.throttle.style.height = `${car.throttle * 100}%`;
    el.brake.style.height = car.braking || (app.input.state.brake && race.phase === 'racing') ? '100%' : '0%';
    el.boost.style.width = `${car.boostEnergy * 100}%`;
    el.boostBar.classList.toggle('active', car.boosting);
    el.boostBar.classList.toggle('low', !car.boosting && car.boostEnergy < PHYS.BOOST_MIN);

    boardTimer -= dt;
    let rows = null;
    if (boardTimer <= 0) {
      boardTimer = 0.25;
      rows = race.standings();
      renderBoard(el.board, rows, race.laps);
      const idx = rows.findIndex((r) => r.isMe);
      el.pos.textContent = idx + 1;
      el.ord.textContent = ORD[idx + 1] || 'TH';
      el.of.textContent = `/${rows.length}`;
      el.lap.textContent = rows[idx] ? rows[idx].lap : 1;
      el.laps.textContent = `/${race.laps}`;
      const r = app.room;
      el.status.textContent = r && !r.online ? 'Reconnecting…' : '';
    }

    // Wrong-way warning: moving against the circuit direction for a moment.
    if (race.phase === 'racing' && !me.finished && car.speed > 90) {
      const near = car.near;
      const along = (car.vx * near.tx + car.vy * near.ty) / car.speed;
      wrongWay = along < -0.4 ? wrongWay + dt : 0;
    } else wrongWay = 0;
    if (wrongWay > 0.9 && !wrongShown) {
      wrongShown = true;
      banner('Wrong way', 'Turn around', 0, true);
    } else if (wrongWay === 0 && wrongShown) {
      wrongShown = false;
      hideBanner();
    }

    // Minimap
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.clearRect(0, 0, el.map.width, el.map.height);
    if (mapVersion !== track.version) drawOutline();
    mctx.drawImage(outline, 0, 0);
    mctx.setTransform(mdpr, 0, 0, mdpr, 0, 0);
    for (const e of race.entries.values()) {
      if (e.isMe || e.dnf) continue;
      mctx.fillStyle = colorById(e.car.color).hex;
      mctx.globalAlpha = e.connected ? 1 : 0.4;
      mctx.beginPath();
      mctx.arc(e.car.x * mscale + mox, e.car.y * mscale + moy, 3.6, 0, Math.PI * 2);
      mctx.fill();
    }
    mctx.globalAlpha = 1;
    mctx.fillStyle = colorById(car.color).hex;
    mctx.strokeStyle = '#fff';
    mctx.lineWidth = 2;
    mctx.beginPath();
    mctx.arc(car.x * mscale + mox, car.y * mscale + moy, 5, 0, Math.PI * 2);
    mctx.fill();
    mctx.stroke();
    // The next named corner within reach: its dot in yellow and its name beside it.
    const next = me.finished || race.phase !== 'racing' || !car.near ? null : track.nextCorner(car.near.s, CORNER_AHEAD);
    if (next) {
      const x = track.px[next.idx] * mscale + mox;
      const y = track.py[next.idx] * mscale + moy;
      mctx.fillStyle = '#ffd21a';
      mctx.beginPath();
      mctx.arc(x, y, 3, 0, Math.PI * 2);
      mctx.fill();
      mctx.font = '700 11px system-ui, sans-serif';
      const w = mctx.measureText(next.name).width;
      const lx = clamp(x - w / 2, 2, MW - w - 2);
      const ly = y < 22 ? y + 16 : y - 8;
      mctx.lineWidth = 3;
      mctx.strokeStyle = 'rgba(10,11,14,0.9)';
      mctx.strokeText(next.name, lx, ly);
      mctx.fillStyle = '#ffd21a';
      mctx.fillText(next.name, lx, ly);
    }
  }

  return { update, reset, count, go, banner, hideBanner, setLastLap, get lastLap() { return lastLap; } };
}
