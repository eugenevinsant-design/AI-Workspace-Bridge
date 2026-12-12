'use strict';
(async()=>{
  if(location.origin!=='http://127.0.0.1:18761'||location.pathname!=='/connect'||!/^#[a-f0-9]{64}$/.test(location.hash))return;
  const ticket=location.hash.slice(1);
  history.replaceState(null,'','/connect');
  try{
    const r=await chrome.runtime.sendMessage({type:'pair',ticket});
    if(!r?.ok)throw Error(r?.error||'Pairing failed');
  }catch(e){const p=document.createElement('p');p.textContent='Pairing failed: '+e.message+'. Click Open ChatGPT again in VS Code.';document.body.append(p);}
})();
