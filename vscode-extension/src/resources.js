'use strict';
const os=require('node:os');
const {execFile}=require('node:child_process');
function totals(){
  let total=0,idle=0;for(const c of os.cpus()){idle+=c.times.idle;total+=Object.values(c.times).reduce((a,b)=>a+b,0);}return {total,idle};
}
async function systemStatus(){
  const before=totals();await new Promise(r=>setTimeout(r,200));const after=totals(),dt=after.total-before.total;
  const cpu=dt>0?Math.max(0,Math.min(100,100*(1-(after.idle-before.idle)/dt))):null;
  const gpu=await new Promise(resolve=>execFile('nvidia-smi',['--query-gpu=name,memory.total,memory.used,utilization.gpu','--format=csv,noheader,nounits'],{shell:false,timeout:3000,maxBuffer:16384,windowsHide:true,encoding:'utf8'},(error,stdout)=>{
    if(error)return resolve(null);
    const result=stdout.trim().split(/\r?\n/).map(line=>{const a=line.split(',').map(s=>s.trim());return {name:a[0],memory_total_mib:Number(a[1]),memory_used_mib:Number(a[2]),utilization_percent:Number(a[3])};}).filter(x=>x.name&&Number.isFinite(x.memory_total_mib)&&Number.isFinite(x.memory_used_mib)&&Number.isFinite(x.utilization_percent));
    resolve(result.length?result:null);
  }));
  return {platform:process.platform,cpu_logical:os.cpus().length,cpu_usage_percent:cpu,memory_total:os.totalmem(),memory_free:os.freemem(),gpu,note:gpu?null:'NVIDIA monitoring unavailable; nvidia-smi must be installed and accessible.'};
}
module.exports={systemStatus};
