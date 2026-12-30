import './styles/main.css';
import './styles/menu.css';
import './styles/lobby.css';
import './styles/game.css';
import { initKeyboard } from './ui/Keyboard.js';
import { canFullscreen, enterFullscreen, guardTouch, initViewport, isStandalone, toggleFullscreen } from './utils/Viewport.js';

import { MIN_PLAYERS } from './utils/Constants.js';
import { formatTime } from './utils/Helpers.js';
import { loadPlayerId, loadProfile, loadSettings, rejoinId, saveSettings, storePlayerId, storeRejoin } from './utils/Storage.js';
import { Track } from './game/Track.js';
import { Input } from './game/Input.js';
import { GameEngine } from './game/GameEngine.js';
import { AudioManager } from './audio/AudioManager.js';
import { RoomManager, newPlayerId } from './multiplayer/RoomManager.js';
import { RaceManager, qualiLap } from './multiplayer/RaceManager.js';
import { gridCandidates, normalizeCode, notReady, raceInProgress } from './multiplayer/PlayerManager.js';
import { SupabaseTransport, getSupabase, isSupabaseConfigured, saveResults, saveRoom, supabaseConfigProblem } from './multiplayer/SupabaseClient.js';
import { LocalTransport } from './multiplayer/LocalTransport.js';
import { $, closeModal, currentScreen, modal, showScreen, toast } from './ui/Dom.js';
import { initMenu } from './ui/MainMenu.js';
import { initLobby } from './ui/Lobby.js';
import { initHUD } from './ui/HUD.js';
import { initResults } from './ui/Results.js';
import { initSettings } from './ui/Settings.js';
import { initPitGame } from './ui/PitGame.js';
import { initChat } from './ui/Chat.js';
import { replayWindow } from './game/Replay.js';
import { GhostPlayer, loadGhost, makeGhost, saveGhost } from './game/Ghost.js';
import { initRecords } from './ui/RecordsScreen.js';
import { initSeason } from './ui/SeasonScreen.js';
import { addResult, loadSeason, nextRound, pointsFor, saveSeason, standings as seasonTable } from './multiplayer/Season.js';
import { catchUpBests, lapTrace, localBoard, makeRecord, markSent, saveLocal, sendRecord } from './multiplayer/Records.js';
import { TRACK_IDS } from './game/Tracks.js';

const params = new URLSearchParams(location.search);
const localMode = params.get('local') === '1';

const app = {
  settings: loadSettings(),
  profile: loadProfile(),
  room: null,
  solo: false,
  // 'supabase' = real online play, 'local' = same-browser test mode, null = not set up yet
  backend: localMode ? 'local' : isSupabaseConfigured() ? 'supabase' : null,
  touch: window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window,
};
app.track = new Track(app.settings.map);
app.audio = new AudioManager(app.settings);
app.input = new Input();
app.input.setKeys(app.settings.keys);
app.race = new RaceManager(app.track);
app.engine = new GameEngine($('#game'), app);
document.body.classList.toggle('touch-ui', app.touch);
initViewport();
initKeyboard();
if (app.touch) {
  guardTouch();
  if (canFullscreen() && !isStandalone()) {
    // Phones go full screen at the first tap (a browser only allows it from a tap).
    window.addEventListener('pointerup', (e) => e.pointerType !== 'mouse' && enterFullscreen(), { once: true });
    $('#hud-full').classList.remove('hidden');
    $('#hud-full').addEventListener('click', toggleFullscreen);
  } else if (!isStandalone() && !localStorage.getItem('f1mr.fsHint')) {
    // iPhone Safari cannot hide its bars for a web page; the home-screen icon can.
    localStorage.setItem('f1mr.fsHint', '1');
    setTimeout(() => toast('Full screen on iPhone: tap Share, then Add to Home Screen, and open the game from that icon.'), 1500);
  }
}
app.input.bindTouch($('#touch'));

let playerId = loadPlayerId(newPlayerId);
let endTimer = null;

// The first tap or key press unlocks audio (browsers block sound before that).
const unlock = () => {
  app.audio.unlock();
  app.audio.startMusic();
};
window.addEventListener('pointerdown', unlock, { once: true });
window.addEventListener('keydown', unlock, { once: true });

// ---------------------------------------------------------------------------
// Setup help
// ---------------------------------------------------------------------------
function showSetupHelp() {
  const problem = supabaseConfigProblem();
  const why =
    problem === 'secret_key'
      ? '<p><b>The key in the configuration is a secret / service-role key.</b> That key must never be put in a website. Replace it with the public <code>publishable</code> (or legacy <code>anon</code>) key.</p>'
      : problem === 'bad_url'
        ? '<p><b>The Supabase URL in the configuration does not look right.</b> It should look like <code>https://abcdefgh.supabase.co</code>.</p>'
        : '<p>Online play uses a free Supabase project as the realtime server. It has not been connected yet.</p>';
  modal({
    title: 'Online multiplayer needs a one-time setup',
    body: `${why}
      <ol>
        <li>Create a free project at <code>supabase.com</code>.</li>
        <li>Open <b>Project Settings &rarr; API Keys</b> and copy the <b>Project URL</b> and the <b>publishable</b> key.</li>
        <li>Paste both into <code>src/supabase.config.js</code>, then commit and push. The site redeploys by itself.</li>
      </ol>
      <p>Full steps, including the optional database tables, are in <code>README.md</code>.</p>
      <p>Meanwhile you can practise alone, or try the lobby and race flow between tabs of this browser in local test mode.</p>`,
    actions: [
      { label: 'Close' },
      {
        label: 'Local test mode',
        primary: true,
        onClick: () => {
          const u = new URL(location.href);
          u.searchParams.set('local', '1');
          location.href = u.toString();
        },
      },
    ],
  });
}

// ---------------------------------------------------------------------------
// UI modules
// ---------------------------------------------------------------------------
const menu = initMenu(app);
const lobby = initLobby(app);
const hud = initHUD(app);
const chat = initChat(app);
initRecords(app);
initSeason(app);
const results = initResults(app);
const settingsUi = initSettings(app);
app.engine.onFrame = (dt) => {
  if (currentScreen() === 'game') hud.update(dt);
};

const status = $('#menu-status');
if (app.backend === 'supabase') status.textContent = 'Online multiplayer is ready. Create a room and share the code.';
else if (app.backend === 'local') status.innerHTML = '<b>Local test mode.</b> Rooms only connect tabs of this browser on this device. <a id="exit-local">Exit test mode</a>';
else status.innerHTML = '<b>Online play is not set up yet.</b> Practice works now. <a id="setup-link">How to enable multiplayer</a>';
$('#setup-link')?.addEventListener('click', showSetupHelp);
$('#exit-local')?.addEventListener('click', () => {
  const u = new URL(location.href);
  u.searchParams.delete('local');
  location.href = u.toString();
});

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------
app.inviteUrl = (code) => {
  const u = new URL(location.origin + location.pathname);
  u.searchParams.set('room', code);
  if (app.backend === 'local') u.searchParams.set('local', '1');
  return u.toString();
};

const setRoomInUrl = (code) => {
  const u = new URL(location.href);
  if (code) u.searchParams.set('room', code);
  else u.searchParams.delete('room');
  history.replaceState(null, '', u.toString());
};

// The circuit on screen: the room's choice while in a room, otherwise my own.
// A race in progress keeps its circuit; the next race start sets it for everyone.
app.syncTrack = () => {
  if (app.engine.mode !== 'race') {
    const id = app.room ? app.room.map : app.settings.map;
    if (app.track.id !== id) app.track.load(id);
  }
  $('#menu-track').textContent = app.track.name;
  app.onTrackSync?.();
};
/** My own choice of circuit, made on a setup screen. */
app.setMap = (id) => {
  app.settings.map = id;
  saveSettings(app.settings);
  app.syncTrack();
};
app.syncTrack();

// ---------------------------------------------------------------------------
// Pit stops (hard mode)
// ---------------------------------------------------------------------------
const pitGame = initPitGame(app);
app.pitGame = pitGame;
const pitNote = $('#pit-note');
const renderPit = () => {
  const r = app.race;
  const live = r.active && r.me && !r.me.finished;
  const hard = r.mode === 'hard' && live;
  const tyres = live ? r.tyres : null;
  pitNote.classList.toggle('hidden', !hard && !tyres);
  if (tyres) {
    // Extreme mode: which lap the tyres are on, and what to do about it.
    const st = r.pit;
    let text = `Tyres: lap ${tyres.lap} of ${tyres.of}`;
    if (st.phase === 'stopped') text = '';
    else if (st.phase === 'in') text = 'Pit lane: stop in the yellow box';
    else if (tyres.worn) text = `Tyres worn out: top speed ${tyres.speed}%. Pit now`;
    else if (tyres.last) text = `Tyres: lap ${tyres.lap} of ${tyres.of}. Pit this lap`;
    pitNote.textContent = text;
    pitNote.classList.toggle('done', tyres.lap === 1 && st.phase !== 'in');
    pitNote.classList.toggle('warn', tyres.worn || (tyres.last && st.phase === 'none'));
    return;
  }
  if (!hard) return;
  const st = r.pit;
  let text = '';
  if (st.phase === 'stopped') text = '';
  else if (r.me.pits > 0) text = 'Pit stop done';
  else if (st.phase === 'in') text = 'Pit lane: stop in the yellow box';
  else if (r.me.tracker.crossings > r.laps) text = 'No pit stop: finish not counted. Pit, then cross the line';
  else if (r.mustPit) text = 'Final lap: pit now or your finish will not count';
  else text = 'You must pit before the end of the race';
  pitNote.textContent = text;
  pitNote.classList.toggle('done', r.me.pits > 0);
  pitNote.classList.toggle('warn', r.mustPit && st.phase === 'none');
};
app.race.on('pit', (st) => {
  if (st.phase === 'stopped') {
    pitGame.start(() => app.race.pitDone());
  } else if (st.phase !== 'stopped') {
    pitGame.stop();
  }
  renderPit();
});
app.connectRoom = async (kind, code) => {
  if (!app.backend) {
    showSetupHelp();
    return;
  }
  if (app.room) app.leaveRoom(false);
  // Back to a race I dropped out of: use the same player id, so the host can hand my car back.
  const back = kind === 'join' ? rejoinId(normalizeCode(code)) : null;
  const room = new RoomManager(() => (app.backend === 'local' ? new LocalTransport() : new SupabaseTransport()), back || playerId);
  room.on('identity', (id) => {
    playerId = id;
    storePlayerId(id);
  });
  if (kind === 'create') await room.create({ ...app.profile, map: app.settings.map, mode: app.settings.mode, weather: app.settings.weather, laps: app.settings.mode === 'extreme' ? app.settings.xLaps : undefined });
  else await room.join(code, app.profile, { rejoin: !!back });

  app.room = room;
  app.solo = false;
  app.race.attachRoom(room);
  if (kind === 'join') app.race.askResume(); // in case a race of mine is running here
  chat.attach(room);
  if (room.me.color !== app.profile.color) toast(`${app.profile.color} was taken, so you got the ${room.me.color} car.`);

  const refresh = () => {
    if (currentScreen() === 'lobby') lobby.render();
    else if (currentScreen() === 'results') results.refresh();
  };
  room.on('players', refresh);
  room.on('laps', refresh);
  room.on('mode', refresh);
  room.on('weather', refresh);
  room.on('map', () => {
    app.syncTrack();
    refresh();
  });
  room.on('joined', (p) => p.id !== room.id && room.players.length > 1 && toast(`${p.name} joined`, 'good'));
  room.on('left', (p) => toast(`${p.name} left the room`));
  room.on('host', (id, prev) => {
    if (prev !== null && id === room.id) toast('The host left. You are the host now.', 'good');
    refresh();
  });
  room.on('conn', (online) => {
    toast(online ? 'Reconnected' : 'Connection lost. Reconnecting…', online ? 'good' : '');
    refresh();
  });
  room.on('colorChanged', (c) => toast(`Colour clash: you now have the ${c} car.`));
  room.on('kicked', () => {
    app.race.abort();
    app.race.detachRoom();
    app.room = null;
    app.syncTrack();
    setRoomInUrl(null);
    showScreen('menu');
    toast('That room just filled up.');
  });

  setRoomInUrl(room.code);
  app.syncTrack();
  showScreen('lobby');
  lobby.render();
  if (kind === 'create' && app.backend === 'supabase') saveRoom(room.code, room.me.name, room.laps);
};

app.leaveRoom = (toMenu = true) => {
  app.race.sayBye(); // leaving on purpose: the others retire me now
  storeRejoin(null);
  stopReplay();
  pitGame.stop();
  chat.clear();
  clearTimeout(endTimer);
  app.race.abort();
  app.race.detachRoom();
  app.room?.leave();
  app.room = null;
  app.solo = false;
  app.season = null;
  app.audio.setEngine(false);
  app.input.enabled = false;
  app.engine.mode = 'attract';
  app.syncTrack();
  setRoomInUrl(null);
  if (toMenu) showScreen('menu');
};

app.hostStart = () => {
  const room = app.room;
  if (!room || !room.isHost) return;
  if (raceInProgress(room.players)) return toast('A race is still running.');
  const waiting = notReady(room.players, room.id);
  if (waiting.length) return toast(`Not everyone is ready yet. Waiting for: ${waiting.map((p) => p.name).join(', ')}.`);
  const grid = gridCandidates(room.players, room.id);
  if (grid.length < MIN_PLAYERS) return toast('At least 2 drivers are needed.');
  app.race.hostStart(grid, room.laps, room.map, room.mode, room.weather);
};

app.rematch = () => {
  app.audio.play('click');
  if (app.solo) {
    if (app.race.session === 'quali') return app.startQualifiedRace();
    if (!app.season) return app.startPractice();
    app.leaveRoom(false);
    return app.openSeason();
  }
  const room = app.room;
  if (!room) return;
  if (room.isHost) {
    room.setReady(true);
    app.hostStart();
  } else {
    room.setReady(!room.me.ready);
    results.refresh();
  }
};

app.backToLobby = () => {
  if (!app.room) return;
  app.room.setStatus('lobby', false);
  app.engine.mode = 'attract';
  app.syncTrack();
  showScreen('lobby');
  lobby.render();
};

// Alone on the track, or (vsAi) a race against five computer drivers. A rematch repeats the last choice.
app.startPractice = (vsAi = app.soloVsAi) => {
  app.audio.unlock();
  if (app.room) app.leaveRoom(false);
  app.solo = true;
  app.soloVsAi = !!vsAi;
  const name = app.profile.name.trim() || 'You';
  const laps = app.settings.mode === 'extreme' ? app.settings.xLaps : vsAi ? app.settings.aiLaps : 3;
  const quali = vsAi && app.settings.quali === 'on';
  app.season = null;
  app.soloArgs = { laps, map: app.settings.map, mode: app.settings.mode, ai: vsAi ? app.settings.ai : null, weather: app.settings.weather };
  app.race.startSolo({ ...app.profile, name }, laps, app.settings.map, app.settings.mode, vsAi ? app.settings.ai : null, app.settings.weather, { quali });
  if (!vsAi && app.settings.ghost === 'on') setGhost(loadGhost(app.track.id, app.race.weather));
};
const setGhost = (g) => (app.race.ghost = g ? new GhostPlayer(g) : null);

// After qualifying: the race itself, from the grid places of the session.
app.startQualifiedRace = () => {
  const grid = app.race.qualifiedGrid();
  if (!grid) return app.startPractice(true);
  app.audio.unlock();
  const name = app.profile.name.trim() || 'You';
  const a = app.soloArgs;
  app.race.startSolo({ ...app.profile, name }, a.laps, a.map, a.mode, a.ai, a.weather, { grid });
};

// Season: the next round, with the season's drivers, options and forecast.
app.startSeasonRound = () => {
  const s = loadSeason();
  const r = s ? nextRound(s) : null;
  if (r === null) return app.openSeason();
  app.audio.unlock();
  if (app.room) app.leaveRoom(false);
  app.solo = true;
  app.soloVsAi = true;
  app.season = { round: r, counted: false };
  const name = app.profile.name.trim() || 'You';
  app.soloArgs = { laps: s.laps, map: s.rounds[r], mode: s.mode, ai: s.ai, weather: s.weather[r] };
  const grid = s.drivers.map((d) => (d.id === 'solo' ? { ...d, name, color: app.profile.color, design: app.profile.design } : d));
  for (let i = grid.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [grid[i], grid[j]] = [grid[j], grid[i]];
  }
  app.race.startSolo({ ...app.profile, name }, s.laps, s.rounds[r], s.mode, s.ai, s.weather[r], { grid, quali: s.quali });
};

// ---------------------------------------------------------------------------
// Race events
// ---------------------------------------------------------------------------
const race = app.race;

race.on('lap', () => renderPit());
race.on('finish', () => renderPit());
race.on('go', () => {
  renderPit();
  if (race.session === 'quali') setTimeout(() => race.session === 'quali' && hud.banner('Qualifying', 'Out lap, then two timed laps: the faster one sets your grid place', 3500), 1500);
  else if (race.ghost) setTimeout(() => race.ghost && hud.banner('Ghost', `Your best lap here: ${formatTime(race.ghost.lapMs)}`, 2500), 1500);
});
race.on('end', () => {
  pitGame.stop();
  renderPit();
});
race.on('start', () => {
  stopReplay();
  if (app.room) storeRejoin(app.room.code, app.room.id);
  pitGame.stop();
  clearTimeout(endTimer);
  closeModal();
  app.room?.setStatus('racing', false);
  app.engine.mode = 'race';
  app.input.enabled = true;
  app.input.releaseAll();
  hud.reset();
  $('#hud-pause').classList.toggle('hidden', !app.solo);
  $('#hud-restart').classList.toggle('hidden', !app.solo);
  chat.setOnline(!app.solo && !!app.room);
  showScreen('game');
  app.audio.setEngine(true);
});
race.on('count', (c) => {
  hud.count(c);
  if (c <= 3) app.audio.play('light');
});
race.on('go', () => {
  hud.go();
  app.audio.play('go');
});
race.on('lap', ({ lap, lapTime }) => {
  recordLap(lapTime);
  keepGhost();
  hud.setLastLap(lapTime);
  app.audio.play('lap');
  if (lap === race.laps) hud.banner('Final lap', `Last lap ${formatTime(lapTime)}`);
  else hud.banner(`Lap ${lap}/${race.laps}`, `Last lap ${formatTime(lapTime)}`);
});
race.on('finish', ({ time, position }) => {
  app.audio.play('finish');
  const waiting = [...race.entries.values()].some((e) => !e.finished && !e.dnf);
  if (race.session === 'quali') {
    const q = qualiLap(race.me.tracker);
    hud.banner(`Qualifying P${position}`, (q ? `Best timed lap ${formatTime(q)}` : 'No timed lap') + (waiting ? ' · the others are finishing their laps' : ''), 0);
  } else hud.banner(`Finished P${position}`, waiting ? `${formatTime(time)} · waiting for the others` : formatTime(time), 0);
  const ct = race.me.tracker.crossTimes;
  if (ct.length >= 2) {
    recordLap(ct[ct.length - 1] - ct[ct.length - 2]); // the last lap
    keepGhost();
  }
});

// My best lap at a circuit in each condition is kept as the practice ghost. A faster lap
// replaces it, and in practice the new one drives from the next crossing on.
function keepGhost() {
  const ct = race.me.tracker.crossTimes;
  // A lap in changing conditions is not compared with dry or wet laps.
  if (ct.length < 2 || race.weather === 'changing') return;
  const from = ct[ct.length - 2];
  const to = ct[ct.length - 1];
  const old = loadGhost(app.track.id, race.weather);
  if (old && old.lapMs <= to - from) return;
  const g = makeGhost(race.recorder, app.track, from, to, race.weather);
  if (g && saveGhost(g) && app.solo && !app.soloVsAi && app.settings.ghost === 'on' && race.session === 'race') setGhost(g);
}

// Lap records: every lap I complete is kept in this browser (the best ten per circuit);
// the online leaderboard gets a lap when it beats my best at that circuit in the same
// conditions, which keeps a whole season well inside the leaderboard's hourly limit.
race.on('start', () => {
  app.lastRaced = app.track.id; // the Records screen opens on it
});
function recordLap(ms) {
  const rec = makeRecord({ track: app.track, name: race.me.car.name, lapMs: ms, weather: race.lapWeather, assist: app.settings.assist });
  if (!rec) return;
  const board = localBoard(rec.track);
  const best = board[0];
  const prev = board.find((r) => r.weather === rec.weather);
  const pb = saveLocal(rec) === 1;
  if (pb && best) toast(`New personal best on ${app.track.name}: ${formatTime(rec.lap_ms)}`, 'good');
  if (!prev || rec.lap_ms < prev.lap_ms) {
    if (app.backend === 'supabase') {
      // The path of the lap goes with it, for the leaderboard's check.
      const ct = race.me.tracker.crossTimes;
      const g = ct.length >= 2 ? makeGhost(race.recorder, app.track, ct[ct.length - 2], ct[ct.length - 1], 'day') : null;
      const where = app.track.name;
      getSupabase()
        .then((sb) => sendRecord(sb, rec, lapTrace(g)))
        .then((res) => {
          if (res === 'stored' || res === 'refused') markSent(rec);
          // Say so, so it is clear the lap is on the board.
          if (res === 'stored') setTimeout(() => toast(`${formatTime(rec.lap_ms)} saved to the ${where} leaderboard`, 'good'), pb && best ? 2500 : 0);
          else if (res === 'refused') toast('That lap was not accepted by the online leaderboard.');
          else if (res === 'busy') toast('The online leaderboard has had a lot of laps from you this hour: your best lap is sent later.');
        })
        .catch(() => {});
    }
  }
}
race.on('rain', () => hud.banner('Rain!', 'The track is getting wet: less grip, brake earlier', 3500, true));
race.on('playerFinish', (e) => race.session !== 'quali' && toast(`${e.car.name} finished`));
race.on('retired', (e) => toast(`${e.car.name} disconnected and is out of the race`));
race.on('startedWithoutMe', () => toast('A race started without you. Get ready for the next one.'));
race.on('rejoined', () => toast('Back in the race. Your car is where it was last seen.', 'good'));
race.on('end', (table) => {
  const raceId = race.raceId;
  // Season: a race (not qualifying) counts for the round it was started for, once.
  if (app.season && app.solo && race.session === 'race' && !app.season.counted) {
    const s = loadSeason();
    if (s && nextRound(s) === app.season.round) {
      const next = addResult(s, table);
      if (next !== s && saveSeason(next)) {
        app.season.counted = true;
        const pos = table.findIndex((r) => r.isMe) + 1;
        const champ = seasonTable(next);
        const place = champ.findIndex((r) => r.id === 'solo') + 1;
        const mine = champ[place - 1];
        app.season.note = `Season: +${pointsFor(pos)} points (P${pos}). You are P${place} in the championship with ${mine.points} points.`;
      }
    }
  }
  const laps = race.laps;
  const room = app.room;
  if (room && room.isHost && app.backend === 'supabase') saveResults(room.code, raceId, laps, table);
  // Let the chequered-flag moment breathe before the results appear.
  endTimer = setTimeout(() => {
    if (race.raceId !== raceId || race.phase !== 'ended') return;
    app.audio.setEngine(false);
    app.input.enabled = false;
    app.room?.setStatus('results', false);
    results.show(table, laps, race.session);
    showScreen('results');
    const mine = table.find((r) => r.isMe);
    if (mine && mine.pos === 1 && mine.finished) app.audio.play('victory');
  }, 2200);
});

// ---------------------------------------------------------------------------
// Replay of the player's last lap, from the results screen
// ---------------------------------------------------------------------------
const rpBar = $('#replay-bar');
const renderReplayButtons = (r) => {
  $('#rp-cam').textContent = r.cam === 'tv' ? 'Chase camera' : 'TV cameras';
  $('#rp-speed').textContent = r.speed === 1 ? '2\u00d7' : '1\u00d7';
};
function stopReplay() {
  if (!app.engine.replay) return;
  app.engine.stopReplay();
  rpBar.classList.add('hidden');
  if (currentScreen() === 'replay') showScreen('results');
}
$('#btn-replay').addEventListener('click', () => {
  const w = replayWindow(race.me, race.recorder);
  const clip = w && race.recorder.clip(w.from, w.to);
  if (!app.engine.startReplay(clip)) {
    toast('No replay for this race.');
    return;
  }
  $('#rp-title').textContent = race.me?.finished ? 'Your last lap' : 'The last minute';
  renderReplayButtons(app.engine.replay);
  rpBar.classList.remove('hidden');
  showScreen('replay');
});
$('#rp-exit').addEventListener('click', stopReplay);
$('#rp-cam').addEventListener('click', () => {
  const r = app.engine.replay;
  if (!r) return;
  r.cam = r.cam === 'tv' ? 'chase' : 'tv';
  r.tv = null;
  app.engine.renderer.resetCamera();
  renderReplayButtons(r);
});
$('#rp-speed').addEventListener('click', () => {
  const r = app.engine.replay;
  if (!r) return;
  r.speed = r.speed === 1 ? 2 : 1;
  renderReplayButtons(r);
});
app.engine.onReplay = (r) => {
  const p = r.player;
  const t = Math.max(0, r.t - p.clip.from);
  $('#rp-time').textContent = `${Math.floor(t / 60000)}:${((t % 60000) / 1000).toFixed(1).padStart(4, '0')}`;
  $('#rp-fill').style.width = `${(100 * t) / p.duration}%`;
};
window.addEventListener('keydown', (e) => {
  if (currentScreen() === 'replay' && e.code === 'Escape') stopReplay();
});

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------
const CAMERA_NAMES = { chase: 'Chase camera', cockpit: 'Cockpit camera' };
app.setCamera = (mode) => {
  app.engine.setCameraMode(mode);
  toast(CAMERA_NAMES[app.settings.camera], 'good');
  settingsUi.renderCamera();
};
const nextCamera = () => {
  app.setCamera(app.settings.camera === 'chase' ? 'cockpit' : 'chase');
};
$('#hud-cam').addEventListener('click', nextCamera);
window.addEventListener('keydown', (e) => {
  if (app.input.actionOf(e.code) === 'camera' && !e.repeat && currentScreen() === 'game') nextCamera();
});

// ---------------------------------------------------------------------------
// In-race buttons
// ---------------------------------------------------------------------------
$('#hud-mute').addEventListener('click', (e) => {
  app.audio.unlock();
  app.audio.setMuted(!app.audio.muted);
  e.currentTarget.textContent = app.audio.muted ? '\u{1F507}' : '\u{1F50A}';
});
$('#hud-quit').addEventListener('click', () => {
  if (race.paused) return;
  const wasRunning = app.solo && !pitGame.state.active && race.pause(); // nothing moves while you decide
  if (wasRunning) app.audio.setEngine(false);
  modal({
    title: app.season ? 'Leave this round?' : app.solo ? 'End practice?' : 'Leave the race?',
    body: app.season ? '<p>The race does not count: you can race this round again from the Season screen.</p>' : app.solo ? '<p>Your practice session will end.</p>' : '<p>You will leave the room and be classified as retired.</p>',
    actions: [
      { label: 'Keep racing', onClick: () => wasRunning && race.resume() },
      {
        label: 'Leave',
        primary: true,
        onClick: () => {
          const season = !!app.season;
          app.leaveRoom(!season);
          if (season) app.openSeason(); // back to the championship
        },
      },
    ],
  });
});
// Restart: only when racing alone. The same session again at once (practice, VS AI,
// qualifying or a season round), with the same drivers on the same grid places.
app.restartRace = () => {
  const a = app.soloArgs;
  if (!app.solo || app.room || !a || !race.startMsg || app.season?.counted) return;
  app.audio.unlock();
  closeModal();
  const name = app.profile.name.trim() || 'You';
  const grid = a.ai ? race.grid : undefined;
  race.abort();
  race.startSolo({ ...app.profile, name }, a.laps, a.map, a.mode, a.ai, a.weather, { grid, quali: race.session === 'quali' });
  if (!a.ai && app.settings.ghost === 'on' && race.weather !== 'changing') setGhost(loadGhost(app.track.id, race.weather));
};
let restartTap = 0;
const restartOnce = () => {
  if (performance.now() - restartTap < 400) return;
  restartTap = performance.now();
  app.restartRace();
};
$('#hud-restart').addEventListener('click', restartOnce);
$('#hud-restart').addEventListener('pointerup', (e) => e.pointerType === 'touch' && restartOnce());

// Pause: only when racing alone (practice, VS AI). Everything stops, and a 3-2-1 count leads back in.
const pauseRace = () => {
  if (!app.solo || pitGame.state.active || !race.pause()) return;
  app.input.releaseAll();
  app.audio.setEngine(false);
  modal({
    title: 'Paused',
    body: '<p>The race is stopped. The clock and the other cars wait for you.</p>',
    actions: [
      { label: 'Leave', onClick: () => app.leaveRoom() },
      { label: 'Restart', onClick: () => app.restartRace() },
      { label: 'Resume', primary: true, onClick: () => race.resume() },
    ],
  });
};
// A browser sends no click for a tap made while another finger holds the gas,
// so the pause button also listens for the finger lifting.
let pauseTap = 0;
const pauseOnce = () => {
  if (performance.now() - pauseTap < 400) return;
  pauseTap = performance.now();
  pauseRace();
};
$('#hud-pause').addEventListener('click', pauseOnce);
$('#hud-pause').addEventListener('pointerup', (e) => e.pointerType === 'touch' && pauseOnce());
race.on('resumeCount', (c) => {
  hud.count(c);
  app.audio.play('light');
});
race.on('resumed', () => {
  hud.go();
  app.audio.play('go');
  app.audio.setEngine(true);
});
window.addEventListener('keydown', (e) => {
  if (currentScreen() !== 'game' || !$('#modal').classList.contains('hidden')) return;
  if (app.solo && !e.repeat && app.input.actionOf(e.code) === 'restart') app.restartRace();
  else if (app.solo && (e.code === 'Escape' || app.input.actionOf(e.code) === 'pause')) pauseRace();
  else if (e.code === 'Escape') $('#hud-quit').click();
});

// Gamepad: the driving controls are read in Input; these are the other buttons.
// Y camera, Start pause (or leave, online), A hits a tyre in the pit stop. In a dialog
// A presses the highlighted button and B the other one.
app.input.onPadButton = (name) => {
  const box = $('#modal');
  if (!box.classList.contains('hidden')) {
    const btns = [...box.querySelectorAll('#modal-actions button')];
    const primary = btns.find((b) => b.classList.contains('btn-primary')) || btns[0];
    if (name === 'A') primary?.click();
    else if (name === 'B') (btns.find((b) => b !== primary) || primary)?.click();
    return;
  }
  if (currentScreen() === 'replay') {
    if (name === 'B' || name === 'START') stopReplay();
    else if (name === 'Y') $('#rp-cam').click();
    return;
  }
  if (currentScreen() !== 'game') return;
  if (name === 'A' && pitGame.state.active) pitGame.keyHit();
  else if (name === 'Y') nextCamera();
  else if (name === 'BACK' && app.solo) app.restartRace();
  else if (name === 'START') {
    if (app.solo) pauseRace();
    else $('#hud-quit').click();
  }
};
app.input.onPadConnect = (id, on) => toast(on ? 'Controller connected' : 'Controller disconnected', on ? 'good' : '');

// Leave cleanly when the page closes so the others see it immediately.
window.addEventListener('pagehide', () => app.room?.leave());

// Handle for the automated browser tests. Not present in the production build.
if (import.meta.env.DEV) window.__app = app;

app.engine.start();
// Fetch the online library in the background, so Create / Join do not wait for it.
if (app.backend === 'supabase') {
  setTimeout(() => getSupabase().catch(() => {}), 2500);
  // Best laps the leaderboard missed (offline, or the hourly limit) go up now, from their ghosts.
  setTimeout(async () => {
    try {
      const ghosts = TRACK_IDS.flatMap((id) => ['day', 'night', 'rain'].map((w) => loadGhost(id, w))).filter(Boolean);
      if (!ghosts.length) return;
      const { sent } = await catchUpBests(await getSupabase(), app.profile.name.trim() || 'You', ghosts);
      if (sent) toast(`${sent} best ${sent === 1 ? 'lap' : 'laps'} sent to the online leaderboard`, 'good');
    } catch {
      /* offline: next time */
    }
  }, 6000);
}
if (app.engine.failed) {
  modal({
    title: '3D graphics are not available',
    body: '<p>This game needs WebGL, which this browser or device has switched off or does not support.</p><p>Try a current version of Chrome, Edge, Firefox or Safari, and make sure hardware acceleration is turned on in the browser settings.</p>',
  });
}

// Invite links open straight on the join form. After a reload during a race in that room,
// go straight back in.
const invited = normalizeCode(params.get('room'));
if (invited.length === 6 && rejoinId(invited) && app.backend) {
  toast('Rejoining your race…');
  app.connectRoom('join', invited).catch((err) => {
    storeRejoin(null);
    toast(err.message || 'Could not rejoin.');
    menu.openPlay('join', invited);
  });
} else if (invited.length === 6) menu.openPlay('join', invited);
