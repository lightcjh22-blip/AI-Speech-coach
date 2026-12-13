import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {GoogleGenAI} from '@google/genai';
import {resolveDataDir} from './dataDir.js';
import {readPcmWav,detectSilences} from './audio.js';
import {LISTENER_PROMPT} from './impressionPrompts.js';
import {LISTENER_SCHEMA,validateImpression,eligibleNarration,IMPRESSION_VERSION} from './listenerImpression.js';

const active=new Map();
// Keep diagnostic codes only: vendor messages can contain request data or credentials.
export function listenerErrorDiagnostic(error) {
  const status=Number(error?.status||error?.statusCode);
  const message=String(error?.message||'');
  const providerCode=['API_KEY_INVALID','API_KEY_SERVICE_BLOCKED','API_KEY_HTTP_REFERRER_BLOCKED','API_KEY_IP_ADDRESS_BLOCKED','PERMISSION_DENIED','RESOURCE_EXHAUSTED','NOT_FOUND','INVALID_ARGUMENT','UNAUTHENTICATED'].find(code=>message.includes(code))||null;
  const diagnosticKind=/api.key.*(?:invalid|not valid)/i.test(message)?'invalid_key':/billing|paid tier/i.test(message)?'billing_required':/model.*(?:not found|not supported|not available)/i.test(message)?'model_unavailable':/schema|response_format/i.test(message)?'schema_rejected':null;
  return {httpStatus:Number.isInteger(status)&&status>=400&&status<=599?status:null,providerCode,diagnosticKind};
}
const directory=()=>path.join(resolveDataDir(),'listener-cache');
export const geminiEnabled=()=>process.env.GEMINI_AUDIO_ENABLED==='true';
export const geminiModel=()=>process.env.GEMINI_MODEL?.trim()||'gemini-3.5-flash-lite';
const int=(name,fallback,min,max)=>Math.max(min,Math.min(max,(process.env[name]!==undefined && Number.isFinite(Number(process.env[name])) ? Number(process.env[name]) : fallback)));
const base=(status,reasonCode)=>({status,reasonCode,provider:'gemini',model:geminiModel(),schemaVersion:'1.0',promptVersion:IMPRESSION_VERSION,vocabularyVersion:IMPRESSION_VERSION,analyzedAt:new Date().toISOString(),keywords:[],limitations:[]});
async function read(file){try{return JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function write(file,data){await fs.mkdir(path.dirname(file),{recursive:true}); const temp=`${file}.${randomUUID()}.tmp`;await fs.writeFile(temp,JSON.stringify(data));await fs.rename(temp,file);}
let budgetChain=Promise.resolve();
function reserveBudget(userHash) {
  const operation=budgetChain.then(async()=>{
    const file=path.join(directory(),'usage.json');
    const day=new Date().toISOString().slice(0,10);
    let data=await read(file); if(data?.day!==day)data={day,total:0,users:{}};
    if(data.total>=int('GEMINI_AUDIO_DAILY_LIMIT',100,1,10000)||(data.users[userHash]||0)>=int('GEMINI_AUDIO_USER_DAILY_LIMIT',30,1,1000))return false;
    data.total++;data.users[userHash]=(data.users[userHash]||0)+1;await write(file,data);return true;
  });budgetChain=operation.catch(()=>{});return operation;
}
export async function callGeminiAudio(bytes,{signal}={}) {
  const client=new GoogleGenAI({apiKey:process.env.GEMINI_API_KEY, httpOptions:{timeout:int('GEMINI_AUDIO_TIMEOUT_MS',20000,1000,60000)}});
  const result=await client.interactions.create({
    model:geminiModel(),store:false,
    system_instruction:LISTENER_PROMPT+'\n청취 판정 보충: quality.sufficientEvidence는 말하기 실력이 아니라 들리는 음성 근거의 충분성입니다. 더듬음, 머뭇거림, 일정한 템포, 단조로움, 작은 표현 변화, 틀린 대사 자체는 held 사유가 아닙니다. 이런 발화도 실제로 들리는 특징을 관찰하세요. 약한 생활 소음이나 휴대폰 음질만으로 보류하지 말고, 음성을 판단하기 어렵게 가릴 때만 보류하세요. 별도 대본·전사·목표를 받지 않는 독립 청취이므로 그 정보가 없다는 이유로 보류하지 마세요. 한 특징이라도 근거가 충분하면 valid로 반환하고 다른 특징은 limitations로 제한하세요. valid이면 heldReason은 null, keywords는 근거 있는 항목만 제공합니다. 실제 무음·심한 왜곡·음성 근거 부족은 여전히 held이며 성공으로 바꾸지 않습니다.',
    input:[{type:'text',text:'첨부한 오디오를 직접 듣고 시스템의 청취 기준에 따라 이 녹음의 관찰 결과를 JSON으로 반환하세요.'},{type:'audio',data:bytes.toString('base64'),mime_type:'audio/wav',sample_rate:16000,channels:1}],
    response_format:{type:'text',mime_type:'application/json',schema:LISTENER_SCHEMA},
  },{signal,timeout:int('GEMINI_AUDIO_TIMEOUT_MS',20000,1000,60000),maxRetries:0});
  const usage=result.usage?{...Object.fromEntries(Object.entries(result.usage).filter(([key,value])=>/token/.test(key)&&typeof value==='number'))}:null;
  if(usage&&Array.isArray(result.usage.input_tokens_by_modality)){
    usage.audio_input_tokens=result.usage.input_tokens_by_modality.filter(x=>String(x.modality).toLowerCase()==='audio').reduce((sum,x)=>sum+(Number.isFinite(x.tokens)?x.tokens:0),0);
    usage.text_input_tokens=result.usage.input_tokens_by_modality.filter(x=>String(x.modality).toLowerCase()==='text').reduce((sum,x)=>sum+(Number.isFinite(x.tokens)?x.tokens:0),0);
  }
  return {text:result.output_text,usage};
}

export async function analyzeListener({userId,wavPath,contentHash,take}, {call=callGeminiAudio}={}) {
  if(!eligibleNarration(take))return base('skipped','not_narration');
  if(!geminiEnabled())return base('disabled','disabled_by_configuration');
  if(!process.env.GEMINI_API_KEY?.trim())return base('failed','missing_key');
  const owner=createHash('sha256').update(userId).digest('hex');
  const key=createHash('sha256').update([owner,contentHash,geminiModel(),IMPRESSION_VERSION].join(':')).digest('hex');
  if(active.has(key))return active.get(key);
  const job=(async()=>{
    const file=path.join(directory(),owner,`${key}.json`);
    const cached=await read(file);
    if(cached?.status==='valid')return {...cached,reused:true};
    // A model-held response can be reconsidered on an explicit resend. History
    // reads never call this function, and in-flight resends still coalesce.
    // Interrupted requests are never retried on history reads; new explicit sends may retry.
    const bytes=await fs.readFile(wavPath);
    if(bytes.length>12*1024*1024 || bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')return base('held','unsupported_audio');
    const pcm=await readPcmWav(wavPath),silence=detectSilences(pcm.samples,pcm.sampleRate);
    if(pcm.durationSec<1||pcm.durationSec>180||!silence.valid||silence.speechEnd-silence.speechStart<.8||silence.clippingRatio>.08)return {...base('held','audio_quality'),heldReason:'발성이 너무 짧거나 음성이 없거나 심한 잘림이 있어 인상을 판단하기 어려워요.'};
    await write(file,{...base('processing',null),contentHash});
    const started=Date.now(), retries=int('GEMINI_AUDIO_MAX_RETRIES',1,0,1);
    let result;
    for(let attempt=0;attempt<=retries;attempt++) {
      if(!await reserveBudget(owner)){result=base('failed','daily_limit');break;}
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),int('GEMINI_AUDIO_TIMEOUT_MS',20000,1000,60000));
      try {
        const response=await Promise.race([call(bytes,{signal:controller.signal}),new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(new Error('listener_timeout')),{once:true}))]);
        if(typeof response.text!=='string'||response.text.length>40000)throw new Error('invalid_listener_response');
        result={...base('valid',null),...validateImpression(JSON.parse(response.text)),contentHash,elapsedMs:Date.now()-started,attempts:attempt+1,
          usage:response.usage ? Object.fromEntries(Object.entries(response.usage).filter(([k,v])=>/token/.test(k)&&typeof v==='number')):null};
        break;
      } catch(e) {
        const transient=[429,500,502,503,504].includes(Number(e.status||e.statusCode));
        result={...base('failed',controller.signal.aborted?'timeout':e instanceof SyntaxError||e.message==='invalid_listener_response'?'invalid_response':transient?'provider_busy':'provider_error'),...listenerErrorDiagnostic(e),elapsedMs:Date.now()-started,attempts:attempt+1};
        if(!transient||attempt===retries)break;
      } finally {clearTimeout(timer);}
    }
    await write(file,result); return result;
  })().catch(()=>base('failed','processing_error')).finally(()=>active.delete(key));
  active.set(key,job);return job;
}

export async function clearListenerCache(userId) {
  const owner=createHash('sha256').update(userId).digest('hex');
  const root=path.resolve(directory()),target=path.resolve(root,owner);
  if(path.dirname(target)!==root)throw new Error('invalid_cache_path');
  await fs.rm(target,{recursive:true,force:true});
}
