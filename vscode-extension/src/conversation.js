'use strict';
function validConversation(id){
  return typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);
}
function conversationFromUrl(raw){
  try{
    const u=new URL(String(raw).trim());
    if(u.origin!=='https://chatgpt.com'||u.username||u.password||u.search||u.hash)return null;
    const match=u.pathname.match(/^\/c\/([^/]+)\/?$/);
    return match&&validConversation(match[1])?match[1]:null;
  }catch{return null;}
}
const conversationUrl=id=>validConversation(id)?'https://chatgpt.com/c/'+id:null;
module.exports={validConversation,conversationFromUrl,conversationUrl};
