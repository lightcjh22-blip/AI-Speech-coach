import fs from 'node:fs/promises';
import path from 'node:path';
import {resolveDataDir} from './dataDir.js';
const reasons=new Set(['not_narration','disabled_by_configuration','missing_key','unsupported_audio','audio_quality','daily_limit','timeout','invalid_response','provider_busy','provider_error','processing_error']);
export function safeListenerDiagnostic(value) {
  if(!value)return null;
  return {status:['valid','held','failed','disabled','skipped'].includes(value.status)?value.status:'unknown',
    reason:reasons.has(value.reasonCode)?value.reasonCode:value.status==='held'?'model_held':'unknown',
    httpStatus:Number.isInteger(value.httpStatus)&&value.httpStatus>=400&&value.httpStatus<=599?value.httpStatus:null,
    elapsedMs:Number.isFinite(value.elapsedMs)?Math.max(0,Math.round(value.elapsedMs)):null};
}
export function summarizeListenerFailures(takes,now=Date.now()) {
  const counts=new Map();
  for(const t of takes){
    const time=Date.parse(t.createdAt||'');
    if(!Number.isFinite(time)||time<now-86400000||time>now||t.pipelineError?.code!=='gemini')continue;
    const d=safeListenerDiagnostic(t.listenerImpression);
    if(!d)continue;
    const key=JSON.stringify([d.status,d.reason,d.httpStatus]);
    const row=counts.get(key)||{status:d.status,reason:d.reason,httpStatus:d.httpStatus,count:0};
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
