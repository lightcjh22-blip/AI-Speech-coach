import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {validateImpression,aggregateImpressions,verifiedQuoteSpan} from '../lib/listenerImpression.js';
import {analyzeListener,callGeminiAudio,listenerErrorDiagnostic} from '../lib/geminiAudio.js';
import {validateSemantics,validateImpressionCoaching,summarizeImpressions,groundSemanticOffsets,semanticRequest,resolveSemanticBoundaries} from '../lib/impressionCoaching.js';
import {requireAnalysisStage,analysisFailure,storedAnalysisFailure} from '../lib/analysisFailure.js';
import {computeAxes} from '../lib/axes.js';
import {coachResponseFormat} from '../lib/coach.js';
import {applyRecommendation} from '../lib/personalizedPractice.js';
import {safeListenerDiagnostic,summarizeListenerFailures} from '../lib/listenerDiagnostics.js';

const fixture=(labels=['친근한'])=>({schemaVersion:'1.0',status:'valid',quality:{speechPresent:true,sufficientEvidence:true,backgroundNoise:'low',audioDistortion:false,limitations:[]},voiceCharacteristics:[{label:'부드러운',observation:'첫 소리가 부드럽게 이어짐'}],speakingStyle:[],keywords:labels.map(label=>({label,category:'interpersonal',salience:'dominant',observation:'첫인사에서 말끝을 가볍게 올려 이어 말함',evidence:[{quote:'안녕하세요',region:'도입부',feature:'말끝을 가볍게 올림'}]})),takeSummary:'첫인사에서 말끝이 부드럽게 이어져 친근하게 들려요.',limitations:[],heldReason:null});
test('provider diagnostics retain only allowlisted codes, never vendor request text',()=>{
  assert.deepEqual(listenerErrorDiagnostic({status:400,message:'API_KEY_INVALID api key not valid SECRET'}),{httpStatus:400,providerCode:'API_KEY_INVALID',diagnosticKind:'invalid_key'});
  assert.equal(JSON.stringify(listenerErrorDiagnostic({message:'private transcript SECRET'})).includes('SECRET'),false);
});
test('operational diagnostics aggregate failure codes without private content',()=>{
  const now=Date.now(),record={createdAt:new Date(now-1000).toISOString(),pipelineError:{code:'gemini'},listenerImpression:{status:'failed',reasonCode:'timeout',heldReason:'SECRET',elapsedMs:20000}};
  assert.deepEqual(summarizeListenerFailures([record,record,{...record,createdAt:'2001-01-01'}],now),[{status:'failed',reason:'timeout',httpStatus:null,quality:null,heldReasonCategory:null,count:2}]);
  assert.equal(JSON.stringify(safeListenerDiagnostic({...record.listenerImpression,reasonCode:'SECRET'})).includes('SECRET'),false);
});
test('failed listener reasons remain distinct on fresh responses and restored history',()=>{
  for(const [reason,pattern] of [['timeout',/제한 시간/],['invalid_response',/응답 검증/],['daily_limit',/오전 9시/],['audio_quality',/신호 품질/]]){
    const listenerImpression={status:reason==='audio_quality'?'held':'failed',reasonCode:reason,heldReason:'PRIVATE'};
    const failure=analysisFailure('gemini',listenerImpression);
    assert.match(failure.message,pattern);assert.doesNotMatch(failure.message,/PRIVATE/);
    assert.deepEqual(storedAnalysisFailure({listenerRequired:true,listenerImpression}),failure);
  }
});
test('live impression coaching requires a nested response and available exercise IDs',()=>{
  const format=coachResponseFormat({currentImpression:{status:'valid'},practiceMode:'read'});
  assert.equal(format.json_schema.strict,true);
  assert.ok(format.json_schema.schema.required.includes('impressionCoaching'));
  assert.ok(format.json_schema.schema.properties.impressionCoaching.properties.exerciseId.enum.includes('pause_sentences'));
  assert.equal(coachResponseFormat({}).type,'json_object');
});
const take=(i,labels=['친근한'])=>({id:`take_${i}`,contentHash:`hash_${i}`,createdAt:new Date(1700000000000+i*1000).toISOString(),status:'complete',practiceMode:'read',scriptText:'안녕하세요. 요청을 확인하겠습니다.',listenerImpression:{...validateImpression(fixture(labels)),analyzedAt:'2026-12-14',promptVersion:'1.0'}});

test('strict schema rejects injected fields, weak evidence, diagnoses and malformed held results',()=>{
  assert.equal(validateImpression(fixture()).status,'valid');
  for(const patch of [{confidence:90},{quality:{...fixture().quality,speechPresent:false}},{keywords:[{...fixture().keywords[0],evidence:[]}]},{status:'held',heldReason:null},{takeSummary:'성격이 소극적입니다.'}])assert.throws(()=>validateImpression({...fixture(),...patch}));
});
test('quoted interview percentages are not treated as fabricated voice scores',()=>{
  const value=fixture();value.keywords[0].evidence[0].quote='매출을 10% 높이겠습니다.';
  assert.equal(validateImpression(value).status,'valid');
  value.keywords[0].observation='명료도 90점입니다.';assert.throws(()=>validateImpression(value));
});
test('denominators filter before last 10; 80/60/40; alias dedupe; independent from axes',()=>{
  const takes=Array.from({length:10},(_,i)=>take(i,[...(i<8?['친근한','친근감 있는']:[]),...(i<6?['차분한']:[]),...(i>=6?['활기찬']:[])]));
  const data=aggregateImpressions(takes);
  assert.deepEqual(data.keywords.map(k=>[k.label,k.percent]),[['친근한',80],['차분한',60],['활기찬',40]]);
  assert.equal(aggregateImpressions([...takes,{...take(20),practiceMode:'free'},{...take(21),status:'failed'}]).count,10);
  assert.equal(aggregateImpressions([...takes,{...take(22),contentHash:'hash_0'}]).count,10);
  assert.equal(aggregateImpressions([...takes,take(23)]).selectedTakeIds.includes('take_0'),false);
  for(const n of [0,1,9,10,11])assert.equal(aggregateImpressions(Array.from({length:n},(_,i)=>take(i))).count,Math.min(10,n));
  assert.equal(computeAxes([take(0)]).unlockedCount,0);
});
test('only unique exact quote spans are playable; repeated and unaligned words use full audio',()=>{
  const words=[{word:'안녕하세요',start:0,end:1},{word:'확인하겠습니다',start:1.1,end:2}];
  assert.deepEqual(verifiedQuoteSpan('안녕하세요',words,2),{start:0,end:1});
  assert.equal(verifiedQuoteSpan('안녕',words,2),null);
  assert.equal(verifiedQuoteSpan('안녕하세요',[...words,{word:'안녕하세요',start:2,end:3}],3),null);
  assert.equal(verifiedQuoteSpan('안녕하세요',words,.5),null);
});
test('semantic UTF-16 positions checked on 20 varied scripts; invalid repeated occurrence rejected',()=>{
  const scripts=['고객의 요청을 확인하겠습니다.','원인을 찾고 해결하겠습니다.','예약 시간은 세 시입니다.','빠르게 찾되 정확히 확인하겠습니다.','신속한 대응보다 정확한 안내가 먼저입니다.','문제를 확인하면 다시 연락드리겠습니다.','먼저 듣고 다음으로 안내하겠습니다.','어려운 상황에서도 차분히 설명하겠습니다.','수리 지연 사유를 안내하겠습니다.','예상 소요시간을 확인하겠습니다.','분석 결과를 토대로 제안하겠습니다.','모두가 이해할 수 있도록 설명하겠습니다.','요청은 확인했지만 일정은 조정해야 합니다.','제품 상태와 구매 날짜를 알려주세요.','진심으로 사과드립니다.','내일 오후 네 시까지 전달하겠습니다.','수량은 세 개이고 금액은 만 원입니다.','🙂 안녕하세요. 반갑습니다.','계획은 간단합니다. 실행부터 시작하겠습니다.','확인하고 다시 확인하겠습니다.'];
  for(const script of scripts)assert.equal(validateSemantics({speechIntent:'설명',coreMessage:script,emphasis:[{text:script,startIndex:0,endIndex:script.length,priority:'primary',semanticRole:'메시지',reason:'전달 목적',alternatives:[]}],pauses:[]},script).status,'valid');
  assert.throws(()=>validateSemantics({speechIntent:'설명',coreMessage:'확인',emphasis:[{text:'확인',startIndex:1,endIndex:3,priority:'primary',reason:'중심',semanticRole:'행동',alternatives:[]}],pauses:[]},'확인하고 확인하겠습니다.'));
});
test('Gemini enabled failures block all axes; explicit disabled and free bypass only',()=>{
  assert.throws(()=>requireAnalysisStage('gemini',{status:'failed'}));
  assert.throws(()=>requireAnalysisStage('gemini',{status:'held'}));
  assert.doesNotThrow(()=>requireAnalysisStage('gemini',{status:'disabled',reasonCode:'disabled_by_configuration'}));
  assert.equal(computeAxes([{...take(1),listenerRequired:true,listenerImpression:{status:'failed'},observations:{rate:{status:'valid',spokenSyllables:10}}}]).unlockedCount,0);
});
test('semantic grounding repairs only unique verbatim Korean phrases',()=>{
  const text='먼저 듣고 정확히 안내하겠습니다.';
  const x={speechIntent:'안내',coreMessage:'정확한 안내',emphasis:[{text:'정확히',startIndex:0,endIndex:3,priority:'primary',reason:'실행 방식',semanticRole:'방법',alternatives:[]}],pauses:[{beforeText:'듣고',afterText:'정확히',boundaryIndex:2,type:'transition',recommendation:'optional',reason:'행동 전환',alternativeBoundaries:[]}]};
  const grounded=validateSemantics(groundSemanticOffsets(x,text),text);
  assert.equal(grounded.emphasis[0].startIndex,6);assert.equal(grounded.pauses[0].boundaryIndex,5);
  assert.throws(()=>validateSemantics(groundSemanticOffsets({...x,pauses:[],emphasis:[{...x.emphasis[0],text:'확인',startIndex:1,endIndex:3}]},'확인하고 확인하겠습니다.'),'확인하고 확인하겠습니다.'));
});
test('pause choices resolve to server-owned verbatim boundaries, including punctuation',()=>{
  const text='먼저 듣고, 정확히 안내하겠습니다.';
  const {pauseCandidates}=semanticRequest(text);
  const selected=pauseCandidates.find(p=>p.beforeText.endsWith('듣고,'));
  const raw={speechIntent:'안내',coreMessage:'정확히 안내',emphasis:[],pauses:[{boundaryId:selected.boundaryId,type:'transition',recommendation:'optional',reason:'다음 행동 안내',alternativeBoundaryIds:[]}]};
  const result=validateSemantics(resolveSemanticBoundaries(raw,pauseCandidates),text);
  assert.equal(result.pauses[0].boundaryIndex,6);
  assert.equal(result.pauses[0].beforeText,'먼저 듣고,');
  assert.throws(()=>resolveSemanticBoundaries({...raw,pauses:[{...raw.pauses[0],boundaryId:'invented'}]},pauseCandidates));
});
test('integrated recommendations preserve the generated job-specific answer',()=>{
  const script={id:'job_script',mode:'read',question:'수리 지연 시 어떻게 안내하나요?',answer:'고장 원인을 점검하고, 고객님께 예상 수리 시간을 안내하겠습니다.'};
  const result=applyRecommendation(script,{exerciseId:'pause_actions',goalId:'meaningful_pause',reasonCode:'integrated_coaching'});
  assert.equal(result.answer,script.answer);assert.equal(result.question,script.question);
});
test('coaching stores actual target separately; summary signature reuses without calls',async()=>{
  const c=validateImpressionCoaching({strengths:['첫인사가 부드러워요.'],targetDifferences:['안내 경계를 더 나눠 보세요.'],recommendedAction:'확인하고 뒤에서 잠깐 쉬어 보세요.',practiceSuggestion:'same_script',exerciseId:'pause_actions',evidenceQuotes:['확인하고']},{targetImpression:'차분하게',practiceMode:'read',words:[],durationSec:2});
  assert.equal(c.targetImpression,'차분하게');assert.equal(c.evidenceReferences[0].span,null);
  const t=take(1),data=aggregateImpressions([t]);t.impressionSummary={signature:data.signature,text:'저장된 소감'};
  assert.equal((await summarizeImpressions([t],{call:()=>{throw new Error('must not call')}})).text,'저장된 소감');
});
test('direct WAV, concurrent requests coalesce, owner isolation, persistent reuse and disabled no-call',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'malgyeol-gemini-'));
  process.env.SPEECH_DATA_DIR=dir;process.env.GEMINI_AUDIO_ENABLED='true';process.env.GEMINI_API_KEY='isolated-fixture';
  const data=Buffer.alloc(44+64000);data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(64000,40);for(let i=0;i<32000;i++)data.writeInt16LE(Math.round(5000*Math.sin(i*.1)),44+i*2);
  const wavPath=path.join(dir,'fixture.wav');await fs.writeFile(wavPath,data);
  let calls=0;const call=async bytes=>{assert.equal(bytes.subarray(0,4).toString(),'RIFF');calls++;return {text:JSON.stringify(fixture())};};
  const args={userId:'one',contentHash:'same',wavPath,take:take(1)};
  const results=await Promise.all([analyzeListener(args,{call}),analyzeListener(args,{call})]);
  assert.equal(calls,1);assert.equal(results[0].status,'valid');
  assert.equal((await analyzeListener({...args,target:'changed'},{call})).reused,true);assert.equal(calls,1);
  await analyzeListener({...args,userId:'two'},{call});assert.equal(calls,2);
  process.env.GEMINI_AUDIO_ENABLED='false';assert.equal((await analyzeListener(args,{call})).status,'disabled');assert.equal(calls,2);
  process.env.GEMINI_AUDIO_ENABLED='true';assert.equal((await analyzeListener({...args,contentHash:'bad'},{call:async()=>({text:'not json'})})).status,'failed');
  const held={...fixture(),status:'held',quality:{...fixture().quality,sufficientEvidence:false},keywords:[],heldReason:'청취 근거가 부족합니다.'};
  let heldCalls=0;const retryCall=async()=>({text:JSON.stringify(++heldCalls===1?held:fixture())});
  const heldArgs={...args,contentHash:'model-held'};
  const firstHeld=await analyzeListener(heldArgs,{call:retryCall});assert.equal(firstHeld.status,'held');assert.throws(()=>requireAnalysisStage('gemini',firstHeld));
  assert.equal((await analyzeListener(heldArgs,{call:retryCall})).status,'valid');assert.equal(heldCalls,2);
  assert.equal((await analyzeListener(heldArgs,{call:retryCall})).reused,true);assert.equal(heldCalls,2);
  assert.equal((await analyzeListener({...args,take:{...take(1),practiceMode:'free'}},{call})).status,'skipped');
  // Cleanup only the isolated test directory allocated above.
  await fs.rm(dir,{recursive:true,force:true});process.env.GEMINI_AUDIO_ENABLED='false';process.env.GEMINI_API_KEY='';
});
