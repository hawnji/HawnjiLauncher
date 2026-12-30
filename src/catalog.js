// The catalog lists every game and program the launcher shows. A newer copy is read
// from GitHub at start, so adding a title doesn't need a new version of the launcher.
const CATEGORIES = ['browser', 'pc', 'mobile', 'software'];
const OWNER = 'hawnji';

const isText = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const isImage = (v) => typeof v === 'string' && /^images\/[\w-]+\.(png|jpe?g|webp)$/.test(v);

function safeRelativePath(p) {
  return isText(p, 200) && !/^[\\/]|:|\0/.test(p) && !p.split(/[\\/]/).includes('..');
}

// The catalog comes over the network and names programs to run, so anything outside
// the owner's own repositories and pages is dropped.
function checkItem(it) {
  if (!it || !/^[a-z0-9-]{1,40}$/.test(it.id)) return 'bad id';
  if (!CATEGORIES.includes(it.category)) return 'unknown category';
  if (!isText(it.title, 80) || !isText(it.tagline, 160) || !isText(it.about, 2000)) return 'missing text';
  if (!isImage(it.hero)) return 'bad hero image';
  if (!Array.isArray(it.screenshots) || !it.screenshots.every(isImage)) return 'bad screenshots';
  if (!Array.isArray(it.facts) || !it.facts.every((f) => Array.isArray(f) && f.length === 2 && f.every((x) => isText(x, 120)))) return 'bad facts';
  if (it.status !== undefined && it.status !== 'development') return 'unknown status';
  if (it.setup !== undefined && it.setup !== true) return 'bad setup flag';
  if (it.previews !== undefined && it.previews !== true) return 'bad previews flag';
  if (it.portrait !== undefined && it.portrait !== true) return 'bad portrait flag';
  const unlisted = it.status === 'development' && it.repo === undefined; // Its code is still private
  if (!unlisted && !new RegExp(`^${OWNER}/[\\w.-]+$`, 'i').test(it.repo)) return 'repository not allowed';
  if (it.status === 'development') return null; // Nothing to download or open yet
  if (it.category === 'browser') {
    let u; try { u = new URL(it.url); } catch { return 'bad address'; }
    if (u.protocol !== 'https:' || u.hostname !== `${OWNER}.github.io`) return 'address not allowed';
    return null;
  }
  if (it.tag !== undefined && !/^[\w][\w.-]{0,79}$/.test(it.tag)) return 'bad release tag';
  if (it.setup) return null; // Its GitHub page has the installer
  if (!isText(it.asset, 200)) return 'missing asset pattern';
  try { new RegExp(it.asset); } catch { return 'bad asset pattern'; }
  if (it.exe !== undefined && (!safeRelativePath(it.exe) || !/\.exe$/i.test(it.exe))) return 'bad exe path';
  return null;
}

function parseCatalog(data) {
  if (!data || data.format !== 1 || !Array.isArray(data.items)) throw new Error('This catalog format is not supported.');
  const seen = new Set();
  const items = [], dropped = [];
  for (const it of data.items) {
    const problem = checkItem(it) || (seen.has(it.id) ? 'duplicate id' : null);
    if (problem) dropped.push({ id: it && it.id, problem });
    else { seen.add(it.id); items.push(it); }
  }
  if (!items.length) throw new Error('The catalog is empty.');
  return { items, dropped, revision: Number.isInteger(data.revision) ? data.revision : 0 };
}

// What the launcher can do with a title: play it in a window, install it, only link to
// its Android download or its own Windows installer, or nothing yet.
function kind(it) {
  if (it.status === 'development') return 'development';
  if (it.setup) return 'setup';
  return { browser: 'web', mobile: 'android' }[it.category] || 'install';
}

module.exports = { parseCatalog, kind, safeRelativePath, CATEGORIES, OWNER };
