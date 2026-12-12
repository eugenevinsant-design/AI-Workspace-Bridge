'use strict';
(function(root){
function parse(raw){
  if(typeof raw!=='string'||raw.length>120000)return null;
  let s=raw.trim();
  const fenced=s.match(/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i);
  if(fenced)s=fenced[1].trim();
  try{
    const c=JSON.parse(s);
    if(!c||Object.keys(c).sort().join(',')!=='action,arguments,awb,id'||c.awb!=='call'||typeof c.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(c.id)||!['list_files','read_file','write_file','run_process','run_terminal','batch','create_directory','list_tree','read_lines','search_code','rename_file','move_file','delete_file','start_process','process_status','process_logs','stop_process','git_status','git_diff','git_log','git_stage','git_commit','git_branch','edit_lines','checkpoint_create','checkpoint_list','checkpoint_restore','system_status','git_switch','git_pull','git_push','git_merge','git_conflicts','process_input','install_dependencies','directory_manifest','move_directory','delete_directory','history_list','recover_result'].includes(c.action)||!c.arguments||typeof c.arguments!=='object'||Array.isArray(c.arguments))return null;
    if(c.action==='batch'){
      const ops=c.arguments.operations;
      if(Object.keys(c.arguments).join(',')!=='operations'||!Array.isArray(ops)||ops.length<1||ops.length>24||ops.some(op=>!op||Object.keys(op).sort().join(',')!=='action,arguments'||!['list_files','read_file','write_file','create_directory','list_tree','read_lines','search_code'].includes(op.action)||!op.arguments||typeof op.arguments!=='object'||Array.isArray(op.arguments)))return null;
    }
    return c;
  }catch{return null;}
}
function extract(doc){
  const root=doc.querySelector('main')||doc;
  const selector='[data-message-author-role="assistant"],[data-message-author-role="user"],[data-turn="assistant"],[data-turn="user"],[data-testid="assistant-message"],[data-testid="user-message"]';
  const all=Array.from(root.querySelectorAll(selector));
  // Prefer innermost role-marked message when wrappers also carry roles.
  const turns=all.filter(el=>!all.some(other=>other!==el&&el.contains(other)));
  const last=turns[turns.length-1];
  if(!last)return extractUnverified(root);
  const role=last.getAttribute('data-message-author-role')||last.getAttribute('data-turn')||last.getAttribute('data-testid')?.replace(/-message$/,'');
  if(role!=='assistant')return {calls:[],state:'waiting-assistant'};
  const found=new Map();
  const add=raw=>{const c=parse(raw);if(c)found.set(JSON.stringify(c),c);};
  for(const block of last.querySelectorAll('pre,code,[data-testid*="code-block"],[class*="code-block"]')){
    if(block.closest?.('[data-message-author-role="user"],[data-turn="user"],[data-testid="user-message"],form,[contenteditable="true"]'))continue;
    add(block.textContent||'');
    add(block.innerText||'');
  }
  // Alternate rendered blocks often expose a complete one-line JSON as plain text.
  // Never search user messages, arbitrary whole-page text, or partial JSON fragments.
  for(const line of (last.innerText||'').split(/\r?\n/)){
    if(line.trim().startsWith('{')&&line.trim().endsWith('}'))add(line);
  }
  const calls=Array.from(found.values());
  return {calls,state:calls.length===1?'ready':calls.length>1?'multiple':'no-json'};
}
// UI without role attributes: a rendered code block can be offered for a
// user-initiated transfer only. Never infer that it came from the assistant.
function extractUnverified(root){
  const found=new Map();
  for(const block of root.querySelectorAll('pre code,pre')){
    if(block.closest?.('[data-message-author-role="user"],[data-turn="user"],[data-testid="user-message"],form,[contenteditable="true"]'))continue;
    if(typeof block.getClientRects==='function'&&!block.getClientRects().length)continue;
    const c=parse(block.textContent||'')||parse(block.innerText||'');
    if(c)found.set(JSON.stringify(c),c);
  }
  const calls=Array.from(found.values());
  if(!calls.length)return {calls:[],state:'no-turns'};
  return {calls,state:'unverified'};
}
function conversationId(path){
  return typeof path==='string'?path.match(/^\/c\/([^/]+)\/?$/)?.[1]||null:null;
}
function canUseConversation(bound,path){
  const current=conversationId(path);
  return Boolean(current&&(!bound||bound===current));
}
function hasSetup(doc,instruction){
  if(typeof instruction!=='string'||!instruction)return false;
  const root=doc.querySelector('main')||doc;
  const turns=Array.from(root.querySelectorAll('[data-message-author-role="user"],[data-turn="user"],[data-testid="user-message"]'));
  const first=turns.find(el=>!turns.some(other=>other!==el&&el.contains(other)));
  const normalize=s=>String(s??'').replace(/\s+/g,' ').trim();
  return Boolean(first&&normalize(first.innerText||first.textContent)===normalize(instruction));
}
const api={parse,extract,conversationId,canUseConversation,hasSetup};
if(typeof module==='object'&&module.exports)module.exports=api;else root.AWBRequests=api;
})(globalThis);
