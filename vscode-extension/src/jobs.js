'use strict';
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {StringDecoder}=require('node:string_decoder');
function createJobs({launch=spawn,limit=3,maxChars=65536,timeout=3600000,onLog=()=>{}}={}){
  const jobs=new Map();let closed=false;
  function get(id){const j=jobs.get(id);if(!j)throw Error('Unknown or expired job');return j;}
  function status(id){const j=get(id);return {job_id:id,state:j.state,exitCode:j.exitCode,signal:j.signal,started:j.started,ended:j.ended,log_start:j.base,next_cursor:j.base+j.log.length};}
  function append(j,s){if(!s)return;try{onLog(j.id,s);}catch{}j.log+=s;if(j.log.length>maxChars){const cut=j.log.length-maxChars;j.log=j.log.slice(cut);j.base+=cut;}}
  function stop(id){const j=get(id);if(j.state==='running'){j.state='stopping';try{j.child.kill();}catch{};}return status(id);}
  function start(program,args,cwd,options={}){
    if(closed||[...jobs.values()].filter(j=>['running','stopping'].includes(j.state)).length>=limit)throw Error('Process limit reached');
    if(jobs.size>=30)throw Error('Session job history limit reached');
    const id=randomUUID(),child=launch(program,args,{cwd,shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});
    const j={id,child,state:'running',started:new Date().toISOString(),ended:null,exitCode:null,signal:null,log:'',base:0};jobs.set(id,j);
    const out=new StringDecoder('utf8'),err=new StringDecoder('utf8');
    child.stdout.on('data',b=>append(j,out.write(b)));child.stderr.on('data',b=>append(j,err.write(b)));
    child.stdin.on('error',()=>{});
    const timer=setTimeout(()=>{if(j.state==='running')stop(id);},options.timeout??timeout);timer.unref?.();
    const done=(code,signal,state)=>{if(j.ended)return;clearTimeout(timer);append(j,out.end()+err.end());j.exitCode=code;j.signal=signal;j.state=state;j.ended=new Date().toISOString();};
    child.once('error',e=>{append(j,'\nProcess error: '+String(e.message||e));done(null,null,'error');});
    child.once('close',(code,signal)=>done(code,signal,'finished'));
    return status(id);
  }
  function logs(id,cursor=0){
    const j=get(id),end=j.base+j.log.length;if(cursor>end)throw Error('Log cursor out of range');
    const start=Math.max(cursor,j.base),text=j.log.slice(start-j.base,start-j.base+16000);
    return {...status(id),text,cursor:start,next_cursor:start+text.length,truncated:cursor<j.base};
  }
  function input(id,text){const j=get(id);if(j.state!=='running'||!j.child.stdin.writable)throw Error('Process input unavailable');j.child.stdin.write(text);return {job_id:id,accepted:true};}
  function close(){closed=true;for(const [id,j] of jobs)if(j.state==='running')stop(id);}
  return {start,status,logs,stop,input,close};
}
module.exports={createJobs};
