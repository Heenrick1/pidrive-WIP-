// PiDrive: zero-dependency Node server. Everything is stored on the SD card.
// Every uploaded file is gzip-compressed on disk (name.ext -> name.ext.gz) and
// decompressed again on download. Folders are real folders on the SD card.
// Run:  PASSWORD=secret node server.js      (see ../README.md)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const zlib = require('zlib'), { pipeline, Transform } = require('stream');

const PORT = process.env.PORT || 80;
const PASS = process.env.PASSWORD || 'changeme';
const ROOT = process.env.STORAGE || '/home/pi/pidrive-data';
const MAX_UPLOAD = Number(process.env.MAX_UPLOAD) || 4000000000; // bytes; must stay under 4 GiB (gzip size trailer)
const FILES = path.join(ROOT, 'files'), DB = path.join(ROOT, 'reminders.json');
const GZ = '.gz';

fs.mkdirSync(FILES, { recursive: true });
let rem = [];
try { rem = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch (e) {}

// Write to a temp file then rename, so a power cut can't leave a half-written database.
const save = () => { fs.writeFileSync(DB + '.tmp', JSON.stringify(rem)); fs.renameSync(DB + '.tmp', DB); };
const json = (res, o, c) => { res.writeHead(c || 200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const dec = s => { try { return decodeURIComponent(s); } catch (e) { return s; } };
const ics = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const esc = s => String(s || '').replace(/([,;\\])/g, '\\$1').replace(/\r?\n/g, '\\n');
const passOk = pw => crypto.timingSafeEqual(crypto.createHash('sha256').update(pw).digest(), crypto.createHash('sha256').update(PASS).digest());

// ---- paths -----------------------------------------------------------------
// A user path like "Photos/2026/cat.jpg" becomes ["Photos","2026","cat.jpg"].
// No "." / ".." / empty parts are ever allowed, so nothing can escape the files folder.
class BadPath extends Error {}
function parts(p) {
  const segs = String(p || '').replace(/\\/g, '/').split('/').map(s => s.replace(/[\x00-\x1f]/g, '').trim()).filter(s => s !== '');
  segs.forEach(s => { if (s === '.' || s === '..' || s.length > 200) throw new BadPath('bad path'); });
  return segs;
}
// Folder names must not look like our storage suffixes.
function dirOk(segs) { return segs.every(s => !s.endsWith(GZ) && !s.endsWith('.part')); }
function abs(segs) {
  const f = path.join(FILES, ...segs);
  if (f !== FILES && !f.startsWith(FILES + path.sep)) throw new BadPath('bad path');
  return f;
}
const exists = f => { try { return fs.statSync(f); } catch (e) { return null; } };

// Original (uncompressed) size is stored in the last 4 bytes of a gzip file.
function origSize(f, stored) {
  if (stored < 18) return 0;
  const fd = fs.openSync(f, 'r');
  try { const b = Buffer.alloc(4); fs.readSync(fd, b, 0, 4, stored - 4); return b.readUInt32LE(0); } finally { fs.closeSync(fd); }
}
// Find a stored file: compressed (name.gz) or an older uncompressed one (name).
function locate(segs) {
  if (!segs.length) return null;
  const f = abs(segs), z = f + GZ;
  let s = exists(z); if (s && s.isFile()) return { f: z, gz: true, stored: s.size, size: origSize(z, s.size), mtime: s.mtime };
  s = exists(f);     if (s && s.isFile()) return { f, gz: false, stored: s.size, size: s.size, mtime: s.mtime };
  return null;
}
function listDir(segs) {
  const d = abs(segs), out = [];
  for (const n of fs.readdirSync(d)) {
    const f = path.join(d, n), s = exists(f); if (!s) continue;
    if (s.isDirectory()) out.push({ name: n, type: 'dir', mtime: s.mtime });
    else if (n.endsWith('.part')) continue;
    else if (n.endsWith(GZ)) out.push({ name: n.slice(0, -GZ.length), type: 'file', size: origSize(f, s.size), stored: s.size, mtime: s.mtime });
    else out.push({ name: n, type: 'file', size: s.size, stored: s.size, mtime: s.mtime });
  }
  return out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
}
function walk(segs, files, folders) {
  listDir(segs).forEach(e => {
    const p = segs.concat(e.name);
    if (e.type === 'dir') { folders.push(p.join('/')); walk(p, files, folders); }
    else files.push({ path: p.join('/'), size: e.size, stored: e.stored, mtime: e.mtime });
  });
}
function space() { try { const s = fs.statfsSync(FILES); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch (e) { return {}; } }

// ---- file operations -------------------------------------------------------
function upload(req, res, segs) {
  if (!segs.length || !dirOk(segs.slice(0, -1))) return json(res, { error: 'bad path' }, 400);
  const name = segs[segs.length - 1], dir = abs(segs.slice(0, -1));
  if (exists(path.join(dir, name)) && exists(path.join(dir, name)).isDirectory()) return json(res, { error: 'a folder has that name' }, 409);
  const len = Number(req.headers['content-length']);
  if (len > MAX_UPLOAD) return json(res, { error: 'file too big' }, 413);
  const sp = space(); if (sp.free !== undefined && len > sp.free) return json(res, { error: 'not enough space on the SD card' }, 507);
  fs.mkdirSync(dir, { recursive: true });
  const dst = path.join(dir, name + GZ), tmp = dst + '.part';
  let n = 0, tooBig = false;
  const count = new Transform({ transform(c, e, cb) { n += c.length; if (n > MAX_UPLOAD) { tooBig = true; return cb(new Error('too big')); } cb(null, c); } });
  pipeline(req, count, zlib.createGzip({ level: 5 }), fs.createWriteStream(tmp), err => {
    if (err) { try { fs.unlinkSync(tmp); } catch (e) {} if (!res.headersSent) json(res, { error: tooBig ? 'file too big' : 'upload failed' }, tooBig ? 413 : 500); return; }
    fs.renameSync(tmp, dst);
    try { fs.unlinkSync(path.join(dir, name)); } catch (e) {} // replace an older uncompressed copy
    json(res, { ok: 1, size: n, stored: fs.statSync(dst).size });
  });
}
// Types the browser may show in the page (thumbnails, previews). Everything else is always a download.
const INLINE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', pdf: 'application/pdf', txt: 'text/plain; charset=utf-8' };
function download(res, segs, inline) {
  const x = locate(segs); if (!x) return json(res, { error: 'not found' }, 404);
  const name = segs[segs.length - 1], mime = inline && INLINE[name.split('.').pop().toLowerCase()];
  res.writeHead(200, { 'Content-Type': mime || 'application/octet-stream', 'Content-Length': x.size, 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': (mime ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(name) });
  const src = fs.createReadStream(x.f);
  if (x.gz) pipeline(src, zlib.createGunzip(), res, err => { if (err) res.destroy(); });
  else pipeline(src, res, err => { if (err) res.destroy(); });
}
function remove(res, segs) {
  if (!segs.length) return json(res, { error: 'cannot delete the top folder' }, 400);
  const f = abs(segs), s = exists(f);
  if (s && s.isDirectory()) fs.rmSync(f, { recursive: true, force: true });
  else { [f, f + GZ].forEach(p => { try { fs.unlinkSync(p); } catch (e) {} }); }
  json(res, { ok: 1 });
}
function move(res, from, to) {
  if (!from.length || !to.length || !dirOk(to.slice(0, -1))) return json(res, { error: 'bad path' }, 400);
  const src = exists(abs(from)), isDir = !!(src && src.isDirectory());
  if (isDir && (!dirOk(to) || to.join('/') === from.join('/') || (to.join('/') + '/').startsWith(from.join('/') + '/'))) return json(res, { error: 'cannot move a folder into itself' }, 400);
  const pairs = isDir ? [[abs(from), abs(to)]] : (() => { const x = locate(from); return x ? [[x.f, abs(to) + (x.gz ? GZ : '')]] : []; })();
  if (!pairs.length) return json(res, { error: 'not found' }, 404);
  if (exists(abs(to)) || exists(abs(to) + GZ)) return json(res, { error: 'something with that name already exists there' }, 409);
  fs.mkdirSync(abs(to.slice(0, -1)), { recursive: true });
  fs.renameSync(pairs[0][0], pairs[0][1]);
  json(res, { ok: 1 });
}

// ---- password-guessing protection ------------------------------------------
// After MAX_FAILS wrong passwords from one address, that address is blocked for 10 minutes.
// Behind a tunnel on this same computer (Tailscale Funnel, Cloudflare Tunnel) the real address
// arrives in the X-Forwarded-For header, so we use that when the connection is from localhost.
const MAX_FAILS = Number(process.env.MAX_FAILS) || 10, BLOCK_MS = 10 * 60 * 1000;
const fails = new Map(); // address -> { n: wrong passwords in a row, t: time of the last one }
function clientIp(req) {
  const a = req.socket.remoteAddress || '';
  if (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1') {
    const x = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (x) return x;
  }
  return a;
}
setInterval(() => { const now = Date.now(); fails.forEach((f, k) => { if (now - f.t > BLOCK_MS) fails.delete(k); }); }, 60000).unref();

// ---- request routing -------------------------------------------------------
function handle(req, res) {
  const a = (req.headers.authorization || '').split(' ')[1] || '';
  const pw = Buffer.from(a, 'base64').toString().split(':').slice(1).join(':');
  const ip = clientIp(req), f = fails.get(ip), now = Date.now();
  if (f && f.n >= MAX_FAILS && now - f.t < BLOCK_MS) {
    res.writeHead(429, { 'Retry-After': Math.ceil((BLOCK_MS - (now - f.t)) / 1000) });
    return res.end('Too many wrong passwords. Try again in about 10 minutes.');
  }
  if (!passOk(pw)) {
    if (a && fails.size < 10000) fails.set(ip, { n: f && now - f.t < BLOCK_MS ? f.n + 1 : 1, t: now }); // asking for a login box is not a failure
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="PiDrive"' }); return res.end('Login required');
  }
  fails.delete(ip);

  const u = new URL(req.url, 'http://x'), p = u.pathname, m = req.method, q = k => u.searchParams.get(k);

  const page = { '/': 'index.html', '/index.html': 'index.html', '/drive': 'drive.html', '/drive.html': 'drive.html' }[p]; // classic and new-look pages
  if (page) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'public', page)).pipe(res);
  }

  // reminders
  if (p === '/api/reminders' && m === 'GET') return json(res, rem);
  if (p === '/api/reminders' && m === 'POST') {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 1e6) req.destroy(); });
    return req.on('end', () => {
      try {
        const o = JSON.parse(b);
        if (!o.title || !o.time) throw 0;
        const t = new Date(o.time); if (isNaN(t)) throw 0;
        const r = { id: crypto.randomBytes(6).toString('hex'), title: String(o.title), notes: String(o.notes || ''), time: t.toISOString(), file: parts(o.file).join('/') };
        // Calendar events are reminders with a little extra: an end time, or "all day" on a given date (YYYY-MM-DD).
        if (o.allDay) {
          const dd = new Date(Date.parse(o.day + 'T00:00:00Z'));
          if (!/^\d{4}-\d\d-\d\d$/.test(String(o.day)) || isNaN(dd) || dd.toISOString().slice(0, 10) !== o.day) throw 0; // rejects 2027-02-30
          r.allDay = true; r.day = o.day; // notification time (o.time) is 09:00 on that day, chosen by the app
        } else if (o.end) {
          const e = new Date(o.end); if (isNaN(e) || e < t) throw 0;
          r.end = e.toISOString();
        }
        rem.push(r); save(); json(res, r, 201);
      } catch (e) { json(res, { error: 'bad request' }, 400); }
    });
  }
  if (p.startsWith('/api/reminders/') && m === 'DELETE') {
    const id = p.split('/').pop();
    rem = rem.filter(r => r.id !== id); save(); return json(res, { ok: 1 });
  }

  // folder-aware file system (website + desktop app)
  if (p === '/api/fs' && m === 'GET') {
    const segs = parts(q('path')), d = exists(abs(segs));
    if (!d || !d.isDirectory()) return json(res, { error: 'not found' }, 404);
    return json(res, Object.assign({ path: segs.join('/'), items: listDir(segs) }, space()));
  }
  if (p === '/api/fs/tree' && m === 'GET') { const files = [], folders = []; walk([], files, folders); return json(res, Object.assign({ files, folders }, space())); }
  if (p === '/api/fs/folder' && m === 'POST') {
    const segs = parts(q('path'));
    if (!segs.length || !dirOk(segs)) return json(res, { error: 'bad folder name' }, 400);
    if (locate(segs)) return json(res, { error: 'a file has that name' }, 409);
    fs.mkdirSync(abs(segs), { recursive: true }); return json(res, { ok: 1 }, 201);
  }
  if (p === '/api/fs/file' && m === 'PUT') return upload(req, res, parts(q('path')));
  if (p === '/api/fs/file' && m === 'GET') return download(res, parts(q('path')), q('inline') === '1');
  if (p === '/api/fs' && m === 'DELETE') return remove(res, parts(q('path')));
  if (p === '/api/fs/move' && m === 'POST') return move(res, parts(q('from')), parts(q('to')));

  // original flat API (used by the iPhone app): the top folder only
  if (p === '/api/files' && m === 'GET') return json(res, listDir([]).filter(e => e.type === 'file'));
  if (p === '/api/files' && m === 'PUT') return upload(req, res, parts(path.basename(q('name') || '')));
  if (p.startsWith('/api/files/')) {
    const segs = parts(path.basename(dec(p.slice(11))));
    if (m === 'DELETE') { const x = segs.length && locate(segs); if (x) fs.unlinkSync(x.f); return json(res, { ok: 1 }); }
    if (m === 'GET') return download(res, segs);
  }

  if (p === '/calendar.ics') { // subscribe in iOS Calendar / Outlook: alerts fire natively
    let o = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//PiDrive//EN\r\nX-WR-CALNAME:PiDrive\r\n';
    rem.forEach(r => {
      const d8 = d => d.replace(/-/g, ''), next = d => new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
      const when = r.allDay // all-day events alert at 09:00 on the day
        ? 'DTSTART;VALUE=DATE:' + d8(r.day) + '\r\nDTEND;VALUE=DATE:' + d8(next(r.day))
        : 'DTSTART:' + ics(r.time) + '\r\nDTEND:' + ics(r.end || new Date(r.time).getTime() + 18e5);
      o += 'BEGIN:VEVENT\r\nUID:' + r.id + '@pidrive\r\nDTSTAMP:' + ics(Date.now()) + '\r\n' + when +
        '\r\nSUMMARY:' + esc(r.title) + '\r\nDESCRIPTION:' + esc(r.notes) +
        '\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:' + esc(r.title) + '\r\nTRIGGER:' + (r.allDay ? 'PT9H' : 'PT0S') + '\r\nEND:VALARM\r\nEND:VEVENT\r\n';
    });
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' });
    return res.end(o + 'END:VCALENDAR\r\n');
  }
  json(res, { error: 'not found' }, 404);
}

const server = http.createServer((req, res) => {
  try { handle(req, res); }
  catch (e) {
    if (e instanceof BadPath) return json(res, { error: 'bad path' }, 400);
    console.error(e); if (!res.headersSent) json(res, { error: 'server error' }, 500); else res.destroy();
  }
});
process.on('uncaughtException', e => console.error('uncaught:', e)); // a bad request must never take the server down
server.listen(PORT, '0.0.0.0', () => {
  console.log('PiDrive on port ' + PORT + ', storage ' + ROOT);
  if (PASS === 'changeme') console.warn('WARNING: the password is still "changeme". Set PASSWORD before using PiDrive.');
});
