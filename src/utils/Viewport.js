/**
 * Phones get the game in landscape whichever way they are held: when the
 * screen is upright the whole page is turned a quarter turn with CSS, so the
 * layout is always wider than it is tall.
 */
const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

export const view = {
  get rot() {
    return coarse && window.innerHeight > window.innerWidth;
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

export function initViewport() {
  const apply = () => {
    const b = document.body;
    b.classList.toggle('rot', view.rot);
    b.style.width = view.rot ? `${view.w}px` : '';
    b.style.height = view.rot ? `${view.h}px` : '';
  };
  apply();
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => setTimeout(apply, 200));
}
