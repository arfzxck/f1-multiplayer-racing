import { TRACKS } from '../game/Tracks.js';
import { MODES, WEATHER } from '../utils/Constants.js';
import { AI_LEVELS } from '../game/AIDriver.js';

/**
 * A row of choice buttons. `current()` gives the selected id, `canPick()` whether
 * this player may change it.
 */
export function buildPicker(root, options, current, canPick, onPick) {
  const render = () => {
    root.innerHTML = '';
    for (const o of options) {
      const b = document.createElement('button');
      b.textContent = o.name;
      b.title = o.blurb;
      b.className = current() === o.id ? 'sel' : '';
      b.disabled = !canPick();
      b.addEventListener('click', () => {
        onPick(o.id);
        render();
      });
      root.appendChild(b);
    }
  };
  render();
  return render;
}

export const buildMapPicker = (root, current, canPick, onPick) => {
  root.classList.add('map-grid'); // 24 circuits: a grid of buttons, not one row
  return buildPicker(root, TRACKS, current, canPick, onPick);
};
export const buildAiPicker = (root, current, canPick, onPick) => buildPicker(root, AI_LEVELS, current, canPick, onPick);
export const buildModePicker = (root, current, canPick, onPick) => buildPicker(root, MODES, current, canPick, onPick);
export const buildWeatherPicker = (root, current, canPick, onPick) => buildPicker(root, WEATHER, current, canPick, onPick);
