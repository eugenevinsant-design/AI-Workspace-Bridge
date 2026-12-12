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
