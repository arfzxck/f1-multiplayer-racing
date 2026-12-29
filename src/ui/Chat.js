import { QUICK_CHAT, colorById } from '../utils/Constants.js';
import { $ } from './Dom.js';

const SHOW_MS = 6000; // how long a message stays in the feed
const MAX_LINES = 5;

/**
 * Quick chat: rows of fixed messages in the lobby, on the results screen and behind the
 * chat button in an online race; incoming and sent messages appear in a small feed.
 * During an online race the number keys 1-8 send the first eight messages.
 */
export function initChat(app) {
  const feed = $('#chat-feed');
  const menu = $('#hud-chat-menu');
  const btn = $('#hud-chat');

  const send = (id) => {
    if (!app.room?.active) return;
    if (!app.room.chat(id)) {
      // Too soon after the last message: a small shake instead.
      feed.classList.add('cool');
      setTimeout(() => feed.classList.remove('cool'), 300);
    }
  };

  const fill = (root, onSent) => {
    root.innerHTML = '';
    for (const q of QUICK_CHAT) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = q.text;
      b.className = 'chat-btn';
      b.addEventListener('click', () => {
        send(q.id);
        onSent?.();
      });
      root.appendChild(b);
    }
  };
  fill($('#lobby-chat'));
  fill($('#results-chat'));
  fill(menu, () => menu.classList.add('hidden'));

  btn.addEventListener('click', () => menu.classList.toggle('hidden'));

  const show = (m) => {
    const line = document.createElement('div');
    line.className = 'chat-line';
    const who = document.createElement('b');
    who.textContent = m.mine ? 'You' : m.name;
    who.style.color = colorById(m.color).hex;
    const text = document.createElement('span');
    text.textContent = m.text;
    line.append(who, text);
    feed.appendChild(line);
    while (feed.children.length > MAX_LINES) feed.firstChild.remove();
    setTimeout(() => {
      line.classList.add('gone');
      setTimeout(() => line.remove(), 400);
    }, SHOW_MS);
  };

  window.addEventListener('keydown', (e) => {
    const n = Number(e.key);
    if (!app.room?.active || app.solo || !(n >= 1 && n <= 8) || e.repeat) return;
    const typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
    if (typing) return;
    send(QUICK_CHAT[n - 1].id);
  });

  return {
    /** Listen to a room (call after creating or joining one). */
    attach(room) {
      room.on('chat', show);
    },
    /** Show the chat button only in an online race. */
    setOnline(on) {
      btn.classList.toggle('hidden', !on);
      $('#results-chat').classList.toggle('hidden', !on);
      if (!on) menu.classList.add('hidden');
    },
    clear() {
      feed.innerHTML = '';
      menu.classList.add('hidden');
    },
  };
}
