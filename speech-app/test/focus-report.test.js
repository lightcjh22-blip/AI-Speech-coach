import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {buildSpeakingProfile} from '../lib/speakingProfile.js';
import {computeAxes} from '../lib/axes.js';
import {measurementDetails} from '../lib/measurementDetails.js';

const app = fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const ui = vm.createContext({escapeHtml:s=>String(s).replaceAll('<','&lt;')});
for(const [start,end] of [['highlightScriptHtml','practiceGoalHtml'],['semanticScriptHtml','renderSpeakingProfile']])
  vm.runInContext(app.slice(app.indexOf('function '+start+'('),app.indexOf('function '+end+'(')),ui);
const marked = html=>[...html.matchAll(/<span class="(?:script-focus|goal-word)"[^>]*>(.*?)<\/span>/g)].map(m=>m[1]);
test('legacy whole clauses, overlaps, duplicate spans and secondary emphasis stay out of marked text',()=>{
  const text='고객님의 요청을 듣고 진심으로 사과드린 뒤 상황을 자세히 확인하겠습니다.';
  const span=(word,priority='primary')=>({text:word,startIndex:text.indexOf(word),endIndex:text.indexOf(word)+word.length,priority});
  const analysis={status:'valid',emphasis:[span(text),span('진심으로'),span('진심으로'),span('진심'),span('상황'),span('듣고','secondary'),span('고객님의 요청을')],pauses:[{boundaryIndex:text.indexOf('진심'),recommendation:'optional',reason:'전환'}]};
  const html=ui.semanticScriptHtml(text,analysis);
  assert.deepEqual(marked(html),['진심으로','상황']);
  assert.ok(html.includes(' V '));
  assert.doesNotMatch(html,/<strong/);
  assert.equal(html.replace(/<[^>]*>/g,'').replace(' V ',''),text);
  assert.deepEqual(marked(ui.semanticScriptHtml(text,{...analysis,emphasis:[span('상황','secondary')]})),[]);
});
test('short texts respect the cap, fallback targets only the intended occurrence',()=>{
  const goal={id:'keyword_emphasis',targets:[{role:'primary',surfaceText:'상황을',displayText:'상황',occurrence:2},{role:'comparison',surfaceText:'확인합니다'}]};
  const html=ui.semanticScriptHtml('상황을 듣고 상황을 확인합니다.',null,goal);
  assert.ok(html.startsWith('상황을 듣고 <span'));
  assert.deepEqual(marked(html),['상황']);
  assert.deepEqual(marked(ui.semanticScriptHtml('감사합니다.',{status:'valid',emphasis:[{startIndex:0,endIndex:5,text:'감사합니다',priority:'primary'}]})),[]);
});
function take(i) {
  const first=i<=5;
  return {id:String(i),createdAt:new Date(1000*i).toISOString(),status:'complete',contentHash:'h'+i,
    practiceMode:'read',scriptText:'상황을 확인합니다.',transcript:'상황을 확인합니다.',sttProvider:'elevenlabs',
    words:[{word:'상황을',start:0,end:1}],alignment:{matchRate:first?.8:1},
    observations:{rate:{status:'valid',spokenSyllables:8,syllablesPerSec:first?6:4},
      fluency:{status:'valid',pauseRatio:first?0:.2},
      strength:{status:'valid',words:[0,first?2:4].map(relativeDb=>({status:'valid',relativeDb}))}},
    listenerImpression:{status:'valid',keywords:[{id:'calm',label:'여유로운',observation:'쉼이 들려요',salience:'dominant'}]}};
}
test('rolling 10, fixed chronological halves, five aggregates and actual rendered Korean coaching',()=>{
  const rows=Array.from({length:11},(_,i)=>take(i));
  const profile=buildSpeakingProfile([...rows,take(10),{...take(12),status:'failed'}]);
  assert.deepEqual(profile.axisReport.map(c=>Math.round(c.average)),[5,90,3,10,100]);
  assert.equal(profile.axisReport[0].before,6);
  assert.equal(profile.axisReport[0].after,4);
  assert.equal(profile.axisReport[3].before,0);
  assert.match(profile.axisReport[0].listening,/앞 5건 중 5건/);
  const html=ui.axisReportHtml(profile,'테스트');
  assert.match(html,/테스트님의 다섯 가지 말하기 특징/);
  assert.equal(html.match(/<article>/g).length,5);
  assert.match(html,/속도가 느려졌어요/);
  assert.match(html,/여유 있게/);
  const next=buildSpeakingProfile([...rows,take(11)]);
  assert.equal(next.axisReport[0].average,4.8);
  assert.equal(next.selectedTakeIds.includes('1'),false);
});
test('no fabricated change for sparse metrics and no legacy score unlock',()=>{
  const rows=Array.from({length:10},(_,i)=>take(i+1));
  for(const t of rows.slice(0,5)) t.observations.rate.status='held';
  const card=buildSpeakingProfile(rows).axisReport[0];
  assert.equal(card.count,5); assert.equal(card.before,null); assert.equal(card.average,4);
  assert.doesNotMatch(card.trend,/느려졌어요/);
  const legacy={id:'past',status:'complete',practiceMode:'read',etri:{status:'valid',rawScore:5}};
  assert.equal(computeAxes([legacy]).axes.clarity.unlocked,false);
  assert.doesNotMatch(JSON.stringify(measurementDetails(legacy)),/ETRI/);
  assert.equal(buildSpeakingProfile([legacy]).axisReport[0].average,null);
});

import { nextSpoken, _resetQueues } from '../lib/scriptQueue.js';
import { validateScriptCandidate, similarAnswer } from '../lib/scripts.js';
import { attachPracticeGoal, bindSemanticTargets } from '../lib/practiceGoals.js';
import { SEMANTIC_PROMPT, GENERATION_PROMPT } from '../lib/impressionPrompts.js';

test('all four annotation fixtures render intact and are rejected as new scripts',()=>{
  const fixtures=[
    "고객님의 불만이 접수되면, 먼저 V \"진심으로\" 사과드리고 \"상황\"을 자세히 듣겠습니다. V 그 후, \"문제 해결\"을 위해 \"최선\"을 다하겠습니다.",
    "고객님이 편의점에서 V \"신속\"하고 \"친절한\" 서비스를 원하신다고 생각합니다. 저는 V \"항상\" 고객님께서 필요하신 제품을 \"빠르게\" 찾아드리고, \"미소\"로 응대하겠습니다.",
    "수리 작업이 지연될 경우, V 고객님께 \"지연 사유\"를 설명하고 \"예상 소요시간\"을 안내하겠습니다. V 또한, 고객님께서 불편함을 겪지 않도록 V \"최선\"을 다해 작업을 진행하겠습니다.",
    "저는 V \"타겟 고객\"을 \"분석\"하여 그들의 니즈에 맞는 V \"맞춤형 마케팅\" 캠페인을 기획할 것입니다."
];
  for(const fixture of fixtures) {
    const text=fixture.replaceAll(' V ',' ').replaceAll('"','');
    const words=[...fixture.matchAll(/"([^"]+)"/g)].map(m=>m[1]);
    const emphasis=words.map(word=>({text:word,priority:'primary',startIndex:text.indexOf(word),endIndex:text.indexOf(word)+word.length}));
    const pauses=[...fixture.matchAll(/ V /g)].map(m=>({boundaryIndex:fixture.slice(0,m.index).replaceAll(' V ',' ').replaceAll('"','').length,recommendation:'recommended'}));
    const html=ui.semanticScriptHtml(text,{status:'valid',emphasis,pauses});
    assert.deepEqual(marked(html),words);
    assert.equal(html.replace(/<[^>]*>/g,'').replaceAll(' V  ',' V '),fixture.replaceAll('"',''));
    assert.ok(validateScriptCandidate({question:'어떤가요?',answer:text},{mode:'read'}).reasons.includes('annotation_reference'));
    assert.ok(!(SEMANTIC_PROMPT+GENERATION_PROMPT).includes(text));
  }
});

test('a new script binds the audible target and pause to visible semantic cues',()=>{
  const answer='저는 오래된 기록을 검토한 다음 필요한 항목만 골라 분류하겠습니다.';
  const word='필요한 항목',startIndex=answer.indexOf(word);
  const semanticAnalysis={status:'valid',emphasis:[{text:word,startIndex,endIndex:startIndex+word.length,priority:'primary'}],pauses:[{boundaryIndex:startIndex-1,recommendation:'recommended'}]};
  const script=attachPracticeGoal({answer,mode:'read',semanticAnalysis});
  bindSemanticTargets(script);
  assert.equal(script.practiceGoal.targets[0].surfaceText,'필요한');
  assert.match(script.practiceGoal.instruction,/필요한 항목/);
  script.practiceGoal={id:'meaningful_pause'};
  bindSemanticTargets(script);
  assert.equal(script.practiceGoal.phraseBoundary.beforeSurface,'다음');
  assert.equal(script.practiceGoal.phraseBoundary.afterSurface,'필요한');
});

test('recent skips, including focus switches and concurrent requests, stay out of the queue',async()=>{
  _resetQueues();
  assert.ok(similarAnswer('가격표와 주문서의 금액을 대조한 뒤 결과를 바로 공유하겠습니다.','가격표와 주문서의 금액을 대조한 뒤 결과를 즉시 공유하겠습니다!'));
  for (const mode of ['read','field','free']) {
    const get=focus=>nextSpoken('test-'+mode,mode==='field'?'현장':'면접',mode,{focus});
    const rows=await Promise.all(Array.from({length:4},()=>get('')));
    for(let i=0;i<16;i++) rows.push(await get(i%2?'방식':''));
    const seen=[];
    for(const row of rows) {
      const speech=row.answer||row.question;
      assert.ok(!seen.slice(-6).includes(speech),speech);
      seen.push(speech);
    }
    assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
  }
});

test('repeated pause recommendations use varied compatible scripts even offline',async()=>{
  for (const mode of ['read','field']) for (const pauseKind of ['clause','sentence']) {
    const answers=[];
    for(let i=0;i<10;i++) {
      const row=await nextSpoken('pause-'+mode+pauseKind,mode==='field'?'현장':'면접',mode,{preferGoal:'meaningful_pause',pauseKind});
      assert.ok(!answers.slice(-6).includes(row.answer),row.answer);
      answers.push(row.answer);
      assert.equal(attachPracticeGoal(row,{preferId:'meaningful_pause'}).practiceGoal.phraseBoundary.kind,pauseKind);
    }
  }
});

test('completed ten-take radar blocks freeze between milestones, align metrics and preserve missing values',()=>{
  const rows=Array.from({length:30},(_,i)=>take(i+1));
  const radar=n=>buildSpeakingProfile(rows.slice(0,n)).radar;
  assert.equal(radar(9).batch,0);
  assert.equal(radar(10).axes[0].before,null);
  assert.deepEqual(radar(19).axes,radar(10).axes);
  assert.equal(radar(19).pending,9);
  for(const row of rows.slice(10,20)){
    row.listenerImpression.keywords[0].label='활기찬';
    row.observations.fluency.pauseRatio=0;
    row.observations.strength=null;
  }
  const second=radar(20);
  assert.equal(second.axes[0].before,5);
  assert.equal(second.axes[0].current,4);
  assert.ok(second.axes[0].radius<second.axes[0].previousRadius);
  assert.equal(second.axes[2].radius,null);
  assert.equal(second.axes[3].radius,0);
  assert.equal(second.axes[4].before,0);
  assert.equal(second.axes[4].current,100);
  assert.equal(radar(30).axes[0].previousRadius,second.axes[0].radius);
  assert.deepEqual(buildSpeakingProfile([...rows.slice(0,20),take(3),{...take(24),status:'failed'}]).radar,second);
});

test('honorifics and the most recent emphasis are not recycled as the training target',()=>{
  const answer='고객님께서 예약을 확인하시면 대기 순서를 알려 드리겠습니다.';
  const cues=['고객님','예약','순서'].map(text=>({text,startIndex:answer.indexOf(text),endIndex:answer.indexOf(text)+text.length,priority:'primary'}));
  const row=attachPracticeGoal({mode:'read',answer,semanticAnalysis:{status:'valid',emphasis:cues,pauses:[]}});
  bindSemanticTargets(row,['예약']);
  assert.equal(row.practiceGoal.targets[0].displayText,'순서');
  assert.equal(row.strengthTargets[0],'순서를');
  assert.doesNotMatch(row.practiceGoal.instruction,/고객님|예약/);
});
