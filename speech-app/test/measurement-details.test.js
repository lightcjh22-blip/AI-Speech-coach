import test from 'node:test';
import assert from 'node:assert/strict';
import {compareTranscript} from '../lib/align.js';
import {measurementDetails} from '../lib/measurementDetails.js';
import {buildSpeakingProfile} from '../lib/speakingProfile.js';
import {computeAxes} from '../lib/axes.js';
import {actualProsodyEvidence} from '../lib/prosodyEvidence.js';
import {generateFeedback} from '../lib/coach.js';
import {pronunciationFailureCode} from '../lib/pronunciationStatus.js';

test('ETRI 403 distinguishes gateway restrictions from invalid credentials',()=>{
  assert.equal(pronunciationFailureCode({reason:'ETRI HTTP 403',detail:'Daily Limit Exceeded'}),'rate_limit');
  assert.equal(pronunciationFailureCode({reason:'ETRI HTTP 403',detail:'Not Allowed IP'}),'ip_restricted');
  assert.equal(pronunciationFailureCode({reason:'ETRI HTTP 403',detail:'Blocked KEY'}),'key_blocked');
  assert.equal(pronunciationFailureCode({reason:'ETRI HTTP 403',detail:'Invalid Key'}),'authentication');
});

test('ordered comparison catches replacements, repetitions and omissions without claiming ASR is truth',()=>{
  assert.equal(compareTranscript('세 시입니다','3시입니다').status,'matched');
  const result = compareTranscript('저는 고객님께 상황을 설명하겠습니다','저는 저는 고객님께 이유를 설명하겠습니다');
  assert.ok(result.edits.some(e=>e.type==='added'));
  assert.ok(result.edits.some(e=>e.script==='상황을' && e.transcript==='이유를'));
  assert.match(result.summary,/음성 인식 오류/);
  assert.equal(compareTranscript('먼저 먼저 설명','먼저 설명').edits.length,1);
  assert.equal(compareTranscript('예시','다른 답변','free').status,'not_applicable');
});

test('failed analysis retains numeric diagnostics but unlocks no axes and contributes no profile evidence',()=>{
  const take={id:'failed',status:'failed',createdAt:'2026-12-13T00:00:00Z',pipelineError:{code:'etri_authentication'},sampleRate:16000,
    etri:{status:'held',detail:'private credential response'},stages:{stt:{ok:true},etri:{ok:false}},
    observations:{rate:{status:'valid',syllablesPerSec:3.25,spokenSyllables:13},pitch:{status:'held',f0:{mean:100}},intensityPraat:{status:'valid',unit:'dBFS',engine:'local_dsp',intensity:{mean:-22}}}};
  const details=measurementDetails(take);
  assert.ok(details.rows.some(r=>r.value===3.25));
  assert.ok(details.rows.some(r=>r.unit==='dBFS'));
  assert.ok(!details.rows.some(r=>r.label.includes('F0')));
  assert.ok(!JSON.stringify(details).includes('private credential'));
  assert.equal(computeAxes([take]).unlockedCount,0);
  assert.equal(buildSpeakingProfile([take]).recordingCount,0);
  assert.equal(buildSpeakingProfile([take]).measurementDetails.length,1);
});

test('prosody requires the actual timed utterance and valid acoustic signals, no reference voice',()=>{
  const input={transcript:'상황을 설명하겠습니다',words:[{word:'상황을',start:0,end:1},{word:'설명하겠습니다',start:1,end:2}],observations:{pitch:{status:'valid',f0:{n:50,mean:150}},intensityPraat:{status:'valid',intensity:{mean:60}},fluency:{status:'valid'}}};
  assert.equal(actualProsodyEvidence(input).status,'valid');
  assert.equal(actualProsodyEvidence({...input,words:[]}).status,'held');
  assert.equal(actualProsodyEvidence(input).referenceRequired,false);
});

test('verified measurements reach the model; model failure never becomes rules or mock coaching',async()=>{
  const savedFetch=globalThis.fetch, savedKey=process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY='test-only';
  const input={transcript:'상황을 설명하겠습니다',words:[],observations:{},alignment:{textComparison:{status:'different'}},verifiedCoaching:{currentObservation:['확인된 관찰']}};
  try {
    let body;
    globalThis.fetch=async(_url,options)=>{body=JSON.parse(options.body);return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({feedbackText:'실제 답변에서 설명할 이유를 한 가지 붙여 연습해 보세요.',clips:[]})}}]})};};
    const result=await generateFeedback(input);
    assert.equal(result.mode,'live');
    assert.match(body.messages[1].content,/textComparison/);
    assert.match(body.messages[1].content,/확인된 관찰/);
    globalThis.fetch=async()=>({ok:false,status:503});
    await assert.rejects(generateFeedback(input));
  } finally {globalThis.fetch=savedFetch;if(savedKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=savedKey;}
});
