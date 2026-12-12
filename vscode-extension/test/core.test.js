'use strict';
const {test}=require('node:test');const {stripVTControlCharacters}=require('node:util');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');const {perform,validate,sha256}=require('../src/core');const {startServer}=require('../src/server');
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'awb-'));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100}));await fs.writeFile(path.join(root,'example.py'),'print(1)\n');return root;}
const call=(action,args)=>({action,arguments:args});
test('list, read, and guarded write',async t=>{const root=await fixture(t);assert.equal((await perform(root,call('list_files',{path:'.'}))).entries[0].name,'example.py');const r=await perform(root,call('read_file',{path:'example.py'}));assert.equal(r.sha256,sha256('print(1)\n'));await perform(root,call('write_file',{path:'example.py',content:'x=1',expected_sha256:r.sha256}));assert.equal(await fs.readFile(path.join(root,'example.py'),'utf8'),'x=1');await assert.rejects(perform(root,call('write_file',{path:'example.py',content:'x=2',expected_sha256:r.sha256})),/changed/);await perform(root,call('write_file',{path:'new.py',content:'x=3',expected_sha256:null}));await assert.rejects(perform(root,call('write_file',{path:'new.py',content:'overwrite',expected_sha256:null})));});
test('blocks traversal and likely secret paths',()=>{for(const p of ['../foo','C:/foo','/etc/passwd','x\\..\\y','.env','a/.git/config','key.pem','x/CON.txt','a/SECRET~1'])assert.throws(()=>validate(call('read_file',{path:p})));assert.throws(()=>validate(call('run_process',{program:'powershell',args:['-Command','dir']})));});
test('blocks file symlink reads when OS permits creating symlinks',async t=>{
  const root=await fixture(t);
  try {
    await fs.symlink(path.join(root,'example.py'),path.join(root,'link.py'),'file');
  } catch(e) {
    if(process.platform==='win32' && ['EPERM','EACCES'].includes(e.code)){
      t.skip('Windows does not grant file symlink creation permission');
      return;
    }
    throw e;
  }
  await assert.rejects(perform(root,call('read_file',{path:'link.py'})),/Symlinks/);
});
test('blocks directory symlink or Windows junction traversal',async t=>{
  const root=await fixture(t);
  const external=await fs.mkdtemp(path.join(os.tmpdir(),'awb-external-'));
  t.after(()=>fs.rm(external,{recursive:true,force:true,maxRetries:10,retryDelay:100}));
  await fs.writeFile(path.join(external,'outside.py'),'outside');
  await fs.symlink(external,path.join(root,'linked-directory'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(perform(root,call('read_file',{path:'linked-directory/outside.py'})),/Symlinks/);
  await assert.rejects(perform(root,call('write_file',{path:'linked-directory/new.py',content:'x=1',expected_sha256:null})),/Symlinks/);
  await assert.rejects(fs.stat(path.join(external,'new.py')),{code:'ENOENT'});
});
test('blocks hardlink reads and overwrites',async t=>{
  const root=await fixture(t);
  await fs.link(path.join(root,'example.py'),path.join(root,'hard.py'));
  await assert.rejects(perform(root,call('read_file',{path:'hard.py'})),/regular text/);
  await assert.rejects(perform(root,call('write_file',{path:'hard.py',content:'x=1',expected_sha256:sha256('print(1)\n')})),/regular text/);
  assert.equal(await fs.readFile(path.join(root,'example.py'),'utf8'),'print(1)\n');
});
test('HTTP auth, origin, approval and dispatch',async t=>{const root=await fixture(t);let allow=false,approvals=0;const session=await startServer({root,port:0,approve:async()=>{approvals++;return allow;}});t.after(()=>session.stop());const endpoint=`http://127.0.0.1:${session.port}/call`;const send=(token,origin)=>fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token,...(origin?{Origin:origin}:{})},body:JSON.stringify(call('read_file',{path:'example.py'}))});assert.equal((await send('bad')).status,401);assert.equal((await send(session.token,'https://example.com')).status,403);assert.equal(approvals,0);assert.equal((await send(session.token)).status,403);allow=true;const res=await send(session.token);assert.equal(res.status,200);assert.equal((await res.json()).output.content,'print(1)\n');assert.equal(approvals,2);});
test('process returns output without a shell',async t=>{const root=await fixture(t);const r=await perform(root,call('run_process',{program:'node',args:['-e','console.log(123)']}));assert.equal(r.exitCode,0);assert.equal(stripVTControlCharacters(r.stdout).trim(),'123');});
