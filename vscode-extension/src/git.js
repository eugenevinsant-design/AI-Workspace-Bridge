'use strict';
const {execFile}=require('node:child_process');
const fs=require('node:fs/promises');
const path=require('node:path');
function validRef(name){
  return typeof name==='string'&&/^[A-Za-z0-9][A-Za-z0-9_/-]{0,79}$/.test(name)&&!name.includes('..')&&!name.includes('//')&&!name.endsWith('/')&&name.split('/').every(s=>!s.endsWith('.lock'));
}
function validateGit(action,a,parts){
  if(action==='git_diff'&&a.staged!==undefined&&typeof a.staged!=='boolean')throw Error('staged must be boolean');
  if(action==='git_stage'){
    if(!Array.isArray(a.paths)||a.paths.length<1||a.paths.length>24)throw Error('Specify 1–24 file paths');
    a.paths.forEach(p=>parts(p));
  }
  if(action==='git_commit'&&(typeof a.message!=='string'||!a.message.trim()||a.message.length>1000||a.message.includes('\0')))throw Error('Invalid commit message');
  if(['git_branch','git_switch','git_merge'].includes(action)&&!validRef(a.name))throw Error('Invalid local branch name');
  if(['git_pull','git_push'].includes(action)&&(!validRef(a.branch)||typeof a.remote!=='string'||! /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(a.remote)))throw Error('Specify an existing configured remote and branch');
}
const cleanText=s=>String(s||'').replace(/https?:\/\/[^/\s@]+@/gi,'https://[redacted]@');
const invoke=(root,args)=>new Promise(resolve=>execFile('git',['--no-pager','--literal-pathspecs','-c','protocol.ext.allow=never',...args],{cwd:root,shell:false,timeout:60000,maxBuffer:64*1024,windowsHide:true,encoding:'utf8',env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0'}},(error,stdout,stderr)=>resolve({exitCode:error?typeof error.code==='number'?error.code:null:0,stdout:cleanText(stdout),stderr:cleanText(stderr),error:error?cleanText(error.message).slice(0,1000):null})));
async function runGit(root,action,a,guard){
  const top=await invoke(root,['rev-parse','--show-toplevel']);
  if(top.exitCode!==0)throw Error('Workspace is not a Git repository');
  const same=(x,y)=>process.platform==='win32'?x.toLowerCase()===y.toLowerCase():x===y;
  if(!same(await fs.realpath(path.resolve(top.stdout.trim())),await fs.realpath(root)))throw Error('Open the Git repository root, not a nested workspace');
  if(!guard())throw Error('Session changed');
  if(['git_switch','git_pull','git_merge'].includes(action)){
    const state=await invoke(root,['status','--porcelain','--untracked-files=normal']);
    if(state.exitCode!==0||state.stdout.trim())throw Error('Commit or otherwise resolve existing changes before switching, pulling or merging');
  }
  if(['git_switch','git_merge','git_push'].includes(action)){
    const branch=action==='git_push'?a.branch:a.name;
    const ref=await invoke(root,['show-ref','--verify','refs/heads/'+branch]);
    if(ref.exitCode!==0)throw Error('Local branch does not exist');
  }
  if(['git_pull','git_push'].includes(action)){
    const remotes=await invoke(root,['remote']);
    if(remotes.exitCode!==0||!remotes.stdout.split(/\r?\n/).includes(a.remote))throw Error('Remote is not configured in this repository');
    if(action==='git_pull'){
      const current=await invoke(root,['branch','--show-current']);
      if(current.exitCode!==0||current.stdout.trim()!==a.branch)throw Error('Switch to the matching local branch first');
    }
  }
  if(!guard())throw Error('Session changed');
  const args=action==='git_status'?['status','--short','--branch','--untracked-files=normal']:
    action==='git_diff'?['diff','--no-ext-diff','--no-textconv',...(a.staged?['--cached']:[]),'--']:
    action==='git_log'?['log','-20','--oneline','--no-decorate']:
    action==='git_stage'?['add','--',...a.paths]:
    action==='git_commit'?['commit','-m',a.message]:
    action==='git_branch'?['branch','--',a.name]:
    action==='git_switch'?['switch','--no-guess',a.name]:
    action==='git_merge'?['merge','--ff-only','refs/heads/'+a.name]:
    action==='git_pull'?['pull','--ff-only','--no-rebase',a.remote,'refs/heads/'+a.branch]:
    action==='git_push'?['push',a.remote,'refs/heads/'+a.branch+':refs/heads/'+a.branch]:
    action==='git_conflicts'?['diff','--name-only','--diff-filter=U','--']:null;
  if(!args)throw Error('Unknown Git operation');return invoke(root,args);
}
module.exports={validateGit,runGit,validRef};
