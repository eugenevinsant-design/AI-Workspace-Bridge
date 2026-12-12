'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const {PORT,MAX_BODY,validate,authorized,perform} = require('./core');
function startServer({root,approve,terminal,audit=()=>{},port=PORT}) {
  const token=crypto.randomBytes(32).toString('hex');
  let busy=false, active=true;
  const server=http.createServer(async(req,res)=>{
    const send=(code,obj)=>{ if(!res.destroyed&&!res.writableEnded){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj));} };
    let owns=false;
    try {
      if(!active || req.method!=='POST' || req.url!=='/call') return send(404,{status:'error',error:'Not found'});
      const origin=req.headers.origin;
      if(req.headers.host!==`127.0.0.1:${server.address().port}` || (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin))) return send(403,{status:'error',error:'Origin rejected'});
      if(!authorized(req.headers.authorization,token)) return send(401,{status:'error',error:'Invalid session token'});
      if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return send(415,{status:'error',error:'JSON required'});
      if(busy) return send(409,{status:'error',error:'Another request is pending'});
      busy=true;owns=true;
      const chunks=[];let size=0;
      for await(const chunk of req){ size+=chunk.length;if(size>MAX_BODY){send(413,{status:'error',error:'Request too large'});return;}chunks.push(chunk); }
      const call=validate(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      audit(`${call.action}: requested`);
      const accepted=await approve(call);
      if(!active||!accepted||res.destroyed){audit(`${call.action}: cancelled`);return send(403,{status:'error',error:'Not approved or session stopped'});}
      const output=await perform(root,call,terminal);
      audit(`${call.action}: completed`);
      send(200,{status:'success',name:call.action,output});
    } catch(e){audit('Request failed');send(400,{status:'error',error:String(e.message||e)});}
    finally{if(owns)busy=false;}
  });
  server.headersTimeout=10000;server.requestTimeout=15000;server.maxHeadersCount=30;
  return new Promise((ok,fail)=>{
    server.once('error',fail);
    server.listen(port,'127.0.0.1',()=>{server.removeListener('error',fail);server.on('error',()=>audit('Server error'));ok({token,port:server.address().port,stop(){active=false;server.close();server.closeAllConnections?.();}});});
  });
}
module.exports={startServer};
