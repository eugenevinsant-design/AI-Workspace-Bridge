'use strict';
(async()=>{
  if(window.top!==window)return;
  const msg=m=>chrome.runtime.sendMessage(m);
  const hello=await msg({type:'hello'}).catch(()=>null);
  if(!hello?.ok)return;
  // This panel is injected only in the dedicated paired tab.
  const host=document.createElement('div');host.style.cssText='position:fixed;right:16px;bottom:110px;z-index:2147483646;width:320px;max-width:90vw';
  const shadow=host.attachShadow({mode:'closed'});
  const style=document.createElement('style');style.textContent=':host{font:13px system-ui}section{background:#10242e;color:#eef7ff;border:1px solid #269c9b;border-radius:12px;padding:12px;box-shadow:0 6px 24px #0005}h3{margin:0 0 8px;color:#75efcf;font-size:15px}p{margin:8px 0;overflow-wrap:anywhere}button{background:#14776d;color:white;border:0;border-radius:6px;padding:7px;margin:3px;cursor:pointer}button:disabled{opacity:.5;cursor:default}textarea{width:100%;box-sizing:border-box;min-height:110px;max-height:200px;background:#142f3b;color:white;resize:vertical}label{display:block}';
  shadow.append(style);const section=document.createElement('section');shadow.append(section);document.body.append(host);
  const node=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;section.append(e);return e;};
  node('h3','AI Workspace Bridge · Connected');
  const status=node('p','Ожидание запроса ChatGPT');
  const setup=node('button','Вставить инструкцию');setup.hidden=!hello.prompt;
  const autoLabel=node('label','Автоматически передавать запросы на подтверждение в VS Code');
  const auto=document.createElement('input');auto.type='checkbox';auto.checked=true;autoLabel.prepend(auto);
  const run=node('button','Передать запрос');run.disabled=true;
  const review=document.createElement('textarea');review.readOnly=true;review.hidden=true;section.append(review);
  const insert=node('button','Вставить результат в чат');insert.disabled=true;
  const disconnect=node('button','Отключить');
  let pending=null,busy=false,result='',seen=new Set(),candidateKey='',stableSince=0,bootstrap=hello.prompt,initialized=!bootstrap,disposed=false;
  const composer=()=>document.querySelector('#prompt-textarea[contenteditable="true"],textarea#prompt-textarea');
  const sendButton=()=>document.querySelector('button[data-testid="send-button"],button#composer-submit-button');
  const generating=()=>!!document.querySelector('[data-testid="stop-button"],button[aria-label="Stop generating"],button[aria-label="Stop streaming"]');
  function empty(el){return !(el.value??el.innerText??el.textContent??'').trim();}
  function put(text){
    const el=composer();if(!el||!empty(el)||generating())return false;
    el.focus();
    if(el instanceof HTMLTextAreaElement){Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,text);el.dispatchEvent(new Event('input',{bubbles:true}));}
    else {if(!document.execCommand('insertText',false,text))return false;}
    return (el.value??el.innerText??el.textContent??'').trim()===text.trim();
  }
  async function setupChat(){
    if(!bootstrap||location.pathname!=='/'||generating())return;
    const instruction=bootstrap;
    if(!put(instruction)){status.textContent='Не удалось заполнить пустой чат. Откройте новый чат из VS Code.';return;}
    const r=await msg({type:'bootstrapDone'});
    if(!r?.ok){status.textContent='Сессия истекла. Откройте ChatGPT из VS Code повторно.';return;}
    initialized=true;bootstrap=null;setup.hidden=true;status.textContent='Инструкция вставлена. Если не отправилась, нажмите Enter.';
    // The user's Open ChatGPT action authorizes this one fixed, non-secret setup message.
    for(let i=0;i<15;i++){await new Promise(r=>setTimeout(r,100));const b=sendButton();if(location.pathname==='/'&&b&&!b.disabled&&!generating()&&composer()&&(composer().value??composer().innerText??composer().textContent??'').trim()===instruction.trim()){b.click();break;}}
  }
  setup.addEventListener('click',()=>setupChat().catch(e=>status.textContent=e.message));
  if(bootstrap){
    for(let i=0;i<40&&!composer();i++)await new Promise(r=>setTimeout(r,250));
    if(composer()&&empty(composer()))await setupChat().catch(e=>status.textContent=e.message);
  }
  function detect(){
    if(!initialized||disposed||busy||result||generating()||!/^\/c\/[^/]+\/?$/.test(location.pathname))return;
    const turns=document.querySelectorAll('[data-message-author-role]');
    const last=turns[turns.length-1];
    if(!last||last.getAttribute('data-message-author-role')!=='assistant'){pending=null;run.disabled=true;return;}
    const calls=[];
    for(const code of last.querySelectorAll('pre code')){
      try{const c=JSON.parse(code.textContent.trim());if(c.awb==='call'&&typeof c.id==='string'&&typeof c.action==='string'&&c.arguments&&typeof c.arguments==='object'&&!seen.has(c.id))calls.push(c);}catch{}
    }
    if(calls.length!==1){pending=null;run.disabled=true;return;}
    const c=calls[0], k=JSON.stringify(c);
    if(k!==candidateKey){candidateKey=k;stableSince=Date.now();return;}
    if(Date.now()-stableSince<1000)return;
    pending=c;run.disabled=false;status.textContent='Запрос: '+c.action+' · '+c.id;
    if(auto.checked)execute();
  }
  async function execute(){
    if(busy||!pending||disposed)return;const c=pending;pending=null;seen.add(c.id);busy=true;run.disabled=true;status.textContent='Подтвердите операцию в VS Code: '+c.action;
    try{const r=await msg({type:'call',call:c});result='AWB_RESULT\n'+JSON.stringify(r?.ok?r.result:{id:c.id,status:'error',error:r?.error||'Bridge unavailable'},null,2);review.value=result;review.hidden=false;insert.disabled=false;status.textContent='Проверьте результат перед отправкой в ChatGPT.';}
    catch(e){status.textContent='Ошибка: '+e.message;}
    finally{busy=false;}
  }
  run.addEventListener('click',execute);
  insert.addEventListener('click',()=>{if(!result)return;if(put(result)){result='';review.value='';review.hidden=true;insert.disabled=true;status.textContent='Результат вставлен. Проверьте и нажмите Enter.';}else status.textContent='Очистите поле ввода чата, затем повторите.';});
  const timer=setInterval(detect,700);
  disconnect.addEventListener('click',async()=>{disposed=true;clearInterval(timer);await msg({type:'disconnect'}).catch(()=>{});host.remove();});
})().catch(()=>{});
