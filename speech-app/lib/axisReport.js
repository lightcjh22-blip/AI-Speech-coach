import { transcriptEvidence } from './transcriptEvidence.js';
import { eligibleNarration } from './listenerImpression.js';

const mean = xs => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : null;
const fmt = n => String(+n.toFixed(2));
const ratio = n => Number.isFinite(n) && n >= 0 && n <= 1 ? n * 100 : null;
const valid = x => x?.status === 'valid';
const speech = t => t.observations || {};
const listening = t => eligibleNarration(t) && valid(t.listenerImpression)
  ? (t.listenerImpression.keywords || []).filter(k=>k.label && k.observation) : [];

function contrast(t) {
  const strength = speech(t).strength;
  if (!valid(strength)) return null;
  const values = (strength.words || []).filter(w=>valid(w) && !w.approximate)
    .map(w=>w.relativeDb).filter(Number.isFinite);
  return values.length >= 2 ? Math.max(...values) - Math.min(...values) : null;
}

// Compare fixed halves of the same chronological window. Missing values never move across halves.
function summary(rows, get, unit, metric, up, down, categorical=false) {
  const values = rows.map(get);
  const clean = a=>a.filter(Number.isFinite);
  const usable = clean(values);
  const average = mean(usable);
  const left = clean(values.slice(0,5)), right = clean(values.slice(5));
  const threshold = categorical ? 3 : 2;
  const result = { metric, unit, count:usable.length, average, before:null, after:null,
    basis:average===null?'측정 근거 대기':metric+' '+fmt(average)+unit+' · '+usable.length+'건',
    trend:'' };
  if (rows.length === 10 && left.length>=threshold && right.length>=threshold) {
    const a = mean(left), b = mean(right);
    result.before = a;
    result.after = b;
    result.sampleCounts = [left.length,right.length];
    const change = fmt(a) === fmt(b) ? '표시된 평균이 같아요.' : b>a ? up : down;
    result.trend = change+' ('+fmt(a)+unit+' → '+fmt(b)+unit+')';
    if (left.length<5 || right.length<5) result.trend += ' 앞 '+left.length+'건, 뒤 '+right.length+'건 반영.';
  } else if (rows.length === 10) {
    result.trend = '앞뒤에 비교할 자료가 충분하지 않아 변화 판단은 쉬어 갈게요.';
  }
  return result;
}

function repeated(rows, pattern) {
  const counts = new Map();
  for (const t of rows) {
    const seen = new Set();
    for (const k of listening(t)) {
      if (!pattern.test(k.label) || seen.has(k.label)) continue;
      seen.add(k.label);
      counts.set(k.label,(counts.get(k.label)||0)+1);
    }
  }
  const best = [...counts].sort((a,b)=>b[1]-a[1])[0];
  return best && best[1]>=2 ? best[0] : '';
}

// Newest first, already filtered and deduplicated by selectRecentValidTakes.
export function buildAxisReport(selected) {
  const rows = selected.slice(0,10).reverse();
  const cards = [];
  const add = (id,label,data,comment,missing) => cards.push({id,label,...data,
    comment:data.count ? comment : missing});
  const pace = summary(rows,t=>{
    const r = speech(t).rate;
    return valid(r) && r.syllablesPerSec>0 ? r.syllablesPerSec : null;
  },'음절/초','평균 속도','최근에 조금 더 빠르게 말했어요.','최근에 속도가 느려졌어요.');
  const leisurely = repeated(rows,/여유|느긋/);
  const rushed = repeated(rows,/몰아|급하게|서두|빠르게/);
  const paceTip = leisurely && rushed ? '여유롭게 들린 녹음과 서두르는 듯 들린 녹음이 모두 있었어요. 같은 문장으로 두 리듬을 비교해 보세요.'
    : leisurely ? '말을 여유 있게 이어 가는 점이 여러 번 돋보였어요. 중요한 내용을 전할 때도 그 여유를 살려 보세요.'
    : rushed ? '말이 다소 급하게 들린 녹음이 여러 번 있었어요. 마음을 느긋하게 먹고, 핵심 단어 앞에서 한 박자 쉬어도 괜찮아요.'
    : pace.after>pace.before && pace.before!=null ? '설명이 길어질 때도 마지막 정보까지 잘 들리는지 확인해 보세요. 날짜나 숫자 앞에서 잠시 쉬어 보면 좋아요.'
    : '첫 문장의 리듬을 기준으로 마지막 문장까지 편안하게 이어 가 보세요.';
  add('rate','속도',pace,paceTip,'말한 시간과 음절 수를 함께 확인할 녹음을 기다리고 있어요.');

  const clarity = summary(rows,t=>t.practiceMode!=='free' && t.alignment?.textComparison?.status!=='held' && valid(transcriptEvidence(t))
    ? ratio(t.alignment.matchRate) : null,'%','평균 대본 일치율','대본과 같게 인식된 비율이 늘었어요.','다르게 인식된 부분이 늘었어요.');
  add('clarity','발음·명료도',clarity,clarity.average===100 && !rows.some(t=>t.alignment?.textComparison?.status==='different')
    ? '대조한 낭독에서 대본의 표현이 빠짐없이 인식됐어요. 이번에는 말끝까지 또렷하게 들리는지 살펴보세요.'
    : '다르게 인식된 구절은 녹음을 먼저 들어 보세요. 인식 오류일 수도 있으니 실제로 흐려진 말끝만 골라 다시 읽어 보세요.',
    '대본과 실제 전사를 대조할 수 있는 낭독이 필요해요. 발음 정확도 점수는 매기지 않아요.');

  const strength = summary(rows,contrast,' dB','녹음별 어절 강도 차이 평균','어절 사이의 강약 차이가 커졌어요.','어절 사이의 강약 차이가 작아졌어요.');
  // For recordings without two reliable word boundaries, use only a single comparable signal scale.
  if (!strength.count) {
    const intensity = t=>speech(t).intensityPraat;
    const sample = rows.find(t=>valid(intensity(t)) && Number.isFinite(intensity(t).intensity?.mean));
    if (sample) {
      const ref = intensity(sample);
      Object.assign(strength,summary(rows,t=>{
        const v = intensity(t);
        return valid(v) && v.engine===ref.engine && v.unit===ref.unit ? v.intensity?.mean : null;
      },ref.unit || 'dB','평균 녹음 강도','녹음에 담긴 소리가 커졌어요.','녹음에 담긴 소리가 작아졌어요.'));
      strength.engine=ref.engine;
    }
  }
  add('strength','성량·강약',strength,strength.metric==='평균 녹음 강도'
    ? '녹음 강도에는 마이크 거리도 영향을 줘요. 같은 거리에서 핵심 단어와 주변 말의 세기를 비교해 보세요.'
    : repeated(rows,/강조가 뚜렷|힘이 실린/)
    ? '중요한 표현에 힘이 실려 들린 녹음이 여러 번 있었어요. 주변 표현은 편하게 이어 그 대비를 살려 주세요.'
    : '문장 전체를 크게 말할 필요는 없어요. 꼭 기억했으면 하는 단어 하나에만 살짝 힘을 실어 보세요.',
    '같은 녹음에서 두 어절의 세기를 정확히 비교할 수 있을 때 강약 차이를 알려드릴게요.');

  const fluency = summary(rows,t=>valid(speech(t).fluency)?ratio(speech(t).fluency.pauseRatio):null,
    '%','평균 내부 쉼 비율','말하는 중간에 쉬는 비중이 늘었어요.','말하는 중간에 쉬는 비중이 줄었어요.');
  add('fluency','유창성',fluency,fluency.average===0
    ? '확인한 구간에서는 중간 쉼이 감지되지 않았어요. 두 가지 정보를 설명할 때는 사이에 짧은 틈을 줘 보세요.'
    : repeated(rows,/부드럽게 이어|리듬감/) ? '여러 녹음에서 말의 흐름이 자연스럽게 이어졌어요. 다음 내용으로 넘어갈 때도 이 리듬을 살려 보세요.'
    : '쉼의 양보다 위치에 귀 기울여 보세요. 조건을 말한 뒤 한 번 쉬고, 해결 방법은 한 덩어리로 이어 보세요.',
    '실제 발화의 시작과 끝이 확인되면 그 안에서 어떻게 쉬었는지 알려드릴게요.');

  const counts = new Map();
  for (const t of rows) for (const label of new Set(listening(t).map(k=>k.label)))
    counts.set(label,(counts.get(label)||0)+1);
  const top = [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ko'))[0];
  if (top) {
    const [label,n] = top;
    const impression = summary(rows,t=>{
      const keys = listening(t);
      return keys.length ? (keys.some(k=>k.label===label)?100:0) : null;
    },'%','‘'+label+'’ 관찰 비율','이 인상이 더 자주 들렸어요.','이 인상이 나타난 비율이 줄었어요.',true);
    const evidence = rows.flatMap(listening).find(k=>k.label===label);
    impression.keyword=label;
    add('impression','인상',impression,'AI가 들은 '+impression.count+'건 중 '+n+'건에서 ‘'+label+'’ 인상이 나타났어요. 한 녹음에서는 다음과 같이 들렸어요. '+evidence.observation);
  } else {
    const pitch = summary(rows,t=>valid(t.impressionCompare) && valid(speech(t).pitch)
      ? speech(t).pitch.f0?.mean : null,' Hz','평균 음높이','평균 음높이가 높아졌어요.','평균 음높이가 낮아졌어요.');
    add('impression','인상',pitch,'음높이만으로 청자가 받을 인상을 판단하기 어려워요. 첫인사와 마지막 문장의 느낌을 비교해 보세요.',
      '아직 청취 인상을 정리할 근거가 없어요. 분석이 완료된 낭독부터 반영할게요.');
  }
  // Pair the measured change with listening evidence from this window only.
  const cues = {
    rate:/여유|급하게|빠르게|느긋|몰아|서두/,
    clarity:/또렷|선명|또랑|명확/,
    strength:/힘이|강조|강약/,
    fluency:/리듬|이어지|끊어|단조|자연스러/
  };
  for (const card of cards) {
    if (!cues[card.id]) continue;
    const label = repeated(rows,cues[card.id]);
    if (!label) continue;
    const observations = rows.map(listening).filter(keys=>keys.length);
    const hits = observations.filter(keys=>keys.some(k=>k.label===label));
    card.listening = 'AI가 들은 '+observations.length+'건 중 '+hits.length+'건에서 ‘'+label+'’ 느낌이 나타났어요.';
    if (rows.length===10) {
      const byHalf = half=>half.map(listening).filter(keys=>keys.length);
      const early = byHalf(rows.slice(0,5)), late = byHalf(rows.slice(5));
      const hit = keys=>keys.some(k=>k.label===label);
      if (early.length===5 && late.length===5) {
        card.listening = '‘'+label+'’ 느낌이 앞 5건 중 '+early.filter(hit).length+'건, 뒤 5건 중 '+late.filter(hit).length+'건에서 들렸어요.';
      }
    }
  }
  return cards;
}

// Input is the complete, deduplicated history, newest first. Keep completed blocks stable.
export function buildRadar(history) {
  const total=history.length, pending=total%10, batch=Math.floor(total/10);
  const block=n=>history.slice(pending+n*10,pending+n*10+10);
  const rows=batch ? block(0) : history;
  const prior=batch>=2 ? block(1) : [];
  const cards=buildAxisReport(rows);
  const previous=buildAxisReport(prior);
  const baseline=batch>1 ? buildAxisReport(history.slice(-10)) : cards;
  const axes=cards.map((card,i)=>{
    let old=previous[i];
    // Compare the same listener label in both blocks, even if the leading label changed.
    if (card.id==='impression' && card.keyword) {
      const observations=prior.map(listening).filter(k=>k.length);
      old={...card,count:observations.length,average:mean(observations.map(keys=>keys.some(k=>k.label===card.keyword)?100:0))};
    }
    const compatible=other=>other.metric===card.metric && other.unit===card.unit && other.engine===card.engine;
    const current=card.id==='impression'&&!card.keyword ? null : card.average;
    const before=batch>=2 && compatible(old) && current!=null ? old.average : null;
    const ref=compatible(baseline[i]) ? baseline[i].average : null;
    // Percentages keep their natural range. Unbounded measures use the first batch as midpoint.
    function radius(value) {
      if (!Number.isFinite(value)) return null;
      if (card.unit==='%') return value/100;
      const center=ref??before??current;
      const delta=value-center;
      return .5+.5*delta/(Math.abs(delta)+Math.max(Math.abs(center),1));
    }
    return {id:card.id,label:card.label,metric:card.id==='impression'&&!card.keyword?'청취 인상':card.metric,unit:card.unit,
      current,before,delta:before==null?null:current-before,count:current==null?0:card.count,
      previousCount:before==null?0:old.count,radius:radius(current),previousRadius:radius(before)};
  });
  return {batch,pending,total,size:rows.length,axes};
}
