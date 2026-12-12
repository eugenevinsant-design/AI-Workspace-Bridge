'use strict';
(function(root){
  function samePrefix(call,prefix){
    return typeof prefix==='string'&&prefix.length>=12&&typeof call?.id==='string'&&call.id.startsWith(prefix)&&call.id.length>prefix.length;
  }
  function autoCandidate(calls,seen,prefix){
    const fresh=calls.filter(c=>!seen.has(c.id)&&samePrefix(c,prefix));
    return fresh.length===1?fresh[0]:null;
  }
  function possibleSecret(text){
    if(typeof text!=='string')return true;
    return /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:ghp_|github_pat_|sk-(?:proj-)?|AKIA|ASIA|xox[baprs]-)[A-Za-z0-9_-]{16,}|\bBearer\s+[A-Za-z0-9._~+\/=-]{16,}|(?:password|passwd|api[_-]?key|access[_-]?token|client[_-]?secret)\s*["']?\s*[:=]\s*\\?["']?[^\s"',;]{8,}/i.test(text);
  }
  function normalize(s){return String(s??'').replace(/\u00a0/g,' ').replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim();}
  function resultSignature(text){
    try{
      if(!text.startsWith('AWB_RESULT\n'))return null;
      const r=JSON.parse(text.slice(11));
      return typeof r.id==='string'&&r.id?{id:r.id,needle:normalize('AWB_RESULT '+JSON.stringify(r,null,2)).slice(0,220)}:null;
    }catch{return null;}
  }
  function hasReceipt(text,signature){
    if(!signature)return false;
    const body=normalize(text);
    return body.includes(signature.needle);
  }
  // Compare parsed JSON rather than browser-dependent line wrapping/indentation.
  // Never normalize characters inside JSON strings or send an unrelated draft.
  function matchesResult(actual,expected){
    if(typeof actual!=='string'||typeof expected!=='string')return false;
    function parseResult(s){
      const m=s.trim().match(/^AWB_RESULT\s+([\s\S]+)$/);
      if(!m)throw Error('Not a result');
      return JSON.parse(m[1]);
    }
    try{return JSON.stringify(parseResult(actual))===JSON.stringify(parseResult(expected));}catch{return false;}
  }
  function findSend(doc,editor,visible){
    const scope=editor?.closest?.('form')||doc;
    const selectors='button[data-testid="send-button"],button#composer-submit-button,button[aria-label="Send message"],button[aria-label="Отправить сообщение"],button[aria-label="Send prompt"],button[aria-label="Отправить запрос"],button[aria-label="Send"],button[aria-label="Отправить"],button[title="Send message"],button[title="Отправить сообщение"]';
    const find=where=>Array.from(where.querySelectorAll(selectors)).filter(b=>visible(b)&&!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&(
      !/stop|voice|dictat|останов|голос|диктов/i.test([b.getAttribute('aria-label'),b.getAttribute('title'),b.getAttribute('data-testid')].filter(Boolean).join(' '))&&(
      b.getAttribute('data-testid')==='send-button'||/^(?:Send|Send message|Send prompt|Отправить сообщение|Отправить запрос|Отправить)$/i.test(b.getAttribute('aria-label')||b.getAttribute('title')||'')||
      (b.id==='composer-submit-button'&&b.getAttribute('type')==='submit'&&!b.getAttribute('aria-label')&&!b.getAttribute('title')))
    ));
    const local=find(scope);
    if(local.length===1)return local[0];
    if(local.length>1)return null;
    const global=find(doc);
    return global.length===1?global[0]:null;
  }
  const api={samePrefix,autoCandidate,possibleSecret,resultSignature,hasReceipt,findSend,matchesResult};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.AWBRelay=api;
})(globalThis);
