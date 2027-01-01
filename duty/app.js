'use strict';
{
const $ = q => document.querySelector(q);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('duty.' + k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem('duty.' + k) : localStorage.setItem('duty.' + k, JSON.stringify(v)); } catch {} },
};

/* ---- dates: always plain YYYY-MM-DD strings, never shifted by the phone's time zone */
const D = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plus = (s, n) => { const d = D(s); d.setDate(d.getDate() + n); return iso(d); };
const addMonth = (m, n) => { const d = D(m + '-01'); d.setMonth(d.getMonth() + n); return iso(d).slice(0, 7); };
const fmt = (s, o) => D(s).toLocaleDateString('en-US', o);
const monthName = m => fmt(m + '-01', {month: 'long', year: 'numeric'});
const longDay = s => fmt(s, {weekday: 'long', month: 'long', day: 'numeric'});
const shortDay = s => fmt(s, {weekday: 'short', month: 'short', day: 'numeric'});
const t12 = t => { const h = +t.slice(0, 2), m = t.slice(3); return `${h % 12 || 12}${m === '00' ? '' : ':' + m} ${h < 12 ? 'AM' : 'PM'}`; };
const mins = t => t.slice(0, 2) * 60 + +t.slice(3);
const span = (a, b, base = 0) => { let s = mins(a), e = mins(b); if (s < base) s += 1440; while (e <= s) e += 1440; return [s, e]; };
const hours = a => `${t12(a.start)} to ${t12(a.end)}`;
const plural = (n, w, many = w + 's') => `${n} ${n === 1 ? w : many}`;
const list = a => a.length < 3 ? a.join(' and ') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

/* ---- server */
// On the district's website the screens and the server have different addresses. There, reads are sent as POST because
// another tool's offline code on that site re-sends GET requests without the sign-in.
const FAR = window.DUTY_SITE, SERVER = FAR ? (window.DUTY_SERVER || '').replace(/\/+$/, '') : '';
const http = async (method, path, body) => {
  const q = method === 'GET' && body ? '?' + new URLSearchParams(body) : '';
  let r;
  try {
    const key = store.get('token');
    r = FAR ? await fetch(`${SERVER}/api/${method === 'GET' ? 'read/' : ''}${path}`, {method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json', 'X-Duty': '1', ...(key ? {Authorization: 'Bearer ' + key} : {})}, body: JSON.stringify(body || {})})
      : await fetch('api/' + path + q, method === 'GET' ? {} : {method, headers: {'Content-Type': 'application/json', 'X-Duty': '1'}, body: JSON.stringify(body || {})});
  } catch { throw Object.assign(new Error("Can't reach the calendar. Check your signal and try again."), {offline: true}); }
  const out = await r.json().catch(() => null);
  if (!r.ok || !out) throw Object.assign(new Error(out?.error || "The calendar isn't answering. Try again in a minute."), {status: r.status, offline: !out});
  if (FAR && out.token) store.set('token', out.token);
  return out;
};
let asMember = false;              // an administrator using the calendar as a member
const api = (method, path, body) => (window.DUTY_API || http)(method, path, asMember ? {...body, _member: 1} : body);

let S = null, stale = null, month = null, day = null, busy = false;
let looked = null;                 // answer to "who's on at another time"
let forMember = null, markMode = null, markMonth = null, draft = null;
let find = '', only = '';          // People: the search words, and the certification being shown
let sugg = [], ticks = {}, needOnly = false;   // the schedule builder: suggested crews, changed ticks, and its filter
let decision = null;               // a change opened from the chief's text
const readLink = () => { const m = location.hash.match(/^#(approve|reject)-(\w+)$/); if (m) { decision = {ok: m[1] === 'approve', code: m[2]}; history.replaceState(null, '', location.pathname); } };
const onDuty = m => m.active && m.duty;         // on the roster and working duty shifts
const iWork = () => !!person(S.me.id).duty;
const admin = () => !!S.me.admin;
const person = id => S.members.find(m => m.id === id) || {name: 'Someone', quals: []};
const what = p => [p.position || p.quals.join(', '), p.section && p.section !== 'Active' ? p.section : ''].filter(Boolean).join(' · ');
const shiftOf = id => S.shifts.find(s => s.id === id);
// "AID" in a shift's note means available in district: not in the office, but will respond to calls.
const isAid = r => /\bAID\b/.test(r.note || '') || /^\s*aid\s*$/i.test(r.note || '');
const noteWords = r => isAid(r) ? r.note.trim().replace(/\baid\b/i, 'AID, available in district') : r.note;
// Overnight blocks are covered from home, so their location isn't the station.
const place = s => mins(s.end) < mins(s.start) ? 'Home' : s.station;
const label = s => [s.name, place(s)].filter(Boolean).join(', ');
const wday = d => D(d).getDay();
const phone = (p, words) => p ? `<a class="btn" href="tel:${esc(p.replace(/[^\d+]/g, ''))}" aria-label="${esc('Call ' + words)}">${esc(p)}</a>` : '';
const me = id => id === S.me.id ? ' <span class="me">You</span>' : '';
/* A day is split into blocks, such as Day and Night. Blocks at the same station belong together. */
const running = d => S.shifts.filter(s => s.active && s.days.includes(wday(d)));
const byStation = a => [...new Set(a.map(s => s.station))].map(st => a.filter(s => s.station === st));
const partOf = (d, ids) => byStation(running(d)).flatMap(g => { const on = g.filter(s => ids.has(s.id)); return on.length < g.length ? on.map(s => s.name) : []; });
const people = rows => { const m = new Map(); for (const r of rows) m.set(r.member, (m.get(r.member) || new Set()).add(r.shift)); return [...m]; };
const daysOn = (rows, id) => new Set(rows.filter(r => r.member === id).map(r => r.date)).size;
const isPosted = d => S.posted.includes(d.slice(0, 7));
const gapText = g => [g.short ? `${g.short} open` : '', ...g.missing.map(q => 'needs ' + (/^[AEIOU]/.test(q) ? 'an ' : 'a ') + (q === 'Officer' ? 'officer' : q))].filter(Boolean).join(', ');

function toast(t) { $('#toast').textContent = t; clearTimeout(toast.t); toast.t = setTimeout(() => $('#toast').textContent = '', 4500); }

let cc = null;                     // the Chief Calendar, in chief.js
/* ---- payroll time card: the server makes the workbook, and only administrators can ask for it */
let pay = null, payMonth = '';
async function loadPay() { try { pay = await api('GET', 'payroll'); } catch (e) { pay = {problem: e.status === 404 ? 'This needs the newest version on the server. Run ~/update_calendar.sh there.' : e.message}; } }
const money = n => n.toLocaleString('en-US', {style: 'currency', currency: 'USD'});
const payFile = m => { const f = pay.files.find(x => x.month === m); return new File([Uint8Array.from(atob(f.data), c => c.charCodeAt(0))], f.name, {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}); };
function saveFile(file) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
function paySection() {
  const head = '<section class="sect" id="pay"><h2>Payroll time card</h2>';
  if (!pay) return head + '<p class="soft">Loading…</p></section>';
  if (pay.problem) return `${head}<p>${esc(pay.problem)}</p></section>`;
  if (!pay.months.length) return `${head}<p class="soft">Post a month's schedule first. The time card counts posted shifts.</p></section>`;
  if (!pay.months.includes(payMonth)) payMonth = pay.months.find(m => m <= S.today.slice(0, 7)) || pay.months[0];
  const f = pay.files.find(x => x.month === payMonth), other = pay.files.filter(x => x !== f);
  return `${head}<p class="soft" style="margin-bottom:12px">Makes the monthly Excel time card, with shifts counted from the duty calendar.</p>
    <div class="paybar"><label>Month<select id="paymonth">${pay.months.map(m => `<option value="${m}"${m === payMonth ? ' selected' : ''}>${monthName(m)}</option>`).join('')}</select></label><button class="${f ? '' : 'main'}" data-do="pay">${f ? 'Make it again' : 'Create time card'}</button></div>
    ${f ? `<div class="payfile"><p><b>${esc(f.name)}</b><br><span class="soft small">Made ${shortDay(f.at.slice(0, 10))} at ${t12(f.at.slice(11, 16))}${f.by ? ' by ' + esc(f.by) : ''}. Non-salaried total ${money(f.total)}.</span></p>
      ${f.changed ? '<p class="paywarn"><b>The schedule has changed since this was made.</b> Make it again before you send it.</p>' : ''}
      <div class="row"><button class="main" data-do="pay-send" data-m="${f.month}">Send Email</button><button data-do="pay-open" data-m="${f.month}">Download</button><button class="warn" data-do="pay-ask" data-m="${f.month}">Delete</button></div>
      ${f.notes.length ? `<p style="margin-top:12px"><b>Check before you send</b></p><ul class="paynotes">${f.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</div>` : ''}
    ${other.length ? `<p class="soft small" style="margin-top:12px">Also saved: ${list(other.map(x => monthName(x.month)))}. Choose the month to see it.</p>` : ''}</section>`;
}
function payForm() {
  const u = pay.setup, last = pay.files.find(f => f.month === payMonth)?.inputs, crew = last?.fuels || (pay.files[0]?.inputs.fuels || u.fuels_rates.map(rate => ({name: '', call: '', rate}))).map(f => ({...f, hours: null}));
  const staff = Object.keys(u.staff), n = (id, name, v, words, step = '0.01') => `<label>${words}<input id="${id}" name="${name}" type="number" inputmode="decimal" min="0" step="${step}" value="${v ?? ''}"></label>`;
  open(`Time card for ${monthName(payMonth)}`, `<form data-form="pay" class="form"><p>Volunteer shifts and salaried duty days come from the duty calendar. These don't, so enter them here.</p>
    ${staff.map(i => n('ps' + i, 'shifts-' + i, last?.staff[i], `${esc(person(+i).name)}'s shifts this month`, '0.5')).join('')}
    <fieldset><legend>Fuels crew</legend>${crew.map((f, i) => `<div class="crew"><label>Name<input id="pf${i}" name="fname" maxlength="60" value="${esc(f.name)}" autocomplete="off" placeholder="Last, First"></label><label>Call #<input id="pk${i}" name="fcall" maxlength="12" value="${esc(f.call)}" autocomplete="off"></label>${n('ph' + i, 'fhours', f.hours, 'Hours', '0.25')}${n('pr' + i, 'frate', f.rate, 'Rate, $')}</div>`).join('')}</fieldset>
    <details><summary>Pay rates and salaried people</summary><div class="form" style="margin-top:12px">${n('pv', 'volunteer_rate', u.volunteer_rate, 'Volunteers, $ per full shift')}${staff.map(i => n('pt' + i, 'rate-' + i, u.staff[i], `${esc(person(+i).name)}, $ per shift`)).join('')}
      <fieldset><legend>Salaried</legend>${S.members.filter(m => m.active && m.duty || u.salaried.includes(m.id)).filter(m => !u.staff[m.id]).map(m => `<label class="check"><input type="checkbox" id="pc${m.id}" name="salaried" value="${m.id}"${u.salaried.includes(m.id) ? ' checked' : ''}>${esc(m.name)}</label>`).join('')}</fieldset></div></details>
    ${foot('Create time card')}</form>`);
}
async function load(quiet) {
  try {
    const next = await api('GET', 'state', month ? {month} : null);
    if (month && next.month !== month) return;   // an older answer that arrived late
    S = next; stale = null; month = S.month;
    if (!day) day = S.today;
    if (view() === 'build') sugg = await api('GET', 'suggest', {month: S.month});
    if (S.month === S.today.slice(0, 7)) store.set('copy', S);
  } catch (e) {
    if (e.status === 401) { S = null; store.set('copy', null); store.set('token', null); return signIn(); }
    const copy = store.get('copy');
    if (!S && copy) { S = copy; month = S.month; day = day || S.today; }
    if (!S) { $('#view').innerHTML = `<div class="wait"><p>${esc(e.message)}</p><p><button data-do="reload">Try again</button></p></div>`; return; }
    // Saved copy: keep when it was saved, but work out "now" from this phone's own clock.
    if (!S.saved) S = {...S, saved: S.now, lastDay: S.near.at(-1)};
    stale = S.saved;
    const d = new Date(); S.today = iso(d); S.now = `${S.today}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    S.near = Array.from({length: 10}, (_, i) => plus(S.today, i - 1)).filter(x => x <= S.lastDay);
    if (S.month !== month) month = S.month;
    if (!quiet) toast(e.message);
  }
  if (view() === 'chief') await cc.fetch();
  if (view() === 'manage' && S.me.admin && !stale) await loadPay();
  draw();
  if (decision) { const l = decision, t = S.trades.find(t => t.code === l.code); decision = null; !S.boss && S.me.id !== S.chief ? toast('Only the chief or an administrator can answer that.') : !t ? toast('That change has already been settled or withdrawn.') : S.me.admin || S.me.id === S.chief ? decide(t, l.ok) : toast('Switch to Administrator to answer that.'); }
}

/* ---- frame */
const VIEWS = {duty: ['On duty', dutyView], calendar: ['Calendar', monthView], days: ['My days', daysView], chief: ['Chief Calendar', () => cc.view()], people: ['People', peopleView], manage: ['Manage', manageView], guide: ['Guide', () => guideView('crew')], 'guide-admin': ['Administrator guide', () => guideView('admin')], build: ['Build schedule', buildView]};
const view = () => { const h = location.hash.slice(1); if (h === 'guide-admin' && !S?.me.admin) return 'guide'; return VIEWS[h] && (!['manage', 'build', 'guide-admin'].includes(h) || S?.me.admin) ? h : 'duty'; };

function draw() {
  if (!S) return;
  const v = view(), asks = S.trades.filter(t => t.taker ? S.me.id === S.chief : t.to_member === S.me.id).length;
  if (!v.startsWith('guide')) from = v;
  const row = S.boss && !window.DUTY_API;   // administrators have a second row, with the guide at its end
  const book = `<a class="gbook" href="#${admin() ? 'guide-admin' : 'guide'}" aria-label="${admin() ? 'Administrator guide' : 'Guide'}"${v.startsWith('guide') ? ' aria-current="page"' : ''}>${BOOK}</a>`;
  document.title = VIEWS[v][0] + ' · ' + S.cfg.name;
  $('#top').innerHTML = `<div class="in"><b>${esc(S.cfg.name)}</b>${row ? '' : book}<button data-do="account">${esc(S.me.name.split(' ')[0])}</button></div>` +
    (row ? `<div class="as" role="group" aria-label="Use the calendar as"><span>Use as</span><button data-do="use" data-m="" aria-pressed="${!asMember}">Administrator</button><button data-do="use" data-m="1" aria-pressed="${asMember}">Member</button>${book}</div>` : '') +
    (stale ? `<p class="stale">No connection. This is the schedule as of ${esc(shortDay(stale.slice(0, 10)))}, ${t12(stale.slice(11))}. Later changes won't show.</p>` : '');
  $('#tabs').innerHTML = Object.entries(VIEWS).filter(([k]) => k !== 'build' && !k.startsWith('guide') && (k !== 'manage' || admin())).map(([k, [name]]) =>
    `<a href="#${k}"${k === v || k === 'calendar' && v === 'build' ? ' aria-current="page"' : ''}><span>${name}${k === 'duty' && asks ? `<i aria-label="${plural(asks, 'request')} for you">${asks}</i>` : ''}</span></a>`).join('');
  const f = document.activeElement?.id;
  if (!$(`#view>[data-guide="${v + admin()}"]`)) { $('#view').innerHTML = VIEWS[v][1](); if (v.startsWith('guide')) markGuide(); }   // a guide stays put while the schedule refreshes
  if (v === 'chief') cc.after();
  if (f && document.activeElement?.id !== f) document.getElementById(f)?.focus({preventScroll: true});
}

/* ---- the guides: words and pictures are in guide.js, loaded the first time someone opens one */
const BOOK = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M12 6.5C10 5 7 4.500 3 4.500v13.500c4 0 7 .5 9 2 2-1.500 5-2 9-2V4.500c-4 0-7 .5-9 2zM12 6.500V20"/></svg>';
let from = '';                     // the screen someone was on when they opened the guide, which then opens at the part about it
let fresh = '';                    // the first name of someone who has just joined, for the welcome
function guideView(who) {
  const v = who === 'admin' ? 'guide-admin' : 'guide';
  if (!window.Guides) {
    const s = document.createElement('script'); s.src = 'guide.js'; s.onload = () => { draw(); toTop(); };
    s.onerror = () => { s.remove(); if (view() === v) $('#view').innerHTML = '<div class="wait"><p>The guide couldn\'t load. Check your signal and try again.</p></div>'; };
    document.head.append(s); return '<div class="wait"><p>Loading the guide…</p></div>';
  }
  return `<div class="in guide" data-guide="${v + admin()}"><div class="mhead"><h1>${who === 'admin' ? 'Running the duty calendar' : fresh ? `Welcome, ${esc(fresh)}` : 'Your duty calendar'}</h1></div>
    ${fresh ? '<p class="gwelcome">Here\'s how it works. To see this again, tap the yellow book at the top.</p>' : ''}
    <div class="row">${fresh ? '<a class="btn main" href="#duty">Go to the calendar</a>' : ''}${admin() ? `<a class="btn" href="#guide"${who === 'crew' ? ' aria-current="page"' : ''}>Crew guide</a><a class="btn" href="#guide-admin"${who === 'admin' ? ' aria-current="page"' : ''}>Administrator guide</a>` : ''}${window.DUTY_API ? '' : `<a class="gpdf" href="guide-${who}.pdf" target="_blank" rel="noopener">Printable PDF</a>`}</div>
    ${who === 'admin' ? `<div class="chips gjump">${Guides.titles.map((t, i) => `<button data-do="guidejump" data-i="${i}">${t}</button>`).join('')}</div>` : ''}
    ${Guides[who]()}<p class="soft small">Names in these pictures are made up.</p><div class="row"><a class="btn main" href="#${from || 'duty'}">${from ? `Back to ${VIEWS[from][0]}` : 'Go to the calendar'}</a></div></div>`;
}
const guidePart = () => from && $(`#view>.guide [data-on~="${from}"]`);
function markGuide() {
  const p = guidePart(); if (!p) return;
  p.classList.add('here'); p.insertAdjacentHTML('afterbegin', `<p class="ghere"><b>You were here: ${VIEWS[from][0]}</b><button class="link" data-do="guidetop">Top of the guide</button></p>`);
}
// A new screen starts at its top. A guide starts at the part about the screen they came from, with that page's title when it's the first part.
function toTop() {
  const p = view().startsWith('guide') && guidePart(), page = p && p.closest('.gpage');
  if (!p) return scrollTo(0, 0);
  (p === page.querySelector('.gpart') && page.querySelector('h2') ? page : p).scrollIntoView({block: 'start'});
}

/* ---- texts: written here, sent from the person's own Messages app (or by the server, when that's set up) */
const smsLink = (p, body) => `sms:${p.phone.replace(/[^\d+]/g, '')}?&body=${encodeURIComponent(body)}`;
const smsBtn = (p, body, words, icon = '') => window.DUTY_API ? `<button type="button" data-do="showtext" data-id="${p.id}" data-body="${esc(body)}">${icon}${esc(words)}</button>`
  : p.phone ? `<a class="btn" href="${esc(smsLink(p, body))}">${icon}${esc(words)}</a>` : `<span class="soft small">No phone number for ${esc(p.name)}</span>`;
function afterTexts(r, done) {
  if (!r?.texts?.length) return;
  if (r.auto) return toast(`${done} Texting ${list(r.texts.map(t => person(t.member).name.split(' ')[0]))}.`);
  open(esc(done), `<p>${window.DUTY_API ? 'In the tryout nothing is sent. The real calendar opens each of these in Messages.' : `Send ${r.texts.length > 1 ? 'these' : 'this'} to let ${r.texts.length > 1 ? 'them' : person(r.texts[0].member).name.split(' ')[0]} know. Messages opens with the words already in it.`}</p>
    ${r.texts.map(t => `<div class="msg"><b>To ${esc(person(t.member).name)}</b><p class="copy">${esc(t.body)}</p>${window.DUTY_API ? '' : smsBtn(person(t.member), t.body, 'Text ' + person(t.member).name.split(' ')[0])}</div>`).join('')}<div class="row" style="margin-top:16px"><button data-do="close">Done</button></div>`);
}
const swapText = t => { const g = t.parts.map(p => shiftOf(p.shift)); return `${esc(list(g.map(s => `${s.name} (${place(s)})`)))}, ${longDay(t.date)}, ${t12(t.parts[0].start)} to ${t12(t.parts.at(-1).end)}`; };
function decide(t, ok = true) {
  open(ok ? 'Approve this change?' : 'Reject this change?', `<p><b>${esc(person(t.taker).name)}</b> would cover <b>${esc(person(t.member).name)}</b>.</p><p>${swapText(t)}</p>${t.note ? `<p class="soft">${esc(t.note)}</p>` : ''}<p class="soft" style="margin:10px 0 16px">Both of them get a text with your answer.</p><p class="err" role="alert"></p>
    <div class="row"><button${ok ? ' class="main"' : ''} data-do="decide" data-id="${t.id}" data-ok="1">Approve</button><button${ok ? '' : ' class="main"'} data-do="decide" data-id="${t.id}">Reject</button><button class="link" data-do="close">Not now</button></div>`);
}
// A chief's white helmet from the side: ridged dome, red front shield, long rear brim.
const HELMET = `<svg class="helmet" viewBox="0 0 52 38" width="40" height="29" aria-hidden="true" stroke="#23260a" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
  <path d="M12 26C12 12 19 5 28 5s15 8 15 21z" fill="#fff"/><path d="M19 9C23 1 34 1 38 10" fill="none" stroke-width="3"/><path d="M25 6c-3 5-4 12-4 19M33 6c2 5 3 12 3 19" fill="none" stroke-width="1.5"/>
  <path d="M3 27c8-3 30-3 40-1 4 1 7 4 7 8-8-3-34-4-44-3-3 0-5-3-3-4z" fill="#fff"/><path d="M8 25 7 11c2-1 4-2 6-4 2 2 4 3 6 4l-2 14z" fill="#c4161f"/></svg>`;

/* ---- a message to the chief: written here, sent from the person's own Messages or email app, so the server needs no setup */
const CHIEF_KINDS = {question: 'Ask a question', sunday: 'Sunday Training', meeting: 'Request Meeting'};
let note = {};
const sundays = () => { const d = plus(S.today, (7 - wday(S.today)) % 7); return [0, 7, 14, 21, 28].map(n => plus(d, n)); };
function chiefEmail() {
  const words = (note.text || '').trim(), who = S.me.name, sun = longDay(note.sunday);
  const when = [note.date && longDay(note.date), note.time && t12(note.time)].filter(Boolean).join(' at ');
  const [subject, lead] = {question: [`Question from ${who}`, 'Chief, I have a question….'], sunday: [`Sunday Training, ${shortDay(note.sunday)}: ${who}`, `Chief, this is about Sunday Training on ${sun}.`],
    meeting: [`Meeting request from ${who}`, `Chief, I would like to request a meeting.${when ? `\n\nWhen: ${when}` : ''}`]}[note.kind];
  return {subject, lead, body: [lead, note.kind === 'meeting' && words ? `About: ${words}` : words, [S.me.name, person(S.me.id).phone].filter(Boolean).join('\n')].filter(Boolean).join('\n\n').replace(/(\nWhen: .*)\n\nAbout: /, '$1\nAbout: ')};
}
const chiefLink = () => { const m = chiefEmail(); return `mailto:${encodeURIComponent(person(S.chief).email || '').replace('%40', '@')}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body.replace(/\n/g, '\r\n'))}`; };
function chiefSend(chief) {
  if (window.DUTY_API) return '<div class="two"><button type="button" class="main" data-do="showchief" data-how="text">Text</button><button type="button" class="main" data-do="showchief" data-how="email">Email</button></div>';
  const ways = [chief.phone && `<a class="btn main" id="chieftext" data-do="sentchief" href="${esc(smsLink(chief, chiefEmail().body))}">Text</a>`, chief.email && `<a class="btn main" id="chiefmail" data-do="sentchief" href="${esc(chiefLink())}">Email</a>`].filter(Boolean);
  if (!ways.length) return `<p>${esc(chief.name)} has no phone number or email address on the roster. An administrator can add them under People.</p>`;
  return `<div class="${ways.length > 1 ? 'two' : 'form'}">${ways.join('')}</div><p class="soft small">Your ${list([chief.phone && 'Messages', chief.email && 'email'].filter(Boolean)).replace(' and ', ' or ')} app opens with this written to ${esc(chief.name)}. Tap send there.</p>`;
}
// Meeting times to offer over the next five days: half hours in these hours, while the chief is on duty at the station
// (not off duty, not at home overnight, not AID), that nothing on the calendars touches.
const MEET = {from: '10:00', to: '15:00', length: 30, days: 5};
const hhmm = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
async function loadFree() {
  const mine = note, first = plus(S.today, 1), last = plus(S.today, MEET.days);
  mine.free = null; mine.failed = false;
  try {
    // From today, so an entry that runs past midnight still blocks the morning.
    const rows = await api('GET', 'chief', {from: S.today, to: last}), taken = [], block = (d, a, b) => taken.push([d, a, b]);
    for (const e of rows) {
      if (e.all_day) { for (let i = 0; i < e.days; i++) block(plus(e.date, i), 0, 1440); continue; }
      const a = mins(e.start), b = mins(e.end);
      if (b > a) block(e.date, a, b); else { block(e.date, a, 1440); block(plus(e.date, 1), 0, b); }
    }
    // Meetings and trainings on the duty calendar too. One with no end time is taken to last two hours.
    for (const e of S.events) if (e.start) { const a = mins(e.start), b = e.end ? mins(e.end) : a + 120; block(e.date, a, b > a ? b : 1440); }
    const shifts = S.ahead.filter(r => r.member === S.chief), office = shifts.filter(r => !isAid(r) && place(shiftOf(r.shift)) !== 'Home');
    mine.free = {}; mine.why = {};
    for (let d = first; d <= last; d = plus(d, 1)) {
      mine.free[d] = [];
      for (let t = mins(MEET.from); t + MEET.length <= mins(MEET.to); t += MEET.length) if (office.some(r => r.date === d && mins(r.start) <= t && mins(r.end) >= t + MEET.length) && !taken.some(([x, a, b]) => x === d && a < t + MEET.length && b > t)) mine.free[d].push(hhmm(t));
      const on = shifts.filter(r => r.date === d);
      if (!mine.free[d].length) mine.why[d] = office.some(r => r.date === d) ? ['Busy', 'nothing free'] : on.some(isAid) ? ['AID', 'available in district, not in the office'] : !isPosted(d) ? ['Not set', 'schedule not posted yet'] : ['Off', 'not at the station'];
    }
    mine.day = Object.keys(mine.free).find(d => mine.free[d].length);
  } catch { mine.failed = true; }
  if (note === mine && note.kind === 'meeting' && dlg.open && $('#chiefform')) chiefForm();
}
function meetTimes() {
  if (note.failed) return '<p>The chief\'s free times couldn\'t be loaded. Say in your message when you can meet.</p>';
  if (!note.free) return '<p class="soft">Checking the Chief Calendar…</p>';
  const none = Object.values(note.why).map(x => x[0]);
  return `<fieldset><legend>Free times, next ${MEET.days} days</legend><div class="slots days">${Object.entries(note.free).map(([d, t]) => `<button type="button" id="md${d}" data-do="meetday" data-d="${d}" aria-pressed="${d === note.day}"${t.length ? '' : ' disabled'} aria-label="${longDay(d)}${t.length ? '' : ', ' + note.why[d][1]}">${fmt(d, {weekday: 'short'})}<b>${+d.slice(8)}</b>${t.length ? '' : `<small>${note.why[d][0]}</small>`}</button>`).join('')}</div>
    ${none.includes('AID') ? '<p class="soft small">AID means available in district: out of the office, but responding to calls.</p>' : ''}
    ${!note.day ? `<p>${esc(person(S.chief).name)} has no free time at the station in the next ${MEET.days} days. Say in your message when you can meet.</p></fieldset>` : `<p class="soft small">${longDay(note.day)}</p><div class="slots">${note.free[note.day].map(t => `<button type="button" id="mt${t}" data-do="meettime" data-t="${t}" aria-pressed="${note.date === note.day && note.time === t}">${t12(t)}</button>`).join('')}</div>
    <p class="soft small">${note.time ? `You picked ${shortDay(note.date)} at ${t12(note.time)}.` : 'None of these work? Leave them blank and say when in your message.'}</p></fieldset>`}`;
}
const redoChief = id => { chiefForm(); document.getElementById(id)?.focus({preventScroll: true}); };
function chiefForm() {
  const k = note.kind, chief = person(S.chief);
  $('#chiefform').innerHTML = `${k === 'question' ? '' : k === 'sunday' ? `<label>Which Sunday<select id="cs" name="sunday">${sundays().map(d => `<option value="${d}"${d === note.sunday ? ' selected' : ''}>${longDay(d)}</option>`).join('')}</select></label>`
    : meetTimes()}
    <label>${{question: 'Chief, I have a question….', sunday: 'Your message', meeting: 'What is it about?'}[k]}<textarea id="cw" name="text" rows="4">${esc(note.text || '')}</textarea></label>
    ${chiefSend(chief)}`;
}

/* ---- on duty */
function crewCard(s, rows, nowAt) {
  const [a, b] = span(s.start, s.end), pct = nowAt == null ? null : Math.min(100, Math.max(0, (nowAt - a) / (b - a) * 100));
  return `<section><h2>${esc(label(s))}</h2><p class="t">${hours(s)}</p>${pct == null ? '' : `<div class="bar" role="img" aria-label="${Math.round(pct)} percent of the shift has passed"><i style="width:${pct}%"></i></div>`}
    <ul class="names">${rows.map(r => { const p = person(r.member), odd = r.start !== s.start || r.end !== s.end;
      return `<li><div><strong>${esc(p.name)}</strong>${esc([p.call, what(p), odd ? hours(r) : '', isAid(r) ? 'AID, available in district' : ''].filter(Boolean).join(' · '))}</div>${phone(p.phone, p.name)}</li>`; }).join('')}</ul></section>`;
}
const byShift = rows => { const m = new Map(); for (const r of rows) { const k = r.date + '|' + r.shift; m.set(k, [...(m.get(k) || []), r]); } return [...m.values()]; };

function dutyView() {
  const now = mins(S.now.slice(11)), at = d => 1440 * Math.round((D(S.today) - D(d)) / 864e5) + now;
  const spanOf = r => span(r.start, r.end, mins(shiftOf(r.shift).start));
  const on = S.week.filter(r => { const [a, b] = spanOf(r), t = at(r.date); return a <= t && t < b; });
  const later = S.week.filter(r => spanOf(r)[0] > at(r.date)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const next = later.length ? later.filter(r => r.date === later[0].date && r.shift === later[0].shift) : [];
  const forMe = S.trades.filter(t => iWork() && !t.taker && t.member !== S.me.id && (t.to_member === S.me.id || t.to_member == null));
  const waiting = S.trades.filter(t => t.taker && (admin() || S.me.id === S.chief)), covering = S.trades.filter(t => t.taker === S.me.id), chief = S.chief && person(S.chief);
  // A day of mine is over once its last block has ended, so last night's shift stays current until morning.
  const ended = r => spanOf(r)[1] <= at(r.date), mineAll = byDay(S.ahead.filter(r => r.member === S.me.id)), nowMonth = S.today.slice(0, 7);
  const mineNext = mineAll.filter(g => !g.every(ended)).map(g => g.filter(r => !ended(r))), minePast = mineAll.filter(g => g[0].date.startsWith(nowMonth) && g.every(ended));
  const ahead = S.near.filter(d => d >= S.today).slice(0, 8);
  const mayTake = d => iWork() && d > S.today && S.cfg.self_serve && isPosted(d);

  return `<div class="board"><div class="in"><p class="when">${longDay(S.today)}, ${t12(S.now.slice(11))}</p><h1>On duty now</h1>${chief && S.chief !== S.me.id ? `<div class="chief"><button data-do="chief">${HELMET}Chief?</button></div>` : ''}
    ${stale && S.today > S.lastDay ? '<p class="none">This saved copy is too old to say. Connect to see who is on.</p>' : on.length ? `<div class="crews">${byShift(on).map(r => crewCard(shiftOf(r[0].shift), r, at(r[0].date))).join('')}</div>` : `<p class="none">No one is scheduled right now.</p>`}
    ${next.length && !on.length ? `<p class="when" style="margin-top:10px">Next: ${next[0].date === S.today ? 'today' : shortDay(next[0].date)} at ${t12(next[0].start)}, ${esc(label(shiftOf(next[0].shift)))}: ${esc(list(next.map(r => person(r.member).name)))}</p>` : ''}
  </div></div>
  <div class="in cols"><div>
    ${waiting.length ? `<section class="sect"><h2>${S.me.id === S.chief ? 'Waiting for your OK' : "Waiting for the chief's OK"}</h2><ul class="lines">${waiting.map(t => `<li><div class="wide"><b>${esc(person(t.taker).name)}</b> would cover <b>${esc(person(t.member).name)}</b><br><span class="soft small">${swapText(t)}</span></div><button class="main" data-do="ruling" data-id="${t.id}" data-ok="1">Approve</button><button data-do="ruling" data-id="${t.id}">Reject</button></li>`).join('')}</ul></section>` : ''}
    ${covering.length ? `<section class="sect"><h2>You offered to cover</h2><ul class="lines">${covering.map(t => `<li><div class="wide">${swapText(t)}, for ${esc(person(t.member).name)}<br><span class="soft small">Waiting for the chief. It isn't yours until then.</span></div>${S.autotext || !chief ? '' : smsBtn(chief, t.text, 'Text the chief')}<button data-do="untrade" data-id="${t.id}">Withdraw</button></li>`).join('')}</ul></section>` : ''}
    ${forMe.length ? `<section class="sect"><h2>Shifts that need someone</h2><ul class="lines">${forMe.map(t => `<li><span class="d">${shortDay(t.date)}</span><div>${esc(person(t.member).name)} asks ${t.to_member ? 'you' : 'anyone'} to take ${swapText(t)}${t.note ? `<br><span class="soft">${esc(t.note)}</span>` : ''}</div>
      <button class="main" data-do="take" data-id="${t.id}">Take it</button>${t.to_member ? `<button data-do="decline" data-id="${t.id}">Can't</button>` : ''}</li>`).join('')}</ul></section>` : ''}
    <section class="sect"><h2>The next week</h2><ul class="lines">${ahead.map(d => {
      const rows = byStation(S.shifts).map(g => S.week.filter(r => r.date === d && g.some(s => s.id === r.shift))).filter(x => x.length), ev = S.events.filter(e => e.date === d);
      const holes = isPosted(d) ? S.shifts.filter(s => S.weekGaps[d + '|' + s.id]) : [], words = holes.map(s => gapText(S.weekGaps[d + '|' + s.id]));
      const gap = !holes.length ? '' : holes.length === running(d).length && new Set(words).size === 1 ? words[0] : holes.map((s, i) => `${s.name}: ${words[i]}`).join(', ');
      return `<li><span class="d">${d === S.today ? 'Today' : shortDay(d)}</span><div>${rows.map(r => `<p>${people(r).map(([id, ids]) => { const p = partOf(d, ids); return esc(person(id).name) + (p.length ? ` <span class="soft">(${esc(p.join(', '))})</span>` : '') + me(id); }).join(', ')}<br><span class="soft small">${esc(shiftOf(r[0].shift).station)}</span></p>`).join('')}
        ${ev.map(e => `<p>${esc(e.title)}${e.start ? ', ' + t12(e.start) : ''}</p>`).join('')}
        ${!rows.length && !ev.length ? `<p class="soft">${isPosted(d) ? 'No one scheduled' : 'Not posted yet'}</p>` : ''}</div>
        ${!gap ? '' : mayTake(d) ? `<button data-do="day" data-d="${d}"><span class="tag">${esc(gap)}</span></button>` : `<span class="tag">${esc(gap)}</span>`}</li>`; }).join('')}</ul></section>
  </div><div>
    <section class="sect"><h2>My shifts</h2>${minePast.length ? `<h3>Earlier in ${fmt(S.today, {month: 'long'})}</h3><ul class="lines past">${minePast.map(g => `<li><span class="d">${shortDay(g[0].date)}</span><div>${shiftWords(g)}</div></li>`).join('')}</ul><h3 class="next">Coming up</h3>` : ''}${mineNext.length ? `<ul class="lines">${mineNext.slice(0, 12).map(mineRow).join('')}</ul>` : `<p class="soft">You have no ${minePast.length ? 'more ' : ''}shifts on the posted schedule.</p>`}</section>
    <section class="sect"><h2>Who's on at another time?</h2><form data-form="look" class="form"><div class="two"><label>Date<input type="date" id="ld" name="date" required value="${esc(looked?.date || S.today)}"></label><label>Time<input type="time" id="lt" name="time" required value="${esc(looked?.time || S.now.slice(11))}"></label></div><button>Check</button></form>
      ${looked ? `<p style="margin-top:12px"><b>${shortDay(looked.date)} at ${t12(looked.time)}</b></p>${looked.rows.length ? `<ul class="lines">${looked.rows.map(r => `<li><div><b>${esc(person(r.member).name)}</b><br><span class="soft small">${lookWords(r)}</span></div>${phone(person(r.member).phone, person(r.member).name)}</li>`).join('')}</ul>` : `<p class="soft">${isPosted(looked.date) ? 'No one is scheduled then.' : `The ${monthName(looked.date.slice(0, 7))} schedule isn't posted yet.`}</p>`}` : ''}</section>
  </div></div>`;
}
const byDay = rows => { const m = new Map(); for (const r of rows) { const k = r.date + '|' + shiftOf(r.shift).station; m.set(k, [...(m.get(k) || []), r]); } return [...m.values()].map(a => a.sort((x, y) => mins(x.start) - mins(y.start))); };
// "24 hours" when someone has the whole day; the block and its hours when they don't.
const wholeDay = g => !partOf(g[0].date, new Set(g.map(r => r.shift))).length && g.every(r => { const s = shiftOf(r.shift); return r.start === s.start && r.end === s.end; });
const shiftWords = g => g.length > 1 && wholeDay(g) ? `24 hours from ${t12(g[0].start)}` : g.map(r => `${esc(label(shiftOf(r.shift)))}, ${hours(r)}`).join('<br>');
// Looking up another time: whole days are assumed, so hours show only when someone that day has part of it.
function lookWords(r) {
  const s = shiftOf(r.shift), group = byDay(looked.all.filter(x => x.date === r.date && shiftOf(x.shift).station === s.station)).flat();
  const of = id => group.filter(x => x.member === id), split = [...new Set(group.map(x => x.member))].some(id => !wholeDay(of(id)));
  return esc(isAid(r) && place(s) !== 'Home' ? 'AID, available in district' : place(s)) + (!split ? '' : wholeDay(of(r.member)) ? ', 24 hours' : `, ${esc(s.name)} only, ${hours(r)}`);
}
function mineRow(rows) {
  const d = rows[0].date, asked = S.trades.filter(t => t.member === S.me.id && t.parts.some(p => rows.some(r => r.id === p.id))), left = rows.filter(r => !asked.some(t => t.parts.some(p => p.id === r.id)));
  const chief = S.chief && person(S.chief), named = t => esc(list(t.parts.map(p => shiftOf(p.shift).name)));
  return `<li><span class="d">${d === S.today ? 'Today' : shortDay(d)}</span><div>${shiftWords(rows)}
      ${asked.map(t => `<br><span class="small">${t.taker ? `${esc(person(t.taker).name)} will cover ${named(t)} if the chief approves. It's yours until then.` : `Asked ${t.to_member ? esc(person(t.to_member).name) : 'anyone'} to take ${named(t)}. It's yours until someone does.`}</span>`).join('')}</div>
    ${asked.map(t => `${t.taker && !S.autotext && chief ? smsBtn(chief, t.text, 'Text the chief') : ''}<button data-do="untrade" data-id="${t.id}">Keep ${asked.length > 1 ? named(t) : 'it'}</button>`).join('')}
    ${left.length && d > S.today && S.cfg.self_serve ? `<button data-do="trade" data-ids="${left.map(r => r.id)}">Find cover</button>` : d === S.today && !admin() ? '<span class="soft small">Changes today go through an administrator</span>' : ''}</li>`;
}

/* ---- month */
// On the calendar: officers green, then medical blue, then fire red. In People, those certified as both fire and medical are purple.
const MED = ['EMR', 'EMT', 'EMT-IV', 'AEMT', 'Paramedic'], FIRE = ['Firefighter', 'Engineer'];
const has = (p, q) => MED.includes(q) ? p.quals.some(x => MED.indexOf(x) >= MED.indexOf(q)) : p.quals.includes(q);
const kind = p => p.quals.includes('Officer') ? 'officer' : p.quals.some(q => MED.includes(q)) ? 'med' : p.quals.some(q => FIRE.includes(q)) ? 'fire' : '';
const kindInPeople = p => p.quals.includes('Dual certified') ? 'dual' : kind(p);
const named = (p, text) => `<span class="${kind(p)}">${esc(text || p.name)}</span>`;   // a name in its color
const KEY = '<p class="key"><span class="fire">Firefighter</span><span class="med">EMT or paramedic</span><span class="officer">Officer</span></p>';
const offersOn = (d, sid) => S.offers.filter(o => o.date === d && (!sid || o.shift === sid));
// First names, as on the district's own schedule, with a last initial where two people share one.
const first = p => { const [a, ...b] = p.name.split(/\s+/); return b.length && S.members.filter(m => onDuty(m) && m.name.split(/\s+/)[0] === a).length > 1 ? `${a} ${b.at(-1)[0]}` : a; };

function monthView() {
  const posted = S.posted.includes(S.month), past = S.month < S.today.slice(0, 7);
  if (!S.days.includes(day)) day = S.month === S.today.slice(0, 7) ? S.today : S.month + '-01';
  const open = Object.entries(S.gaps).filter(([k]) => k.startsWith(S.month));
  const spots = new Set(open.map(([k]) => k.slice(0, 10))).size;
  let bar = '';
  if (admin() && !past) {
    const sent = S.all.submitted.filter(x => onDuty(person(x.member))).length, all = S.members.filter(onDuty).length;
    bar = `<div class="draft"><p><b>${posted ? 'Posted. Everyone can see it.' : 'Draft. Only administrators can see it.'}</b> ${spots ? `${plural(spots, 'day')} still ${spots === 1 ? 'needs' : 'need'} people.` : 'Every block is covered.'} ${sent} of ${all} people have submitted days.${posted ? '' : ' Dashed outlines are offers, not assignments.'}</p>
      <div class="row"><button class="main" data-do="build">Submissions and assigning</button>${posted ? '' : '<button data-do="post">Post schedule</button>'}${posted ? '<button class="link" data-do="unpost">Take back to draft</button>' : ''}</div></div>`;
  } else if (!posted && !past) {
    const due = addMonth(S.month, -1) + '-' + String(S.cfg.due_day).padStart(2, '0');
    bar = `<div class="draft"><p><b>The ${monthName(S.month)} schedule isn't posted yet.</b> Dashed outlines show who has offered to work. A dark tag counts how many people a day still needs. ${iWork() ? `Days are due ${shortDay(due)}.</p><div class="row"><button class="main" data-do="mydays">Submit my days</button></div>` : '</p>'}</div>`;
  }
  return `<div class="in"><div class="mhead"><h1>${monthName(S.month)}</h1><button data-do="month" data-n="-1" aria-label="Previous month">‹</button><button data-do="thismonth">Today</button><button data-do="month" data-n="1" aria-label="Next month">›</button></div>${bar}
    <div class="split"><div><div class="grid">${'Sun Mon Tue Wed Thu Fri Sat'.split(' ').map(d => `<span>${d}</span>`).join('')}${S.days.map(cell).join('')}</div>
      ${KEY}<p class="soft">${blockKey()}</p><p style="margin-top:6px" class="soft">Tap a day for names, times and phone numbers.${window.DUTY_API ? '' : ' <button class="link" data-do="print">Print this month</button> <button class="link" data-do="ical">Add to my phone\'s calendar</button>'}</p></div>
    <section class="panel" id="panel" aria-live="polite">${dayPanel(day)}</section></div></div>`;
}
// How many more people a day still needs from offers, counting a missing officer even when enough others offered.
const wanted = (d, s) => { const o = offersOn(d, s.id).map(x => person(x.member)); return Math.max(0, s.need - o.length, s.quals.filter(q => !o.some(p => has(p, q))).length); };
const blockKey = () => { const s = byStation(S.shifts.filter(s => s.active)).find(g => g.length > 1); return s ? `Everyone works the whole day unless there's a letter by the name: ${list(s.map(x => `<b>${esc(x.name[0])}</b> means ${esc(x.name)} only, ${hours(x)}`))}.` : ''; };
function cell(d) {
  const rows = S.grid.filter(r => r.date === d), ev = S.events.filter(e => e.date === d);
  const planning = !isPosted(d) && d >= S.today, crew = people(rows), offers = people(offersOn(d)).filter(([m]) => !crew.some(([id]) => id === m)).sort((a, b) => (b[0] === S.me.id) - (a[0] === S.me.id));
  const short1 = s => { if (planning && !admin()) return wanted(d, s); const g = S.gaps[d + '|' + s.id]; return g ? Math.max(g.short, g.missing.length) : 0; };
  const gap = byStation(running(d)).reduce((n, g) => n + Math.max(...g.map(short1)), 0);   // people, not blocks: one person can cover both
  const all = [...crew.map(x => [...x, '']), ...offers.map(x => [...x, ' offer'])], tag = ([id, ids, more]) => { const p = person(id), part = partOf(d, ids); return `<span class="p ${kind(p)}${more}${id === S.me.id ? ' me' : ''}">${part.length ? `<b>${esc(part.map(x => x[0]).join(''))}</b> ` : ''}${esc(first(p))}</span>`; };
  const say = `${longDay(d)}. ${rows.length ? crew.map(([m, ids]) => person(m).name + partOf(d, ids).map(x => ', ' + x + ' only').join('')).join('; ') : 'No one scheduled'}${offers.length ? '. Offered: ' + offers.map(([m]) => person(m).name).join(', ') : ''}${gap ? `. ${gap} open` : ''}${ev.length ? '. ' + ev.map(e => e.title).join(', ') : ''}`;
  return `<button id="c${d}" class="day${d.slice(0, 7) === S.month ? '' : ' out'}${d === S.today ? ' now' : ''}" data-do="pickday" data-d="${d}" aria-pressed="${d === day}" aria-label="${esc(say)}"><b>${+d.slice(8)}</b>
    ${all.slice(0, all.length > 5 ? 4 : 5).map(tag).join('')}${all.length > 5 ? `<span>+${all.length - 4}</span>` : ''}
    ${gap ? `<span class="open">${gap}<span class="full"> open</span></span>` : ''}${ev.map(e => `<span class="ev"><span class="full">${esc(e.title)}</span><span class="ini">Event</span></span>`).join('')}</button>`;
}
function offerList(d, g, rows) {
  const o = people(S.offers.filter(x => x.date === d && g.some(s => s.id === x.shift))).filter(([m]) => !g.every(s => rows.some(r => r.member === m && r.shift === s.id)));
  return isPosted(d) ? '' : `<div class="offered"><b>Offered to work</b>${o.length ? `<ul class="lines offers">${o.map(([m, ids]) => { const p = person(m), part = partOf(d, ids); return `<li><div>${named(p)}${me(m)} <span class="soft small">${esc(what(p))}${part.length ? `. <b>${esc(part.join(', '))} only</b>` : ''}</span></div></li>`; }).join('')}</ul>` : '<p class="soft">No one yet.</p>'}</div>`;
}
// Who to ask about today's crew: the chief, and administrators who don't work shifts themselves.
// Someone who works shifts and only looks after the app isn't listed.
const deciders = () => { const a = S.members.filter(m => m.active && m.admin), b = a.filter(m => m.id === S.chief || !m.duty); return b.length ? b : a; };
function dayPanel(d) {
  const rows = S.grid.filter(r => r.date === d), ev = S.events.filter(e => e.date === d), a = admin(), posted = isPosted(d);
  const runs = S.shifts.filter(s => (s.active && s.days.includes(wday(d)) && (d >= S.today || a)) || rows.some(r => r.shift === s.id));
  const others = a ? S.shifts.filter(s => s.active && !runs.includes(s)) : [];
  const locked = !a && posted && d === S.today;
  const block = s => {
    const crew = rows.filter(r => r.shift === s.id), g = S.gaps[d + '|' + s.id], mine = crew.some(r => r.member === S.me.id);
    const take = !a && iWork() && g && !mine && posted && d > S.today && S.cfg.self_serve;
    return `<div class="shift"><header><h3>${esc(s.name)}</h3>${g ? `<span class="tag">${esc(gapText(g))}</span>` : ''}</header><p class="soft">${place(s) ? esc(place(s)) + ', ' : ''}${hours(s)}.${g ? ` ${plural(s.need, 'person', 'people')} needed${s.quals.length ? ', including ' + esc(list(s.quals)) : ''}.` : ''}</p>
      <ul class="lines">${crew.map(r => { const p = person(r.member); return `<li><div><b>${named(p)}</b>${me(p.id)}<br><span class="soft small">${esc([what(p), r.start !== s.start || r.end !== s.end ? hours(r) : '', noteWords(r)].filter(Boolean).join(' · '))}</span></div>
        ${a ? `<button data-do="edit" data-id="${r.id}">Edit</button>` : p.id === S.me.id ? '' : phone(p.phone, p.name)}</li>`; }).join('')}</ul>
      ${a ? `<button data-do="add" data-shift="${s.id}" data-only="1">Add to ${esc(s.name)} only</button>` : take ? `<button data-do="pickup" data-ids="${s.id}">Take ${esc(s.name)} only</button>` : ''}</div>`;
  };
  const group = g => {
    const free = g.filter(s => S.gaps[d + '|' + s.id] && !rows.some(r => r.shift === s.id && r.member === S.me.id));
    const both = !a && iWork() && posted && d > S.today && S.cfg.self_serve && g.length > 1 && free.length === g.length;
    return `<div class="stn">${byStation(runs).length > 1 ? `<h3>${esc(g[0].station)}</h3>` : ''}${a ? `<button class="main" data-do="add" data-shift="${g[0].id}">Assign someone${g.length === 2 ? ' to both blocks' : ''}</button>` : both ? `<button class="main" data-do="pickup" data-ids="${g.map(s => s.id)}">Take ${g.length === 2 ? 'both blocks' : 'the whole day'}</button>` : ''}${g.map(block).join('')}${d >= S.today ? offerList(d, g, rows) : ''}</div>`;
  };
  return `<h2>${longDay(d)}</h2>
    ${ev.map(e => `<div class="shift"><h3>${esc(e.title)}</h3><p>${esc([e.start ? t12(e.start) + (e.end ? ' to ' + t12(e.end) : '') : '', e.place].filter(Boolean).join(', '))}</p>${e.note ? `<p class="soft">${esc(e.note)}</p>` : ''}${a ? `<button class="link" data-do="event" data-id="${e.id}">Edit event</button>` : ''}</div>`).join('')}
    ${!posted && !a ? (d < S.today ? '<p>No schedule was posted for this month.</p>' : byStation(running(d)).map((g, i, all) => `<div class="stn">${all.length > 1 ? `<h3>${esc(g[0].station)}</h3>` : ''}${g.map(s => { const n = wanted(d, s), miss = s.quals.filter(q => !offersOn(d, s.id).some(x => has(person(x.member), q)));
      return `<div class="shift"><header><h3>${esc(s.name)}</h3>${n ? `<span class="tag need">${n} more needed${miss.length ? ', including ' + esc(list(miss)).toLowerCase() : ''}</span>` : ''}</header><p class="soft">${place(s) ? esc(place(s)) + ', ' : ''}${hours(s)}. Not assigned yet.</p></div>`; }).join('')}${offerList(d, g, [])}</div>`).join('') || '<p>No shifts run on this day.</p>') : byStation(runs).map(group).join('') || '<p>No shifts run on this day.</p>'}
    ${locked && rows.length ? `<p>Only an administrator can change today's crew: ${esc(list(deciders().map(m => m.name)))}.</p>` : ''}
    ${a ? `<div class="row">${others.length ? '<button data-do="extra">Add another shift</button>' : ''}<button data-do="event">Add event</button></div>` : ''}`;
}

/* ---- schedule builder: every submission, day by day, with a suggested crew ready to assign */
const offeredOn = d => people(S.all.avail.filter(a => a.date === d && running(d).some(s => s.id === a.shift) && onDuty(person(a.member))));
const crewOn = (d, s) => S.grid.filter(r => r.date === d && r.shift === s.id);
// The blocks a tick gives someone: the suggested ones, or everything they offered that they aren't already on.
const blocksFor = (d, id, ids) => { const g = sugg.filter(x => x.date === d && x.member === id).map(x => x.shift); return (g.length ? g : [...ids]).filter(x => !crewOn(d, shiftOf(x)).some(r => r.member === id)); };
const ticked = d => ticks[d] || new Set(sugg.filter(x => x.date === d).map(x => x.member));
function buildView() {
  const dates = S.days.filter(d => d.startsWith(S.month) && d >= S.today), posted = S.posted.includes(S.month), needs = d => running(d).some(s => S.gaps[d + '|' + s.id]);
  const left = dates.filter(needs).length, sent = S.all.submitted.filter(x => onDuty(person(x.member))).length, all = S.members.filter(onDuty).length;
  const dry = dates.filter(d => running(d).some(s => s.quals.length && !s.quals.every(q => crewOn(d, s).some(r => has(person(r.member), q)) || offeredOn(d).some(([m, ids]) => ids.has(s.id) && has(person(m), q)))));
  const inMonth = S.grid.filter(r => r.date.startsWith(S.month)), show = needOnly ? dates.filter(needs) : dates;
  return `<div class="in build"><div class="mhead"><h1>Build ${monthName(S.month)}</h1><button data-do="month" data-n="-1" aria-label="Previous month">‹</button><button data-do="month" data-n="1" aria-label="Next month">›</button></div>
    <div class="draft"><p><b>${left ? `${plural(left, 'day')} still ${left === 1 ? 'needs' : 'need'} people.` : 'Every day is covered.'}</b> ${sent} of ${all} people have submitted days. ${posted ? 'This month is posted, so members see changes right away.' : 'Members see nothing until you post.'}</p>
      ${dry.length ? `<p><b>No officer has offered:</b> ${dry.map(d => fmt(d, {month: 'short', day: 'numeric'})).join(', ')}.</p>` : ''}
      <p class="soft">A suggested crew is already ticked for each day: an officer first, then whoever has the fewest days. Tap people to change it, then assign the day.</p>
      <div class="row">${left ? '<button data-do="fill">Assign every suggestion</button>' : ''}<button data-do="who">Who has submitted</button>${posted ? '' : `<button${left ? '' : ' class="main"'} data-do="post">Post schedule</button>`}<button class="link" data-do="tocal">Back to calendar</button></div></div>
    <label class="check"><input type="checkbox" id="needonly"${needOnly ? ' checked' : ''}>Show only days that need people</label>
    ${KEY}
    <div class="bdays">${show.map(d => buildDay(d, inMonth, needs(d))).join('') || '<p>Nothing left to assign this month.</p>'}</div></div>`;
}
function buildDay(d, inMonth, open) {
  const shifts = running(d), offers = offeredOn(d), on = people(S.grid.filter(r => r.date === d)), pick = ticked(d);
  const free = offers.map(([m, ids]) => [m, ids, blocksFor(d, m, ids)]).filter(x => x[2].length), chosen = free.filter(([m]) => pick.has(m));
  const after = shifts.map(s => { const crew = [...crewOn(d, s).map(r => r.member), ...chosen.filter(x => x[2].includes(s.id)).map(x => x[0])].map(person), miss = s.quals.filter(q => !crew.some(p => has(p, q))); return {name: s.name, ok: crew.length >= s.need && !miss.length, words: `${crew.length} of ${s.need}${miss.length ? ', needs ' + list(miss).toLowerCase() : s.quals.length ? ', ' + list(s.quals).toLowerCase() + ' on' : ''}`}; });
  const same = new Set(after.map(x => x.words)).size === 1, ready = after.every(x => x.ok);
  return `<section class="bday${open ? '' : ' done'}" aria-labelledby="bh${d}"><header><h2 id="bh${d}">${fmt(d, {weekday: 'short', month: 'short', day: 'numeric'})}</h2>${open ? '' : '<span class="tag ok">Covered</span>'}</header>
    ${on.length ? `<p><span class="soft">Assigned:</span> ${on.map(([m, ids]) => { const part = partOf(d, ids); return `<b>${named(person(m), first(person(m)))}</b>${part.length ? ` (${esc(part.join(', '))})` : ''}`; }).join(', ')} <button class="link" data-do="day" data-d="${d}">Change</button></p>` : ''}
    ${free.length ? `<div class="ticks" role="group" aria-label="Offered to work">${free.map(([m, ids]) => { const p = person(m), part = partOf(d, ids), n = daysOn(inMonth, m), max = S.all.submitted.find(x => x.member === m && x.month === S.month)?.max;
      return `<button id="t${d}-${m}" data-do="tick" data-d="${d}" data-m="${m}" aria-pressed="${pick.has(m)}" class="${kind(p)}"><b>${esc(first(p))}</b><span>${[part.map(x => esc(x) + ' only').join(', '), max != null ? `${n} of ${plural(max, 'day')}` : plural(n, 'day')].filter(Boolean).join(', ')}</span></button>`; }).join('')}</div>` : on.length ? '' : '<p class="soft">No one has offered this day.</p>'}
    ${open || chosen.length ? `<div class="row go"><p class="${ready ? '' : 'need'}">${chosen.length ? 'With these: ' : ''}${same ? after[0].words : after.map(x => `${esc(x.name)} ${x.words}`).join('; ')}</p><button class="main" data-do="assignday" data-d="${d}"${chosen.length ? '' : ' disabled'}>Assign${chosen.length ? ' ' + plural(chosen.length, 'person', 'people') : ''}</button><button data-do="other" data-d="${d}">Someone else</button></div>` : ''}</section>`;
}

/* ---- my days */
const MARKABLE = () => S.shifts.filter(s => s.active);
function startDraft() {
  const who = forMember || S.me.id;
  if (!markMonth) markMonth = addMonth(S.today.slice(0, 7), 1);
  const key = who + '|' + markMonth;
  if (draft?.key === key && draft.dirty) return;
  const saved = store.get('draft.' + key);
  if (saved) { draft = {...saved, key, days: new Set(saved.days), dirty: true}; return; }
  const own = who === S.me.id, src = own ? S.avail : S.all?.avail.filter(a => a.member === who) || [], sub = (own ? S.submitted : S.all?.submitted || []).find(x => x.month === markMonth && x.member === who);
  draft = {key, days: new Set(src.filter(a => a.date.startsWith(markMonth)).map(a => a.date + '|' + a.shift)), max: sub?.max ?? '', note: sub?.note || '', at: sub?.at, dirty: false};
}
// The blocks that a tap on this day marks: every block of the station, or the one that's chosen.
const marks = d => running(d).filter(s => markMode === 's' + s.id || markMode?.startsWith('all') && s.station === shiftOf(+markMode.slice(3)).station).map(s => d + '|' + s.id);
const keepDraft = () => { draft.dirty = true; store.set('draft.' + draft.key, {days: [...draft.days], max: draft.max, note: draft.note, at: draft.at}); };

function daysView() {
  startDraft();
  const who = forMember || S.me.id, own = who === S.me.id, first = S.today.slice(0, 7), shifts = MARKABLE();
  const st = byStation(shifts), modes = st.flatMap(g => { const at = st.length > 1 ? g[0].station + ' ' : ''; return [...(g.length > 1 ? [{key: 'all' + g[0].id, name: at + (g.length === 2 ? 'Both blocks' : 'All blocks'), g}] : []), ...g.map(s => ({key: 's' + s.id, name: at + s.name, g: [s]}))]; });
  const mode = modes.find(m => m.key === markMode) || modes[0]; markMode = mode?.key;
  const s = mode?.g[0], g = mode?.g || [], posted = S.posted.includes(markMonth);
  const shiftsIn = m => S.ahead.filter(r => r.member === who && r.date.startsWith(m)), mine = shiftsIn(first), nowName = monthName(first).split(' ')[0];
  const onNow = `<section class="mine"><h2>${own ? 'My' : 'Their'} ${nowName} shifts</h2>${mine.length ? `<div class="chips">${[...new Set(mine.map(r => r.date))].map(d => { const part = partOf(d, new Set(mine.filter(r => r.date === d).map(r => r.shift))).join(', '); return `<button data-do="day" data-d="${d}"${d < S.today ? ' class="gone"' : ''} aria-label="${esc(longDay(d) + (part ? ', ' + part + ' only' : ''))}">${d === S.today ? 'Today' : `${fmt(d, {weekday: 'short'})} ${+d.slice(8)}`}${part ? ' ' + esc(part) : ''}</button>`; }).join('')}</div>` : `<p class="soft">${S.posted.includes(first) ? `None on the posted schedule.` : `The ${nowName} schedule isn't posted yet.`}</p>`}</section>`;
  const due = addMonth(markMonth, -1) + '-' + String(S.cfg.due_day).padStart(2, '0');
  const lead = D(markMonth + '-01').getDay(), dates = []; for (let d = markMonth + '-01'; d.startsWith(markMonth); d = plus(d, 1)) dates.push(d);
  const n = new Set([...draft.days].map(k => k.slice(0, 10))).size;
  const status = posted ? 'This schedule is posted, so sign-ups are closed. Look for open shifts on the calendar.'
    : draft.dirty ? 'Not submitted yet.' : draft.at ? `Submitted ${shortDay(draft.at.slice(0, 10))}. You can change it until the schedule is posted.`
    : S.today > due ? `Days were due ${shortDay(due)}. You can still submit.` : `Due ${shortDay(due)}.`;
  const pick = admin() ? `<label style="max-width:340px;margin-top:18px">Showing<select id="forwho">${S.members.filter(m => onDuty(m) || m.id === S.me.id).map(m => `<option value="${m.id}"${m.id === who ? ' selected' : ''}>${esc(m.name)}${m.id === S.me.id ? ' (me)' : ''}</option>`).join('')}</select></label>` : '';
  return `<div class="in">${pick}${person(who).duty ? onNow : ''}<div class="mhead"><h1>${posted ? 'On the schedule' : own ? 'Days I can work' : 'Days they can work'}<br><span class="soft" style="font-size:.7em">${monthName(markMonth)}</span></h1>
      <button data-do="mark-month" data-n="-1" aria-label="Previous month"${markMonth <= first ? ' disabled' : ''}>‹</button><button data-do="mark-month" data-n="1" aria-label="Next month"${markMonth >= addMonth(first, 6) ? ' disabled' : ''}>›</button></div>
    ${!person(who).duty ? `<p>${own ? "You're" : esc(person(who).name) + ' is'} on the roster but not on the duty schedule, so there are no days to submit.</p></div>` : !s ? '<p>There are no shifts to sign up for yet.</p></div>' : `
    ${modes.length > 1 ? `<div class="chips" role="group" aria-label="Block">${modes.map(m => `<button data-do="mark-mode" data-k="${m.key}" aria-pressed="${m.key === mode.key}">${esc(m.name)}</button>`).join('')}</div>` : ''}
    <p style="margin-bottom:12px">${posted ? `Highlighted days are ${own ? 'your' : 'their'} shifts. A day with only one block is labeled.` : `Tap every day ${own ? 'you' : 'they'} can work ${g.length > 1 ? `<b>all day</b>, ${t12(s.start)} to ${t12(g.at(-1).end)} the next morning. For half a day, choose ${esc(list(g.map(x => x.name)).replace(' and ', ' or '))} first.` : `<b>${esc(s.name)}</b>, ${hours(s)}.`} Each day shows how many people have offered${g.length > 1 ? ', counting the block with fewer' : ''}.`}</p>
    <div class="grid mark">${'Sun Mon Tue Wed Thu Fri Sat'.split(' ').map(d => `<span>${d}</span>`).join('')}${'<div class="day out" aria-hidden="true"></div>'.repeat(lead)}${dates.map(d => {
      const has = x => posted ? shiftsIn(markMonth).some(r => r.date === d && r.shift === x.id) : draft.days.has(d + '|' + x.id), runs = g.filter(x => x.days.includes(wday(d))), got = runs.filter(has), on = got.length > 0;
      const low = runs.map(x => { const o = new Set(offersOn(d, x.id).map(y => y.member)); has(x) ? o.add(who) : o.delete(who); return [o.size, x.need]; }).sort((a, b) => a[0] - a[1] - (b[0] - b[1]))[0];
      const off = posted || d < S.today || !runs.length, part = on && got.length < runs.length ? got.map(x => x.name).join(', ') : '';
      return `<button id="m${d}" class="day${on ? part ? ' on part' : ' on' : ''}" data-do="mark" data-d="${d}" aria-pressed="${on}" aria-label="${esc(longDay(d) + (part ? ', ' + part + ' only' : ''))}${off || !low ? '' : `, ${low[0]} of ${low[1]} offered`}"${off ? ' disabled' : ''} style="box-shadow:none"><b>${+d.slice(8)}</b>${on ? `<span>${esc(part || '✓')}</span>` : ''}${off ? '' : `<span class="cnt${low[0] < low[1] ? ' low' : ''}">${low[0] < low[1] ? `${low[0]} of ${low[1]}` : `${low[0]} in`}</span>`}</button>`; }).join('')}</div>
    ${posted ? `<p style="margin-top:16px">${status}</p>` : `
    <div class="row" style="margin-top:12px"><button data-do="mark-many" data-k="weekdays">All weekdays</button><button data-do="mark-many" data-k="weekends">All weekends</button><button data-do="mark-many" data-k="none">Clear</button></div>
    <div class="form" style="margin-top:20px;max-width:520px"><label>Most days ${own ? 'I want' : 'they want'} this month<input id="mmax" type="number" inputmode="numeric" min="0" max="62" value="${esc(draft.max)}" placeholder="No limit"></label>
      <label>Note to the scheduler<textarea id="mnote" rows="2" maxlength="300" placeholder="Optional">${esc(draft.note)}</textarea></label></div>
    <div class="send"><p><b>${plural(n, 'day')} marked.</b> <span id="mstat">${status}</span></p><button class="main" data-do="submit">Submit ${monthName(markMonth).split(' ')[0]} days</button></div>`}</div>`}`;
}

/* ---- people */
// Someone with several certifications is in every list that applies, whatever colour their name has.
const holds = (p, any) => p.quals.includes('Dual certified') || p.quals.some(q => any.includes(q));
const CERTS = {fire: ['Firefighter', p => holds(p, FIRE)], med: ['EMT or paramedic', p => holds(p, MED)], officer: ['Officer', p => p.quals.includes('Officer')], dual: ['Fire and medical', p => holds(p, FIRE) && holds(p, MED)]};
const listed = m => m.active || admin();
const certButtons = () => Object.entries(CERTS).map(([k, [name, fits]]) => `<button type="button" id="cert-${k}" class="${k}" data-do="cert" data-k="${k}" aria-pressed="${only === k}">${name} <span>${S.members.filter(m => listed(m) && fits(m)).length}</span></button>`).join('');
function peopleView() {
  return `<div class="in"><div class="mhead"><h1>People</h1>${admin() ? '<button class="main" data-do="member">Add person</button>' : ''}</div>
    <label>Search by name, call number, role or section<input id="find" type="search" value="${esc(find)}" autocomplete="off"></label><div class="chips certs" role="group" aria-label="Show only">${certButtons()}</div><ul class="lines" id="plist" style="margin-top:14px">${peopleRows()}</ul></div>`;
}
function peopleRows() {
  const q = find.trim().toLowerCase();
  const rows = S.members.filter(m => listed(m) && (!only || CERTS[only][1](m)) && (!q || [m.name, m.call, m.position, m.section, m.station, ...m.quals].join(' ').toLowerCase().includes(q))).sort((a, b) => b.active - a.active || S.groups.indexOf(a.section) - S.groups.indexOf(b.section) || (a.call || '~').localeCompare(b.call || '~', 'en', {numeric: true}));
  const head = m => m.active ? m.section : 'Off the roster';
  return rows.map((m, i) => `${!i || head(m) !== head(rows[i - 1]) ? `<li><h2>${esc(head(m))}</h2></li>` : ''}<li><div><b class="${kindInPeople(m)}">${esc(m.call)} ${esc(m.name)}</b>${me(m.id)} <span class="soft">${[m.quals.includes('Officer') ? 'Officer' : '', m.id === S.chief ? 'Chief' : '', m.admin ? 'Administrator' : ''].filter(Boolean).join(', ')}</span><br><span class="soft">${esc([m.position || m.quals.join(', '), m.station].filter(Boolean).join(' · ')) || 'No roles listed'}${m.active && !m.duty ? '<br>Not on the duty schedule' : ''}</span>${m.email ? `<br><a class="small" href="mailto:${esc(m.email)}">${esc(m.email)}</a>` : ''}
    ${admin() ? `<br><span class="soft small">${!m.active ? 'Off the roster' : m.joined ? 'Signs in as ' + esc(m.login) : m.invited ? 'Has a link, not signed in yet' : 'No password yet'}</span>` : ''}</div>${phone(m.phone, m.name)}${admin() ? `<button data-do="member" data-id="${m.id}">Edit</button>` : ''}</li>`).join('') || '<li>No one matches that.</li>';
}

/* ---- manage */
// The heading is the district's name and then these words. The server keeps the whole heading.
const heading = name => `${name.trim()} Duty Calendar`.trim(), district = () => S.cfg.name.replace(/\s*duty calendar$/i, '');
function manageView() {
  return `<div class="in"><div class="mhead"><h1>Manage</h1></div><div class="cols"><div>
    <section class="sect"><div class="row"><h2 style="flex:1">Shifts</h2><button data-do="shift">Add shift</button></div><ul class="lines">${S.shifts.filter(s => s.active).map(s => `<li><div><b>${esc(label(s))}</b><br><span class="soft">${hours(s)}, ${s.days.length === 7 ? 'every day' : s.days.map(d => 'Sun Mon Tue Wed Thu Fri Sat'.split(' ')[d]).join(', ')}. ${plural(s.need, 'person', 'people')}${s.quals.length ? ', including ' + esc(list(s.quals)) : ''}.</span></div><button data-do="shift" data-id="${s.id}">Edit</button></li>`).join('') || '<li>Add a shift so people can submit days for it.</li>'}</ul></section>
    ${paySection()}
    <section class="sect"><h2>Paste a schedule</h2><p class="soft" style="margin-bottom:12px">Load a month that was made somewhere else. You check it before anything is saved.</p><button data-do="paste">Paste a schedule</button></section>
    <section class="sect"><h2>History</h2><p class="soft" style="margin-bottom:12px">Every change to the schedule and roster, and who made it.</p><button data-do="log">See history</button></section>
    <section class="sect"><h2>Texts</h2><p class="soft" style="margin-bottom:12px">${S.autotext ? 'The server sends coverage texts by itself.' : "Coverage texts open in each person's own Messages app, ready to send. The server can send them by itself once it has a texting account; README.txt has the steps."}</p>${S.autotext ? '<button data-do="texts">See recent texts</button>' : ''}</section>
  </div><section class="sect"><h2>Settings</h2><form data-form="settings" class="form">
    <label>District name<input id="sname" name="district" maxlength="46" required value="${esc(district())}"><span class="soft small" style="font-weight:400">The heading will read: <b id="sheading">${esc(S.cfg.name)}</b></span></label>
    <label>Next month's days are due on day<input id="sdue" name="due_day" type="number" min="1" max="28" required value="${S.cfg.due_day}"></label>
    <label>Chief, who approves coverage changes<select id="schief" name="chief"><option value="">No approval needed</option>${S.members.filter(m => m.active).map(m => `<option value="${m.id}"${m.id === S.chief ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
    <label class="check"><input id="sself" type="checkbox" name="self_serve"${S.cfg.self_serve ? ' checked' : ''}>Members can take open shifts and ask others to cover theirs, until the day before</label>
    <label>Stations, one per line<textarea id="sstat" name="stations" rows="4">${esc(S.cfg.stations.join('\n'))}</textarea></label>
    <label>Roles, one per line<textarea id="srole" name="quals" rows="7">${esc(S.cfg.quals.join('\n'))}</textarea></label>
    <p class="err" role="alert"></p><button class="main">Save settings</button></form></section></div></div>`;
}

/* ---- sign-in */
async function signIn(message) {
  $('#tabs').innerHTML = ''; $('#top').innerHTML = '<div class="in"><b>Duty calendar</b></div>';
  if ($('#dlg').open) $('#dlg').close();
  const code = location.hash.startsWith('#join-') ? location.hash.slice(6) : null;
  let inner;
  if (code) {
    try {
      const m = await api('POST', 'invite', {code}); fresh = m.new === false ? '' : m.name.split(' ')[0];
      inner = `<h1>Welcome, ${esc(m.name.split(' ')[0])}</h1><p class="lead">Your sign-in name is <b>${esc(m.login)}</b>. Choose a password to finish.</p><form data-form="join" class="form"><input type="hidden" name="code" value="${esc(code)}"><input type="text" name="username" autocomplete="username" value="${esc(m.login)}" hidden><label>New password<input id="jp" type="password" name="password" autocomplete="new-password" minlength="8" required></label><p class="soft">At least 8 characters.</p><p class="err" role="alert"></p><button class="main">Save and open the calendar</button></form>`;
    } catch (e) { message = e.message; }
  }
  inner ||= `<h1>Sign in</h1><p class="lead">For everyone on the district's roster.</p><form data-form="login" class="form"><label>Sign-in name<input id="ln" name="login" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></label><label>Password<input id="lp" type="password" name="password" autocomplete="current-password" required></label><p class="err" role="alert">${esc(message || '')}</p><button class="main">Sign in</button><p class="soft">First time here, or forgot your password? Ask an administrator for a sign-in link.</p></form>`;
  $('#view').innerHTML = `<div class="sign">${inner}</div>`;
}

/* ---- a month typed or made elsewhere, pasted in: "9 Aaron, Nina (AID), Dave B" or "Event 9 16:00 Board meeting" */
const NICK = {dave: 'david', jenn: 'jennifer', jen: 'jennifer', bob: 'robert', rob: 'robert', matt: 'matthew', jim: 'james', don: 'donald', brad: 'bradley', kurt: 'kurtis', tom: 'thomas', mike: 'michael', chris: 'christopher'};
let paste = null;                  // what was read from the pasted text, and choices for names it couldn't place
function whoIs(text) {
  const [f, l = ''] = text.toLowerCase().replace(/\./g, '').trim().split(/\s+/), all = S.members.filter(onDuty);
  const hit = all.filter(m => { const [a, ...b] = m.name.toLowerCase().split(/\s+/); return (a === f || a === NICK[f] || NICK[a] === f) && (!l || (b.at(-1) || '').startsWith(l)); });
  return hit.length === 1 ? hit[0].id : null;
}
function readPaste(text) {
  const out = {month: null, days: [], events: [], bad: [], pick: {}};
  for (const raw of text.split('\n')) {
    const line = raw.trim(); let m;
    if (!line) continue;
    if ((m = line.match(/^([a-z]+)\s+(20\d\d)$/i))) { const n = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(m[1].slice(0, 3).toLowerCase()); if (n >= 0) { out.month = `${m[2]}-${String(n + 1).padStart(2, '0')}`; continue; } }
    const date = n => { const d = `${out.month}-${String(n).padStart(2, '0')}`; return out.month && iso(D(d)) === d ? d : null; };
    if ((m = line.match(/^event\s+(\d{1,2})\s+(?:(\d{1,2}):(\d\d)\s+)?(.+)$/i)) && date(m[1])) out.events.push({date: date(m[1]), start: m[2] ? m[2].padStart(2, '0') + ':' + m[3] : '', title: m[4].slice(0, 80)});
    else if ((m = line.match(/^(\d{1,2})[.:)]?\s+(.+)$/)) && date(m[1])) out.days.push({date: date(m[1]), crew: m[2].split(',').map(x => x.trim()).filter(Boolean).map(x => { const [, name, more = ''] = x.match(/^([^(]*?)\s*(?:\((.*)\))?$/) || [0, x]; return {name, more}; })});
    else out.bad.push(line);
  }
  for (const d of out.days) for (const c of d.crew) { c.id = whoIs(c.name); if (!c.id) out.pick[c.name] ??= ''; }
  return out;
}
function checkPaste() {
  const p = paste, odd = Object.keys(p.pick);
  open(`Check ${monthName(p.month)}`, `<form data-form="paste" class="form"><p>${plural(p.days.length, 'day')} and ${plural(p.events.length, 'event')}. Everyone goes on for the whole day unless a block is named. People already on a day stay on it.</p>
    ${odd.map((n, i) => `<label>Who is "${esc(n)}"?<select id="pick${i}" name="pick${i}"><option value="">Leave out for now</option>${S.members.filter(onDuty).map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select><span class="soft small">On ${esc(list(p.days.filter(d => d.crew.some(c => c.name === n)).map(d => fmt(d.date, {month: 'short', day: 'numeric'}))))}. To add someone new, cancel and use People first.</span></label>`).join('')}
    ${p.bad.length ? `<p class="err">These lines couldn't be read and will be skipped: ${p.bad.map(esc).join('; ')}</p>` : ''}
    <ul class="lines small">${p.days.map(d => `<li><span class="d">${shortDay(d.date)}</span><div>${d.crew.map(c => c.id ? named(person(c.id)) + (c.more ? ` (${esc(c.more)})` : '') : `<b>${esc(c.name)}?</b>`).join(', ')}</div></li>`).join('')}${p.events.map(e => `<li><span class="d">${shortDay(e.date)}</span><div>${esc(e.title)}${e.start ? ', ' + t12(e.start) : ''}</div></li>`).join('')}</ul>
    <label class="check"><input type="checkbox" name="post" id="ppost" checked>Post ${monthName(p.month)}, so everyone sees it</label>${foot('Add to the calendar')}</form>`);
}
async function savePaste(f) {
  const p = paste, odd = Object.keys(p.pick), wrong = [], go = dlg.querySelector('button.main'); let people_ = 0, left = 0;
  const now = await api('GET', 'state', {month: p.month}), saved = S; S = now;   // work from that month's schedule as it stands
  try {
    for (const [i, d] of p.days.entries()) {
      go.textContent = `Adding ${i + 1} of ${p.days.length}`;
      const on = (id, s) => now.grid.some(r => r.date === d.date && r.shift === s.id && r.member === id), blocks = running(d.date), picks = [], notes = [];
      for (const c of d.crew) {
        const id = c.id || +f['pick' + odd.indexOf(c.name)]; if (!id) { left++; continue; }
        const only = blocks.filter(s => s.name.toLowerCase() === c.more.toLowerCase()), todo = (only.length ? only : blocks).filter(s => !on(id, s)).map(s => s.id);
        if (!todo.length || picks.some(x => x.member === id) || notes.some(x => x.member === id)) continue;
        (c.more && !only.length ? notes : picks).push({member: id, shifts: todo, note: c.more});
      }
      try {
        if (picks.length) { await api('POST', 'assign/day', {date: d.date, picks}); people_ += picks.length; }
        for (const n of notes) { for (const shift of n.shifts) await api('POST', 'assign', {date: d.date, shift, member: n.member, note: n.note}); people_++; }
      } catch (e) { if (e.offline) throw e; wrong.push(`${shortDay(d.date)}: ${e.message}`); }
    }
    for (const e of p.events) if (!now.events.some(x => x.date === e.date && x.title === e.title)) await api('POST', 'event', {...e, end: '', place: '', note: ''});
    if (f.post && !now.posted.includes(p.month)) await api('POST', 'month/post', {month: p.month});
  } catch (e) { S = saved; throw new Error(e.message + ' Some days may be saved. It\'s safe to paste it again; nobody is added twice.'); }
  month = p.month; day = p.month === now.today.slice(0, 7) ? now.today : p.month + '-01'; dlg.close(); location.hash = 'calendar'; await load(true);
  open(wrong.length ? 'Added, with some problems' : `${monthName(p.month)} is in`, `<p>${plural(people_, 'assignment')} added.${left ? ` ${plural(left, 'spot')} left out because the name wasn't matched.` : ''}</p>${wrong.length ? `<ul class="lines">${wrong.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}<div class="row" style="margin-top:16px"><button class="main" data-do="close">See the calendar</button></div>`);
}

/* ---- dialogs */
const dlg = $('#dlg');
function open(title, html) {
  dlg.innerHTML = `<h2 id="dlgt">${title}</h2>${html}`;
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}
const foot = (go, extra = '') => `<p class="err" role="alert"></p><div class="row"><button class="main">${go}</button><button type="button" data-do="close">Cancel</button>${extra}</div>`;
const ask = (title, words, go, path, body, done, warn) => { ask.next = {path, body, done}; open(title, `<p style="margin-bottom:16px">${words}</p><p class="err" role="alert"></p><div class="row"><button class="${warn ? 'warn' : 'main'}" data-do="yes">${go}</button><button data-do="close">Cancel</button></div>`); };
const options = (a, v) => a.map(x => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('');
const stationPick = v => `<select name="station" id="fst"><option value="">None</option>${options([...new Set([...S.cfg.stations, ...(v ? [v] : [])])], v)}</select>`;
const qualPick = on => `<div class="checks">${S.cfg.quals.map((q, i) => `<label class="check"><input type="checkbox" id="fq${i}" name="quals" value="${esc(q)}"${on.includes(q) ? ' checked' : ''}>${esc(q)}</label>`).join('')}</div>`;
const canCopy = (words, t) => `<p class="copy" id="copytext">${esc(t)}</p><div class="row" style="margin-top:12px"><button class="main" data-do="copy">${words}</button><button data-do="close">Done</button></div>`;

const home = () => S.site || location.origin + location.pathname;
function inviteDialog(m, r) {
  const link = window.DUTY_API ? 'https://your-server.example.ts.net/#join-' + r.code : home() + '#join-' + r.code;
  const words = `Here's your link to ${S.cfg.name}. Your sign-in name is ${r.login}. Choose a password here: ${link}`, body = encodeURIComponent(words);
  const quick = window.DUTY_API ? '' : `<div class="row" style="margin-bottom:12px">${m.phone ? `<a class="btn" href="sms:${esc(m.phone.replace(/[^\d+]/g, ''))}?&body=${esc(body)}">Text it</a>` : ''}${m.email ? `<a class="btn" href="mailto:${esc(m.email)}?subject=${encodeURIComponent('Your duty calendar link')}&body=${esc(body)}">Email it</a>` : ''}</div>`;
  open(`Send ${esc(m.name.split(' ')[0])} their link`, `<p style="margin-bottom:12px">It works once, for 14 days, and lets them choose their own password.</p>${quick}${canCopy('Copy message', words)}`);
}

const act = {
  paste() { open('Paste a schedule', `<form data-form="read" class="form"><label>Schedule<textarea id="ptext" name="text" rows="10" required placeholder="January 2027&#10;1 Aaron, Kurt, Dave B&#10;2 Nina, Matt (Day), Ian (Night)&#10;Event 5 18:00 Training"></textarea></label>${foot('Check it')}</form>`); },
  chief() {
    note = {kind: 'question', sunday: sundays()[0]};
    open(`Message ${esc(person(S.chief).name)}`, `<div data-form="chief" class="form"><fieldset><legend>What's it about?</legend>${Object.entries(CHIEF_KINDS).map(([k, w]) => `<label class="check"><input type="radio" name="kind" id="ck-${k}" value="${k}"${k === note.kind ? ' checked' : ''}>${w}</label>`).join('')}</fieldset><div id="chiefform" class="form"></div><div class="row"><button type="button" data-do="close">Cancel</button></div></div>`);
    chiefForm();
  },
  meetday(b) { note.day = b.d; redoChief('md' + b.d); },
  meettime(b) { const off = note.date === note.day && note.time === b.t; note.date = off ? '' : note.day; note.time = off ? '' : b.t; redoChief('mt' + b.t); },
  sentchief() { setTimeout(() => dlg.close(), 400); },
  showchief(b) { const m = chiefEmail(), text = b.how === 'text', app = text ? 'Messages' : 'your email app'; open(`Opens in ${app}`, `<p style="margin-bottom:10px">In the tryout nothing is sent. The real calendar opens ${app} with this ready to send.</p><div class="msg"><b>To ${esc(person(S.chief).name)}</b>${text ? '' : `<p>${esc(m.subject)}</p>`}<p class="copy" style="white-space:pre-line">${esc(text ? chiefEmail().body : m.body)}</p></div><div class="row" style="margin-top:16px"><button data-do="close">Done</button></div>`); },
  showtext(b) { open('Opens in Messages', `<p style="margin-bottom:10px">In the tryout nothing is sent. The real calendar opens Messages with this ready to send.</p><div class="msg"><b>To ${esc(person(+b.id).name)}</b><p class="copy">${esc(b.body)}</p></div><div class="row" style="margin-top:16px"><button data-do="close">Done</button></div>`); },
  ruling(b) { decide(S.trades.find(t => t.id === +b.id), !!b.ok); },
  async decide(b) { const r = await send('trade/decide', {id: +b.id, ok: !!b.ok}); if (r) afterTexts(r, b.ok ? 'Approved.' : 'Rejected.'); },
  build() { location.hash = 'build'; }, tocal() { location.hash = 'calendar'; },
  tick(b) { const p = ticks[b.d] = new Set(ticked(b.d)); p.has(+b.m) ? p.delete(+b.m) : p.add(+b.m); draw(); },
  other(b) { day = b.d; act.add({shift: running(b.d)[0].id}); },
  async assignday(b) {
    const d = b.d, pick = ticked(d), picks = offeredOn(d).filter(([m]) => pick.has(m)).map(([m, ids]) => ({member: m, shifts: blocksFor(d, m, ids)})).filter(x => x.shifts.length), was = ticks[d];
    delete ticks[d];
    if (!await send('assign/day', {date: d, picks}, `${plural(picks.length, 'person', 'people')} assigned to ${shortDay(d)}`) && was) ticks[d] = was;
  },
  async use(b) {
    asMember = !!b.m; draft = null; forMember = null;
    const guide = view().startsWith('guide'); if (guide) history.replaceState(null, '', asMember ? '#guide' : '#guide-admin');   // an open guide follows the choice
    await load(); if (guide) toTop();
  },
  reload: () => load(), close: () => dlg.close(),
  print: () => window.print(),
  day: b => { day = b.d; month = b.d.slice(0, 7); location.hash = 'calendar'; load(); },
  pickday(b) { day = b.d; draw(); if (innerWidth < 1000) $('#panel').scrollIntoView({behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'nearest'}); },
  month: b => { month = addMonth(S.month, +b.n); ticks = {}; return load(); },
  thismonth: () => { month = S.today.slice(0, 7); day = S.today; return load(); },
  mydays() { markMonth = S.month; forMember = null; location.hash = 'days'; },
  async yes(b, el) { const n = ask.next; el.disabled = true; try { const r = await api('POST', n.path, n.body); dlg.close(); toast(typeof n.done === 'function' ? n.done(r) : n.done); await load(true); } catch (e) { el.disabled = false; dlg.querySelector('.err').textContent = e.message; } },
  async copy(b, el) { try { await navigator.clipboard.writeText($('#copytext').textContent); el.textContent = 'Copied'; } catch { getSelection().selectAllChildren($('#copytext')); toast('Press and hold the text to copy it.'); } },

  /* schedule */
  add(b) {
    const s = shiftOf(+b.shift), runs = running(day).filter(x => x.station === s.station), g = runs.some(x => x.id === s.id) ? runs : [s];
    const on = (id, x) => S.grid.some(r => r.date === day && r.shift === x.id && r.member === id), full = id => g.every(x => on(id, x));
    const inMonth = S.grid.filter(r => r.date.startsWith(day.slice(0, 7))), count = id => daysOn(inMonth, id), max = id => S.all.submitted.find(x => x.member === id && day.startsWith(x.month))?.max;
    const said = new Map(people(S.all.avail.filter(a => a.date === day && g.some(x => x.id === a.shift))));
    const free = [...said.keys()].map(person).filter(p => onDuty(p) && !full(p.id)).sort((x, y) => said.get(y.id).size - said.get(x.id).size || count(x.id) - count(y.id));
    const rest = S.members.filter(m => onDuty(m) && !full(m.id) && !free.includes(m));
    const note = p => [what(p), partOf(day, said.get(p.id)).map(n => n + ' only').join(', '), g.filter(x => on(p.id, x)).map(x => 'already on ' + x.name).join(', '), `${plural(count(p.id), 'day')}${max(p.id) != null ? ' of ' + max(p.id) : ''} this month`].filter(Boolean).join(' · ');
    open(`Assign someone`, `<p class="soft">${longDay(day)}, ${esc(s.station)}</p>
      ${g.length > 1 ? `<fieldset style="margin-top:12px"><legend>Blocks</legend>${g.map(x => `<label class="check"><input type="checkbox" name="blk" id="blk${x.id}" value="${x.id}"${!b.only || x.id === s.id ? ' checked' : ''}>${esc(x.name)}, ${hours(x)}</label>`).join('')}</fieldset>` : `<input type="checkbox" name="blk" value="${s.id}" checked hidden>`}<p class="err" role="alert"></p>
      <h3 style="margin-top:14px">Offered to work</h3><div class="pick">${free.map(p => `<button data-do="put" data-id="${p.id}">${esc(p.name)}<span>${esc(note(p))}</span></button>`).join('') || '<p class="soft">No one else marked this day.</p>'}</div>
      <h3 style="margin-top:20px">Anyone else</h3><form data-form="put" class="form" style="margin-top:8px"><label>Person<select id="pw" name="member" required><option value="">Choose…</option>${rest.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label><div class="row"><button class="main">Assign</button><button type="button" data-do="close">Cancel</button></div></form>`);
  },
  async put(b) { await putOn(+b.id); },
  extra() { open('Add another shift', `<p style="margin-bottom:12px">These shifts don't normally run on this day.</p><div class="pick">${S.shifts.filter(s => s.active && !s.days.includes(wday(day))).map(s => `<button data-do="add" data-shift="${s.id}">${esc(label(s))}<span>${hours(s)}</span></button>`).join('')}<button data-do="close">Cancel</button></div>`); },
  edit(b) {
    const r = S.grid.find(r => r.id === +b.id), s = shiftOf(r.shift), twin = S.grid.filter(x => x.id !== r.id && x.date === r.date && x.member === r.member && shiftOf(x.shift).station === s.station);
    open(esc(label(s)), `<p class="soft" style="margin-bottom:14px">${longDay(r.date)}</p><form data-form="edit" class="form"><input type="hidden" name="id" value="${r.id}"><label>Person<select id="ew" name="member">${S.members.filter(m => onDuty(m) || m.id === r.member).map(m => `<option value="${m.id}"${m.id === r.member ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      <div class="two"><label>From<input id="es" type="time" name="start" required value="${r.start}"></label><label>To<input id="ee" type="time" name="end" required value="${r.end}"></label></div><label>Note everyone can see<input id="en" name="note" maxlength="200" value="${esc(r.note)}"></label>${twin.length ? `<label class="check"><input id="ealso" type="checkbox" name="also" value="${twin.map(x => x.id)}">Also change or delete ${esc(person(r.member).name.split(' ')[0])} on ${esc(list(twin.map(x => shiftOf(x.shift).name)))}</label>` : ''}${foot('Save', `<button type="button" class="warn" data-do="remove" data-id="${r.id}">Delete</button>`)}</form>`);
  },
  remove(b) { const r = S.grid.find(r => r.id === +b.id), also = $('#ealso')?.checked ? $('#ealso').value.split(',').map(Number) : []; ask('Delete this entry?', `${esc(person(r.member).name)} comes off ${esc([r, ...S.grid.filter(x => also.includes(x.id))].map(x => label(shiftOf(x.shift))).join(' and '))} on ${longDay(r.date)}. The history keeps a record.`, 'Delete entry', 'assign/delete', {id: r.id, also}, 'Entry deleted', true); },
  pickup(b) { const g = b.ids.split(',').map(x => shiftOf(+x)); ask('Take this shift?', `You'll be on ${longDay(day)}: ${g.map(x => `${esc(label(x))}, ${hours(x)}`).join('; ')}.`, 'Take shift', 'assign', {date: day, shifts: g.map(x => x.id)}, "You're on the schedule"); },
  trade(b) {
    const rows = b.ids.split(',').map(x => S.mine.find(r => r.id === +x)), chief = S.chief && S.chief !== S.me.id && person(S.chief);
    open('Find cover', `<p style="margin-bottom:14px">${longDay(rows[0].date)}. It stays yours until someone offers to cover it${chief ? ' and the chief approves' : ''}.</p><form data-form="trade" class="form">${rows.length > 1 ? `<fieldset><legend>Blocks</legend>${rows.map(r => `<label class="check"><input type="checkbox" name="part" id="tp${r.id}" value="${r.id}" checked>${esc(shiftOf(r.shift).name)}, ${hours(r)}</label>`).join('')}</fieldset>` : `<input type="checkbox" name="part" value="${rows[0].id}" checked hidden>`}<label>Ask<select id="tw" name="to"><option value="">Anyone on the roster</option>${S.members.filter(m => onDuty(m) && m.id !== S.me.id).map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label><label>Note<input id="tn" name="note" maxlength="200" placeholder="Optional"></label><p class="soft">They'll see it here when they open the calendar. This request doesn't text them.</p>${foot('Ask')}</form>`);
  },
  take(b) { const t = S.trades.find(t => t.id === +b.id), wait = S.chief && ![S.me.id, t.member].includes(S.chief); open('Cover this shift?', `<p style="margin-bottom:16px">You'd cover ${swapText(t)}, for ${esc(person(t.member).name)}.${wait ? ' The chief has to approve it first.' : ''}</p><p class="err" role="alert"></p><div class="row"><button class="main" data-do="cover" data-id="${t.id}">${wait ? 'Offer to cover' : 'Take shift'}</button><button data-do="close">Cancel</button></div>`); },
  async cover(b) { const r = await send('trade/accept', {id: +b.id}); if (r) afterTexts(r, r.pending ? 'Now ask the chief.' : "You're on the schedule."); },
  decline: b => send('trade/cancel', {id: +b.id}, 'Turned down'),
  untrade: b => send('trade/cancel', {id: +b.id}, 'Withdrawn'),
  post() { const n = Object.keys(S.gaps).filter(k => k.startsWith(S.month)).length; ask(`Post ${monthName(S.month)}?`, `Everyone on the roster will see it, and submitting days for the month closes.${n ? ` ${plural(n, 'block')} still ${n === 1 ? 'needs' : 'need'} people, and members can take them${S.cfg.self_serve ? '' : ' only through you'}.` : ''}`, 'Post schedule', 'month/post', {month: S.month}, 'Schedule posted'); },
  unpost() { ask('Take back to draft?', `Members won't see ${monthName(S.month)} until you post it again.${S.month === S.today.slice(0, 7) ? ' <b>That includes who is on duty right now.</b>' : ''}`, 'Take back', 'month/unpost', {month: S.month}, 'Back to a draft', true); },
  fill() { ask('Assign every suggestion?', `This assigns every suggested crew for ${monthName(S.month)} at once, ignoring any ticks you changed by hand. Each day gets an officer first if one offered. It spreads days evenly, keeps to each person's limit and never moves anyone already on the schedule.${S.posted.includes(S.month) ? ' <b>This month is posted, so members see it right away.</b>' : ''}`, 'Assign them all', 'month/fill', {month: S.month}, r => (ticks = {}, r.added) ? `Filled ${plural(r.added, 'block')}` : 'No one who submitted days fits the open spots'); },
  who() {
    const sub = S.all.submitted.filter(x => onDuty(person(x.member))), not = S.members.filter(m => onDuty(m) && !sub.some(x => x.member === m.id)), due = addMonth(S.month, -1) + '-' + String(S.cfg.due_day).padStart(2, '0');
    open(`${monthName(S.month)} submissions`, `<ul class="lines">${sub.map(x => { const n = daysOn(S.all.avail.filter(a => a.date.startsWith(S.month)), x.member); return `<li><div><b>${esc(person(x.member).name)}</b><br><span class="soft">${plural(n, 'day')}${x.max != null ? `, at most ${plural(x.max, 'day')}` : ''}${x.note ? `. "${esc(x.note)}"` : ''}</span></div></li>`; }).join('')}</ul>
      ${not.length ? `<h3 style="margin:18px 0 8px">Not in yet (${not.length})</h3><p style="margin-bottom:14px">${not.map(m => esc(m.name) + (m.phone ? ' <span class="soft">' + esc(m.phone) + '</span>' : '')).join('<br>')}</p>${canCopy('Copy reminder', `Reminder: please submit the days you can work in ${monthName(S.month)} by ${shortDay(due)}. ${window.DUTY_API ? '' : home() + '#days'}`.trim())}` : '<div class="row"><button data-do="close">Done</button></div>'}`);
  },
  event(b) {
    const e = S.events.find(e => e.id === +b.id) || {date: day, start: '', end: '', title: '', place: '', note: ''};
    open(e.id ? 'Edit event' : 'Add event', `<form data-form="event" class="form">${e.id ? `<input type="hidden" name="id" value="${e.id}">` : ''}<label>Title<input id="vt" name="title" maxlength="80" required value="${esc(e.title)}" placeholder="Training night"></label><label>Date<input id="vd" type="date" name="date" required value="${e.date}"></label><div class="two"><label>From<input id="vs" type="time" name="start" value="${e.start}"></label><label>To<input id="ve" type="time" name="end" value="${e.end}"></label></div><label>Place<input id="vp" name="place" maxlength="80" value="${esc(e.place)}"></label><label>Note<input id="vn" name="note" maxlength="300" value="${esc(e.note)}"></label>${foot('Save', e.id ? `<button type="button" class="warn" data-do="event-delete" data-id="${e.id}">Delete</button>` : '')}</form>`);
  },
  'event-delete'(b) { ask('Delete this event?', esc(S.events.find(e => e.id === +b.id).title), 'Delete event', 'event/delete', {id: +b.id}, 'Event deleted', true); },

  /* my days */
  mark(b) { const k = marks(b.d), all = k.every(x => draft.days.has(x)); k.forEach(x => all ? draft.days.delete(x) : draft.days.add(x)); keepDraft(); draw(); },
  'mark-many'(b) {
    for (let d = markMonth + '-01'; d.startsWith(markMonth); d = plus(d, 1)) {
      if (d < S.today) continue;
      if (b.k === 'none') marks(d).forEach(k => draft.days.delete(k)); else if ([0, 6].includes(wday(d)) === (b.k === 'weekends')) marks(d).forEach(k => draft.days.add(k));
    }
    keepDraft(); draw();
  },
  pay() { payForm(); },
  'pay-open'(b) { saveFile(payFile(b.m)); },
  'pay-ask'(b) { ask('Delete this time card?', `The ${monthName(b.m)} file comes off this page. You can make it again.`, 'Delete', 'payroll/delete', {month: b.m}, 'Deleted', true); },
  // A mailto link can't carry an attachment. A phone's share sheet can: it hands the file to the email app they pick.
  'pay-send'(b) {
    const file = payFile(b.m), title = `Time card, ${monthName(b.m)}`;
    if (window.DUTY_API) return open('Send Email', `<p style="margin-bottom:16px">In the tryout nothing is sent. The real calendar hands <b>${esc(file.name)}</b> to your email app as an attachment.</p><div class="row"><button data-do="close">Done</button></div>`);
    if (navigator.canShare?.({files: [file]})) return void navigator.share({files: [file], title}).catch(e => { if (e.name !== 'AbortError') byHand(file, title); });
    byHand(file, title);
  },
  cert(b) { only = only === b.k ? '' : b.k; $('.certs').innerHTML = certButtons(); $('#plist').innerHTML = peopleRows(); $('#cert-' + b.k).focus({preventScroll: true}); },
  'mark-mode'(b) { markMode = b.k; draw(); },
  async 'mark-month'(b) { markMonth = addMonth(markMonth, +b.n); draft = null; if (forMember) { month = markMonth; await load(); } else draw(); },
  async submit(b, el) {
    el.disabled = true; const {key} = draft, [who, m] = key.split('|');
    try { await api('POST', 'avail', {member: +who, month: m, days: [...draft.days].map(k => { const [d, s] = k.split('|'); return [d, +s]; }), max: draft.max, note: draft.note}); store.set('draft.' + key, null); draft = null; toast(`${monthName(m).split(' ')[0]} days submitted`); await load(true); }
    catch (e) { el.disabled = false; toast(e.message); }
  },

  /* roster */
  member(b) {
    const m = person(+b.id), old = !!m.id;
    open(old ? esc(m.name) : 'Add person', `<form data-form="member" class="form">${old ? `<input type="hidden" name="id" value="${m.id}">` : ''}<label>Name<input id="pn" name="name" maxlength="60" required value="${old ? esc(m.name) : ''}" autocomplete="off"></label><div class="two"><label>Call number<input id="pc" name="call" maxlength="12" value="${esc(m.call)}" autocomplete="off"></label><label>Section<select id="pg" name="section">${options(S.groups, m.section)}</select></label></div><label>Position<input id="po" name="position" maxlength="80" value="${esc(m.position)}" autocomplete="off"></label><label>Phone<input id="pp" type="tel" name="phone" maxlength="30" value="${esc(m.phone)}" autocomplete="off"></label><label>Email<input id="pe" type="email" name="email" maxlength="80" value="${esc(m.email)}" autocomplete="off"></label><label>Home station${stationPick(m.station || '')}</label><fieldset><legend>Roles</legend>${qualPick(m.quals)}</fieldset>
      ${old ? `<label>Sign-in name<input id="pl" name="login" maxlength="40" required value="${esc(m.login)}" autocapitalize="none" autocomplete="off"></label>` : ''}<label class="check"><input id="pd" type="checkbox" name="duty"${!old || m.duty ? ' checked' : ''}>Works duty shifts</label><label class="check"><input id="pa" type="checkbox" name="admin"${m.admin ? ' checked' : ''}>Administrator: can edit and delete anything, any day</label>${foot(old ? 'Save' : 'Add and get their link')}
      ${old ? `<div class="row">${m.active ? `<button type="button" data-do="invite" data-id="${m.id}">New sign-in link</button><button type="button" class="warn" data-do="off" data-id="${m.id}">Take off roster</button>` : `<button type="button" data-do="back" data-id="${m.id}">Put back on roster</button>`}</div>` : ''}</form>`);
  },
  async invite(b) { try { const r = await api('POST', 'member/invite', {id: +b.id}); inviteDialog(person(+b.id), r); load(true); } catch (e) { dlg.querySelector('.err').textContent = e.message; } },
  off(b) { const m = person(+b.id); ask(`Take ${esc(m.name)} off the roster?`, 'They lose access right away, and their shifts from today on become open. Past shifts stay in the record.', 'Take off roster', 'member/active', {id: m.id, active: false}, r => r.cleared ? `${plural(r.cleared, 'shift')} now open` : 'Off the roster', true); },
  back: b => send('member/active', {id: +b.id, active: true}, 'Back on the roster'),
  shift(b) {
    const s = shiftOf(+b.id) || {name: '', station: S.cfg.stations[0], start: '09:00', end: '15:00', need: 2, days: [0, 1, 2, 3, 4, 5, 6], quals: []};
    open(s.id ? 'Edit shift' : 'Add shift', `<form data-form="shift" class="form">${s.id ? `<input type="hidden" name="id" value="${s.id}">` : ''}<label>Name<input id="hn" name="name" maxlength="40" required value="${esc(s.name)}" placeholder="Night on-call"></label><label>Station${stationPick(s.station)}</label><div class="two"><label>From<input id="hs" type="time" name="start" required value="${s.start}"></label><label>To<input id="he" type="time" name="end" required value="${s.end}"></label></div><p class="soft">A shift can run past midnight. The same time twice means 24 hours.</p><label>People needed<input id="hc" type="number" name="need" min="1" max="30" required value="${s.need}"></label>
      <fieldset><legend>Runs on</legend><div class="checks" style="grid-template-columns:repeat(auto-fill,minmax(76px,1fr))">${'Sun Mon Tue Wed Thu Fri Sat'.split(' ').map((d, i) => `<label class="check"><input type="checkbox" id="hd${i}" name="days" value="${i}"${s.days.includes(i) ? ' checked' : ''}>${d}</label>`).join('')}</div></fieldset>
      <fieldset><legend>Must include at least one</legend>${qualPick(s.quals)}</fieldset>${foot('Save', s.id ? `<button type="button" class="warn" data-do="shift-delete" data-id="${s.id}">Stop using</button>` : '')}</form>`);
  },
  'shift-delete'(b) { ask('Stop using this shift?', `${esc(label(shiftOf(+b.id)))} leaves the calendar from today on. Past entries stay.`, 'Stop using', 'shift/delete', {id: +b.id}, 'Shift removed', true); },
  async log() { open('History', '<p>Loading…</p>'); try { const r = await api('GET', 'log'); open('History', `<ul class="lines">${r.map(x => `<li><div>${esc(x.text)}<br><span class="soft small">${esc(x.actor || 'Server')}, ${shortDay(x.at.slice(0, 10))}, ${t12(x.at.slice(11, 16))}</span></div></li>`).join('') || '<li>Nothing yet.</li>'}</ul><button data-do="close">Done</button>`); } catch (e) { open('History', `<p>${esc(e.message)}</p>`); } },

  guidetop() { scrollTo({top: 0, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth'}); },
  guidejump(b) { $('#g-admin-' + b.i).scrollIntoView({behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth'}); },
  async texts() { try { const r = await api('GET', 'texts'); open('Recent texts', `<p class="soft">Sent means the texting service accepted it. It can't confirm the phone received it.</p><ul class="lines">${r.map(x => `<li><div>To ${esc(x.name)}, ${shortDay(x.at.slice(0, 10))}, ${t12(x.at.slice(11, 16))}: <b>${esc(x.status)}</b><br><span class="soft small">${esc(x.body)}</span></div>${x.status.startsWith('failed') ? smsBtn(person(x.member), x.body, 'Text it yourself') : ''}</li>`).join('') || '<li>None yet.</li>'}</ul><button data-do="close">Done</button>`); } catch (e) { toast(e.message); } },

  account() {
    open(esc(S.me.name), `<p class="soft" style="margin-bottom:14px">Sign-in name: ${esc(S.me.login)}</p><form data-form="me" class="form"><label>My phone, shown to everyone on the roster<input id="ap" type="tel" name="phone" maxlength="30" value="${esc(S.me.phone)}"></label><p class="err" role="alert"></p><button>Save phone</button></form>
      ${window.DUTY_API ? '' : `<h3 style="margin:22px 0 8px">My phone's calendar</h3><p style="margin-bottom:10px">Shifts and events can show in the calendar app you already use.</p><button data-do="ical">${S.me.calendar ? 'Change or add again' : 'Set up'}</button>
      <div class="row" style="margin-top:22px;justify-content:space-between"><button data-do="signout">Sign out</button><button data-do="close">Done</button></div>`}`);
  },
  ical() {
    const link = S.me.calendar && (SERVER ? SERVER.replace(/^https?:\/\//, '') + '/' : location.host + location.pathname.replace(/[^/]*$/, '')) + 'ics/' + S.me.calendar + '.ics', show = S.me.calendarShow;   // a server without the choices sends none
    open("My phone's calendar", `<form class="form" id="icalform">${!show ? '<p>Your shifts show in your phone\'s own calendar.</p>' : `<fieldset><legend>Show these. Choose as many as you like.</legend>${ICAL.map(([k, name, words]) => `<label class="check"><input type="checkbox" name="ical" id="ical-${k}" value="${k}"${show.includes(k) ? ' checked' : ''}><span>${name}<br><span class="soft small">${words}</span></span></label>`).join('')}</fieldset>`}
      <p class="err" role="alert"></p></form>
      ${link ? `<p role="status" id="icalsaved" class="soft" style="margin-top:14px">${show ? 'Changes here save right away. ' : ''}Your phone checks for changes by itself, usually within a few hours.</p><div class="row" style="margin-top:12px"><a class="btn main" href="webcal://${esc(link)}">Add to calendar</a><button data-do="close">Done</button></div>
      <details style="margin-top:10px"><summary>Add it another way</summary><p>On an iPhone: open Settings, search for Add Subscribed Calendar, and paste this link. In Google Calendar on a computer: Other calendars, then From URL.</p><p class="copy small" id="copytext" style="margin:10px 0">https://${esc(link)}</p><div class="row"><button data-do="copy">Copy link</button><button data-do="calendar">Make a new link</button></div><p class="soft small" style="margin-top:8px">Keep the link private: anyone who has it can see what you chose. A new link turns off the old one.</p></details>`
      : `<div class="row" style="margin-top:14px"><button class="main" data-do="icalstart">Get my link</button><button data-do="close">Cancel</button></div>`}`);
  },
  icalstart() { return S.me.calendarShow ? saveIcal() : act.calendar(); },
  async calendar() { try { S.me.calendar = (await api('POST', 'calendar/link')).calendar; act.ical(); } catch (e) { toast(e.message); } },
  async signout() { try { await api('POST', 'logout'); } catch (e) { return toast(e.message); } dlg.close(); for (const k of Object.keys(localStorage)) if (k.startsWith('duty.')) localStorage.removeItem(k); S = null; pay = null; draft = null; month = day = forMember = markMonth = null; cc.reset(); asMember = false; history.replaceState(null, '', location.pathname); signIn(); },
};

// What the link to someone's own calendar app can show. Saved on the server, so the link never changes.
const ICAL = [['every', 'Every shift', 'One entry a day with the whole crew'], ['mine', 'My shifts', 'Only the blocks you work'], ['events', 'Events', 'Training, meetings and other events']];
let icalTurn = 0;
async function saveIcal() {
  const show = [...dlg.querySelectorAll('[name=ical]:checked')].map(x => x.value), err = dlg.querySelector('.err'), had = S.me.calendar, turn = ++icalTurn;
  err.textContent = show.length ? '' : 'Choose at least one.'; if (!show.length) return;
  try { const r = await api('POST', 'calendar/show', {show}); if (turn !== icalTurn) return; S.me.calendar = r.calendar; S.me.calendarShow = r.show; if (!had) act.ical(); else if ($('#icalsaved')) $('#icalsaved').textContent = 'Saved. Your phone picks it up by itself, usually within a few hours.'; }
  catch (e) { if (err.isConnected) err.textContent = e.message + ' Your choice was not saved.'; }
}
const putOn = id => send('assign', {date: day, member: id, shifts: [...dlg.querySelectorAll('[name=blk]:checked')].map(x => +x.value)}, `${person(id).name} is on the schedule`);
async function send(path, body, done) {
  if (busy) return; busy = true;
  try { const r = await api('POST', path, body); if (dlg.open) dlg.close(); if (done) toast(done); await load(true); return r; }
  catch (e) { const err = dlg.open && dlg.querySelector('.err'); if (err) { err.textContent = e.message; err.scrollIntoView({block: 'nearest'}); } else toast(e.message); }
  finally { busy = false; }
}

function byHand(file, title) {
  saveFile(file);
  open('Attach the file', `<p style="margin-bottom:16px">This device can't put the file into an email by itself. <b>${esc(file.name)}</b> is downloading now. Open the email, then attach it from your downloads.</p><div class="row"><a class="btn main" href="mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(`The ${title.replace('Time card, ', '')} time card is attached.`)}">Open email</a><button data-do="close">Close</button></div>`);
}
const forms = {
  async pay(f, el) {
    const d = new FormData(el), all = k => d.getAll(k), pick = p => Object.fromEntries([...d].filter(([k]) => k.startsWith(p)).map(([k, v]) => [k.slice(p.length), v]));
    await send('payroll', {month: payMonth, volunteer_rate: f.volunteer_rate, staff_rates: pick('rate-'), staff_shifts: pick('shifts-'), salaried: all('salaried'),
      fuels: all('fname').map((name, i) => ({name, call: all('fcall')[i], hours: all('fhours')[i], rate: all('frate')[i]}))}, 'Time card ready');
  },
  async login(f) { await api('POST', 'login', f); history.replaceState(null, '', location.pathname + (VIEWS[location.hash.slice(1)] ? location.hash : '')); await load(); },
  async join(f) { await api('POST', 'join', f); history.replaceState(null, '', location.pathname + (fresh ? '#guide' : '')); await load(); scrollTo(0, 0); },
  async look(f) {
    const rows = await api('GET', 'duty', {date: f.date, time: f.time}), old = [...new Set(rows.map(r => r.date.slice(0, 7)))].filter(m => m < S.today.slice(0, 7));
    let all = S.ahead; for (const m of old) all = all.concat((await api('GET', 'state', {month: m})).grid.filter(r => r.date.startsWith(m)));
    looked = {...f, rows, all}; draw();
  },
  put: f => putOn(+f.member),
  read(f) { const p = readPaste(f.text); if (!p.month) throw new Error('Start with the month and year on a line of its own, such as January 2027.'); if (!p.days.length && !p.events.length) throw new Error('No days were found under the month.'); paste = p; checkPaste(); },
  paste: f => savePaste(f),
  edit: f => send('assign/edit', {...f, id: +f.id, member: +f.member, also: f.also ? f.also.split(',').map(Number) : []}, 'Entry saved'),
  trade: f => send('trade', {assignments: [...dlg.querySelectorAll('[name=part]:checked')].map(x => +x.value), to: +f.to || null, note: f.note}, 'Asked. The shift is yours for now.'),
  event: f => { day = f.date; return send('event', {...f, id: +f.id || undefined}, 'Event saved'); },
  async member(f, el) { const r = await send('member', {...f, id: +f.id || undefined, quals: new FormData(el).getAll('quals'), admin: !!f.admin, duty: !!f.duty}, f.id ? 'Saved' : ''); if (r?.code) inviteDialog(f, r); },
  shift: (f, el) => send('shift', {...f, id: +f.id || undefined, quals: new FormData(el).getAll('quals'), days: new FormData(el).getAll('days').map(Number)}, 'Shift saved'),
  me: f => send('me', f, 'Phone saved'),
  async settings({district, ...f}) { await api('POST', 'settings', {...f, name: heading(district), self_serve: !!f.self_serve, chief: +f.chief || null, stations: f.stations.split('\n'), quals: f.quals.split('\n')}); dirty = false; toast('Settings saved'); await load(true); },
};

document.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (b && !b.disabled) { const r = act[b.dataset.do]?.(b.dataset, b); r?.catch?.(x => toast(x.message)); } });
document.addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target, go = f.querySelector('button:not([type=button])');
  go.disabled = true; try { await forms[f.dataset.form](Object.fromEntries(new FormData(f)), f); } catch (x) { const err = f.querySelector('.err'); if (err) err.textContent = x.message; else toast(x.message); } finally { go.disabled = false; }
});
// The message to the chief is rewritten as they type, so both links always hold what's on the screen.
document.addEventListener('input', e => { const t = e.target; if (!t.closest('[data-form=chief]')) return; note[t.name] = t.value; if (t.name === 'kind') { chiefForm(); if (note.kind === 'meeting' && !note.free) loadFree(); } const a = $('#chieftext'), b = $('#chiefmail'); if (a) a.href = smsLink(person(S.chief), chiefEmail().body); if (b) b.href = chiefLink(); });
let dirty = false;                 // someone is typing in a form on the page itself
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'paymonth') { payMonth = t.value; $('#pay').outerHTML = paySection(); }
  if (t.id === 'find') { find = t.value; $('#plist').innerHTML = peopleRows(); }
  else if (t.id === 'mmax' || t.id === 'mnote') { draft[t.id === 'mmax' ? 'max' : 'note'] = t.value; keepDraft(); $('#mstat').textContent = 'Not submitted yet.'; }
  else if (t.closest('#view form')) dirty = true;
});
document.addEventListener('input', e => { if (e.target.id === 'sname') $('#sheading').textContent = heading(e.target.value); });
document.addEventListener('change', async e => { if (e.target.name === 'ical' && S.me.calendar) return saveIcal(); if (e.target.id === 'needonly') { needOnly = e.target.checked; draw(); } if (e.target.id === 'forwho') { forMember = +e.target.value === S.me.id ? null : +e.target.value; draft = null; month = markMonth; await load(); } });
addEventListener('hashchange', async () => { if (location.hash.startsWith('#join-')) return signIn(); if (!view().startsWith('guide')) fresh = ''; readLink(); if (!S) return; if (decision || ['build', 'chief', 'manage'].includes(view())) { await load(true); return toTop(); } dirty = false; if (view() !== 'days' && forMember) { forMember = null; draft = null; } draw(); toTop(); });
const refresh = () => { if (S && !document.hidden && !dlg.open && !dirty && !document.activeElement?.matches('input,textarea,select')) load(true); };
setInterval(refresh, 45000); document.addEventListener('visibilitychange', refresh); addEventListener('online', refresh);

window.Duty = {asMember(v) { asMember = v; }, reset() { S = null; draft = null; month = day = looked = forMember = markMonth = markMode = null; ticks = {}; dirty = false; cc.reset(); if (dlg.open) dlg.close(); return load(); }};
cc = window.ChiefCal({api, esc, store, D, iso, plus, t12, mins, fmt, longDay, shortDay, list, plural, open, foot, toast, send, dlg, state: () => S, draw, isAid, isPosted, shiftWords, person});
Object.assign(act, cc.act); Object.assign(forms, cc.forms);
if (!window.DUTY_API) {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (FAR && !SERVER) {
    $('#top').innerHTML = '<div class="in"><b>Duty calendar</b></div>';
    $('#view').innerHTML = '<div class="wait"><p><b>The duty calendar isn\'t connected yet.</b></p><p>Check back soon.</p></div>';
  } else readLink(), location.hash.startsWith('#join-') ? signIn() : load();
}
}
