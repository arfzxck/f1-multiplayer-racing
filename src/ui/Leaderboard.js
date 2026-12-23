import { colorById } from '../utils/Constants.js';
import { escapeHtml } from '../utils/Helpers.js';

/** Live running order. Rows are rebuilt a few times per second, which is plenty. */
export function renderBoard(root, rows, laps) {
  let html = '';
  rows.forEach((r, i) => {
    let info;
    if (r.finished) info = 'FIN';
    else if (r.dnf) info = 'OUT';
    else if (!r.connected) info = '···';
    else info = `L${r.lap}/${laps}`;
    const pct = r.finished ? 100 : Math.round(r.lapFraction * 100);
    html += `<li class="${r.isMe ? 'me' : ''} ${r.dnf ? 'out' : ''}">
      <span class="p">${i + 1}</span><span class="c" style="background:${colorById(r.color).hex}"></span>
      <span class="n">${escapeHtml(r.name)}</span><span class="g">${info}</span>
      <span class="bar" style="width:${pct}%"></span></li>`;
  });
  root.innerHTML = html;
}
