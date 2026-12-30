const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Library } = require('../src/library');
const { Releases, versionLabel } = require('../src/releases');
const { parseCatalog, kind } = require('../src/catalog');
const { openStore } = require('../src/store');

// A tiny zip writer (no compression), so the tests can build good and bad archives.
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zip(files) {
  const parts = [], central = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), d = Buffer.from(text);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt32LE(crc(d), 10); common.writeUInt32LE(d.length, 14); common.writeUInt32LE(d.length, 18); common.writeUInt16LE(n.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), common, n, d]);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    central.push(Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), common, tail, n]));
    parts.push(local); at += local.length;
  }
  const c = Buffer.concat(central), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10); end.writeUInt32LE(c.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, c, end]);
}

const item = { id: 'demo', category: 'pc', title: 'Demo', repo: 'hawnji/demo', asset: '^demo.*\\.zip$', exe: 'Demo/demo.exe' };

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mglp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'library.json');
  const store = openStore(file, { installed: {}, played: {}, releases: {}, installDir: path.join(dir, 'games') });
  const web = { tag: 'v1.0.0', body: zip({ 'Demo/demo.exe': 'one', 'Demo/data/level.txt': 'map' }), digest: true, calls: 0, name: 'demo-1.zip' };
  const fetch = async (url, { headers = {}, signal } = {}) => {
    web.calls++;
    if (web.offline) throw new Error('fetch failed');
    if (url.includes('api.github.com')) {
      if (headers['If-None-Match'] === `"${web.tag}"`) return new Response(null, { status: 304 });
      const digest = web.digest === true ? `sha256:${crypto.createHash('sha256').update(web.body).digest('hex')}` : web.digest;
      return Response.json({ tag_name: web.tag, name: web.tag, published_at: '2026-01-01', body: 'notes', assets: [{ name: web.name, size: web.size ?? web.body.length, digest, browser_download_url: web.url || `https://github.com/hawnji/demo/releases/download/x/${web.name}` }] }, { headers: { etag: `"${web.tag}"` } });
    }
    if (web.hang) return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(5)); signal.addEventListener('abort', () => c.error(signal.reason)); } }));
    return new Response(web.body);
  };
  let clock = 1e12;
  const now = () => clock;
  const releases = new Releases({ fetch, cache: store.data.releases, now });
  const lib = new Library({ store, releases, fetch, now });
  const games = path.join(dir, 'games');
  return { dir, file, store, web, lib, releases, games, tick: (ms) => { clock += ms; }, read: (p) => fs.readFileSync(path.join(games, p), 'utf8'), left: () => (fs.existsSync(games) ? fs.readdirSync(games) : []) };
}

test('installs, sees an update, updates, and uninstalls', async (t) => {
  const s = setup(t);
  await s.lib.install(item);
  assert.equal(s.read('demo/Demo/demo.exe'), 'one');
  assert.equal(s.read('demo/Demo/data/level.txt'), 'map');
  assert.deepEqual(s.left(), ['demo']);
  assert.equal(s.lib.status(item).updateReady, false);
  assert.equal(JSON.parse(fs.readFileSync(s.file, 'utf8')).installed.demo.tag, 'v1.0.0');

  Object.assign(s.web, { tag: 'v1.1.0', body: zip({ 'Demo/demo.exe': 'two' }) });
  await s.releases.latest(item, { force: true });
  assert.equal(s.lib.status(item).updateReady, true);
  await s.lib.install(item);
  assert.equal(s.read('demo/Demo/demo.exe'), 'two');
  assert.equal(fs.existsSync(path.join(s.games, 'demo/Demo/data')), false, 'old files are gone');
  assert.equal(s.lib.status(item).updateReady, false);

  await s.lib.uninstall(item);
  assert.deepEqual(s.left(), []);
  assert.equal(s.lib.status(item).installed, null);
});

for (const [name, change, message] of [
  ['damaged', { digest: `sha256:${'0'.repeat(64)}` }, /damaged/],
  ['cut off', { size: 99999 }, /cut off/],
  ['without the program', { body: zip({ 'other.txt': 'x' }) }, /doesn't contain demo\.exe/],
  ['escaping its folder', { body: zip({ '../../evil.exe': 'x', 'Demo/demo.exe': 'x' }) }, /invalid relative path|unsafe/]
]) {
  test(`a download ${name} is refused and the installed copy stays`, async (t) => {
    const s = setup(t);
    await s.lib.install(item);
    Object.assign(s.web, { tag: 'v2.0.0' }, change);
    s.tick(11 * 60e3);
    await assert.rejects(s.lib.install(item), message);
    assert.equal(s.read('demo/Demo/demo.exe'), 'one');
    assert.deepEqual(s.left(), ['demo']);
    assert.equal(s.lib.installed('demo').tag, 'v1.0.0');
    assert.equal(fs.existsSync(path.join(s.dir, 'evil.exe')), false);
  });
}

test('cancelling cleans up and is not an error', async (t) => {
  const s = setup(t);
  s.web.hang = true;
  const p = s.lib.install(item);
  while (s.lib.status(item).job.phase !== 'downloading') await new Promise((r) => setTimeout(r, 5));
  s.lib.cancel('demo');
  await p;
  assert.deepEqual(s.left(), []);
  assert.equal(s.lib.status(item).job, null);
});

test('a single program file installs as it is', async (t) => {
  const s = setup(t);
  Object.assign(s.web, { name: 'demo-portable.exe', body: Buffer.from('app') });
  await s.lib.install({ ...item, asset: '\\.exe$', exe: undefined });
  assert.equal(s.read('demo/demo-portable.exe'), 'app');
});

test('an update follows the installed copy after the install folder changed', async (t) => {
  const s = setup(t);
  await s.lib.install(item);
  s.store.data.installDir = path.join(s.dir, 'elsewhere');
  Object.assign(s.web, { tag: 'v3', body: zip({ 'Demo/demo.exe': 'three' }) });
  s.tick(11 * 60e3);
  await s.lib.install(item);
  assert.equal(s.read('demo/Demo/demo.exe'), 'three');
  assert.equal(fs.existsSync(path.join(s.dir, 'elsewhere')), false);
});

test('tidy restores a copy left behind by an interrupted update', async (t) => {
  const s = setup(t);
  await s.lib.install(item);
  fs.renameSync(path.join(s.games, 'demo'), path.join(s.games, 'demo.old'));
  fs.writeFileSync(path.join(s.games, '.demo.download'), 'half');
  await s.lib.tidy([item]);
  assert.deepEqual(s.left(), ['demo']);
});

test('starts a program, blocks changes while it runs, and counts the time', async (t) => {
  const s = setup(t);
  await s.lib.install(item);
  // Any real program will do, so the test uses Node itself.
  const exe = process.platform === 'win32' ? 'node.exe' : 'node';
  fs.copyFileSync(process.execPath, path.join(s.games, 'demo', exe));
  Object.assign(s.lib.installed('demo'), { exe });
  const awake = setInterval(() => {}, 1000); // The game is detached, so it doesn't keep the test alive
  t.after(() => clearInterval(awake));
  await s.lib.play(item);
  assert.equal(s.lib.status(item).running, true);
  await assert.rejects(s.lib.uninstall(item), /Close Demo/);
  await assert.rejects(s.lib.install(item), /Close Demo/);
  s.tick(90e3);
  if (s.lib.status(item).running) await new Promise((r) => s.lib.once('change', r)); // Node ends at once: it has no input
  assert.equal(s.lib.status(item).running, false);
  assert.equal(s.lib.status(item).played.seconds, 90);
});

test('a deleted game asks to be installed again', async (t) => {
  const s = setup(t);
  await s.lib.install(item);
  fs.rmSync(path.join(s.games, 'demo'), { recursive: true });
  await assert.rejects(s.lib.play(item), /Install it again/);
  assert.equal(s.lib.installed('demo'), null);
});

test('asks GitHub sparingly and survives being offline', async (t) => {
  const s = setup(t);
  await s.releases.latest(item);
  await s.releases.latest(item);
  assert.equal(s.web.calls, 1);
  s.tick(11 * 60e3);
  assert.equal((await s.releases.latest(item)).tag, 'v1.0.0'); // 304
  assert.equal(s.web.calls, 2);
  s.web.offline = true;
  s.tick(11 * 60e3);
  await assert.rejects(s.releases.latest(item));
  assert.equal(s.releases.cached(item).tag, 'v1.0.0');
});

test('titles that share a repository each keep their own release', async (t) => {
  const s = setup(t);
  const asked = [];
  const { fetch } = s.releases;
  s.releases.fetch = (u, o) => { asked.push(new URL(u).pathname); return fetch(u, o); };
  const [a, b] = ['a', 'b'].map((id) => ({ ...item, id, repo: 'hawnji/shared', tag: `${id}-v1` }));
  await s.releases.latest(a);
  assert.equal(s.releases.cached(b), null);
  await s.releases.latest(b);
  assert.deepEqual(asked, ['/repos/hawnji/shared/releases/tags/a-v1', '/repos/hawnji/shared/releases/tags/b-v1']);
});

test('downloads only come from the owner on GitHub', async (t) => {
  for (const url of ['https://github.com/someone/x/a.zip', 'http://github.com/hawnji/x/a.zip', 'https://github.com.evil.io/hawnji/a.zip']) {
    const s = setup(t);
    s.web.url = url;
    assert.equal(await s.releases.latest(item), null, url);
  }
});

test('the catalog in this repository is valid and its pictures exist', () => {
  const dir = path.join(__dirname, '..', 'catalog');
  const { items, dropped } = parseCatalog(JSON.parse(fs.readFileSync(path.join(dir, 'catalog.json'), 'utf8')));
  assert.deepEqual(dropped, []);
  for (const i of items) for (const p of [i.hero, ...i.screenshots]) assert.ok(fs.existsSync(path.join(dir, p)), p);
});

test('unsafe catalog entries are dropped', () => {
  const ok = { ...item, tagline: 'a', about: 'b', facts: [], hero: 'images/a.png', screenshots: [] };
  const bad = [{ repo: 'other/x' }, { exe: '..\\cmd.exe' }, { exe: 'C:\\x.exe' }, { exe: 'run.bat' }, { id: '../x' }, { hero: 'https://x/a.png' }, { category: 'browser', url: 'https://evil.io/' }, { asset: '(' }, { setup: 'yes' }, { portrait: 1 }, { previews: 1 }, { tag: '../latest' }];
  const { items, dropped } = parseCatalog({ format: 1, items: [ok, ...bad.map((b, n) => ({ ...ok, id: `bad-${n}`, ...b }))] });
  assert.equal(items.length, 1);
  assert.equal(dropped.length, bad.length);
});

test('titles in development need no download, and can hide a private repository', () => {
  const dev = { id: 'dev', category: 'pc', status: 'development', title: 'Dev', tagline: 'a', about: 'b', facts: [], hero: 'images/a.png', screenshots: [] };
  assert.equal(parseCatalog({ format: 1, items: [dev, { ...dev, id: 'dev2', repo: 'hawnji/dev' }] }).items.length, 2);
  assert.throws(() => parseCatalog({ format: 1, items: [{ ...dev, repo: 'other/x' }] }));
  assert.throws(() => parseCatalog({ format: 1, items: [{ ...dev, status: undefined }] }));
});

test('Android and unfinished titles are never installed', async (t) => {
  const s = setup(t);
  await s.releases.latest(item);
  assert.equal(s.lib.status({ ...item, category: 'mobile' }).release.tag, 'v1.0.0');
  await assert.rejects(s.lib.install({ ...item, category: 'mobile' }), /can't be installed/);
  await assert.rejects(s.lib.install({ ...item, status: 'development' }), /can't be installed/);
  assert.deepEqual(s.left(), []);
});

test('titles with their own installer are linked to, not installed', async (t) => {
  const s = setup(t);
  assert.equal(kind({ ...item, setup: true }), 'setup');
  await assert.rejects(s.lib.install({ ...item, setup: true }), /can't be installed/);
});

test('every web game in the catalog that lives here has its page', () => {
  const { items } = parseCatalog(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'catalog', 'catalog.json'), 'utf8')));
  const here = items.filter((i) => i.url && i.url.startsWith('https://hawnji.github.io/HawnjiLauncher/'));
  assert.ok(here.length);
  for (const i of here) assert.ok(fs.existsSync(path.join(__dirname, '..', 'play', i.url.slice('https://hawnji.github.io/HawnjiLauncher/'.length))), i.id);
});

test('version labels read well', () => {
  assert.deepEqual(['Alpha_0.1.10', 'build-0081', 'v1.6.3', 'Alpha_v0.1', 'nightly', 'kitbash-build-5', 'musiqora-v0.2.2'].map(versionLabel), ['0.1.10', 'build 81', '1.6.3', '0.1', 'nightly', 'build 5', '0.2.2']);
});
