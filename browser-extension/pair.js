'use strict';
(async()=>{
  if(location.protocol!=='http:'||location.hostname!=='127.0.0.1'||!location.port)return;
  const match=location.pathname.match(/^\/connect\/([a-f0-9]{64})$/);
  if(!match&&location.pathname!=='/connect')return;
  const ticket=match?.[1]||(/^#[a-f0-9]{64}$/.test(location.hash)?location.hash.slice(1):null);
  const p=document.createElement('p');document.body.append(p);
  if(!ticket){p.textContent='Билет подключения отсутствует. Нажмите Открыть ChatGPT в VS Code ещё раз.';return;}
  p.textContent='Браузерное расширение обнаружено. Выполняется привязка…';
  try{
    const r=await chrome.runtime.sendMessage({type:'pair',ticket});
    if(!r?.ok)throw Error(r?.error||'Pairing failed');
  }catch(e){p.textContent='Не удалось подключиться: '+String(e.message||e)+'. Откройте ChatGPT из VS Code повторно.';}
})();
