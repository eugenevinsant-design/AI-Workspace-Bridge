'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');

function edgeCandidates(env=process.env){
  return [...new Set([env['ProgramFiles(x86)'],env.ProgramFiles,env.LOCALAPPDATA].filter(Boolean).map(root=>path.win32.join(root,'Microsoft','Edge','Application','msedge.exe')))];
}
function pairingUrl(extensionId,ticket,port=18761){
  if(!/^[a-p]{32}$/.test(extensionId)||!/^[a-f0-9]{64}$/.test(ticket))throw Error('Invalid browser pairing parameters');
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid port');
  return 'chrome-extension://'+extensionId+'/connect.html#'+(port===18761?'':port+':')+ticket;
}
async function openEdge(extensionId,ticket,{env=process.env,exists=fs.existsSync,launch=spawn,port=18761}={}){
  const url=pairingUrl(extensionId,ticket,port);
  const executable=edgeCandidates(env).find(p=>path.win32.isAbsolute(p)&&exists(p));
  if(!executable)throw Error('Microsoft Edge executable not found in standard installation folders');
  // Do not invoke the default URL handler or a shell. Never log the ticket.
  await new Promise((resolve,reject)=>{
    const child=launch(executable,['--new-window',url],{shell:false,detached:true,stdio:'ignore',windowsHide:false});
    child.once('error',()=>reject(Error('Microsoft Edge launch failed')));
    child.once('spawn',()=>{child.unref();resolve();});
  });
}
module.exports={edgeCandidates,pairingUrl,openEdge};
