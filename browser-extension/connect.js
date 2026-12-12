'use strict';
(async()=>{
  if(window.top!==window)return;
  const status=document.getElementById('status');
  const ticket=/^#[a-f0-9]{64}$/.test(location.hash)?location.hash.slice(1):null;
  if(!ticket){status.textContent='Одноразовый билет отсутствует. Откройте ChatGPT из VS Code.';return;}
  history.replaceState(null,'','connect.html');
  try{
    const reply=await chrome.runtime.sendMessage({type:'pairEntry',ticket});
    if(!reply?.ok)throw Error(reply?.error||'Pairing failed');
    status.textContent='Соединение установлено. Открываем ChatGPT…';
  }catch(e){status.textContent='Ошибка подключения: '+String(e.message||e);}
})();
