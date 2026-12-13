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
const bold = html=>[...html.matchAll(/<strong[^>]*>(.*?)<\/strong>/g)].map(m=>m[1]);
test('legacy whole clauses, overlaps, duplicate spans and secondary emphasis stay out of bold text',()=>{
  const text='고객님의 요청을 듣고 진심으로 사과드린 뒤 상황을 자세히 확인하겠습니다.';
  const span=(word,priority='primary')=>({text:word,startIndex:text.indexOf(word),endIndex:text.indexOf(word)+word.length,priority});
  const analysis={status:'valid',emphasis:[span(text),span('진심으로'),span('진심으로'),span('진심'),span('상황'),span('듣고','secondary'),span('고객님의')],pauses:[{boundaryIndex:text.indexOf('진심'),recommendation:'optional',reason:'전환'}]};
  const html=ui.semanticScriptHtml(text,analysis);
  assert.deepEqual(bold(html),['진심으로','상황']);
  assert.ok(html.includes(' V '));
  assert.equal(html.replace(/<[^>]*>/g,'').replace(' V ',''),text);
  assert.deepEqual(bold(ui.semanticScriptHtml(text,{...analysis,emphasis:[span('상황','secondary')]})),[]);
});
test('short texts respect the cap, fallback targets only the intended occurrence',()=>{
  const goal={id:'keyword_emphasis',targets:[{role:'primary',surfaceText:'상황을',displayText:'상황',occurrence:2},{role:'comparison',surfaceText:'확인합니다'}]};
  const html=ui.semanticScriptHtml('상황을 듣고 상황을 확인합니다.',null,goal);
  assert.ok(html.startsWith('상황을 듣고 <strong'));
  assert.deepEqual(bold(html),['상황']);
  assert.deepEqual(bold(ui.semanticScriptHtml('감사합니다.',{status:'valid',emphasis:[{startIndex:0,endIndex:5,text:'감사합니다',priority:'primary'}]})),[]);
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
