import test from 'node:test';
import assert from 'node:assert/strict';
import {suspendedEtri,probePronunciationAccess} from '../lib/etri.js';
import {requireAnalysisStage,storedAnalysisFailure} from '../lib/analysisFailure.js';
import {computeAxes} from '../lib/axes.js';
import {buildSpeakingProfile} from '../lib/speakingProfile.js';
import {buildTakeFeedback} from '../lib/takeFeedback.js';

test('intentional ETRI suspension makes no network request and is not an analysis failure', async()=>{
  const saved=globalThis.fetch; globalThis.fetch=()=>{throw new Error('ETRI must not be called')};
  try { assert.equal((await probePronunciationAccess()).code,'disabled'); }
  finally {globalThis.fetch=saved;}
  assert.doesNotThrow(()=>requireAnalysisStage('etri',suspendedEtri(),'read'));
  assert.equal(storedAnalysisFailure({status:'complete',practiceMode:'read',etri:suspendedEtri()}),null);
  assert.ok(storedAnalysisFailure({status:'failed',pipelineError:{code:'stt'},etri:suspendedEtri()}));
});

test('five observable axes without ETRI; ASR evidence is never phoneme accuracy',()=>{
  const take={id:'sample',status:'complete',practiceMode:'read',etri:suspendedEtri(),sttProvider:'elevenlabs',sttMode:'live',transcript:'먼저 듣겠습니다',words:[{word:'먼저',start:0,end:.5},{word:'듣겠습니다',start:.5,end:1.2}],alignment:{mode:'read',textComparison:{status:'matched',summary:'대조 완료',edits:[]}},observations:{rate:{status:'valid',spokenSyllables:7,syllablesPerSec:5.8},intensityPraat:{status:'valid',intensity:{mean:60}},fluency:{status:'valid',pauseCount:0}},impressionCompare:{status:'valid',basis:'actual_transcript'}};
  const axes=computeAxes([take]);
  assert.equal(axes.unlockedCount,5);
  assert.ok(axes.axes.clarity.unlockReasons.includes('transcript_review'));
  assert.equal(axes.axes.clarity.etriCount,0);
  for(const axis of Object.values(axes.axes)) assert.equal(axis.score,null);
  const profile=buildSpeakingProfile([take]);
  assert.equal(profile.recordingCount,1);
  assert.equal(profile.items.find(row=>row.id==='pronunciation').latestScore,null);
  assert.match(buildTakeFeedback(take).pronunciation.text,/정확도 점수는 매기지 않아요/);
  assert.equal(computeAxes([{...take,words:[]}]).axes.clarity.unlocked,false);
  assert.equal(computeAxes([{...take,status:'failed',pipelineError:{code:'coach'}}]).unlockedCount,0);
});
