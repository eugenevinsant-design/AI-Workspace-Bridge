'use strict';
const {execFile}=require('node:child_process');
const fs=require('node:fs/promises');
const path=require('node:path');
function validateGit(action,a,parts){
  if(action==='git_diff'&&a.staged!==undefined&&typeof a.staged!=='boolean')throw Error('staged must be boolean');
  if(action==='git_stage'){
    if(!Array.isArray(a.paths)||a.paths.length<1||a.paths.length>24)throw Error('Specify 1–24 file paths');
    a.paths.forEach(p=>parts(p));
  }
  if(action==='git_commit'&&(typeof a.message!=='string'||!a.message.trim()||a.message.length>1000||a.message.includes('\0')))throw Error('Invalid commit message');
  if(action==='git_branch'&&(typeof a.name!=='string'||! /^[A-Za-z0-9][A-Za-z0-9_/-]{0,79}$/.test(a.name)||a.name.includes('..')||a.name.includes('//')||a.name.endsWith('/')||a.name.split('/').some(s=>s.startsWith('.')||s.endsWith('.lock'))))throw Error('Invalid branch name');
}
const invoke=(root,args)=>new Promise(resolve=>execFile('git',['--no-pager','--literal-pathspecs',...args],{cwd:root,shell:false,timeout:15000,maxBuffer:64*1024,windowsHide:true,encoding:'utf8',env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0'}},(error,stdout,stderr)=>resolve({exitCode:error?typeof error.code==='number'?error.code:null:0,stdout,stderr,error:error?String(error.message).slice(0,1000):null})));
async function runGit(root,action,a,guard){
  const top=await invoke(root,['rev-parse','--show-toplevel']);
  if(top.exitCode!==0)throw Error('Workspace is not a Git repository');
  const same=(x,y)=>process.platform==='win32'?x.toLowerCase()===y.toLowerCase():x===y;
  if(!same(await fs.realpath(path.resolve(top.stdout.trim())),await fs.realpath(root)))throw Error('Open the Git repository root, not a nested workspace');
  if(!guard())throw Error('Session changed');
  const args=action==='git_status'?['status','--short','--branch','--untracked-files=normal']:
    action==='git_diff'?['diff','--no-ext-diff','--no-textconv',...(a.staged?['--cached']:[]),'--']:
    action==='git_log'?['log','-20','--oneline','--no-decorate']:
    action==='git_stage'?['add','--',...a.paths]:
    action==='git_commit'?['commit','-m',a.message]:
    action==='git_branch'?['branch','--',a.name]:null;
  if(!args)throw Error('Unknown Git operation');return invoke(root,args);
}
module.exports={validateGit,runGit};
