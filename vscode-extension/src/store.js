'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
async function openStore(base,root,{resultKey=null}={}){
  const real=await fs.realpath(root);
  const scope=hash(process.platform==='win32'?real.toLowerCase():real);
  const dir=path.join(base,'bridge-state',scope);
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const checkpoints=path.join(dir,'checkpoints');await fs.mkdir(checkpoints,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const history=path.join(dir,'history.jsonl');
  const results=path.join(dir,'results');
  const key=resultKey;
  if(key!==null&&(!Buffer.isBuffer(key)||key.length!==32))throw Error('Invalid result encryption key');
  if(key)await fs.mkdir(results,{recursive:true,mode:0o700});
  function aad(id,conversation){return Buffer.from(JSON.stringify({scope,id,conversation}));}
  async function saveResult(id,conversation,body){
    if(!key||!validId(id)||!validId(conversation))return false;
    const raw=Buffer.from(JSON.stringify(body));
    if(raw.length>128*1024)return false;
    const names=(await fs.readdir(results)).filter(n=>/^[a-f0-9-]{36}\.bin$/.test(n));
    if(names.length>=100)return false;
    const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(aad(id,conversation));
    const encrypted=Buffer.concat([cipher.update(raw),cipher.final()]);
    const fd=await fs.open(path.join(results,id+'.bin'),'wx',0o600);
    try{await fd.writeFile(Buffer.concat([iv,cipher.getAuthTag(),encrypted]));await fd.sync();}finally{await fd.close();}
    return true;
  }
  async function recover(id,conversation){
    if(!key||!validId(id)||!validId(conversation))throw Error('Encrypted recovery is not enabled or no conversation is bound');
    const event=(await list()).find(x=>x.event_id===id&&x.conversation===conversation);
    if(!event||event.state!=='completed'||!event.recoverable)throw Error('No recoverable result for this conversation');
    const file=path.join(results,id+'.bin'),st=await fs.lstat(file);
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size<28||st.size>128*1024+28)throw Error('Invalid result file');
    const raw=await fs.readFile(file);
    const decipher=crypto.createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));
    decipher.setAAD(aad(id,conversation));decipher.setAuthTag(raw.subarray(12,28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8'));
  }
  async function append(record){
    const fd=await fs.open(history,'a',0o600);
    try{await fd.writeFile(JSON.stringify(record)+'\n');await fd.sync();}finally{await fd.close();}
  }
  async function list(){
    const out=new Map();let raw='';
    try{const st=await fs.stat(history);if(st.size>16*1024*1024)throw Error('History exceeds 16 MiB; archive it locally');raw=await fs.readFile(history,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
    for(const line of raw.split('\n')){if(!line)continue;try{const r=JSON.parse(line);if(validId(r.event_id))out.set(r.event_id,{...out.get(r.event_id),...r});}catch{}}
    return [...out.values()].reverse().map(x=>({...x,state:x.state==='pending'?'pending_or_interrupted':x.state}));
  }
  async function readSnapshot(id){
    if(!validId(id))throw Error('Invalid checkpoint ID');
    const f=path.join(checkpoints,id+'.json'),st=await fs.lstat(f);
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>12*1024*1024)throw Error('Invalid snapshot file');
    const data=JSON.parse(await fs.readFile(f,'utf8'));
    if(data.id!==id||data.scope!==scope||!Array.isArray(data.files))throw Error('Checkpoint scope mismatch');
    return data;
  }
  const summary=x=>({id:x.id,created:x.created,reason:x.reason,files:x.files.map(f=>({path:f.path,sha256:f.sha256,size:f.size}))});
  return {
    history:{
      async begin({id,conversation,action}){const event_id=crypto.randomUUID();await append({event_id,id,conversation,action,state:'pending',started:new Date().toISOString()});return event_id;},
      async finish(event_id,state,recoverable=false){if(!validId(event_id))throw Error('Invalid event ID');await append({event_id,state,recoverable,ended:new Date().toISOString()});},
      list,saveResult,recover
    },
    checkpoints:{
      async capture(entries,reason){
        if(!entries.length||entries.length>24)throw Error('Checkpoint requires 1–24 files');
        let size=0;
        const files=entries.map(e=>{if(!Buffer.isBuffer(e.data))throw Error('Invalid snapshot data');size+=e.data.length;return {path:e.path,sha256:hash(e.data),size:e.data.length,mode:e.mode,data:e.data.toString('base64')};});
        if(size>8*1024*1024)throw Error('Checkpoint exceeds 8 MiB');
        const names=(await fs.readdir(checkpoints)).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n));
        let total=0;for(const name of names)total+=(await fs.lstat(path.join(checkpoints,name))).size;
        if(names.length>=200||total+size*1.4>128*1024*1024)throw Error('Local checkpoint quota reached; archive snapshots locally before more edits');
        const id=crypto.randomUUID(),data={id,scope,created:new Date().toISOString(),reason,files};
        const f=path.join(checkpoints,id+'.json'),fd=await fs.open(f,'wx',0o600);
        try{await fd.writeFile(JSON.stringify(data));await fd.sync();}finally{await fd.close();}
        return summary(data);
      },
      async list(){const out=[];for(const n of (await fs.readdir(checkpoints)).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n))){try{out.push(summary(await readSnapshot(n.slice(0,-5))));}catch{}}return out.sort((a,b)=>b.created.localeCompare(a.created));},
      async load(id,rel){const x=await readSnapshot(id),f=x.files.find(f=>f.path===rel);if(!f)throw Error('File not in checkpoint');const data=Buffer.from(f.data,'base64');if(data.length!==f.size||hash(data)!==f.sha256)throw Error('Checkpoint integrity mismatch');return {data,mode:f.mode};}
    }
  };
}
module.exports={openStore};
