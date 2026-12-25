import { view } from '../utils/Viewport.js';

/**
 * A phone's own keyboard always opens the way the phone is held, and a web
 * page cannot turn it. When the page is turned to landscape on an upright
 * phone, the text boxes therefore use this in-page keyboard instead, which
 * sits in the turned layout like everything else.
 */
const ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', '^zxcvbnm<', '-_ .'];

export function initKeyboard() {
  const inputs = [...document.querySelectorAll('input[type="text"]')];
  const kb = document.createElement('div');
  kb.className = 'kb hidden';
  const bar = document.createElement('div');
  bar.className = 'kb-bar';
  const label = document.createElement('small');
  const text = document.createElement('b');
  const done = document.createElement('button');
  done.type = 'button';
  done.dataset.k = 'done';
  done.textContent = 'DONE';
  bar.append(label, text, done);
  kb.appendChild(bar);
  for (const row of ROWS) {
    const r = document.createElement('div');
    r.className = 'kb-row';
    for (const ch of row) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.k = ch === '^' ? 'shift' : ch === '<' ? 'back' : ch === ' ' ? 'space' : ch;
      b.textContent = ch === '^' ? '⇧' : ch === '<' ? '⌫' : ch === ' ' ? 'SPACE' : ch;
      if (b.dataset.k.length > 1) b.className = `kb-${b.dataset.k}`;
      r.appendChild(b);
    }
    kb.appendChild(r);
  }
  document.body.appendChild(kb);

  let target = null;
  let caps = false;
  const allCaps = () => target?.getAttribute('autocapitalize') === 'characters';
  const paint = () => {
    text.textContent = target.value;
    text.classList.toggle('empty', !target.value);
    if (!target.value) text.textContent = target.placeholder;
    const up = caps || allCaps();
    kb.classList.toggle('caps', up);
    for (const b of kb.querySelectorAll('.kb-row button')) if (b.dataset.k.length === 1) b.textContent = up ? b.dataset.k.toUpperCase() : b.dataset.k;
  };
  const close = () => {
    if (!target) return;
    target.classList.remove('kb-target');
    target.dispatchEvent(new Event('change', { bubbles: true }));
    target = null;
    kb.classList.add('hidden');
    document.body.classList.remove('kb-open');
  };
  const open = (el) => {
    if (target === el) return;
    if (target) target.classList.remove('kb-target');
    target = el;
    el.classList.add('kb-target');
    caps = !el.value;
    label.textContent = el.id === 'join-code' ? 'ROOM CODE' : 'NICKNAME';
    kb.classList.remove('hidden');
    document.body.classList.add('kb-open');
    paint();
    requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
  };
  const put = (value) => {
    target.value = value;
    target.dispatchEvent(new Event('input', { bubbles: true })); // the page's own rules tidy the text
    paint();
  };
  const press = (k) => {
    if (k === 'done') return close();
    if (k === 'shift') {
      caps = !caps;
      return paint();
    }
    if (k === 'back') return put(target.value.slice(0, -1));
    const max = target.maxLength > 0 ? target.maxLength : 99;
    if (target.value.length >= max) return;
    const ch = k === 'space' ? ' ' : caps || allCaps() ? k.toUpperCase() : k;
    caps = false;
    put(target.value + ch);
  };

  kb.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const b = e.target.closest('button');
    if (!b || !target) return;
    b.classList.add('hit');
    setTimeout(() => b.classList.remove('hit'), 110);
    press(b.dataset.k);
  });
  for (const el of inputs) el.addEventListener('click', () => view.rot && open(el));
  document.addEventListener('pointerdown', (e) => target && !kb.contains(e.target) && !inputs.includes(e.target) && close());

  // Read-only keeps the phone's own keyboard shut while this one is in use.
  const sync = () => {
    for (const el of inputs) el.readOnly = view.rot;
    if (!view.rot) close();
  };
  sync();
  window.addEventListener('resize', sync);
  window.addEventListener('orientationchange', () => setTimeout(sync, 250));
}
