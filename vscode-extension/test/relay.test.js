'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const r=require('../../browser-extension/relay');
const prefix='awb-abcd1234-';
test('unverified automatic calls must carry the current session prefix and be unique',()=>{
  const a={id:prefix+'001'},b={id:prefix+'002'},other={id:'awb-other-1'};
  assert.equal(r.autoCandidate([a,other],new Set(),prefix),a);
  assert.equal(r.autoCandidate([a,b],new Set(),prefix),null);
  assert.equal(r.autoCandidate([a,b],new Set([a.id]),prefix),b);
  assert.equal(r.autoCandidate([other],new Set(),prefix),null);
  assert.equal(r.samePrefix({id:prefix},prefix),false);
});
test('auto return checks likely credentials',()=>{
  assert.equal(r.possibleSecret('normal source code and filenames'),false);
  assert.equal(r.possibleSecret('api_key = "abcdefgh123456"'),true);
  assert.equal(r.possibleSecret('Bearer abcdefghijklmnopqrstuvwxyz'),true);
  assert.equal(r.possibleSecret('-----BEGIN PRIVATE KEY-----'),true);
});
test('result receipt matches exact rendered prefix with whitespace differences',()=>{
  const text='AWB_RESULT\n'+JSON.stringify({id:prefix+'001',status:'success',output:{entries:[]}},null,2);
  const sig=r.resultSignature(text);
  assert.ok(sig);
  assert.equal(r.hasReceipt(text.replace(/\n/g,' '),sig),true);
  assert.equal(r.hasReceipt(text.replace('001','002'),sig),false);
  assert.equal(r.hasReceipt('AWB_RESULT only',sig),false);
  assert.equal(r.resultSignature('invalid'),null);
});
test('send button selection refuses stop, voice and ambiguous controls',()=>{
  const button=(attrs)=>({disabled:false,getAttribute:k=>attrs[k]||null});
  const stop=button({'aria-label':'Stop generating'}),voice=button({'aria-label':'Voice mode'}),send=button({'data-testid':'send-button'});
  const doc=items=>({querySelectorAll:()=>items});
  assert.equal(r.findSend(doc([stop,voice]),null,()=>true),null);
  assert.equal(r.findSend(doc([send,voice]),null,()=>true),send);
  assert.equal(r.findSend(doc([send,send]),null,()=>true),null);
});
