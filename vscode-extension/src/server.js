'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const {validConversation}=require('./conversation');
const {createLedger}=require('./ledger');
const {createJobs}=require('./jobs');
const {PORT,MAX_BODY,validate,authorized,perform,isReadOnly} = require('./core');
function startServer({root,approve,terminal,trash,trashDirectory,moveDirectory,checkpoints,history,onJobLog=()=>{},audit=()=>{},canAccess=()=>true,onConversation=()=>{},port=PORT}) {
  let token=crypto.randomBytes(32).toString('hex');
  let busy=false, active=true, ticket=null, expires=0, targetExtension=null, ticketAutoExchange=false;
  let readGrant=false, grantEpoch=0, sessionConversation=null;
  let ledger=createLedger(),jobs=createJobs({onLog:onJobLog});
  function revokeReadAccess(){readGrant=false;grantEpoch++;ledger.withhold();audit('Session read access revoked');}
  const server=http.createServer(async(req,res)=>{
    let record=null,historyId=null,finalState='interrupted',recoverable=false;
    const send=(code,obj)=>{finalState=code===200?'completed':'rejected_or_failed';if(record)record.finish(code,obj); if(!res.destroyed&&!res.writableEnded){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj));} };
    let owns=false;
    try {
      if(!active) return send(404,{status:'error',error:'Not found'});
      if(req.headers.host!==`127.0.0.1:${server.address().port}`)return send(403,{status:'error',error:'Host rejected'});
      const direct=req.method==='GET'&&req.url.match(/^\/connect-direct\/([a-f0-9]{64})$/);
      if(direct){
        audit('Browser opened direct pairing page');
        if(!targetExtension||!ticket||Date.now()>expires||!authorized('Bearer '+direct[1],ticket))return send(401,{status:'error',error:'Expired pairing link. Open ChatGPT from VS Code again.'});
        const nonce=crypto.randomBytes(18).toString('base64');
        const destination='chrome-extension://'+targetExtension+'/connect.html';
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; frame-ancestors 'none'; base-uri 'none'"});
        return res.end('<!doctype html><meta charset="utf-8"><title>AI Workspace Bridge</title><h1>AI Workspace Bridge</h1><p>Открываем установленное расширение браузера…</p><p><a id="open">Открыть расширение вручную, если переход не произошёл</a></p><script nonce="'+nonce+'">const destination='+JSON.stringify(destination)+'+"#"+location.port+":"+location.pathname.split("/").pop();document.getElementById("open").href=destination;location.replace(destination);</script>');
      }
      if(req.method==='GET' && (req.url==='/connect'||/^\/connect\/[a-f0-9]{64}$/.test(req.url))){
        audit('Browser opened connection page');
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"});
        return res.end('<!doctype html><meta charset="utf-8"><title>AI Workspace Bridge</title><h1>AI Workspace Bridge</h1><p>Connecting to ChatGPT. If this page stays open, install or reload the companion browser extension and click Open ChatGPT in VS Code again.</p>');
      }
      if(req.method!=='POST' || !['/call','/pair','/status','/receipt'].includes(req.url))return send(404,{status:'error',error:'Not found'});
      const origin=req.headers.origin;
      if(req.headers.host!==`127.0.0.1:${server.address().port}` || (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin))) return send(403,{status:'error',error:'Origin rejected'});
      if(req.url!=='/pair' && !authorized(req.headers.authorization,token)) return send(401,{status:'error',error:'Invalid session token'});
      if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return send(415,{status:'error',error:'JSON required'});
      if(req.url==='/status')return send(200,{status:'success'});
      if(req.url==='/pair'){
        audit('Browser pairing request received');
        if(targetExtension && origin && origin!=='chrome-extension://'+targetExtension){audit('Pair rejected: wrong browser extension');return send(403,{status:'error',error:'Unexpected browser extension'});}
        // Chromium extension workers may omit Origin. Require a custom header in that case; ordinary web origins are rejected above, and no CORS preflight is allowed.
        if(!origin && req.headers['x-awb-pair']!=='1'){audit('Pair rejected: missing extension header');return send(403,{status:'error',error:'Extension header required'});}
        let body='',n=0;for await(const chunk of req){n+=chunk.length;if(n>1024)return send(413,{status:'error',error:'Pair request too large'});body+=chunk.toString('utf8');}
        const offered=JSON.parse(body).ticket;
        if(!ticket||Date.now()>expires||typeof offered!=='string'||offered.length!==64||!authorized('Bearer '+offered,ticket)){audit('Pair rejected: invalid or expired ticket');return send(401,{status:'error',error:'Expired or invalid pairing ticket'});}
        const autoExchange=ticketAutoExchange;
        ticket=null;expires=0;targetExtension=null;ticketAutoExchange=false;audit('Browser paired'+(autoExchange?' · auto exchange authorized':''));
        return send(200,{status:'success',token,autoExchange,conversation:sessionConversation});
      }
      const chunks=[];let size=0;
      for await(const chunk of req){ size+=chunk.length;if(size>MAX_BODY){send(413,{status:'error',error:'Request too large'});return;}chunks.push(chunk); }
      const raw=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if(!active||!canAccess()||!authorized(req.headers.authorization,token))return send(403,{status:'error',error:'Session changed'});
      const call=req.url==='/call'?validate(raw):null;
      const conv=raw.conversation??null;
      if(conv!==null&&!validConversation(conv))return send(400,{status:'error',error:'Invalid conversation ID'});
      if(sessionConversation&&conv!==sessionConversation)return send(403,{status:'error',error:'Session belongs to a different conversation'});
      const requestId=raw.id??null;
      if(requestId!==null&&(typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(requestId)))return send(400,{status:'error',error:'Invalid request ID'});
      if(req.url==='/receipt'){
        if(!requestId)return send(400,{status:'error',error:'Request ID required'});
        return send(200,ledger.receipt(requestId,conv));
      }
      if(requestId){
        const prior=ledger.lookup(requestId,conv,call);
        if(prior)return send(prior.code,prior.body);
      }
      if(busy)return send(409,{status:'error',error:'Another request is pending'});
      if(requestId){record=ledger.begin(requestId,conv,call);if(!record)return send(429,{status:'error',error:'Session request limit reached'});}
      busy=true;owns=true;
      if(history)historyId=await history.begin({id:requestId,conversation:conv,action:call.action});
      audit(call.action+': requested');
      const readOnly=isReadOnly(call);
      const epoch=grantEpoch;
      if(!active||!canAccess()||res.destroyed||!authorized(req.headers.authorization,token))return send(403,{status:'error',error:'Workspace or session unavailable'});
      const autoApproved=readOnly&&readGrant;
      const decision=autoApproved?true:await approve(call);
      const accepted=decision===true||(readOnly&&decision==='read-session');
      if(!active||!canAccess()||!accepted||res.destroyed||!authorized(req.headers.authorization,token)||(readOnly&&epoch!==grantEpoch)){audit(call.action+': cancelled');return send(403,{status:'error',error:'Not approved or session stopped'});}
      if(conv&&!sessionConversation)sessionConversation=conv;
      if(conv){
        // Only a conversation that actually passed local approval is remembered.
        try{await onConversation(conv);}catch{audit('Could not remember conversation');}
      }
      if(!active||!canAccess()||res.destroyed||!authorized(req.headers.authorization,token)||(readOnly&&epoch!==grantEpoch))return send(403,{status:'error',error:'Session changed before operation'});
      if(readOnly&&decision==='read-session'){readGrant=true;audit('Read access granted for this session');}
      if(autoApproved)audit(call.action+': approved by session read permission');
      const guard=()=>active&&canAccess()&&!res.destroyed&&authorized(req.headers.authorization,token)&&(!readOnly||epoch===grantEpoch);
      const output=await perform(root,call,terminal,guard,{jobs,trash,trashDirectory,moveDirectory,checkpoints,history:history&&{
        list:async()=>{if(!conv)throw Error('A bound conversation is required');return (await history.list()).filter(x=>x.conversation===conv).slice(0,100);},
        recover:async id=>history.recover(id,conv)
      }});
      if(!active||!canAccess()||res.destroyed||!authorized(req.headers.authorization,token)||(readOnly&&epoch!==grantEpoch)){audit(call.action+': result withheld after session change');return send(403,{status:'error',error:'Session changed; result withheld'});}
      audit(call.action+': completed');
      const response={status:'success',name:call.action,output};
      // Persist only explicitly enabled, completed results; never save tokens or
      // automatically execute an interrupted request after a restart.
      if(historyId&&history.saveResult&&conv&&!['recover_result','history_list'].includes(call.action)){
        try{recoverable=await history.saveResult(historyId,conv,{id:requestId,...response});}catch{audit('Encrypted result could not be saved');}
      }
      if(!guard())return send(403,{status:'error',error:'Session changed; result withheld'});
      send(200,response);
    } catch(e){audit('Request failed');send(400,{status:'error',error:String(e.message||e)});}
    finally{if(historyId)try{await history.finish(historyId,finalState,finalState==='completed'&&recoverable);}catch{audit('History write failed');}if(owns)busy=false;}
  });
  server.headersTimeout=10000;server.requestTimeout=15000;server.maxHeadersCount=30;
  return new Promise((ok,fail)=>{
    server.once('error',fail);
    server.listen(port,'127.0.0.1',()=>{server.removeListener('error',fail);server.on('error',()=>audit('Server error'));ok({get token(){return token;},get readAccess(){return active&&readGrant;},revokeReadAccess,port:server.address().port,issueTicket(extensionId=null,{autoExchange=false,conversation=null}={}){if(!active)throw Error('Bridge stopped');if(extensionId!==null&&!/^[a-p]{32}$/.test(extensionId))throw Error('Invalid browser extension ID');if(conversation!==null&&(!extensionId||!validConversation(conversation)))throw Error('Invalid resume conversation');revokeReadAccess();ledger=createLedger();jobs.close();jobs=createJobs({onLog:onJobLog});sessionConversation=conversation;targetExtension=extensionId;ticketAutoExchange=Boolean(extensionId&&autoExchange===true);token=crypto.randomBytes(32).toString('hex');ticket=crypto.randomBytes(32).toString('hex');expires=Date.now()+90000;audit('New pairing ticket issued');return ticket;},stop(){active=false;jobs.close();revokeReadAccess();ticket=null;expires=0;targetExtension=null;ticketAutoExchange=false;sessionConversation=null;server.close();server.closeAllConnections?.();}});});
  });
}
module.exports={startServer};
