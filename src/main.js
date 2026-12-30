const { app, BrowserWindow, dialog, ipcMain, net, shell, session, Notification } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { parseCatalog, kind } = require('./catalog');
const { Releases, versionLabel } = require('./releases');
const { Library } = require('./library');
const { openStore } = require('./store');

// HEAD is the repository's default branch, so this keeps working if it is renamed.
const REMOTE = 'https://raw.githubusercontent.com/hawnji/HawnjiLauncher/HEAD/catalog/';
const GAMES_FOLDER = 'Hawnjis Junk Games';
const BUNDLED = path.join(__dirname, '..', 'catalog');
const CHECK_EVERY = 30 * 60 * 1000;

// The launcher was first called MGLP. Keeping its data folder keeps what people installed and played.
app.setPath('userData', path.join(app.getPath('appData'), 'MGLP'));

if (!app.requestSingleInstanceLock()) app.quit();
else start();

function start() {
  let win, store, releases, library;
  let catalog = { items: [], base: '', revision: 0 };
  let check = { busy: false, error: null, at: null };

  const find = (id) => {
    const it = catalog.items.find((x) => x.id === id);
    if (!it) throw new Error('That title is no longer in the catalog.');
    return it;
  };

  function loadBundled() {
    const { items, revision } = parseCatalog(JSON.parse(fs.readFileSync(path.join(BUNDLED, 'catalog.json'), 'utf8')));
    catalog = { items, revision, base: `${pathToFileURL(BUNDLED)}/` };
  }

  async function loadRemote() {
    const res = await net.fetch(`${REMOTE}catalog.json`, { cache: 'no-cache' });
    if (!res.ok) return; // Not published yet, or GitHub is down: the built-in catalog stays.
    const { items, revision } = parseCatalog(await res.json());
    if (revision < catalog.revision) return; // This launcher was built with a newer one.
    catalog = { items, revision, base: REMOTE };
  }

  function snapshot() {
    return {
      version: app.getVersion(),
      installDir: store.data.installDir,
      check,
      items: catalog.items.map((it) => {
        const s = library.status(it);
        const image = (p) => ({ src: catalog.base + p, spare: `${pathToFileURL(BUNDLED)}/${p}` });
        return {
          id: it.id, category: it.category, kind: kind(it), title: it.title, tagline: it.tagline, about: it.about, facts: it.facts, hasPage: !!it.repo, previews: !!it.previews,
          hero: image(it.hero), screenshots: it.screenshots.map(image),
          played: s.played, running: s.running, job: s.job, updateReady: !!s.updateReady,
          installed: s.installed ? { version: versionLabel(s.installed.tag), size: s.installed.size } : null,
          release: s.release ? { version: versionLabel(s.release.tag), name: s.release.name, date: s.release.date, notes: s.release.notes, size: s.release.asset.size } : null
        };
      })
    };
  }

  const push = () => { if (win && !win.isDestroyed()) win.webContents.send('state', snapshot()); };

  async function checkAll(force) {
    if (check.busy) return;
    check = { ...check, busy: true, error: null };
    push();
    await loadRemote().catch(() => {});
    const results = await Promise.allSettled(catalog.items.filter((i) => ['install', 'android'].includes(kind(i))).map((i) => releases.latest(i, { force })));
    const bad = results.find((r) => r.status === 'rejected');
    const offline = bad && /ERR_|fetch failed/i.test(String(bad.reason && bad.reason.message));
    check = { busy: false, at: Date.now(), error: bad ? (offline ? "Can't reach GitHub. Installed games still work." : bad.reason.message) : null };
    store.save();
    push();
  }

  const open = new Map();
  function playInWindow(it) {
    if (open.has(it.id)) { open.get(it.id).focus(); return; }
    const home = new URL(it.url).origin;
    const w = new BrowserWindow({
      ...(it.portrait ? { width: 540, height: 900 } : { width: 1280, height: 760 }), backgroundColor: '#0d2c47', title: it.title, autoHideMenuBar: true,
      webPreferences: { partition: 'persist:browser-games', sandbox: true, contextIsolation: true, nodeIntegration: false }
    });
    w.removeMenu();
    lockDown(w.webContents, (u) => u.origin === home);
    w.webContents.on('before-input-event', (e, input) => {
      if (input.type === 'keyDown' && input.key === 'F11') { w.setFullScreen(!w.isFullScreen()); e.preventDefault(); }
    });
    const giveUp = (why) => {
      w.destroy();
      if (win) win.webContents.send('toast', { bad: true, text: `${it.title} couldn't be loaded. ${why}` });
    };
    w.webContents.on('did-fail-load', (_e, code, _d, _u, isMain) => { if (isMain && code !== -3) giveUp('Check your internet connection.'); });
    w.webContents.on('did-navigate', (_e, _u, status) => { if (status >= 400) giveUp('Its page is not online right now.'); });
    const stop = library.startedPlaying(it.id);
    open.set(it.id, w);
    w.on('closed', () => { open.delete(it.id); stop(); });
    w.loadURL(it.url);
  }

  // Pages can't open windows of their own or move to another site inside the launcher.
  function lockDown(contents, allowed) {
    contents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
    contents.on('will-navigate', (e, url) => {
      let u; try { u = new URL(url); } catch { /* blocked below */ }
      if (!u || !allowed(u)) { e.preventDefault(); openOutside(url); }
    });
  }
  function openOutside(url) { if (/^https:\/\//.test(url)) shell.openExternal(url); }

  function createWindow() {
    win = new BrowserWindow({
      width: 1440, height: 860, minWidth: 980, minHeight: 620, show: false, backgroundColor: '#23272b', title: "Hawnji's Junk",
      titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 40 },
      webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false }
    });
    win.removeMenu();
    lockDown(win.webContents, () => false);
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => { win = null; app.quit(); });
    win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  }

  // Every action answers with { ok } or { error } so the window can show the message.
  const handle = (name, fn) => ipcMain.handle(name, async (e, ...args) => {
    if (!win || e.sender !== win.webContents) return { error: 'Not allowed.' };
    try { return { ok: (await fn(...args)) ?? true }; } catch (err) { return { error: err.message || String(err) }; }
  });

  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    if (!library) return;
    for (const id of [...library.jobs.keys()]) library.cancel(id);
    for (const stop of [...library.running.values()]) stop();
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.hawnji.mglp');
    const data = app.getPath('userData');
    const local = process.env.LOCALAPPDATA || data;
    store = openStore(path.join(data, 'library.json'), { installed: {}, played: {}, releases: {}, installDir: path.join(local, GAMES_FOLDER) });
    const fetch = (u, o) => net.fetch(u, o);
    releases = new Releases({ fetch, cache: store.data.releases });
    library = new Library({ store, releases, fetch });
    library.on('change', push);
    library.on('done', ({ title, updated }) => {
      if (win && !win.isFocused() && Notification.isSupported()) new Notification({ title: `${title} is ${updated ? 'up to date' : 'installed'}`, body: "Ready to open in Hawnji's Junk." }).show();
    });
    loadBundled();
    await library.tidy(catalog.items);

    session.fromPartition('persist:browser-games').setPermissionRequestHandler((_w, permission, answer) => answer(['fullscreen', 'pointerLock'].includes(permission)));
    session.defaultSession.setPermissionRequestHandler((_w, _p, answer) => answer(false));

    handle('state', snapshot);
    handle('check', () => checkAll(true));
    handle('install', (id) => library.install(find(id)));
    handle('cancel', (id) => library.cancel(id));
    handle('uninstall', (id) => library.uninstall(find(id)));
    handle('play', (id) => { const it = find(id); if (kind(it) === 'web') return playInWindow(it); if (kind(it) === 'install') return library.play(it); throw new Error(`${it.title} can't be played here yet.`); });
    handle('folder', async (id) => { const i = library.installed(find(id).id); if (i) { const err = await shell.openPath(i.dir); if (err) throw new Error(err); } });
    handle('github', (id) => { const it = find(id); if (it.repo) return shell.openExternal(`https://github.com/${it.repo}`); });
    handle('download', (id) => { const it = find(id); if (['android', 'setup'].includes(kind(it))) return shell.openExternal(`https://github.com/${it.repo}/releases${it.tag ? `/tag/${it.tag}` : ''}`); });
    handle('outside', (id) => { const it = find(id); if (it.url) return shell.openExternal(it.url); });
    handle('choose-folder', async () => {
      const r = await dialog.showOpenDialog(win, { title: 'Choose where new games are installed', defaultPath: store.data.installDir, properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled) return;
      const picked = r.filePaths[0];
      store.data.installDir = path.basename(picked) === GAMES_FOLDER ? picked : path.join(picked, GAMES_FOLDER);
      store.save();
      push();
    });

    createWindow();
    checkAll(false);
    setInterval(() => checkAll(false), CHECK_EVERY);
  });
}
