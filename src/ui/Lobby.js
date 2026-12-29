import { buildMapPicker, buildModePicker, buildWeatherPicker } from './MapPicker.js';
import { COLOR_IDS, LAP_OPTIONS, MAX_PLAYERS, MIN_PLAYERS, colorById, fixLaps } from '../utils/Constants.js';
import { escapeHtml } from '../utils/Helpers.js';
import { paintCarPreview } from '../game/CarSprites.js';
import { gridCandidates, notReady, raceInProgress } from '../multiplayer/PlayerManager.js';
import { $, toast } from './Dom.js';
import { buildDesigns, buildSwatches } from './MainMenu.js';

export function initLobby(app) {
  const room = () => app.room;
  let renderColors = () => {};
  let renderDesigns = () => {};

  renderColors = buildSwatches(
    $('#lobby-colors'),
    () => room()?.me?.color,
    (id) => {
      if (!room()?.setColor(id)) toast('That colour is already taken.');
      else {
        app.profile.color = id;
        renderDesigns();
      }
    },
    () => (room() ? room().players.filter((p) => p.id !== room().id).map((p) => p.color) : []),
  );
  renderDesigns = buildDesigns(
    $('#lobby-designs'),
    () => room()?.me?.color || COLOR_IDS[0],
    () => room()?.me?.design,
    (id) => {
      room()?.setDesign(id);
      app.profile.design = id;
    },
  );

  const renderMap = buildMapPicker(
    $('#map-picker'),
    () => room()?.map,
    () => !!room()?.isHost,
    (id) => room()?.setMap(id),
  );

  const renderMode = buildModePicker(
    $('#mode-picker'),
    () => room()?.mode,
    () => !!room()?.isHost,
    (id) => room()?.setMode(id),
  );

  const renderWeather = buildWeatherPicker(
    $('#weather-picker'),
    () => room()?.weather,
    () => !!room()?.isHost,
    (id) => room()?.setWeather(id),
  );

  const lapsRoot = $('#laps-picker');
  // Extreme mode: any number of laps from 10 to 50, on a slider.
  const slider = $('#laps-slider');
  const range = slider.querySelector('input');
  range.addEventListener('input', () => {
    slider.querySelector('output').textContent = range.value + ' laps';
    room()?.setLaps(Number(range.value));
  });
  const renderLaps = () => {
    const r = room();
    if (!r) return;
    const extreme = r.mode === 'extreme';
    lapsRoot.classList.toggle('hidden', extreme);
    slider.classList.toggle('hidden', !extreme);
    range.disabled = !r.isHost;
    if (extreme && document.activeElement !== range) range.value = r.laps;
    slider.querySelector('output').textContent = r.laps + ' laps';
    lapsRoot.innerHTML = '';
    for (const n of LAP_OPTIONS) {
      const b = document.createElement('button');
      b.textContent = n;
      b.className = r.laps === n ? 'sel' : '';
      b.disabled = !r.isHost || fixLaps(n, r.mode) !== n;
      b.addEventListener('click', () => {
        r.setLaps(n);
        renderLaps();
      });
      lapsRoot.appendChild(b);
    }
    $('#laps-note').textContent = r.isHost ? '' : '(set by host)';
    $('#map-note').textContent = r.isHost ? '' : '(set by host)';
    $('#mode-note').textContent = r.mode === 'hard' ? '(one pit stop each)' : r.mode === 'extreme' ? '(tyres last 4 laps)' : r.isHost ? '' : '(set by host)';
    $('#weather-note').textContent = r.isHost ? '' : '(set by host)';
    renderMap();
    renderMode();
    renderWeather();
  };

  $('#btn-ready').addEventListener('click', () => {
    const r = room();
    if (!r) return;
    app.audio.play('click');
    r.setReady(!r.me.ready);
  });
  $('#btn-start').addEventListener('click', () => app.hostStart());
  $('#btn-leave').addEventListener('click', () => app.leaveRoom());

  const copy = async (text, okMessage) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMessage, 'good');
    } catch {
      toast(`Copy this: ${text}`);
    }
  };
  $('#btn-copy').addEventListener('click', () => room() && copy(room().code, 'Room code copied'));
  $('#btn-share').addEventListener('click', async () => {
    const r = room();
    if (!r) return;
    const url = app.inviteUrl(r.code);
    const text = `Race me! Join my room with code ${r.code}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'F1 Multiplayer Racing', text, url });
        return;
      } catch {
        /* share sheet dismissed: fall back to copying */
      }
    }
    copy(`${text}: ${url}`, 'Invite link copied');
  });

  function render() {
    const r = room();
    if (!r || !r.me) return;
    const players = r.players;
    $('#room-code').textContent = r.code;
    $('#player-count').textContent = `${players.length}/${MAX_PLAYERS}`;
    const conn = $('#conn-state');
    conn.textContent = r.online ? (app.backend === 'local' ? 'Local test mode' : 'Connected') : 'Reconnecting';
    conn.classList.toggle('off', !r.online);

    const slots = $('#slots');
    slots.innerHTML = '';
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const p = players[i];
      const li = document.createElement('li');
      if (!p) {
        li.className = 'slot empty';
        li.innerHTML = `<span class="num">${i + 1}</span><span></span><span>Empty slot</span><span></span>`;
        slots.appendChild(li);
        continue;
      }
      const col = colorById(p.color);
      li.className = `slot ${p.id === r.id ? 'me' : ''}`;
      li.style.setProperty('--c', col.hex);
      const tags = [];
      if (p.id === r.hostId) tags.push('<span class="tag host">Host</span>');
      if (p.status === 'racing') tags.push('<span class="tag racing">Racing</span>');
      else if (p.status === 'results') tags.push('<span class="tag">Results</span>');
      if (p.ready) tags.push('<span class="tag ready">Ready</span>');
      else if (p.status === 'lobby') tags.push('<span class="tag">Not ready</span>');
      li.innerHTML = `<span class="num">${i + 1}</span><canvas></canvas>
        <span class="who"><b>${escapeHtml(p.name)}${p.id === r.id ? ' (you)' : ''}</b><small><i></i>${col.name} car &middot; ${col.team}</small></span>
        <span class="tags">${tags.join('')}</span>`;
      slots.appendChild(li);
      paintCarPreview(li.querySelector('canvas'), p.color, p.design);
    }

    const racing = raceInProgress(players);
    const banner = $('#lobby-banner');
    banner.classList.toggle('hidden', !racing);
    if (racing) banner.textContent = 'A race is in progress. You will be able to join the next one from here.';

    const ready = $('#btn-ready');
    ready.classList.toggle('on', r.me.ready);
    ready.textContent = r.me.ready ? 'Ready ✓ (tap to cancel)' : 'Ready';

    const hostId = players[0] ? players[0].id : null;
    const candidates = gridCandidates(players, hostId);
    const waiting = notReady(players, hostId);
    const start = $('#btn-start');
    start.classList.toggle('hidden', !r.isHost);
    start.disabled = !r.isHost || racing || candidates.length < MIN_PLAYERS || waiting.length > 0;
    let hint = '';
    if (racing) hint = 'Waiting for the current race to finish.';
    else if (players.length < MIN_PLAYERS) hint = 'Share the room code. At least 2 drivers are needed.';
    else if (waiting.length) hint = `Everyone must be ready before the race can start. Waiting for: ${waiting.map((p) => p.name).join(', ')}.`;
    else if (r.isHost) hint = `All ${candidates.length} drivers are ready. Start the race.`;
    else hint = 'Everyone is ready. Waiting for the host to start the race.';
    $('#lobby-hint').textContent = hint;

    renderColors();
    renderDesigns();
    renderLaps();
  }

  return { render };
}
