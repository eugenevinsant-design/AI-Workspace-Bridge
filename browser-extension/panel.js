'use strict';
(function(root){
  const KEY='awb.panelCollapsed';
  function bindCollapse({host,section,body,button,storage}){
    let collapsed=false,interacted=false;
    function apply(value){
      collapsed=value===true;
      body.hidden=collapsed;
      section.dataset.collapsed=String(collapsed);
      host.style.width=collapsed?'264px':'320px';
      button.textContent=collapsed?'+':'−';
      button.title=collapsed?'Развернуть панель':'Свернуть панель';
      button.setAttribute('aria-label',button.title);
      button.setAttribute('aria-expanded',String(!collapsed));
    }
    apply(false);
    button.addEventListener('click',()=>{
      interacted=true;
      apply(!collapsed);
      try{Promise.resolve(storage.set({[KEY]:collapsed})).catch(()=>{});}catch{}
    });
    try{Promise.resolve(storage.get(KEY)).then(data=>{if(!interacted)apply(data?.[KEY]===true);}).catch(()=>{});}catch{}
    return {get collapsed(){return collapsed;}};
  }
  const api={bindCollapse};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.AWBPanel=api;
})(globalThis);
