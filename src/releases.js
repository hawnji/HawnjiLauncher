// Reads the newest release of a repository from GitHub.
const { OWNER } = require('./catalog');
const FRESH_MS = 10 * 60 * 1000;

// A title names its own release with `tag` when several share one repository.
const keyOf = (item) => (item.tag ? `${item.repo}#${item.tag}` : item.repo);

class Releases {
  constructor({ fetch, cache, api = 'https://api.github.com', now = Date.now }) {
    Object.assign(this, { fetch, cache, api, now });
  }

  // GitHub allows 60 of these an hour per address without signing in. An unchanged
  // answer (304) doesn't count, and nothing is asked twice within ten minutes.
  async latest(item, { force = false } = {}) {
    const old = this.cache[keyOf(item)];
    if (old && !force && this.now() - old.at < FRESH_MS) return this.pick(item, old.release);
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'HawnjisJunk' };
    if (old && old.etag) headers['If-None-Match'] = old.etag;
    const res = await this.fetch(`${this.api}/repos/${item.repo}/releases/${item.tag ? `tags/${item.tag}` : 'latest'}`, { headers });
    if (res.status === 304 && old) { old.at = this.now(); return this.pick(item, old.release); }
    if (res.status === 404) return null;
    if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests from your network. Try again in an hour.');
    if (!res.ok) throw new Error(`GitHub answered with error ${res.status}.`);
    const r = await res.json();
    const release = {
      tag: r.tag_name, name: r.name || r.tag_name, date: r.published_at, notes: String(r.body || '').slice(0, 6000),
      assets: (r.assets || []).map((a) => ({ name: a.name, size: a.size, digest: a.digest || null, url: a.browser_download_url }))
    };
    this.cache[keyOf(item)] = { at: this.now(), etag: res.headers.get('etag'), release };
    return this.pick(item, release);
  }

  cached(item) {
    const c = this.cache[keyOf(item)];
    return c ? this.pick(item, c.release) : null;
  }

  pick(item, release) {
    const { assets, ...rest } = release;
    const re = new RegExp(item.asset);
    const asset = assets.find((a) => re.test(a.name) && this.allowed(a.url));
    return asset ? { ...rest, asset } : null;
  }

  allowed(url) {
    try {
      const u = new URL(url);
      return u.origin === 'https://github.com' && u.pathname.toLowerCase().startsWith(`/${OWNER}/`);
    } catch { return false; }
  }
}

// "Alpha_0.1.10" -> "0.1.10", "build-0081" -> "build 81", "musiqora-v1.6.3" -> "1.6.3"
function versionLabel(tag) {
  const build = /(?:^|-)build-0*(\d+)$/i.exec(tag);
  if (build) return `build ${build[1]}`;
  const num = /(\d+(?:\.\d+)+)/.exec(tag);
  return num ? num[1] : tag;
}

module.exports = { Releases, versionLabel };
