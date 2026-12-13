import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { pronunciationFailureCode, pronunciationUnavailableText } from '../lib/pronunciationStatus.js';

test('pronunciation failures explain known causes without vendor body or scores', () => {
  for (const [reason,code] of [['ETRI HTTP 401','authentication'],['ETRI HTTP 429','rate_limit'],['The operation was aborted due to timeout','timeout'],['fetch failed','connection'],['점수 없음','no_score']]) {
    const result = {status:'held',reason,detail:'private vendor body'};
    assert.equal(pronunciationFailureCode(result),code);
    const text = pronunciationUnavailableText(result);
    assert.match(text,/평가를 보류/);
    assert.doesNotMatch(text,/private vendor body|401|429|\/5점/);
  }
});

for (const ok of [true,false]) test(`recording submission ${ok ? 'keeps current script until explicit choice' : 'does not advance on failure'}`,async()=>{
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
    startRecommendation:async(id)=>{assert.equal(context.sending,false);assert.equal(id,'recommended');events.push('next-script');}
  };
  vm.createContext(context);vm.runInContext(source.slice(begin,end),context);
  await context.sendPending();
  assert.deepEqual(events,ok?['feedback']:[]);
  assert.equal(context.sending,false);
});
