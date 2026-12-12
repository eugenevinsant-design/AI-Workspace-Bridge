'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const composer=require('../../browser-extension/composer');
function fixture({text='',hidden=false}={}){
  const doc={defaultView:{getComputedStyle:()=>({display:'block',visibility:'visible'})}};
  const el={tagName:'DIV',isConnected:true,isContentEditable:true,innerText:text,ownerDocument:doc,hidden,getAttribute:()=>null,getBoundingClientRect:()=>({width:200,height:30}),focus:()=>{}};
  doc.querySelectorAll=s=>s.includes('#prompt-textarea')?[el]:[];
  doc.getSelection=()=>({removeAllRanges(){},addRange(){}});
  doc.createRange=()=>({selectNodeContents(){},collapse(){}});
  doc.execCommand=(_,unused,value)=>{el.innerText=value;return false;};
  return {doc,el};
}
test('visible composer accepts text even if execCommand reports false',()=>{
  const {doc,el}=fixture();assert.equal(composer.find(doc),el);
  assert.equal(composer.put(doc,'instruction'),true);
  assert.equal(el.innerText,'instruction');
});
test('composer preserves existing draft and ignores hidden editors',()=>{
  const {doc,el}=fixture({text:'existing draft'});
  assert.equal(composer.put(doc,'instruction'),false);
  assert.equal(el.innerText,'existing draft');
  el.hidden=true;assert.equal(composer.find(doc),null);
});
test('normalizes browser whitespace without deleting content',()=>{
  assert.equal(composer.normalize(' \u200bhello\u00a0world\r\n '),'hello world');
});
