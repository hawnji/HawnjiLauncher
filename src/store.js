const fs = require('fs');
const path = require('path');

// One JSON file, written to a temporary name first so a crash can't leave half a file.
function openStore(file, defaults) {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') { try { fs.renameSync(file, `${file}.broken`); } catch { /* keep going with defaults */ } }
  }
  data = { ...defaults, ...data };
  return {
    data,
    save() {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1));
      fs.renameSync(`${file}.tmp`, file);
    }
  };
}

module.exports = { openStore };
