const enc=new TextEncoder(),dec=new TextDecoder();
const b64=a=>btoa(Array.from(new Uint8Array(a),x=>String.fromCharCode(x)).join('')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const un64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const rand=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const now=()=>Math.floor(Date.now()/1000);
const json=(x,status=200,headers={})=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()',...headers}});
const err=(m,status=400)=>Object.assign(new Error(m),{status});
const cookie=(r,n)=>r.headers.get('Cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith(n+'='))?.slice(n.length+1);
const setCookie=(n,v,age)=>n+'='+v+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age;
const redirect=(url,cookies=[])=>{const h=new Headers({Location:url,'Cache-Control':'no-store'});for(const c of cookies)h.append('Set-Cookie',c);return new Response(null,{status:302,headers:h});};
export async function withProjectLock(env,scriptId,operation,leaseSeconds=180){
  const token=rand(),timestamp=now();
  const acquired=await env.DB.prepare('INSERT INTO project_locks (script_id,lock_token,expires) VALUES(?,?,?) ON CONFLICT(script_id) DO UPDATE SET lock_token=excluded.lock_token,expires=excluded.expires WHERE project_locks.expires<=? RETURNING lock_token').bind(scriptId,token,timestamp+leaseSeconds,timestamp).first();
  if(!acquired)throw err('Another save or deployment is already running for this Apps Script project. Wait a moment and try again.',409);
  try{return await operation();}
  finally{await env.DB.prepare('DELETE FROM project_locks WHERE script_id=? AND lock_token=?').bind(scriptId,token).run();}
}
export async function rateLimit(env,identity,limit,windowSeconds=60){
  if(!env.DB)throw err('Rate limiting database unavailable',503);
  const digest=b64(await crypto.subtle.digest('SHA-256',enc.encode(identity)));
  const bucket=Math.floor(now()/windowSeconds)*windowSeconds;
  const row=await env.DB.prepare('INSERT INTO rate_limits (key,window_start,count,expires) VALUES(?,?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.window_start=excluded.window_start THEN rate_limits.count+1 ELSE 1 END,window_start=excluded.window_start,expires=excluded.expires RETURNING count').bind(digest,bucket,bucket+windowSeconds*2).first();
  if(!row)throw err('Rate limiter unavailable',503);
  if(row.count>limit){const e=err('Too many requests. Please wait before trying again.',429);e.retryAfter=Math.max(1,windowSeconds-(now()-bucket));throw e;}
  if(row.count===1&&bucket%300===0)await env.DB.prepare('DELETE FROM rate_limits WHERE expires<?').bind(now()).run();
}
async function key(env){if(!env.SESSION_SECRET||env.SESSION_SECRET.length<32)throw err('Configure SESSION_SECRET',503);return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',enc.encode(env.SESSION_SECRET)),{name:'AES-GCM'},false,['encrypt','decrypt']);}
async function seal(env,value){const iv=crypto.getRandomValues(new Uint8Array(12));return b64(iv)+'.'+b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(env),enc.encode(JSON.stringify(value))));}
async function open(env,value){try{const [iv,data]=value.split('.');return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(iv)},await key(env),un64(data))));}catch{return null;}}
export function clean(files){if(!Array.isArray(files)||files.length>500)throw err('Invalid files');const seen=new Set();return files.map(({name,type,source})=>{if(typeof name!=='string'||!name.trim()||/[\\/\x00-\x1f]/.test(name)||!['SERVER_JS','HTML','JSON'].includes(type)||typeof source!=='string'||seen.has(name))throw err('Invalid or duplicate file');seen.add(name);return {name,type,source};});}
export function validate(files){files=clean(files);const m=files.find(f=>f.name==='appsscript'&&f.type==='JSON');if(!m)throw err('Manifest required');JSON.parse(m.source);return files;}
export async function hash(files) {
  const canonical = JSON.stringify(clean(files).sort((a,b) => a.name.localeCompare(b.name)));
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(canonical));
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
}
async function tokenRequest(env,params){const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({...params,client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET})});const d=await r.json();if(!r.ok)throw err('Google authorization failed; reconnect Google',401);return {...d,expiry:now()+Number(d.expires_in||3600)};}
async function session(req,env){const id=cookie(req,'gas_session');if(!id||! /^[A-Za-z0-9_-]{43}$/.test(id))return null;const row=await env.DB.prepare('SELECT * FROM sessions WHERE id=? AND expires>?').bind(id,now()).first();if(!row)return null;const tokens=await open(env,row.token);if(!tokens)return null;return {...row,tokens};}
async function access(env,s){if(s.tokens.expiry>now()+60)return s.tokens.access_token;if(!s.tokens.refresh_token)throw err('Reconnect Google',401);const t=await tokenRequest(env,{grant_type:'refresh_token',refresh_token:s.tokens.refresh_token});s.tokens={...s.tokens,...t};await env.DB.prepare('UPDATE sessions SET token=? WHERE id=?').bind(await seal(env,s.tokens),s.id).run();return s.tokens.access_token;}
async function google(env,s,path,method='GET',data){const r=await fetch('https://script.googleapis.com/v1/'+path,{method,headers:{Authorization:'Bearer '+await access(env,s),'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});const d=await r.json();if(!r.ok)throw Object.assign(err(d.error?.message||'Google API error',r.status),{googleError:d.error});return d;}
export function classifyAccess(e){const msg=String(e?.message||'');const details=e?.googleError?.details||[];const reasons=details.map(x=>x.reason||'');if(/usersettings|user settings|has not enabled the apps script api|apps script api.*(?:not enabled|disabled).*user/i.test(msg))return 'disabled';if(e?.status===401||reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')||/insufficient authentication scopes/i.test(msg))return 'reauthorize';if(reasons.includes('SERVICE_DISABLED'))return 'service_disabled';if(e?.status===403)return 'denied';return 'unknown';}
async function checkAccess(env,s,id){if(!id){const row=await env.DB.prepare('SELECT script_id FROM projects WHERE owner=? ORDER BY updated DESC LIMIT 1').bind(s.owner).first();id=row?.script_id;}if(!id)return {state:'unknown',message:'Open a project to verify Apps Script API access. Google provides no account-level settings read endpoint.'};if(!/^[A-Za-z0-9_-]+$/.test(id))throw err('Invalid Script ID');try{await google(env,s,'projects/'+id+'/content');return {state:'enabled',message:'Read access verified for this project.'};}catch(e){return {state:classifyAccess(e),message:e.message};}}
export async function verifyContent(expected,read){const wanted=await hash(expected);const raw=await read();const actual=await hash(raw.files);if(actual!==wanted)throw err('Save verification failed: Google source differs from the draft. Export your draft and reload the project before retrying.',409);return {raw,hash:actual};}
async function body(req){const raw=await req.text();if(raw.length>4_000_000)throw err('Project exceeds 4 MB limit',413);return JSON.parse(raw);}
async function saveBackup(env,s,id,files){const raw=JSON.stringify(files);if(enc.encode(raw).length>4_000_000)throw err('Backup exceeds 4 MB limit',413);const bid=rand(),parts=[];for(let i=0;i<raw.length;i+=100000)parts.push(raw.slice(i,i+100000));const encrypted=await Promise.all(parts.map((p,i)=>seal(env,{owner:s.owner,script:id,backup:bid,part:i,data:p})));await env.DB.batch([env.DB.prepare('INSERT INTO backups VALUES(?,?,?,?,?)').bind(bid,s.owner,id,now(),parts.length),...encrypted.map((p,i)=>env.DB.prepare('INSERT INTO backup_chunks VALUES(?,?,?)').bind(bid,i,'v2:'+p))]);return bid;}
const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.metadata.readonly';
const hasDrive=t=>String(t?.scope||'').split(/\s+/).includes(DRIVE_SCOPE);
async function driveList(env,s,page){
  const d=s.tokens.discovery;
  if(!d||!hasDrive(d))throw err('Enable Auto Discovery first',403);
  let token=d;
  if(token.expiry<=now()+60){
    if(!token.refresh_token)throw err('Discovery authorization expired. Disable and enable it again.',401);
    const fresh=await tokenRequest(env,{grant_type:'refresh_token',refresh_token:token.refresh_token});
    token={...token,...fresh};
    if(!hasDrive(token))throw err('Drive permission missing',403);
    s.tokens={...s.tokens,discovery:token};
    await env.DB.prepare('UPDATE sessions SET token=? WHERE id=?').bind(await seal(env,s.tokens),s.id).run();
  }
  const q=new URLSearchParams({q:"trashed = false and mimeType = 'application/vnd.google-apps.script'",fields:'nextPageToken,incompleteSearch,files(id,name,modifiedTime,ownedByMe)',pageSize:'100',orderBy:'modifiedTime desc',spaces:'drive'});
  if(page)q.set('pageToken',page);
  const res=await fetch('https://www.googleapis.com/drive/v3/files?'+q,{headers:{Authorization:'Bearer '+token.access_token}});
  const data=await res.json();
  if(!res.ok)throw err(data.error?.message||'Drive discovery failed',res.status);
  return {projects:(data.files||[]).map(x=>({id:x.id,name:x.name,modifiedTime:x.modifiedTime,owned:!!x.ownedByMe})),nextPageToken:data.nextPageToken||null,incompleteSearch:!!data.incompleteSearch};
}
async function route(req,env){const u=new URL(req.url),p=u.pathname,method=req.method,base=env.BASE_URL||u.origin;
if(p==='/healthz')return json({ok:true,platform:'cloudflare'});
const clientIp=req.headers.get('CF-Connecting-IP')||'unknown';
if(p==='/auth/login')await rateLimit(env,'ip:'+clientIp+':login',8);
if(p==='/auth/discovery'&&method==='GET')await rateLimit(env,'ip:'+clientIp+':discovery',8);
if(p==='/auth/callback')await rateLimit(env,'ip:'+clientIp+':callback',20);
if(p==='/auth/login'){if(!env.GOOGLE_CLIENT_ID||!env.GOOGLE_CLIENT_SECRET)throw err('Configure Google OAuth secrets',503);const state=rand(),verifier=rand(),challenge=b64(await crypto.subtle.digest('SHA-256',enc.encode(verifier)));const q=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:base+'/auth/callback',response_type:'code',scope:'openid email https://www.googleapis.com/auth/script.projects https://www.googleapis.com/auth/script.deployments',access_type:'offline',prompt:'consent',state,code_challenge:challenge,code_challenge_method:'S256'});return redirect('https://accounts.google.com/o/oauth2/v2/auth?'+q,[setCookie('gas_oauth',await seal(env,{state,verifier,exp:now()+600}),600)]);}
if(p==='/auth/discovery'&&method==='GET'){
  const s=await session(req,env);if(!s)throw err('Connect Google first',401);
  const state=rand(),verifier=rand(),challenge=b64(await crypto.subtle.digest('SHA-256',enc.encode(verifier)));
  const q=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:base+'/auth/callback',response_type:'code',scope:'openid '+DRIVE_SCOPE,access_type:'offline',prompt:'consent select_account',state,code_challenge:challenge,code_challenge_method:'S256',login_hint:s.owner});
  return redirect('https://accounts.google.com/o/oauth2/v2/auth?'+q,[setCookie('gas_discovery',await seal(env,{state,verifier,session:s.id,exp:now()+600}),600)]);
}
if(p==='/auth/callback'&&cookie(req,'gas_discovery')){
  const st=await open(env,cookie(req,'gas_discovery'));
  if(st&&st.state===u.searchParams.get('state')){
    const clear=setCookie('gas_discovery','',0);
    const s=await session(req,env);
    if(!s||s.id!==st.session||st.exp<now()||!u.searchParams.get('code'))return redirect('/?discovery=cancelled',[clear]);
    try{
      const t=await tokenRequest(env,{grant_type:'authorization_code',code:u.searchParams.get('code'),redirect_uri:base+'/auth/callback',code_verifier:st.verifier});
      const r=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+t.access_token}});
      const user=await r.json();
      if(!r.ok||user.sub!==s.owner||!hasDrive(t))return redirect('/?discovery=account_or_permission',[clear]);
      s.tokens={...s.tokens,discovery:t};
      await env.DB.prepare('UPDATE sessions SET token=? WHERE id=?').bind(await seal(env,s.tokens),s.id).run();
      return redirect('/?discovery=enabled',[clear]);
    }catch{return redirect('/?discovery=failed',[clear]);}
  }
}
if(p==='/auth/callback'){const st=await open(env,cookie(req,'gas_oauth')||'');if(!st||st.exp<now()||st.state!==u.searchParams.get('state')||!u.searchParams.get('code'))throw err('Invalid OAuth callback');const t=await tokenRequest(env,{grant_type:'authorization_code',code:u.searchParams.get('code'),redirect_uri:base+'/auth/callback',code_verifier:st.verifier});const r=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+t.access_token}});const user=await r.json();if(!r.ok||!user.sub||!user.email_verified)throw err('Google identity unavailable',403);if(env.ALLOWED_EMAIL&&user.email.toLowerCase()!==env.ALLOWED_EMAIL.toLowerCase())throw err('Account not allowed',403);const sid=rand();await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE expires<=?').bind(now()),env.DB.prepare('INSERT INTO sessions VALUES(?,?,?,?)').bind(sid,user.sub,await seal(env,{...t,email:user.email}),now()+30*86400)]);return redirect('/',[setCookie('gas_session',sid,30*86400),setCookie('gas_oauth','',0)]);}
if(!p.startsWith('/api/')){const res=await env.ASSETS.fetch(req);const headers=new Headers(res.headers);headers.set('X-Content-Type-Options','nosniff');headers.set('Referrer-Policy','no-referrer');headers.set('X-Frame-Options','DENY');headers.set('Strict-Transport-Security','max-age=31536000');headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');headers.set('Cross-Origin-Resource-Policy','same-origin');headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");return new Response(res.body,{status:res.status,headers});}
if(p.startsWith('/api/'))await rateLimit(env,'ip:'+clientIp+':api',240);
const s=await session(req,env);if(s){await rateLimit(env,'session:'+s.id+':api',120);if(!['GET','HEAD'].includes(method))await rateLimit(env,'session:'+s.id+':write',30);}if(p==='/api/session'&&method==='GET'){let email=s?.tokens.email||null;if(s&&!email){try{const r=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+await access(env,s)}});const user=await r.json();if(r.ok&&user.sub===s.owner&&user.email_verified){email=user.email;s.tokens={...s.tokens,email};await env.DB.prepare('UPDATE sessions SET token=? WHERE id=?').bind(await seal(env,s.tokens),s.id).run();}}catch{}}return json({connected:!!s,platform:'cloudflare',discovery:hasDrive(s?.tokens.discovery),email,draftKey:s?b64(await crypto.subtle.digest('SHA-256',enc.encode('gas-draft:'+s.owner))):null});}if(!s)throw err('Connect Google first',401);
if(!['GET','HEAD'].includes(method)&&(req.headers.get('Origin')!==base||req.headers.get('x-gas-studio')!=='1'))throw err('Invalid request origin',403);
if(p==='/api/logout'&&method==='POST'){await env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(s.id).run();return json({ok:true},200,{'Set-Cookie':setCookie('gas_session','',0)});}
if(p==='/api/discovery'&&method==='GET')return json(await driveList(env,s,u.searchParams.get('pageToken')));
if(p==='/api/discovery'&&method==='DELETE'){delete s.tokens.discovery;await env.DB.prepare('UPDATE sessions SET token=? WHERE id=?').bind(await seal(env,s.tokens),s.id).run();return json({ok:true});}
if(p==='/api/access-check'&&method==='GET')return json(await checkAccess(env,s,u.searchParams.get('scriptId')));
if(p==='/api/projects'&&method==='GET')return json((await env.DB.prepare('SELECT script_id,title FROM projects WHERE owner=? ORDER BY updated DESC LIMIT 100').bind(s.owner).all()).results);
if(p==='/api/projects'&&method==='POST'){const b=await body(req);return json(await google(env,s,'projects','POST',{title:String(b.title||'Untitled')}));}
const m=p.match(/^\/api\/projects\/([^/]+)(?:\/(deployments|backups|versions)(?:\/([^/]+))?)?$/);if(!m)throw err('Not found',404);const id=decodeURIComponent(m[1]);if(!/^[A-Za-z0-9_-]+$/.test(id))throw err('Invalid Script ID');const path='projects/'+id,sub=m[2];
const getContent=()=>google(env,s,path+'/content');const getFiles=async()=>clean((await getContent()).files);const times=raw=>Object.fromEntries((raw.files||[]).filter(f=>typeof f.updateTime==='string').map(f=>[f.name,f.updateTime]));
if(!sub&&method==='GET'){const info=await google(env,s,path),raw=await getContent(),files=clean(raw.files);await env.DB.prepare('INSERT INTO projects VALUES(?,?,?,?) ON CONFLICT(owner,script_id) DO UPDATE SET title=excluded.title,updated=excluded.updated').bind(s.owner,id,info.title,now()).run();return json({info,files,hash:await hash(files),modified:times(raw)});}
if(!sub&&method==='PUT')return await withProjectLock(env,id,async()=>{const b=await body(req),files=validate(b.files),old=await getFiles();if(await hash(old)!==b.hash)throw err('Remote changed. Export draft and reload.',409);const backup=await saveBackup(env,s,id,old);await google(env,s,path+'/content','PUT',{files});let verified;try{verified=await verifyContent(files,getContent);}catch(e){if(e.status===409)throw e;throw err('Google accepted the update but read-back verification failed. Export your draft and reopen the project to check the remote source. Backup: '+backup,502);}return json({hash:verified.hash,verified:true,backup,modified:times(verified.raw),savedAt:new Date().toISOString()});});
if(sub==='backups'&&method==='GET'){if(!m[3])return json((await env.DB.prepare('SELECT id,created FROM backups WHERE owner=? AND script_id=? ORDER BY created DESC LIMIT 100').bind(s.owner,id).all()).results);const bid=decodeURIComponent(m[3]);const b=await env.DB.prepare('SELECT chunks FROM backups WHERE id=? AND owner=? AND script_id=?').bind(bid,s.owner,id).first();if(!b)throw err('Backup not found',404);const parts=(await env.DB.prepare('SELECT data FROM backup_chunks WHERE backup_id=? ORDER BY part').bind(bid).all()).results;if(parts.length!==b.chunks)throw err('Incomplete backup',500);const decoded=await Promise.all(parts.map(async(x,i)=>{if(!x.data.startsWith('v2:'))return x.data;const v=await open(env,x.data.slice(3));if(!v||v.owner!==s.owner||v.script!==id||v.backup!==bid||v.part!==i)throw err('Backup authentication failed',500);return v.data;}));return json({files:JSON.parse(decoded.join(''))});}
if(sub==='backups'&&method==='DELETE'&&m[3]){await env.DB.prepare('DELETE FROM backups WHERE id=? AND owner=? AND script_id=?').bind(decodeURIComponent(m[3]),s.owner,id).run();return json({ok:true});}
if(sub==='deployments'&&method==='GET'){let all=[],page;do{const r=await google(env,s,path+'/deployments?pageSize=50'+(page?'&pageToken='+encodeURIComponent(page):''));all.push(...(r.deployments||[]));page=r.nextPageToken;}while(page&&all.length<500);return json(all);}
if(sub==='versions'&&method==='GET'&&m[3]){if(!/^[1-9][0-9]*$/.test(m[3]))throw err('Invalid version');return json({files:clean((await google(env,s,path+'/content?versionNumber='+m[3])).files)});}
if(sub==='versions'&&method==='GET'){let all=[],page;do{const r=await google(env,s,path+'/versions?pageSize=50'+(page?'&pageToken='+encodeURIComponent(page):''));all.push(...(r.versions||[]));page=r.nextPageToken;}while(page&&all.length<500);return json(all);}
if(sub==='deployments'&&method==='POST')return await withProjectLock(env,id,async()=>{const b=await body(req);const description=String(b.description??'').slice(0,500);const deploymentId=String(b.deploymentId||'');if(deploymentId&&!/^[A-Za-z0-9_-]+$/.test(deploymentId))throw err('Invalid deployment ID');let versionNumber=b.versionNumber;if(versionNumber==null){if(b.hash!==await hash(await getFiles()))throw err('Remote source changed. Reopen the project before creating a version.',409);const v=await google(env,s,path+'/versions','POST',{description});versionNumber=v.versionNumber;}else if(!Number.isInteger(versionNumber)||versionNumber<1)throw err('Invalid version');const config={scriptId:id,versionNumber,manifestFileName:'appsscript',description};return json(await google(env,s,path+'/deployments'+(deploymentId?'/'+encodeURIComponent(deploymentId):''),deploymentId?'PUT':'POST',deploymentId?{deploymentConfig:config}:config));});
throw err('Not found',404);}
export default {async fetch(req,env){try{return await route(req,env);}catch(e){return json({error:e.status?e.message:'Request failed: '+(e instanceof SyntaxError?'invalid JSON':'check configuration or quotas')},e.status||500,e.retryAfter?{'Retry-After':String(e.retryAfter)}:{});}}};
