'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
test('real Chromium DOM: JSON extraction, composer insertion, send control, panel collapse',async t=>{
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  const page=await browser.newPage();
  const call={awb:'call',id:'awb-fixture-001',action:'list_files',arguments:{path:'.'}};
  await page.setContent('<main><article data-turn="assistant"><pre><code></code></pre></article><form><textarea id="prompt-textarea" placeholder="Message"></textarea><button data-testid="send-button" type="button">Send</button></form></main><section><button id="toggle"></button><div id="body"></div></section>');
  await page.locator('code').evaluate((el,v)=>el.textContent=JSON.stringify(v),call);
  for(const f of ['composer.js','requests.js','relay.js','panel.js'])await page.addScriptTag({path:path.resolve(__dirname,'../../browser-extension',f)});
  const actual=await page.evaluate(()=>{
    const call=AWBRequests.extract(document).calls[0],value='AWB_RESULT\n'+JSON.stringify({id:call.id,status:'success'});
    const inserted=AWBComposer.put(document,value);
    const el=AWBComposer.find(document),btn=AWBRelay.findSend(document,el,AWBComposer.visible);
    let submitted=false;btn.addEventListener('click',()=>{submitted=true;});btn.click();
    const host=document.querySelector('section'),body=document.querySelector('#body'),button=document.querySelector('#toggle');
    const panel=AWBPanel.bindCollapse({host,section:host,body,button,storage:{get:async()=>({}),set:async()=>{}}});
    button.click();
    return {action:call.action,inserted,match:AWBRelay.matchesResult(el.value,value),submitted,collapsed:panel.collapsed,hidden:body.hidden};
  });
  assert.deepEqual(actual,{action:'list_files',inserted:true,match:true,submitted:true,collapsed:true,hidden:true});
});
