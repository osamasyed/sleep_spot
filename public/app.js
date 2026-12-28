import { MIN, ageMonths, checkSleep, dayFloor, defaultNaps, guessType, napRange, predict, suggestNaps, windowRange } from './predict.js';
import * as store from './store.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view'), tabs = $('#tabs'), sheet = $('#sheet'), toastBox = $('#toast');
const HOUR = 60 * MIN;

let state = store.load();
let tab = 'today';
let shownDays = 7;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pad = (n) => String(n).padStart(2, '0');
const clock = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const round5 = (ts) => Math.round(ts / (5 * MIN)) * 5 * MIN;
const ymd = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const hm = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const span = (min) => {
  const m = Math.max(0, Math.round(min)), h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
};
// Running clock: 4:09, or 1:04:09 past an hour.
const ticking = (ms) => {
  const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60;
  return `${h ? `${h}:${pad(m)}` : m}:${pad(t % 60)}`;
};
const timer = (since, now) => `<span role="timer" data-since="${since}">${ticking(now - since)}</span>`;
const rough = (min) => span(Math.round(min / 15) * 15);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const ageText = (birth, now) => {
  const weeks = Math.floor((now - new Date(`${birth}T00:00`)) / (7 * 24 * HOUR));
  return weeks < 12 ? `${plural(Math.max(0, weeks), 'week')} old` : `${Math.floor(ageMonths({ birth }, now))} months old`;
};

function update(next) {
  state = next;
  store.save(state);
  render();
}

function toast(text, undo) {
  clearTimeout(toast.timer);
  toastBox.innerHTML = `<div><span>${esc(text)}</span>${undo ? '<button type="button">Undo</button>' : ''}</div>`;
  if (undo) $('button', toastBox).onclick = () => { toastBox.innerHTML = ''; update(undo); };
  toast.timer = setTimeout(() => { toastBox.innerHTML = ''; }, 7000);
}

/* ---------- Today ---------- */

const ARC = { cx: 180, cy: 176, rx: 158, ry: 150 };
const point = (f) => {
  const a = Math.PI * (1 - f);
  return [ARC.cx + ARC.rx * Math.cos(a), ARC.cy - ARC.ry * Math.sin(a)];
};
const arc = (a, b, attrs) => {
  const [x1, y1] = point(a), [x2, y2] = point(b);
  return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)}A${ARC.rx} ${ARC.ry} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" ${attrs}/>`;
};

function dome(p, now) {
  const bed = p.plan.at(-1)?.at ?? new Date(dayFloor(now)).setHours(...state.child.bed.split(':').map(Number), 0, 0);
  const start = Math.min(p.morning, now), end = Math.max(bed, start + HOUR);
  const f = (ts) => Math.min(1, Math.max(0, (ts - start) / (end - start)));
  const naps = state.sleeps.filter((s) => s.type === 'nap' && s.start >= start);
  const isNight = p.active?.type === 'night' || p.status === 'nightwaking';
  const [x, y] = point(isNight ? 0.5 : f(now));
  const body = isNight
    ? `<path transform="translate(${x - 15} ${y - 15}) scale(1.25)" d="M21 14.5A9.5 9.5 0 1 1 9.5 3a7.5 7.5 0 0 0 11.5 11.5z" fill="var(--sun)"/>`
    : `<circle cx="${x}" cy="${y}" r="15" fill="var(--sun)" stroke="var(--sky)" stroke-width="4"/>`;
  return `<svg viewBox="0 0 360 206" role="img" aria-label="The day from ${clock(start)} to ${clock(end)}">
    ${arc(0, 1, 'stroke="var(--ink)" stroke-opacity=".22" stroke-width="3" stroke-dasharray="1 8" stroke-linecap="round"')}
    ${isNight ? '' : p.plan.filter((s) => s.kind === 'nap').map((s) => arc(f(s.at), f(s.at + s.length * MIN), 'stroke="var(--nap)" stroke-opacity=".38" stroke-width="13"')).join('')}
    ${isNight ? '' : naps.map((s) => arc(f(s.start), f(s.end ?? now), 'stroke="var(--nap)" stroke-width="13"')).join('')}
    ${body}
    ${isNight ? '' : `<text x="6" y="200">${clock(start)}</text><text x="354" y="200" text-anchor="end">Bed ${clock(round5(end))}</text>`}
  </svg>`;
}

function headline(p, now) {
  if (p.status === 'asleep') {
    return [p.active.type === 'night' ? 'Asleep for the night' : 'Napping', timer(p.active.start, now), `Since ${clock(p.active.start)}`,
      p.active.type === 'nap' && p.wakeAt > now ? `Often up by ${clock(round5(p.wakeAt))}` : ''];
  }
  if (p.status === 'nightwaking') return ['Night waking', timer(p.lastWake, now), 'awake', 'Keep it dark and settle back to sleep'];
  if (p.status === 'stale') return ['No recent sleep logged', '– –', 'Add the last sleep to restart', 'the forecast'];
  const { kind, at, from, to } = p.next;
  const left = (at - now) / MIN;
  const when = now > to ? `${span((now - at) / MIN)} past the best time` : now >= from ? 'Good time now' : `in ${span(left)}`;
  return [kind === 'bed' ? 'Bedtime' : p.next.extra ? 'Short extra nap' : 'Next nap', clock(round5(at)), when, `Best from ${clock(round5(from))} to ${clock(round5(to))}`];
}

const usualNaps = (months) => {
  const r = napRange(months);
  if (!r) return 'There is no set number of naps at this age.';
  return `${r.lo === r.hi ? r.lo : `${r.lo} to ${r.hi}`} ${r.hi === 1 ? 'nap' : 'naps'} a day is usual at this age.`;
};

function napOffer(now) {
  const s = suggestNaps(state, now);
  if (!s) return '';
  const name = esc(state.child.name);
  return `<div class="notice"><h2>Switch to ${plural(s.count, 'nap')} a day?</h2>
    <p style="margin-top:6px">${name} took ${plural(s.count, 'nap')} on ${s.days} of the last ${s.of} fully logged days. The forecast is planning for ${s.current}.${s.usual ? '' : ' That is outside the usual range at this age, so check that every nap was logged.'}</p>
    <div class="row" style="margin-top:12px"><button class="alt" data-do="naps-switch">Switch to ${s.count}</button><button class="alt" data-do="naps-keep">Keep ${s.current}</button></div></div>`;
}

function reasons(p) {
  const { name } = state.child;
  const items = [];
  items.push(['Age', `${rough(p.range.lo)} to ${rough(p.range.hi)} awake`, `The typical range between sleeps at ${p.months < 3 ? plural(Math.round(p.months * 4.35), 'week') : plural(Math.floor(p.months), 'month')}${state.child.due ? ', counted from the due date if early' : ''}.`]);
  items.push(['Last wake-up', clock(p.lastWake ?? p.wakeAt), `The next sleep is ${span(p.next.window)} of awake time${p.next.kind === 'bed' ? ', nudged toward usual bedtime' : ' after this'}.`]);
  items.push(['Naps', `${p.done} of ${p.naps} done`, `${usualNaps(p.months)} ${state.child.naps ? `You chose ${p.naps}.` : `The forecast starts from ${p.naps}. You can change it under Child.`}`]);
  if (p.next.short) items.push(['Short nap', 'Sooner', `The last nap was only ${span(p.lastNap)}, so the next sleep comes a little earlier.`]);
  if (p.next.early) items.push(['Late in the day', 'Skipping a nap', 'Another nap now would push bedtime too late.']);
  const pct = Math.round((p.factor - 1) * 100);
  items.push([`${name}'s own pattern`, p.samples < 4 ? `${p.samples} of 4 naps logged` : pct ? `${Math.abs(pct)}% ${pct > 0 ? 'longer' : 'shorter'}` : 'Matches the average',
    p.samples < 4 ? 'After four logged naps, the forecast starts adjusting to real wake windows.' : `Learned from ${plural(p.samples, 'nap')} over the last two weeks.`]);
  return items;
}

function renderToday() {
  const now = Date.now(), p = predict(state, now);
  const [label, big, line, small] = headline(p, now);
  const asleep = p.status === 'asleep';
  const rest = p.plan.slice(asleep ? 0 : 1);
  view.innerHTML = `
  <div class="hero"><div class="wrap">
    <header><b>${esc(state.child.name)}</b><span>${ageText(state.child.birth, now)}</span></header>
    <div class="dome">${dome(p, now)}<div class="now"><p>${label}</p><h1 class="num">${big}</h1><p>${line}</p><p class="small">${small}</p></div></div>
    <div style="height:58px"></div></div>
    <svg class="land" viewBox="0 0 100 74" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40Q30 4 62 32T100 22V74H0z" fill="var(--hill2)"/><path d="M0 58Q26 34 52 52T100 44V74H0z" fill="var(--hill)"/></svg>
  </div>
  <div class="wrap">
    <div class="ctl">
      ${p.status === 'awake' ? `<p class="awake num">Awake for <b>${timer(p.lastWake, now)}</b></p>` : ''}
      <button class="main" data-do="${asleep ? 'wake' : 'sleep'}">${asleep ? 'Stop, woke up' : 'Start sleep timer'}</button>
      ${asleep ? `<div class="pick" role="group" aria-label="Type of sleep">${[['nap', 'Nap'], ['night', 'Night']].map(([v, l]) => `<button class="seg" data-do="type-${v}" aria-pressed="${v === p.active.type}">${l}</button>`).join('')}</div>` : ''}
      <p class="soft early">${asleep ? 'Fell asleep earlier than that?' : 'Already asleep? Start the timer from'}</p>
      <div class="row chips">${[5, 10, 15].map((m) => `<button class="alt" ${asleep ? `aria-label="Start ${m} minutes earlier"` : ""} data-do="${asleep ? 'back' : 'ago'}-${m}">${asleep ? `−${m} min` : `${m} min ago`}</button>`).join('')}</div>
      <div class="row">${asleep ? '<button class="alt" data-do="edit-active">Set exact times</button>' : '<button class="alt" data-do="add">Log a past sleep</button>'}</div>
    </div>
    ${napOffer(now)}
    ${state.sample ? '<p class="notice">You are looking at sample data. <button class="link" data-do="reset">Set up your own baby</button></p>' : ''}
    ${store.persistent ? '' : '<p class="notice">This browser is blocking storage, so the log will be lost when you close the page.</p>'}
    ${p.next && p.status === 'awake' ? `<section><h2>Why ${clock(round5(p.next.at))}</h2><ul class="why">${reasons(p).map(([a, b, c]) => `<li><b>${esc(a)}</b><b>${esc(b)}</b><span>${esc(c)}</span></li>`).join('')}</ul></section>` : ''}
    ${rest.length ? `<section><h2>Rest of the day</h2><ul class="plan">${rest.map((s) => `<li><i class="dot ${s.kind}"></i><b>${s.kind === 'bed' ? 'Bedtime' : s.extra ? 'Short extra nap' : 'Nap'}</b><span class="num">around ${clock(round5(s.at))}</span></li>`).join('')}</ul></section>` : ''}
    <section><p class="soft small">A forecast is a guide. If ${esc(state.child.name)} yawns, rubs their eyes or stares off sooner, go with that. This is general information, not medical advice.</p></section>
  </div>`;
}

/* ---------- Log ---------- */

const entryRow = (s) => `<li><button data-edit="${esc(s.id)}"><i class="dot ${s.type}"></i><span><b>${s.type === 'night' ? 'Night' : 'Nap'}</b><br><span class="soft num">${clock(s.start)} to ${s.end ? clock(s.end) : 'now'}</span></span><span class="num">${span(((s.end ?? Date.now()) - s.start) / MIN)}</span></button></li>`;

function dayOf(ts) { return new Date(ts).setHours(0, 0, 0, 0); }
function shiftDay(day, n) { const d = new Date(day); d.setDate(d.getDate() + n); return d.getTime(); }

/** Minutes of sleep between two times, split by type. */
function within(from, to) {
  const out = { nap: 0, night: 0, parts: [] };
  for (const s of state.sleeps) {
    const a = Math.max(s.start, from), b = Math.min(s.end ?? Date.now(), to);
    if (b > a) { out[s.type] += (b - a) / MIN; out.parts.push({ type: s.type, a, b }); }
  }
  return out;
}

function renderLog() {
  const byDay = new Map();
  for (const s of [...state.sleeps].sort((a, b) => b.start - a.start)) {
    const d = dayOf(s.start);
    byDay.set(d, [...(byDay.get(d) || []), s]);
  }
  const days = [...byDay];
  view.innerHTML = `<div class="wrap page"><h1>Sleep log</h1>
    <div class="row" style="margin-top:18px"><button class="alt" data-do="add">Log a past sleep</button></div>
    ${days.length ? days.slice(0, shownDays).map(([d, list]) => {
      const next = shiftDay(d, 1), day = within(d, next), len = next - d;
      return `<section><div class="dayhead"><h2>${new Date(d).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}</h2><span class="soft num">${span(day.nap + day.night)}</span></div>
      <div class="strip" aria-hidden="true">${day.parts.map((x) => `<i class="${x.type}" style="left:${((x.a - d) / len) * 100}%;width:${((x.b - x.a) / len) * 100}%"></i>`).join('')}</div>
      <div class="hours" aria-hidden="true"><span>12 AM</span><span>6 AM</span><span>Noon</span><span>6 PM</span><span>12 AM</span></div>
      <ul class="day">${list.map(entryRow).join('')}</ul></section>`;
    }).join('') : '<p class="notice">No sleep logged yet. Start the sleep timer on the Today screen, or add a past sleep here.</p>'}
    ${days.length > shownDays ? '<section><button class="alt" data-do="more">Show earlier days</button></section>' : ''}
  </div>`;
}

/* ---------- Trends ---------- */

// AASM consensus (2016) from 4 months; National Sleep Foundation for younger babies.
const need = (m) => (m < 4 ? [14, 17] : m < 12 ? [12, 16] : m < 36 ? [11, 14] : [10, 13]);

function renderTrends() {
  const now = Date.now(), today = dayOf(now);
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(today, i - 7)).map((d) => {
    const count = state.sleeps.filter((s) => s.type === 'nap' && s.start >= d && s.start < shiftDay(d, 1)).length;
    return { d, count, ...within(d, shiftDay(d, 1)) };
  });
  const full = days.filter((x) => x.nap + x.night > 0);
  const avg = (fn) => full.reduce((n, x) => n + fn(x), 0) / full.length;
  const [lo, hi] = need(ageMonths(state.child, now));
  const top = Math.max(...days.map((x) => x.nap + x.night), 60);
  const nightOnly = full.filter((x) => x.night > 0).length;
  const total = full.length ? avg((x) => x.nap + x.night) / 60 : 0;
  const verdict = nightOnly < 3 ? `Log at least three days with nights to compare with the recommended ${lo} to ${hi} hours.`
    : total < lo ? `Below the ${lo} to ${hi} hours recommended at this age. If that lasts, or sleeps are missing from the log, it is worth a check.`
    : total > hi ? `Above the ${lo} to ${hi} hours recommended at this age.` : `Within the ${lo} to ${hi} hours recommended at this age.`;
  view.innerHTML = `<div class="wrap page"><h1>Last 7 days</h1>
    ${full.length ? `<p style="margin-top:12px">${verdict}</p>
    <div class="stats num">
      <div><b>${span(avg((x) => x.nap + x.night))}</b><span class="soft">sleep a day</span></div>
      <div><b>${avg((x) => x.count).toFixed(1)}</b><span class="soft">naps a day</span></div>
      <div><b>${span(avg((x) => x.nap))}</b><span class="soft">daytime sleep</span></div>
      <div><b>${span(avg((x) => x.night))}</b><span class="soft">night sleep</span></div>
    </div>
    <section><h2>Hours of sleep each day</h2>
    <div class="bars num">${days.map((x) => {
      const t = x.nap + x.night, h = (v) => (v / top) * 170;
      return `<div><b>${t ? (t / 60).toFixed(1) : '–'}</b><i style="height:${h(x.nap)}px"></i><i class="night" style="height:${h(x.night)}px"></i><span>${new Date(x.d).toLocaleDateString([], { weekday: 'short' })}</span></div>`;
    }).join('')}</div>
    <div class="key"><span><i class="dot"></i>Naps</span><span><i class="dot night"></i>Night</span></div></section>
    <section><p class="soft small">Each day runs midnight to midnight. Today is left out until it is complete. Averages count only days with sleep logged. Recommended hours come from the American Academy of Sleep Medicine, or the National Sleep Foundation under 4 months.</p></section>`
    : '<p class="notice">Trends appear after your first full day of logged sleep.</p>'}
  </div>`;
}

/* ---------- Child ---------- */

const napPicker = (chosen, auto, note = '') => `<fieldset><legend>Naps a day</legend><div class="pick">${[0, 1, 2, 3, 4, 5, 6].map((n) =>
  `<label${n ? '' : ' class="wide"'}><input type="radio" name="naps" value="${n}" ${n === chosen ? 'checked' : ''}><span>${n || (auto ? `By age (${auto})` : 'By age')}</span></label>`).join('')}</div>${note ? `<small>${note}</small>` : ''}</fieldset>`;

const childFields = (c, today) => `
  <label>Name<input name="name" id="f-name" required maxlength="40" autocomplete="off" value="${esc(c.name)}"></label>
  <label>Date of birth<input name="birth" id="f-birth" type="date" required max="${today}" value="${c.birth}"></label>`;
const clockFields = (c) => `<div class="two">
  <label>Usual wake-up<input name="wake" id="f-wake" type="time" required min="04:00" max="11:00" value="${c.wake}"></label>
  <label>Usual bedtime<input name="bed" id="f-bed" type="time" required min="17:00" max="23:00" value="${c.bed}"></label></div>`;

function renderChild() {
  const c = state.child, now = Date.now(), months = ageMonths(c, now), r = windowRange(months);
  view.innerHTML = `<div class="wrap page"><h1>${esc(c.name)}</h1>
    <p style="margin-top:10px">${ageText(c.birth, now)}. Typically awake ${rough(r.lo)} to ${rough(r.hi)} between sleeps.</p>
    <form id="child">${childFields(c, ymd(now))}
      <label>Due date, if born early<input name="due" id="f-due" type="date" value="${c.due}"><small>Three or more weeks early, sleep timing is counted from the due date.</small></label>
      ${napPicker(c.naps, defaultNaps(months), `${usualNaps(months)} Children differ, so pick what fits yours.`)}${clockFields(c)}
      <p class="err" role="alert"></p><button class="main">Save changes</button></form>
    <section>
    <details><summary>How the forecast works</summary><p>The forecast starts at the last wake-up and adds a wake window. The window comes from age, then is spaced to fit the daily naps before bedtime. Windows get longer through the day, and shorter after a nap under 40 minutes. After four logged naps it also shifts toward your baby's own pattern. If most of your fully logged days show a different number of naps, the app offers to switch. It never switches by itself.</p><p class="soft small" style="margin-top:10px">Ranges up to 12 months follow the <a class="link" href="https://health.clevelandclinic.org/wake-windows-by-age">Cleveland Clinic table</a>, smoothed between ages. After 12 months, and for nap lengths, they are this app's own estimates. Wake windows are a rule of thumb, not a proven rule.</p></details>
    <details><summary>Backup</summary><p>Your log is stored only in this browser. Copy it somewhere safe, or paste a backup to restore it.</p>
      <form id="restore"><textarea id="f-backup" name="text" aria-label="Backup text" placeholder="Paste a backup here"></textarea><p class="err" role="alert"></p>
      <div class="row" style="margin-top:10px"><button type="button" class="alt" data-do="copy">Copy backup</button><button class="alt">Restore</button></div></form></details>
    <details><summary>Delete everything</summary><p>This removes ${esc(c.name)}'s profile and ${plural(state.sleeps.length, 'logged sleep')} from this browser. It cannot be undone after you leave the page.</p><button class="link" data-do="reset">Delete profile and log</button></details>
    </section></div>`;
}

/* ---------- Setup ---------- */

function renderSetup() {
  const now = Date.now();
  view.innerHTML = `<div class="hero"><div class="wrap"><header><b>Napcast</b></header>
    <h1 style="margin-top:26px;font-size:40px;max-width:9em">Know when the next nap is coming</h1><div style="height:100px"></div></div>
    <svg class="land" viewBox="0 0 100 74" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40Q30 4 62 32T100 22V74H0z" fill="var(--hill2)"/><path d="M0 58Q26 34 52 52T100 44V74H0z" fill="var(--hill)"/></svg></div>
  <div class="wrap"><form id="setup">${childFields({ name: '', birth: '' }, ymd(now))}
    <label>Last woke up at<input name="woke" id="f-woke" type="time" required><small>From the night or the latest nap.</small></label>
    <fieldset><legend>Naps already finished today</legend><div class="pick">${[0, 1, 2, 3, 4].map((n) => `<label><input type="radio" name="had" value="${n}" ${n ? '' : 'checked'}><span>${n}</span></label>`).join('')}</div></fieldset>
    ${napPicker(0)}${clockFields({ wake: '07:00', bed: '19:30' })}
    <p class="err" role="alert"></p><button class="main">See the forecast</button></form>
    <p style="margin-top:14px;text-align:center"><button class="link" data-do="sample">Look around with sample data first</button></p>
    <p class="soft small" style="margin-top:14px">Everything stays in this browser. No account needed.</p></div>`;
}

function readChild(data, now) {
  const child = {
    name: data.get('name').trim(), birth: data.get('birth'), due: data.get('due') || '',
    naps: Number(data.get('naps')), wake: data.get('wake'), bed: data.get('bed'),
  };
  if (!child.name) return { error: 'Add a name.' };
  if (!child.birth || child.birth > ymd(now)) return { error: 'Check the date of birth.' };
  if (ageMonths({ birth: child.birth }, now) > 48) return { error: 'The forecast covers babies and toddlers up to 4 years.' };
  return { child };
}

function sample() {
  const now = Date.now(), sleeps = [];
  const add = (type, start, end) => sleeps.push({ id: store.newId(), type, start, end });
  const birth = ymd(now - 8.6 * 30.44 * 24 * HOUR);
  const today = dayFloor(now) - 4 * HOUR;
  for (let i = 9; i >= 0; i--) {
    const d = shiftDay(today, -i), jitter = (n) => (((i * 37 + n * 53) % 31) - 15) * MIN;
    const at = (h) => d + h * HOUR;
    const plan = [['night', shiftDay(d, -1) + 19.5 * HOUR + jitter(1), at(6.9) + jitter(2)],
      ['nap', at(9.9) + jitter(3), at(11.2) + jitter(4)], ['nap', at(14.6) + jitter(5), at(16) + jitter(6)]];
    for (const [type, start, end] of plan) if (end < now) add(type, start, end);
  }
  return { child: { name: 'Robin', birth, due: '', naps: 0, wake: '07:00', bed: '19:30' }, sleeps, anchor: null, sample: true };
}

/* ---------- Edit sheet ---------- */

const localInput = (ts) => `${ymd(ts)}T${hm(ts)}`;

function openSheet(entry) {
  const now = Date.now(), isNew = !entry;
  const lastEnd = Math.max(0, ...state.sleeps.map((s) => s.end ?? 0));
  const start = Math.max(now - HOUR, Math.min(lastEnd + MIN, now - MIN));
  const e = entry ?? { id: null, start, end: now, type: guessType(state, start) };
  sheet.innerHTML = `<form id="entry"><h2>${isNew ? 'Log a past sleep' : 'Edit sleep'}</h2>
    <div class="pick" role="radiogroup" aria-label="Type">${[['nap', 'Nap'], ['night', 'Night']].map(([v, l]) => `<label><input type="radio" name="type" value="${v}" ${v === e.type ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
    <label>Fell asleep<input id="f-start" name="start" type="datetime-local" required value="${localInput(e.start)}"></label>
    <label>Woke up<input id="f-end" name="end" type="datetime-local" ${isNew ? 'required' : ''} value="${e.end ? localInput(e.end) : ''}">${entry && !entry.end ? '<small>Leave empty while still asleep.</small>' : ''}</label>
    <p class="err" role="alert"></p><button class="main">Save</button>
    <div class="row" style="margin-top:10px"><button type="button" class="alt" data-do="close">Cancel</button>${isNew ? '' : '<button type="button" class="alt" data-do="delete">Delete</button>'}</div></form>`;
  $('form', sheet).onsubmit = (ev) => {
    ev.preventDefault();
    const data = new FormData(ev.target);
    // Keep the exact original time when the field was not touched.
    const read = (name, old) => {
      const v = data.get(name);
      return !v ? null : old && v === localInput(old) ? old : new Date(v).getTime();
    };
    const next = { id: e.id ?? store.newId(), type: data.get('type'), start: read('start', e.start) ?? NaN, end: read('end', e.end) };
    const latest = Math.max(...state.sleeps.map((s) => s.start));
    const problem = checkSleep(state.sleeps, next, Date.now())
      || (next.end === null && next.start < latest ? 'Add a wake-up time. A later sleep is already logged.' : null);
    if (problem) { $('.err', sheet).textContent = problem; return; }
    const before = state;
    sheet.close();
    update({ ...state, sleeps: [...state.sleeps.filter((s) => s.id !== next.id), next] });
    toast(isNew ? 'Sleep added' : 'Sleep updated', before);
  };
  const del = $('[data-do=delete]', sheet);
  if (del) del.onclick = () => {
    const before = state;
    sheet.close();
    update({ ...state, sleeps: state.sleeps.filter((s) => s.id !== e.id) });
    toast('Sleep deleted', before);
  };
  $('[data-do=close]', sheet).onclick = () => sheet.close();
  sheet.showModal();
}

/* ---------- Wiring ---------- */

const TABS = [
  ['today', 'Today', '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>'],
  ['log', 'Log', '<path d="M4 6h16M4 12h16M4 18h10"/>'],
  ['trends', 'Trends', '<path d="M5 20v-7M12 20V5M19 20v-10"/>'],
  ['child', 'Child', '<circle cx="12" cy="13" r="8"/><path d="M12 5c0-2 1.5-3 3-2.5M9 12.5h.01M15 12.5h.01M9.5 16c1.5 1.2 3.5 1.2 5 0"/>'],
];
const views = { today: renderToday, log: renderLog, trends: renderTrends, child: renderChild };

function render() {
  tabs.hidden = !state;
  if (!state) return renderSetup();
  tabs.innerHTML = TABS.map(([id, label, icon]) => `<button data-tab="${id}" ${id === tab ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${label}</button>`).join('');
  views[tab]();
}

/* ---------- Live timer ---------- */

// The timer is just a sleep with a start and no end, so it keeps going when the
// phone locks, the page closes or the browser restarts.
const running = () => state.sleeps.find((s) => !s.end);

function patchActive(change) {
  const active = running();
  if (active) update({ ...state, sleeps: state.sleeps.map((s) => (s === active ? { ...s, ...change } : s)) });
}

function startTimer(minutesAgo) {
  if (running()) return;
  const now = Date.now(), before = state, start = now - minutesAgo * MIN, type = guessType(state, start);
  const problem = checkSleep(state.sleeps, { id: null, start, end: null }, now);
  if (problem) return toast(problem);
  update({ ...state, sleeps: [...state.sleeps, { id: store.newId(), type, start, end: null }] });
  scrollTo(0, 0);
  toast(type === 'night' ? 'Night timer started' : 'Nap timer started', before);
}

function moveStart(minutes) {
  const active = running();
  if (!active) return;
  const before = state, start = active.start - minutes * MIN;
  const problem = checkSleep(state.sleeps, { ...active, start }, Date.now());
  if (problem) return toast(problem);
  patchActive({ start });
  toast(`Start moved to ${clock(start)}`, before);
}

const actions = {
  sleep() { startTimer(0); },
  'ago-5'() { startTimer(5); },
  'ago-10'() { startTimer(10); },
  'ago-15'() { startTimer(15); },
  'back-5'() { moveStart(5); },
  'back-10'() { moveStart(10); },
  'back-15'() { moveStart(15); },
  'type-nap'() { patchActive({ type: 'nap' }); },
  'type-night'() { patchActive({ type: 'night' }); },
  'naps-switch'() {
    const s = suggestNaps(state, Date.now()), before = state;
    if (!s) return;
    update({ ...state, child: { ...state.child, naps: s.count } });
    toast(`Now planning ${plural(s.count, 'nap')} a day`, before);
  },
  'naps-keep'() {
    const s = suggestNaps(state, Date.now()), before = state;
    if (!s) return;
    update({ ...state, keep: { count: s.count, at: Date.now() } });
    toast(`Keeping ${plural(s.current, 'nap')} a day`, before);
  },
  wake() {
    const now = Date.now(), before = state, active = running();
    if (!active) return;
    if (now - active.start < MIN) {
      update({ ...state, sleeps: state.sleeps.filter((s) => s !== active) });
      return toast('Under a minute, so not saved', before);
    }
    if (now - active.start > 16 * HOUR) { toast('That is over 16 hours. Set the real wake-up time.'); return openSheet(active); }
    patchActive({ end: now });
    toast(`${active.type === 'night' ? 'Night' : 'Nap'} saved: ${span((now - active.start) / MIN)}`, before);
  },
  add() { openSheet(null); },
  'edit-active'() { const a = running(); if (a) openSheet(a); },
  more() { shownDays += 14; render(); },
  sample() { tab = 'today'; update(sample()); scrollTo(0, 0); },
  reset() { const before = state; tab = 'today'; update(null); scrollTo(0, 0); toast('Profile and log deleted', before); },
  async copy() {
    const text = JSON.stringify(state);
    try { await navigator.clipboard.writeText(text); toast('Backup copied'); } catch {
      const box = $('#f-backup'); box.value = text; box.select(); toast('Copy the selected text');
    }
  },
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || sheet.contains(b)) return;
  if (b.dataset.tab) { tab = b.dataset.tab; shownDays = 7; render(); scrollTo(0, 0); }
  else if (b.dataset.edit) { const s = state.sleeps.find((x) => x.id === b.dataset.edit); if (s) openSheet(s); }
  else actions[b.dataset.do]?.();
});

view.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target, data = new FormData(form), now = Date.now();
  const fail = (msg) => { $('.err', form).textContent = msg; };
  if (form.id === 'restore') {
    let next = null;
    try { next = store.parse(data.get('text')); } catch { /* handled below */ }
    if (!next) return fail('That is not a Napcast backup.');
    const before = state;
    tab = 'today'; update(next); toast('Backup restored', before);
    return;
  }
  const { child, error } = readChild(data, now);
  if (error) return fail(error);
  if (form.id === 'child') {
    const before = state;
    update({ ...state, child }); toast('Changes saved', before);
    return;
  }
  const [h, m] = data.get('woke').split(':').map(Number);
  let at = new Date(now).setHours(h, m, 0, 0);
  if (at > now) { const d = new Date(at); d.setDate(d.getDate() - 1); at = d.getTime(); }
  tab = 'today';
  update({ child, sleeps: [], anchor: { at, naps: Number(data.get('had')) }, sample: false });
  scrollTo(0, 0);
});

// Every second only the running clocks change. The whole screen is redrawn every 20 seconds
// for the forecast, but not under a finger, which would swallow the tap.
let pressed = false;
addEventListener('pointerdown', () => { pressed = true; });
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => setTimeout(() => { pressed = false; }));
const showsToday = () => state && tab === 'today' && !document.hidden;
function redraw() {
  if (!showsToday() || sheet.open || pressed) return;
  const focused = document.activeElement?.dataset?.do;
  renderToday();
  if (focused) $(`[data-do="${focused}"]`, view)?.focus({ preventScroll: true });
}
setInterval(() => {
  if (!showsToday()) return;
  const now = Date.now();
  for (const el of view.querySelectorAll('[data-since]')) el.textContent = ticking(now - Number(el.dataset.since));
}, 1000);
setInterval(redraw, 20_000);
document.addEventListener('visibilitychange', () => { pressed = false; redraw(); });
// Another tab of this app saved something: show it.
addEventListener('storage', () => { state = store.load(); render(); });

render();
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
