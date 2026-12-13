import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGeneratedSpeech, validateScriptCandidate } from '../lib/scripts.js';
import { attachPracticeGoal } from '../lib/practiceGoals.js';

test('model markdown is removed before the spoken script and targets are created', () => {
  const answer = normalizeGeneratedSpeech('먼저 고객님**께** 수리 절차를 설명하겠습니다.');
  const script = attachPracticeGoal({question:'수리 절차를 어떻게 안내하시겠습니까?', answer,
    situation:'면접',mode:'read',role:'지원자',source:'gpt'});
  assert.equal(script.answer, '먼저 고객님께 수리 절차를 설명하겠습니다.');
  for (const target of script.practiceGoal.targets) {
    assert.ok(script.answer.includes(target.surfaceText));
    assert.ok(!target.surfaceText.includes('*'));
  }
});

test('reported malformed listening phrase is rejected while natural listening and explaining remain usable', () => {
  const check = answer => validateScriptCandidate({question:'수리 요청을 어떻게 처리하시겠습니까?',answer,role:'지원자'}, {situation:'면접',mode:'read'});
  assert.ok(check('먼저 고객님께 수리 요청 내용을 자세히 들어드리겠습니다.').reasons.includes('unnatural_listening_expression'));
  assert.equal(check('먼저 고객님이 요청하신 수리 내용을 자세히 듣고, 제품 상태를 확인하겠습니다.').ok,true);
  assert.equal(check('고객님께 수리 절차를 설명하겠습니다.').ok,true);
});
