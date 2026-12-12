'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {bindCollapse}=require('../../browser-extension/panel');
function mock(storage){
  const host={style:{}},section={dataset:{}},body={hidden:false},button={attrs:{},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,fn){this.click=fn;}};
  const controller=bindCollapse({host,section,body,button,storage});
  return {host,section,body,button,controller};
}
test('collapse toggles only the controls and remembers the preference',async()=>{
  let saved={};
  const m=mock({get:async()=>saved,set:async v=>{saved=v;}});
  await Promise.resolve();
  assert.equal(m.body.hidden,false);
  m.button.click();
  assert.equal(m.body.hidden,true);
  assert.equal(m.button.attrs['aria-expanded'],'false');
  assert.equal(m.host.style.width,'264px');
  assert.equal(saved['awb.panelCollapsed'],true);
  m.button.click();
  assert.equal(m.body.hidden,false);
  assert.equal(saved['awb.panelCollapsed'],false);
});
test('restores a collapsed panel and honors an early user click',async()=>{
  const a=mock({get:async()=>({'awb.panelCollapsed':true}),set:async()=>{}});
  await Promise.resolve();
  assert.equal(a.controller.collapsed,true);
  let resolve;
  const b=mock({get:()=>new Promise(r=>resolve=r),set:async()=>{}});
  b.button.click();
  resolve({'awb.panelCollapsed':false});
  await Promise.resolve();
  assert.equal(b.controller.collapsed,true);
});
test('storage failure leaves collapse functional',async()=>{
  const m=mock({get:async()=>{throw Error('offline');},set:async()=>{throw Error('offline');}});
  m.button.click();
  await Promise.resolve();
  assert.equal(m.body.hidden,true);
});
