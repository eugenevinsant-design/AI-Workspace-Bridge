'use strict';
(async()=>{
  if(window.top!==window)return;
  const status=document.getElementById('status');
  const match=location.hash.match(/^#(?:(\d{1,5}):)?([a-f0-9]{64})$/);
  const ticket=match?.[2],port=Number(match?.[1]||18761);
  if(!ticket){status.textContent='Одноразовый билет отсутствует. Откройте ChatGPT из VS Code.';return;}
  history.replaceState(null,'','connect.html');
  try{
    const reply=await chrome.runtime.sendMessage({type:'pairEntry',ticket,port});
    if(!reply?.ok)throw Error(reply?.error||'Pairing failed');
    status.textContent='Соединение установлено. Открываем ChatGPT…';
  }catch(e){status.textContent='Ошибка подключения: '+String(e.message||e);}
})();
