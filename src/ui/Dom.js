export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const SCREENS = ['menu', 'play', 'vsai', 'lobby', 'howto', 'settings', 'results', 'records', 'season'];
let current = 'menu';
export const currentScreen = () => current;

/** Show one screen. 'game' hides every screen and shows the race HUD. */
export function showScreen(name) {
  current = name;
  for (const s of SCREENS) $(`#screen-${s}`).classList.toggle('active', s === name);
  $('#hud').classList.toggle('hidden', name !== 'game');
  document.body.classList.toggle('racing', name === 'game');
  document.body.classList.toggle('replaying', name === 'replay');
  const active = $(`#screen-${name}`);
  if (active) active.scrollTop = 0;
}

export function toast(message, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3700);
}

/** actions: [{ label, primary, onClick }]. `body` is trusted HTML written in this codebase. */
export function modal({ title, body, actions = [{ label: 'Close' }] }) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = body;
  const box = $('#modal-actions');
  box.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = `btn ${a.primary ? 'btn-primary' : ''}`;
    const span = document.createElement('span');
    span.textContent = a.label;
    b.appendChild(span);
    b.addEventListener('click', () => {
      closeModal();
      a.onClick?.();
    });
    box.appendChild(b);
  }
  $('#modal').classList.remove('hidden');
}
export const closeModal = () => $('#modal').classList.add('hidden');
