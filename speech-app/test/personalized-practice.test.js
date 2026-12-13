import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { buildSpeakingProfile, selectRecentValidTakes } from '../lib/speakingProfile.js';
import { applyRecommendation, comparePractice, targetObservation, evidenceLevel, EXERCISES } from '../lib/personalizedPractice.js';
import { attachPracticeGoal, verifyPracticeGoal } from '../lib/practiceGoals.js';
import { buildTakeFeedback } from '../lib/takeFeedback.js';
import { generateFeedback } from '../lib/coach.js';
import { fixture, personas } from './personalized-fixtures.js';

for (const count of [0,1,2,3,5,6,10,11]) test(`recent window: ${count} takes`, () => {
  const takes = Array.from({length:count},(_,i) => fixture(i));
  const p = buildSpeakingProfile(takes);
  assert.equal(p.recordingCount, Math.min(count,10));
  assert.ok(p.recommendation.instruction);
  if (count===11) assert.ok(!p.selectedTakeIds.includes('take_0'));
  assert.equal(takes.length,count);
});
test('levels require per-feature repetition, not total count', () => {
  assert.equal(evidenceLevel(2,2),'single_observation');
  assert.equal(evidenceLevel(3,2),'emerging_pattern');
  assert.equal(evidenceLevel(5,4),'supported_pattern');
  assert.equal(evidenceLevel(10,4),'emerging_pattern');
  assert.equal(buildSpeakingProfile(personas.C).recommendation.evidenceLevel,'insufficient');
});
test('failed/mock/duplicate/reanalysis excluded, rerecord included', () => {
  const take=fixture(1);
  assert.equal(selectRecentValidTakes([take,{...take,id:'duplicate'}, {...fixture(2),status:'failed'}, {...fixture(3),sttProvider:'mock'}]).length,1);
  assert.equal(selectRecentValidTakes([take,{...take,reanalyzedAt:'now'},fixture(2)]).length,2);
});
test('A–G have deterministic evidence-specific recommendations', () => {
  const p=Object.fromEntries(Object.entries(personas).map(([key,rows])=>[key,buildSpeakingProfile(rows)]));
  assert.equal(p.A.recommendation.exerciseId,'pause_sentences');
  assert.equal(p.A.evidence.find(x=>x.featureId==='target_strength').patterns[0].pattern,'comparison_louder');
  assert.equal(p.B.recommendation.exerciseId,'pace_compare');
  assert.ok(p.B.maintain);
  assert.notEqual(p.D.recommendation.goalId,'keyword_emphasis');
  assert.ok(p.D.evidence.find(x=>x.featureId==='target_strength').patterns.some(x=>x.pattern==='primary_louder'));
  assert.equal(p.E.evidence.find(x=>x.featureId==='target_strength').patterns[0].scope,'same_task');
  assert.equal(p.F.recommendation.goalId,'speaking_pace');
  assert.equal(p.F.items.find(x=>x.id==='pronunciation').latestScore,null);
  assert.equal(p.G.recommendation.exerciseId,'keyword_length');
  assert.deepEqual(buildSpeakingProfile(personas.G),p.G);
});
test('feature denominator and observed set differ, held is not absence', () => {
  const takes=[...personas.B, {...fixture(5,'meaningful_pause'),words:[]}];
  const p=buildSpeakingProfile(takes);
  const e=p.evidence.find(x=>x.featureId==='target_pause');
  assert.equal(e.eligibleCount,5); assert.equal(e.heldCount,1);
  assert.equal(targetObservation(fixture(7,'meaningful_pause',{continuous:true}),'target_pause').pattern,'continuous');
  const failed=fixture(8,'meaningful_pause'); failed.observations.fluency.status='held';
  assert.equal(targetObservation(failed,'target_pause'),null);
});
test('mode isolation and historical goals are not invented', () => {
  const p=buildSpeakingProfile([...personas.A,...personas.F.map(t=>({...t,id:'free'+t.id,contentHash:'free'+t.contentHash}))],'free');
  assert.equal(p.recommendation.goalId,'speaking_pace');
  assert.equal(p.evidence.find(x=>x.featureId==='target_strength').eligibleCount,0);
  assert.equal(targetObservation({...fixture(1),practiceGoal:null},'target_strength'),null);
});
test('semantic action and occurrence verification', () => {
  const s=attachPracticeGoal({mode:'read',question:'주문이 늦으면?',answer:'먼저 주문 내역을 확인하겠습니다.'});
  assert.equal(s.practiceGoal.targets[0].surfaceText,'확인하겠습니다');
  const bad=structuredClone(s.practiceGoal); bad.targets[0].occurrence=9;
  assert.equal(verifyPracticeGoal(s,bad).ok,false);
});
test('all reading targets retained after feedback and replay', () => {
  const t=fixture(0,'reading_completeness');
  const feedback=buildTakeFeedback(t);
  for(const target of t.practiceGoal.targets) assert.ok(feedback.goalWord.includes(target.displayText));
  const replay=attachPracticeGoal({mode:'read',answer:t.scriptText},{replayGoal:t.practiceGoal});
  assert.deepEqual(replay.practiceGoal.targets,t.practiceGoal.targets);
  t.transcript=t.transcript.replace(t.practiceGoal.targets[0].surfaceText,'');
  assert.equal(targetObservation(t,'target_reading').pattern,'unconfirmed');
});
test('recommendation binds exercise and preserves snapshot', () => {
  for(const rows of [personas.A,personas.B,personas.C,personas.F,personas.G]) {
    const rec=buildSpeakingProfile(rows).recommendation;
    const script=applyRecommendation({id:'new',mode:rec.practiceMode,question:'대응은?',answer:'상황을 확인하겠습니다. 이후 담당자에게 전달하겠습니다.'},rec);
    assert.equal(script.practiceGoal.id,rec.goalId);
    assert.equal(script.practiceGoal.recommendation.exerciseId,rec.exerciseId);
    assert.ok(verifyPracticeGoal(script,script.practiceGoal).ok);
    assert.ok(script.practiceGoal.instruction);
    rec.reason='changed'; assert.notEqual(script.practiceGoal.recommendation.reason,'changed');
  }
});
test('automatic next goals rotate after both new and replayed recordings', () => {
  const takes=structuredClone(personas.A);
  takes.slice(-2).forEach(t=>t.practiceGoal.recommendation={exerciseId:'keyword_length'});
  assert.notEqual(buildSpeakingProfile(takes).recommendation.goalId,'keyword_emphasis');
  takes.slice(-2).forEach(t=>t.replayOfTakeId='take_0');
  assert.notEqual(buildSpeakingProfile(takes).recommendation.goalId,'keyword_emphasis');
});
test('same-task comparison rejects unrelated, duplicate and missing evidence', () => {
  const before=fixture(1,'speaking_pace',{sameTask:true});
  const after=fixture(2,'speaking_pace',{sameTask:true,rate:3}); after.replayOfTakeId=before.id;
  assert.match(comparePractice(after,[before]).changes[0],/천천히/);
  assert.equal(comparePractice({...after,question:'different'},[before]).available,false);
  assert.equal(comparePractice({...after,contentHash:before.contentHash},[before]).available,false);
  assert.equal(comparePractice({...after,observations:{}},[before]).available,false);
  assert.equal(comparePractice(after,[]).previousTakeId,null);
});
test('free response comparison never invents rate changes', () => {
  const before=fixture(1,'answer_first',{sameTask:true,mode:'free'});
  const after=fixture(2,'answer_first',{sameTask:true,mode:'free',rate:2}); after.replayOfTakeId=before.id;
  assert.match(comparePractice(after,[before]).changes[0],/직접 비교하지/);
});
test('verified observations do not bypass an unavailable coaching service', async () => {
  await assert.rejects(generateFeedback({transcript:'상황을 설명합니다', verifiedCoaching:{currentObservation:['관찰']}}), /unavailable/);
});

test('HTTP recommendation ownership, stale ID, binding and restored snapshot', async () => {
  process.env.SESSION_SECRET='personalized-test-session-secret-32characters';
  process.env.SPEECH_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'personalized-'));
  delete process.env.OPENAI_API_KEY;
  const {upsertUser,appendTake,listHistory,getIssuedScript}=await import('../lib/store.js');
  const {app}=await import('../server.js');
  const {createSession,SESSION_COOKIE}=await import('../lib/session.js');
  const {dispatchToExpress}=await import('../lib/expressAdapter.js');
  await upsertUser('owner',{practiceMode:'read',situation:'면접',job:'서비스직'});
  for(const row of personas.B) await appendTake('owner',row);
  const history=await listHistory('owner');
  const call=(id,cookie=true)=>dispatchToExpress(app,new Request('http://local/api/scripts/recommended',{method:'POST',headers:{'content-type':'application/json',...(cookie?{cookie:`${SESSION_COOKIE}=${createSession('owner')}`}:{})},body:JSON.stringify({recommendationId:id})}));
  assert.equal((await call('wrong',false)).status,401);
  assert.equal((await call('wrong')).status,409);
  const res=await call(history.speakingProfile.recommendation.id);
  assert.equal(res.status,200);
  const {script}=await res.json();
  assert.equal(script.practiceGoal.recommendation.exerciseId,'pace_compare');
  assert.deepEqual((await getIssuedScript('owner',script.id)).practiceGoal,script.practiceGoal);
  assert.equal(await getIssuedScript('foreign',script.id),null);
  await appendTake('owner',{...fixture(20,'meaningful_pause'),practiceGoal:script.practiceGoal});
  const restored=await listHistory('owner');
  assert.equal(restored.takes.at(-1).practiceGoal.recommendation.id,history.speakingProfile.recommendation.id);
});

test('playback queue cancels pending audio and never plays second after first failure', async () => {
  const source=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  // Extract only the playback region, ending immediately before the recording sender.
  const begin=source.indexOf('  let playGeneration =');
  const end=source.indexOf('\n  async function ',source.indexOf('  async function playTakePair',begin)+30);
  const instances=[];
  class Audio extends EventTarget {
    constructor(){super();this.readyState=1;this.duration=.1;this.currentTime=0;instances.push(this);}
    async play(){this.played=true;if(this.src.includes('bad')) throw Error('bad');}
    pause(){this.paused=true;} removeAttribute(){} load(){} end(){this.ended=true;this.dispatchEvent(new Event('ended'));}
  }
  const context={Audio,Number,Set,Map,Promise,Error,encodeURIComponent,userId:'u',takeAudio:new Map(),setStatus(){},messagesEl:{querySelectorAll(){return[];}},fetch:async()=>({ok:false})};
  vm.createContext(context); vm.runInContext(source.slice(begin,end),context);
  const pair=context.playTakePair('first','second');
  await new Promise(r=>setImmediate(r)); assert.equal(instances.length,1);
  context.stopTakePlayback(); await pair; assert.equal(instances.length,1);
  await context.playTakePair('bad','never'); assert.equal(instances.length,2);
  const normal=context.playTakePair('a','b'); await new Promise(r=>setImmediate(r)); instances.at(-1).end();
  await new Promise(r=>setImmediate(r)); assert.match(instances.at(-1).src,/\/b\/audio$/);
  instances.at(-1).end(); await normal;
});
