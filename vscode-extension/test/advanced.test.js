'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {perform,validate,sha256,resolve}=require('../src/core');
const {startServer}=require('../src/server');
const {createJobs}=require('../src/jobs');
const {checkRelease,newer}=require('../src/updates');
const {pairingUrl}=require('../src/browser');
const {createJournal}=require('../src/journal');
const op=(action,args)=>({action,arguments:args});
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'awb-advanced-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100}));return root;}
test('read line ranges from larger files and literal search skips hidden files',async t=>{
  const root=await fixture(t);await fs.writeFile(path.join(root,'large.py'),'line\n'.repeat(15000)+'find_this\n');await fs.writeFile(path.join(root,'.env'),'find_this');
  const r=await perform(root,op('read_lines',{path:'large.py',start_line:15000,end_line:15002}));assert.match(r.content,/find_this/);
  const m=await perform(root,op('search_code',{query:'find_this'}));assert.deepEqual(m.matches.map(x=>x.path),['large.py']);
});
test('move does not overwrite; deletion requires explicit trash integration',async t=>{
  const root=await fixture(t);await fs.writeFile(path.join(root,'a.py'),'x');await fs.writeFile(path.join(root,'b.py'),'y');
  const a={path:'a.py',destination:'b.py',expected_sha256:sha256('x')};
  await assert.rejects(perform(root,op('move_file',a)));assert.equal(await fs.readFile(path.join(root,'b.py'),'utf8'),'y');
  const moved=await perform(root,op('rename_file',{...a,destination:'c.py'}));assert.equal(moved.moved,true);
  await assert.rejects(perform(root,op('delete_file',{path:'c.py',expected_sha256:sha256('x')})),/Trash unavailable/);
  let trashed;await perform(root,op('delete_file',{path:'c.py',expected_sha256:sha256('x')}),undefined,()=>true,{trash:async p=>{trashed=p;await fs.unlink(p);}});assert.equal(path.basename(trashed),'c.py');
});
test('journal restores an unchanged file and refuses to replace external changes',async t=>{
  const root=await fixture(t);const file=path.join(root,'a.py');
  await fs.writeFile(file,'new');const readText=async f=>{const buf=await fs.readFile(f);return {sha256:sha256(buf),buf,mode:0o644};};
  const j=createJournal({root,resolve,readText,sha256,guard:()=>true});j.file('a.py',{buf:Buffer.from('old'),mode:0o644},sha256('new'));assert.equal((await j.rollback()).ok,true);assert.equal(await fs.readFile(file,'utf8'),'old');
  const k=createJournal({root,resolve,readText,sha256,guard:()=>true});k.file('a.py',null,sha256('new'));assert.equal((await k.rollback()).ok,false);
});
test('server receipts deduplicate requests and forbid reuse with other arguments',async t=>{
  const root=await fixture(t);let approvals=0;const s=await startServer({root,port:0,approve:async()=>{approvals++;return true;}});t.after(()=>s.stop());
  const post=(route,body)=>fetch('http://127.0.0.1:'+s.port+route,{method:'POST',headers:{Authorization:'Bearer '+s.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const call={id:'test-1',...op('write_file',{path:'a.py',content:'x',expected_sha256:null})};
  assert.equal((await post('/call',call)).status,200);assert.equal((await post('/call',call)).status,200);assert.equal(approvals,1);
  assert.equal((await post('/call',{...call,arguments:{...call.arguments,content:'y'}})).status,409);
  assert.equal((await (await post('/receipt',{id:call.id})).json()).state,'done');
  s.revokeReadAccess();assert.equal((await (await post('/receipt',{id:call.id})).json()).state,'withheld');
});
test('managed process captures output and supports bounded log cursors',async t=>{
  const root=await fixture(t);const jobs=createJobs({timeout:5000});t.after(()=>jobs.close());
  const j=jobs.start('node',['-e','console.log("hello")'],root);
  for(let i=0;i<100&&jobs.status(j.job_id).state==='running';i++)await new Promise(r=>setTimeout(r,30));
  const result=jobs.logs(j.job_id);assert.match(result.text,/hello/);assert.equal(result.exitCode,0);assert.equal(jobs.logs(j.job_id,result.next_cursor).text,'');
});
test('dynamic port and release checks use exact known destinations',async()=>{
  assert.match(pairingUrl('a'.repeat(32),'b'.repeat(64),49123),/#49123:/);
  assert.throws(()=>pairingUrl('a'.repeat(32),'b'.repeat(64),70000));
  assert.equal(newer('v0.10.0','0.9.9'),true);
  assert.equal(newer('v0.10.0-beta','0.9.9'),false);
  const release=await checkRelease('0.6.0',async()=>({ok:true,json:async()=>({tag_name:'v0.7.0',html_url:'https://example.invalid/'})}));
  assert.equal(release.url,'https://github.com/eugenevinsant-design/AI-Workspace-Bridge/releases/tag/v0.7.0');
});
