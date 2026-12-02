// Self-test: starts the server on a temp folder and checks every feature.  Run: node server/test.js
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), assert = require('assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-')), PORT = 18080, B = 'http://localhost:' + PORT;
const auth = { Authorization: 'Basic ' + Buffer.from('u:pw').toString('base64') };
const srv = spawn('node', [path.join(__dirname, 'server.js')], { env: Object.assign({}, process.env, { PASSWORD: 'pw', STORAGE: dir, PORT, MAX_UPLOAD: 200000, MAX_FAILS: 4 }), stdio: 'inherit' });
const q = (p, o) => fetch(B + p, Object.assign({ headers: auth }, o));
const j = async (p, o) => (await q(p, o)).json();
const enc = encodeURIComponent;
let n = 0; const ok = (c, m) => { assert(c, m); console.log('  ok -', m); n++; };
(async () => {
  await new Promise(r => setTimeout(r, 700));
  ok((await fetch(B + '/api/fs')).status === 401, 'no password -> 401');
  ok((await fetch(B + '/api/fs', { headers: { Authorization: 'Basic ' + Buffer.from('u:bad').toString('base64') } })).status === 401, 'wrong password -> 401');

  const text = Buffer.from('hello pidrive '.repeat(5000)); // very compressible
  ok((await q('/api/fs/folder?path=' + enc('Docs/2026'), { method: 'POST' })).status === 201, 'create nested folder');
  const up = await j('/api/fs/file?path=' + enc('Docs/2026/note.txt'), { method: 'PUT', body: text });
  ok(up.ok && up.size === text.length && up.stored < text.length / 10, 'upload is compressed (' + up.size + ' -> ' + up.stored + ' bytes)');
  const disk = path.join(dir, 'files/Docs/2026/note.txt.gz');
  ok(fs.existsSync(disk) && zlib.gunzipSync(fs.readFileSync(disk)).equals(text), 'file on disk is gzip of the original');
  const dl = Buffer.from(await (await q('/api/fs/file?path=' + enc('Docs/2026/note.txt'))).arrayBuffer());
  ok(dl.equals(text), 'download is identical to upload');

  const top = await j('/api/fs');
  ok(top.items.length === 1 && top.items[0].type === 'dir' && top.items[0].name === 'Docs', 'top folder lists Docs');
  const sub = await j('/api/fs?path=Docs/2026');
  ok(sub.items[0].name === 'note.txt' && sub.items[0].size === text.length && sub.items[0].stored < sub.items[0].size, 'folder lists file with original + stored size');
  ok((await q('/api/fs?path=Nope')).status === 404, 'missing folder -> 404');

  const bin = Buffer.alloc(0); // empty file
  ok((await j('/api/fs/file?path=empty.bin', { method: 'PUT', body: bin })).ok, 'empty file uploads');
  ok((await (await q('/api/fs/file?path=empty.bin')).arrayBuffer()).byteLength === 0, 'empty file downloads');

  // iPhone-compatible flat API still works on the top folder
  await q('/api/files?name=' + enc('phone pic.txt'), { method: 'PUT', body: Buffer.from('from phone') });
  const flat = await j('/api/files');
  ok(Array.isArray(flat) && flat.some(f => f.name === 'phone pic.txt' && f.size === 10) && !flat.some(f => f.name === 'Docs'), 'legacy /api/files lists top-level files only');
  ok((await (await q('/api/files/' + enc('phone pic.txt'))).text()) === 'from phone', 'legacy download works');
  ok((await j('/api/files/' + enc('phone pic.txt'), { method: 'DELETE' })).ok && !(await j('/api/files')).some(f => f.name === 'phone pic.txt'), 'legacy delete works');

  // new-look page + inline previews (thumbnails) vs forced downloads
  const dr = await q('/drive'); ok(dr.status === 200 && (await dr.text()).includes('PiDrive'), '/drive serves the new-look page');
  await q('/api/fs/file?path=pic.png', { method: 'PUT', body: Buffer.from('89504e47', 'hex') });
  const inl = await q('/api/fs/file?path=pic.png&inline=1');
  ok(inl.headers.get('content-type') === 'image/png' && inl.headers.get('content-disposition').startsWith('inline') && inl.headers.get('x-content-type-options') === 'nosniff', 'images can be shown inline');
  await q('/api/fs/file?path=page.html', { method: 'PUT', body: '<script>alert(1)</script>' });
  const htm = await q('/api/fs/file?path=page.html&inline=1');
  ok(htm.headers.get('content-type') === 'application/octet-stream' && htm.headers.get('content-disposition').startsWith('attachment'), 'html files are never shown inline (always download)');
  await q('/api/fs?path=pic.png', { method: 'DELETE' }); await q('/api/fs?path=page.html', { method: 'DELETE' });

  // old uncompressed files (from the earlier version) are still readable
  fs.writeFileSync(path.join(dir, 'files/old.txt'), 'legacy');
  ok((await (await q('/api/fs/file?path=old.txt')).text()) === 'legacy', 'older uncompressed file still downloads');

  // move
  ok((await q('/api/fs/move?from=' + enc('empty.bin') + '&to=' + enc('Docs/empty.bin'), { method: 'POST' })).status === 200, 'move file into folder');
  ok((await j('/api/fs?path=Docs')).items.some(i => i.name === 'empty.bin'), 'moved file appears in folder');
  ok((await q('/api/fs/move?from=Docs&to=' + enc('Docs/2026/Docs'), { method: 'POST' })).status === 400, 'cannot move a folder into itself');
  ok((await q('/api/fs/move?from=Docs/empty.bin&to=' + enc('Docs/2026/note.txt'), { method: 'POST' })).status === 409, 'move onto existing name -> 409');
  ok((await q('/api/fs/move?from=Docs/2026&to=Archive', { method: 'POST' })).status === 200 && (await j('/api/fs?path=Archive')).items[0].name === 'note.txt', 'move a whole folder');

  // tree (used by backup)
  const tree = await j('/api/fs/tree');
  ok(tree.files.some(f => f.path === 'Archive/note.txt') && tree.folders.includes('Archive'), 'tree lists every file and folder');

  // reminders with an attachment path + calendar
  const r = await j('/api/reminders', { method: 'POST', body: JSON.stringify({ title: 'Dentist, 3pm; ok', time: '2027-01-05T15:00:00Z', file: 'Archive/note.txt' }) });
  ok(r.file === 'Archive/note.txt', 'reminder keeps attachment path');
  ok((await q('/api/reminders', { method: 'POST', body: '{"title":"x","time":"junk"}' })).status === 400, 'bad reminder -> 400');
  // calendar events: timed with an end, and all-day
  const ev = await j('/api/reminders', { method: 'POST', body: JSON.stringify({ title: 'Meeting', time: '2027-03-02T10:00:00Z', end: '2027-03-02T11:30:00Z' }) });
  ok(ev.end === '2027-03-02T11:30:00.000Z' && !ev.allDay, 'timed event keeps its end time');
  const ad = await j('/api/reminders', { method: 'POST', body: JSON.stringify({ title: 'Birthday', time: '2027-12-31T09:00:00Z', allDay: true, day: '2027-12-31' }) });
  ok(ad.allDay === true && ad.day === '2027-12-31', 'all-day event keeps its date');
  ok((await q('/api/reminders', { method: 'POST', body: JSON.stringify({ title: 'x', time: '2027-03-02T10:00:00Z', end: '2027-03-02T09:00:00Z' }) })).status === 400, 'end before start -> 400');
  ok((await q('/api/reminders', { method: 'POST', body: JSON.stringify({ title: 'x', time: '2027-03-02T10:00:00Z', allDay: true, day: '2027-02-30' }) })).status === 400, 'impossible all-day date -> 400');
  ok((await q('/api/reminders', { method: 'POST', body: JSON.stringify({ title: 'x', time: '2027-03-02T10:00:00Z', allDay: true }) })).status === 400, 'all-day without a date -> 400');
  const cal = await (await q('/calendar.ics')).text();
  ok(cal.includes('DTEND:20270302T113000Z') && cal.includes('DTSTART;VALUE=DATE:20271231') && cal.includes('DTEND;VALUE=DATE:20280101') && cal.includes('TRIGGER:PT9H'), 'calendar feed has event end times and all-day dates');
  await q('/api/reminders/' + ev.id, { method: 'DELETE' }); await q('/api/reminders/' + ad.id, { method: 'DELETE' });
  const ics = await (await q('/calendar.ics')).text();
  ok(ics.includes('SUMMARY:Dentist\\, 3pm\\; ok') && ics.includes('TRIGGER:PT0S'), 'calendar feed has event + alarm');
  ok((await j('/api/reminders/' + r.id, { method: 'DELETE' })).ok && (await j('/api/reminders')).length === 0, 'delete reminder');

  // attacks
  for (const bad of ['..', '../x', 'a/../../x', '%2e%2e/%2e%2e/etc/passwd']) {
    const s1 = (await q('/api/fs/file?path=' + bad, { method: 'PUT', body: 'evil' })).status;
    const s2 = (await q('/api/fs/file?path=' + bad)).status;
    ok([400, 404, 200].includes(s1) && [400, 404].includes(s2), 'path "' + bad + '" handled (' + s1 + '/' + s2 + ')');
  }
  ok((await q('/api/fs/file?path=a/%00b', { method: 'PUT', body: 'z' })).status === 200 && fs.existsSync(path.join(dir, 'files/a/b.gz')), 'control characters in names are stripped, file stays inside files/');
  ok(!fs.existsSync(path.join(dir, 'x')) && !fs.existsSync(path.join(dir, 'files/../x')) && !fs.existsSync('/tmp/x'), 'nothing written outside the files folder');
  ok((await q('/api/fs?path=..')).status === 400, '".." folder -> 400');
  ok((await q('/api/fs/folder?path=bad.gz', { method: 'POST' })).status === 400, 'folder name ending .gz refused');
  ok((await q('/api/fs/file?path=%zz')).status === 404, 'malformed %-escape does not crash');
  ok((await q('/api/fs', { method: 'DELETE' })).status === 400, 'cannot delete the top folder');
  ok((await q('/api/fs/file?path=Archive', { method: 'PUT', body: 'x' })).status === 409, 'cannot upload a file over a folder');

  // size limit (MAX_UPLOAD=200000 in this test)
  ok((await q('/api/fs/file?path=big.bin', { method: 'PUT', body: crypto_random(300000) })).status === 413, 'too-big upload -> 413');
  ok(!fs.readdirSync(path.join(dir, 'files')).some(f => f.startsWith('big')), 'no leftover files after refused upload');

  // delete file + folder
  ok((await j('/api/fs?path=Archive/note.txt', { method: 'DELETE' })).ok && !fs.existsSync(path.join(dir, 'files/Archive/note.txt.gz')), 'delete file');
  ok((await j('/api/fs?path=Docs', { method: 'DELETE' })).ok && !fs.existsSync(path.join(dir, 'files/Docs')), 'delete folder with contents');
  ok((await (await q('/api/fs/file?path=old.txt')).text()) === 'legacy', 'server still alive and serving');
  // password guessing: 4 wrong passwords block that address; others (by X-Forwarded-For via localhost) are unaffected
  const bad = ip => fetch(B + '/api/fs', { headers: { Authorization: 'Basic ' + Buffer.from('u:wrong').toString('base64'), 'X-Forwarded-For': ip } });
  const good = ip => fetch(B + '/api/fs', { headers: Object.assign({ 'X-Forwarded-For': ip }, auth) });
  for (let i = 0; i < 4; i++) ok((await bad('9.9.9.9')).status === 401, 'wrong password ' + (i + 1) + ' of 4 -> 401');
  const blocked = await good('9.9.9.9');
  ok(blocked.status === 429 && Number(blocked.headers.get('retry-after')) > 500, 'after 4 wrong passwords even the right one is refused (429)');
  ok((await good('8.8.8.8')).status === 200, 'a different address is not affected');
  ok((await fetch(B + '/api/fs', { headers: { 'X-Forwarded-For': '7.7.7.7' } })).status === 401 && (await good('7.7.7.7')).status === 200, 'asking for the login box does not count as a failure');
  await bad('6.6.6.6'); await bad('6.6.6.6'); await bad('6.6.6.6'); ok((await good('6.6.6.6')).status === 200, 'a correct password resets the counter');
  await bad('6.6.6.6'); await bad('6.6.6.6'); await bad('6.6.6.6'); ok((await good('6.6.6.6')).status === 200, 'counter reset really did start from zero');
  console.log('\nALL ' + n + ' CHECKS PASSED'); done(0);
})().catch(e => { console.error('\nFAILED:', e.message); done(1); });
function crypto_random(n) { return require('crypto').randomBytes(n); }
function done(c) { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(c); }
