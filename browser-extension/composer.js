'use strict';
(function(root){
  const SELECTORS=[
    '#prompt-textarea[contenteditable]:not([contenteditable="false"])',
    '#prompt-textarea textarea',
    '#prompt-textarea [contenteditable]:not([contenteditable="false"])',
    'textarea#prompt-textarea',
    '[data-testid="composer-input"] [contenteditable]:not([contenteditable="false"])',
    '[data-testid="composer-input"][contenteditable]:not([contenteditable="false"])',
    'form [contenteditable][role="textbox"]:not([contenteditable="false"])',
    'form .ProseMirror[contenteditable]:not([contenteditable="false"])',
    'form textarea[placeholder]',
    'main [contenteditable][role="textbox"]:not([contenteditable="false"])'
  ];
  function visible(el){
    if(!el||!el.isConnected||el.disabled||el.hidden||el.getAttribute('aria-hidden')==='true')return false;
    const rect=el.getBoundingClientRect();
    const css=el.ownerDocument.defaultView.getComputedStyle(el);
    return rect.width>0&&rect.height>0&&css.display!=='none'&&css.visibility!=='hidden';
  }
  function find(doc){
    for(const selector of SELECTORS){
      const matches=Array.from(doc.querySelectorAll(selector)).filter(el=>visible(el)&&!el.readOnly&&(el.tagName==='TEXTAREA'||el.isContentEditable));
      if(matches.length===1)return matches[0];
      if(matches.length>1)return null;
    }
    return null;
  }
  const normalize=s=>String(s??'').replace(/\r\n/g,'\n').replace(/\u00a0/g,' ').replace(/[\u200b\ufeff]/g,'').trim();
  const value=el=>normalize(el?.tagName==='TEXTAREA'?el.value:(el?.innerText??el?.textContent));
  const empty=el=>value(el)==='';
  const matches=(el,text)=>value(el)===normalize(text);
  function put(doc,text){
    const el=find(doc);
    if(!el||!empty(el)||!text)return false;
    const win=doc.defaultView;
    el.focus();
    if(el.tagName==='TEXTAREA'){
      Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype,'value').set.call(el,text);
      el.dispatchEvent(new win.Event('input',{bubbles:true}));
      return matches(el,text);
    }
    try{
      const selection=doc.getSelection(),range=doc.createRange();
      range.selectNodeContents(el);range.collapse(false);selection.removeAllRanges();selection.addRange(range);
      doc.execCommand('insertText',false,text);
    }catch{}
    if(matches(el,text))return true;
    if(!empty(el))return false;
    try{
      const transfer=new win.DataTransfer();transfer.setData('text/plain',text);
      el.dispatchEvent(new win.ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
    }catch{}
    return matches(el,text);
  }
  const api={find,visible,empty,matches,put,normalize};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.AWBComposer=api;
})(globalThis);
