import { loadGhost } from '../game/Ghost.js';
import { COLORS, DESIGNS, LAP_OPTIONS, colorById } from '../utils/Constants.js';
import { AI_LEVELS, aiLevel } from '../game/AIDriver.js';
import { trackDef } from '../game/Tracks.js';
import { buildMapPicker, buildModePicker, buildPicker, buildWeatherPicker } from './MapPicker.js';
import { formatTime, sanitizeName } from '../utils/Helpers.js';
import { saveProfile, saveSettings } from '../utils/Storage.js';
import { drawCarShape, paintCarPreview } from '../game/CarSprites.js';
import { paint3D, previewsReady } from './CarPreview3D.js';
import { normalizeCode } from '../multiplayer/PlayerManager.js';
import { $, $$, currentScreen, showScreen } from './Dom.js';

/** Build a colour picker. `taken` returns the colours that cannot be chosen. */
export function buildSwatches(root, getSelected, onPick, taken = () => []) {
  const render = () => {
    const blocked = taken();
    root.innerHTML = '';
    for (const c of COLORS) {
      const b = document.createElement('button');
      b.className = `swatch ${getSelected() === c.id ? 'sel' : ''}`;
      b.style.background = `linear-gradient(135deg, ${c.body} 50%, ${c.accent} 50%)`;
      b.title = `${c.name} (${c.team})`;
      b.setAttribute('aria-label', c.name);
      b.disabled = blocked.includes(c.id);
      b.addEventListener('click', () => {
        onPick(c.id);
        render();
      });
      root.appendChild(b);
    }
  };
  render();
  return render;
}

export function buildDesigns(root, getColor, getSelected, onPick) {
  const render = () => {
    root.innerHTML = '';
    for (const d of DESIGNS) {
      const b = document.createElement('button');
      b.className = `design ${getSelected() === d.id ? 'sel' : ''}`;
      const cv = document.createElement('canvas');
      b.appendChild(cv);
      b.insertAdjacentHTML('beforeend', `<b>${d.name}</b><small>${d.blurb}</small>`);
      b.addEventListener('click', () => {
        onPick(d.id);
        render();
      });
      root.appendChild(b);
      paintCarPreview(cv, getColor(), d.id);
    }
  };
  render();
  return render;
}

export function initMenu(app) {
  const profile = app.profile;

  // --- main menu ---
  $$('#screen-menu [data-act]').forEach((b) =>
    b.addEventListener('click', () => {
      app.audio.unlock();
      app.audio.play('click');
      const act = b.dataset.act;
      if (act === 'play' || act === 'create') openPlay('create');
      else if (act === 'join') openPlay('join');
      else if (act === 'practice') openSolo(false);
      else if (act === 'vsai') openSolo(true);
      else if (act === 'howto') showScreen('howto');
      else if (act === 'records') app.openRecords?.(app.lastRaced); // the circuit of my last race, if any
      else if (act === 'season') app.openSeason?.();
      else if (act === 'settings') showScreen('settings');
    }),
  );
  $$('[data-back]').forEach((b) =>
    b.addEventListener('click', () => {
      app.audio.play('click');
      showScreen(b.dataset.back || 'menu');
    }),
  );
  $('#menu-teams').innerHTML = COLORS.map((c) => `<span class="team-chip"><i style="background:${c.hex}"></i>${c.team}</span>`).join('');

  // --- hero car on the menu ---
  const hero = $('#menu-car');
  const hctx = hero.getContext('2d');
  let t = 0;
  let last = performance.now();
  // The 3D car is drawn once per colour, design and size, then moved around each frame.
  const heroPic = document.createElement('canvas');
  let heroKey = '';
  const drawHero = (ts) => {
    requestAnimationFrame(drawHero);
    if (currentScreen() !== 'menu' || document.hidden) {
      last = ts;
      return;
    }
    const dt = Math.min(0.05, (ts - last) / 1000);
    last = ts;
    t += dt;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = hero.clientWidth;
    const h = hero.clientHeight;
    if (hero.width !== Math.round(w * dpr) || hero.height !== Math.round(h * dpr)) {
      hero.width = Math.round(w * dpr);
      hero.height = Math.round(h * dpr);
    }
    hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hctx.clearRect(0, 0, w, h);
    const scale = Math.min(w / 62, h / 34);
    hctx.save();
    hctx.translate(w / 2, h / 2);
    hctx.rotate(-0.2);
    // Speed streaks behind the car
    const col = colorById(profile.color);
    for (let i = 0; i < 18; i++) {
      const y = ((i * 37) % 30) - 15;
      const phase = (t * (1.2 + (i % 4) * 0.4) + i * 0.37) % 1;
      const x = -20 * scale - phase * w * 0.7;
      const len = (30 + (i % 5) * 26) * (scale / 8);
      hctx.strokeStyle = i % 3 === 0 ? col.hex : 'rgba(255,255,255,0.5)';
      hctx.globalAlpha = (1 - phase) * 0.5;
      hctx.lineWidth = i % 3 === 0 ? 3 : 1.5;
      hctx.beginPath();
      hctx.moveTo(x, y * scale * 0.72);
      hctx.lineTo(x - len, y * scale * 0.72);
      hctx.stroke();
    }
    hctx.globalAlpha = 1;
    hctx.translate(Math.sin(t * 1.7) * 6, Math.sin(t * 9) * 0.8);
    if (previewsReady()) {
      const pw = Math.round(66 * scale);
      const ph = Math.round(40 * scale);
      const key = `${profile.color}|${profile.design}|${pw}x${ph}`;
      if (key !== heroKey) {
        heroKey = key;
        heroPic.style.width = `${pw}px`;
        heroPic.style.height = `${ph}px`;
        Object.defineProperty(heroPic, 'clientWidth', { value: pw, configurable: true });
        Object.defineProperty(heroPic, 'clientHeight', { value: ph, configurable: true });
        paint3D(heroPic, profile.color, profile.design, null, { yaw: -0.42, pitch: 0.2, zoom: 0.92 });
      }
      hctx.rotate(0.2); // the 3D view carries its own perspective
      hctx.drawImage(heroPic, -pw / 2, -ph / 2, pw, ph);
    } else {
      hctx.scale(scale, scale);
      hctx.fillStyle = 'rgba(0,0,0,0.45)';
      hctx.beginPath();
      hctx.ellipse(1, 4, 25, 10, 0, 0, Math.PI * 2);
      hctx.fill();
      drawCarShape(hctx, profile.color, profile.design);
    }
    hctx.restore();
  };
  requestAnimationFrame(drawHero);

  // --- driver setup ---
  const nick = $('#nick');
  nick.value = profile.name;
  nick.addEventListener('input', () => {
    profile.name = nick.value;
    saveProfile(profile);
  });
  const teamName = $('#team-name');
  let renderDesigns = () => {};
  const setTeam = () => (teamName.textContent = `Team: ${colorById(profile.color).team}`);
  const renderColors = buildSwatches($('#color-picker'), () => profile.color, (id) => {
    profile.color = id;
    saveProfile(profile);
    setTeam();
    renderDesigns();
  });
  renderDesigns = buildDesigns($('#design-picker'), () => profile.color, () => profile.design, (id) => {
    profile.design = id;
    saveProfile(profile);
  });
  setTeam();

  const setTab = (tab) => {
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $$('.tab-body').forEach((b) => b.classList.toggle('hidden', b.dataset.body !== tab));
    $('#play-error').textContent = '';
  };
  $$('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  const codeInput = $('#join-code');
  codeInput.addEventListener('input', () => (codeInput.value = normalizeCode(codeInput.value)));
  const error = (msg) => ($('#play-error').textContent = msg || '');
  const readName = () => {
    const raw = nick.value.trim();
    if (!raw) {
      error('Enter a nickname first.');
      nick.focus();
      return false;
    }
    profile.name = sanitizeName(raw);
    nick.value = profile.name;
    saveProfile(profile);
    return true;
  };
  const busy = (on) => {
    $('#btn-create').disabled = on;
    $('#btn-join').disabled = on;
  };
  const go = async (kind) => {
    app.audio.unlock();
    error('');
    if (!readName()) return;
    const code = normalizeCode(codeInput.value);
    if (kind === 'join' && code.length !== 6) {
      error('Enter the 6-character room code.');
      codeInput.focus();
      return;
    }
    busy(true);
    try {
      await app.connectRoom(kind, code);
    } catch (err) {
      error(err.message || 'Something went wrong. Please try again.');
    } finally {
      busy(false);
    }
  };
  $('#btn-create').addEventListener('click', () => go('create'));
  $('#btn-join').addEventListener('click', () => go('join'));
  codeInput.addEventListener('keydown', (e) => e.key === 'Enter' && go('join'));
  nick.addEventListener('keydown', (e) => e.key === 'Enter' && nick.blur());

  // --- VS AI / practice setup: mode and car, for VS AI also difficulty and laps, then start ---
  let soloVsAi = true;
  const s = app.settings;
  const aiTeam = $('#ai-team-name');
  let renderAiDesigns = () => {};
  const setAiTeam = () => (aiTeam.textContent = 'Team: ' + colorById(profile.color).team);
  const renderAiColors = buildSwatches($('#ai-color-picker'), () => profile.color, (id) => {
    profile.color = id;
    saveProfile(profile);
    setAiTeam();
    renderAiDesigns();
  });
  renderAiDesigns = buildDesigns($('#ai-design-picker'), () => profile.color, () => profile.design, (id) => {
    profile.design = id;
    saveProfile(profile);
  });
  const aiNote = () => ($('#ai-level-note').textContent = aiLevel(s.ai).blurb + '.');
  const pick = (key) => (id) => {
    app.audio.play('click');
    s[key] = id;
    saveSettings(s);
    aiNote();
  };
  const renderAiLevel = buildPicker($('#ai-level'), AI_LEVELS, () => s.ai, () => true, pick('ai'));
  // A hard race needs at least two laps (there is a pit stop to make).
  const minLaps = () => (s.mode === 'hard' ? 2 : 1);
  const lapOptions = LAP_OPTIONS.map((n) => ({ id: n, name: String(n), blurb: n + (n > 1 ? ' laps' : ' lap') }));
  const lockLaps = () => {
    for (const b of $$('#ai-laps button')) b.disabled = Number(b.textContent) < minLaps();
  };
  const renderAiLaps = buildPicker($('#ai-laps'), lapOptions, () => Math.max(s.aiLaps, minLaps()), () => true, (n) => {
    pick('aiLaps')(Math.max(n, minLaps()));
    setTimeout(lockLaps, 0);
  });
  // Extreme mode: laps on a slider, 10 to 50, also for practice. Otherwise the fixed choices (VS AI only).
  const xl = $('#ai-xlaps');
  const xr = xl.querySelector('input');
  const showLaps = () => {
    const extreme = s.mode === 'extreme';
    $('#ai-laps-field').classList.toggle('hidden', !soloVsAi && !extreme);
    $('#ai-laps').classList.toggle('hidden', extreme);
    xl.classList.toggle('hidden', !extreme);
    xr.value = s.xLaps;
    xl.querySelector('output').textContent = s.xLaps + ' laps';
  };
  xr.addEventListener('input', () => {
    s.xLaps = Number(xr.value);
    saveSettings(s);
    xl.querySelector('output').textContent = s.xLaps + ' laps';
  });
  const summary = () => {
    const track = trackDef(s.map);
    $('#solo-mode-note').textContent = s.mode === 'extreme' ? 'Extreme: 10 to 50 laps. Tyres last 4 laps: after that your top speed drops to 90%, then 5% more on every lap until you pit.' : s.mode === 'hard' ? 'Hard: one pit stop is compulsory, with a tyre-change game.' : 'Normal: a straight race, no pit stop.';
    showLaps();
    ghostNote();
    $('#ai-summary').textContent = (soloVsAi ? 'You against five computer drivers on ' : 'On your own on ') + track.name + '.';
  };
  const pickMap = (id) => {
    app.audio.play('click');
    app.setMap(id);
    summary();
  };
  const renderMap = buildMapPicker($('#solo-map'), () => s.map, () => true, pickMap);
  // Creating a room: the circuit and mode it starts with.
  const renderCreateMap = buildMapPicker($('#create-map'), () => s.map, () => true, pickMap);
  const renderCreateMode = buildModePicker($('#create-mode'), () => s.mode, () => true, (id) => pick('mode')(id));
  const renderWeather = buildWeatherPicker($('#solo-weather'), () => s.weather, () => true, (id) => {
    pick('weather')(id);
    ghostNote();
  });
  const renderCreateWeather = buildWeatherPicker($('#create-weather'), () => s.weather, () => true, pick('weather'));
  const renderMode = buildModePicker($('#solo-mode'), () => s.mode, () => true, (id) => {
    pick('mode')(id);
    summary();
    // Hard mode has no one-lap race: move the choice up and show it.
    s.aiLaps = Math.max(s.aiLaps, minLaps());
    saveSettings(s);
    renderAiLaps();
    lockLaps();
  });
  const ONOFF = [
    { id: 'off', name: 'Off', blurb: '' },
    { id: 'on', name: 'On', blurb: '' },
  ];
  const renderQuali = buildPicker($('#solo-quali'), ONOFF, () => s.quali, () => true, pick('quali'));
  const ghostNote = () => {
    const g = loadGhost(s.map, s.weather);
    $('#solo-ghost-note').textContent = s.weather === 'changing'
      ? 'There is no ghost in changing conditions: choose day, night or rain for one.'
      : g
      ? `A see-through car drives your best lap here (${formatTime(g.lapMs)}) from each line crossing, and the gap to it is shown.`
      : 'No lap saved here in these conditions yet: your best lap becomes the ghost.';
  };
  const renderGhost = buildPicker($('#solo-ghost'), ONOFF, () => s.ghost, () => true, (id) => {
    pick('ghost')(id);
    ghostNote();
  });
  $('#btn-vsai-start').addEventListener('click', () => {
    app.audio.unlock();
    app.audio.play('click');
    s.aiLaps = Math.max(s.aiLaps, minLaps());
    app.startPractice(soloVsAi);
  });
  function openSolo(vsAi) {
    soloVsAi = vsAi;
    $('#solo-title').textContent = vsAi ? 'VS AI' : 'Practice Laps';
    $('#btn-vsai-start span').textContent = vsAi ? 'Start Race' : 'Start Practice';
    $('#ai-level-field').classList.toggle('hidden', !vsAi);
    $('#solo-quali-field').classList.toggle('hidden', !vsAi);
    $('#solo-ghost-field').classList.toggle('hidden', vsAi);
    renderQuali();
    renderGhost();
    ghostNote();
    renderAiColors();
    renderAiDesigns();
    renderMap();
    renderMode();
    renderWeather();
    renderAiLevel();
    renderAiLaps();
    lockLaps();
    setAiTeam();
    aiNote();
    summary();
    showScreen('vsai');
  }

  function openPlay(tab, code) {
    setTab(tab);
    if (code) codeInput.value = normalizeCode(code);
    $('#play-mode').textContent = app.backend === 'local' ? 'Local test mode: only tabs in this browser on this device can join.' : '';
    showScreen('play');
    renderColors();
    renderDesigns();
    renderCreateMap();
    renderCreateMode();
    renderCreateWeather();
    if (!nick.value && !app.touch) nick.focus(); // on a phone the keyboard waits for a tap
  }

  return { openPlay };
}
