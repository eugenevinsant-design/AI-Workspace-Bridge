'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {edgeCandidates,pairingUrl,openEdge}=require('../src/browser');
test('direct Edge launch uses an absolute executable and no shell or default URL handler',async()=>{
  const env={'ProgramFiles(x86)':'C:\\Program Files (x86)',ProgramFiles:'C:\\Program Files'};
  const exe=edgeCandidates(env)[0],id='a'.repeat(32),ticket='1'.repeat(64);
  let launched=false;
  await openEdge(id,ticket,{env,exists:p=>p===exe,launch:(file,args,opts)=>{
    assert.equal(file,exe);
    assert.deepEqual(args,['--new-window',pairingUrl(id,ticket)]);
    assert.equal(opts.shell,false);
    const child=new EventEmitter();child.unref=()=>{launched=true;};queueMicrotask(()=>child.emit('spawn'));return child;
  }});
  assert.equal(launched,true);
  await assert.rejects(openEdge(id,ticket,{env,exists:()=>false}),/not found/);
  assert.throws(()=>pairingUrl('invalid',ticket),/Invalid/);
});
