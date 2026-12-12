'use strict';
const crypto=require('node:crypto');
function createLedger(limit=200){
  const entries=new Map();
  const hash=call=>crypto.createHash('sha256').update(JSON.stringify(call)).digest('hex');
  return {
    lookup(id,conv,call){
      const e=entries.get(id);if(!e)return null;
      if(e.conv!==conv||e.hash!==hash(call))return {code:409,body:{status:'error',error:'Request ID reused with different arguments'}};
      if(e.state==='done')return {code:e.code,body:e.body};
      return {code:409,body:{status:'error',error:'Request already pending or result withheld'}};
    },
    begin(id,conv,call){
      if(entries.has(id)||entries.size>=limit)return null;
      const e={conv,hash:hash(call),state:'pending'};entries.set(id,e);
      return {finish(code,body){if(e.state==='pending'){e.state='done';e.code=code;e.body=body;}}};
    },
    receipt(id,conv){
      const e=entries.get(id);
      if(!e||e.conv!==conv)return {state:'unknown'};
      return e.state==='done'?{state:'done',body:e.body}:{state:e.state};
    },
    withhold(){for(const e of entries.values()){e.state='withheld';delete e.body;delete e.code;}}
  };
}
module.exports={createLedger};
