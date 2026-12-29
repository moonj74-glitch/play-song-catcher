// One explicitly cleared local archive source; never a scan or a real user browser profile.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { runJob } = require('../tools/song-catcher-batch.js');
const SongLib = require('../song-catcher/songs.js');
const { chromium } = require('./pw.js');

const root = path.resolve(__dirname, '../song-catcher');
const assets = new Set(['index.html','style.css','detect.js','songs.js','suite.js','tuner.js','app.js','archive-import.js','library.js','perform.js','manifest.webmanifest','icon.svg','icon-180.png','icon-192.png','icon-512.png','sw.js']);
const mime = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png' };
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const privatePath = p => path.isAbsolute(p) && !/(?:^|[\\/])(?:OneDrive(?: - [^\\/]*)?|Dropbox|iCloudDrive)(?:[\\/]|$)/i.test(p);
async function sourceHash(file) {
  const h = crypto.createHash('sha256');
  for await(const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
function comparison(rows, refs) {
  if (!Array.isArray(refs) || !refs.length) return { state:'PENDING_INDEPENDENT_TIMED_CHART_OR_EAR_REVIEW' };
  let matched=0, compared=0;
  for(const ref of refs){
    if(!Number.isFinite(ref.startSec) || !SongLib.parseChord(ref.chord))continue;
    const candidate=rows.find(r=>r.startSec<=ref.startSec && ref.startSec<r.endSec);
    const a=SongLib.parseChord(ref.chord), b=SongLib.parseChord(candidate?.chord||'');
    if(b && a.root===b.root && a.quality===b.quality)matched++;
    compared++;
  }
  return compared ? {state:'COMPARED_TO_SUPPLIED_TIMED_REFERENCE',matched,compared} : {state:'PENDING_VALID_TIMED_REFERENCE'};
}
const server = http.createServer((req,res)=>{
  let n;
  try { const u=new URL(req.url,'http://localhost'); n=decodeURIComponent(u.pathname.slice(1))||'index.html'; } catch { res.writeHead(400);res.end();return; }
  if(!assets.has(n)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',mime[path.extname(n)]||'application/octet-stream');res.setHeader('Cache-Control','no-cache');
  fs.createReadStream(path.join(root,n)).pipe(res);
});
async function main(manifestPath,outDir) {
  if(!manifestPath||!outDir||!privatePath(path.resolve(outDir))||path.resolve(outDir).startsWith(root+path.sep)) throw new Error('Select an explicit private nonsynced output directory');
  const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  if(manifest.schemaVersion!==1||!Array.isArray(manifest.jobs)||manifest.jobs.length!==1||typeof manifest.clearanceReference!=='string'||!manifest.clearanceReference.trim())throw new Error('A single authorized job and a clearance receipt reference are required');
  const job=manifest.jobs[0];
  if(typeof job.sourcePath!=='string'||!path.isAbsolute(job.sourcePath)||/^(?:\\\\|\/\/)/.test(job.sourcePath)||/(?:^|[\\/])OneDrive(?: - [^\\/]*)?(?:[\\/]|$)/i.test(job.sourcePath))throw new Error('Use one verified local non-OneDrive source');
  const before=await sourceHash(job.sourcePath);
  if(before!==job.sourceSha256.toLowerCase())throw new Error('Source fingerprint mismatch');
  const result=await runJob(job,path.resolve(outDir));
  const analysisPath=path.join(result.output,'analysis.json'), analysis=JSON.parse(fs.readFileSync(analysisPath,'utf8'));
  const browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
  let context;
  try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin='http://127.0.0.1:'+server.address().port;
    context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const p=await context.newPage();let scriptErrors=0;p.on('pageerror',()=>scriptErrors++);
    await p.goto(origin+'/');await p.waitForFunction(()=>window.SCCore?.db&&SCCore.view==='home');
    const id=await p.evaluate(async()=>{
      const s=SongLib.newSong({title:'Private pilot placeholder',draft:'Existing synthetic draft'});
      s.versions=[{id:'pre-pilot',label:'Existing synthetic version',at:1,text:'Existing synthetic performance'}];s.performVersionId='pre-pilot';
      await SCCore.store.put('songs',s);return s.id;
    });
    await p.evaluate(id=>SCCore.navigate('write',id),id);
    await p.waitForFunction(()=>SCCore.view==='write');
    await p.setInputFiles('#archiveAnalysisFile',analysisPath);
    await p.waitForFunction(()=>!document.querySelector('#archiveReview').hidden);
    let audition='PENDING_LARGE_SOURCE_OR_NO_BROWSER_AUDIO';
    if(fs.statSync(job.sourcePath).size<=128*1024*1024){
      await p.setInputFiles('#archiveAudioFile',job.sourcePath);
      await p.waitForFunction(()=>!document.querySelector('#archiveAudio').hidden);
      audition='SOURCE_SHA_VERIFIED_IN_BROWSER';
      try {
        await p.waitForFunction(()=>document.querySelector('#archiveAudio').readyState>=1,null,{timeout:6000});
        if(analysis.chordCandidates.length){
          const t=analysis.chordCandidates[0].startSec;
          await p.locator('#archiveChordRows .archive-review-row').first().getByRole('button',{name:'Listen here'}).click();
          await p.waitForFunction(t=>Math.abs(document.querySelector('#archiveAudio').currentTime-t)<1,t,{timeout:6000});
          await p.evaluate(()=>document.querySelector('#archiveAudio').pause());
          audition='SOURCE_SHA_AND_SEEK_VERIFIED_NO_LISTENING_ACCURACY_CLAIM';
        }
      }catch (_) { /* Browser decode is a separate test from verified source identity. */ }
    }
    await p.click('#archiveSave');await p.getByRole('button',{name:'Save separate version',exact:true}).click();
    await p.waitForFunction(()=>/Archive review saved/.test(document.querySelector('#archiveStatus').textContent));
    const saved=await p.evaluate(async id=>{
      const s=await SCCore.store.get('songs',id), files=await Promise.all(s.attachmentIds.map(f=>SCCore.store.get('files',f)));
      const review=JSON.parse(new TextDecoder().decode(files.find(f=>f.name.endsWith('review.json')).buf));
      return {draft:s.draft,perform:s.performVersionId,versions:s.versions.length,files:files.length,
        noteCount:review.notes.length,chordCount:review.chords.length,wordCount:review.lyrics.words.length,
        sourceSha:review.source.sha256,pathStored:Object.hasOwn(review.source,'path'),midi:review.midi.status,
        midiMatches:review.midi.originalDraftUnchanged ?? null};
    },id);
    const after=await sourceHash(job.sourcePath);
    const integrity=after===before&&saved.sourceSha===before&&!saved.pathStored&&saved.draft==='Existing synthetic draft'&&saved.perform==='pre-pilot'&&saved.versions===2&&saved.files>1&&saved.noteCount===analysis.melodyNotes.length&&saved.chordCount===analysis.chordCandidates.length&&saved.wordCount===analysis.lyrics.words.length&&scriptErrors===0;
    const covered=analysis.chordCandidates.filter(c=>c.chord!=='N').reduce((n,c)=>n+c.endSec-c.startSec,0);
    const duration=analysis.source.endSec-analysis.source.startSec;
    return {status:integrity?'PASS_PRIVATE_PILOT_DRAFT':'FAILED_INTEGRITY_CHECK',sourceUnchanged:after===before,sourceShaVerified:true,
      sourceDurationSec:Math.round(duration*1000)/1000,chordRows:saved.chordCount,melodyNotes:saved.noteCount,lyricWords:saved.wordCount,
      chordCoverageFraction:Math.min(1,Math.round(covered/duration*1000)/1000),lyricTiming:analysis.lyrics.status,
      method:analysis.method,reviewFlags:analysis.reviewFlags,midi:saved.midi,midiMatchesAdapter:saved.midiMatches,
      reference:comparison(analysis.chordCandidates,manifest.verifiedTimedChordReference),audition,syntheticPlaceholderPreserved:integrity,scriptErrors};
  }finally{if(context)await context.close();await browser.close();server.close();}
}
if(require.main===module){
  // Do not print source paths, audio-derived notes, chord labels, lyrics, or file-system errors from a private recording.
  main(process.argv[2],process.argv[3]).then(r=>{console.log(JSON.stringify(r,null,2));process.exitCode=r.status.startsWith('PASS')?0:1;}).catch(()=>{console.error('Private pilot failed; inspect the private job result and local clearance receipt. No raw source details emitted.');process.exitCode=1;});
}
module.exports={ main };
