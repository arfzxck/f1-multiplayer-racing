import { colorById } from '../utils/Constants.js';
import { escapeHtml, formatGap, formatTime } from '../utils/Helpers.js';
import { paintCarPreview } from '../game/CarSprites.js';
import { gridCandidates, raceInProgress } from '../multiplayer/PlayerManager.js';
import { $ } from './Dom.js';

export function initResults(app) {
  $('#btn-rematch').addEventListener('click', () => app.rematch());
  $('#btn-to-lobby').addEventListener('click', () => app.backToLobby());
  $('#btn-to-menu').addEventListener('click', () => app.leaveRoom());
  // This circuit's lap records, then back here.
  $('#btn-records').addEventListener('click', () => app.openRecords?.(app.track.id, 'results'));

  let quali = false;
  function show(results, laps, session = 'race') {
    quali = session === 'quali';
    const winner = results[0];
    const line = $('#winner-line');
    // "You" (a driver with no nickname) takes the verb without the s.
    const you = winner && winner.isMe && winner.name === 'You';
    if (quali) line.innerHTML = winner && winner.finished ? `<em>${escapeHtml(winner.name)}</em> ${you ? 'take' : 'takes'} pole position!` : 'Qualifying over';
    else if (winner && winner.finished) line.innerHTML = `<em>${escapeHtml(winner.name)}</em> ${you ? 'win' : 'wins'} the race!`;
    else line.textContent = 'Race over';

    // Podium: 2nd, 1st, 3rd from left to right
    const podium = $('#podium');
    podium.innerHTML = '';
    const order = [1, 0, 2];
    const heights = { 0: '100px', 1: '70px', 2: '48px' };
    const delays = { 0: '0.5s', 1: '0.25s', 2: '0s' };
    for (const i of order) {
      const r = results[i];
      if (!r) continue;
      const div = document.createElement('div');
      div.className = `pod p${i + 1}`;
      div.style.setProperty('--c', colorById(r.color).hex);
      div.style.setProperty('--h', heights[i]);
      div.style.setProperty('--d', delays[i]);
      div.innerHTML = `<canvas></canvas><div class="pname">${escapeHtml(r.name)}</div><div class="step">${i + 1}</div>`;
      podium.appendChild(div);
      paintCarPreview(div.querySelector('canvas'), r.color, r.design, -0.12);
    }

    const body = $('#results-body');
    body.innerHTML = results
      .map((r) => {
        const none = quali ? 'No timed lap' : 'Not finished';
        const time = r.finished ? formatTime(r.time) : r.dnf ? '<span class="muted">Retired</span>' : `<span class="muted">${none}</span>`;
        const gap = r.finished ? (r.pos === 1 ? `<span class="muted">${quali ? 'Pole' : 'Winner'}</span>` : formatGap(r.gap)) : '';
        const best = r.bestLap ? formatTime(r.bestLap) : '<span class="muted">--</span>';
        return `<tr class="${r.isMe ? 'me' : ''}"><td>P${r.pos}</td>
          <td><span class="chip" style="background:${colorById(r.color).hex}"></span>${escapeHtml(r.name)}</td>
          <td>${time}</td><td>${gap}</td><td>${r.laps}/${laps}</td><td>${best}</td></tr>`;
      })
      .join('');
    refresh();
  }

  /** Update the buttons and hint for the current room state. */
  function refresh() {
    const room = app.room;
    const rematch = $('#btn-rematch');
    const label = rematch.querySelector('span');
    const hint = $('#results-hint');
    $('#btn-to-lobby').classList.toggle('hidden', !room);
    if (!room) {
      const season = app.season;
      label.textContent = quali ? 'Start the race' : season ? 'Back to the season' : 'Race Again';
      rematch.disabled = false;
      hint.textContent = quali ? 'You start from the grid place you qualified for.' : season?.note || '';
      return;
    }
    const others = gridCandidates(room.players).filter((p) => p.id !== room.id).length;
    const busy = raceInProgress(room.players);
    if (room.isHost) {
      label.textContent = 'Rematch';
      rematch.disabled = busy || others < 1;
      hint.textContent = busy ? 'Some drivers are still racing.' : others < 1 ? 'Waiting for another driver to stay for a rematch.' : `Rematch starts a new race with ${others + 1} drivers in this room.`;
    } else {
      label.textContent = room.me.ready ? 'Ready for rematch ✓' : 'Rematch';
      rematch.disabled = false;
      hint.textContent = room.me.ready ? 'Waiting for the host to start the rematch.' : 'The host starts the rematch. Stay here to be included.';
    }
  }

  return { show, refresh };
}
