'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
// In-memory undo records only for changes made by this batch. Never overwrite
// files modified by another process or perform undo after session revocation.
function createJournal({root,resolve,readText,sha256,guard}){
  const entries=[];
  return {
    get size(){return entries.length;},
    file(rel,before,after){entries.push({kind:'file',rel,before,after});},
    directory(rel){entries.push({kind:'directory',rel});},
    async rollback(){
      const results=[];
      for(const e of [...entries].reverse()){
        try{
          if(!guard())throw Error('Session no longer active');
          const file=await resolve(root,e.rel);
          if(e.kind==='directory'){
            if(!(await fs.lstat(file)).isDirectory())throw Error('Directory changed');
            if(!guard())throw Error('Session no longer active');
            await fs.rmdir(file);
          }else{
            const r=await readText(file);
            if(r.sha256!==e.after)throw Error('File changed externally');
            if(!guard())throw Error('Session no longer active');
            if(!e.before)await fs.unlink(file);
            else{
              const temp=path.join(path.dirname(file),'.awb-undo-'+crypto.randomBytes(12).toString('hex'));
              try{
                await fs.writeFile(temp,e.before.buf,{flag:'wx',mode:e.before.mode});
                const again=await readText(await resolve(root,e.rel));
                if(again.sha256!==e.after||!guard())throw Error('File or session changed during rollback');
                await fs.rename(temp,file);
              }finally{await fs.unlink(temp).catch(()=>{});}
            }
          }
          results.push({path:e.rel,status:'restored'});
        }catch(e2){results.push({path:e.rel,status:'error',error:String(e2.message||e2)});}
      }
      return {ok:results.every(x=>x.status==='restored'),entries:results};
    }
  };
}
module.exports={createJournal};
