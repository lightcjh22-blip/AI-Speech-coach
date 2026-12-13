import { storedAnalysisFailure,listenerFailureExplanation } from './analysisFailure.js';

// Explicit allowlist: vendor responses, paths and credentials never reach this view.
export function measurementDetails(take) {
  const o = take.observations || {};
  const rows = [];
  const add = (label, value, unit = '', method = '') => {
    if (Number.isFinite(value)) rows.push({label, value, unit, method});
  };
  add('녹음 시간', take.durationSec, '초', '파일 전체');
  add('표본화 주파수', take.sampleRate, 'Hz');
  add('클리핑 비율', Number.isFinite(take.clippingRatio) ? take.clippingRatio * 100 : null, '%');
  if (o.rate?.status === 'valid') {
    add('말하기 속도', o.rate.syllablesPerSec, '음절/초', '실제 전사 음절 수 ÷ 발화 구간 길이 · 내부 쉼 포함');
    add('전사 음절 수', o.rate.spokenSyllables, '음절', '한글 음절·영문 단어 수 기반 추정');
    add('발화 구간 시작', o.rate.speechStart, '초');
    add('발화 구간 끝', o.rate.speechEnd, '초');
  }
  if (o.fluency?.status === 'valid') {
    add('내부 쉼 횟수', o.fluency.pauseCount, '회', '쉼은 오류나 머뭇거림으로 자동 판정하지 않음');
    add('내부 쉼 비율', Number.isFinite(o.fluency.pauseRatio) ? o.fluency.pauseRatio * 100 : null, '%');
  }
  for (const word of o.strength?.words || []) {
    if (word.status === 'valid') add(`‘${word.surface}’ 상대 강도`, word.relativeDb, 'dB', `녹음 내 기준 RMS 대비 · ${word.start}–${word.end}초${word.approximate ? ' · 경계 추정' : ''}`);
  }
  for (const [key, label, statsKey, unit] of [['pitch','기본주파수 F0','f0','Hz'], ['intensityPraat','녹음 신호 강도','intensity',o.intensityPraat?.unit || 'dB']]) {
    const metric = o[key];
    if (metric?.status !== 'valid') continue;
    const method = `${metric.engine || '엔진 미기록'} · ${metric.spanSec?.start ?? '?'}–${metric.spanSec?.end ?? '?'}초`;
    for (const [stat, title] of [['mean','평균'],['min','최소'],['max','최대']]) add(`${label} ${title}`, metric[statsKey]?.[stat], unit, method);
    add(`${label} 표본 수`, metric[statsKey]?.n, metric.engine === 'local_dsp' && key === 'intensityPraat' ? 'PCM 표본' : '분석 지점', method);
  }
  for (const vowel of o.formants?.vowels || []) {
    add('참고 F1', vowel.f1, 'Hz', '발화 구간 평균 · 모음 경계 미확정 값은 발음 진단에 사용하지 않음');
    add('참고 F2', vowel.f2, 'Hz', '발화 구간 평균 · 모음 경계 미확정 값은 발음 진단에 사용하지 않음');
  }
  if (take.etri?.status === 'valid') add('ETRI 원점수', take.etri.rawScore, '/5', '서비스 제공 점수 · 전체 말하기 실력 점수 아님');
  const failure = storedAnalysisFailure(take);
  return { id: take.id, createdAt: take.createdAt, rows,
    status: failure ? '분석 중단 · 모든 축 반영 제외' : '분석 완료',
    failure: failure?.message || null,
    transcript: take.transcript || '', script: take.scriptText || '',
    comparison: take.alignment?.textComparison || null,
    stages: ['wav','stt','acoustics','align','etri','gemini','coach'].map(key => ({
      label: {wav:'음성 변환',stt:'음성 전사',acoustics:'음향 측정',align:'대본·전사 대조',etri:'ETRI 발음평가',gemini:'Gemini 목소리 인상',coach:'AI 코칭'}[key],
      status: key==='gemini'&&take.listenerImpression ? (take.listenerImpression.status==='valid'?'완료':['disabled','skipped'].includes(take.listenerImpression.status)?'사용 안 함 · 적용 대상 아님':listenerFailureExplanation(take.listenerImpression)) : key === 'etri' && take.etri?.reasonCode === 'disabled_by_configuration' ? '사용 안 함 · 필수 단계 아님' : take.stages?.[key] ? (take.stages[key].ok ? '완료' : key === 'etri' && take.practiceMode === 'free' ? '자유 답변 · 적용 안 함' : '중단 또는 미확보') : '기록 없음',
    })),
  };
}

export function recentMeasurementDetails(takes) {
  const unique = new Map();
  for (const take of [...takes].sort((a,b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))) {
    const key = take.contentHash || take.id;
    if (!unique.has(key)) unique.set(key, take);
  }
  return [...unique.values()].slice(0,10).map(measurementDetails);
}
