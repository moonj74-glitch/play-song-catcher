const assert = require('node:assert/strict');
const { chromium } = require('./pw.js');
const fs = require('fs'), http = require('http'), path = require('path');
const root = path.resolve(__dirname, '..', 'song-catcher');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req,res) => {
  const rel = new URL(req.url, 'http://localhost').pathname;
  const f = path.resolve(root, '.' + (rel==='/' ? '/index.html' : rel));
  if (!f.startsWith(root+path.sep) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {'Content-Type': types[path.extname(f)] || 'application/octet-stream'});
  res.end(fs.readFileSync(f));
});
(async () => {
  const browser = await chromium.launch();
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const context = await browser.newContext({ serviceWorkers:'block', acceptDownloads:true });
    const a = await context.newPage(), b = await context.newPage(), errors = [];
    for (const p of [a,b]) {
      p.on('pageerror', e=>errors.push(e.message));
      await p.goto('http://127.0.0.1:'+server.address().port+'/');
      await p.waitForFunction(()=>window.SCCore?.db && SCCore.view==='home');
    }
    const id = await a.evaluate(async()=>{const s=SongLib.newSong({title:'Synthetic original',draft:'First draft'});await SCCore.store.put('songs',s);return s.id;});
    const open = p => p.evaluate(id=>SCCore.lib.openSong(id),id);
    const read = () => b.evaluate(id=>SCCore.store.get('songs',id),id);
    const save = p => p.evaluate(()=>SCCore.lib.saveSong());
    await open(a); await open(b);
    await b.locator('#wDraft').fill('Newer synthetic lyrics');
    assert.equal(await save(b),true);
    await a.locator('#wTitle').fill('Older tab title change');
    assert.equal(await save(a),false);
    assert.equal((await read()).draft,'Newer synthetic lyrics');
    assert.equal((await read()).title,'Synthetic original');
    assert.equal(await a.locator('#wSave').textContent(),'Not saved');
    assert.equal(await a.evaluate(()=>SCCore.navigate('songs')),false);
    assert.equal(await a.evaluate(()=>SCCore.lib.current.title),'Older tab title change');
    console.log('PASS conflicting writer edit preserves the newer lyrics and keeps the refused draft');
    const pending = a.waitForEvent('download');
    await a.getByRole('button',{name:'Download recovery song', exact:true}).click();
    const download = await pending, recovery=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
    assert.equal(recovery.song.title,'Older tab title change');
    assert.equal(recovery.song.draft,'First draft');
    console.log('PASS recovery song download contains the original refused title and draft');
    await a.reload(); await a.waitForFunction(()=>SCCore.db && SCCore.view==='home');
    await open(a);
    await b.evaluate(async id=>{const row=await SCCore.store.get('songs',id);row.verifiedAt=123;row.verifiedKey='synthetic';await SCCore.store.put('songs',row);},id);
    await a.locator('#wTitle').fill('Fresh title');
    assert.equal(await save(a),true);
    assert.equal((await read()).title,'Fresh title');
    assert.equal((await read()).draft,'Newer synthetic lyrics');
    assert.equal((await read()).verifiedAt,123);
    console.log('PASS current writer save preserves existing lyrics and newer check metadata');
    await b.evaluate(id=>SCCore.store.del('songs',id),id);
    await a.locator('#wDraft').fill('Synthetic draft after deletion');
    assert.equal(await save(a),false);
    assert.equal(await read(),undefined);
    assert.equal(await a.evaluate(()=>SCCore.lib.current.draft),'Synthetic draft after deletion');
    assert.equal(await a.evaluate(()=>SCCore.navigate('capture')),false);
    console.log('PASS deleted song is never resurrected and refused draft remains editable');
    assert.deepEqual(errors,[]);
    console.log('PASS no unhandled errors');
    console.log('ALL PASSED');
    await context.close();
  } finally { await browser.close(); server.close(); }
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});