import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN, ageMonths, baseWindow, checkSleep, defaultNaps, guessType, learn, predict, windowRange } from '../public/predict.js';

const t = (h, m = 0, day = 15) => new Date(2026, 5, day, h, m).getTime();
const ymd = (monthsOld) => {
  const d = new Date(t(12) - monthsOld * 30.44 * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
let n = 0;
const sleep = (type, start, end) => ({ id: String(++n), type, start, end });
const make = (months, sleeps = [], child = {}) => ({
  child: { name: 'Test', birth: ymd(months), due: '', naps: 0, wake: '07:00', bed: '19:30', ...child }, sleeps, anchor: null,
});
const lastNight = (end = t(7)) => sleep('night', t(19, 30, 14), end);

test('windows lengthen with age and stay inside the published range', () => {
  let prev = 0;
  for (const m of [0.5, 2, 4, 6, 9, 12, 18]) {
    const w = baseWindow(make(m).child, 0, t(7));
    const { lo, hi } = windowRange(ageMonths(make(m).child, t(7)));
    assert.ok(w >= lo && w <= hi, `${m}: ${w}`);
    assert.ok(w >= prev, `${m} months shorter than younger`);
    prev = w;
  }
});

test('a later wake-up moves the next nap by the same amount', () => {
  const a = predict(make(6, [lastNight(t(7))]), t(7, 30));
  const b = predict(make(6, [lastNight(t(7, 40))]), t(7, 45));
  assert.equal(a.next.kind, 'nap');
  assert.ok(Math.abs(b.next.at - a.next.at - 40 * MIN) < MIN);
});

test('fewer naps means longer windows', () => {
  const two = predict(make(7, [lastNight()], { naps: 2 }), t(8));
  const three = predict(make(7, [lastNight()], { naps: 3 }), t(8));
  assert.ok(two.next.at > three.next.at);
});

test('a normal day holds the chosen naps and ends near bedtime at every age', () => {
  for (const m of [4, 6, 9, 13, 18, 26]) {
    const p = predict(make(m, [lastNight()]), t(7, 10));
    assert.equal(p.plan.filter((s) => s.kind === 'nap' && !s.extra).length, defaultNaps(m), `${m} months naps`);
    const bed = p.plan.at(-1);
    assert.equal(bed.kind, 'bed');
    assert.ok(Math.abs(bed.at - t(19, 30)) <= 60 * MIN, `${m} months bed ${new Date(bed.at)}`);
  }
});

test('newborn forecasts end and never go backwards', () => {
  const p = predict(make(0.2, [lastNight()]), t(7, 10));
  assert.equal(p.plan.at(-1).kind, 'bed');
  p.plan.reduce((a, s) => (assert.ok(s.at > a), s.at), 0);
});

test('a short nap brings the next sleep forward', () => {
  const long = predict(make(6, [lastNight(), sleep('nap', t(9), t(10))]), t(10, 5));
  const short = predict(make(6, [lastNight(), sleep('nap', t(9, 35), t(10))]), t(10, 5));
  assert.ok(short.next.at < long.next.at);
});

test('after the last nap the next sleep is bedtime', () => {
  const s = make(9, [lastNight(), sleep('nap', t(10), t(11, 15)), sleep('nap', t(14, 45), t(16))]);
  const p = predict(s, t(16, 10));
  assert.equal(p.done, 2);
  assert.equal(p.next.kind, 'bed');
});

test('a late last nap skips straight to bedtime', () => {
  const s = make(6, [lastNight(), sleep('nap', t(10), t(11)), sleep('nap', t(16), t(17, 45))]);
  assert.equal(predict(s, t(18)).next.kind, 'bed');
});

test('naps finishing early add a short bridging nap', () => {
  const s = make(9, [lastNight(t(5, 30)), sleep('nap', t(8), t(8, 45)), sleep('nap', t(11), t(11, 45))]);
  const p = predict(s, t(12));
  assert.equal(p.next.kind, 'nap');
  assert.equal(p.next.extra, true);
});

test('learns from the log only once there is enough of it', () => {
  const sleeps = [];
  for (let d = 5; d <= 14; d++) {
    sleeps.push(sleep('night', t(19, 30, d - 1), t(7, 0, d)));
    const w = baseWindow(make(9).child, 0, t(7, 0, d)) * 1.2;
    sleeps.push(sleep('nap', t(7, 0, d) + w * MIN, t(7, 0, d) + (w + 60) * MIN));
  }
  assert.equal(learn(make(9, sleeps.slice(0, 4)), t(20, 0, 14)).factor, 1);
  const { factor } = learn(make(9, sleeps), t(20, 0, 14));
  assert.ok(factor > 1.1 && factor < 1.2, String(factor));
});

test('a 2 AM wake-up is a night waking, a 6 AM one starts the day', () => {
  assert.equal(predict(make(9, [lastNight(t(2))]), t(2, 10)).status, 'nightwaking');
  assert.equal(predict(make(9, [lastNight(t(6))]), t(6, 10)).status, 'awake');
});

test('yesterday\'s naps are not counted when the night was never logged', () => {
  const s = make(9, [sleep('nap', t(10, 0, 14), t(11, 0, 14)), sleep('nap', t(7, 30), t(8, 15))]);
  assert.equal(predict(s, t(8, 30)).done, 1);
});

test('asks for an update after a long gap', () => {
  assert.equal(predict(make(6, [lastNight(t(7, 0, 14))]), t(12)).status, 'stale');
  assert.equal(predict(make(6), t(12)).status, 'stale');
});

test('the setup wake-up and nap count are used', () => {
  const s = { ...make(6), anchor: { at: t(13), naps: 2 } };
  const p = predict(s, t(13, 5));
  assert.equal(p.status, 'awake');
  assert.equal(p.done, 2);
});

test('a running nap forecasts the sleep after it', () => {
  const p = predict(make(9, [lastNight(), sleep('nap', t(10), null)]), t(10, 20));
  assert.equal(p.status, 'asleep');
  assert.ok(p.next.at > p.wakeAt);
});

test('guesses nap in the day and night at bedtime', () => {
  const s = make(9, [lastNight(), sleep('nap', t(10), t(11, 15)), sleep('nap', t(14, 45), t(16))]);
  assert.equal(guessType(make(9, [lastNight()]), t(10)), 'nap');
  assert.equal(guessType(s, t(19, 15)), 'night');
  assert.equal(guessType(make(9, [lastNight(t(2))]), t(2, 30)), 'night');
});

test('premature babies use their due date', () => {
  const c = make(6, [], { due: ymd(4) }).child;
  assert.ok(Math.abs(ageMonths(c, t(12)) - 4) < 0.1);
});

test('rejects impossible entries', () => {
  const log = [sleep('nap', t(10), t(11))];
  const e = (start, end) => checkSleep(log, { id: 'x', start, end }, t(20));
  assert.equal(e(t(12), t(13)), null);
  assert.match(e(t(10, 30), t(12)), /overlaps/);
  assert.match(e(t(13), t(12)), /after/);
  assert.match(e(t(21), t(22)), /future/);
  assert.match(e(NaN, t(12)), /Enter/);
});

test('a nap missed until evening becomes bedtime', () => {
  const s = make(9, [lastNight(), sleep('nap', t(10), t(13))]);
  assert.equal(predict(s, t(18, 45)).next.kind, 'bed');
});

test('an implausibly long awake stretch asks for the missing sleep', () => {
  assert.equal(predict({ ...make(4), anchor: { at: t(13), naps: 0 } }, t(19, 40)).status, 'stale');
});
