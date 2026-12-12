'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {perform,validate,isReadOnly,sha256}=require('../src/core');
const {startServer}=require('../src/server');
const op=(action,args)=>({action,arguments:args});
const batch=(...operations)=>op('batch',{operations});
async function fixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'awb-folders-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100}));
  return root;
}
test('creates nested directories and files in one approved batch',async t=>{
  const root=await fixture(t);
  const r=await perform(root,batch(op('create_directory',{path:'tests/unit'}),op('write_file',{path:'tests/unit/test_a.py',content:'x=1',expected_sha256:null}),op('list_tree',{path:'.',depth:3})));
  assert.equal(r.completed,3);
  assert.equal(await fs.readFile(path.join(root,'tests/unit/test_a.py'),'utf8'),'x=1');
  assert.deepEqual(r.entries[2].output.entries.map(x=>x.path),['tests','tests/unit','tests/unit/test_a.py']);
  assert.equal((await perform(root,op('create_directory',{path:'tests/unit'}))).already_exists,true);
});
test('invalid path, hidden folder and invalid tree limits are rejected',()=>{
  for(const p of ['.','../outside','.awb_sync/test','a/.env/x','C:/x','a/CON','a//b'])assert.throws(()=>validate(op('create_directory',{path:p})));
  for(const args of [{depth:0},{depth:9},{max_entries:501},{path:'../x'}])assert.throws(()=>validate(op('list_tree',args)));
});
test('tree respects limits and ignores hidden and linked directories',async t=>{
  const root=await fixture(t);
  await fs.mkdir(path.join(root,'a/b'),{recursive:true});
  await fs.writeFile(path.join(root,'a/b/x.py'),'x');
  await fs.mkdir(path.join(root,'.hidden'));
  await fs.symlink(path.join(root,'a'),path.join(root,'link'),process.platform==='win32'?'junction':'dir');
  const r=await perform(root,op('list_tree',{depth:1}));
  assert.deepEqual(r.entries,[{path:'a',type:'directory'}]);assert.equal(r.depth_limited,true);
  const capped=await perform(root,op('list_tree',{depth:4,max_entries:1}));
  assert.equal(capped.truncated,true);
  await assert.rejects(perform(root,op('create_directory',{path:'link/new'})),/Symlinks/);
});
test('batch preflight leaves directories untouched on stale hash and path conflicts',async t=>{
  const root=await fixture(t);await fs.writeFile(path.join(root,'existing.py'),'x');
  await assert.rejects(perform(root,batch(op('create_directory',{path:'new/sub'}),op('write_file',{path:'existing.py',content:'y',expected_sha256:sha256('wrong')}))),/changed/);
  await assert.rejects(fs.stat(path.join(root,'new')),{code:'ENOENT'});
  await assert.rejects(perform(root,batch(op('write_file',{path:'new',content:'x',expected_sha256:null}),op('create_directory',{path:'new/sub'}))),/conflicts/);
  await assert.rejects(fs.stat(path.join(root,'new')),{code:'ENOENT'});
});
test('read permission never approves directory creation',async t=>{
  const root=await fixture(t);
  assert.equal(isReadOnly(op('list_tree',{})),true);
  assert.equal(isReadOnly(op('create_directory',{path:'x'})),false);
  let prompts=0;const s=await startServer({root,port:0,approve:async()=>{prompts++;return 'read-session';}});t.after(()=>s.stop());
  const send=body=>fetch('http://127.0.0.1:'+s.port+'/call',{method:'POST',headers:{Authorization:'Bearer '+s.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await send(op('list_tree',{}))).status,200);
  assert.equal((await send(op('list_tree',{}))).status,200);
  assert.equal((await send(op('create_directory',{path:'x'}))).status,403);
  assert.equal(prompts,2);
});
test('browser parser accepts folder actions and mixed batches',()=>{
  const {parse}=require('../../browser-extension/requests');
  const wrap=call=>JSON.stringify({awb:'call',id:'folder-1',...call});
  assert.equal(parse(wrap(op('list_tree',{}))).action,'list_tree');
  assert.equal(parse(wrap(batch(op('create_directory',{path:'tests'}),op('write_file',{path:'tests/a.py',content:'x',expected_sha256:null})))).action,'batch');
});
