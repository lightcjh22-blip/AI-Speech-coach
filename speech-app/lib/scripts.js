/** Practice scripts by situation — shared by API + client bootstrap. */

export const SCRIPT_POOL = {
  면접: [
    "안녕하세요. 저는 귀사의 비전과 팀 문화에 깊이 공감하여 지원했습니다. 특히 협업 속에서 문제를 끝까지 풀어내는 태도를 강점으로 생각합니다.",
    "갈등이 생길 때는 먼저 상대의 목표를 확인한 뒤, 공통 지표를 정해 합의점을 찾습니다. 지난 프로젝트에서도 이 방식으로 일정을 지켜 냈습니다.",
    "제가 가장 성장한 순간은 실패를 공유하고 재시도 기준을 팀과 맞춘 때입니다. 그 경험으로 책임감 있는 커뮤니케이션을 배웠습니다.",
  ],
  발표: [
    "오늘은 우리 팀의 분기 성과와 다음 실험 계획을 짧게 공유하겠습니다. 핵심은 사용자 이탈을 줄인 실험 두 가지입니다.",
    "실험 A는 온보딩 문구를 단순화했고, 실험 B는 첫 화면 로딩을 줄였습니다. 결과적으로 완주율이 12% 올랐습니다.",
    "다음 분기에는 검색 정확도를 높이는 실험을 우선순위에 두겠습니다. 질문은 발표 후 받겠습니다.",
  ],
};

/**
 * @param {string} situation
 * @returns {string[]}
 */
export function scriptsFor(situation) {
  return SCRIPT_POOL[situation] || SCRIPT_POOL["면접"];
}

/**
 * @param {string} situation
 * @param {number} [index]
 */
export function pickScript(situation, index = 0) {
  const list = scriptsFor(situation);
  return list[index % list.length];
}
