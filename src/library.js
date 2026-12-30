// Installs, updates, starts and removes games. No Electron in here, so it can be tested alone.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { unzip } = require('./unzip');
const { kind } = require('./catalog');

const fsp = fs.promises;
const LOCKED = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);

class Library extends EventEmitter {
  // store: { data, save() } where data = { installed, played, installDir }
  constructor({ store, releases, fetch, now = Date.now }) {
    super();
    Object.assign(this, { store, releases, fetch, now });
    this.jobs = new Map(); // id -> { phase, progress, ... }
    this.running = new Map(); // id -> stop function
  }

  get root() { return this.store.data.installDir; }
  dir(id) { return path.join(this.root, id); }
  installed(id) { return this.store.data.installed[id] || null; }

  status(item) {
    const played = this.store.data.played[item.id] || { seconds: 0, last: null };
    const job = this.jobs.get(item.id);
    const base = { played, running: this.running.has(item.id), job: job ? { ...job.view } : null };
    const k = kind(item);
    if (k === 'web' || k === 'development') return base;
    const release = this.releases.cached(item);
    if (k === 'android' || k === 'setup') return { ...base, release };
    const inst = this.installed(item.id);
    return { ...base, installed: inst, release, updateReady: !!(inst && release && release.tag !== inst.tag) };
  }

  changed(id) { this.emit('change', id); }

  async install(item) {
    if (kind(item) !== 'install') throw new Error(`${item.title} can't be installed on this computer.`);
    if (this.jobs.has(item.id)) return;
    if (this.running.has(item.id)) throw new Error(`Close ${item.title} before updating it.`);
    const abort = new AbortController();
    const job = { abort, view: { phase: 'preparing', progress: 0, got: 0, total: 0, speed: 0 } };
    this.jobs.set(item.id, job);
    this.changed(item.id);
    // An update keeps the folder that the installed copy is in.
    const before = this.installed(item.id);
    const home = before ? path.dirname(before.dir) : this.root;
    const final = path.join(home, item.id);
    const work = path.join(home, `.${item.id}.new`);
    const file = path.join(home, `.${item.id}.download`);
    try {
      const release = await this.releases.latest(item);
      if (!release) throw new Error(`There is no Windows download for ${item.title} yet.`);
      await fsp.mkdir(home, { recursive: true });
      await fsp.rm(work, { recursive: true, force: true });
      await this.checkSpace(home, release.asset);
      await this.download(item, release.asset, file, job);

      Object.assign(job.view, { phase: 'installing', progress: 0 });
      this.changed(item.id);
      await fsp.mkdir(work, { recursive: true });
      const isZip = /\.zip$/i.test(release.asset.name);
      const exe = isZip ? item.exe : release.asset.name;
      if (!exe) throw new Error(`The catalog doesn't say how to start ${item.title}.`);
      if (isZip) {
        await unzip(file, work, { signal: abort.signal, onProgress: (p) => this.progress(item.id, job, p) });
        await fsp.rm(file, { force: true });
      } else await fsp.rename(file, path.join(work, exe));
      if (!fs.existsSync(path.join(work, exe))) throw new Error(`The download doesn't contain ${path.basename(exe)}.`);
      abort.signal.throwIfAborted();
      await this.swap(work, final, item);
      this.store.data.installed[item.id] = { tag: release.tag, exe, dir: final, size: await folderSize(final), at: this.now() };
      this.store.save();
      this.emit('done', { id: item.id, title: item.title, updated: !!before });
    } catch (e) {
      await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
      await fsp.rm(file, { force: true }).catch(() => {});
      if (!abort.signal.aborted) throw e;
    } finally {
      this.jobs.delete(item.id);
      this.changed(item.id);
    }
  }

  cancel(id) { const j = this.jobs.get(id); if (j) j.abort.abort(new Error('Cancelled')); }

  progress(id, job, p) {
    job.view.progress = p;
    const t = this.now();
    if (t - (job.sent || 0) > 200 || p >= 1) { job.sent = t; this.changed(id); }
  }

  // A zip needs room for itself and for its contents, which are about 2.5 times as big.
  async checkSpace(dir, asset) {
    const s = await fsp.statfs(dir).catch(() => null);
    const need = asset.size * (/\.zip$/i.test(asset.name) ? 3.5 : 1.1);
    if (s && s.bavail * s.bsize < need) throw new Error(`Not enough disk space. This needs about ${Math.ceil(need / 1e8) / 10} GB free.`);
  }

  async download(item, asset, file, job) {
    const { signal } = job.abort;
    const res = await this.fetch(asset.url, { signal });
    if (!res.ok || !res.body) throw new Error(`The download failed with error ${res.status}. Try again in a moment.`);
    Object.assign(job.view, { phase: 'downloading', total: asset.size });
    const hash = crypto.createHash('sha256');
    const t0 = this.now();
    const lib = this;
    const meter = new Transform({
      transform(chunk, _enc, next) {
        hash.update(chunk);
        job.view.got += chunk.length;
        job.view.speed = job.view.got / Math.max(0.5, (lib.now() - t0) / 1000);
        lib.progress(item.id, job, Math.min(1, job.view.got / asset.size));
        next(null, chunk);
      }
    });
    await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(file), { signal });
    if (job.view.got !== asset.size) throw new Error('The download was cut off. Try again.');
    if (asset.digest && asset.digest !== `sha256:${hash.digest('hex')}`) throw new Error('The download was damaged on the way. Try again.');
  }

  // The old copy is moved aside first and put back if anything fails, so a failed
  // update never leaves the player without a working game.
  async swap(work, final, item) {
    const old = `${final}.old`;
    await fsp.rm(old, { recursive: true, force: true });
    try {
      if (fs.existsSync(final)) await retry(() => fsp.rename(final, old));
    } catch (e) {
      if (LOCKED.has(e.code)) throw new Error(`${item.title} is still in use. Close it, then update again.`);
      throw e;
    }
    try {
      await retry(() => fsp.rename(work, final));
    } catch (e) {
      if (fs.existsSync(old)) await fsp.rename(old, final);
      throw e;
    }
    await fsp.rm(old, { recursive: true, force: true }).catch(() => {});
  }

  async uninstall(item) {
    const inst = this.installed(item.id);
    if (!inst || this.jobs.has(item.id)) return;
    if (this.running.has(item.id)) throw new Error(`Close ${item.title} before uninstalling it.`);
    // Only ever delete the folder this launcher made for this game.
    if (path.basename(inst.dir) !== item.id) throw new Error('The install folder looks wrong, so nothing was deleted.');
    try {
      const doomed = `${inst.dir}.old`;
      await fsp.rm(doomed, { recursive: true, force: true });
      if (fs.existsSync(inst.dir)) { await retry(() => fsp.rename(inst.dir, doomed)); await fsp.rm(doomed, { recursive: true, force: true }); }
    } catch (e) {
      if (LOCKED.has(e.code)) throw new Error(`${item.title} is still in use. Close it, then uninstall again.`);
      throw e;
    }
    delete this.store.data.installed[item.id];
    this.store.save();
    this.changed(item.id);
  }

  async play(item) {
    if (this.running.has(item.id) || this.jobs.has(item.id)) return;
    const inst = this.installed(item.id);
    const exe = inst && path.join(inst.dir, inst.exe);
    if (!inst || !fs.existsSync(exe)) {
      delete this.store.data.installed[item.id];
      this.store.save();
      this.changed(item.id);
      throw new Error(`${item.title} is missing from its folder. Install it again.`);
    }
    const child = spawn(exe, [], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' });
    await new Promise((ok, no) => {
      child.once('spawn', ok);
      child.once('error', (e) => no(new Error(`${item.title} couldn't start (${e.code || e.message}).`)));
    });
    child.unref();
    const stop = this.startedPlaying(item.id);
    child.once('exit', stop);
  }

  // Returns the function to call when the game closes.
  startedPlaying(id) {
    const t0 = this.now();
    const p = this.store.data.played[id] || { seconds: 0, last: null };
    p.last = t0;
    this.store.data.played[id] = p;
    this.store.save();
    const stop = () => {
      if (!this.running.delete(id)) return;
      p.seconds += Math.round((this.now() - t0) / 1000);
      this.store.save();
      this.changed(id);
    };
    this.running.set(id, stop);
    this.changed(id);
    return stop;
  }

  // Remove what a crash or a closed laptop left behind, and put back a half-swapped game.
  async tidy(items) {
    for (const it of items) {
      if (kind(it) !== 'install') continue;
      const inst = this.installed(it.id);
      const home = inst ? path.dirname(inst.dir) : this.root;
      const final = path.join(home, it.id);
      if (inst && !fs.existsSync(final) && fs.existsSync(`${final}.old`)) await fsp.rename(`${final}.old`, final).catch(() => {});
      for (const p of [path.join(home, `.${it.id}.new`), path.join(home, `.${it.id}.download`), `${final}.old`]) {
        await fsp.rm(p, { recursive: true, force: true }).catch(() => {});
      }
    }
  }
}

// Antivirus often holds new files for a moment on Windows.
async function retry(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (!LOCKED.has(e.code) || i >= 5) throw e;
      await new Promise((r) => setTimeout(r, 150 * 2 ** i));
    }
  }
}

async function folderSize(dir) {
  let n = 0;
  for (const e of await fsp.readdir(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) n += (await fsp.stat(path.join(e.parentPath, e.name))).size;
  }
  return n;
}

module.exports = { Library };
