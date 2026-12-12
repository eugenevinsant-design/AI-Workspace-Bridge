'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parse,extract}=require('../../browser-extension/requests');
const sample='{"awb":"call","id":"example","action":"list_files","arguments":{"path":"."}}';
function fixture(role,blocks=[],plain=''){
  const last={contains:()=>false,getAttribute:k=>k==='data-message-author-role'?role:null,querySelectorAll:()=>blocks.map(textContent=>({textContent,innerText:textContent})),innerText:plain};
  return {querySelector:()=>null,querySelectorAll:()=>[last]};
}
test('request parser accepts only known complete protocol calls',()=>{
  assert.equal(parse(sample).action,'list_files');
  assert.equal(parse('prose '+sample),null);
  assert.equal(parse(sample.replace('list_files','other')),null);
  assert.equal(parse(sample.replace('"arguments":','"extra":1,"arguments":')),null);
  assert.equal(parse(sample.replace('{"path":"."}','[]')),null);
});
test('extracts alternate rendering and deduplicates nested code blocks',()=>{
  assert.equal(extract(fixture('assistant',[],sample)).calls.length,1);
  assert.equal(extract(fixture('assistant',[sample,sample],sample)).calls.length,1);
  assert.equal(extract(fixture('assistant',[sample,sample.replace('example','second')])).state,'multiple');
});
test('never extracts requests from user messages',()=>{
  assert.equal(extract(fixture('user',[sample],sample)).calls.length,0);
});

test('conversation remains unbound through provisional navigation and is locked after dispatch',()=>{
  const {conversationId,canUseConversation}=require('../../browser-extension/requests');
  assert.equal(conversationId('/'),null);
  assert.equal(canUseConversation(null,'/c/provisional'),true);
  assert.equal(canUseConversation(null,'/c/final'),true);
  assert.equal(canUseConversation('final','/c/final'),true);
  assert.equal(canUseConversation('final','/c/other'),false);
  assert.equal(canUseConversation('final','/'),false);
});
test('automatic first call requires the original setup message',()=>{
  const {hasSetup}=require('../../browser-extension/requests');
  assert.equal(hasSetup(fixture('user',[],'first instruction'),'first instruction'),true);
  assert.equal(hasSetup(fixture('user',[],'another message'),'first instruction'),false);
});

test('role-free rendering is discovered but explicitly marked unverified',()=>{
  const doc={querySelector:()=>null,querySelectorAll:s=>s==='pre code,pre'?[{textContent:sample},{textContent:sample}]:[]};
  const r=extract(doc);
  assert.equal(r.state,'unverified');
  assert.equal(r.calls.length,1);
  assert.equal(r.calls[0].action,'list_files');
});
test('role-free rendering ignores invalid and hidden code blocks',()=>{
  const doc={querySelector:()=>null,querySelectorAll:s=>s==='pre code,pre'?[{textContent:sample,getClientRects:()=>[]},{textContent:'not JSON'}]:[]};
  assert.equal(extract(doc).state,'no-turns');
});
test('role-free rendering offers multiple calls for explicit selection',()=>{
  const doc={querySelector:()=>null,querySelectorAll:s=>s==='pre code,pre'?[{textContent:sample},{textContent:sample.replace('example','another')}]:[]};
  const r=extract(doc);
  assert.equal(r.state,'unverified');
  assert.equal(r.calls.length,2);
});
