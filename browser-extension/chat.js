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
  node('h3','AI Workspace Bridge '+chrome.runtime.getManifest().version+' · Connected');
  const status=node('p','Ожидание запроса ChatGPT');
  const setup=node('button','Вставить инструкцию');setup.hidden=!hello.prompt;
  const copySetup=node('button','Копировать инструкцию');copySetup.hidden=!hello.prompt;
  const autoLabel=node('label','Автоматически передавать запросы на подтверждение в VS Code');
  const auto=document.createElement('input');auto.type='checkbox';auto.checked=true;autoLabel.prepend(auto);
  const run=node('button','Передать запрос');run.disabled=true;
  const manual=node('button','Ввести JSON вручную');
  const manualInput=document.createElement('textarea');manualInput.placeholder='Вставьте JSON из ответа ChatGPT';manualInput.hidden=true;section.append(manualInput);
  const manualRun=node('button','Проверить и передать JSON');manualRun.hidden=true;
  const diagnostics=node('p','');
  const selectCall=document.createElement('select');selectCall.hidden=true;selectCall.style.cssText='max-width:100%;margin:4px 0';section.append(selectCall);
  const callPreview=document.createElement('textarea');callPreview.readOnly=true;callPreview.hidden=true;section.append(callPreview);
  const review=document.createElement('textarea');review.readOnly=true;review.hidden=true;section.append(review);
  const insert=node('button','Вставить результат в чат');insert.disabled=true;
  const copyResult=node('button','Копировать результат');copyResult.disabled=true;
  const disconnect=node('button','Отключить');
  let pending=null,busy=false,result='',seen=new Set(hello.seen||[]),candidateKey='',stableSince=0,bootstrap=hello.prompt,initialized=!hello.bootstrapPending,disposed=false;
  const editor=globalThis.AWBComposer, requests=globalThis.AWBRequests;
  let conversation=hello.conversation||null,manualOpen=false,unverifiedCalls=[],selectionKey='',selectedKey='';
  const currentConversation=()=>requests.conversationId(location.pathname);
  function sameChat(){return requests.canUseConversation(conversation,location.pathname);}
  function boundChat(){return Boolean(conversation&&conversation===currentConversation());}
  const composer=()=>editor.find(document);
  const sendButton=()=>document.querySelector('button[data-testid="send-button"]:not([disabled])');
  const generating=()=>!!document.querySelector('[data-testid="stop-button"],button[aria-label="Stop generating"],button[aria-label="Stop streaming"]');
  const empty=el=>editor.empty(el);
  const put=text=>!generating()&&editor.put(document,text);
  let settingUp=false;
  async function setupChat(){
    if(!bootstrap||location.pathname!=='/'||generating()||settingUp||disposed)return;
    settingUp=true;
    try{
      const instruction=bootstrap;
      let el=composer();
      if(el&&!empty(el)&&!editor.matches(el,instruction)){status.textContent='Поле ввода занято. Очистите его перед вставкой.';return;}
      if(!el||!editor.matches(el,instruction)){
        if(!put(instruction)){status.textContent='Редактор не готов или вставка не поддерживается.';return;}
      }
      const r=await msg({type:'bootstrapDone'});
      if(!r?.ok){status.textContent='Сессия истекла. Откройте ChatGPT из VS Code повторно.';return;}
      initialized=true;bootstrap=null;setup.hidden=true;copySetup.hidden=true;review.hidden=true;status.textContent='Инструкция вставлена. Проверьте её и нажмите Enter.';
    }finally{settingUp=false;}
  }
  setup.addEventListener('click',()=>setupChat().catch(e=>status.textContent=e.message));
  copySetup.addEventListener('click',async()=>{
    if(!bootstrap)return;
    try{await navigator.clipboard.writeText(bootstrap);status.textContent='Инструкция скопирована. Вставьте Ctrl+V в пустое поле чата и нажмите «Вставить инструкцию».';}
    catch{review.value=bootstrap;review.hidden=false;review.focus();review.select();status.textContent='Скопируйте выделенную инструкцию Ctrl+C, вставьте в чат и нажмите «Вставить инструкцию».';}
  });
  async function initialize(){
    for(let i=0;i<60&&bootstrap&&!disposed&&location.pathname==='/';i++){
      const el=composer();
      if(el&&(empty(el)||editor.matches(el,bootstrap)))await setupChat();
      if(!bootstrap)return;
      if(el&&!empty(el)&&!editor.matches(el,bootstrap))break;
      await new Promise(r=>setTimeout(r,500));
    }
    if(bootstrap&&!disposed)status.textContent='Не удалось автоматически заполнить редактор. Нажмите «Вставить инструкцию» или воспользуйтесь копированием.';
  }
  if(bootstrap)initialize().catch(e=>status.textContent=e.message);
  function clearCandidate(){
    pending=null;run.disabled=true;candidateKey='';selectionKey='';selectedKey='';unverifiedCalls=[];
    selectCall.hidden=true;callPreview.hidden=true;callPreview.value='';
  }
  function showUnverified(calls){
    const key=currentConversation()+':'+JSON.stringify(calls);
    if(selectionKey!==key){
      selectionKey=key;selectedKey='';pending=null;run.disabled=true;
      unverifiedCalls=calls;selectCall.replaceChildren();
      const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Выберите JSON-запрос';selectCall.append(placeholder);
      for(let i=0;i<calls.length;i++){
        const option=document.createElement('option');option.value=String(i);
        option.textContent=calls[i].action+' · '+calls[i].id;selectCall.append(option);
      }
      selectCall.hidden=calls.length===1;
      if(calls.length===1){pending=calls[0];selectedKey=JSON.stringify(pending);}
    }
    if(!calls.length){clearCandidate();return;}
    if(pending&&!calls.some(c=>JSON.stringify(c)===selectedKey)){pending=null;selectedKey='';}
    callPreview.hidden=!pending;callPreview.value=pending?JSON.stringify(pending,null,2):'';
    run.disabled=!pending;
    diagnostics.textContent='JSON найден: '+calls.length+'. Автор не определён. Проверьте запрос и нажмите «Передать запрос».';
  }
  selectCall.addEventListener('change',()=>{
    pending=selectCall.value===''?null:unverifiedCalls[Number(selectCall.value)]||null;
    selectedKey=pending?JSON.stringify(pending):'';
    run.disabled=!pending;callPreview.hidden=!pending;callPreview.value=pending?JSON.stringify(pending,null,2):'';
  });
  function detect(){
    if(!initialized||disposed)return;
    if(!sameChat()){clearCandidate();diagnostics.textContent=conversation?'Разговор изменился. Вернитесь в связанный чат или откройте новую сессию из VS Code.':'Ожидаем создание разговора.';return;}
    if(busy||result||manualOpen)return;
    if(generating()){clearCandidate();diagnostics.textContent='ChatGPT формирует ответ…';return;}
    const {calls,state}=requests.extract(document);
    const fresh=calls.filter(c=>!seen.has(c.id));
    if(state==='unverified'){if(fresh.length)showUnverified(fresh);else{clearCandidate();diagnostics.textContent='Нет новых JSON-запросов.';}return;}
    if(selectionKey)clearCandidate();
    diagnostics.textContent=state==='no-turns'?'Разметка сообщений не распознана. Можно передать JSON вручную.':state==='waiting-assistant'?'Ожидаем ответ ChatGPT.':state==='multiple'?'Найдено несколько запросов; автоматическая передача отключена.':state==='no-json'?'В последнем ответе JSON не найден.':'JSON найден: '+calls.length;
    if(calls.length!==1||fresh.length!==1){pending=null;run.disabled=true;candidateKey='';return;}
    const c=fresh[0], k=currentConversation()+':'+JSON.stringify(c);
    if(k!==candidateKey){candidateKey=k;stableSince=Date.now();pending=null;run.disabled=true;return;}
    if(Date.now()-stableSince<1000)return;
    pending=c;run.disabled=false;status.textContent='Запрос: '+c.action+' · '+c.id;
    callPreview.hidden=false;callPreview.value=JSON.stringify(c,null,2);
    if(auto.checked&&(conversation||requests.hasSetup(document,hello.instruction)))execute();
    else if(auto.checked&&!conversation)diagnostics.textContent='JSON найден. Для первой привязки нажмите «Передать запрос» (инструкция не подтверждена в DOM).';
  }
  manual.addEventListener('click',()=>{
    manualOpen=!manualOpen;manualInput.hidden=!manualOpen;manualRun.hidden=!manualOpen;
    clearCandidate();if(manualOpen)manualInput.focus();
  });
  manualRun.addEventListener('click',()=>{
    if(!initialized||disposed||busy||result||!sameChat()||generating()){status.textContent='Дождитесь ответа и завершите предыдущую операцию в связанном чате.';return;}
    const c=requests.parse(manualInput.value);
    if(!c||seen.has(c.id)){status.textContent='Некорректный JSON или уже использованный id.';return;}
    pending=c;manualOpen=false;manualInput.value='';manualInput.hidden=true;manualRun.hidden=true;execute();
  });
  async function execute(){
    if(busy||!pending||disposed||result||!sameChat()||generating())return;const target=currentConversation();if(!target)return;const c=pending;clearCandidate();busy=true;status.textContent='Подтвердите операцию в VS Code: '+c.action;
    try{const r=await msg({type:'call',call:c,conversation:target});if(!r?.ok){seen.add(c.id);status.textContent='Запрос не принят: '+(r?.error||'Bridge unavailable')+'. Повторите с новым id; не повторяйте операции записи вслепую.';return;}conversation=target;seen.add(c.id);result='AWB_RESULT\n'+JSON.stringify(r.result,null,2);review.value=result;review.hidden=false;insert.disabled=false;copyResult.disabled=false;status.textContent='Проверьте результат перед отправкой в ChatGPT.';}
    catch(e){status.textContent='Ошибка: '+e.message;}
    finally{busy=false;}
  }
  run.addEventListener('click',execute);
  insert.addEventListener('click',()=>{if(!result||!boundChat())return;if(put(result)){result='';review.value='';review.hidden=true;insert.disabled=true;copyResult.disabled=true;status.textContent='Результат вставлен. Проверьте и нажмите Enter.';}else status.textContent='Очистите поле ввода чата, затем повторите.';});
  copyResult.addEventListener('click',async()=>{
    if(!result||!boundChat())return;
    try{await navigator.clipboard.writeText(result);status.textContent='Результат скопирован. Проверьте и вставьте в этот чат.';}
    catch{review.focus();review.select();status.textContent='Скопируйте выделенный результат Ctrl+C.';}
  });
  const timer=setInterval(()=>{try{detect();}catch{diagnostics.textContent='Ошибка распознавания интерфейса. Используйте ручной ввод JSON.';}},700);
  disconnect.addEventListener('click',async()=>{disposed=true;clearInterval(timer);await msg({type:'disconnect'}).catch(()=>{});host.remove();});
})().catch(()=>{});
