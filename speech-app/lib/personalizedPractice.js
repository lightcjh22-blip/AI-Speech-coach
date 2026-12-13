/** Product rules, not clinical thresholds or ability scores. No API calls. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isMockSttTake } from './axes.js';
import { normalizeCompareText, tokenizeWords } from './align.js';
import { attachPracticeGoal, goalFitsScript, scriptEojeols } from './practiceGoals.js';

export const PRACTICE_RULES = Object.freeze({ version: 1, emergingEligible: 3, emergingObserved: 2,
  supportedEligible: 5, supportedObserved: 4, supportedRatio: 0.7, independentTasks: 2,
  maxAutomaticRepeats: 2, strengthGapDb: 3, paceChange: 0.35, alignmentMinimum: 0.8 });
const norm = normalizeCompareText;
const mode = t => t.practiceMode || t.mode || 'read';
export const audioAvailable = t => Boolean(t?.wavPath ? existsSync(t.wavPath) : t?.hasAudio === true);
export const validTake = t => Boolean(t && t.status !== 'failed' && !isMockSttTake(t));
export const taskKey = t => `${mode(t)}:${mode(t) === 'free' ? norm(t.question) : norm(t.scriptText)}`;
const validSpan = w => w && Number.isFinite(w.start) && Number.isFinite(w.end) && w.start >= 0 && w.end > w.start;
const primaryTargets = t => (t.practiceGoal?.targets || []).filter(x => x.role === 'primary');

/** Exact timed occurrence only. Uncertain tokenisation is held, never inferred. */
export function timedTarget(take, target) {
  if (!target || take.alignment?.matchRate < PRACTICE_RULES.alignmentMinimum) return null;
  const hits = (take.words || []).filter(w => norm(w.word || w.surface) === norm(target.surfaceText));
  const expected = scriptEojeols(take.scriptText).filter(w => norm(w.surface) === norm(target.surfaceText));
  if (hits.length !== expected.length) return null;
  const hit = hits[(target.occurrence || 1) - 1];
  return validSpan(hit) ? hit : null;
}

export function targetObservation(take, featureId) {
  if (!validTake(take)) return null;
  const goal = take.practiceGoal;
  const obs = take.observations || {};
  if (featureId === 'rate') return obs.rate?.status === 'valid' && Number.isFinite(obs.rate.syllablesPerSec)
    && obs.rate.syllablesPerSec > 0 ? { pattern: 'available', value: obs.rate.syllablesPerSec } : null;
  if (featureId === 'answer_first') {
    const first = String(take.transcript || '').match(/^\s*(.+?[.?!。？！])(?:\s|$)/)?.[1];
    return mode(take) === 'free' && first ? { pattern: 'self_review', text: first } : null;
  }
  if (mode(take) === 'free') return null;
  if (featureId === 'target_strength') {
    if (goal?.id !== 'keyword_emphasis' || obs.strength?.status !== 'valid') return null;
    const pair = ['primary', 'comparison'].map(role => {
      const target = goal.targets?.find(t => t.role === role);
      const span = timedTarget(take, target);
      if (!span) return null;
      return (obs.strength.words || []).find(w => w.status === 'valid' && Number.isFinite(w.relativeDb)
        && norm(w.surface) === norm(target.surfaceText) && Math.abs(w.start - span.start) < .06 && Math.abs(w.end - span.end) < .06);
    });
    if (pair.some(w => !w)) return null;
    const delta = pair[0].relativeDb - pair[1].relativeDb;
    return { pattern: delta >= PRACTICE_RULES.strengthGapDb ? 'primary_louder' : delta <= -PRACTICE_RULES.strengthGapDb ? 'comparison_louder' : 'similar',
      value: delta, target: goal.targets.find(t => t.role === 'primary').surfaceText,
      spans: pair.map(w => ({ start: w.start, end: w.end })) };
  }
  if (featureId === 'target_pause') {
    if (goal?.id !== 'meaningful_pause' || obs.fluency?.status !== 'valid' || !Array.isArray(obs.fluency.internalPauses)) return null;
    const before = timedTarget(take, goal.targets?.find(t => t.role === 'boundary_before'));
    const after = timedTarget(take, goal.targets?.find(t => t.role === 'boundary_after'));
    if (!before || !after || before.end > after.start) return null;
    const pause = obs.fluency.internalPauses.find(p => validSpan(p) && p.start >= before.end - .08 && p.end <= after.start + .08);
    // A large unaccounted gap is unknown, not evidence of continuous speech.
    if (!pause && after.start - before.end > .15) return null;
    return { pattern: pause ? 'present' : 'continuous', boundaryKind: goal.phraseBoundary?.kind,
      text: goal.targets.find(t => t.role === 'boundary_before').surfaceText,
      spans: [{ start: before.start, end: after.end }] };
  }
  if (featureId === 'target_reading') {
    if (goal?.id !== 'reading_completeness' || !primaryTargets(take).length ||
      !(take.alignment?.matchRate >= PRACTICE_RULES.alignmentMinimum) || !take.transcript) return null;
    const words = tokenizeWords(take.transcript).map(norm);
    const coverage = primaryTargets(take).map(target => ({ text: target.surfaceText,
      confirmed: words.filter(w => w === norm(target.surfaceText)).length >= (target.occurrence || 1) }));
    return { pattern: coverage.every(x => x.confirmed) ? 'confirmed' : 'unconfirmed', coverage };
  }
  return null;
}

export function evidenceLevel(eligible, observed) {
  const r = PRACTICE_RULES;
  if (!eligible) return 'insufficient';
  if (eligible >= r.supportedEligible && observed >= r.supportedObserved && observed / eligible >= r.supportedRatio) return 'supported_pattern';
  if (eligible >= r.emergingEligible && observed >= r.emergingObserved) return 'emerging_pattern';
  return 'single_observation';
}

const FEATURES = ['rate', 'target_strength', 'target_pause', 'target_reading', 'answer_first'];
export function collectEvidence(selected) {
  return FEATURES.map(featureId => {
    const rows = selected.map(t => ({ take: t, observation: targetObservation(t, featureId) })).filter(r => r.observation);
    const patterns = [...new Set(rows.map(r => r.observation.pattern))].map(pattern => {
      const matching = rows.filter(r => r.observation.pattern === pattern);
      const independentTaskCount = new Set(matching.map(r => taskKey(r.take))).size;
      return { pattern, observedCount: matching.length, observedTakeIds: matching.map(r => r.take.id),
        independentTaskCount, evidenceLevel: evidenceLevel(rows.length, matching.length),
        scope: independentTaskCount >= PRACTICE_RULES.independentTasks ? 'multiple_tasks' : 'same_task' };
    });
    return { featureId, eligibleCount: rows.length, sourceTakeIds: rows.map(r => r.take.id),
      independentTaskCount: new Set(rows.map(r => taskKey(r.take))).size, patterns,
      heldCount: selected.length - rows.length, analysisVersion: PRACTICE_RULES.version,
      limitations: ['관찰되지 않은 음성 특성이나 말하기 능력을 판정하지 않아요.'],
      comparisonGroups: [...new Set(rows.map(r => taskKey(r.take)))].map(key => ({ key, sourceTakeIds: rows.filter(r => taskKey(r.take) === key).map(r => r.take.id) })) };
  });
}

export const EXERCISES = Object.freeze([
  { id: 'keyword_length', goalId: 'keyword_emphasis', modes: ['read','field'], title: '중요한 행동을 여유 있게 말하기',
    instruction: '표시된 핵심어를 평소보다 조금 길게 읽고, 나머지는 자연스럽게 이어 말해 보세요.',
    purpose: '목소리 크기 외에도 중요한 말을 표현하는 방법을 경험해요.', feature: 'target_strength', patterns: ['comparison_louder','similar'], condition: 'keyword', observation: 'relative_strength', limitation: '길이 변화나 강조 성공은 자동 판정하지 않아요.' },
  { id: 'keyword_space', goalId: 'keyword_emphasis', modes: ['read','field'], title: '핵심어 앞에서 여유 두기',
    instruction: '표시된 핵심어 앞에서 잠깐 여유를 두고 핵심어를 이어 읽어 보세요.', purpose: '중요한 내용을 표현하는 다른 방법을 연습해요.', feature: 'target_strength', patterns: ['primary_louder'], condition: 'keyword', observation: 'relative_strength', limitation: '세기 차이는 강조 성공 점수가 아니에요.' },
  { id: 'pause_sentences', goalId: 'meaningful_pause', modes: ['read','field'], title: '문장 사이에서 내용 나누기',
    instruction: '표시된 경계까지 말하고 잠깐 쉰 다음, 나머지 내용을 이어 말해 보세요.', purpose: '서로 다른 내용을 구분하는 연습이에요.', feature: 'target_pause', patterns: ['continuous'], condition: 'sentence', observation: 'target_pause', limitation: '무음이 없다고 의미 전달에 실패한 것은 아니에요.' },
  { id: 'pause_actions', goalId: 'meaningful_pause', modes: ['read','field'], title: '한 문장 안에서 행동 나누기',
    instruction: '첫 번째 행동을 설명한 뒤 잠깐 쉬고, 두 번째 행동을 이어 말해 보세요.', purpose: '문장 사이에서 나누던 방법을 문장 안의 행동 순서에도 적용해요.', feature: 'target_pause', patterns: ['present'], condition: 'clause', observation: 'target_pause', limitation: '무음 외의 운율 경계는 이번 분석에 포함하지 않아요.' },
  { id: 'pace_compare', goalId: 'speaking_pace', modes: ['read','field'], title: '말끝까지 속도 조절하기',
    instruction: '마지막 행동을 설명하는 부분에 조금 더 여유를 두어 보세요.', purpose: '두 녹음을 비교해 내용을 따라 듣기 편한 방식을 찾아요.', feature: 'rate', patterns: ['available'], condition: 'text', observation: 'same_task_rate', limitation: '느려진 것을 실력 향상으로 판단하지 않아요.' },
  { id: 'read_phrase', goalId: 'reading_completeness', modes: ['read','field'], title: '핵심 표현 끝까지 읽기',
    instruction: '표시된 단어가 들어 있는 구절을 먼저 읽고, 이어서 전체 문장을 읽어 보세요.', purpose: '전하고 싶은 표현을 끝까지 말하는 연습이에요.', feature: 'target_reading', patterns: ['unconfirmed','confirmed'], condition: 'keyword', observation: 'transcript_coverage', limitation: '전사에 없다고 발음 누락을 확정하지 않아요.' },
  { id: 'answer_pace', goalId: 'speaking_pace', modes: ['free'], title: '설명의 속도 조절하기',
    instruction: '첫 문장을 짧게 말하고, 이유를 설명할 때는 듣는 사람이 따라올 여유를 주세요.', purpose: '질문에 맞는 속도를 찾아요.',feature:'rate',patterns:['available'],condition:'free',observation:'rate',limitation:'빠르기만으로 평가하지 않아요.' },
  { id: 'answer_reason', goalId: 'answer_first', modes: ['free'], title: '답 한 문장, 이유 한 문장',
    instruction: '질문에 대한 답을 먼저 한 문장으로 말하고, 다음 문장에 이유나 경험을 하나 덧붙여 보세요.', purpose: '듣는 사람이 답의 방향을 먼저 알 수 있게 구성해요.', feature: 'answer_first', patterns: ['self_review'], condition: 'free', observation: 'self_review', limitation: '결론 포함 여부는 자동 채점하지 않아요.' },
]);

export function nextExercises(practiceMode, previousId) {
  return EXERCISES.filter(x=>x.modes.includes(practiceMode) && x.goalId!==previousId);
}

function choose(selected, evidence, practiceMode) {
  const candidates = EXERCISES.filter(x => x.modes.includes(practiceMode)).map(exercise => {
    const feature = evidence.find(e => e.featureId === exercise.feature);
    const pattern = feature.patterns.filter(p => exercise.patterns.includes(p.pattern)).sort((a,b) => b.observedCount-a.observedCount)[0];
    const latest = selected.find(t => targetObservation(t, exercise.feature));
    const latestPattern = latest && targetObservation(latest, exercise.feature).pattern;
    // Past patterns must not keep forcing an exercise after the latest observed change.
    const recurring = pattern && ['supported_pattern','emerging_pattern'].includes(pattern.evidenceLevel) && exercise.patterns.includes(latestPattern);
    // Rate availability is useful for a task, never a fast/slow habitual diagnosis.
    const priority = recurring && !['rate','answer_first'].includes(exercise.feature) ? (pattern.evidenceLevel === 'supported_pattern' ? 3 : 2)
      : latestPattern && exercise.patterns.includes(latestPattern) && !['rate','answer_first'].includes(exercise.feature) ? 1 : 0;
    return { exercise, feature, pattern, priority };
  });
  const automatic = selected.filter(t => t.practiceGoal?.recommendation && !t.replayOfTakeId).slice(0, PRACTICE_RULES.maxAutomaticRepeats);
  const repeated = automatic.length === PRACTICE_RULES.maxAutomaticRepeats && automatic.every(t => t.practiceGoal.id === automatic[0].practiceGoal.id) ? automatic[0].practiceGoal.id : null;
  candidates.sort((a,b) => b.priority-a.priority || (b.pattern?.observedCount || 0)-(a.pattern?.observedCount || 0));
  const last=selected[0];
  const previousId=last?.practiceGoal?.id;
  const options=candidates.filter(c=>c.exercise.goalId!==previousId && c.exercise.goalId!==repeated);
  if (options.length) {
    const recent=selected.slice(0,3).map(t=>t.practiceGoal?.id);
    const preferred={keyword_emphasis:'pause_sentences',meaningful_pause:'pace_compare',
      speaking_pace:'read_phrase',reading_completeness:'keyword_length'}[previousId];
    const best=options.filter(c=>c.priority===options[0].priority);
    return best.find(c=>c.exercise.id===preferred && !recent.includes(c.exercise.goalId))
      || best.find(c=>!recent.includes(c.exercise.goalId) && c.exercise.id!=='answer_pace') || best[0];
  }
  return candidates.find(c=>c.exercise.goalId!==previousId) || candidates[0];
}

export function buildPersonalizedPractice(selected, practiceMode = mode(selected[0] || {})) {
  const scoped = selected.filter(t => mode(t) === practiceMode);
  const evidence = collectEvidence(scoped);
  const choice = choose(scoped, evidence, practiceMode);
  const { exercise, feature, pattern, priority } = choice;
  const level = priority >= 2 ? pattern.evidenceLevel : feature.eligibleCount ? 'single_observation' : 'insufficient';
  const reason = priority >= 2 ? `이 항목을 확인할 수 있는 ${feature.eligibleCount}건 중 ${pattern.observedCount}건에서 ${
    pattern.pattern === 'present' ? '지정한 경계의 쉼을 확인했어요' : pattern.pattern === 'continuous' ? '지정한 경계에서 연속 발화를 확인했어요' :
    pattern.pattern === 'comparison_louder' ? '핵심어보다 비교 단어의 세기가 컸어요' : pattern.pattern === 'primary_louder' ? '핵심어의 상대 세기가 컸어요' : pattern.pattern === 'similar' ? '두 단어의 세기 차이가 크지 않았어요' : '목표 표현의 전사 결과가 반복되었어요'}。`.replace('。','.') +
    (pattern.scope === 'same_task' ? ' 같은 과제에서 확인한 내용이에요.' : ' 서로 다른 과제에서 확인한 내용이에요.') :
    priority === 1 ? '가장 최근에 확인한 단어 세기나 목표 구간의 관찰을 바탕으로, 이번에는 다른 표현 방법을 연습해 보세요. 아직 반복되는 습관으로 판단하지 않아요.' :
    '반복되는 말하기 특성을 단정할 근거는 아직 부족해요. 지금 방식에 맞는 기본 연습부터 해 보세요.';
  const identity = JSON.stringify([PRACTICE_RULES.version, practiceMode, exercise.id, scoped.map(t => [t.id,t.observations,t.practiceGoal?.id,t.transcript])]);
  const recommendation = { id: createHash('sha256').update(identity).digest('hex').slice(0,20), ruleVersion: PRACTICE_RULES.version,
    goalId: exercise.goalId, exerciseId: exercise.id, title: exercise.title, instruction: exercise.instruction, purpose: exercise.purpose,
    reason, reasonCode: priority >= 2 ? pattern.pattern : 'basic_training', evidenceLevel: level,
    sourceTakeIds: feature.sourceTakeIds, observedTakeIds: priority >= 2 ? pattern.observedTakeIds : [],
    eligibleCount: feature.eligibleCount, observedCount: priority >= 2 ? pattern.observedCount : 0,
    independentTaskCount: feature.independentTaskCount, limitation: exercise.limitation,
    createdAt: scoped[0]?.createdAt || null, practiceMode };
  const related = scoped.filter(t => feature.sourceTakeIds.includes(t.id)).map(t => ({ id: t.id, createdAt: t.createdAt,
    question: t.question || t.scriptText, goal: t.practiceGoal?.title || '자유 연습', hasAudio: audioAvailable(t),
    observed: recommendation.observedTakeIds.includes(t.id), spans: targetObservation(t, exercise.feature)?.spans || [] }));
  const pause = evidence.find(e => e.featureId === 'target_pause');
  const positive = pause.patterns.find(p => p.pattern === 'present' && p.observedCount >= 2);
  const maintain = positive ? `경계를 확인할 수 있는 ${pause.eligibleCount}건 중 ${positive.observedCount}건에서 지정한 위치의 쉼을 확인했어요. 내용을 나누어 말할 때 활용해 보세요.` : null;
  const latest=scoped[0];
  const coach=latest?.impressionCoaching;
  const suggested=coach && nextExercises(practiceMode,latest.practiceGoal?.id).find(e=>e.id===coach.exerciseId);
  if(suggested) {
    Object.assign(recommendation,{id:createHash('sha256').update(JSON.stringify([latest.id,coach])).digest('hex').slice(0,20),
      exerciseId:suggested.id,goalId:suggested.goalId,title:suggested.title,instruction:coach.recommendedAction,
      purpose:suggested.purpose,reason:coach.targetDifferences.join(' ')||'이번 녹음에서 확인한 인상과 측정 근거를 함께 고려했어요.',
      sourceTakeIds:[latest.id],observedTakeIds:[latest.id],eligibleCount:1,observedCount:1,evidenceLevel:'single_observation',reasonCode:'integrated_coaching',
      targetImpression:coach.targetImpression,practiceSuggestion:coach.practiceSuggestion});
  }
  return { evidence, recommendation, related, maintain:coach?.strengths?.join(' ') || maintain };
}

export function applyRecommendation(script, recommendation) {
  const exercise = EXERCISES.find(e => e.id === recommendation.exerciseId && e.goalId === recommendation.goalId);
  if (!exercise || !exercise.modes.includes(script.mode || 'read')) throw new Error('incompatible recommendation');
  let next = { ...script };
  if (!goalFitsScript(exercise.goalId, next)) throw new Error('exercise conditions not met');
  next = attachPracticeGoal(next, { preferId: exercise.goalId });
  const word = next.practiceGoal.targets.find(t => t.role === 'primary')?.surfaceText;
  const boundary = next.practiceGoal.targets.find(t => t.role === 'boundary_before')?.surfaceText;
  const instruction = word ? `‘${word}’ 표현으로 연습해요. ${exercise.instruction}` : boundary ? `‘${boundary}’ 뒤에서 내용을 나누어 보세요. ${exercise.instruction}` : exercise.instruction;
  next.practiceGoal.instruction = instruction;
  next.practiceGoal.recommendation = { ...structuredClone(recommendation), instruction };
  return next;
}

export function comparePractice(take, previousTakes = []) {
  const previous = previousTakes.find(t => t.id === take.replayOfTakeId);
  const base = { available: false, previousTakeId: previous?.id || null, previousHasAudio: audioAvailable(previous), currentHasAudio: audioAvailable(take), changes: [] };
  if (!previous || !validTake(take) || !validTake(previous) || taskKey(previous) !== taskKey(take) || norm(previous.question) !== norm(take.question) ||
    !take.practiceGoal || previous.practiceGoal?.id !== take.practiceGoal.id ||
    previous.practiceGoal.version !== take.practiceGoal.version ||
    previous.practiceGoal.recommendation?.exerciseId !== take.practiceGoal.recommendation?.exerciseId ||
    JSON.stringify(previous.practiceGoal.targets) !== JSON.stringify(take.practiceGoal.targets) ||
    (take.contentHash && take.contentHash === previous.contentHash)) return base;
  if (mode(take) === 'free') return { ...base, available: true, changes: ['같은 질문의 두 답변에서 첫 문장에 답을 먼저 말했는지 들어 보세요. 내용이 달라 속도나 단어를 직접 비교하지 않아요.'] };
  const features = { keyword_emphasis: 'target_strength', meaningful_pause: 'target_pause', speaking_pace: 'rate', reading_completeness: 'target_reading' };
  const feature = features[take.practiceGoal.id];
  const a = targetObservation(previous, feature), b = targetObservation(take, feature);
  if (!a || !b) return base;
  let text = '이번 측정에서 뚜렷한 차이는 확인되지 않았어요. 안내된 방법으로 한 번 더 표현해 보세요.';
  if (feature === 'rate') {
    const delta = b.value - a.value;
    text = Math.abs(delta) < PRACTICE_RULES.paceChange ? '같은 문장을 이전과 비슷한 속도로 읽었어요.' : `같은 문장을 이전보다 ${delta < 0 ? '천천히' : '빠르게'} 읽었어요. 두 녹음에서 내용을 따라 듣기 편한 쪽을 비교해 보세요.`;
  } else if (feature === 'target_pause' && a.pattern !== b.pattern) text = b.pattern === 'present' ? `이번에는 ‘${b.text}’ 뒤에서 쉼을 확인했어요.` : '이전에는 지정 경계에 쉼이 있었고, 이번에는 연속 발화를 확인했어요.';
  else if (feature === 'target_strength' && a.pattern !== b.pattern) text = `핵심어 ‘${b.target}’와 비교 단어의 상대 세기 관계가 달라졌어요. 어떤 행동이 더 잘 전달되는지 들어 보세요.`;
  else if (feature === 'target_reading' && a.pattern !== b.pattern) text = '두 녹음의 전사에서 확인된 목표 표현이 달라졌어요. 인식 오류일 수 있으니 해당 구절을 함께 들어 보세요.';
  return { ...base, available: true, changes: [text], previousSpans: a.spans || [], currentSpans: b.spans || [] };
}
