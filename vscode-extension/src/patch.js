'use strict';
function editRange(before,start,end,replacement){
  const bom=before.startsWith('\uFEFF')?'\uFEFF':'';
  const body=bom?before.slice(1):before;
  const lines=body.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g)||[];
  if(lines.at(-1)==='')lines.pop();
  if(!lines.length)lines.push('');
  if(start<1||end<start||end>lines.length)throw Error('Range exceeds file length');
  const removed=lines.slice(start-1,end).join('');
  const eol=removed.match(/\r\n|\n|\r/)?.[0]||body.match(/\r\n|\n|\r/)?.[0]||'\n';
  const tail=lines[end-1].match(/(?:\r\n|\n|\r)$/)?.[0]||'';
  const normalized=replacement.replace(/\r\n|\n|\r/g,eol);
  return bom+lines.slice(0,start-1).join('')+(normalized===''?'':normalized+(tail&&!normalized.endsWith(eol)?tail:''))+lines.slice(end).join('');
}
module.exports={editRange};
