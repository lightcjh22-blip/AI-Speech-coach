import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import {createHash} from 'node:crypto';

test('confirmed reset removes only owner data and files, revokes cookies, and waits for active requests',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'speech-reset-'));
  Object.assign(process.env,{SPEECH_DATA_DIR:dir,SESSION_SECRET:'isolated-test-session-secret-32characters',GEMINI_AUDIO_ENABLED:'false',OPENAI_API_KEY:'',ELEVENLABS_API_KEY:''});
  const {app}=await import('../server.js');
  const {upsertUser,getUser,isDeletedUser}=await import('../lib/store.js');
  const {createSession,ownedMediaFilename}=await import('../lib/session.js');
  const owner='u_reset',other='u_keep';
  const cookie=`speech_sid=${createSession(owner)}`;
  for(const id of [owner,other]){
    const user=await upsertUser(id,{displayName:id});
    const wav=path.join(dir,'wav',id+'.wav'),orig=path.join(dir,'takes',`take_${id}_orig.webm`),clip=path.join(dir,'clips',ownedMediaFilename('clip',id,'sample','mp3')),tts=path.join(dir,'tts',ownedMediaFilename('ref',id,'sample','mp3'));
    const cache=path.join(dir,'listener-cache',createHash('sha256').update(id).digest('hex'),'result.json');
    for(const file of [wav,orig,clip,tts,cache]){await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'fixture');}
    user.takes=[{id:`take_${id}`,wavPath:wav,originalExt:'.webm',clips:[{url:'/api/clips/'+path.basename(clip)}]}];
    user.turns=[{text:'private fixture'}];await upsertUser(id,{});
  }
  let release,started;
  const ready=new Promise(r=>started=r),gate=new Promise(r=>release=r);
  app.post('/api/reset-test-busy',async(_req,res)=>{started();await gate;res.json({ok:true});});
  const testRoute=app._router.stack.pop();app._router.stack.splice(app._router.stack.length-1,0,testRoute);
  const server=http.createServer(app);await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base=`http://127.0.0.1:${server.address().port}`;
  const reset=body=>fetch(base+'/api/session/reset',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});
  try{
    assert.equal((await reset({})).status,400);assert.ok(await getUser(owner));
    const busy=fetch(base+'/api/reset-test-busy',{method:'POST',headers:{Cookie:cookie}});await ready;
    assert.equal((await reset({confirmDelete:true})).status,409);release();await busy;
    assert.equal((await reset({confirmDelete:true,userId:other})).status,403);
    const response=await reset({confirmDelete:true});assert.equal(response.status,200);assert.match(response.headers.get('set-cookie'),/Max-Age=0/);
    assert.equal(await getUser(owner),null);assert.ok(await getUser(other));assert.equal(await isDeletedUser(owner),true);
    for(const folder of ['wav','takes','clips','tts']){const files=await fs.readdir(path.join(dir,folder));assert.ok(files.every(f=>!f.includes(owner)));assert.ok(files.some(f=>f.includes(other)));}
    await assert.rejects(fs.access(path.join(dir,'listener-cache',createHash('sha256').update(owner).digest('hex'))));
    assert.equal((await fetch(base+'/api/history/'+owner,{headers:{Cookie:cookie}})).status,401);
    const restart=await fetch(base+'/api/session/start',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({displayName:'새 이름',age:'24',job:'AS센터 수리기사'})});
    assert.equal(restart.status,200);const data=await restart.json();assert.notEqual(data.userId,owner);assert.equal(data.takeCount,0);assert.equal(data.profile.displayName,'새 이름');
    const disk=JSON.parse(await fs.readFile(path.join(dir,'store.json'),'utf8'));assert.equal(disk.users[owner],undefined);assert.ok(disk.users[other]);
  }finally{release();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('reset confirmation cancel has no side effects; success clears local identity then restarts opening',async()=>{
  const source=await fs.readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const fn=source.slice(source.indexOf('  async function restartFromOpening()'),source.indexOf('  function pickMimeType()'));
  const removed=[],requests=[];let confirmed=false,navigated='',stopped=0;
  const context=vm.createContext({recording:false,sending:false,changingScript:false,USER_KEY:'speechCoachUserId',userId:'owner',URL,
    window:{confirm:()=>confirmed,alert:()=>{},location:{href:'https://example.test/',assign:value=>navigated=value}},document:{getElementById:()=>({disabled:false})},
    localStorage:{removeItem:key=>removed.push(key)},sessionStorage:{removeItem:key=>removed.push(key)},
    stopTakePlayback:()=>stopped++,clearPending:()=>{},setStatus:()=>{},fetch:async(...args)=>{requests.push(args);return {ok:true,json:async()=>({deleted:true})};}});
  vm.runInContext(fn,context);await context.restartFromOpening();assert.equal(requests.length,0);assert.equal(stopped,0);assert.equal(navigated,'');
  confirmed=true;context.changingScript=true;await context.restartFromOpening();assert.equal(requests.length,0);
  context.changingScript=false;await context.restartFromOpening();assert.equal(JSON.parse(requests[0][1].body).confirmDelete,true);assert.ok(removed.includes('speechCoachDisplayName'));assert.ok(removed.includes('speechOpeningSeen'));assert.match(navigated,/opening=1/);assert.match(navigated,/welcome=1/);
});
