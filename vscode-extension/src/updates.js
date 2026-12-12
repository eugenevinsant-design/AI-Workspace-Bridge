'use strict';
const API='https://api.github.com/repos/eugenevinsant-design/AI-Workspace-Bridge/releases/latest';
const BASE='https://github.com/eugenevinsant-design/AI-Workspace-Bridge/releases/tag/';
function newer(tag,current){
  const parse=v=>/^v?\d+\.\d+\.\d+$/.test(v)?v.replace(/^v/,'').split('.').map(Number):null;
  const a=parse(tag),b=parse(current);if(!a||!b)return false;
  for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]>b[i];}return false;
}
async function checkRelease(current,fetcher=fetch){
  const r=await fetcher(API,{headers:{Accept:'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(r.status===404)return null;
  if(!r.ok)throw Error('GitHub HTTP '+r.status);
  const x=await r.json();
  if(x.draft||x.prerelease||!newer(x.tag_name,current))return null;
  return {version:x.tag_name.replace(/^v/,''),url:BASE+x.tag_name};
}
module.exports={newer,checkRelease};
