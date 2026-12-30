const $ = (id) => document.getElementById(id);
const CATS = [
  { id: 'browser', name: 'Browser games', one: 'Browser game', icon: 'globe', hint: 'Play right away' },
  { id: 'pc', name: 'PC games', one: 'PC game', icon: 'pc', hint: 'Installed on your computer' },
  { id: 'mobile', name: 'Mobile games', one: 'Mobile game', icon: 'phone', hint: 'For Android phones and tablets' },
  { id: 'software', name: 'Software', one: 'Software', icon: 'app', hint: 'Tools for your computer' }
];
const ICONS = {
  globe: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  pc: 'M3 4h18v12H3zM8 20h8M12 16v4', app: 'M3 4h18v16H3zM3 9h18M7 6.5h.01',
  phone: 'M7 3h10v18H7zM11 18h2',
  search: 'M5 11a6 6 0 1 0 12 0 6 6 0 1 0-12 0M20 20l-4.5-4.5', play: 'M7 4v16l13-8z', down: 'M12 4v11M7 10l5 5 5-5M4 20h16',
  tools: 'M14 6a4 4 0 0 1 5-3l-2.5 2.5 2 2L21 5a4 4 0 0 1-5.5 5L8 17.5a2 2 0 0 1-3-3L12.5 7',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  ok: 'M5 12l5 5 9-11', update: 'M20 11a8 8 0 1 0-2 6M20 5v6h-6', x: 'M6 6l12 12M18 6L6 18'
};

let state = null;
let view = 'library';
let selected = localStorage.getItem('selected');
let query = '';
let drawn = '';

// Small helper: h('button', { class: 'x', onclick }, child, 'text')
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', `i i-${name}`); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path'); p.setAttribute('d', ICONS[name]); s.append(p);
  return s;
}
function image(img, alt, cls) {
  const e = h('img', { src: img.src, alt, class: cls, draggable: 'false' });
  e.addEventListener('error', () => { if (img.spare !== img.src) e.src = img.spare; }, { once: true });
  return e;
}

const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
function ago(t) {
  if (!t) return 'Never';
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(new Date(t))) / 864e5);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return days < 7 ? `${days} days ago` : date(t);
}
const date = (t) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
function duration(s) {
  if (s < 60) return s ? 'Under a minute' : 'None yet';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const hrs = m / 60;
  return `${hrs < 10 ? hrs.toFixed(1).replace('.0', '') : Math.round(hrs)} hours`;
}
function jobText(j) {
  if (j.phase === 'preparing') return 'Getting ready';
  if (j.phase === 'installing') return 'Installing';
  const left = j.speed ? (j.total - j.got) / j.speed : 0;
  const time = left > 90 ? `about ${Math.round(left / 60)} minutes left` : left > 1 ? `about ${Math.ceil(left / 5) * 5} seconds left` : 'almost done';
  return `Downloading, ${time}`;
}

async function call(name, id) {
  const r = await window.mglp.call(name, id);
  if (r.error) toast(r.error, true);
  return r;
}
function toast(text, bad) {
  const t = h('div', { class: bad ? 'toast bad' : 'toast' }, h('span', {}, text), h('button', { class: 'icon', 'aria-label': 'Dismiss', onclick: () => t.remove() }, icon('x')));
  $('toasts').append(t);
  setTimeout(() => t.remove(), bad ? 12000 : 5000);
}

function select(id) {
  selected = id; view = 'library';
  localStorage.setItem('selected', id);
  draw(true);
  $('main').scrollTop = 0;
}

// ---- Left side ----
function drawList() {
  const q = query.trim().toLowerCase();
  const groups = CATS.map((c) => {
    const items = state.items.filter((i) => i.category === c.id && (!q || i.title.toLowerCase().includes(q)));
    if (!items.length) return null;
    return h('section', {},
      h('h2', {}, icon(c.icon), c.name, h('span', { class: 'count' }, String(items.length))),
      items.map((i) => {
        const missing = i.kind === 'development' || (i.kind === 'install' && !i.installed);
        const note = i.running ? 'Running' : i.updateReady ? 'Update' : i.kind === 'development' ? 'In dev' : null;
        return h('button', { class: `row${i.id === selected && view === 'library' ? ' on' : ''}${missing ? ' missing' : ''}`, 'aria-current': i.id === selected && view === 'library' ? 'page' : null, title: i.kind === 'development' ? 'In development' : missing ? 'Not installed' : null, onclick: () => select(i.id) },
          image(i.hero, ''), h('span', { class: 'name' }, i.title), note && h('span', { class: `note${i.running ? ' run' : i.kind === 'development' ? ' dev' : ''}` }, note));
      }));
  }).filter(Boolean);
  $('list').replaceChildren(...(groups.length ? groups : [h('p', { class: 'empty' }, `Nothing called "${query.trim()}".`)]));
}
function drawJobs() {
  $('jobs').replaceChildren(...state.items.filter((i) => i.job).map((i) => h('button', { class: 'job', onclick: () => select(i.id) },
    h('span', { class: 'line' }, h('b', {}, i.title), h('span', { 'data-pct': i.id })), h('progress', { max: 1, 'data-bar': i.id, 'aria-label': `${i.title} progress` }), h('span', { class: 'dim', 'data-txt': i.id }))));
}
function updateProgress() {
  for (const i of state.items) {
    if (!i.job) continue;
    const all = (k) => document.querySelectorAll(`[data-${k}="${i.id}"]`);
    all('pct').forEach((e) => { e.textContent = `${Math.floor(i.job.progress * 100)}%`; });
    all('bar').forEach((e) => { e.value = i.job.progress; });
    all('txt').forEach((e) => { e.textContent = jobText(i.job); });
    all('got').forEach((e) => { e.textContent = i.job.phase === 'downloading' ? `${size(i.job.got)} of ${size(i.job.total)}` : ''; });
  }
}

// ---- Page for one title ----
function actions(i) {
  if (i.kind === 'development') return [h('span', { class: 'main soon' }, icon('tools'), 'In development')];
  if (i.kind === 'android' || i.kind === 'setup') return [h('button', { class: 'main', onclick: () => call('download', i.id) }, icon('down'), i.kind === 'setup' ? 'Get the installer' : 'Get for Android')];
  const verb = i.category === 'software' ? 'Open' : 'Play';
  if (i.job) {
    return [h('div', { class: 'busy' }, h('span', { class: 'line' }, h('b', { 'data-txt': i.id }), h('span', { 'data-pct': i.id })), h('progress', { max: 1, 'data-bar': i.id, 'aria-label': 'Progress' }), h('span', { class: 'dim', 'data-got': i.id })),
      h('button', { class: 'second', onclick: () => call('cancel', i.id) }, 'Cancel')];
  }
  if (i.running) return [h('button', { class: 'main', disabled: true }, 'Running')];
  const play = (cls) => h('button', { class: cls, onclick: () => call('play', i.id) }, icon('play'), verb);
  if (i.kind === 'web') return [play('main')];
  const get = (label, ic) => h('button', { class: `main${ic === 'update' ? ' update' : ''}`, onclick: () => call('install', i.id) }, icon(ic), label);
  if (!i.installed) return i.release ? [get('Install', 'down')] : [h('button', { class: 'main', disabled: true }, icon('down'), 'Install')];
  return i.updateReady ? [get('Update', 'update'), play('second')] : [play('main')];
}
function stats(i) {
  const s = [];
  const add = (k, ...v) => s.push(h('div', { class: 'stat' }, h('span', {}, k), h('b', {}, ...v)));
  if (i.kind === 'development') return [h('p', { class: 'dim' }, "Not ready to play yet. It will show up here when there's a version to try.")];
  if (i.kind === 'web' || i.installed) { add('Last played', ago(i.played.last)); add('Play time', duration(i.played.seconds)); }
  if (i.category === 'software' && i.installed) { s.length = 0; add('Last opened', ago(i.played.last)); }
  if (i.installed) {
    add('Version', i.installed.version, i.updateReady ? null : icon('ok'));
    if (i.updateReady) add('New version', i.release.version);
    add('Size', size(i.installed.size));
  } else if (i.release) { add('Version', i.release.version); add('Download', size(i.release.size)); }
  else if (i.kind === 'setup') add('Download', 'Opens on GitHub');
  else if (i.kind !== 'web') add('Download', state.check.busy ? 'Checking' : 'Not available right now');
  return s;
}

// GitHub release notes are Markdown. Only headings, bullets and paragraphs are shown, always as plain text.
function notes(text) {
  const out = [];
  let list = null;
  const clean = (s) => s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/(\*\*|__|`)/g, '').trim();
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(raw)) break; // Technical footer below a line
    const bullet = /^(\s*)[-*]\s+(.*)/.exec(raw);
    const line = clean(bullet ? bullet[2] : raw.replace(/^#+\s*/, ''));
    if (!line) { continue; }
    if (bullet) { if (!list) out.push(list = h('ul')); list.append(h('li', { class: bullet[1].length ? 'deep' : null }, line)); }
    else { list = null; out.push(h(/^#/.test(raw) ? 'h4' : 'p', {}, line)); }
  }
  return out;
}

function drawTitle(i) {
  const cat = CATS.find((c) => c.id === i.category);
  const menu = h('details', { class: 'menu' }, h('summary', {}, icon('gear'), 'Manage'), h('div', { class: 'pop' },
    i.installed && h('button', { onclick: () => call('folder', i.id) }, 'Open install folder'),
    i.kind === 'web' && h('button', { onclick: () => call('outside', i.id) }, 'Play in your web browser'),
    i.hasPage && h('button', { onclick: () => call('github', i.id) }, 'View on GitHub'),
    i.installed && !i.job && h('button', { class: 'danger', onclick: () => confirmUninstall(i) }, 'Uninstall')));
  menu.addEventListener('click', (e) => { if (e.target.closest('.pop button')) menu.open = false; });
  if (i.kind === 'development' && !i.hasPage) menu.hidden = true;
  $('main').replaceChildren(
    h('header', { class: 'hero' }, image(i.hero, ''), h('div', { class: 'title' }, h('span', { class: 'cat' }, icon(cat.icon), cat.one), h('h2', {}, i.title))),
    h('div', { class: 'bar' }, actions(i), h('div', { class: 'stats' }, stats(i)), menu),
    h('div', { class: 'body' },
      h('div', { class: 'about' },
        h('h3', {}, i.category === 'software' ? 'About this software' : 'About this game'), h('p', {}, i.about),
        h('h3', {}, i.previews ? 'Preview art' : 'Screenshots'),
        i.screenshots.length ? h('div', { class: 'shots' }, i.screenshots.map((s, n) => h('button', { 'aria-label': `Enlarge screenshot ${n + 1}`, onclick: () => showShot(i, n) }, image(s, `${i.title} screenshot ${n + 1}`))))
          : h('p', { class: 'dim' }, 'No screenshots yet.')),
      h('div', { class: 'side' },
        h('h3', {}, "What's inside"), h('dl', {}, i.facts.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
        i.release && i.release.notes.trim() && [h('h3', {}, 'Latest update'), h('div', { class: 'news' }, h('b', {}, i.release.name), h('span', { class: 'dim' }, date(i.release.date)), h('div', { class: 'notes', tabindex: '0' }, notes(i.release.notes)))])));
}

// ---- Discover: everything at a glance ----
function drawDiscover() {
  $('main').replaceChildren(h('div', { class: 'discover' }, CATS.map((c) => {
    const items = state.items.filter((i) => i.category === c.id);
    return items.length ? h('section', {}, h('h2', {}, icon(c.icon), c.name, h('span', { class: 'dim' }, c.hint)),
      h('div', { class: 'cards' }, items.map((i) => h('button', { class: 'card', onclick: () => select(i.id) }, image(i.hero, ''),
        h('span', { class: 'text' }, h('b', {}, i.title), h('span', {}, i.tagline),
          h('span', { class: `state${i.updateReady ? ' upd' : ''}` }, i.kind === 'development' ? 'In development' : i.kind === 'web' ? 'Ready to play' : i.kind === 'android' ? 'Android download' : i.kind === 'setup' ? 'Has its own installer' : i.job ? 'Installing' : i.updateReady ? 'Update ready' : i.installed ? 'Installed' : i.release ? `${size(i.release.size)} download` : 'Not installed')))))) : null;
  })));
}

// ---- Dialogs ----
function openDialog(...kids) { $('dialog').className = ''; $('dialog').replaceChildren(...kids); $('dialog').showModal(); }
const closeDialog = () => $('dialog').close();
function confirmUninstall(i) {
  openDialog(h('h2', {}, `Uninstall ${i.title}?`), h('p', {}, `This deletes the ${i.category === 'software' ? 'program' : 'game'} folder and frees ${size(i.installed.size)}.`),
    h('div', { class: 'buttons' }, h('button', { class: 'second', onclick: closeDialog }, 'Keep it'), h('button', { class: 'main danger', onclick: async () => { closeDialog(); const r = await call('uninstall', i.id); if (r.ok) toast(`${i.title} was uninstalled.`); } }, 'Uninstall')));
}
function showShot(i, n) {
  const shots = i.screenshots;
  const go = (d) => showShotAt((n + d + shots.length) % shots.length);
  const showShotAt = (k) => { n = k; $('dialog').querySelector('img').replaceWith(image(shots[n], `${i.title} screenshot ${n + 1}`)); };
  openDialog(image(shots[n], `${i.title} screenshot ${n + 1}`), h('div', { class: 'buttons' }, shots.length > 1 && h('button', { class: 'second', onclick: () => go(1) }, 'Next'), h('button', { class: 'second', onclick: closeDialog }, 'Close')));
  $('dialog').className = 'shot';
}
function openSettings() {
  const c = state.check;
  openDialog(h('h2', {}, 'Settings'),
    h('div', { class: 'set' }, h('div', {}, h('b', {}, 'Install folder'), h('span', { class: 'dim path' }, state.installDir)), h('button', { class: 'second', onclick: async () => { await call('choose-folder'); const r = await call('state'); if (r.ok) state = r.ok; openSettings2(); } }, 'Change')),
    h('p', { class: 'dim' }, 'A new folder is used for new installs. Titles you already have stay where they are.'),
    h('div', { class: 'set' }, h('div', {}, h('b', {}, 'Updates'), h('span', { class: 'dim' }, c.at ? `Last checked ${new Date(c.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Not checked yet')),
      h('button', { class: 'second', onclick: () => { closeDialog(); checkNow(); } }, 'Check now')),
    h('div', { class: 'buttons' }, h('span', { class: 'dim' }, `Hawnji's Junk ${state.version}`), h('button', { class: 'second', onclick: closeDialog }, 'Close')));
}
const openSettings2 = () => { closeDialog(); openSettings(); };
async function checkNow() {
  const r = await call('check');
  if (!r.ok) return;
  if (state.check.error) return toast(state.check.error, true);
  const n = state.items.filter((i) => i.updateReady).length;
  toast(n ? `${n} update${n === 1 ? ' is' : 's are'} ready.` : 'Everything is up to date.');
}

// Progress arrives several times a second, so the page is only rebuilt when something else changed.
function draw(force) {
  if (!state.items.some((i) => i.id === selected)) selected = state.items[0].id;
  const look = JSON.stringify([view, selected, query, state.check.busy, state.items.map((i) => ({ ...i, job: i.job && i.job.phase }))]);
  if (force || look !== drawn) {
    drawn = look;
    $('tab-library').setAttribute('aria-selected', view === 'library');
    $('tab-discover').setAttribute('aria-selected', view === 'discover');
    drawList(); drawJobs();
    const scroll = $('main').scrollTop;
    if (view === 'discover') drawDiscover(); else drawTitle(state.items.find((i) => i.id === selected));
    $('main').scrollTop = scroll;
  }
  updateProgress();
}

$('settings').append(icon('gear'));
$('search-icon').append(icon('search'));
$('settings').addEventListener('click', openSettings);
$('search').addEventListener('input', (e) => { query = e.target.value; drawList(); });
$('tab-library').addEventListener('click', () => { view = 'library'; draw(true); });
$('tab-discover').addEventListener('click', () => { view = 'discover'; draw(true); $('main').scrollTop = 0; });
$('dialog').addEventListener('click', (e) => { if (e.target === $('dialog')) closeDialog(); });
document.addEventListener('click', (e) => { const m = document.querySelector('.menu[open]'); if (m && !m.contains(e.target)) m.open = false; });

let warned = null;
window.mglp.onToast((t) => toast(t.text, t.bad));
window.mglp.onState((s) => {
  state = s; draw();
  if (s.check.error && s.check.error !== warned) toast(s.check.error, true);
  if (!s.check.busy) warned = s.check.error;
});
window.mglp.call('state').then((r) => { if (r.ok) { state = r.ok; draw(true); } });
