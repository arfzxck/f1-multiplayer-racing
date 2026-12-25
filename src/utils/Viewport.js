/**
 * Phones get the game in landscape whichever way they are held: when the
 * screen is upright the whole page is turned a quarter turn with CSS, so the
 * layout is always wider than it is tall.
 */
const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

// The on-screen keyboard always opens the way the phone is held, so while a
// text box has the cursor the page is shown upright as well.
let writing = false;
const isTextBox = (t) => !!t && !t.readOnly && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(t.type)));

export const view = {
  get rot() {
    return coarse && !writing && window.innerHeight > window.innerWidth;
  },
  get w() {
    return this.rot ? window.innerHeight : window.innerWidth;
  },
  get h() {
    return this.rot ? window.innerWidth : window.innerHeight;
  },
};

/** Screen coordinates of a pointer event, in the (possibly turned) layout. */
export function toLocal(clientX, clientY) {
  return view.rot ? [clientY, window.innerWidth - clientX] : [clientX, clientY];
}

const typing = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;

/** True when the browser can hide its own bars for a page (iPhone Safari cannot). */
export const canFullscreen = () => {
  const d = document.documentElement;
  return !!(d.requestFullscreen || d.webkitRequestFullscreen);
};
export const isStandalone = () => window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone === true;

/** Must be called from a tap or key press. Also asks for landscape, where the browser allows it. */
export async function enterFullscreen() {
  const d = document.documentElement;
  try {
    if (!fsEl()) await (d.requestFullscreen ? d.requestFullscreen({ navigationUI: 'hide' }) : d.webkitRequestFullscreen());
    await screen.orientation?.lock?.('landscape');
  } catch {
    /* refused: the CSS turn still gives a landscape layout */
  }
}
export function toggleFullscreen() {
  if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else enterFullscreen();
}

/**
 * Long or repeated presses on a phone must not select text, open the copy
 * menu, the magnifier or zoom the page.
 */
export function guardTouch() {
  const stop = (e) => e.cancelable && e.preventDefault();
  const opt = { passive: false };
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, stop, opt);
  document.addEventListener('contextmenu', (e) => !typing(e.target) && e.preventDefault());
  document.addEventListener('selectstart', (e) => !typing(e.target) && e.preventDefault());
  document.addEventListener('dblclick', stop, opt);
  const racing = () => document.body.classList.contains('racing');
  // Driving controls and the race view use pointer events only, so the touch
  // default (long-press menu, magnifier, double-tap zoom) can be cancelled.
  document.addEventListener(
    'touchstart',
    (e) => {
      const t = e.target;
      if (e.touches.length > 1 && !t.closest?.('button, input, a')) return stop(e);
      if (t.closest?.('.tbtn, #game, #pit-game') || (racing() && !t.closest?.('button, input, a, .modal'))) stop(e);
    },
    opt,
  );
  document.addEventListener('touchmove', (e) => (e.touches.length > 1 || racing()) && stop(e), opt);
  // Undo a zoom that got through anyway.
  let lastEnd = 0;
  document.addEventListener(
    'touchend',
    (e) => {
      const now = Date.now();
      if (now - lastEnd < 320 && !typing(e.target) && !e.target.closest?.('button, a, input')) stop(e);
      lastEnd = now;
    },
    opt,
  );
}

export function initViewport() {
  const apply = () => {
    const b = document.body;
    b.classList.toggle('rot', view.rot);
    b.style.width = view.rot ? `${view.w}px` : '';
    b.style.height = view.rot ? `${view.h}px` : '';
  };
  apply();
  const setWriting = (on, el) => {
    if (writing === on) return;
    const was = view.rot;
    writing = on;
    if (view.rot === was) return;
    apply();
    window.dispatchEvent(new Event('resize')); // the 3D view follows the layout
    if (on) requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }));
  };
  document.addEventListener('focusin', (e) => isTextBox(e.target) && setWriting(true, e.target));
  // Wait a moment: moving from one text box to the next must not flip the page twice.
  document.addEventListener('focusout', () => setTimeout(() => !isTextBox(document.activeElement) && setWriting(false), 80));
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => setTimeout(apply, 200));
}
