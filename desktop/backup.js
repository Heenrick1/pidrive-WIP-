// PiDrive backup: copies every file (decompressed, in its folders) from the Pi to a folder on this PC.
// Plain Node, no Electron needed, so it can be tested on its own (see test-backup.js).
// It only ever ADDS or UPDATES files in the backup folder. It never deletes anything.
const fs = require('fs'), path = require('path');
const { Readable } = require('stream'), { pipeline } = require('stream/promises');

const authHeader = pw => 'Basic ' + Buffer.from('u:' + pw).toString('base64');

// Windows can't store  < > : " | ? *  or names ending in a dot/space, nor CON, NUL, COM1, ...
function winName(seg) {
  let s = seg.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '_');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(s)) s = '_' + s;
  return s || '_';
}
const localPath = (root, rel) => path.join(root, ...rel.split('/').map(winName));

async function api(base, pw, p, signal) {
  const r = await fetch(base + p, { headers: { Authorization: authHeader(pw) }, signal });
  if (r.status === 401) throw new Error('Wrong password');
  if (!r.ok) throw new Error('Server answered ' + r.status + ' for ' + p);
  return r;
}

// Quick check used by the Settings window.
async function testConnection(url, pw) {
  const base = url.replace(/\/+$/, '');
  const t = await (await api(base, pw, '/api/fs/tree')).json();
  return { files: t.files.length, folders: t.folders.length };
}

async function backup({ url, password, dest, onProgress = () => {}, signal }) {
  const base = url.replace(/\/+$/, '');
  const root = path.join(dest, 'files');
  const tree = await (await api(base, password, '/api/fs/tree', signal)).json();
  const total = tree.files.length, totalBytes = tree.files.reduce((a, f) => a + f.size, 0);
  const res = { total, totalBytes, downloaded: 0, skipped: 0, bytes: 0, failed: [] };

  fs.mkdirSync(root, { recursive: true });
  tree.folders.forEach(f => fs.mkdirSync(localPath(root, f), { recursive: true })); // keeps empty folders too

  let done = 0;
  for (const f of tree.files) {
    if (signal && signal.aborted) throw new Error('Cancelled');
    const dst = localPath(root, f.path), mtime = new Date(f.mtime);
    onProgress({ phase: 'files', done, total, current: f.path, bytes: res.bytes, totalBytes });
    try {
      let st = null; try { st = fs.statSync(dst); } catch (e) {}
      if (st && st.size === f.size && Math.abs(st.mtimeMs - mtime.getTime()) < 2000) { res.skipped++; }
      else {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        const r = await api(base, password, '/api/fs/file?path=' + encodeURIComponent(f.path), signal);
        const tmp = dst + '.pidrive-part';
        await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmp));
        if (fs.statSync(tmp).size !== f.size) { fs.unlinkSync(tmp); throw new Error('size mismatch'); }
        fs.renameSync(tmp, dst); fs.utimesSync(dst, mtime, mtime);
        res.downloaded++; res.bytes += f.size;
      }
    } catch (e) {
      if (signal && signal.aborted) throw new Error('Cancelled');
      res.failed.push({ path: f.path, error: e.message });
    }
    done++;
  }
  // reminders + calendar come along too
  onProgress({ phase: 'reminders', done, total, current: 'reminders', bytes: res.bytes, totalBytes });
  for (const [name, p] of [['reminders.json', '/api/reminders'], ['calendar.ics', '/calendar.ics']]) {
    try { fs.writeFileSync(path.join(dest, name), Buffer.from(await (await api(base, password, p, signal)).arrayBuffer())); }
    catch (e) { res.failed.push({ path: name, error: e.message }); }
  }
  onProgress({ phase: 'done', done: total, total, current: '', bytes: res.bytes, totalBytes });
  return res;
}

module.exports = { backup, testConnection, winName, localPath };
