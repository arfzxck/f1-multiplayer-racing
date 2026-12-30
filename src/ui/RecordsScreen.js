import { trackDef } from '../game/Tracks.js';
import { WEATHER } from '../utils/Constants.js';
import { escapeHtml, formatTime } from '../utils/Helpers.js';
import { fetchBoard, localBoard } from '../multiplayer/Records.js';
import { getSupabase } from '../multiplayer/SupabaseClient.js';
import { $, showScreen } from './Dom.js';
import { buildMapPicker, buildPicker } from './MapPicker.js';

const ASSIST_NAMES = { full: 'Steer + brake', brake: 'Braking', off: 'None' };
const WEATHER_NAMES = Object.fromEntries(WEATHER.map((w) => [w.id, w.name]));
const FILTERS = [
  { id: 'all', name: 'All', blurb: 'Every condition' },
  { id: 'dry', name: 'Dry', blurb: 'Day and night' },
  { id: 'wet', name: 'Rain', blurb: 'Rain only' },
];

/** The Records screen: online leaderboard and this browser's best laps, per circuit. */
export function initRecords(app) {
  let trackId = app.settings.map;
  let filter = 'all';
  let ask = 0; // ignore answers to older requests

  const date = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
  };

  const renderLocal = () => {
    const wet = filter === 'all' ? null : filter === 'wet';
    const rows = localBoard(trackId).filter((r) => wet === null || (r.weather === 'rain') === wet);
    $('#rec-local').innerHTML = rows.length
      ? rows.map((r, i) => `<tr><td>${i + 1}</td><td>${formatTime(r.lap_ms)}</td><td>${WEATHER_NAMES[r.weather] || ''}</td><td>${ASSIST_NAMES[r.assist] || ''}</td><td>${date(r.created_at)}</td></tr>`).join('')
      : '<tr><td colspan="5" class="hint">No laps yet. Finish a race or practice here to set one.</td></tr>';
  };

  const renderOnline = async () => {
    const status = $('#rec-status');
    const body = $('#rec-online');
    const sb = app.backend === 'supabase' ? await getSupabase().catch(() => null) : null;
    if (!sb) {
      status.textContent = 'The online leaderboard needs the Supabase connection.';
      body.innerHTML = '';
      return;
    }
    const n = ++ask;
    status.textContent = 'Loading…';
    const res = await fetchBoard(sb, trackId, filter === 'all' ? null : filter === 'wet');
    if (n !== ask) return;
    if (res.error) {
      status.textContent = res.error === 'missing' ? 'The online leaderboard is not set up yet (see README: lap records). Your own laps are kept on the right.' : 'Could not load the leaderboard. Try again later.';
      body.innerHTML = '';
      return;
    }
    const me = (app.profile.name || '').toLowerCase();
    status.textContent = res.rows.length ? `${trackDef(trackId).name}: best lap of each driver.` : 'No laps on this circuit yet. Be the first.';
    body.innerHTML = res.rows
      .map((r, i) => {
        const mine = r.name.toLowerCase() === me ? ' class="me"' : '';
        return `<tr><td>${i + 1}</td><td${mine}>${escapeHtml(r.name)}</td><td>${formatTime(r.lap_ms)}</td><td>${WEATHER_NAMES[r.weather] || ''}</td><td>${ASSIST_NAMES[r.assist] || ''}</td><td>${date(r.created_at)}</td></tr>`;
      })
      .join('');
  };

  const refresh = () => {
    renderLocal();
    renderOnline();
  };
  const renderMap = buildMapPicker($('#rec-map'), () => trackId, () => true, (id) => {
    trackId = id;
    refresh();
  });
  buildPicker($('#rec-wet'), FILTERS, () => filter, () => true, (id) => {
    filter = id;
    refresh();
  });

  /** Open on a circuit (or the one shown last); Back returns to `from` (default the menu). */
  app.openRecords = (id, from = 'menu') => {
    if (id) trackId = id;
    $('#screen-records [data-back]').dataset.back = from;
    renderMap();
    showScreen('records');
    refresh();
  };
}
