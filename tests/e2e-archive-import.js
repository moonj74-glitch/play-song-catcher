// Integration of a real adapter output with disposable Song Catcher saves. Synthetic audio and lyrics only.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { chromium } = require('./pw.js');
const { runJob } = require('../tools/song-catcher-batch.js');
const archive = require('../song-catcher/archive-import.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-archive-ui-'));
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const sr = 22050, frames = Math.round(9.5 * sr);
const channels = [new Float32Array(frames), new Float32Array(frames)], voice = new Float32Array(frames);
const progression = [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50]];
function tone(target, midi, start, end, gain) {
  const f = 440 * 2 ** ((midi - 69) / 12);
  for (let i = Math.round(start * sr); i < Math.round(end * sr); i++) {
    const t = i / sr, env = Math.max(0, Math.min(1, (t - start) / .02, (end - t) / .02));
    target[i] += gain * env * (Math.sin(2 * Math.PI * f * t) + .15 * Math.sin(4 * Math.PI * f * t));
  }
}
progression.forEach(([a,b,c], i) => {
  const t = 1.2 + i * 2;
  tone(channels[0], a, t, t + 2, .24); tone(channels[0], c, t, t + 2, .24); tone(channels[1], b, t, t + 2, .24);
  for (const [j, note] of [b+12,c+12,b+12,a+12].entries()) tone(voice, note, t + .05 + j * .5, t + .43 + j * .5, .17);
});
const buffer = Buffer.alloc(44 + frames * 4);
buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length-8,4); buffer.write('WAVEfmt ',8);
buffer.writeUInt32LE(16,16); buffer.writeUInt16LE(1,20); buffer.writeUInt16LE(2,22);
buffer.writeUInt32LE(sr,24); buffer.writeUInt32LE(sr*4,28); buffer.writeUInt16LE(4,32); buffer.writeUInt16LE(16,34);
buffer.write('data',36); buffer.writeUInt32LE(buffer.length-44,40);
for (let i=0;i<frames;i++) for (let c=0;c<2;c++) buffer.writeInt16LE(Math.round(Math.max(-1,Math.min(1,channels[c][i]+voice[i]))*32767),44+i*4+c*2);
const source = path.join(root,'synthetic.wav'); fs.writeFileSync(source,buffer);
const sha = digest(buffer);
const job = { assetId:'synthetic-ui', sourcePath:source, sourceSha256:sha, audioKind:'mix',exportMidi:true,
  segment:{startSec:1,endSec:9.4}, lyrics:{locator:'synthetic:words',timing:'verified',text:'Clear sky\nsoft glow',words:[
    {text:'Clear',startSec:1.7},{text:'sky',startSec:3.7},{text:'soft',startSec:5.7},{text:'glow',startSec:7.7}
  ]}, facts:{key:{value:'C',source:'synthetic fixture'},bpm:{value:120,source:'synthetic fixture'},meter:{value:4,source:'synthetic fixture'}} };
let count=0;
function check(value,label) { assert.ok(value,label); console.log('PASS '+label); count++; }
(async()=>{
  const receipt = await runJob(job,path.join(root,'results'));
  const analysisPath = path.join(receipt.output,'analysis.json'), raw = JSON.parse(fs.readFileSync(analysisPath));
  const parsed = archive.parseAnalysis(JSON.stringify(raw)), initial = archive.makeReview(parsed);
  check(initial.review.midi.originalDraftUnchanged === true, 'Browser module reproduces the adapter draft MIDI exactly from verified inputs');
  check(initial.chart.includes('[C]Clear [Am]sky [F]soft [G]glow'), 'Verified adapter words and chords generate the expected chart');
  const wrong = {...raw,assetId:'changed'};
  assert.throws(()=>archive.parseAnalysis(JSON.stringify(wrong)),/checksum/);
  check(true,'Modified adapter JSON is refused even when structurally valid');
  const untimed = JSON.parse(JSON.stringify(raw));
  untimed.lyrics = {status:'UNALIGNED',words:[],providedText:'Supplied untimed line.\nSecond line.'};
  delete untimed.analysisSha256;untimed.analysisSha256=digest(Buffer.from(JSON.stringify(untimed)));
  const untimedReview=archive.makeReview(archive.parseAnalysis(JSON.stringify(untimed)));
  check(untimedReview.chart.includes('{c: Supplied lyric/transcript text - unaligned}\nSupplied untimed line.\nSecond line.') && !/\[[^\]]+\]Supplied/.test(untimedReview.chart),'Untimed supplied words remain intact and separate from the timestamped chord list');
  const invalid = JSON.parse(JSON.stringify(raw)); invalid.chordCandidates[0].startSec=-5;
  delete invalid.analysisSha256;invalid.analysisSha256=digest(Buffer.from(JSON.stringify(invalid)));
  assert.throws(()=>archive.parseAnalysis(JSON.stringify(invalid)),/source times/);
  check(true,'Invalid chord time is refused even with a recomputed checksum');
  const url = process.env.SC_URL;
  if (!url) throw new Error('Run this integration through tests/run-all.js');
  const browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
  try {
    const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block',viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const errors=[];
    const open=async ctx=>{
      const p=await ctx.newPage(); p.on('pageerror', e=>errors.push(e.message));p.on('dialog',d=>d.accept());
      await p.goto(url);await p.waitForFunction(()=>window.SCCore?.db && SCCore.view==='home' && window.SCArchiveImport);
      return p;
    };
    const p=await open(context);
    await p.setInputFiles('#fileAudio',source);
    await p.waitForFunction(()=>window.SongCatcher?.cur?.idea?.analyzedAt>0 && document.querySelector('#progress').hidden,null,{timeout:60000});
    const id=await p.evaluate(()=>SongCatcher.cur.idea.id);
    const idSong=await p.evaluate(async id=>{
      const s=SongLib.newSong({title:'Synthetic original',draft:'[D]Existing draft',recordingIds:[id]});
      s.versions=[{id:'original-version',label:'Original performance',at:1,text:'[D]Original performance'}];s.performVersionId='original-version';
      await SCCore.store.put('songs',s);return s.id;
    },id);
    const getSong=page=>page.evaluate(id=>SCCore.store.get('songs',id),idSong);
    const originalAudio=await p.evaluate(async id=>SC.sha256(new Uint8Array((await SCCore.store.get('audio',id)).buf)),id);
    const originalSong=await getSong(p);
    await p.evaluate(id=>SCCore.navigate('write',id),idSong);
    await p.waitForFunction(()=>SCCore.view==='write');
    await p.setInputFiles('#archiveAnalysisFile',{name:'tampered.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(wrong))});
    await p.waitForFunction(()=>/Import refused.*checksum/.test(document.querySelector('#archiveStatus').textContent));
    check(await p.isHidden('#archiveReview'),'Malformed analysis does not enter review or mutate a song');
    await p.setInputFiles('#archiveAnalysisFile',analysisPath);
    await p.waitForFunction(()=>!document.querySelector('#archiveReview').hidden);
    check((await p.textContent('#archiveChart')).includes('[C]Clear [Am]sky [F]soft [G]glow'),'Real local adapter result opens in the Write interface');
    check(JSON.stringify(await getSong(p))===JSON.stringify(originalSong),'Preview does not save any chart or change the original song');
    await p.click('#archiveSave'); await p.locator('#modal').getByRole('button',{name:'Cancel',exact:true}).click();
    await p.waitForFunction(()=>/Archive save not confirmed/.test(document.querySelector('#archiveStatus').textContent));
    check(JSON.stringify(await getSong(p))===JSON.stringify(originalSong) && await p.isVisible('#archiveReview'),'Cancelling save leaves the song untouched and the analysis available');
    const bound=await p.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
    check(bound.scroll<=bound.viewport+1,'Archive review fits a 390-point phone viewport without page overflow');
    await p.setInputFiles('#archiveAudioFile',{name:'wrong.wav',mimeType:'audio/wav',buffer:Buffer.from('wrong bytes')});
    await p.waitForFunction(()=>/does not match/.test(document.querySelector('#archiveStatus').textContent));
    check(await p.isHidden('#archiveAudio'),'Incorrect audition audio is refused');
    await p.setInputFiles('#archiveAudioFile',source);
    await p.waitForFunction(()=>!document.querySelector('#archiveAudio').hidden && document.querySelector('#archiveAudio').readyState>=1);
    check(await p.isVisible('#archiveAudio'),'Only exact original SHA-256 unlocks read-only audition');
    const rowIndex=raw.chordCandidates.findIndex(c=>c.chord==='C');
    const chord=p.locator('#archiveChordRows [data-row="'+rowIndex+'"] input').nth(2);
    await chord.fill('Dm');await chord.dispatchEvent('change');
    await p.waitForFunction(()=>document.querySelector('#archiveChart').textContent.includes('[Dm]Clear'));
    check((await p.textContent('#archiveChart')).includes('[Dm]Clear'),'Edited chord immediately realigns at the verified lyric onset');
    await p.locator('#archiveChordRows [data-row="'+rowIndex+'"] button:has-text("Listen here")').click();
    await p.waitForFunction(t=>Math.abs(document.querySelector('#archiveAudio').currentTime-t)<1,raw.chordCandidates[rowIndex].startSec,{timeout:5000});
    await p.evaluate(()=>document.querySelector('#archiveAudio').pause());
    check(true,'Row audition seeks to the original source-relative time');
    await p.locator('details:has(#archiveNoteRows) > summary').click();
    const note=p.locator('#archiveNoteRows [data-row="0"] input').nth(2);
    const editedMidi=raw.melodyNotes[0].midi+1;
    await note.fill(String(editedMidi)); await note.dispatchEvent('change');
    check(await p.isEnabled('#archiveSave'),'Edited melody remains eligible for a separate draft save');
    await p.click('#archiveSave');await p.getByRole('button',{name:'Save separate version',exact:true}).click();
    await p.waitForFunction(()=>/Archive review saved/.test(document.querySelector('#archiveStatus').textContent));
    const saved=await getSong(p);
    check(saved.draft===originalSong.draft && saved.performVersionId===originalSong.performVersionId && saved.title===originalSong.title && JSON.stringify(saved.recordingIds)===JSON.stringify(originalSong.recordingIds),'Save preserves existing draft, performance choice, title and recording links');
    check(saved.versions.length===2 && saved.versions[1].text.includes('[Dm]Clear') && saved.attachmentIds.length===3,'Separate draft version and three review attachments are saved');
    const details=await p.evaluate(async ids=>{
      const files=await Promise.all(ids.map(id=>SCCore.store.get('files',id)));
      const record=files.find(f=>f.name.endsWith('review.json'));
      const midi=files.find(f=>f.name.endsWith('melody.mid'));
      const review=JSON.parse(new TextDecoder().decode(record.buf));
      return { review, midiHash:SC.sha256(new Uint8Array(midi.buf)), midiHeader:new TextDecoder().decode(new Uint8Array(midi.buf).subarray(0,4)) };
    },saved.attachmentIds);
    check(details.review.notes[0].midi===editedMidi && details.review.chords.some(c=>c.chord==='Dm') && details.review.editProvenance.chordRowsChanged && details.review.editProvenance.melodyRowsChanged,'Saved review keeps edited note and chord rows with explicit edit provenance');
    check(details.review.lyrics.providedText==='Clear sky\nsoft glow','Original supplied lyric line breaks are preserved in the review attachment');
    check(!Object.hasOwn(details.review.source,'path') && details.review.source.sha256===sha,'Saved review retains source fingerprint without disclosing the physical recording path');
    check(details.midiHeader==='MThd' && details.midiHash===details.review.midi.sha256 && details.review.midi.originalDraftUnchanged===false,'Corrected MIDI is regenerated, labeled draft, and hash checked');
    check(await p.isDisabled('#archiveSave'),'Repeated press on the same saved draft is disabled');
    check(await p.evaluate(async id=>SC.sha256(new Uint8Array((await SCCore.store.get('audio',id)).buf)),id)===originalAudio,'Original captured recording bytes are identical after the import and audition');
    // Reopen a fresh copy of the same result and reproduce the edits, then save again.
    await p.setInputFiles('#archiveAnalysisFile',analysisPath);
    await p.waitForFunction(()=>!document.querySelector('#archiveReview').hidden);
    const sameChord=p.locator('#archiveChordRows [data-row="'+rowIndex+'"] input').nth(2);
    await sameChord.fill('Dm');await sameChord.dispatchEvent('change');
    const n2=p.locator('#archiveNoteRows [data-row="0"] input').nth(2);
    if (!(await n2.isVisible())) await p.locator('details:has(#archiveNoteRows) > summary').click();
    await n2.fill(String(editedMidi));await n2.dispatchEvent('change');
    await p.click('#archiveSave'); await p.getByRole('button',{name:'Save separate version',exact:true}).click();
    await p.waitForFunction(()=>/Archive review saved/.test(document.querySelector('#archiveStatus').textContent));
    const repeated=await getSong(p);
    check(repeated.versions.length===2 && repeated.attachmentIds.length===3,'Re-importing the exact edited review creates no duplicate version or files');
    // Simulate a full device while adding attachments. The song and files must roll back together.
    await p.setInputFiles('#archiveAnalysisFile',analysisPath);
    await p.waitForFunction(()=>!document.querySelector('#archiveReview').hidden);
    const failedChord=p.locator('#archiveChordRows [data-row="'+rowIndex+'"] input').nth(2);
    await failedChord.fill('Em');await failedChord.dispatchEvent('change');
    await p.evaluate(()=>{window.__archiveAdd=IDBObjectStore.prototype.add;IDBObjectStore.prototype.add=function(...args){if(this.name==='files')throw new DOMException('Synthetic quota failure','QuotaExceededError');return window.__archiveAdd.apply(this,args);};});
    await p.click('#archiveSave');await p.getByRole('button',{name:'Save separate version',exact:true}).click();
    await p.waitForFunction(()=>/Archive save not confirmed/.test(document.querySelector('#archiveStatus').textContent));
    await p.evaluate(()=>{IDBObjectStore.prototype.add=window.__archiveAdd;});
    const failedSave=await getSong(p);
    check(failedSave.versions.length===2 && failedSave.attachmentIds.length===3 && (await p.evaluate(()=>SCCore.store.all('files'))).length===3 && await p.isVisible('#archiveReview'),'Storage failure rolls back song version and every new attachment, retaining the preview');
    // A different review may not overwrite a newer song in another tab.
    await p.setInputFiles('#archiveAnalysisFile',analysisPath);
    await p.waitForFunction(()=>!document.querySelector('#archiveReview').hidden);
    const change=p.locator('#archiveChordRows [data-row="'+rowIndex+'"] input').nth(2);
    await change.fill('G7');await change.dispatchEvent('change');
    const other=await open(context);
    await other.evaluate(async id=>{const s=await SCCore.store.get('songs',id);s.draft='Newer synthetic other-tab draft';await SCCore.store.put('songs',s);},idSong);
    await p.click('#archiveSave');await p.getByRole('button',{name:'Save separate version',exact:true}).click();
    await p.waitForFunction(()=>/Archive save not confirmed/.test(document.querySelector('#archiveStatus').textContent));
    const conflict=await getSong(p);
    check(conflict.draft==='Newer synthetic other-tab draft' && conflict.versions.length===2 && conflict.attachmentIds.length===3 && await p.isVisible('#archiveReview'),'Stale-tab conflict preserves newer draft and all files, with unsaved review still visible');
    // Reload the current saved state, then back it up and restore into a separate fresh profile.
    await p.reload();await p.waitForFunction(()=>SCCore.db && SCCore.view==='home');
    const download=p.waitForEvent('download');await p.click('#btnBackup');
    const backup=path.join(root,'synthetic-backup.json');await (await download).saveAs(backup);
    const fresh=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
    const q=await open(fresh);await q.setInputFiles('#fileRestore',backup);
    await q.waitForFunction(()=>/Restore finished/.test(document.querySelector('#notice').textContent),null,{timeout:30000});
    const restored=await q.evaluate(id=>SCCore.store.get('songs',id),idSong);
    check(restored.draft===conflict.draft && restored.performVersionId===originalSong.performVersionId && restored.versions.length===2 && restored.attachmentIds.length===3,'Fresh restore preserves the separate archive version, draft, performance selection and links');
    const restoredData=await q.evaluate(async ([song,id])=>{
      const s=await SCCore.store.get('songs',song), all=await Promise.all(s.attachmentIds.map(i=>SCCore.store.get('files',i)));
      const midi=all.find(f=>f.name.endsWith('melody.mid'));
      return { midiHash:SC.sha256(new Uint8Array(midi.buf)), audioHash:SC.sha256(new Uint8Array((await SCCore.store.get('audio',id)).buf)) };
    },[idSong,id]);
    check(restoredData.midiHash===details.midiHash && restoredData.audioHash===originalAudio,'Restored draft MIDI and original recording match their exact bytes');
    check(digest(fs.readFileSync(source))===sha,'Original synthetic WAV on disk is unchanged');
    check(errors.length===0,'No browser script errors');
    await fresh.close();await context.close();
  } finally { await browser.close(); }
  const pilotManifest=path.join(root,'synthetic-pilot.json');
  fs.writeFileSync(pilotManifest,JSON.stringify({schemaVersion:1,clearanceReference:'Synthetic fixture only',jobs:[job],verifiedTimedChordReference:[{startSec:1.7,chord:'C'},{startSec:3.7,chord:'Am'},{startSec:5.7,chord:'F'},{startSec:7.7,chord:'G'}]}));
  const pilot=await require('./e2e-archive-pilot.js').main(pilotManifest,path.join(root,'pilot-results'));
  check(pilot.status==='PASS_PRIVATE_PILOT_DRAFT'&&pilot.reference.matched===4&&pilot.reference.compared===4&&pilot.sourceUnchanged&&pilot.midiMatchesAdapter===true,'One-recording private pilot harness works end to end on a synthetic cleared fixture and known timed chart');
  console.log(count+' checks passed. ALL PASSED');
})().catch(error=>{ console.error(error);process.exitCode=1; }).finally(()=>{
  if(path.dirname(root)===path.resolve(os.tmpdir()) && path.basename(root).startsWith('sc-archive-ui-')) fs.rmSync(root,{recursive:true,force:true});
});
