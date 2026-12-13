import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {execFileSync} from 'node:child_process';

test('HTTP audio → Gemini SDK → GPT → saved feedback/profile; failure excludes all axes',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-http-'));
  Object.assign(process.env,{SPEECH_DATA_DIR:dir,SESSION_SECRET:'isolated-test-session-secret-32characters',GEMINI_AUDIO_ENABLED:'false',ETRI_ENABLED:'false',OPENAI_API_KEY:'',ELEVENLABS_API_KEY:'',PRAAT_REQUIRED:'false',GEMINI_API_KEY:'fixture',GEMINI_AUDIO_MAX_RETRIES:'0'});
  const {app,_resetApiRateLimitsForTests}=await import('../server.js');
  const server=http.createServer(app);await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base=`http://127.0.0.1:${server.address().port}`,realFetch=globalThis.fetch;
  let cookie='',script,geminiCalls=0,coachPayload='',failGemini=false,expectedTarget='차분하고 신뢰감 있게';
  const listener={schemaVersion:'1.0',status:'valid',quality:{speechPresent:true,sufficientEvidence:true,backgroundNoise:'low',audioDistortion:false,limitations:[]},voiceCharacteristics:[],speakingStyle:[],keywords:[{label:'친근한',category:'interpersonal',salience:'dominant',observation:'말끝을 부드럽게 이어 말함',evidence:[{quote:null,region:'도입부',feature:'말끝을 가볍게 올림'}]}],takeSummary:'말끝이 부드럽게 이어져 친근하게 들려요.',limitations:[],heldReason:null};
  const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
  try {
    const start=await realFetch(base+'/api/session/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({age:'24',job:'AS센터 수리기사',goal:expectedTarget})});
    cookie=start.headers.get('set-cookie').split(';')[0];const session=await start.json();script=session.script;
    Object.assign(process.env,{GEMINI_AUDIO_ENABLED:'true',OPENAI_API_KEY:'fixture'});
    globalThis.fetch=async(url,opts={})=>{
      const address=String(url?.url||url);
      if(address.startsWith(base))return realFetch(url,opts);
      if(address.includes('generativelanguage.googleapis.com')) {
        geminiCalls++;
        const body=JSON.parse(opts.body||await url.clone().text());
        assert.ok(address.includes(':generateContent'));
        const parts=body.contents[0].parts;
        assert.equal(body.contents[0].role,'user');assert.equal(parts[0].inlineData.mimeType,'audio/wav');
        assert.equal(parts[1].text.includes(expectedTarget)&&Boolean(expectedTarget),false);
        const instruction=JSON.stringify(body.systemInstruction);
        assert.equal(instruction.includes('차분하고 신뢰감 있게'),false);assert.equal(instruction.includes('AS센터 수리기사'),false);
        assert.equal(Buffer.from(parts[0].inlineData.data,'base64').subarray(0,4).toString(),'RIFF');
        if(failGemini)return json({error:{code:403,message:'fixture error'}},403);
        return json({usageMetadata:{promptTokenCount:123,promptTokensDetails:[{modality:'AUDIO',tokenCount:100},{modality:'TEXT',tokenCount:23}]},candidates:[{content:{role:'model',parts:[{text:JSON.stringify(listener)}]}}]});
      }
      if(address.includes('/audio/transcriptions'))return json({text:script.answer,words:script.answer.split(/\s+/).map((word,i)=>({word,start:i*.08,end:(i+1)*.08}))});
      if(address.includes('/chat/completions')) {
        const body=JSON.parse(opts.body),system=body.messages[0].content;
        let data;
        if(system.includes('speechIntent')) data={speechIntent:'설명',coreMessage:script.answer,emphasis:[],pauses:[]};
        else if(system.includes('대본 작가')) data={items:[{question:'다른 질문으로 바꿔 볼까요?',answer:script.answer}]};
        else if(system.includes('180~220'))data={summary:'이번 녹음에서는 인사말을 부드럽게 이어 말하는 모습이 들렸어요.'};
        else {
          coachPayload=body.messages[1].content;
          assert.ok(coachPayload.includes('"targetImpression":"'+expectedTarget+'"'));
          assert.ok(coachPayload.includes('currentImpression'));
          data={feedbackText:'인사말의 부드러운 느낌은 유지하고, 안내할 내용을 나누어 말해 보세요.',clips:[],impressionCoaching:{strengths:['인사말이 부드러워요.'],targetDifferences:['안내 경계를 나눠 보세요.'],recommendedAction:'첫 행동을 말한 뒤 잠깐 쉬어 보세요.',practiceSuggestion:'same_script',exerciseId:'pause_sentences',evidenceQuotes:[]}};
        }
        return json({choices:[{message:{content:JSON.stringify(data)}}]});
      }
      throw new Error('Unexpected network in fixture');
    };
    const send=async(freq,goal)=>{
      _resetApiRateLimitsForTests();
      const file=path.join(dir,`fixture-${freq}.wav`);execFileSync('ffmpeg',['-y','-f','lavfi','-i',`sine=frequency=${freq}:duration=2`,'-ac','1','-ar','16000',file],{stdio:'ignore'});
      const form=new FormData();for(const [k,v] of Object.entries({scriptId:script.id,script:script.answer,question:script.question,practiceMode:'read',goal}))form.set(k,v);
      form.set('audio',new Blob([await fs.readFile(file)],{type:'audio/wav'}),'fixture.wav');
      const response=await realFetch(base+'/api/analyze',{method:'POST',headers:{Cookie:cookie},body:form});return {status:response.status,data:await response.json()};
    };
    const first=await send(440,expectedTarget);assert.equal(first.status,200,JSON.stringify(first.data));
    assert.equal(first.data.feedback.listenerImpression.status,'valid');assert.match(first.data.feedback.coachingText,/부드러운/);assert.equal(first.data.speakingProfile.listenerProfile.count,1);
    assert.equal(first.data.listenerImpression.usage.audio_input_tokens,100);
    const history=await realFetch(base+`/api/history/${session.userId}`,{headers:{Cookie:cookie}}).then(r=>r.json());
    assert.equal(history.takes[0].feedback.impressionCoaching.targetImpression,expectedTarget);assert.equal(geminiCalls,1);
    const duplicate=await send(440,expectedTarget);assert.equal(duplicate.data.takeId,first.data.takeId);assert.equal(geminiCalls,1);
    const rec=first.data.speakingProfile.recommendation;
    assert.equal(rec.practiceSuggestion,'same_script');
    const fresh=await realFetch(base+'/api/scripts/recommended',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({recommendationId:rec.id})}).then(r=>r.json());
    assert.notEqual(fresh.script.answer,script.answer);
    assert.equal(fresh.script.practiceGoal.phraseBoundary.kind,'sentence');
    assert.equal(fresh.script.replayOfTakeId,undefined);
    const replay=await realFetch(base+'/api/scripts/replay',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({takeId:first.data.takeId})}).then(r=>r.json());
    assert.equal(replay.script.answer,script.answer);script=replay.script;
    expectedTarget='';const second=await send(450,'');assert.equal(second.status,200);assert.equal(second.data.feedback.impressionCoaching.targetImpression,'');assert.deepEqual(second.data.feedback.impressionCoaching.targetDifferences,[]);
    assert.equal(second.data.feedback.impressionComparison.previousTakeId,first.data.takeId);
    const limited=await realFetch(base+'/api/scripts/replay',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({takeId:first.data.takeId})});
    assert.equal(limited.status,409);
    assert.equal((await send(455,'')).data.code,'practice_limit');
    script=fresh.script;
    failGemini=true;const failed=await send(460,'');assert.equal(failed.status,503);assert.equal(failed.data.code,'gemini');
    const after=await realFetch(base+`/api/history/${session.userId}`,{headers:{Cookie:cookie}}).then(r=>r.json());
    assert.equal(after.speakingProfile.listenerProfile.count,2);assert.equal(after.takes.find(t=>t.id===failed.data.takeId).feedback,null);
    assert.ok(after.takes.find(t=>t.id===failed.data.takeId).observations.rate);
    const forbidden=await realFetch(base+'/api/takes/another-user/'+first.data.takeId,{method:'DELETE',headers:{Cookie:cookie}});assert.equal(forbidden.status,403);
    const deleted=await realFetch(base+`/api/takes/${session.userId}/${first.data.takeId}`,{method:'DELETE',headers:{Cookie:cookie}});assert.equal(deleted.status,200);
    const gone=await realFetch(base+`/api/takes/${session.userId}/${first.data.takeId}/audio`,{headers:{Cookie:cookie}});assert.equal(gone.status,404);
    const restored=await realFetch(base+`/api/history/${session.userId}`,{headers:{Cookie:cookie}}).then(r=>r.json());assert.equal(restored.speakingProfile.listenerProfile.count,1);
    assert.equal(restored.takes.find(t=>t.id===second.data.takeId).feedback.impressionComparison,null);
    // A stale coach keeps asking for the first exercise and the generator returns the same answer.
    // The actual issued and saved goals must follow the new script, even then.
    failGemini=false;
    const seen=new Set();
    for(let i=0;i<6;i++) {
      assert.ok(script.answer && !seen.has(script.answer));
      seen.add(script.answer);
      const current=script.practiceGoal;
      const response=await send(510+i*20,'');
      assert.equal(response.status,200,JSON.stringify(response.data.error));
      const {feedback,speakingProfile}=response.data;
      assert.equal(feedback.practiceGoal.id,current.id);
      assert.deepEqual(feedback.practiceGoal.targets.map(t=>t.surfaceText),current.targets.map(t=>t.surfaceText));
      if(feedback.goalWord) assert.ok(!feedback.goalWord.includes('고객님'));
      const next=speakingProfile.recommendation;
      assert.notEqual(next.goalId,current.id);
      const reply=await realFetch(base+'/api/scripts/recommended',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({recommendationId:next.id})});
      assert.equal(reply.status,200);
      script=(await reply.json()).script;
      assert.equal(script.practiceGoal.id,next.goalId);
      assert.ok(script.practiceGoal.targets.every(t=>script.answer.includes(t.surfaceText)));
    }
    assert.equal(seen.size,6);
  } finally {globalThis.fetch=realFetch;await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
