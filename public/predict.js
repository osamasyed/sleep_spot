// Predicts the next nap or bedtime. Pure functions: no DOM, no storage, no clock reads.
// All times are epoch milliseconds, all durations are minutes unless named otherwise.

export const MIN = 60_000;
const DAY = 24 * 60 * MIN;

// [age in months, shortest window, longest window]. Up to 12 months these smooth the
// Cleveland Clinic table (https://health.clevelandclinic.org/wake-windows-by-age).
// Past 12 months they are our own estimate, sized to fit one or two naps in a day.
const WINDOWS = [
  [0, 30, 60], [1, 45, 90], [2, 60, 120], [3.5, 75, 150], [6, 120, 240],
  [8.5, 150, 270], [11, 180, 360], [15, 210, 360], [24, 270, 420], [36, 300, 480],
];
// [age in months, total daytime sleep]. Estimates, used to space the day.
const DAY_SLEEP = [[0, 330], [3, 240], [6, 180], [9, 165], [12, 150], [18, 120], [30, 90]];

const SHORT_NAP = 40;
const CATNAP = 30;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function interpolate(table, x, col = 1) {
  if (x <= table[0][0]) return table[0][col];
  for (let i = 1; i < table.length; i++) {
    const a = table[i - 1], b = table[i];
    if (x <= b[0]) return a[col] + ((b[col] - a[col]) * (x - a[0])) / (b[0] - a[0]);
  }
  return table.at(-1)[col];
}

const localDate = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};

/** Age in months. Babies born 3+ weeks early are counted from their due date. */
export function ageMonths(child, at) {
  const birth = localDate(child.birth);
  const due = child.due ? localDate(child.due) : birth;
  const from = due - birth >= 21 * DAY ? due : birth;
  return Math.max(0, (at - from) / DAY / 30.44);
}

export function defaultNaps(months) {
  return months < 3 ? 5 : months < 5 ? 4 : months < 8 ? 3 : months < 15 ? 2 : 1;
}

// [from age in months, fewest, most]. Published guidance varies, so these span
// Nemours KidsHealth, Healthline and The Bump. Links are in the README.
const NAP_RANGES = [[4, 2, 4], [6, 2, 3], [9, 2, 2], [12, 1, 2], [18, 1, 1], [36, 0, 1]];

/** Usual naps a day as {lo, hi}, or null for young babies with no set number. */
export function napRange(months) {
  const row = NAP_RANGES.findLast(([from]) => months >= from);
  return row ? { lo: row[1], hi: row[2] } : null;
}

export const napTarget = (child, at) => child.naps || defaultNaps(ageMonths(child, at));

export function windowRange(months) {
  return { lo: interpolate(WINDOWS, months, 1), hi: interpolate(WINDOWS, months, 2) };
}

const minutesOf = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

function atClock(dayTs, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(dayTs).setHours(h, m, 0, 0);
}

/** First time at or after `ts` that the clock reads hhmm. */
function nextClock(ts, hhmm) {
  const t = atClock(ts, hhmm);
  if (t >= ts) return t;
  const d = new Date(ts);
  d.setDate(d.getDate() + 1);
  return atClock(d.getTime(), hhmm);
}

/** The latest 4 AM: naps before it belong to the previous day. */
export function dayFloor(ts) {
  const d = new Date(ts);
  if (d.getHours() < 4) d.setDate(d.getDate() - 1);
  return d.setHours(4, 0, 0, 0);
}

/** Awake time before sleep number `slot` (0 = first nap), before any personal adjustment. */
export function baseWindow(child, slot, at) {
  const months = ageMonths(child, at);
  const naps = napTarget(child, at);
  const { lo, hi } = windowRange(months);
  const span = minutesOf(child.bed) - minutesOf(child.wake);
  const average = (span - interpolate(DAY_SLEEP, months)) / (naps + 1);
  // Windows usually stretch through the day: shortest before the first nap, longest before bed.
  const ramp = 0.88 + 0.24 * (Math.min(slot, naps) / naps);
  return clamp(average * ramp, lo, hi);
}

const sorted = (sleeps) => [...sleeps].sort((a, b) => a.start - b.start);

/**
 * How this baby's real wake windows before naps compare with the age-based ones,
 * from the last 14 days. 1.1 means they usually stay up 10% longer.
 */
export function learn(state, now) {
  const ratios = [];
  let slot = null, prev = null;
  for (const s of sorted(state.sleeps)) {
    if (prev && s.type === 'nap' && slot !== null) {
      const gap = (s.start - prev.end) / MIN;
      const ratio = gap / baseWindow(state.child, slot, s.start);
      if (ratio > 0.4 && ratio < 2) {
        if (now - s.start < 14 * DAY) ratios.push(ratio);
      } else if (ratio >= 2) slot = null; // probably a sleep that was never logged
    }
    if (s.type === 'night') slot = 0;
    else if (slot !== null) slot++;
    if (!s.end) break;
    prev = s;
  }
  const samples = ratios.length;
  if (samples < 4) return { factor: 1, samples };
  ratios.sort((a, b) => a - b);
  const mid = samples >> 1;
  const median = samples % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2;
  // Trust the log more as it grows.
  const factor = clamp(1 + (median - 1) * (samples / (samples + 6)), 0.8, 1.25);
  return { factor, samples };
}

/**
 * Nap counts for the past week's fully logged days. A day needs the night before it, the
 * night after it, and no awake gap so long that a nap was probably left out.
 */
export function napDays(state, now) {
  const sleeps = sorted(state.sleeps).filter((s) => s.end);
  const days = [];
  let woke = null, naps = 0, whole = false, prev = null;
  for (const s of sleeps) {
    if (prev) {
      const gap = (s.start - prev.end) / MIN;
      if (gap > windowRange(ageMonths(state.child, s.start)).hi * 1.35) whole = false;
    }
    if (s.type === 'nap') naps++;
    else {
      const sameDay = woke !== null && s.start - woke > 8 * 60 * MIN && s.start - woke < 20 * 60 * MIN;
      if (sameDay && whole && now - s.start < 7 * DAY) days.push(naps);
      // This night closed the day. Waking in the middle of it does not open a new one.
      woke = isNightWaking(state.child, s, s.end) ? null : s.end;
      naps = 0;
      whole = true;
    }
    prev = s;
  }
  return days;
}

/**
 * Offers a different nap count when at least four full days, and three in four of them,
 * agree on it. Returns {count, days, of, current, usual} or null. Never changes anything itself.
 */
export function suggestNaps(state, now) {
  const all = napDays(state, now);
  if (all.length < 4) return null;
  const tally = new Map();
  for (const n of all) tally.set(n, (tally.get(n) || 0) + 1);
  const [count, days] = [...tally].sort((a, b) => b[1] - a[1])[0];
  const current = napTarget(state.child, now);
  if (days < 4 || days / all.length < 0.75 || count === current || count < 1 || count > 6) return null;
  const { keep } = state;
  if (keep && keep.count === count && now - keep.at < 14 * DAY) return null;
  const range = napRange(ageMonths(state.child, now));
  return { count, days, of: all.length, current, usual: !range || (count >= range.lo && count <= range.hi) };
}

/** One forecast sleep after waking at `woke` with `done` naps behind them. */
function step(child, { woke, done, lastNap, factor }, now) {
  const months = ageMonths(child, woke);
  const naps = napTarget(child, woke);
  const { lo, hi } = windowRange(months);
  const bed = atClock(dayFloor(woke), child.bed);
  const short = lastNap !== null && lastNap < SHORT_NAP;
  const size = (slot) => clamp(baseWindow(child, slot, woke) * factor * (short ? 0.88 : 1), lo * 0.85, hi * 1.1);
  const full = interpolate(DAY_SLEEP, months) / naps;
  const fits = (at, len) => at + (len + lo) * MIN <= bed + 60 * MIN;
  const make = (kind, at, window, extra) => {
    const half = clamp(window * 0.12, 8, 25) * MIN;
    return { kind, at, from: at - half, to: at + half, window, short, ...extra };
  };

  if (done < naps) {
    const w = size(done), at = woke + w * MIN;
    if (fits(Math.max(at, now), full * 0.6)) return make('nap', at, w, { length: full });
  } else if (naps > 1) {
    // All naps done but bedtime is still far away: bridge with a short one.
    const w = size(naps), at = woke + w * MIN;
    if (at < bed - 75 * MIN && fits(Math.max(at, now), CATNAP)) return make('nap', at, w, { length: CATNAP, extra: true });
  }
  const w = size(naps);
  const at = clamp(bed, woke + 0.8 * w * MIN, woke + 1.2 * w * MIN);
  return make('bed', at, w, { early: done < naps });
}

function forecast(child, from, now) {
  const plan = [];
  let cur = from;
  for (let i = 0; i < 9; i++) {
    const s = step(child, cur, now);
    plan.push(s);
    if (s.kind === 'bed') break;
    const start = i === 0 ? Math.max(s.at, now) : s.at;
    cur = { woke: start + s.length * MIN, done: cur.done + 1, lastNap: s.extra ? null : s.length, factor: cur.factor };
    if (cur.lastNap !== null && cur.lastNap < SHORT_NAP) cur.lastNap = null; // expected, not a cut-short nap
  }
  return plan;
}

/** Did this wake-up happen in the middle of the night? */
function isNightWaking(child, last, now) {
  if (!last || last.type !== 'night' || !last.end) return false;
  const toMorning = (nextClock(last.end, child.wake) - last.end) / MIN;
  return toMorning > 120 && toMorning < 13 * 60 && now < last.end + (toMorning - 120) * MIN;
}

/**
 * state = { child: {name, birth, due?, naps (0 = by age), wake, bed},
 *           sleeps: [{id, type: 'nap'|'night', start, end|null}],
 *           anchor: {at, naps},     // the wake-up given during setup
 *           keep?: {count, at} }    // a suggested nap count the parent turned down
 */
export function predict(state, now) {
  const { child, anchor } = state;
  const sleeps = sorted(state.sleeps);
  const last = sleeps.at(-1) || null;
  const active = last && !last.end ? last : null;
  const { factor, samples } = learn(state, now);
  const months = ageMonths(child, now);
  const info = { months, range: windowRange(months), naps: napTarget(child, now), factor, samples };

  const night = sleeps.filter((s) => s.type === 'night' && s.end).at(-1);
  const floor = dayFloor(active ? active.start : now);
  const useAnchor = anchor && anchor.at >= floor && (!night || anchor.at > night.end);
  const dayStart = Math.max(floor, night?.end ?? 0, useAnchor ? anchor.at : 0);
  const naps = sleeps.filter((s) => s.type === 'nap' && s.end && s.start >= dayStart);
  const done = naps.length + (useAnchor ? anchor.naps : 0);
  const firstNap = sleeps.find((s) => s.type === 'nap' && s.start >= floor);
  const morning = useAnchor && !anchor.naps ? anchor.at
    : night && night.end >= floor ? night.end
    : Math.min(atClock(floor, child.wake), firstNap?.start ?? Infinity, useAnchor ? anchor.at : Infinity);
  const base = { ...info, done, morning, active };

  if (active) {
    if (active.type === 'night') {
      const wakeAt = Math.max(now, nextClock(active.start, child.wake));
      return { ...base, status: 'asleep', wakeAt, next: null, plan: [] };
    }
    const typical = done >= info.naps ? CATNAP : interpolate(DAY_SLEEP, months) / info.naps;
    const wakeAt = Math.max(now, active.start + typical * MIN);
    const plan = forecast(child, { woke: wakeAt, done: done + 1, lastNap: null, factor }, wakeAt);
    return { ...base, status: 'asleep', wakeAt, next: plan[0], plan };
  }

  const lastWake = Math.max(last?.end ?? 0, anchor?.at ?? 0);
  const awake = (now - lastWake) / MIN;
  if (!lastWake || awake > info.range.hi * 1.5 + 60) return { ...base, status: 'stale', lastWake, next: null, plan: [] };
  if (last && last.end === lastWake && isNightWaking(child, last, now)) {
    return { ...base, status: 'nightwaking', lastWake, next: null, plan: [] };
  }
  const lastNap = last && last.end === lastWake && last.type === 'nap' ? (last.end - last.start) / MIN : null;
  const plan = forecast(child, { woke: lastWake, done, lastNap, factor }, now);
  return { ...base, status: 'awake', lastWake, lastNap, next: plan[0], plan };
}

/** Best guess for the kind of sleep starting at `ts`. */
export function guessType(state, ts) {
  const p = predict({ ...state, sleeps: state.sleeps.filter((s) => s.end && s.end <= ts) }, ts);
  if (p.status === 'nightwaking') return 'night';
  const bed = atClock(dayFloor(ts), state.child.bed);
  if (p.next?.kind === 'bed' && ts > bed - 120 * MIN) return 'night';
  return ts > bed - 45 * MIN || ts < atClock(dayFloor(ts), state.child.wake) - 60 * MIN ? 'night' : 'nap';
}

/** Returns a message for the parent, or null when the entry is fine. */
export function checkSleep(sleeps, entry, now) {
  const { id, start, end } = entry;
  if (!Number.isFinite(start) || (end !== null && !Number.isFinite(end))) return 'Enter a date and time.';
  if (start > now || (end && end > now)) return 'That time is in the future.';
  if (end !== null && end <= start) return 'The wake-up needs to be after they fell asleep.';
  if (end !== null && end - start > 16 * 60 * MIN) return 'That is over 16 hours. Check the dates.';
  const clash = sleeps.some((s) => s.id !== id && start < (s.end ?? Infinity) && s.start < (end ?? Infinity));
  return clash ? 'This overlaps another sleep in the log.' : null;
}
