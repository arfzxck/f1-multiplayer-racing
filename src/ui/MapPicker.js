import { TRACKS } from '../game/Tracks.js';

/** Circuit buttons. `current()` gives the selected id, `canPick()` whether this player may change it. */
export function buildMapPicker(root, current, canPick, onPick) {
  const render = () => {
    root.innerHTML = '';
    for (const t of TRACKS) {
      const b = document.createElement('button');
      b.textContent = t.name;
      b.title = t.blurb;
      b.className = current() === t.id ? 'sel' : '';
      b.disabled = !canPick();
      b.addEventListener('click', () => {
        onPick(t.id);
        render();
      });
      root.appendChild(b);
    }
  };
  render();
  return render;
}
