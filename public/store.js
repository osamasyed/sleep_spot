// Saves everything in this browser. Nothing is sent anywhere.
const KEY = 'napcast.v1';
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

let memory = null; // used when the browser blocks storage
export let persistent = true;

export function load() {
  try { memory = parse(localStorage.getItem(KEY)); } catch { /* unreadable or blocked: start empty */ }
  return memory;
}

export function save(state) {
  memory = state;
  try {
    if (state) localStorage.setItem(KEY, JSON.stringify(state));
    else localStorage.removeItem(KEY);
    persistent = true;
  } catch { persistent = false; }
}

/** Rebuilds state from JSON text, keeping only known fields. Throws if it is not a backup. */
export function parse(text) {
  if (!text) return null;
  const raw = JSON.parse(text);
  const c = raw?.child;
  if (!c || typeof c.name !== 'string' || !DATE.test(c.birth) || !TIME.test(c.wake) || !TIME.test(c.bed) || !Array.isArray(raw.sleeps)) {
    throw new Error('not a backup');
  }
  const num = Number.isFinite;
  return {
    child: {
      name: c.name.slice(0, 40), birth: c.birth, due: DATE.test(c.due) ? c.due : '',
      naps: Number.isInteger(c.naps) && c.naps >= 0 && c.naps <= 6 ? c.naps : 0, wake: c.wake, bed: c.bed,
    },
    sleeps: raw.sleeps
      .filter((s) => s && num(s.start) && (s.end === null || (num(s.end) && s.end > s.start)))
      .map((s) => ({ id: newId(), type: s.type === 'night' ? 'night' : 'nap', start: s.start, end: s.end })),
    anchor: raw.anchor && num(raw.anchor.at) && num(raw.anchor.naps) ? { at: raw.anchor.at, naps: raw.anchor.naps } : null,
    keep: raw.keep && num(raw.keep.count) && num(raw.keep.at) ? { count: raw.keep.count, at: raw.keep.at } : null,
    sample: raw.sample === true,
  };
}

let count = 0;
export const newId = () => `s${Date.now().toString(36)}${(count++).toString(36)}`;
