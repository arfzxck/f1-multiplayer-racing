import { saveSettings } from '../utils/Storage.js';
import { $ } from './Dom.js';
import { ASSISTS } from '../game/Assist.js';
import { ACTIONS, DEFAULT_KEYS, assignKey, canBind, keyName, normalizeKeys } from '../game/Keys.js';

export function initSettings(app) {
  const s = app.settings;
  const commit = () => {
    saveSettings(s);
    app.audio.applySettings();
  };
  const out = (input) => input.parentElement.querySelector('output');

  const range = (sel, get, set, fmt) => {
    const input = $(sel);
    input.value = get();
    out(input).textContent = fmt(get());
    input.addEventListener('input', () => {
      set(Number(input.value));
      out(input).textContent = fmt(get());
      commit();
    });
    return input;
  };
  range('#set-volume', () => Math.round(s.volume * 100), (v) => (s.volume = v / 100), (v) => `${v}%`);
  const music = range('#set-music', () => Math.round(s.music * 100), (v) => (s.music = v / 100), (v) => `${v}%`);
  music.addEventListener('change', () => app.audio.unlock());
  range('#set-sens', () => Math.round(s.sensitivity * 100), (v) => (s.sensitivity = v / 100), (v) => `${(v / 100).toFixed(1)}x`);

  const sfx = $('#set-sfx');
  sfx.checked = s.sfx;
  out(sfx).textContent = s.sfx ? 'On' : 'Off';
  sfx.addEventListener('change', () => {
    s.sfx = sfx.checked;
    out(sfx).textContent = s.sfx ? 'On' : 'Off';
    commit();
    app.audio.unlock();
    app.audio.play('click');
  });

  const qRoot = $('#set-quality');
  const renderQuality = () => {
    qRoot.innerHTML = '';
    for (const q of ['low', 'medium', 'high']) {
      const b = document.createElement('button');
      b.textContent = q[0].toUpperCase() + q.slice(1);
      b.className = s.quality === q ? 'sel' : '';
      b.addEventListener('click', () => {
        s.quality = q;
        commit();
        app.engine.applySettings();
        renderQuality();
      });
      qRoot.appendChild(b);
    }
  };
  renderQuality();

  const camRoot = $('#set-camera');
  const CAMERAS = [
    ['chase', 'Chase'],
    ['cockpit', 'Cockpit'],
  ];
  const renderCamera = () => {
    camRoot.innerHTML = '';
    for (const [id, label] of CAMERAS) {
      const b = document.createElement('button');
      b.textContent = label;
      b.className = s.camera === id ? 'sel' : '';
      b.addEventListener('click', () => app.setCamera(id));
      camRoot.appendChild(b);
    }
  };
  renderCamera();

  // Driving assist: steering and braking help, like the assists in F1 games.
  const asRoot = $('#set-assist');
  const renderAssist = () => {
    asRoot.innerHTML = '';
    for (const a of ASSISTS) {
      const b = document.createElement('button');
      b.textContent = a.name;
      b.className = s.assist === a.id ? 'sel' : '';
      b.addEventListener('click', () => {
        s.assist = a.id;
        commit();
        renderAssist();
      });
      asRoot.appendChild(b);
    }
  };
  renderAssist();

  // Braking marker on the road (not shown with the full assist, which brakes by itself).
  const bmRoot = $('#set-brakemarker');
  const renderMarker = () => {
    bmRoot.innerHTML = '';
    for (const [id, name] of [['on', 'On'], ['off', 'Off']]) {
      const b = document.createElement('button');
      b.textContent = name;
      b.className = s.brakeMarker === id ? 'sel' : '';
      b.addEventListener('click', () => {
        s.brakeMarker = id;
        commit();
        renderMarker();
      });
      bmRoot.appendChild(b);
    }
  };
  renderMarker();

  // Keyboard controls: two keys per action, changed by clicking one and pressing a key.
  const kRoot = $('#set-keys');
  const renderKeys = (waiting = null) => {
    kRoot.innerHTML = '';
    for (const a of ACTIONS) {
      const row = document.createElement('div');
      row.className = 'key-row';
      const label = document.createElement('span');
      label.textContent = a.name;
      row.appendChild(label);
      for (const slot of [0, 1]) {
        const b = document.createElement('button');
        const wait = waiting && waiting[0] === a.id && waiting[1] === slot;
        b.className = `key-btn ${wait ? 'waiting' : ''}`;
        b.textContent = wait ? 'Press a key…' : keyName(s.keys[a.id][slot]);
        b.addEventListener('click', () => {
          renderKeys([a.id, slot]);
          app.input.capture = (code) => {
            if (code !== 'Escape' && canBind(code)) {
              s.keys = assignKey(s.keys, a.id, slot, code);
              commit();
              app.input.setKeys(s.keys);
            }
            renderKeys();
          };
        });
        row.appendChild(b);
      }
      kRoot.appendChild(row);
    }
  };
  renderKeys();
  $('#keys-reset').addEventListener('click', () => {
    app.input.capture = null;
    s.keys = normalizeKeys(DEFAULT_KEYS);
    commit();
    app.input.setKeys(s.keys);
    renderKeys();
  });

  const fs = $('#set-fullscreen');
  const canFs = !!document.documentElement.requestFullscreen;
  fs.disabled = !canFs;
  const syncFs = () => {
    fs.checked = !!document.fullscreenElement;
    out(fs).textContent = !canFs ? 'N/A' : fs.checked ? 'On' : 'Off';
  };
  syncFs();
  fs.addEventListener('change', async () => {
    s.fullscreen = fs.checked;
    saveSettings(s);
    try {
      if (fs.checked) await document.documentElement.requestFullscreen();
      else if (document.fullscreenElement) await document.exitFullscreen();
    } catch {
      /* the browser refused (needs a user gesture or is unsupported) */
    }
    syncFs();
  });
  document.addEventListener('fullscreenchange', syncFs);

  return { renderCamera };
}
