const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const yauzl = require('yauzl');

// Extracts a zip. yauzl itself refuses absolute paths and "..", and the check below
// makes sure that no entry can land outside the target folder.
function unzip(file, dir, { onProgress = () => {}, signal } = {}) {
  const root = path.resolve(dir);
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      let done = 0;
      const fail = (e) => { zip.close(); reject(e); };
      zip.on('error', fail);
      zip.on('end', resolve);
      zip.on('entry', async (entry) => {
        try {
          if (signal && signal.aborted) throw signal.reason;
          const target = path.resolve(root, entry.fileName);
          if (target !== root && !target.startsWith(root + path.sep)) throw new Error('The download contains an unsafe file path.');
          if (/\/$/.test(entry.fileName)) await fs.promises.mkdir(target, { recursive: true });
          else {
            await fs.promises.mkdir(path.dirname(target), { recursive: true });
            const stream = await new Promise((ok, no) => zip.openReadStream(entry, (e, s) => (e ? no(e) : ok(s))));
            await pipeline(stream, fs.createWriteStream(target), { signal });
          }
          onProgress(++done / zip.entryCount);
          zip.readEntry();
        } catch (e) { fail(e); }
      });
      zip.readEntry();
    });
  });
}

module.exports = { unzip };
