'use strict';
// Takenlijst: werkt offline (localStorage) en synct met de server op de NAS.
const isWidget = new URLSearchParams(location.search).has('widget');
if (isWidget) document.body.classList.add('widget');

const LS = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

let token = LS.get('token', '');
let items = LS.get('items', {});      // id -> taak
let pending = LS.get('pending', {});  // id -> true (nog naar server)
let since = LS.get('since', 0);
let online = null;
let editing = null;
let showDone = LS.get('showDone', false);
let rendering = false;

const $app = document.getElementById('app');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

function persist() { LS.set('items', items); LS.set('pending', pending); LS.set('since', since); }

function change(id, patch) {
  const now = Date.now();
  items[id] = Object.assign({}, items[id], patch, { id, updatedAt: Math.max(now, (items[id]?.updatedAt || 0) + 1) });
  pending[id] = true;
  persist(); render(); scheduleSync(150);
}

// ---------- Sync ----------
let syncTimer = null, syncing = false, again = false;
function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); }

async function sync() {
  if (!token) return;
  if (syncing) { again = true; return; }
  syncing = true;
  const sent = Object.keys(pending).map(id => items[id]).filter(Boolean);
  const sentAt = Object.fromEntries(sent.map(t => [t.id, t.updatedAt]));
  try {
    const r = await fetch('api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ since, changes: sent })
    });
    if (r.status === 401) { logout('De code klopt niet meer. Log opnieuw in.'); return; }
    if (!r.ok) throw new Error(r.status);
    const data = await r.json();
    for (const id in sentAt) if (items[id] && items[id].updatedAt === sentAt[id]) delete pending[id];
    for (const t of data.items) {
      const cur = items[t.id];
      if (!cur || !pending[t.id] || t.updatedAt >= cur.updatedAt) { items[t.id] = t; delete pending[t.id]; }
    }
    // Lokaal alleen verwijderde taken opruimen die al op de server staan
    for (const id in items) if (items[id].deleted && !pending[id] && items[id].updatedAt < Date.now() - 864e5) delete items[id];
    since = data.rev;
    setOnline(true);
    persist(); render();
  } catch (e) {
    setOnline(false);
    scheduleSync(15000);
  } finally {
    syncing = false;
    if (again) { again = false; scheduleSync(50); }
  }
}

function setOnline(v) {
  if (online === v) return;
  online = v;
  const dot = document.querySelector('.status');
  if (dot) { dot.className = 'status ' + (v ? 'ok' : 'off'); dot.title = v ? 'Gesynchroniseerd' : 'Offline, wijzigingen worden later verstuurd'; }
}

let es = null;
function listen() {
  if (!token || !window.EventSource) return;
  if (es) es.close();
  es = new EventSource('api/events?token=' + encodeURIComponent(token));
  es.addEventListener('change', e => { if (Number(e.data) !== since) sync(); });
  es.onerror = () => { setOnline(false); };
  es.onopen = () => { sync(); };
}
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 60000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
window.addEventListener('online', () => sync());

// ---------- Inloggen ----------
function logout(msg) {
  token = ''; LS.set('token', ''); if (es) es.close();
  renderLogin(msg);
}

function renderLogin(msg) {
  $app.innerHTML = `
    <form class="login" id="login">
      <h2 style="margin:0 0 4px">Taken</h2>
      <div style="color:var(--muted);font-size:14px">Vul de toegangscode in</div>
      <input type="password" id="code" placeholder="Toegangscode" autocomplete="current-password" autofocus>
      <div class="err">${esc(msg || '')}</div>
      <button>Inloggen</button>
    </form>`;
  document.getElementById('login').onsubmit = async e => {
    e.preventDefault();
    const code = document.getElementById('code').value.trim();
    try {
      const r = await fetch('api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + code }, body: '{"since":0}' });
      if (r.status === 401) return renderLogin('Onjuiste code');
      if (!r.ok) throw 0;
      token = code; LS.set('token', code);
      items = {}; pending = {}; since = 0; persist();
      render(); sync(); listen();
    } catch (err) { renderLogin('Server niet bereikbaar'); }
  };
}

// ---------- Weergave ----------
function dueLabel(due) {
  if (!due) return '';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const d = new Date(due + 'T00:00:00');
  const diff = Math.round((d - today) / 864e5);
  let txt, cls = '';
  if (diff === 0) { txt = 'Vandaag'; cls = 'today'; }
  else if (diff === 1) txt = 'Morgen';
  else if (diff === -1) { txt = 'Gisteren'; cls = 'late'; }
  else { txt = d.toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }); if (diff < 0) cls = 'late'; }
  return `<div class="due ${cls}">${txt}</div>`;
}

function row(t) {
  const body = editing === t.id
    ? `<input class="edit" data-id="${t.id}" value="${esc(t.text)}">`
    : `<div class="text">${esc(t.text)}</div>${t.done ? '' : dueLabel(t.due)}`;
  return `<li class="${t.done ? 'done' : ''}" data-id="${t.id}">
    <button class="check" data-act="toggle" title="Afvinken">✓</button>
    <div class="body" data-act="edit">${body}</div>
    ${t.done ? '' : `<button class="iconbtn star ${t.important ? 'on' : ''}" data-act="star" title="Belangrijk">★</button>`}
    <button class="iconbtn del" data-act="del" title="Verwijderen">✕</button>
  </li>`;
}

function render() {
  if (!token) return renderLogin();
  const all = Object.values(items).filter(t => !t.deleted);
  const open = all.filter(t => !t.done).sort((a, b) =>
    (b.important ? 1 : 0) - (a.important ? 1 : 0) ||
    (a.due || '9999') .localeCompare(b.due || '9999') ||
    (a.createdAt || 0) - (b.createdAt || 0));
  const done = all.filter(t => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));

  const oldEd = $app.querySelector('input.edit');
  const edVal = oldEd && oldEd.dataset.id === editing ? oldEd.value : null;
  rendering = true;

  if (!document.getElementById('addform')) {
    $app.innerHTML = `
    <div class="panel">
      <header>
        <span class="status"></span>
        <h1>Taken</h1>
        <span class="count"></span>
        <button class="iconbtn widget-only" id="hide" title="Verbergen (via het icoon rechtsonder terug te halen)">–</button>
      </header>
      <form class="add" id="addform">
        <input type="text" id="new" placeholder="Nieuwe taak…" autocomplete="off" enterkeyhint="done">
        <input type="date" id="newdue" title="Datum (optioneel)">
        <button title="Toevoegen">+</button>
      </form>
      <div class="scroll" id="list"></div>
    </div>`;
  }
  const dot = $app.querySelector('.status');
  dot.className = 'status ' + (online === true ? 'ok' : online === false ? 'off' : '');
  $app.querySelector('.count').textContent = open.length + ' open';
  document.getElementById('list').innerHTML = `
        <ul>${open.map(row).join('')}</ul>
        ${open.length ? '' : '<div class="empty">Niets te doen 🎉</div>'}
        ${done.length ? `<details id="donebox" ${showDone ? 'open' : ''}>
          <summary>Afgerond (${done.length})</summary>
          <ul>${done.slice(0, 50).map(row).join('')}</ul>
          <button class="clear" id="clear">Afgeronde taken wissen</button>
        </details>` : ''}`;

  rendering = false;
  const ed = $app.querySelector('input.edit');
  if (ed && edVal !== null) ed.value = edVal;
  if (ed) { ed.focus(); ed.setSelectionRange(ed.value.length, ed.value.length); }
}

$app.addEventListener('submit', e => {
  if (e.target.id !== 'addform') return;
  e.preventDefault();
  const input = document.getElementById('new');
  const text = input.value.trim();
  if (!text) return;
  const due = document.getElementById('newdue').value || null;
  input.value = ''; document.getElementById('newdue').value = '';
  change(uid(), { text, done: false, important: false, due, createdAt: Date.now() });
  document.getElementById('new').focus();
});

$app.addEventListener('click', e => {
  if (e.target.id === 'hide') { window.widget?.hide(); return; }
  if (e.target.id === 'clear') {
    if (!confirm('Alle afgeronde taken wissen?')) return;
    for (const t of Object.values(items)) if (t.done && !t.deleted) change(t.id, { deleted: true });
    return;
  }
  const btn = e.target.closest('[data-act]');
  const li = e.target.closest('li');
  if (!btn || !li) return;
  const id = li.dataset.id, t = items[id];
  switch (btn.dataset.act) {
    case 'toggle': change(id, { done: !t.done, doneAt: t.done ? null : Date.now() }); break;
    case 'star': change(id, { important: !t.important }); break;
    case 'del': change(id, { deleted: true }); break;
    case 'edit': if (editing !== id && !e.target.closest('input')) { editing = id; render(); } break;
  }
});

function finishEdit(el, save) {
  const id = el.dataset.id; editing = null;
  if (!items[id]) return render();
  const text = el.value.trim();
  if (save && text && text !== items[id].text) change(id, { text });
  else if (save && !text) change(id, { deleted: true });
  else render();
}
$app.addEventListener('keydown', e => {
  if (!e.target.classList.contains('edit')) return;
  if (e.key === 'Enter') { e.preventDefault(); finishEdit(e.target, true); }
  if (e.key === 'Escape') finishEdit(e.target, false);
});
$app.addEventListener('focusout', e => {
  if (!rendering && e.target.classList && e.target.classList.contains('edit') && editing) finishEdit(e.target, true);
});
$app.addEventListener('toggle', e => {
  if (e.target.id === 'donebox') { showDone = e.target.open; LS.set('showDone', showDone); }
}, true);

// Elke nacht opnieuw tekenen zodat "Vandaag/Morgen" klopt
setInterval(render, 30 * 60000);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

render();
if (token) { sync(); listen(); }
