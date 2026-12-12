'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {startServer}=require('../src/server');
async function fixture(t,approve,canAccess=()=>true){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'awb-permissions-'));
  await fs.writeFile(path.join(root,'example.py'),'print(1)');
  const s=await startServer({root,port:0,approve,canAccess});
  t.after(async()=>{s.stop();await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
  const send=(action,args,token=s.token)=>fetch('http://127.0.0.1:'+s.port+'/call',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,arguments:args})});
  return {s,send,root};
}
test('session grant skips only read and list prompts; write and commands still require consent',async t=>{
  const approvals=[];
  const {s,send,root}=await fixture(t,async call=>{approvals.push(call.action);return call.action==='read_file'?'read-session':false;});
  assert.equal(s.readAccess,false);
  assert.equal((await send('read_file',{path:'example.py'})).status,200);
  assert.equal(s.readAccess,true);
  assert.equal((await send('list_files',{path:'.'})).status,200);
  assert.equal((await send('read_file',{path:'example.py'})).status,200);
  assert.equal((await send('read_file',{path:'.env'})).status,400);
  assert.equal((await send('read_file',{path:'../example.py'})).status,400);
  assert.equal((await send('write_file',{path:'new.py',content:'x=1',expected_sha256:null})).status,403);
  await assert.rejects(fs.stat(path.join(root,'new.py')),{code:'ENOENT'});
  assert.equal((await send('run_process',{program:'node',args:['-e','console.log(1)']})).status,403);
  assert.equal((await send('run_terminal',{command:'echo hello',cwd:'.'})).status,403);
  assert.deepEqual(approvals,['read_file','write_file','run_process','run_terminal']);
});
test('grant resets on revoke and new token; trust still checked on every read',async t=>{
  let count=0,trusted=true;
  const {s,send}=await fixture(t,async()=>{count++;return 'read-session';},()=>trusted);
  assert.equal((await send('list_files',{path:'.'})).status,200);
  assert.equal(s.readAccess,true);
  trusted=false;
  assert.equal((await send('list_files',{path:'.'})).status,403);
  trusted=true;
  s.revokeReadAccess();
  assert.equal(s.readAccess,false);
  assert.equal((await send('list_files',{path:'.'})).status,200);
  const old=s.token;s.issueTicket();
  assert.equal(s.readAccess,false);
  assert.equal((await send('list_files',{path:'.'},old)).status,401);
  assert.equal((await send('list_files',{path:'.'})).status,200);
  assert.equal(count,3);
  assert.equal((await send('write_file',{path:'new.py',content:'x',expected_sha256:null})).status,403);
});
test('revoking access during pending approval cannot grant read access',async t=>{
  let release,entered;
  const ready=new Promise(r=>{entered=r;});
  const wait=new Promise(r=>{release=r;});
  const {s,send}=await fixture(t,async()=>{entered();return wait;});
  const request=send('read_file',{path:'example.py'});
  await ready;s.revokeReadAccess();release('read-session');
  assert.equal((await request).status,403);
  assert.equal(s.readAccess,false);
});
