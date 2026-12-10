# 취업 준비 스피치? 집에서 공짜로! (가제)

가천대학교 한국어문학과 · AI 실무 · **팀 ASAP** · 최지현(도기)

면접·현장 한국어를 **폰으로 녹음 → 보내기** 하면, 전사·음향 측정·코칭 문장이 같은 카드에 쌓이는 웹 스피치 코치입니다. 학원 예약 없이, 설치 없이, 집에서 한 문장씩 반복할 수 있게 만들었습니다.

| | |
| --- | --- |
| **데모** | https://speech-coach.apps.grok.bot |
| **GitHub** | https://github.com/lightcjh22-blip/AI-Speech-coach |
| **수업** | 가천대 한국어문학과 AI 실무 실습 |
| **팀 / 작성** | ASAP · 최지현 |

---

## 왜 만들었나요?

같은 「지원 동기」라도 어미가 올라가거나 말끝이 흐리면, 듣는 인상은 완전히 달라집니다. 학원형 스피치는 비싸고 피드백이 한 번에 끝나기 쉽고, 일반 STT 앱은 “무슨 말을 했는지”만 알려 줄 뿐 **어떻게 들렸는지**까지는 잘 안 짚어 줍니다.

이 프로젝트는 그 틈을 겨냥합니다.

1. **대사 먼저** — AI(또는 폴백)가 면접·현장 대본을 주고, 그걸 읽거나 내 말로 답합니다.  
2. **녹음 한 번** — 폰 마이크 → 「보내기」 한 번에 파이프라인이 돕니다.  
3. **숫자 + 문장** — F0·포먼트 같은 음향 지표와 GPT 코칭이 같은 회차 카드에 붙습니다.  
4. **직군 맞춤** — 목표 직군(예: 교사, 고객응대, 자유 입력)을 잡고 연습합니다.  
5. **누적** — 회차 이력과 5축(속도·명료·성량·유창·인상) 해금이 쌓입니다.

지금 바로 열어 보세요 → **https://speech-coach.apps.grok.bot**  
(HTTPS 폰 브라우저에서 마이크 허용 후, 직군·면접·예시 읽기 → 녹음 → 보내기)

---

## 주요 기능 (실제 출시 기준)

| 기능 | 설명 |
| --- | --- |
| **상황 선택** | 「어떤 상황을 준비하고 싶나요?」→ **면접** / **현장** |
| **연습 모드** | 면접: **예시 답변 읽기** / **내 말로 답하기** |
| **목표 직군** | 제품 제안(고객응대·서비스·연구직 등) + 자유 입력(예: 교사). 말뭉치 검색 힌트는 별도 |
| **STT** | ElevenLabs Scribe 우선 → (없으면) Whisper → mock. 단어 타임스탬프 정렬 |
| **음향 측정** | **Parselmouth**(Praat 파이썬 래퍼) 워커로 F0·F1/F2 등. 워커 불가 시 로컬 DSP 폴백(엔진 라벨로 구분) |
| **코칭** | OpenAI 기반 회차 피드백 문장. 키 없으면 측정 기반 폴백 코칭 |
| **발음평가(ETRI)** | 낭독(scripted)만 WiseASR PronunciationKor 호출. 실패·타임아웃 시 **「발음평가 보류」**로 계속 진행 |
| **5축·이력** | 속도 / 발음·명료도 / 성량·강약 / 유창성 / 목표 발화 비교. 모의 STT는 해금·이력 근거로 쓰지 않음 |
| **폰 데모** | 게시 앱에서 녹음→분석→카드 결과→새로고침 후 이력 복원까지 검증한 경로 있음 |

---

## 솔직한 범위 (과대 광고 금지)

문서·데모 기준으로 **아직 이렇게 말하지 마세요.**

| 항목 | 현재 상태 |
| --- | --- |
| **ETRI 실시간 점수** | 키·공식 epretx URL이 있어도 게이트웨이 타임아웃 등으로 **보류**될 수 있음. “항상 점수가 나온다”고 쓰지 않음 |
| **AI Hub 71592** | 로컬 색인·검색 코드는 있음. **게시 런타임에서는 색인 미탑재(`index_missing`)인 경우가 있음** — “라이브에서 AI Hub 사례가 항상 뜬다”고 하지 않음 |
| **종합진단서** | 스펙에 있는 전용 화면은 **미출시**. 회차 카드 + 5축 UI만 |
| **인상 축** | 검토된 참고 발화가 없으면 보류 문구. TTS 「참고 발화」≠ 큐레이션된 운율 기준 |
| **키 없는 로컬** | API 키 없이도 mock으로 흐름은 보이지만, 실전 데모 품질은 라이브 키·워커 연결에 달려 있음 |

데모에서 확인된 한 예(문서화): 교사·면접·예시 읽기 회차에서 **STT live · Parselmouth F0/F1/F2 · GPT 코칭 live · ETRI held(timeout) · 축 2/5**.

---

## 저장소 구성

```
AI-Speech-coach/
  speech-app/          # 메인 코칭 앱 (Next.js App Router + Express 어댑터)
  acoustics-worker/    # Parselmouth 음향 측정 워커 (별도 게시)
  README.md            # 이 문서
```

자세한 API·환경 변수는 [`speech-app/README.md`](./speech-app/README.md)를 보세요.

---

## 빠른 실행 (로컬)

**사전:** Node.js 20+, (권장) ffmpeg, `SESSION_SECRET`(≥32자)

```bash
cd speech-app
npm install
export SESSION_SECRET="로컬용-32자-이상-비밀값-여기에"
# 선택: ELEVENLABS_API_KEY, OPENAI_API_KEY, ETRI_ACCESS_KEY, ANALYSIS_WORKER_URL …
npm run dev
```

브라우저: http://127.0.0.1:8787

음향 워커를 따로 띄울 때:

```bash
cd acoustics-worker
npm install
npm run dev   # 기본 :8790
```

`speech-app`에 `ANALYSIS_WORKER_URL`을 워커 주소로 두면 Parselmouth 측정으로 넘어갑니다. 미설정이면 원격 업로드 없이 로컬/보류 경로만 씁니다.

```bash
npm test                 # 파이프라인·보안 테스트
npm run start:express    # 로컬 Express 전용 (디버그)
```

게시(Grok Build)는 **Next.js** 경로입니다. `public/index.html`을 두면 호스트가 정적 사이트로 오인해 `/api/*`가 깨질 수 있습니다.

---

## 기술 스택

| 층 | 기술 |
| --- | --- |
| UI · 게시 | Next.js 15, React 19, 정적 자산(`public/app.js` 등) |
| API | Express 파이프라인 + Next Route Handler 어댑터 |
| STT / TTS | ElevenLabs Scribe · (폴백) OpenAI Whisper / TTS |
| 코칭 · 대본 | OpenAI GPT (코칭과 대본 생성 분리) |
| 음향 | Parselmouth(Praat) 워커 · ffmpeg mono WAV · 로컬 DSP 폴백 |
| 발음평가 | ETRI WiseASR PronunciationKor (낭독만, 선택) |
| 말뭉치(선택) | AI Hub 채용면접 라벨 로컬 색인(비식별 요약 검색) |
| 보안(MVP) | httpOnly 세션 쿠키, 레이트리밋, take 소유권 검사 |

---

## 한 줄 사용법

1. 데모 또는 로컬에서 목표 직군·면접/현장 선택  
2. 대본 확인 → 녹음 → **보내기**  
3. 같은 카드에서 전사 · F0/F1/F2(또는 보류 사유) · 코칭 · (있으면) 발음평가 확인  
4. 다음 대본으로 반복 · 축·이력 확인  

질문·이슈: GitHub 저장소 이슈 탭, 또는 수업 ASAP 팀으로.

---

*가천대학교 한국어문학과 AI 실무 · 팀 ASAP · 최지현 · 2026*
