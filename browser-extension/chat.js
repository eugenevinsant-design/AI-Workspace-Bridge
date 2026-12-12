'use strict';
(async()=>{
  if(window.top!==window)return;
  const msg=m=>chrome.runtime.sendMessage(m);
  let hello=null;
  for(let i=0;i<5;i++){
    hello=await msg({type:'hello'}).catch(()=>null);
    if(hello?.ok||/Open a new ChatGPT session|another chat|Session expired/i.test(hello?.error||''))break;
    await new Promise(r=>setTimeout(r,1500*(i+1)));
  }
  if(!hello?.ok)return;
  // This panel is injected only in the dedicated paired tab.
  const host=document.createElement('div');host.style.cssText='position:fixed;right:16px;bottom:110px;z-index:2147483646;width:320px;max-width:90vw;pointer-events:auto';
  const shadow=host.attachShadow({mode:'closed'});
  const style=document.createElement('style');style.textContent=':host{font:13px system-ui}section{background:#10242e;color:#eef7ff;border:1px solid #269c9b;border-radius:12px;padding:12px;box-shadow:0 6px 24px #0005}h3{margin:0 0 8px;color:#75efcf;font-size:15px}p{margin:8px 0;overflow-wrap:anywhere}button{background:#14776d;color:white;border:0;border-radius:6px;padding:7px;margin:3px;cursor:pointer}button:disabled{opacity:.5;cursor:default}textarea{width:100%;box-sizing:border-box;min-height:110px;max-height:200px;background:#142f3b;color:white;resize:vertical}label{display:block;cursor:pointer;margin:4px 0}section{max-height:70vh;overflow:auto}input[type=checkbox]{appearance:auto;pointer-events:auto;cursor:pointer}button,input,textarea,select{pointer-events:auto}[hidden]{display:none!important}.awb-header{display:flex;align-items:center;justify-content:space-between;gap:6px}.awb-header h3{margin:0;min-width:0;overflow-wrap:anywhere}.awb-header button{flex:none;min-width:30px;font-size:19px;line-height:20px;margin:0;padding:4px 8px}section[data-collapsed="true"]{padding:9px 10px}section[data-collapsed="true"]>p{margin:5px 0 0;font-size:12px;max-height:3em;overflow:auto}';
  shadow.append(style);const section=document.createElement('section');shadow.append(section);document.body.append(host);
  const header=document.createElement('div');header.className='awb-header';section.append(header);
  const title=document.createElement('h3');title.textContent='AI Workspace Bridge '+chrome.runtime.getManifest().version;header.append(title);
  const collapse=document.createElement('button');collapse.type='button';collapse.setAttribute('aria-controls','awb-panel-controls');header.append(collapse);
  const status=document.createElement('p');status.textContent=hello.resume?'Восстанавливаем подключение к выбранному диалогу.':'Подключено. Ожидание запроса ChatGPT';section.append(status);
  const body=document.createElement('div');body.id='awb-panel-controls';section.append(body);
  globalThis.AWBPanel.bindCollapse({host,section,body,button:collapse,storage:chrome.storage.local});
  const node=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;body.append(e);return e;};
  const setup=node('button','Вставить инструкцию');setup.hidden=!hello.prompt;
  const copySetup=node('button','Копировать инструкцию');copySetup.hidden=!hello.prompt;
  const autoLabel=node('label','Автоматически передавать запросы в VS Code с учётом разрешений');
  const auto=document.createElement('input');auto.type='checkbox';auto.checked=true;autoLabel.prepend(auto);
  function toggle(label,checked){
    const l=node('label',label), input=document.createElement('input');
    input.type='checkbox';input.checked=checked;l.prepend(input);return input;
  }
  const autoUnknown=toggle('Автопередача JSON с меткой сессии, даже если автор не определён',hello.autoUnverified===true);
  const autoReturn=toggle('Автоматически отправлять результаты в ChatGPT (включая код и вывод команд)',hello.autoReturn===true);
  const notice=node('p','Автообмен отправляет результаты разрешённых операций в ChatGPT, включая код и вывод команд. Не включайте для конфиденциальных проектов.');
  notice.style.fontSize='12px';
  const enableAll=node('button','Включить полный автообмен');
  const prefStatus=node('p',hello.autoUnverified&&hello.autoReturn?'Автообмен активен (разрешён при подключении).':'Автообмен выключен или включён частично.');
  prefStatus.setAttribute('role','status');
  const checkLink=node('button','Проверить подключение');
  // Keep the extension panel's own interactions local to the shadow tree.
  for(const name of ['click','pointerdown','pointerup','keydown','keyup','change'])section.addEventListener(name,e=>e.stopPropagation());
  const run=node('button','Передать запрос');run.disabled=true;
  const manual=node('button','Ввести JSON вручную');
  const manualInput=document.createElement('textarea');manualInput.placeholder='Вставьте JSON из ответа ChatGPT';manualInput.hidden=true;body.append(manualInput);
  const manualRun=node('button','Проверить и передать JSON');manualRun.hidden=true;
  const diagnostics=node('p','');
  const selectCall=document.createElement('select');selectCall.hidden=true;selectCall.style.cssText='max-width:100%;margin:4px 0';body.append(selectCall);
  const callPreview=document.createElement('textarea');callPreview.readOnly=true;callPreview.hidden=true;body.append(callPreview);
  const review=document.createElement('textarea');review.readOnly=true;review.hidden=true;body.append(review);
  const insert=node('button','Вставить результат в чат');insert.disabled=true;
  const copyResult=node('button','Копировать результат');copyResult.disabled=true;
  const acknowledge=node('button','Результат уже отправлен');acknowledge.hidden=true;
  const disconnect=node('button','Отключить');
  let pending=null,busy=false,result='',seen=new Set(hello.seen||[]),candidateKey='',stableSince=0,bootstrap=hello.prompt,initialized=!hello.bootstrapPending,disposed=false;
  const editor=globalThis.AWBComposer, requests=globalThis.AWBRequests, relay=globalThis.AWBRelay;
  let pendingReceipt=hello.pendingCall?.id||null,recovering=false,acknowledging=false,nextRecovery=0;
  let prefBusy=false,autoSending=false,sendAttempted=false,receiptWasPresent=false,resultSignature=null,unverifiedAuto=false;
  let conversation=hello.conversation||null,manualOpen=false,unverifiedCalls=[],selectionKey='',selectedKey='';
  const currentConversation=()=>requests.conversationId(location.pathname);
  function sameChat(){return requests.canUseConversation(conversation,location.pathname);}
  function boundChat(){return Boolean(conversation&&conversation===currentConversation());}
  const setupLocation=()=>hello.resume?boundChat():location.pathname==='/';
  const freshId=c=>!seen.has(c.id)&&relay.samePrefix(c,hello.prefix);
  const composer=()=>editor.find(document);
  const sendButton=()=>relay.findSend(document,composer(),editor.visible);
  const generating=()=>!!document.querySelector('[data-testid="stop-button"],button[aria-label="Stop generating"],button[aria-label="Stop streaming"]');
  const empty=el=>editor.empty(el);
  const draftText=el=>el?.tagName==='TEXTAREA'?el.value:(el?.innerText??el?.textContent??'');
  const resultMatches=(el,value)=>!!el&&(relay.matchesResult(draftText(el),value)||relay.matchesResult(el.textContent,value));
  function pageText(){return (document.querySelector('main')||document.body).innerText||'';}
  function explainError(e){
    const reason=String(e?.message||e||'Неизвестная ошибка');
    if(/context invalidated|receiving end|message port closed|extension context/i.test(reason))return 'Скрипт старой вкладки отключён после обновления. Закройте эту вкладку и откройте ChatGPT из VS Code.';
    return reason;
  }
  async function savePreferences(){
    if(prefBusy||disposed)return;
    const wanted={autoUnverified:autoUnknown.checked,autoReturn:autoReturn.checked};
    prefBusy=true;autoUnknown.disabled=autoReturn.disabled=enableAll.disabled=checkLink.disabled=true;
    prefStatus.textContent='Сохраняем настройки…';
    try{
      const reply=await msg({type:'preferences',...wanted});
      if(!reply?.ok)throw Error(reply?.error||'Не удалось сохранить режим');
      autoUnknown.checked=reply.autoUnverified===true;autoReturn.checked=reply.autoReturn===true;
      prefStatus.textContent=autoUnknown.checked&&autoReturn.checked?'Автообмен активен.':'Настройки сохранены. Автообмен включён частично или выключен.';
    }catch(e){
      // Fail closed on the page rather than pretending that a change succeeded.
      autoUnknown.checked=autoReturn.checked=false;
      prefStatus.textContent='Настройки не сохранены: '+explainError(e);
    }finally{prefBusy=false;autoUnknown.disabled=autoReturn.disabled=enableAll.disabled=checkLink.disabled=false;}
  }
  autoUnknown.addEventListener('change',savePreferences);
  autoReturn.addEventListener('change',savePreferences);
  enableAll.addEventListener('click',async()=>{
    // This explicitly labelled action has its disclosure alongside the button.
    // Avoid window.confirm, which may be suppressed by a browser/site.
    if(prefBusy||disposed)return;
    auto.checked=autoUnknown.checked=autoReturn.checked=true;
    await savePreferences();
  });
  checkLink.addEventListener('click',async()=>{
    if(prefBusy||disposed)return;
    checkLink.disabled=true;
    try{
      const reply=await msg({type:'hello'});
      if(!reply?.ok)throw Error(reply?.error||'Нет активной сессии');
      if(reply.prefix!==hello.prefix)throw Error('Сессия изменилась. Откройте ChatGPT из VS Code заново.');
      autoUnknown.checked=reply.autoUnverified===true;autoReturn.checked=reply.autoReturn===true;
      prefStatus.textContent='Связь с VS Code подтверждена. Автообмен '+(autoUnknown.checked&&autoReturn.checked?'активен.':'выключен или включён частично.');
    }catch(e){autoUnknown.checked=autoReturn.checked=false;prefStatus.textContent='Нет связи: '+explainError(e);}
    finally{checkLink.disabled=false;}
  });
  const put=text=>!generating()&&editor.put(document,text);
  let settingUp=false;
  async function setupChat(){
    if(!bootstrap||!setupLocation()||generating()||settingUp||disposed)return;
    settingUp=true;
    try{
      const instruction=bootstrap;
      let el=composer();
      if(el&&!empty(el)&&!editor.matches(el,instruction)){status.textContent='Поле ввода занято. Очистите его перед вставкой.';return;}
      if(!el||!editor.matches(el,instruction)){
        if(!put(instruction)){status.textContent='Редактор не готов или вставка не поддерживается.';return;}
      }
      const r=await msg({type:'bootstrapDone',prefix:hello.prefix});
      if(!r?.ok){status.textContent='Сессия истекла. Откройте ChatGPT из VS Code повторно.';return;}
      initialized=true;bootstrap=null;setup.hidden=true;copySetup.hidden=true;review.hidden=true;status.textContent='Инструкция вставлена. Если не отправится автоматически, нажмите Enter.';
      // The fixed setup message contains no local project data.
      for(let i=0;i<30;i++){
        await new Promise(r=>setTimeout(r,150));
        const el=composer(),button=sendButton();
        if(disposed||!setupLocation()||!el||!editor.matches(el,instruction)||generating())break;
        if(button){button.click();status.textContent='Инструкция передана на отправку.';break;}
      }
    }finally{settingUp=false;}
  }
  setup.addEventListener('click',()=>setupChat().catch(e=>status.textContent=e.message));
  copySetup.addEventListener('click',async()=>{
    if(!bootstrap)return;
    try{await navigator.clipboard.writeText(bootstrap);status.textContent='Инструкция скопирована. Вставьте Ctrl+V в пустое поле чата и нажмите «Вставить инструкцию».';}
    catch{review.value=bootstrap;review.hidden=false;review.focus();review.select();status.textContent='Скопируйте выделенную инструкцию Ctrl+C, вставьте в чат и нажмите «Вставить инструкцию».';}
  });
  async function initialize(){
    for(let i=0;i<60&&bootstrap&&!disposed&&setupLocation();i++){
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
    pending=null;run.disabled=true;candidateKey='';selectionKey='';selectedKey='';unverifiedCalls=[];unverifiedAuto=false;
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
    if(busy||manualOpen||prefBusy||acknowledging)return;
    if(pendingReceipt&&!result){recoverResult();return;}
    if(result){if(!checkReceipt()&&autoReturn.checked&&!autoSending&&!sendAttempted&&Date.now()>=nextRecovery)sendResult();return;}
    if(generating()){clearCandidate();diagnostics.textContent='ChatGPT формирует ответ…';return;}
    const {calls,state}=requests.extract(document);
    const fresh=calls.filter(freshId);
    if(state==='unverified'){
      if(!fresh.length){clearCandidate();diagnostics.textContent='Нет новых JSON-запросов.';return;}
      showUnverified(fresh);
      const c=relay.autoCandidate(fresh,seen,hello.prefix);
      // Do not guess if multiple candidates remain or the user has not enabled this mode.
      if(auto.checked&&autoUnknown.checked&&fresh.length===1&&c){
        const k=currentConversation()+':'+JSON.stringify(c);
        if(k!==candidateKey){candidateKey=k;stableSince=Date.now();return;}
        if(Date.now()-stableSince>=1500){pending=c;unverifiedAuto=true;execute();}
      }
      return;
    }
    if(selectionKey)clearCandidate();
    diagnostics.textContent=state==='no-turns'?'Разметка сообщений не распознана. Можно передать JSON вручную.':state==='waiting-assistant'?'Ожидаем ответ ChatGPT.':state==='multiple'?'Найдено несколько запросов; автоматическая передача отключена.':state==='no-json'?'В последнем ответе JSON не найден.':'JSON найден: '+calls.length;
    if(fresh.length!==1||(!hello.resume&&calls.length!==1)){clearCandidate();return;}
    const c=fresh[0], k=currentConversation()+':'+JSON.stringify(c);
    if(k!==candidateKey){candidateKey=k;stableSince=Date.now();pending=null;run.disabled=true;return;}
    if(Date.now()-stableSince<1000)return;
    pending=c;run.disabled=false;status.textContent='Запрос: '+c.action+' · '+c.id;
    callPreview.hidden=false;callPreview.value=JSON.stringify(c,null,2);
    if(auto.checked&&relay.samePrefix(c,hello.prefix)&&(conversation||requests.hasSetup(document,hello.instruction)))execute();
    else if(auto.checked&&!conversation)diagnostics.textContent='JSON найден. Для первой привязки нажмите «Передать запрос» (инструкция не подтверждена в DOM).';
  }
  manual.addEventListener('click',()=>{
    manualOpen=!manualOpen;manualInput.hidden=!manualOpen;manualRun.hidden=!manualOpen;
    clearCandidate();if(manualOpen)manualInput.focus();
  });
  manualRun.addEventListener('click',()=>{
    if(!initialized||disposed||busy||result||!sameChat()||generating()){status.textContent='Дождитесь ответа и завершите предыдущую операцию в связанном чате.';return;}
    const c=requests.parse(manualInput.value);
    if(!c||!freshId(c)){status.textContent='Некорректный JSON, старый или уже использованный id. Попросите ChatGPT создать запрос с новой меткой.';return;}
    pending=c;manualOpen=false;manualInput.value='';manualInput.hidden=true;manualRun.hidden=true;execute();
  });
  async function execute(){
    if(busy||!pending||disposed||result||!sameChat()||generating())return;const target=currentConversation();if(!target)return;conversation=target;const c=pending, automaticUnknown=unverifiedAuto;if(!freshId(c)){clearCandidate();return;}clearCandidate();busy=true;pendingReceipt=c.id;status.textContent='Подтвердите операцию в VS Code: '+c.action;
    try{
      const r=await msg({type:'call',call:c,conversation:target,unverifiedAuto:automaticUnknown});
      if(!r?.ok){seen.add(c.id);status.textContent='Передача не подтверждена: '+(r?.error||'Bridge unavailable')+'. Проверяем журнал, не повторяем команду.';return;}
      conversation=target;seen.add(c.id);receiveResult(r.result);
    }catch(e){seen.add(c.id);status.textContent='Связь прервана: '+explainError(e)+'. Проверяем журнал.';}
    finally{busy=false;}
  }
  function receiveResult(data,attempted=false){
    result='AWB_RESULT\n'+JSON.stringify(data,null,2);resultSignature=relay.resultSignature(result);
    receiptWasPresent=false;sendAttempted=attempted;review.value=result;review.hidden=false;insert.disabled=false;copyResult.disabled=false;acknowledge.hidden=false;
    status.textContent='Результат получен. '+(autoReturn.checked?'Автовозврат включён.':'Проверьте перед отправкой в ChatGPT.');
  }
  async function recoverResult(){
    if(recovering||!pendingReceipt||!boundChat()||disposed||Date.now()<nextRecovery)return;
    recovering=true;
    try{
      const r=await msg({type:'recover',id:pendingReceipt});
      if(!r?.ok){status.textContent='Не удалось восстановить результат: '+(r?.error||'нет связи')+'. Откройте сеанс заново; проверьте состояние файлов.';return;}
      if(r.state==='done'){receiveResult(r.result,r.sendAttempted===true);return;}
      status.textContent=r.state==='pending'?'Операция ещё выполняется.':'Результат неизвестен или отозван. Не повторяйте изменения без проверки.';
    }catch(e){status.textContent='Восстановление: '+explainError(e);}
    finally{recovering=false;nextRecovery=Date.now()+2500;}
  }
  async function clearResult(){
    if(acknowledging)return;
    acknowledging=true;
    try{
      if(pendingReceipt){const r=await msg({type:'ackResult',id:pendingReceipt});if(!r?.ok)throw Error(r?.error||'Не удалось подтвердить получение');}
      pendingReceipt=null;result='';resultSignature=null;sendAttempted=false;receiptWasPresent=false;review.value='';review.hidden=true;insert.disabled=copyResult.disabled=true;acknowledge.hidden=true;diagnostics.textContent='Готов к следующему запросу.';status.textContent='Результат отправлен. Ожидаем следующий ответ.';
    }catch(e){status.textContent='Подтверждение результата: '+explainError(e);}
    finally{acknowledging=false;}
  }
  function checkReceipt(){
    if(!result||!boundChat()||!resultSignature)return false;
    const el=composer();
    if(el&&!empty(el))return false;
    if(!relay.hasReceipt(pageText(),resultSignature))return false;
    clearResult();return true;
  }
  async function sendResult(){
    if(!result||!boundChat()||disposed||!autoReturn.checked||autoSending||sendAttempted||prefBusy||generating())return;
    if(relay.possibleSecret(result)){
      status.textContent='В результате возможны секреты. Автоотправка остановлена: требуется ручная проверка.';
      sendAttempted=true;return;
    }
    const el=composer();
    if(!el||(!empty(el)&&!resultMatches(el,result)))return;
    autoSending=true;
    try{
      const permission=await msg({type:'canReturn',conversation});
      if(!permission?.ok){status.textContent='Автовозврат недоступен. Проверьте подключение; повторная проверка не отправляет команду заново.';nextRecovery=Date.now()+5000;return;}
      if(!result||!boundChat()||disposed||!autoReturn.checked||generating())return;
      const exact=result,current=composer();
      if(!current||(!empty(current)&&!resultMatches(current,exact)))return;
      if(!resultMatches(current,exact)){put(exact);if(!resultMatches(composer(),exact)){status.textContent='Не удалось подтвердить точную вставку результата. Проверьте поле ввода.';sendAttempted=true;return;}}
      for(let i=0;i<30;i++){
        await new Promise(r=>setTimeout(r,150));
        const input=composer(),button=sendButton();
        if(disposed||!boundChat()||!autoReturn.checked||generating()||result!==exact||!input||!resultMatches(input,exact))return;
        if(button){
          // Mark before clicking; never retry automatically if the outcome is uncertain.
          sendAttempted=true;
          const marked=await msg({type:'markSubmission',id:pendingReceipt});
          if(!marked?.ok){status.textContent='Не удалось зарегистрировать отправку. Повторный клик заблокирован.';return;}
          const actual=sendButton();
          if(disposed||!boundChat()||!autoReturn.checked||generating()||result!==exact||!resultMatches(composer(),exact)||!actual){status.textContent='Состояние редактора изменилось. Проверьте результат вручную.';return;}
          actual.click();
          status.textContent='Результат передан на отправку. Проверяем его появление в разговоре.';return;
        }
      }
      sendAttempted=true;status.textContent='Кнопка отправки не найдена. Проверьте поле чата и нажмите Enter.';
    }catch(e){sendAttempted=true;status.textContent='Автовозврат остановлен: '+String(e.message||e);}
    finally{autoSending=false;}
  }
  run.addEventListener('click',()=>{unverifiedAuto=false;execute();});
  insert.addEventListener('click',()=>{
    if(!result||!boundChat()||autoSending)return;
    const el=composer();
    if(resultMatches(el,result)||put(result)||resultMatches(composer(),result)){
      status.textContent=autoReturn.checked&&!sendAttempted?'Результат вставлен. Автоотправка продолжится.':'Результат вставлен. Проверьте и нажмите Enter.';
    }else status.textContent='Дождитесь окончания ответа или очистите поле ввода, затем повторите.';
  });
  copyResult.addEventListener('click',async()=>{
    if(!result||!boundChat()||autoSending)return;
    sendAttempted=true;
    try{await navigator.clipboard.writeText(result);status.textContent='Результат скопирован. Проверьте и вставьте в этот чат.';}
    catch{review.focus();review.select();status.textContent='Скопируйте выделенный результат Ctrl+C.';}
  });
  acknowledge.addEventListener('click',()=>{
    if(!result||!boundChat()||autoSending)return;
    if(window.confirm('Подтвердите, что именно этот AWB_RESULT уже отправлен в текущий чат. Повторно он отправляться не будет.'))clearResult();
  });
  const timer=setInterval(()=>{try{detect();}catch{diagnostics.textContent='Ошибка распознавания интерфейса. Используйте ручной ввод JSON.';}},700);
  disconnect.addEventListener('click',async()=>{disposed=true;clearInterval(timer);await msg({type:'disconnect'}).catch(()=>{});host.remove();});
})().catch(()=>{});
