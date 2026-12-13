import fs from 'node:fs/promises';
import path from 'node:path';
import {resolveDataDir} from './dataDir.js';
const reasons=new Set(['not_narration','disabled_by_configuration','missing_key','unsupported_audio','audio_quality','daily_limit','timeout','invalid_response','provider_busy','provider_error','processing_error']);
export function safeListenerDiagnostic(value) {
  if(!value)return null;
  return {status:['valid','held','failed','disabled','skipped'].includes(value.status)?value.status:'unknown',
    reason:reasons.has(value.reasonCode)?value.reasonCode:value.status==='held'?'model_held':'unknown',
    httpStatus:Number.isInteger(value.httpStatus)&&value.httpStatus>=400&&value.httpStatus<=599?value.httpStatus:null,
    quality:value.quality?{speechPresent:typeof value.quality.speechPresent==='boolean'?value.quality.speechPresent:null,sufficientEvidence:typeof value.quality.sufficientEvidence==='boolean'?value.quality.sufficientEvidence:null,audioDistortion:typeof value.quality.audioDistortion==='boolean'?value.quality.audioDistortion:null,backgroundNoise:['low','medium','high'].includes(value.quality.backgroundNoise)?value.quality.backgroundNoise:null}:null,
    heldReasonCategory:value.status==='held'?(/대본|텍스트|전사/.test(value.heldReason||'')?'mentions_text':/짧|길이|시간/.test(value.heldReason||'')?'mentions_duration':/소음|잡음|배경/.test(value.heldReason||'')?'mentions_noise':/왜곡|클리핑/.test(value.heldReason||'')?'mentions_distortion':/무음|들리지/.test(value.heldReason||'')?'mentions_inaudible':'unspecified'):null,
    elapsedMs:Number.isFinite(value.elapsedMs)?Math.max(0,Math.round(value.elapsedMs)):null};
}
export function summarizeListenerFailures(takes,now=Date.now()) {
  const counts=new Map();
  for(const t of takes){
    const time=Date.parse(t.createdAt||'');
    if(!Number.isFinite(time)||time<now-86400000||time>now||t.pipelineError?.code!=='gemini')continue;
    const d=safeListenerDiagnostic(t.listenerImpression);
    if(!d)continue;
    const key=JSON.stringify([d.status,d.reason,d.httpStatus,d.quality,d.heldReasonCategory]);
    const row=counts.get(key)||{status:d.status,reason:d.reason,httpStatus:d.httpStatus,quality:d.quality,heldReasonCategory:d.heldReasonCategory,count:0};
    row.count++;counts.set(key,row);
  }
  return [...counts.values()];
}
// Aggregate only status codes. Never emit names, transcripts, audio or model prose.
export async function logRecentListenerFailures() {
  try {
    const store=JSON.parse(await fs.readFile(path.join(resolveDataDir(),'store.json'),'utf8'));
    const summary=summarizeListenerFailures(Object.values(store.users||{}).flatMap(user=>user.takes||[]));
    console.info('[gemini-diagnostics]',JSON.stringify({windowHours:24,failures:summary}));
  }catch{console.info('[gemini-diagnostics]',JSON.stringify({status:'unavailable'}));}
}
