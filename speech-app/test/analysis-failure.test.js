import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { AnalysisError, requireAnalysisStage, storedAnalysisFailure } from '../lib/analysisFailure.js';

test('chat restores unrecorded examples and every recording without duplicating current script', async () => {
  const source = await fs.readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const events = [];
  const hist = {scripts:[{id:'old',issuedAt:'2026-12-01T00:00:00Z',question:'이전 질문'}, {id:'current'}],
    takes:Array.from({length:7},(_,i)=>({id:`take-${i}`,createdAt:`2026-12-02T00:00:0${i}Z`,
      hasAudio:false,scriptId:'old',scriptText:'예시',pipelineError:i===6?{message:'서버 인증 오류'}:null}))};
  const context = vm.createContext({userId:'u',fetchOpts:{},currentScript:{id:'current'},speakingProfile:null,
    fetch:async()=>({ok:true,json:async()=>hist}),renderAxes(){},takeAudio:new Map(),
    scriptPromptHtml:s=>s.question,renderFeedbackCard:t=>`feedback-${t.takeId}`,escapeHtml:String,
    appendMessage:(role,html,label,id,time)=>events.push({html,label,id,time})});
  vm.runInContext(source.slice(source.indexOf('  async function loadHistoryIntoChat()'),source.indexOf('  async function reanalyzeTake(')),context);
  await context.loadHistoryIntoChat();
  assert.equal(events.length,8);
  assert.equal(events[0].html,'이전 질문');
  assert.equal(events.filter(e=>e.label==='지난 연습').length,6);
  assert.equal(events.at(-1).label,'시스템 안내');
  assert.match(events.at(-1).html,/서버 인증 오류/);
});

test('required provider failures block assessment; free answers skip ETRI by design', () => {
  for (const [stage, result] of [
    ['audio',{ok:false}], ['stt',{text:'대본을 복사한 모의 전사',mode:'fallback',provider:'mock'}],
    ['stt',{text:'',mode:'live',provider:'elevenlabs'}], ['acoustics',{valid:false}],
    ['etri',{status:'held',reason:'ETRI HTTP 401'}], ['etri',{status:'valid',rawScore:null}],
    ['coach',{mode:'fallback',feedbackText:'정상 평가처럼 보이는 문장'}],
  ]) assert.throws(()=>requireAnalysisStage(stage,result), AnalysisError);
  assert.doesNotThrow(()=>requireAnalysisStage('etri',{status:'skipped'},'free'));
  assert.doesNotThrow(()=>requireAnalysisStage('etri',{status:'valid',rawScore:1},'read'));
  const failure = storedAnalysisFailure({practiceMode:'read',etri:{status:'held',reason:'ETRI HTTP 401',detail:'private vendor body'}});
  assert.equal(failure.code,'etri_authentication');
  assert.match(failure.message,/평가와 다음 연습 안내를 중단/);
  assert.doesNotMatch(failure.message,/private vendor body|401/);
});

test('history retains more than 24 unrecorded scripts, timestamps and source; isolates users', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'speech-failure-test-'));
  process.env.SPEECH_DATA_DIR = temp;
  process.env.SESSION_SECRET = 'isolated-analysis-test-session-32characters';
  for (const name of ['OPENAI_API_KEY','GPT_API_KEY','ELEVENLABS_API_KEY','ETRI_ACCESS_KEY','ETRI_API_KEY']) process.env[name]='';
  const {upsertUser,rememberIssuedScript,listHistory,appendTake} = await import('../lib/store.js');
  await upsertUser('history-a',{practiceMode:'read'});
  await upsertUser('history-b',{practiceMode:'free'});
  for (let i=0;i<30;i++) await rememberIssuedScript('history-a',{id:`script-${i}`,mode:'read',question:`질문 ${i}`,answer:`답변 ${i}`,source:'gpt',corpus:'aihub:71592',aihubCaseId:`case-${i}`});
  const first = (await listHistory('history-a')).scripts.find(s=>s.id==='script-0');
  await rememberIssuedScript('history-a',first);
  await appendTake('history-a',{id:'failed-recording',status:'failed',pipelineError:{code:'etri_authentication'},scriptId:'script-0',scriptText:'답변 0'});
  const history = await listHistory('history-a');
  assert.equal(history.scripts.length,30);
  assert.equal(history.scripts.find(s=>s.id==='script-0').issuedAt,first.issuedAt);
  assert.equal(history.scripts.find(s=>s.id==='script-0').aihubCaseId,'case-0');
  assert.equal(history.takes[0].feedback,null);
  assert.equal(history.speakingProfile.recordingCount,0);
  assert.equal((await listHistory('history-b')).scripts.length,0);

  const {app} = await import('../server.js');
  const {createSession,SESSION_COOKIE} = await import('../lib/session.js');
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try {
    const form = new FormData();
    form.append('audio',new Blob(['not a real recording'],{type:'audio/webm'}),'invalid.webm');
    form.append('scriptId','script-0'); form.append('script','답변 0'); form.append('practiceMode','read');
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/analyze`,{
      method:'POST',headers:{Cookie:`${SESSION_COOKIE}=${createSession('history-a')}`,'sec-fetch-site':'same-origin'},body:form,
    });
    const data = await response.json();
    assert.equal(response.status,503,JSON.stringify(data));
    assert.equal(data.code,'audio');
    assert.equal(data.recordingSaved,true);
    assert.equal(data.feedback,undefined);
    assert.equal(data.feedbackText,undefined);
    assert.equal(data.nextScript,undefined);
    const after = await listHistory('history-a');
    assert.equal(after.takes.at(-1).status,'failed');
    assert.equal(after.takes.at(-1).feedback,null);
    assert.equal(after.speakingProfile.recordingCount,0);
  } finally {
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(temp,{recursive:true,force:true});
  }
});
