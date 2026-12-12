'use strict';
const $=id=>document.getElementById(id);let controller;
$('send').addEventListener('click',async()=>{
  $('send').disabled=true;$('result').value='';$('status').textContent='Подтвердите запрос в VS Code…';
  controller=new AbortController();const timer=setTimeout(()=>controller.abort(),120000);
  try{
    const token=$('token').value.trim();if(!/^[a-f0-9]{64}$/.test(token))throw Error('Введите токен текущей сессии VS Code');
    const raw=$('request').value.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
    const request=JSON.parse(raw);
    const port=Number($('port')?.value||18761);if(!Number.isInteger(port)||port<1||port>65535)throw Error('Неверный порт');
    const r=await fetch('http://127.0.0.1:'+port+'/call',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify(request),cache:'no-store',signal:controller.signal,credentials:'omit',redirect:'error'});
    const data=await r.json();$('result').value=JSON.stringify(data,null,2);$('status').textContent=r.ok?'Результат получен. Проверьте его.':`Ошибка HTTP ${r.status}`;
  }catch(e){$('status').textContent=String(e.message||e);}finally{clearTimeout(timer);controller=null;$('send').disabled=false;}
});
$('copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('result').value);$('status').textContent='Результат скопирован';}catch{$('result').select();$('status').textContent='Нажмите Ctrl+C';}});
$('clear').addEventListener('click',()=>{controller?.abort();$('token').value='';$('result').value='';$('status').textContent='Очищено';});
