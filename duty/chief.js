'use strict';
/* The Chief Calendar: a small day, week and month calendar, separate from duty shifts.
   app.js passes in the helpers it shares, and puts these actions and forms with its own. */
window.ChiefCal = ({api, esc, store, D, iso, plus, t12, mins, fmt, longDay, shortDay, list, plural, open, foot, toast, send, dlg, state, draw, isAid, isPosted, shiftWords, person}) => {
  const HOUR = 48, DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], NTH = ['first', 'second', 'third', 'fourth', 'fifth'];
  const phone = () => innerWidth < 760;
  let mode = null, at = null, rows = [], got = null, asked = 0, problem = '', mini = null, editing = null;
  const today = () => state().today, admin = () => !!state().me.admin;
  const sunday = d => plus(d, -D(d).getDay());
  const monthOf = d => d.slice(0, 8) + '01';
  const monthGrid = d => { const f = sunday(monthOf(d)), n = Math.ceil((D(monthOf(d)).getDay() + new Date(+d.slice(0, 4), +d.slice(5, 7), 0).getDate()) / 7) * 7; return Array.from({length: n}, (_, i) => plus(f, i)); };
  const shown = () => mode === 'day' ? [at] : mode === 'week' ? Array.from({length: 7}, (_, i) => plus(sunday(at), i)) : monthGrid(at);
  const ready = () => { at ||= today(); mode ||= store.get('cc.mode') || (phone() ? 'month' : 'week'); };
  const lastOf = e => plus(e.date, e.days - 1);
  const on = d => rows.filter(e => e.date <= d && lastOf(e) >= d);
  /* The chief's duty status, read from the duty calendar each time this is drawn, so it is never saved here and can't go stale.
     Others on the duty calendar that day but not the chief means Off. Nobody at all, or a month not posted, means no label. */
  let past = [];                     // duty rows for months before this one, which the page doesn't normally hold
  const STATUS = {on: 'On duty', aid: 'AID', off: 'Off'};
  const crewOf = d => (d.slice(0, 7) < today().slice(0, 7) ? past : state().ahead).filter(r => r.date === d);
  const shiftsOf = d => crewOf(d).filter(r => r.member === state().chief);
  const status = d => { if (!state().chief || !crewOf(d).length) return ''; const g = shiftsOf(d); return !g.length ? 'off' : g.some(isAid) ? 'aid' : 'on'; };
  const statusChip = d => { const s = status(d); return s ? `<button class="ev solid st ${s}" data-do="cc-status" data-d="${d}" aria-label="${longDay(d)}, chief: ${STATUS[s]}"><span>${STATUS[s]}</span></button>` : ''; };
  async function fetchPast(from, to) {
    const months = []; for (let m = from.slice(0, 7); m <= to.slice(0, 7) && m < today().slice(0, 7); m = plus(m + '-28', 7).slice(0, 7)) if (isPosted(m)) months.push(m);
    return (await Promise.all(months.map(m => api('GET', 'state', {month: m}).then(s => s.grid.filter(r => r.date.startsWith(m)))))).flat();
  }
  const LOCK = '<svg class="lock" viewBox="0 0 12 14" width="10" height="12" role="img" aria-label="Private"><path d="M3 6V4a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="1" y="6" width="10" height="7" rx="1.5" fill="currentColor"/></svg>';
  const kind = e => e.private ? (e.title === 'Busy' && !admin() ? ' busy' : ' priv') : '';
  const when = e => e.all_day ? 'All day' : `${t12(e.start)} to ${t12(e.end)}`;
  const nth = d => Math.ceil(+d.slice(8) / 7), isLast = d => plus(d, 7).slice(0, 7) !== d.slice(0, 7);

  async function fetchRows() {
    ready();
    const d = shown(), want = {from: d[0], to: d.at(-1)}, mine = ++asked;
    try {
      const [r, p] = await Promise.all([api('GET', 'chief', want), fetchPast(want.from, want.to).catch(() => [])]);
      if (mine !== asked) return;
      rows = r; past = p; got = want; problem = ''; store.set('cc.copy', {...want, rows});
    } catch (e) {
      if (mine !== asked) return;
      const c = store.get('cc.copy'), fits = c && c.from <= want.from && c.to >= want.to;
      rows = fits ? c.rows : []; got = want;
      problem = fits ? 'No connection. These are the entries saved on this phone.' : e.message;
    }
  }

  /* ---- drawing */
  const chip = (e, d) => { const first = e.date === d || D(d).getDay() === 0 || mode === 'day', solid = e.all_day;
    return `<button class="ev${solid ? ' solid' : ''}${kind(e)}${e.date < d ? ' from' : ''}${lastOf(e) > d ? ' to' : ''}" data-do="cc-open" data-id="${e.id}" data-d="${e.date}" aria-label="${esc(`${e.title}, ${longDay(e.date)}, ${when(e)}${e.private ? ', private' : ''}`)}">${solid ? '' : `<time>${t12(e.start).replace(' ', '').toLowerCase()}</time>`}${e.private && !kind(e).includes('busy') ? LOCK : ''}<span>${solid && !first ? '&nbsp;' : esc(e.title)}</span></button>`; };

  function heading() {
    const d = shown(), o = {month: 'short', day: 'numeric'};
    return mode === 'day' ? fmt(at, {weekday: phone() ? 'short' : 'long', month: phone() ? 'short' : 'long', day: 'numeric', year: 'numeric'}) : mode === 'month' ? fmt(monthOf(at), {month: 'long', year: 'numeric'})
      : `${fmt(d[0], o)} to ${fmt(d[6], d[0].slice(0, 7) === d[6].slice(0, 7) ? {day: 'numeric'} : o)}, ${d[6].slice(0, 4)}`;
  }

  function miniMonth() {
    const m = mini || at;
    return `<div class="mini"><div class="mt"><b>${fmt(monthOf(m), {month: 'long', year: 'numeric'})}</b><button data-do="cc-mini" data-n="-1" aria-label="Previous month">‹</button><button data-do="cc-mini" data-n="1" aria-label="Next month">›</button></div>
      <div class="mg">${DAYS.map(x => `<span>${x[0]}</span>`).join('')}${monthGrid(m).map(d => `<button data-do="cc-jump" data-d="${d}" class="${d === today() ? 'now ' : ''}${d === at ? 'at ' : ''}${d.slice(0, 7) === m.slice(0, 7) ? '' : 'out'}" aria-label="${longDay(d)}"${d === at ? ' aria-current="date"' : ''}>${+d.slice(8)}</button>`).join('')}</div></div>`;
  }

  function monthView() {
    const room = phone() ? 3 : 4;
    return `<div class="cm"><div class="cw">${DAYS.map(x => `<span>${x}</span>`).join('')}</div><div class="cg">${shown().map(d => { const e = on(d), fits = e.length > room ? room - 1 : room;
      return `<div class="cd${d.slice(0, 7) === at.slice(0, 7) ? '' : ' out'}${d === at ? ' at' : ''}" data-do="cc-cell" data-d="${d}"><button class="n${d === today() ? ' now' : ''}" data-do="cc-num" data-d="${d}" aria-label="${longDay(d)}, ${status(d) ? 'chief ' + STATUS[status(d)] + ', ' : ''}${plural(e.length, 'entry', 'entries')}">${+d.slice(8)}</button>${statusChip(d)}${e.slice(0, fits).map(x => chip(x, d)).join('')}${e.length > fits ? `<button class="more" data-do="cc-num" data-d="${d}">+${e.length - fits}<i> more</i></button>` : ''}</div>`; }).join('')}</div></div>
      ${phone() ? `<section class="agenda" id="ccagenda"><h2>${longDay(at)}</h2>${agenda(at)}</section>` : ''}`;
  }
  const agenda = d => (status(d) ? `<button class="ag st ${status(d)}" data-do="cc-status" data-d="${d}"><i></i><span><b>${STATUS[status(d)]}</b></span></button>` : '') + (on(d).map(e => `<button class="ag${kind(e)}" data-do="cc-open" data-id="${e.id}" data-d="${e.date}"><i></i><span><b>${esc(e.title)}</b> ${e.private && !kind(e).includes('busy') ? LOCK : ''}<br>${when(e)}${e.place ? ', ' + esc(e.place) : ''}</span></button>`).join('') || `<p class="soft"${status(d) ? ' style="padding-top:12px"' : ''}>${status(d) ? 'No other entries.' : 'Nothing on this day.'}</p>`);

  /* Entries that overlap sit side by side, sharing the width of their group. */
  function lanes(list) {
    const out = []; let group = [], end = -1;
    const close = () => { const n = Math.max(0, ...group.map(g => g.lane + 1)); group.forEach(g => g.of = n); out.push(...group); group = []; };
    for (const e of list) {
      const a = mins(e.start), b = Math.max(mins(e.end), a + 28);
      if (a >= end) { close(); end = -1; }
      let lane = 0; while (group.some(g => g.lane === lane && g.b > a)) lane++;
      group.push({e, a, b, lane}); end = Math.max(end, b);
    }
    close(); return out;
  }
  function timeView() {
    const days = shown(), now = mins(state().now.slice(11));
    return `<div class="tg" id="ccgrid" tabindex="0" aria-label="Hours of the day"><div class="ti" style="--n:${days.length}">
      <div class="th"><span class="gut"></span>${days.map(d => `<div><button class="hd${d === today() ? ' now' : ''}" data-do="cc-jump" data-m="day" data-d="${d}" aria-label="${longDay(d)}"><small>${fmt(d, {weekday: 'short'})}</small><b>${+d.slice(8)}</b></button>${statusChip(d)}${on(d).filter(e => e.all_day).map(e => chip(e, d)).join('')}</div>`).join('')}</div>
      <div class="tb"><div class="gut">${Array.from({length: 23}, (_, i) => `<span style="top:${(i + 1) * HOUR}px">${t12(String(i + 1).padStart(2, '0') + ':00')}</span>`).join('')}</div>
        ${days.map(d => `<div class="tc${admin() ? ' can' : ''}" data-day="${d}">${d === today() ? `<div class="line" style="top:${now / 60 * HOUR}px"></div>` : ''}${lanes(on(d).filter(e => !e.all_day)).map(({e, a, b, lane, of}) => `<button class="tev${kind(e)}${b - a < 45 ? ' short' : ''}" data-do="cc-open" data-id="${e.id}" data-d="${e.date}" style="top:${a / 60 * HOUR}px;height:${(b - a) / 60 * HOUR - 2}px;left:${lane / of * 100}%;width:calc(${100 / of}% - 3px)"><b>${e.private && !kind(e).includes('busy') ? LOCK + ' ' : ''}${esc(e.title)}</b><span>${when(e)}${e.place ? ', ' + esc(e.place) : ''}</span></button>`).join('')}</div>`).join('')}</div></div></div>`;
  }

  let kept = null;                   // where the hours were scrolled to, so a refresh doesn't move them
  const place = () => mode + sunday(at) + (mode === 'day' ? at : '');
  function view() {
    ready();
    const g = document.getElementById('ccgrid');
    if (g && kept) Object.assign(kept, {top: g.scrollTop, left: g.scrollLeft});
    const make = admin() ? '<button class="ccnew" data-do="cc-new"><span aria-hidden="true">+</span><em>New entry</em></button>' : '';
    return `<div class="cc"><aside>${make}${miniMonth()}</aside><section class="ccmain">
      <div class="ccbar"><h1>Chief Calendar</h1><div class="seg" role="group" aria-label="View">${['day', 'week', 'month'].map(m => `<button data-do="cc-mode" data-m="${m}" aria-pressed="${m === mode}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div></div>
      <div class="ccbar"><button data-do="cc-today">Today</button><button class="arr" data-do="cc-go" data-n="-1" aria-label="Previous ${mode}">‹</button><button class="arr" data-do="cc-go" data-n="1" aria-label="Next ${mode}">›</button><h2 aria-live="polite">${heading()}</h2></div>
      ${problem ? `<p class="ccerr">${esc(problem)}</p>` : ''}${mode === 'month' ? monthView() : timeView()}</section></div>`;
  }
  function after() {
    const g = document.getElementById('ccgrid'); if (!g) { kept = null; return; }
    const key = place();
    if (kept?.key !== key) {
      const i = shown().indexOf(today()), first = Math.min(...rows.filter(e => !e.all_day).map(e => mins(e.start)), 480);
      kept = {key, top: Math.max(0, first / 60 - .5) * HOUR, left: i > 0 ? i * (g.scrollWidth - 52) / 7 : 0};
    }
    g.scrollTop = kept.top; g.scrollLeft = kept.left;
  }

  /* ---- actions */
  const show = async () => { mini = null; await fetchRows(); draw(); };
  const find = b => rows.find(e => e.id === +b.id && e.date === b.d);
  const says = e => { const r = e.repeat; if (!r) return ''; const n = r.every, u = {day: 'day', week: 'week', month: 'month', year: 'year'}[r.freq];
    return `Every ${n === 1 ? u : `${n} ${u}s`}${r.freq === 'week' ? ' on ' + list(r.days.map(d => DAYS[d])) : r.freq === 'month' ? r.by === 'date' ? ` on day ${+e.date.slice(8)}` : ` on the ${r.by === 'last' ? 'last' : NTH[nth(e.date) - 1]} ${fmt(e.date, {weekday: 'long'})}` : ''}${r.until ? `, until ${fmt(r.until, {month: 'short', day: 'numeric', year: 'numeric'})}` : ''}`; };
  const act = {
    'cc-go'(b) { const n = +b.n; if (mode === 'month') { const d = D(monthOf(at)); d.setMonth(d.getMonth() + n); at = iso(d); if (at.slice(0, 7) === today().slice(0, 7)) at = today(); } else at = plus(at, mode === 'week' ? 7 * n : n); return show(); },
    'cc-today'() { at = today(); kept = null; return show(); },
    'cc-mode'(b) { mode = b.m; store.set('cc.mode', mode); return show(); },
    'cc-jump'(b) { at = b.d; if (b.m) mode = b.m; return show(); },
    'cc-mini'(b) { const d = D(monthOf(mini || at)); d.setMonth(d.getMonth() + +b.n); mini = iso(d); draw(); },
    'cc-num'(b) { if (phone()) return act['cc-cell'](b); at = b.d; mode = 'day'; return show(); },
    async 'cc-cell'(b) {
      if (!phone()) return admin() ? form({date: b.d}) : undefined;
      const same = b.d.slice(0, 7) === at.slice(0, 7); at = b.d; if (same) draw(); else await show();
    },
    'cc-new'() { const h = Math.min(22, +state().now.slice(11, 13) + 1); form({date: at, start: at === today() ? String(h).padStart(2, '0') + ':00' : '09:00'}); },
    'cc-open'(b) {
      const e = find(b); if (!e) return;
      const span = e.days > 1 ? `${longDay(e.date)} to ${longDay(lastOf(e))}` : longDay(e.date);
      open(esc(e.title), `<div class="ccview"><p>${span}<br>${when(e)}</p>${e.repeat ? `<p class="soft">${esc(says(e))}</p>` : ''}${e.place ? `<p><b>Where</b><br>${esc(e.place)}</p>` : ''}${e.note ? `<p class="pre"><b>Note</b><br>${esc(e.note)}</p>` : ''}${e.private ? `<p class="soft">${admin() ? `${LOCK} Private. Members see only "Busy" at this time.` : 'The details are private.'}</p>` : ''}</div>
        <div class="row">${admin() ? `<button class="main" data-do="cc-edit" data-id="${e.id}" data-d="${e.date}">Edit</button><button class="warn" data-do="cc-ask" data-id="${e.id}" data-d="${e.date}">Delete</button>` : ''}<button data-do="close">Close</button></div>`);
    },
    'cc-status'(b) {
      const s = status(b.d), g = shiftsOf(b.d), who = esc(person(state().chief).name);
      open(STATUS[s], `<div class="ccview"><p>${longDay(b.d)}</p><p>${s === 'off' ? `${who} isn't on the duty calendar this day.` : `${who}: ${shiftWords(g)}`}</p>${s === 'aid' ? '<p>Available in district: out of the office, but responding to calls.</p>' : ''}<p class="soft">This comes from the duty calendar and changes with it.</p></div><div class="row"><button data-do="close">Close</button></div>`);
    },
    'cc-edit'(b) { form(find(b)); },
    'cc-ask'(b) {
      const e = find(b);
      open('Delete this entry?', `<p>${esc(e.title)}, ${longDay(e.date)}</p>${e.repeat ? reach('Delete') : ''}<p class="err" role="alert"></p><div class="row" style="margin-top:16px"><button class="warn" data-do="cc-delete" data-id="${e.id}" data-d="${e.date}">Delete</button><button data-do="close">Cancel</button></div>`);
    },
    'cc-delete': b => send('chief/delete', {id: +b.id, on: b.d, scope: dlg.querySelector('[name=scope]:checked')?.value || 'all'}, 'Deleted'),
  };
  const reach = word => `<fieldset class="reach"><legend>${word}</legend>${[['one', 'This one only'], ['next', 'This one and later ones'], ['all', 'All of them']].map(([v, t], i) => `<label class="check"><input type="radio" name="scope" id="cs${v}" value="${v}"${i ? '' : ' checked'}>${t}</label>`).join('')}</fieldset>`;

  /* ---- the entry form */
  function form(e) {
    const old = !!e.id, start = e.start || '09:00', r = e.repeat;
    const end = e.end || `${String(Math.min(23, +start.slice(0, 2) + 1)).padStart(2, '0')}:${+start.slice(0, 2) === 23 ? '59' : start.slice(3)}`;
    editing = {id: e.id, on: e.date, days: r?.days, pick: !r ? '' : r.freq === 'month' ? 'month-' + r.by : r.freq, gap: mins(end) - mins(start), was: start};
    open(old ? 'Edit entry' : 'New entry', `<form data-form="cc" class="form ccform"><label>Title<input id="cct" name="title" maxlength="80" required value="${esc(old ? e.title : '')}" autocomplete="off"></label>
      ${r ? reach('Change') : ''}
      <label class="check"><input type="checkbox" id="cca" name="all_day"${e.all_day ? ' checked' : ''}>All day</label>
      <div class="two"><label><span id="ccdl">Date</span><input id="ccd" type="date" name="date" required value="${e.date}"></label><label data-when="all">Last day<input id="cce" type="date" name="end_date" value="${old ? lastOf(e) : e.date}"></label></div>
      <div class="two" data-when="timed"><label>From<input id="ccs" type="time" name="start" value="${start}"></label><label>To<input id="ccx" type="time" name="end" value="${end}"></label></div>
      <div id="ccrep" class="form"><label>Repeat<select id="ccr" name="freq"></select></label>
        <div data-rep="any" class="form"><label class="every">Every <input id="ccn" type="number" inputmode="numeric" name="every" min="1" max="52" value="${r?.every || 1}"> <span id="ccu"></span></label>
          <fieldset data-rep="week"><legend>On</legend><div class="wd">${DAYS.map((x, i) => `<label><input type="checkbox" name="days" id="ccw${i}" value="${i}"><span>${x}</span></label>`).join('')}</div></fieldset>
          <label>Until<input id="ccl" type="date" name="until" value="${r?.until || ''}"></label><p class="soft small">Leave blank to keep repeating.</p></div></div>
      <label>Place<input id="ccp" name="place" maxlength="80" value="${esc(e.place || '')}" autocomplete="off"></label><label>Note<textarea id="ccm" name="note" rows="3" maxlength="500">${esc(e.note || '')}</textarea></label>
      <label class="check"><input type="checkbox" id="ccv" name="private"${e.private ? ' checked' : ''}><span>Private<br><small class="soft">Members see only "Busy" at this time. Administrators see everything.</small></span></label>
      ${foot('Save')}</form>`);
    choices(); fit();
    if (!old && !phone()) document.getElementById('cct').focus();
  }
  const $ = id => document.getElementById(id);
  // Repeat choices are worded for the chosen date, such as "Every month on the second Tuesday".
  function choices() {
    const d = $('ccd').value; if (!d) return;
    const name = fmt(d, {weekday: 'long'}), o = [['', 'Does not repeat'], ['day', 'Daily'], ['week', 'Weekly'], ['month-date', `Monthly on day ${+d.slice(8)}`], ...(nth(d) < 5 ? [['month-nth', `Monthly on the ${NTH[nth(d) - 1]} ${name}`]] : []), ...(isLast(d) ? [['month-last', `Monthly on the last ${name}`]] : []), ['year', `Yearly on ${fmt(d, {month: 'long', day: 'numeric'})}`]];
    if (!o.some(x => x[0] === editing.pick)) editing.pick = editing.pick === 'month-nth' ? 'month-last' : o.some(x => x[0] === 'month-nth') ? 'month-nth' : 'month-date';
    $('ccr').innerHTML = o.map(([v, t]) => `<option value="${v}"${v === editing.pick ? ' selected' : ''}>${esc(t)}</option>`).join('');
    const days = editing.days || [D(d).getDay()]; DAYS.forEach((_, i) => $('ccw' + i).checked = days.includes(i));
  }
  function fit() {
    const f = dlg.querySelector('.ccform'); if (!f) return;
    const all = $('cca').checked, v = $('ccr').value, one = f.querySelector('[name=scope]:checked')?.value === 'one', n = $('ccn').value;
    f.querySelectorAll('[data-when]').forEach(x => x.hidden = (x.dataset.when === 'all') !== all);
    $('ccdl').textContent = all ? 'First day' : 'Date'; $('ccrep').hidden = one;
    f.querySelectorAll('[data-rep]').forEach(x => x.hidden = x.dataset.rep === 'any' ? !v : v !== 'week');
    $('ccu').textContent = (v.split('-')[0] || 'day') + (+n === 1 ? '' : 's');
  }
  document.addEventListener('change', e => {
    if (!e.target.closest?.('.ccform')) return;
    const id = e.target.id;
    if (id === 'ccr') editing.pick = e.target.value;
    if (e.target.name === 'days') editing.days = DAYS.map((_, i) => i).filter(i => $('ccw' + i).checked);
    if (id === 'ccd') { if (editing.days?.length === 1) editing.days = null; if ($('cce').value < $('ccd').value) $('cce').value = $('ccd').value; choices(); }
    if (id === 'ccs' && e.target.value) { const t = Math.min(1439, mins(e.target.value) + editing.gap); $('ccx').value = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; }
    if (id === 'ccx' && e.target.value > $('ccs').value) editing.gap = mins(e.target.value) - mins($('ccs').value);
    fit();
  });
  document.addEventListener('input', e => { if (e.target.id === 'ccn') fit(); });
  // Tapping an empty half hour starts a new entry there.
  document.addEventListener('click', e => {
    if (!e.target.classList?.contains('tc') || !admin()) return;
    const t = Math.min(47, Math.floor(e.offsetY / HOUR * 2));
    form({date: e.target.dataset.day, start: `${String(t >> 1).padStart(2, '0')}:${t % 2 ? '30' : '00'}`});
  });

  const forms = {
    async cc(f, el) {
      const data = new FormData(el), [freq, by] = (f.freq || '').split('-'), one = f.scope === 'one';
      const body = {title: f.title, date: f.date, all_day: !!f.all_day, end_date: f.all_day ? f.end_date : null, start: f.start, end: f.end, place: f.place, note: f.note, private: !!f.private,
        repeat: freq && !one ? {freq, by, every: +f.every || 1, days: data.getAll('days').map(Number), until: f.until || null} : null};
      if (editing.id) Object.assign(body, {id: editing.id, on: editing.on, scope: f.scope || 'all'});
      if (await send('chief', body, 'Saved')) { at = f.date; await show(); }
    },
  };
  return {view, after, act, forms, fetch: fetchRows, reset() { mode = at = got = kept = mini = null; rows = []; past = []; problem = ''; }};
};
