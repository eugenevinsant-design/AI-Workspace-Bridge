'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const MAX_FILE = 64 * 1024;
const MAX_BODY = 128 * 1024;
const MAX_SCAN_FILE=2*1024*1024;
const {createJournal}=require('./journal');
const {runGit,validateGit}=require('./git');
const {editRange}=require('./patch');
const {systemStatus}=require('./resources');
const PORT = 18761;
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const deny = name => name!=='.gitignore' && (/^(?:\.|node_modules$|__pycache__$|venv$|secrets?$|credentials?$|id_(?:rsa|ed25519|ecdsa)$)/i.test(name) || /(?:\.(?:pem|key|pfx|p12|kdbx|pkl|pt|pth|cbm|zip|gz|sqlite|db)$|(?:^|[-_.])(?:token|secret|password|credential|api[-_]?key)(?:[-_.]|$))/i.test(name));
function parts(p, allowRoot = false) {
  if (allowRoot && (p === '.' || p === '')) return [];
  if (typeof p !== 'string' || !p || p.length > 1024 || /[\\:\x00-\x1f]/.test(p) || p.startsWith('/')) throw Error('Use a relative path with / separators');
  const a = p.split('/');
  if (a.some(n => !n || n === '..' || n === '.' || /[. ]$/.test(n) || n.includes('~') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(n) || deny(n)) || a.slice(0,-1).includes('.gitignore')) throw Error('Blocked path');
  return a;
}
function inside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}
async function resolve(root, p, {allowRoot=false, create=false} = {}) {
  const a = parts(p, allowRoot); const realRoot = await fs.realpath(root); let cur = realRoot;
  for (let i=0; i<a.length; i++) {
    cur = path.join(cur, a[i]);
    let st;
    try { st = await fs.lstat(cur); }
    catch (e) { if (e.code === 'ENOENT' && create && i === a.length-1) return cur; throw e; }
    if (st.isSymbolicLink() || !inside(realRoot, await fs.realpath(cur))) throw Error('Symlinks and external paths are blocked');
    if (a[i]==='.gitignore'&&!st.isFile())throw Error('Only the .gitignore file is allowed');
    if (i < a.length-1 && !st.isDirectory()) throw Error('Parent is not a directory');
  }
  return cur;
}
function text(s, max, label) { if (typeof s !== 'string' || s.length > max || s.includes('\0')) throw Error('Invalid '+label); return s; }
const EXECUTABLES = new Set(['python','python3','py','git','node']);
const ACTIONS = new Set(['list_files','read_file','write_file','run_process','run_terminal','batch','create_directory','list_tree','read_lines','search_code','rename_file','move_file','delete_file','start_process','process_status','process_logs','stop_process','git_status','git_diff','git_log','git_stage','git_commit','git_branch','edit_lines','checkpoint_create','checkpoint_list','checkpoint_restore','system_status','git_switch','git_pull','git_push','git_merge','git_conflicts','process_input','install_dependencies','directory_manifest','move_directory','delete_directory','history_list','recover_result']);
function validate(req) {
  if (!req || typeof req !== 'object' || Array.isArray(req) || !ACTIONS.has(req.action)) throw Error('Unknown action');
  const a = req.arguments;
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw Error('Expected arguments object');
  if (req.action === 'batch') {
    if (Object.keys(a).join(',')!=='operations'||!Array.isArray(a.operations)||a.operations.length<1||a.operations.length>24) throw Error('Batch requires 1–24 operations');
    const operations=a.operations.map(op=>{
      if(!op||!['list_files','read_file','write_file','create_directory','list_tree','read_lines','search_code'].includes(op.action))throw Error('Batch supports file operations only');
      return validate(op);
    });
    const writes=new Set();
    for(const op of operations.filter(op=>op.action==='write_file')){
      const key=process.platform==='win32'?op.arguments.path.toLowerCase():op.arguments.path;
      if(writes.has(key))throw Error('Duplicate write path in batch');
      writes.add(key);
    }
    if(Buffer.byteLength(JSON.stringify(operations))>MAX_BODY-1024)throw Error('Batch input too large');
    return {action:'batch',arguments:{operations}};
  }
  if (req.action === 'list_files') parts(a.path ?? '.', true);
  if (req.action === 'list_tree') {
    parts(a.path??'.',true);
    if(a.depth!==undefined&&(!Number.isInteger(a.depth)||a.depth<1||a.depth>8))throw Error('Tree depth must be 1–8');
    if(a.max_entries!==undefined&&(!Number.isInteger(a.max_entries)||a.max_entries<1||a.max_entries>500))throw Error('Tree max_entries must be 1–500');
  }
  if (req.action === 'create_directory') {
    if(parts(a.path).includes('.gitignore'))throw Error('Configuration file is not a directory');
    if(parts(a.path).length>32)throw Error('Directory nesting exceeds 32');
    if(Object.keys(a).join(',')!=='path')throw Error('create_directory requires path only');
  }
  if (['read_file','write_file','read_lines','rename_file','move_file','delete_file'].includes(req.action)) parts(a.path);
  if(['directory_manifest','move_directory','delete_directory'].includes(req.action)){
    parts(a.path);if(parts(a.path).includes('.gitignore'))throw Error('Not a directory path');
    if(req.action!=='directory_manifest'&&!/^[a-f0-9]{64}$/.test(a.expected_sha256||''))throw Error('Directory manifest SHA-256 required');
    if(req.action==='move_directory'){
      parts(a.destination);if(parts(a.destination).includes('.gitignore'))throw Error('Invalid directory destination');
      const from=pathKey(a.path),to=pathKey(a.destination);
      if(from===to||to.startsWith(from+'/')||from.startsWith(to+'/'))throw Error('Overlapping directory paths');
    }
  }
  if(req.action==='edit_lines'){
    parts(a.path);
    if(!Number.isInteger(a.start_line)||a.start_line<1||!Number.isInteger(a.end_line)||a.end_line<a.start_line||a.end_line-a.start_line>999)throw Error('Line range must contain 1–1000 lines');
    text(a.replacement,MAX_FILE,'replacement');
    if(Buffer.byteLength(a.replacement)>MAX_FILE||!/^[a-f0-9]{64}$/.test(a.expected_sha256||''))throw Error('Replacement too large or missing SHA-256');
  }
  if(req.action==='recover_result'&&(typeof a.event_id!=='string'||!/^[a-f0-9-]{36}$/.test(a.event_id)))throw Error('Invalid history event ID');
  if(req.action==='checkpoint_create'){
    if(!Array.isArray(a.paths)||a.paths.length<1||a.paths.length>24||new Set(a.paths).size!==a.paths.length)throw Error('Specify 1–24 unique file paths');
    a.paths.forEach(p=>parts(p));
  }
  if(req.action==='checkpoint_restore'){
    parts(a.path);
    if(typeof a.checkpoint_id!=='string'||!/^[a-f0-9-]{36}$/.test(a.checkpoint_id)||!(a.expected_sha256===null||typeof a.expected_sha256==='string'&&/^[a-f0-9]{64}$/.test(a.expected_sha256)))throw Error('Invalid checkpoint ID or expected SHA-256');
  }
  if(req.action==='read_lines'){
    if(!Number.isInteger(a.start_line)||a.start_line<1||a.start_line>200000||!Number.isInteger(a.end_line)||a.end_line<a.start_line||a.end_line-a.start_line>999)throw Error('Line range must contain 1–1000 lines');
  }
  if(req.action==='search_code'){
    parts(a.path??'.',true);text(a.query,200,'search query');if(!a.query.trim())throw Error('Nonempty literal search required');
    if(a.max_matches!==undefined&&(!Number.isInteger(a.max_matches)||a.max_matches<1||a.max_matches>100))throw Error('max_matches must be 1–100');
    if(a.case_sensitive!==undefined&&typeof a.case_sensitive!=='boolean')throw Error('case_sensitive must be boolean');
  }
  if(['rename_file','move_file','delete_file'].includes(req.action)){
    if(typeof a.expected_sha256!=='string'||!/^[a-f0-9]{64}$/.test(a.expected_sha256))throw Error('Existing file SHA-256 required');
    if(req.action!=='delete_file'){parts(a.destination);if(pathKey(a.path)===pathKey(a.destination))throw Error('Source and destination must differ');}
    if(req.action==='rename_file'&&parentOf(a.path)!==parentOf(a.destination))throw Error('Use move_file to change directory');
  }
  if(['process_status','process_logs','stop_process','process_input'].includes(req.action)){
    if(typeof a.job_id!=='string'||!/^[a-f0-9-]{36}$/.test(a.job_id))throw Error('Invalid job ID');
    if(a.cursor!==undefined&&(!Number.isSafeInteger(a.cursor)||a.cursor<0))throw Error('Invalid log cursor');
  }
  if(req.action==='process_input')text(a.text,4096,'stdin');
  if(req.action==='start_process'&&a.timeout_minutes!==undefined&&(!Number.isInteger(a.timeout_minutes)||a.timeout_minutes<1||a.timeout_minutes>1440))throw Error('Timeout must be 1–1440 minutes');
  if(req.action==='install_dependencies'){
    if(!['python','python3','py'].includes(a.program))throw Error('Select Python interpreter');
    parts(a.requirements);
    if(a.cwd!==undefined)parts(a.cwd,true);
  }
  if(req.action.startsWith('git_'))validateGit(req.action,a,parts);
  if (req.action === 'write_file') {
    text(a.content,MAX_FILE,'content');
    if (Buffer.byteLength(a.content) > MAX_FILE) throw Error('Content too large');
    if (a.expected_sha256 !== null && (typeof a.expected_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(a.expected_sha256))) throw Error('Expected existing file SHA-256 or null for a new file');
  }
  if (req.action === 'run_process'||req.action==='start_process') {
    if (!EXECUTABLES.has(a.program) || !Array.isArray(a.args) || a.args.length > 40) throw Error('Unsupported executable or arguments');
    a.args.forEach(x => text(x,2048,'argument'));
    if (a.cwd !== undefined) parts(a.cwd,true);
  }
  if (req.action === 'run_terminal') { text(a.command,4000,'command'); if (!a.command.trim() || /[\x00-\x1f]/.test(a.command)) throw Error('One visible command only'); if(a.cwd!==undefined) parts(a.cwd,true); }
  return {action:req.action, arguments:a};
}
async function readText(file,limit=MAX_FILE) {
  const st = await fs.lstat(file);
  if (!st.isFile() || st.nlink > 1 || st.size > limit) throw Error('Only regular text files up to '+Math.floor(limit/1024)+' KiB');
  const buf = await fs.readFile(file);
  if (buf.length > limit || buf.includes(0)) throw Error('Not a supported text file');
  const content = new TextDecoder('utf-8',{fatal:true}).decode(buf);
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:ghp_|github_pat_|sk-)[A-Za-z0-9_-]{20,}/.test(content)) throw Error('Possible credential detected; refusing to read');
  return {content,sha256:sha256(buf),buf,mode:st.mode&0o777};
}
async function readFile(file){const {content,sha256}=await readText(file);return {content,sha256};}
function isReadOnly(call){
  return call.action==='list_files'||call.action==='list_tree'||call.action==='read_file'||call.action==='read_lines'||call.action==='search_code'||call.action==='process_status'||call.action==='process_logs'||call.action==='directory_manifest'||(call.action==='batch'&&call.arguments.operations.every(isReadOnly));
}
const pathKey=p=>process.platform==='win32'?p.toLowerCase():p;
const parentOf=p=>p.includes('/')?p.slice(0,p.lastIndexOf('/')):'.';
function assertGuard(guard){if(!guard())throw Error('Session changed');}
async function planDirectory(root,p,planned=new Set(),filePlans=new Set(),guard=()=>true){
  const segments=parts(p);
  for(let i=1;i<=segments.length;i++){
    assertGuard(guard);
    const rel=segments.slice(0,i).join('/'),key=pathKey(rel);
    if(filePlans.has(key))throw Error('Directory conflicts with a planned file: '+rel);
    if(planned.has(key))continue;
    if(planned.has(pathKey(parentOf(rel)))){planned.add(key);continue;}
    try{
      const target=await resolve(root,rel);
      if(!(await fs.lstat(target)).isDirectory())throw Error('Not a directory: '+rel);
    }catch(e){if(e.code==='ENOENT')planned.add(key);else throw e;}
  }
  return planned;
}
async function createDirectory(root,p,guard,journal){
  await planDirectory(root,p,new Set(),new Set(),guard);
  const a=parts(p),created=[];
  for(let i=1;i<=a.length;i++){
    assertGuard(guard);
    const rel=a.slice(0,i).join('/');
    const parent=await resolve(root,parentOf(rel),{allowRoot:true});
    if(!(await fs.lstat(parent)).isDirectory())throw Error('Parent is not a directory');
    const target=await resolve(root,rel,{create:true});
    assertGuard(guard);
    try{await fs.mkdir(target);created.push(rel);if(journal)journal.directory(rel);}
    catch(e){if(e.code!=='EEXIST')throw e;}
    const checked=await resolve(root,rel);
    if(!(await fs.lstat(checked)).isDirectory())throw Error('Not a directory: '+rel);
  }
  return {path:p,created,already_exists:created.length===0};
}
async function listTree(root,a,guard){
  const base=a.path??'.',depth=a.depth??3,max=a.max_entries??200;
  const entries=[];let truncated=false,depth_limited=false,bytes=0;
  async function visit(rel,level){
    assertGuard(guard);
    const dir=await resolve(root,rel,{allowRoot:true});
    const names=await fs.readdir(dir,{withFileTypes:true});
    names.sort((x,y)=>x.name<y.name?-1:x.name>y.name?1:0);
    for(const n of names){
      assertGuard(guard);
      if(deny(n.name)||n.isSymbolicLink()||(!n.isDirectory()&&!n.isFile()))continue;
      const child=rel==='.'||rel===''?n.name:rel+'/'+n.name;
      try{parts(child);}catch{continue;}
      const item={path:child,type:n.isDirectory()?'directory':'file'};
      const size=Buffer.byteLength(JSON.stringify(item));
      if(entries.length>=max||bytes+size>80*1024){truncated=true;return;}
      entries.push(item);bytes+=size;
      if(n.isDirectory()){
        if(level<depth){await visit(child,level+1);if(truncated)return;}
        else depth_limited=true;
      }
    }
  }
  await visit(base,1);
  return {path:base,entries,truncated,depth_limited,depth,max_entries:max};
}
async function preflightWrite(root,a,planned=new Set(),filePlans=new Set()){
  const key=pathKey(a.path);
  if(planned.has(key)||filePlans.has(key))throw Error('File conflicts with planned path: '+a.path);
  if(planned.has(pathKey(parentOf(a.path)))){
    if(a.expected_sha256!==null)throw Error('Existing file cannot be in a new directory: '+a.path);
    filePlans.add(key);return;
  }
  const file=await resolve(root,a.path,{create:a.expected_sha256===null});
  if(a.expected_sha256===null){
    try{await fs.lstat(file);}catch(e){if(e.code==='ENOENT'){filePlans.add(key);return;}throw e;}
    throw Error('New file already exists: '+a.path);
  }
  const old=await readFile(file);
  if(old.sha256!==a.expected_sha256)throw Error('File changed: '+a.path);
  filePlans.add(key);
}
async function performBatch(root,operations,terminal,guard,services){
  const journal=createJournal({root,resolve,readText,sha256,guard});
  const entries=[];let stopped=false,bytes=0;
  // Validate all write preconditions before touching any file. Individual writes
  // repeat their own checks. This is not a multi-file filesystem transaction.
  const planned=new Set(),filePlans=new Set();
  for(const op of operations){
    assertGuard(guard);
    if(op.action==='create_directory')await planDirectory(root,op.arguments.path,planned,filePlans,guard);
    if(op.action==='write_file')await preflightWrite(root,op.arguments,planned,filePlans);
  }
  for(const [index,op] of operations.entries()){
    const item={index,action:op.action,path:op.arguments.path??'.'};
    if(stopped||!guard()){stopped=true;entries.push({...item,status:'skipped',error:'Earlier write failed or session changed'});continue;}
    try{
      const output=await perform(root,op,terminal,guard,services,journal);
      const entry={...item,status:'success',output};
      const n=Buffer.byteLength(JSON.stringify(entry));
      if(isReadOnly(op)&&bytes+n>96*1024){
        entries.push({...item,status:'error',error:'Batch result exceeds 96 KiB; request this file separately'});
      }else{entries.push(entry);bytes+=n;}
    }catch(e){
      entries.push({...item,status:'error',error:String(e.message||e)});
      if(!isReadOnly(op))stopped=true;
    }
  }
  let rollback=null;
  if(stopped&&journal.size){rollback=await journal.rollback();for(const e of entries){if(e.status==='success'&&!isReadOnly(operations[e.index]))e.status=rollback.ok?'rolled_back':'rollback_uncertain';}}
  return {entries,completed:entries.filter(e=>e.status==='success').length,total:operations.length,partial:entries.some(e=>e.status!=='success'),atomic:false,rollback};
}
async function directoryManifest(root,relative,guard){
  const entries=[],snapshots=[];let total=0;
  async function visit(rel,depth){
    assertGuard(guard);if(depth>8||entries.length>=100)throw Error('Directory operation limit exceeded');
    const dir=await resolve(root,rel);if(!(await fs.lstat(dir)).isDirectory())throw Error('Not a directory');
    entries.push({path:rel,type:'directory'});
    const names=(await fs.readdir(dir)).sort();
    for(const n of names){
      assertGuard(guard);if(entries.length>=100)throw Error('Directory operation limit exceeded');
      const child=rel+'/'+n;parts(child);
      const full=await resolve(root,child),st=await fs.lstat(full);
      if(st.isDirectory()){await visit(child,depth+1);continue;}
      if(!st.isFile()||snapshots.length>=24)throw Error('Directory contains unsupported entries or exceeds 24 files');
      const r=await readText(full,MAX_SCAN_FILE);total+=r.buf.length;
      if(total>8*1024*1024)throw Error('Directory exceeds 8 MiB');
      entries.push({path:child,type:'file',sha256:r.sha256,size:r.buf.length});
      snapshots.push({path:child,data:r.buf,mode:r.mode});
    }
  }
  await visit(relative,0);
  return {entries,sha256:sha256(JSON.stringify(entries)),snapshots,total_bytes:total};
}
async function replaceText(root,a,content,previous,guard,services,journal){
  const file=await resolve(root,a.path,{create:previous===null});
  if(previous&&services.checkpoints)await services.checkpoints.capture([{path:a.path,data:previous.buf,mode:previous.mode}],'before edit');
  assertGuard(guard);
  if(previous===null){
    await fs.writeFile(file,content,{flag:'wx',encoding:'utf8'});
  }else{
    const tmp=path.join(path.dirname(file),'.awb-'+crypto.randomBytes(12).toString('hex'));
    try{
      await fs.writeFile(tmp,content,{flag:'wx',encoding:'utf8',mode:previous.mode});
      const current=await readText(await resolve(root,a.path),MAX_SCAN_FILE);
      if(current.sha256!==previous.sha256)throw Error('File changed during write');
      assertGuard(guard);await fs.rename(tmp,file);
    }finally{await fs.unlink(tmp).catch(()=>{});}
  }
  const hash=sha256(content);
  if(journal)journal.file(a.path,previous,hash);
  return {path:a.path,sha256:hash};
}
async function previewEdit(root,request){
  const {action,arguments:a}=validate(request);
  if(!['write_file','edit_lines'].includes(action))return null;
  let previous=null;
  if(a.expected_sha256!==null){
    previous=await readText(await resolve(root,a.path),action==='edit_lines'?MAX_SCAN_FILE:MAX_FILE);
    if(previous.sha256!==a.expected_sha256)throw Error('File changed; read it again');
  }
  const before=previous?.buf.toString('utf8')||'';
  const after=action==='edit_lines'?editRange(before,a.start_line,a.end_line,a.replacement):a.content;
  if(Buffer.byteLength(after)>MAX_SCAN_FILE)throw Error('Edited file too large');
  return {path:a.path,before,after,previous};
}
async function perform(root, request, terminal, guard=()=>true,services={},journal=null) {
  const {action, arguments:a} = validate(request);
  if(!guard())throw Error('Session changed');
  if(action==='batch')return performBatch(root,a.operations,terminal,guard,services);
  if(action==='create_directory')return createDirectory(root,a.path,guard,journal);
  if(action==='list_tree')return listTree(root,a,guard);
  if (action === 'list_files') {
    const dir = await resolve(root,a.path??'.',{allowRoot:true});
    const all = await fs.readdir(dir,{withFileTypes:true});
    const allowed = all.filter(x => !deny(x.name) && !x.isSymbolicLink() && (x.isDirectory()||x.isFile()));
    return {entries:allowed.slice(0,200).map(x=>({name:x.name,type:x.isDirectory()?'directory':'file'})),truncated:allowed.length>200};
  }
  if (action === 'read_file') return readFile(await resolve(root,a.path));
  if(['directory_manifest','move_directory','delete_directory'].includes(action)){
    const m=await directoryManifest(root,a.path,guard);
    if(action==='directory_manifest')return {entries:m.entries,sha256:m.sha256,total_bytes:m.total_bytes};
    if(m.sha256!==a.expected_sha256)throw Error('Directory changed; inspect it again');
    if(!services.checkpoints)throw Error('Persistent backup required for directory changes');
    const source=await resolve(root,a.path);
    let destination;
    if(action==='move_directory'){
      if(!services.moveDirectory)throw Error('Directory move integration unavailable');
      destination=await resolve(root,a.destination,{create:true});
      try{await fs.lstat(destination);throw Error('Destination already exists');}catch(e){if(e.code!=='ENOENT')throw e;}
    }else if(!services.trashDirectory)throw Error('Directory trash integration unavailable');
    let checkpoint=null;
    if(m.snapshots.length)checkpoint=await services.checkpoints.capture(m.snapshots,'before '+action);
    const current=await directoryManifest(root,a.path,guard);
    if(current.sha256!==m.sha256)throw Error('Directory changed before operation');
    assertGuard(guard);
    if(action==='move_directory'){
      await services.moveDirectory(source,destination);
      return {path:a.path,destination:a.destination,moved:true,checkpoint:checkpoint?.id??null};
    }
    await services.trashDirectory(source);
    return {path:a.path,trashed:true,checkpoint:checkpoint?.id??null};
  }
  if(action==='edit_lines'){
    const p=await previewEdit(root,request);
    return replaceText(root,a,p.after,p.previous,guard,services,journal);
  }
  if(action==='system_status')return systemStatus();
  if(action==='history_list'){if(!services.history)throw Error('History unavailable');return {entries:await services.history.list()};}
  if(action==='recover_result'){if(!services.history)throw Error('Recovery unavailable');return {recovered:await services.history.recover(a.event_id),note:'Saved result, not a new execution'};}
  if(action==='checkpoint_list'){
    if(!services.checkpoints)throw Error('Checkpoint storage unavailable');
    return {checkpoints:await services.checkpoints.list()};
  }
  if(action==='checkpoint_create'){
    if(!services.checkpoints)throw Error('Checkpoint storage unavailable');
    const entries=[];
    for(const p of a.paths){assertGuard(guard);const r=await readText(await resolve(root,p),MAX_SCAN_FILE);entries.push({path:p,data:r.buf,mode:r.mode});}
    assertGuard(guard);return services.checkpoints.capture(entries,'explicit checkpoint');
  }
  if(action==='checkpoint_restore'){
    if(!services.checkpoints)throw Error('Checkpoint storage unavailable');
    const saved=await services.checkpoints.load(a.checkpoint_id,a.path);
    // Validate snapshot content again; snapshot bytes never returned to the browser.
    const content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(saved.data);
    if(content.includes('\0'))throw Error('Invalid snapshot');
    let previous=null;
    try{previous=await readText(await resolve(root,a.path),MAX_SCAN_FILE);}catch(e){if(e.code!=='ENOENT')throw e;}
    if((previous?.sha256??null)!==a.expected_sha256)throw Error('File changed; read current file before restoring');
    return replaceText(root,a,content,previous,guard,services,journal);
  }
  if(action==='read_lines'){
    const r=await readText(await resolve(root,a.path),MAX_SCAN_FILE),lines=r.content.split(/\r?\n/);
    let selected=[],bytes=0;for(let i=a.start_line-1;i<Math.min(lines.length,a.end_line);i++){
      const n=Buffer.byteLength(lines[i])+1;if(bytes+n>MAX_FILE-2048)break;selected.push(lines[i]);bytes+=n;
    }
    return {path:a.path,sha256:r.sha256,total_lines:lines.length,start_line:a.start_line,end_line:a.start_line+selected.length-1,content:selected.join('\n'),truncated:a.start_line+selected.length-1<Math.min(a.end_line,lines.length)};
  }
  if(action==='search_code'){
    const tree=await listTree(root,{path:a.path??'.',depth:8,max_entries:500},guard),matches=[];
    let scanned=0,skipped=0,bytes=0,truncated=tree.truncated||tree.depth_limited,outputBytes=0;
    const query=a.case_sensitive?a.query:a.query.toLowerCase(),max=a.max_matches??50;
    outer:for(const e of tree.entries){
      if(e.type!=='file')continue;assertGuard(guard);
      try{
        const file=await resolve(root,e.path),st=await fs.lstat(file);
        if(st.size>MAX_SCAN_FILE||bytes+st.size>8*1024*1024){skipped++;truncated=true;continue;}
        bytes+=st.size;
        const r=await readText(file,MAX_SCAN_FILE);scanned++;
        for(const [i,line] of r.content.split(/\r?\n/).entries()){
          if(!(a.case_sensitive?line:line.toLowerCase()).includes(query))continue;
          const item={path:e.path,line:i+1,text:line.slice(0,500)};
          outputBytes+=Buffer.byteLength(JSON.stringify(item));
          if(matches.length>=max||outputBytes>48*1024){truncated=true;break outer;}matches.push(item);
        }
      }catch{skipped++;}
    }
    return {matches,scanned,skipped,truncated};
  }
  if(['rename_file','move_file','delete_file'].includes(action)){
    const source=await resolve(root,a.path),r=await readText(source,MAX_FILE);
    if(r.sha256!==a.expected_sha256)throw Error('File changed; read it again');
    if(services.checkpoints)await services.checkpoints.capture([{path:a.path,data:r.buf,mode:r.mode}],'before '+action);
    if(action==='delete_file'){
      assertGuard(guard);
      if(!services.trash)throw Error('Trash unavailable; deletion refused');
      const current=await readText(await resolve(root,a.path));
      if(current.sha256!==r.sha256)throw Error('File changed before deletion');
      assertGuard(guard);await services.trash(source);
      return {path:a.path,trashed:true,sha256:r.sha256};
    }
    const dest=await resolve(root,a.destination,{create:true});
    assertGuard(guard);
    // Exclusive create prevents replacing an existing destination on every OS.
    await fs.writeFile(dest,r.buf,{flag:'wx',mode:r.mode});
    const result={path:a.path,destination:a.destination,sha256:r.sha256};
    try{
      assertGuard(guard);
      const old=await readText(await resolve(root,a.path));
      const next=await readText(await resolve(root,a.destination));
      if(old.sha256!==r.sha256||next.sha256!==r.sha256)throw Error('File changed during move');
      assertGuard(guard);await fs.unlink(source);
      return {...result,moved:true};
    }catch(e){return {...result,moved:false,partial:true,error:'Destination created; source not removed: '+String(e.message||e)};}
  }
  if(['process_status','process_logs','stop_process','process_input'].includes(action)){
    if(!services.jobs)throw Error('Process manager unavailable');assertGuard(guard);
    if(action==='process_input')return services.jobs.input(a.job_id,a.text);
    return services.jobs[action==='process_status'?'status':action==='process_logs'?'logs':'stop'](a.job_id,a.cursor);
  }
  if(action.startsWith('git_')){
    const checked=[];
    if(action==='git_stage')for(const p of a.paths){const file=await resolve(root,p);await readText(file);checked.push(p);}
    assertGuard(guard);return runGit(root,action,a,guard);
  }
  if(action==='write_file'){
    const p=await previewEdit(root,request);
    return replaceText(root,a,p.after,p.previous,guard,services,journal);
  }
  const cwd = await resolve(root,a.cwd??'.',{allowRoot:true});
  if (!(await fs.stat(cwd)).isDirectory()) throw Error('cwd must be a directory');
  assertGuard(guard);
  if(action==='start_process'){if(!services.jobs)throw Error('Process manager unavailable');return services.jobs.start(a.program,a.args,cwd,{timeout:a.timeout_minutes===undefined?undefined:a.timeout_minutes*60000});}
  if(action==='install_dependencies'){
    if(!services.jobs)throw Error('Process manager unavailable');const requirements=await resolve(root,a.requirements);await readText(requirements);assertGuard(guard);return services.jobs.start(a.program,['-m','pip','install','-r',requirements],cwd);
  }
  if (action === 'run_terminal') { if (!terminal) throw Error('Terminal unavailable'); terminal(a.command,cwd); return {started:true,note:'Visible terminal started; output is not captured automatically.'}; }
  return new Promise(resolveResult => {
    execFile(a.program,a.args,{cwd,shell:false,timeout:15000,maxBuffer:64*1024,windowsHide:true,encoding:'utf8'},(error,stdout,stderr)=>{
      resolveResult({exitCode:error? (typeof error.code==='number'?error.code:null):0,stdout,stderr,error:error?String(error.message).slice(0,2000):null});
    });
  });
}
function authorized(header,token) {
  const a=Buffer.from(header||''); const b=Buffer.from('Bearer '+token);
  return a.length===b.length && crypto.timingSafeEqual(a,b);
}
module.exports={PORT,MAX_BODY,MAX_FILE,sha256,validate,perform,authorized,resolve,isReadOnly,previewEdit};
