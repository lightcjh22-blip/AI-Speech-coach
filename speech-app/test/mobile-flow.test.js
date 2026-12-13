import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

for (const ok of [true,false]) test(`recording submission ${ok ? 'advances after feedback' : 'does not advance on failure'}`,async()=>{
  const source=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  const begin=source.indexOf('  async function sendPending()');
  const end=source.indexOf('  async function replayTakeScript',begin);
  const events=[];
  const context={
    pendingBlob:{type:'audio/webm'},profile:{age:'25',job:'서비스',practiceMode:'read'},userId:'test',sending:false,recording:false,
    frozenScript:{id:'issued',answer:'안녕하세요'},currentScript:null,draftBubble:null,speakingProfile:null,
    btnSend:{disabled:false},URL:{createObjectURL(){return 'blob:test';}},FormData:class{append(){}},Date,
    updatePinnedScript(){},clearPending(){context.pendingBlob=null;},setStatus(){},setModeBadge(){},renderAxes(){},setMessageTime(){},scrollToBottom(){},
    appendMessage(){return {dataset:{},querySelector(){return {innerHTML:''};},previousElementSibling:null};},
    renderFeedbackCard(){events.push('feedback');return 'feedback';},escapeHtml:String,console:{warn(){}},fetchOpts:{},
    fetch:async()=>({ok,json:async()=>ok?{takeId:'take',speakingProfile:{recommendation:{id:'recommended'}}}:{error:'failed'}}),
    startRecommendation:async(id)=>{assert.equal(context.sending,false);assert.equal(id,'recommended');events.push('next-script');return true;}
  };
  vm.createContext(context);vm.runInContext(source.slice(begin,end),context);
  await context.sendPending();
  assert.deepEqual(events,ok?['feedback','next-script']:[]);
  assert.equal(context.sending,false);
});
