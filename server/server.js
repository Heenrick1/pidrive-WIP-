// PiDrive: zero-dependency Node server. Everything is stored on the SD card.
// Run:  PASSWORD=secret node server.js      (see ../README.md)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const PORT = process.env.PORT || 80;
const PASS = process.env.PASSWORD || 'changeme';
const ROOT = process.env.STORAGE || '/home/pi/pidrive-data';
const FILES = path.join(ROOT, 'files');
const DB = path.join(ROOT, 'reminders.json');

fs.mkdirSync(FILES, { recursive: true });
let rem = [];
try { rem = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch (e) {}

// Write to a temp file then rename, so a power cut can't leave a half-written database.
const save = () => { fs.writeFileSync(DB + '.tmp', JSON.stringify(rem)); fs.renameSync(DB + '.tmp', DB); };

// Make a safe flat filename: no folders, no control characters, never "." or "..".
const safe = n => {
  const s = path.basename(String(n || '')).replace(/[\x00-\x1f]/g, '').trim();
  return (s === '.' || s === '..') ? '' : s;
};
// Decode %xx escapes without throwing on bad input.
const dec = s => { try { return decodeURIComponent(s); } catch (e) { return s; } };

const json = (res, o, c) => { res.writeHead(c || 200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const ics = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const esc = s => String(s || '').replace(/([,;\\])/g, '\\$1').replace(/\r?\n/g, '\\n');

// Constant-time password check.
const passOk = pw => {
  const a = crypto.createHash('sha256').update(pw).digest();
  const b = crypto.createHash('sha256').update(PASS).digest();
  return crypto.timingSafeEqual(a, b);
};

function handle(req, res) {
  const a = (req.headers.authorization || '').split(' ')[1] || '';
  const pw = Buffer.from(a, 'base64').toString().split(':').slice(1).join(':');
  if (!passOk(pw)) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="PiDrive"' }); return res.end('Login required'); }

  const u = new URL(req.url, 'http://x'), p = u.pathname, m = req.method;

  if (p === '/' || p === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'public/index.html')).pipe(res);
  }

  if (p === '/api/reminders' && m === 'GET') return json(res, rem);
  if (p === '/api/reminders' && m === 'POST') {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 1e6) req.destroy(); });
    return req.on('end', () => {
      try {
        const o = JSON.parse(b);
        if (!o.title || !o.time) throw 0;
        const t = new Date(o.time); if (isNaN(t)) throw 0;
        const r = { id: crypto.randomBytes(6).toString('hex'), title: String(o.title), notes: String(o.notes || ''), time: t.toISOString(), file: o.file ? safe(o.file) : '' };
        rem.push(r); save(); json(res, r, 201);
      } catch (e) { json(res, { error: 'bad request' }, 400); }
    });
  }
  if (p.startsWith('/api/reminders/') && m === 'DELETE') {
    const id = p.split('/').pop();
    rem = rem.filter(r => r.id !== id); save(); return json(res, { ok: 1 });
  }

  if (p === '/api/files' && m === 'GET') {
    const list = fs.readdirSync(FILES).filter(n => !n.endsWith('.part')).map(n => {
      const s = fs.statSync(path.join(FILES, n)); return { name: n, size: s.size, mtime: s.mtime };
    });
    return json(res, list);
  }
  if (p === '/api/files' && m === 'PUT') {
    const n = safe(u.searchParams.get('name'));
    if (!n) return json(res, { error: 'name' }, 400);
    const t = path.join(FILES, n + '.part'), w = fs.createWriteStream(t);
    const fail = () => { try { fs.unlinkSync(t); } catch (e) {} if (!res.headersSent) json(res, { error: 'upload failed' }, 500); };
    req.on('aborted', () => { w.destroy(); fail(); });
    w.on('error', fail);
    w.on('finish', () => { fs.renameSync(t, path.join(FILES, n)); json(res, { ok: 1 }); });
    return req.pipe(w);
  }
  if (p.startsWith('/api/files/')) {
    const n = safe(dec(p.slice(11)));
    const f = path.join(FILES, n);
    if (n && m === 'DELETE') { try { fs.unlinkSync(f); } catch (e) {} return json(res, { ok: 1 }); }
    if (n && m === 'GET' && fs.existsSync(f) && fs.statSync(f).isFile()) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(f).size,
        'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(n) });
      const s = fs.createReadStream(f); s.on('error', () => res.destroy()); return s.pipe(res);
    }
  }

  if (p === '/calendar.ics') { // subscribe in iOS Calendar / Outlook: alerts fire natively
    let o = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//PiDrive//EN\r\nX-WR-CALNAME:PiDrive\r\n';
    rem.forEach(r => {
      o += 'BEGIN:VEVENT\r\nUID:' + r.id + '@pidrive\r\nDTSTAMP:' + ics(Date.now()) + '\r\nDTSTART:' + ics(r.time) +
        '\r\nDTEND:' + ics(new Date(r.time).getTime() + 18e5) + '\r\nSUMMARY:' + esc(r.title) + '\r\nDESCRIPTION:' + esc(r.notes) +
        '\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:' + esc(r.title) + '\r\nTRIGGER:PT0S\r\nEND:VALARM\r\nEND:VEVENT\r\n';
    });
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' });
    return res.end(o + 'END:VCALENDAR\r\n');
  }
  json(res, { error: 'not found' }, 404);
}

const server = http.createServer((req, res) => {
  try { handle(req, res); } catch (e) { console.error(e); if (!res.headersSent) json(res, { error: 'server error' }, 500); else res.destroy(); }
});
// A bad request must never take the whole server down.
process.on('uncaughtException', e => console.error('uncaught:', e));
server.listen(PORT, '0.0.0.0', () => console.log('PiDrive on port ' + PORT + ', storage ' + ROOT));
