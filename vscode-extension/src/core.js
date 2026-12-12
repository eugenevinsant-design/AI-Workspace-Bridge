'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const MAX_FILE = 64 * 1024;
const MAX_BODY = 128 * 1024;
const PORT = 18761;
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const deny = name => /^(?:\.|node_modules$|__pycache__$|venv$|secrets?$|credentials?$|id_(?:rsa|ed25519|ecdsa)$)/i.test(name) || /(?:\.(?:pem|key|pfx|p12|kdbx|pkl|pt|pth|cbm|zip|gz|sqlite|db)$|(?:^|[-_.])(?:token|secret|password|credential|api[-_]?key)(?:[-_.]|$))/i.test(name);
function parts(p, allowRoot = false) {
  if (allowRoot && (p === '.' || p === '')) return [];
  if (typeof p !== 'string' || !p || p.length > 1024 || /[\\:\x00-\x1f]/.test(p) || p.startsWith('/')) throw Error('Use a relative path with / separators');
  const a = p.split('/');
  if (a.some(n => !n || n === '..' || n === '.' || /[. ]$/.test(n) || n.includes('~') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(n) || deny(n))) throw Error('Blocked path');
  return a;
}
function inside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}
async function resolve(root, p, {allowRoot=false, create=false} = {}) {
  const a = parts(p, allowRoot); const realRoot = await fs.realpath(root); let cur = realRoot;
  for (let i=0; i<a.length; i++) {
    cur = path.join(cur, a[i]);
    let st;
    try { st = await fs.lstat(cur); }
    catch (e) { if (e.code === 'ENOENT' && create && i === a.length-1) return cur; throw e; }
    if (st.isSymbolicLink() || !inside(realRoot, await fs.realpath(cur))) throw Error('Symlinks and external paths are blocked');
    if (i < a.length-1 && !st.isDirectory()) throw Error('Parent is not a directory');
  }
  return cur;
}
function text(s, max, label) { if (typeof s !== 'string' || s.length > max || s.includes('\0')) throw Error('Invalid '+label); return s; }
const EXECUTABLES = new Set(['python','python3','py','git','node']);
const ACTIONS = new Set(['list_files','read_file','write_file','run_process','run_terminal']);
function validate(req) {
  if (!req || typeof req !== 'object' || Array.isArray(req) || !ACTIONS.has(req.action)) throw Error('Unknown action');
  const a = req.arguments;
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw Error('Expected arguments object');
  if (req.action === 'list_files') parts(a.path ?? '.', true);
  if (['read_file','write_file'].includes(req.action)) parts(a.path);
  if (req.action === 'write_file') {
    text(a.content,MAX_FILE,'content');
    if (Buffer.byteLength(a.content) > MAX_FILE) throw Error('Content too large');
    if (a.expected_sha256 !== null && (typeof a.expected_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(a.expected_sha256))) throw Error('Expected existing file SHA-256 or null for a new file');
  }
  if (req.action === 'run_process') {
    if (!EXECUTABLES.has(a.program) || !Array.isArray(a.args) || a.args.length > 40) throw Error('Unsupported executable or arguments');
    a.args.forEach(x => text(x,2048,'argument'));
    if (a.cwd !== undefined) parts(a.cwd,true);
  }
  if (req.action === 'run_terminal') { text(a.command,4000,'command'); if (!a.command.trim() || /[\x00-\x1f]/.test(a.command)) throw Error('One visible command only'); if(a.cwd!==undefined) parts(a.cwd,true); }
  return {action:req.action, arguments:a};
}
async function readFile(file) {
  const st = await fs.stat(file);
  if (!st.isFile() || st.nlink > 1 || st.size > MAX_FILE) throw Error('Only regular text files up to 64 KiB');
  const buf = await fs.readFile(file);
  if (buf.length > MAX_FILE || buf.includes(0)) throw Error('Not a small text file');
  const content = new TextDecoder('utf-8',{fatal:true}).decode(buf);
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:ghp_|github_pat_|sk-)[A-Za-z0-9_-]{20,}/.test(content)) throw Error('Possible credential detected; refusing to read');
  return {content,sha256:sha256(buf)};
}
async function perform(root, request, terminal) {
  const {action, arguments:a} = validate(request);
  if (action === 'list_files') {
    const dir = await resolve(root,a.path??'.',{allowRoot:true});
    const all = await fs.readdir(dir,{withFileTypes:true});
    const allowed = all.filter(x => !deny(x.name) && !x.isSymbolicLink() && (x.isDirectory()||x.isFile()));
    return {entries:allowed.slice(0,200).map(x=>({name:x.name,type:x.isDirectory()?'directory':'file'})),truncated:allowed.length>200};
  }
  if (action === 'read_file') return readFile(await resolve(root,a.path));
  if (action === 'write_file') {
    const file = await resolve(root,a.path,{create:a.expected_sha256===null});
    if (a.expected_sha256 === null) await fs.writeFile(file,a.content,{flag:'wx',encoding:'utf8'});
    else {
      const previous = await readFile(file);
      if (previous.sha256 !== a.expected_sha256) throw Error('File changed; read it again before writing');
      const tmp = path.join(path.dirname(file), '.awb-' + crypto.randomBytes(12).toString('hex'));
      try {
        const mode=(await fs.stat(file)).mode & 0o777;
        await fs.writeFile(tmp,a.content,{flag:'wx',encoding:'utf8',mode});
        const again=await readFile(await resolve(root,a.path));
        if (again.sha256 !== a.expected_sha256) throw Error('File changed during write');
        await fs.rename(tmp,file);
      } finally { await fs.unlink(tmp).catch(()=>{}); }
    }
    return {path:a.path,sha256:sha256(a.content)};
  }
  const cwd = await resolve(root,a.cwd??'.',{allowRoot:true});
  if (!(await fs.stat(cwd)).isDirectory()) throw Error('cwd must be a directory');
  if (action === 'run_terminal') { if (!terminal) throw Error('Terminal unavailable'); terminal(a.command,cwd); return {started:true,note:'Visible terminal started; output is not captured automatically.'}; }
  return new Promise(resolveResult => {
    execFile(a.program,a.args,{cwd,shell:false,timeout:15000,maxBuffer:64*1024,windowsHide:true,encoding:'utf8'},(error,stdout,stderr)=>{
      resolveResult({exitCode:error? (typeof error.code==='number'?error.code:null):0,stdout,stderr,error:error?String(error.message).slice(0,2000):null});
    });
  });
}
function authorized(header,token) {
  const a=Buffer.from(header||''); const b=Buffer.from('Bearer '+token);
  return a.length===b.length && crypto.timingSafeEqual(a,b);
}
module.exports={PORT,MAX_BODY,MAX_FILE,sha256,validate,perform,authorized,resolve};
