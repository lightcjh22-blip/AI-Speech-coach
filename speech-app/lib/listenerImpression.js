import { createHash } from 'node:crypto';
import { LISTENER_PROMPT } from './impressionPrompts.js';
import { storedAnalysisFailure } from './analysisFailure.js';

export const IMPRESSION_VERSION = '1.3';
const categories = ['voice','delivery','emotional','interpersonal'];
const labels = [...new Set([...LISTENER_PROMPT.matchAll(/\*\*[^*]+\*\* ([^\n]+)/g)].flatMap(m => m[1].split(',').map(s => s.trim())))];
const aliases = {'친근감 있는':'친근한','활기가 느껴지는':'활기찬','믿음이 가는':'신뢰감 있는'};
const str = (x, n=500) => typeof x === 'string' && x.trim().length > 0 && x.length <= n;
const object = (x, keys) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every(k=>keys.includes(k));
const strings = (x,n=10) => Array.isArray(x) && x.length<=n && x.every(v=>str(v));
const forbidden = /성격|성별|남성|여성|우울증|불안장애|정신질환|적합한 직업|\d+\s*(?:Hz|dB|%|점)|<[^>]+>/i;

export function eligibleNarration(t) {
  return ['read','field'].includes(t?.practiceMode || t?.mode) && Boolean(t.scriptText?.trim() || t.answer?.trim()) &&
    !t.deletedAt && !t.transcriptIsMock && !['mock','tts','sample','test','phoneme','microphone'].includes(t.sourceKind) &&
    !['phoneme','vowel','consonant','microphone'].includes(t.practiceGoal?.kind);
}

export function validateImpression(x) {
  const fail = () => {throw new Error('invalid_listener_response');};
  if (!object(x,['schemaVersion','status','quality','voiceCharacteristics','speakingStyle','keywords','takeSummary','limitations','heldReason']) || x.schemaVersion!=='1.0' || !['valid','held'].includes(x.status)) fail();
  const q=x.quality;
  if(!object(q,['speechPresent','sufficientEvidence','backgroundNoise','audioDistortion','limitations']) || typeof q.speechPresent!=='boolean' || typeof q.sufficientEvidence!=='boolean' || typeof q.audioDistortion!=='boolean' || !['low','medium','high'].includes(q.backgroundNoise) || !strings(q.limitations) || !strings(x.limitations)) fail();
  for(const key of ['voiceCharacteristics','speakingStyle']) if(!Array.isArray(x[key]) || x[key].length>12 || x[key].some(v=>!object(v,['label','observation']) || !str(v.label,50) || !str(v.observation))) fail();
  if(!Array.isArray(x.keywords) || x.keywords.length>24 || !str(x.takeSummary,1200)) fail();
  // Spoken quotations are data, not the model's diagnostic claims. A valid
  // interview quote such as '매출을 10% 높였습니다' must not invalidate listening.
  if(forbidden.test(JSON.stringify(x,(key,value)=>key==='quote'?undefined:value))) fail();
  if(x.status==='held') { if(!str(x.heldReason) || x.keywords.length) fail(); return x; }
  if(!q.speechPresent || !q.sufficientEvidence || q.audioDistortion || q.backgroundNoise==='high' || x.heldReason!==null || !x.keywords.length) fail();
  for(const k of x.keywords) {
    if(!object(k,['label','category','salience','observation','evidence']) || !str(k.label,50) || !categories.includes(k.category) || !['dominant','secondary'].includes(k.salience) || !str(k.observation) || !Array.isArray(k.evidence) || !k.evidence.length || k.evidence.length>8) fail();
    for(const e of k.evidence) if(!object(e,['quote','region','feature']) || !(e.quote===null||str(e.quote,200)) || !str(e.region,80) || !str(e.feature)) fail();
  }
  return {...x,keywords:x.keywords.map(k=>{
    const label=aliases[k.label] || k.label;
    const known=labels.includes(label);
    return {...k,rawLabel:k.label,label,id:createHash('sha256').update(label).digest('hex').slice(0,16),mappingReason:aliases[k.label]?'reviewed_alias':known?'canonical':'unreviewed_expression',vocabularyVersion:IMPRESSION_VERSION};
  })};
}

const textSchema={type:'string'};
// Nested maxItems multiply constrained-decoding states. Keep bounds in the
// descriptions and enforce them in validateImpression after the API returns.
const list=(items,maxItems=12)=>({type:'array',items,description:`At most ${maxItems} items.`});
const obj=(properties)=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
export const LISTENER_SCHEMA=obj({
  schemaVersion:{type:'string',enum:['1.0']},status:{type:'string',enum:['valid','held']},
  quality:obj({speechPresent:{type:'boolean'},sufficientEvidence:{type:'boolean'},backgroundNoise:{type:'string',enum:['low','medium','high']},audioDistortion:{type:'boolean'},limitations:list(textSchema,10)}),
  voiceCharacteristics:list(obj({label:textSchema,observation:textSchema})),speakingStyle:list(obj({label:textSchema,observation:textSchema})),
  keywords:list(obj({label:textSchema,category:{type:'string',enum:categories},salience:{type:'string',enum:['dominant','secondary']},observation:textSchema,evidence:list(obj({quote:{type:['string','null']},region:textSchema,feature:textSchema}),8)}),24),
  takeSummary:textSchema,limitations:list(textSchema,10),heldReason:{type:['string','null']}
});

export function aggregateImpressions(takes=[]) {
  const eligible=takes.filter(t=>eligibleNarration(t) && t.status==='complete' && !storedAnalysisFailure(t) && t.listenerImpression?.status==='valid');
  const sorted=[...eligible].sort((a,b)=>Date.parse(b.reanalyzedAt||b.createdAt)-Date.parse(a.reanalyzedAt||a.createdAt)||String(b.id).localeCompare(String(a.id)));
  const unique=new Map(); for(const t of sorted) if(!unique.has(t.contentHash||t.id)) unique.set(t.contentHash||t.id,t);
  const selected=[...unique.values()].slice(0,10), counts=new Map();
  for(const t of selected) {
    const local=new Map();
    for(const k of t.listenerImpression.keywords||[]) if(!local.has(k.id)||k.salience==='dominant') local.set(k.id,k);
    for(const k of local.values()) {
      const row=counts.get(k.id)||{id:k.id,label:k.label,category:k.category,count:0,dominantCount:0,denominator:selected.length,evidence:[],needsReview:k.mappingReason==='unreviewed_expression'};
      row.count++; if(k.salience==='dominant') row.dominantCount++;
      row.evidence.push({takeId:t.id,createdAt:t.createdAt,observation:k.observation,evidence:k.evidence,hasAudio:Boolean(t.wavPath||t.hasAudio)});
      counts.set(k.id,row);
    }
  }
  const keywords=[...counts.values()].map(k=>({...k,ratio:k.count/k.denominator,percent:Math.round(100*k.count/k.denominator)})).sort((a,b)=>b.count-a.count||b.dominantCount-a.dominantCount||a.label.localeCompare(b.label,'ko'));
  const signature=createHash('sha256').update(JSON.stringify(selected.map(t=>[t.id,t.listenerImpression.analyzedAt,t.listenerImpression.promptVersion,t.listenerImpression.keywords]))).digest('hex');
  return {count:selected.length,selectedTakeIds:selected.map(t=>t.id),signature,keywords,observations:selected.map(t=>({takeId:t.id,summary:t.listenerImpression.takeSummary,voice:t.listenerImpression.voiceCharacteristics,delivery:t.listenerImpression.speakingStyle})),summary:selected.find(t=>t.impressionSummary?.signature===signature)?.impressionSummary||null};
}

// A quote is playable only when one exact, contiguous sequence of timed words matches.
export function verifiedQuoteSpan(quote,words=[],duration=0) {
  if(!quote) return null;
  const norm=s=>String(s||'').replace(/[\s\p{P}]/gu,'');
  const target=norm(quote), hits=[];
  for(let i=0;i<words.length;i++) { let s=''; for(let j=i;j<Math.min(words.length,i+30);j++) {
    const w=words[j]; if(w.type && w.type!=='word') break;
    if(!Number.isFinite(w.start)||!Number.isFinite(w.end)||w.end<=w.start||w.start<0||w.end>duration||(j>i&&w.start<words[j-1].end)) break;
    s+=norm(w.word||w.text); if(s===target) hits.push({start:words[i].start,end:w.end}); if(s.length>=target.length) break;
  }}
  return hits.length===1?hits[0]:null;
}
