import { attachPracticeGoal, scriptEojeols } from '../lib/practiceGoals.js';

export function fixture(index, goalId = 'keyword_emphasis', options = {}) {
  const script = attachPracticeGoal({ id: `script_${options.sameTask ? 0 : index % 3}`, mode: options.mode || 'read', situation: '면접',
    question: `상황 ${options.sameTask ? 0 : index % 3}에서 어떻게 대응하시겠어요?`,
    answer: `먼저 ${['주문','요청','재고'][options.sameTask ? 0 : index % 3]} 내역을 확인하겠습니다. 이후 상황을 담당자에게 전달하겠습니다.` }, { preferId: goalId });
  const words = scriptEojeols(script.answer).map((w,i) => ({ word: w.surface, start: i * .7 + .2, end: i * .7 + .6 }));
  const targets = script.practiceGoal.targets;
  const pair = targets.filter(t => ['primary','comparison'].includes(t.role)).map(t => {
    const w = words[t.index];
    return { surface: t.surfaceText, start: w.start, end: w.end, status: 'valid', relativeDb: t.role === 'primary' ? (options.primaryLouder ? 5 : -5) : 0 };
  });
  const before = targets.find(t => t.role === 'boundary_before');
  const after = targets.find(t => t.role === 'boundary_after');
  if (before && after && options.continuous) words[after.index].start = words[before.index].end + .05;
  const pauses = before && after && !options.continuous ? [{ start: words[before.index].end + .02, end: words[after.index].start - .02 }] : [];
  return { id: `take_${index}`, contentHash: `hash_${index}`, createdAt: new Date(Date.UTC(2026,11,12,0,index)).toISOString(),
    status: 'complete', sttProvider: 'elevenlabs', sttMode: 'live', practiceMode: options.mode || 'read',
    scriptId: script.id, scriptText: options.mode === 'free' ? '' : script.answer, question: script.question,
    transcript: options.mode === 'free' ? '문제를 먼저 확인하겠습니다. 상황에 맞게 대응합니다.' : script.answer,
    practiceGoal: script.practiceGoal, alignment: { mode: options.mode || 'read', matchRate: 1, misses: [] }, words,
    observations: { rate: { status: 'valid', syllablesPerSec: options.rate || 4, speechStart: .2, speechEnd: 6 },
      strength: { status: 'valid', words: pair }, fluency: { status: 'valid', internalPauses: pauses } }, hasAudio: false };
}
const series = (goal, opts={}) => Array.from({length: 5},(_,i) => fixture(i,goal,opts));
export const personas = {
  A: series('keyword_emphasis'),
  B: series('meaningful_pause'),
  C: Array.from({length:10},(_,i) => ({ ...fixture(i), observations: {}, practiceGoal: null })),
  D: [...series('keyword_emphasis'), fixture(5,'keyword_emphasis',{primaryLouder:true})],
  E: Array.from({length:10},(_,i) => fixture(i,'keyword_emphasis',{sameTask:true})),
  F: series('answer_first',{mode:'free'}),
  G: series('reading_completeness'),
};
