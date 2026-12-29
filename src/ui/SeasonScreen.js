import { AI_LEVELS, aiLevel } from '../game/AIDriver.js';
import { trackDef } from '../game/Tracks.js';
import { WEATHER, colorById } from '../utils/Constants.js';
import { escapeHtml } from '../utils/Helpers.js';
import { SEASON, calendar, loadSeason, newSeason, nextRound, pointsFor, saveSeason, seasonOver, standings } from '../multiplayer/Season.js';
import { $, modal, showScreen } from './Dom.js';
import { buildPicker } from './MapPicker.js';

const WEATHER_NAMES = Object.fromEntries(WEATHER.map((w) => [w.id, w.name]));
const ORD = (n) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

/** The Season screen: a new season's options, or the championship table and the calendar. */
export function initSeason(app) {
  const opts = { ai: app.settings.ai, laps: 3, mode: 'normal', quali: false, length: 'full' };
  const pick = (key) => (id) => {
    app.audio.play('click');
    opts[key] = id;
    renderNew();
  };
  const pickers = [
    buildPicker($('#season-ai'), AI_LEVELS, () => opts.ai, () => true, pick('ai')),
    buildPicker($('#season-laps'), SEASON.LAPS.map((n) => ({ id: n, name: String(n), blurb: n + (n > 1 ? ' laps' : ' lap') })), () => opts.laps, () => true, pick('laps')),
    buildPicker($('#season-mode'), [{ id: 'normal', name: 'Normal', blurb: 'No pit stop' }, { id: 'hard', name: 'Hard', blurb: 'One compulsory pit stop' }], () => opts.mode, () => true, (id) => {
      pick('mode')(id);
      if (id === 'hard' && opts.laps < 2) pick('laps')(2);
    }),
    buildPicker($('#season-quali'), [{ id: false, name: 'Off', blurb: 'Random grid' }, { id: true, name: 'On', blurb: 'Qualify before each race' }], () => opts.quali, () => true, pick('quali')),
    buildPicker($('#season-length'), [{ id: 'full', name: `Full (${calendar('full').length})`, blurb: 'Every round' }, { id: 'short', name: `Short (${SEASON.SHORT})`, blurb: 'Rounds spread over the year' }], () => opts.length, () => true, pick('length')),
  ];

  function renderNew() {
    pickers.forEach((r) => r());
    // A hard race needs two laps.
    for (const b of $('#season-laps').querySelectorAll('button')) b.disabled = opts.mode === 'hard' && Number(b.textContent) < 2;
    $('#season-ai-note').textContent = aiLevel(opts.ai).blurb + '.';
  }

  function renderRun(s) {
    const table = standings(s);
    const r = nextRound(s);
    const over = r === null;
    const champ = table[0];
    const meRow = table.findIndex((t) => t.id === 'solo');
    const head = $('#season-head');
    if (over) head.innerHTML = champ.id === 'solo' ? '<em>You are the champion!</em>' : `<em>${escapeHtml(champ.name)}</em> is the champion. You finished ${ORD(meRow + 1)}.`;
    else head.textContent = `Round ${r + 1} of ${s.rounds.length} · ${aiLevel(s.ai).name} computer drivers · ${s.laps} ${s.laps > 1 ? 'laps' : 'lap'} · ${s.mode === 'hard' ? 'Hard' : 'Normal'}${s.quali ? ' · qualifying' : ''}`;
    $('#season-table').innerHTML = table
      .map((t, i) => {
        const name = t.id === 'solo' ? escapeHtml(app.profile.name.trim() || 'You') : escapeHtml(t.name);
        return `<tr class="${t.id === 'solo' ? 'me' : ''}"><td>${i + 1}</td><td><span class="chip" style="background:${colorById(t.color).hex}"></span>${name}</td><td><b>${t.points}</b></td><td>${t.wins}</td><td>${t.podiums}</td></tr>`;
      })
      .join('');
    const byId = new Map(s.drivers.map((d) => [d.id, d]));
    $('#season-cal').innerHTML = s.rounds
      .map((id, i) => {
        const res = s.results[i];
        const win = res ? byId.get(res.order[0]) : null;
        const mine = res ? res.order.indexOf('solo') + 1 : 0;
        const cls = i === r ? 'next' : res ? 'done' : '';
        const winner = win ? (win.id === 'solo' ? 'You' : escapeHtml(win.name)) : i === r ? '<span class="muted">Next</span>' : '';
        return `<tr class="${cls}"><td>${i + 1}</td><td>${escapeHtml(trackDef(id).name)}</td><td>${WEATHER_NAMES[s.weather[i]]}</td><td>${winner}</td><td>${mine ? `P${mine} <small class="muted">+${pointsFor(mine)}</small>` : ''}</td></tr>`;
      })
      .join('');
    const race = $('#btn-season-race');
    race.classList.toggle('hidden', over);
    if (!over) race.querySelector('span').textContent = `Race round ${r + 1}: ${trackDef(s.rounds[r]).name}`;
    $('#btn-season-quit span').textContent = over ? 'New season' : 'Abandon season';
    // Keep the next round in view in the calendar.
    requestAnimationFrame(() => $('#season-cal tr.next')?.scrollIntoView({ block: 'nearest' }));
  }

  function render() {
    const s = loadSeason();
    $('#season-new').classList.toggle('hidden', !!s);
    $('#season-run').classList.toggle('hidden', !s);
    if (s) renderRun(s);
    else renderNew();
  }

  $('#btn-season-start').addEventListener('click', () => {
    app.audio.unlock();
    app.audio.play('click');
    const name = app.profile.name.trim() || 'You';
    saveSeason(newSeason({ name, color: app.profile.color, design: app.profile.design }, opts));
    render();
  });
  $('#btn-season-race').addEventListener('click', () => {
    app.audio.unlock();
    app.audio.play('click');
    app.startSeasonRound();
  });
  $('#btn-season-quit').addEventListener('click', () => {
    app.audio.play('click');
    const s = loadSeason();
    const end = () => {
      saveSeason(null);
      render();
    };
    if (!s || seasonOver(s)) return end();
    modal({
      title: 'Abandon the season?',
      body: `<p>The championship so far (${s.results.length} of ${s.rounds.length} rounds) will be deleted.</p>`,
      actions: [{ label: 'Keep it' }, { label: 'Abandon', primary: true, onClick: end }],
    });
  });

  app.openSeason = () => {
    render();
    showScreen('season');
  };
}
