// Tests the backup against a real server.  Run:  node desktop/test-backup.js
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { backup, testConnection, winName } = require('./backup');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-s-')), dest = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-b-')), PORT = 18082, url = 'http://localhost:' + PORT;
const srv = spawn('node', [path.join(__dirname, '../server/server.js')], { env: Object.assign({}, process.env, { PASSWORD: 'pw', STORAGE: data, PORT }), stdio: 'inherit' });
const auth = { Authorization: 'Basic ' + Buffer.from('u:pw').toString('base64') };
const put = (p, body) => fetch(url + '/api/fs/file?path=' + encodeURIComponent(p), { method: 'PUT', headers: auth, body });
const W = process.platform !== 'win32'; // the Pi (Linux) can store names like what?.txt; a Windows test machine cannot
let n = 0; const ok = (c, m) => { assert(c, m); console.log('  ok -', m); n++; };
(async () => {
  await new Promise(r => setTimeout(r, 700));
  const big = require('crypto').randomBytes(3e6), text = Buffer.from('compress me '.repeat(10000));
  await put('top.txt', 'hi'); await put('Photos/2026/big.bin', big); await put('Photos/note.txt', text); if (W) await put('Weird/what?.txt', 'odd name');
  await fetch(url + '/api/fs/folder?path=Empty/Inside', { method: 'POST', headers: auth });
  await fetch(url + '/api/reminders', { method: 'POST', headers: auth, body: JSON.stringify({ title: 'r1', time: '2027-01-01T10:00:00Z' }) });

  let bad = false; try { await testConnection(url, 'nope'); } catch (e) { bad = /password/i.test(e.message); }
  ok(bad, 'wrong password is reported');
  ok((await testConnection(url, 'pw')).files === (W ? 4 : 3), 'connection test counts files');

  const prog = []; const r1 = await backup({ url, password: 'pw', dest, onProgress: p => prog.push(p) });
  ok(r1.total === (W ? 4 : 3) && r1.downloaded === r1.total && r1.failed.length === 0, 'first backup downloads every file');
  ok(fs.readFileSync(path.join(dest, 'files/Photos/2026/big.bin')).equals(big), 'binary file identical (decompressed)');
  ok(fs.readFileSync(path.join(dest, 'files/Photos/note.txt')).equals(text), 'text file identical');
  ok(fs.existsSync(path.join(dest, 'files/Empty/Inside')), 'empty folders are kept');
  if (W) ok(fs.readFileSync(path.join(dest, 'files/Weird/what_.txt'), 'utf8') === 'odd name', 'Windows-illegal characters are replaced');
  ok(JSON.parse(fs.readFileSync(path.join(dest, 'reminders.json'))).length === 1 && fs.readFileSync(path.join(dest, 'calendar.ics'), 'utf8').includes('SUMMARY:r1'), 'reminders.json and calendar.ics saved');
  ok(prog.length > 4 && prog[prog.length - 1].phase === 'done', 'progress is reported');

  const r2 = await backup({ url, password: 'pw', dest });
  ok(r2.downloaded === 0 && r2.skipped === r1.total, 'second backup skips unchanged files');
  await put('Photos/note.txt', 'changed'); await put('new.txt', 'new');
  const r3 = await backup({ url, password: 'pw', dest });
  ok(r3.downloaded === 2 && r3.skipped === r1.total - 1 && fs.readFileSync(path.join(dest, 'files/Photos/note.txt'), 'utf8') === 'changed', 'third backup fetches only changed + new files');
  await fetch(url + '/api/fs?path=top.txt', { method: 'DELETE', headers: auth });
  await backup({ url, password: 'pw', dest });
  ok(fs.existsSync(path.join(dest, 'files/top.txt')), 'file deleted on the Pi is KEPT in the backup');
  ok(!fs.readdirSync(path.join(dest, 'files')).some(f => f.endsWith('.pidrive-part')), 'no temp files left behind');
  ok(winName('CON') === '_CON' && winName('a.') === 'a_' && winName('ok.txt') === 'ok.txt', 'winName edge cases');

  const ac = new AbortController(); ac.abort();
  let cancelled = false; try { await backup({ url, password: 'pw', dest: dest + '-x', signal: ac.signal }); } catch (e) { cancelled = true; }
  ok(cancelled, 'cancel stops the backup');
  console.log('\nALL ' + n + ' BACKUP CHECKS PASSED'); done(0);
})().catch(e => { console.error('\nFAILED:', e); done(1); });
function done(c) { srv.kill(); [data, dest, dest + '-x'].forEach(d => fs.rmSync(d, { recursive: true, force: true })); process.exit(c); }
