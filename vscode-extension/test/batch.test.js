'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {perform,validate,sha256,isReadOnly}=require('../src/core');
const {startServer}=require('../src/server');
const op=(action,args)=>({action,arguments:args});
const batch=(...operations)=>op('batch',{operations});
async function fixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'awb-batch-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100}));
  await fs.writeFile(path.join(root,'a.py'),'a=1');
  await fs.writeFile(path.join(root,'b.py'),'b=1');
  return root;
}
test('batch validates before execution and classifies only read-only batches as reads',()=>{
  const read=op('read_file',{path:'a.py'}),write=op('write_file',{path:'c.py',content:'c=1',expected_sha256:null});
  assert.equal(isReadOnly(validate(batch(read))),true);
  assert.equal(isReadOnly(validate(batch(read,write))),false);
  for(const invalid of [batch(),batch(...Array(25).fill(read)),batch(op('run_process',{program:'node',args:[]})),batch(batch(read)),batch(write,write),batch(op('read_file',{path:'../x'}))])assert.throws(()=>validate(invalid));
});
test('batch reads and writes several files with individual results',async t=>{
  const root=await fixture(t);
  const r=await perform(root,batch(op('read_file',{path:'a.py'}),op('read_file',{path:'b.py'})));
  assert.equal(r.completed,2);assert.equal(r.entries[0].output.content,'a=1');
  const w=await perform(root,batch(op('write_file',{path:'a.py',content:'a=2',expected_sha256:sha256('a=1')}),op('write_file',{path:'c.py',content:'c=1',expected_sha256:null})));
  assert.equal(w.completed,2);assert.equal(await fs.readFile(path.join(root,'a.py'),'utf8'),'a=2');
  assert.equal(await fs.readFile(path.join(root,'c.py'),'utf8'),'c=1');
});
test('stale write hash prevents all writes in preflight',async t=>{
  const root=await fixture(t);
  await assert.rejects(perform(root,batch(op('write_file',{path:'c.py',content:'c=1',expected_sha256:null}),op('write_file',{path:'b.py',content:'b=2',expected_sha256:sha256('stale')}))),/changed/);
  await assert.rejects(fs.stat(path.join(root,'c.py')),{code:'ENOENT'});
});
test('batch read failures and result cap are explicit',async t=>{
  const root=await fixture(t);
  await fs.writeFile(path.join(root,'large1.txt'),'a'.repeat(60*1024));
  await fs.writeFile(path.join(root,'large2.txt'),'b'.repeat(60*1024));
  const r=await perform(root,batch(op('read_file',{path:'missing.py'}),op('read_file',{path:'large1.txt'}),op('read_file',{path:'large2.txt'})));
  assert.equal(r.partial,true);assert.equal(r.entries[0].status,'error');assert.equal(r.entries[1].status,'success');assert.match(r.entries[2].error,/96 KiB/);
});
test('read-session approval never authorizes a batch containing writes',async t=>{
  const root=await fixture(t);let approvals=0;
  const s=await startServer({root,port:0,approve:async()=>{approvals++;return 'read-session';}});
  t.after(()=>s.stop());
  const send=body=>fetch('http://127.0.0.1:'+s.port+'/call',{method:'POST',headers:{Authorization:'Bearer '+s.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const read=batch(op('read_file',{path:'a.py'}),op('read_file',{path:'b.py'}));
  assert.equal((await send(read)).status,200);assert.equal((await send(read)).status,200);
  assert.equal((await send(batch(op('write_file',{path:'c.py',content:'c=1',expected_sha256:null})))).status,403);
  assert.equal(approvals,2);
});
