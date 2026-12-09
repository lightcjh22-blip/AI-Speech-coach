# 취업 준비 스피치? 집에서 공짜로!

면접·현장 한국어 스피치 코칭 파이프라인.

1. **어떤 상황을 준비하고 싶나요?** → [면접] / [현장]
2. 면접: **예시 답변 읽기** vs **내 말로 답하기**
3. 녹음 → mono WAV → STT(단어 타임스탬프) → 로컬 음향 측정 → 코칭 → 다음 대본 → 축 해금/이력

## 실행

```bash
cd speech-app
npm install
npm run dev      # Next.js (publish host와 동일: /api/* 웹 핸들러)
npm run build && npm start
npm run start:express   # 로컬 전용 Express (테스트·디버그)
npm test
```

브라우저: [http://127.0.0.1:8787](http://127.0.0.1:8787)

Grok Build 게시는 **Next.js** (`vercel.json` framework=nextjs)로 빌드됩니다. **`public/index.html`을 두지 마세요** — 있으면 호스트가 정적 SPA로 분류해 `/api/*`가 HTML/405가 됩니다. UI는 `app/page.js`, 자산은 `public/{app.js,styles.css,favicon.svg}`, API는 `app/api/**` (+ Express 어댑터).

## 환경 변수

| 변수 | 필수 | 역할 |
| --- | --- | --- |
| `ELEVENLABS_API_KEY` | 아니오 | Scribe STT + TTS. 없으면 mock 전사 / TTS 보류 |
| `OPENAI_API_KEY` | 아니오 | 대본 생성 + 코칭. 없으면 폴백 대본·측정 기반 코칭 |
| `ETRI_ACCESS_KEY` | 아니오 | 낭독(scripted) 발음평가만. 없으면 held. 자유답변은 호출 안 함 |
| `ETRI_API_URL` | 아니오 | 기본 공식 `http://epretx.etri.re.kr:8000/api/WiseASR_PronunciationKor`. 키 있을 때 미설정이면 이 주소 사용 |
| `ETRI_ALLOW_INSECURE` | 아니오 | `1`이면 비공식 cleartext HTTP URL도 허용 (공식 epretx는 플래그 없이 허용) |
| `PORT` | 아니오 | 기본 `8787` |
| `SPEECH_DATA_DIR` | 아니오 | 런타임 데이터 디렉터리 (로컬 기본 `speech-app/data`, 게시 호스트는 `/tmp/…`) |
| `AIHUB_INTERVIEW_DIR` | 아니오 | AI Hub 71592 라벨 색인 디렉터리 (기본 `$SPEECH_DATA_DIR/aihub-interview`). 원본 말뭉치·색인은 gitignored |
| `AIHUB_ZIP_DIR` | 아니오 | `npm run index:aihub`용 VL_/TL_ 라벨 zip 폴더 |
| `SESSION_SECRET` | **예** (≥32자) | 세션 쿠키 HMAC. Cursor secrets bind / env만 — 코드에 폴백 없음. 없으면 기동·서명 거부 |
| `SPEECH_ACCESS_CODE` | 아니오 | 설정 시 세션 시작에 접속 코드 필요 |
| `RATE_LIMIT_SESSION_START_MAX` | 아니오 | `/api/session/start` 분당 한도 (기본 3, IP 키) |
| `RATE_LIMIT_SCRIPTS_NEXT_MAX` | 아니오 | `/api/scripts/next` 분당 한도 (기본 8, 세션 키) |
| `RATE_LIMIT_ANALYZE_MAX` | 아니오 | `/api/analyze` 분당 한도 (기본 2, 세션 키) |
| `RATE_LIMIT_ACOUSTICS_MEASURE_MAX` | 아니오 | `/api/acoustics/measure` 분당 한도 (기본 4, IP 키) |
| `RATE_LIMIT_TTS_MAX` | 아니오 | `/api/tts` 분당 한도 (기본 4, 세션 키) |
| `DAILY_ANALYZE_MAX` / `DAILY_TTS_MAX` / `DAILY_SCRIPTS_MAX` / `DAILY_SESSION_START_MAX` | 아니오 | IP당 일일 상한 (기본 20/30/40/25) |
| `ANALYSIS_WORKER_URL` | 아니오 | 원격 음향 워커 베이스 URL. **미설정 시 원격 업로드 없음**(로컬/deferred만) |
| `ANALYSIS_WORKER_SECRET` | 아니오 | 선택 공유 비밀. 설정 시 워커/`x-analysis-secret` 일치 필요. **미설정이어도 측정 API는 세션으로 계속 사용 가능**(닫지 않음) |

Published app: Cursor secrets로 `SESSION_SECRET` · `ELEVENLABS_API_KEY` · `OPENAI_API_KEY` · (선택) `ETRI_ACCESS_KEY`+`ETRI_API_URL`(HTTPS) · (선택) `ANALYSIS_WORKER_URL`/`ANALYSIS_WORKER_SECRET` · (선택) `SPEECH_ACCESS_CODE` 바인딩. API 키 없이도 mock으로 동작하지만 `SESSION_SECRET`은 필수입니다.

보안(MVP): UI 자산만 허용 목록으로 서빙(`/data`·소스 비공개). `speech_sid` httpOnly 서명 쿠키가 `userId` 소유권. TTS/클립 파일명에 소유자 인코딩 + GET 검증(IDOR 차단). 세션·스크립트·분석·TTS에 분당+일일 한도. `/api/health`는 ok/런타임만. 원격 음향 워커는 명시 URL일 때만. ETRI는 HTTPS(또는 명시 insecure). Next 어댑터는 `x-forwarded-for`로 `req.ip` 설정. 인메모리 한도는 프로세스별 — 멀티 인스턴스는 엣지 한도 또는 `SPEECH_ACCESS_CODE` 권장.

### ETRI env 설정

```bash
# speech-app/.env (gitignored) 또는 프로세스 환경
export ETRI_ACCESS_KEY="발급받은_액세스_키"   # epretx MyPage
# Optional — defaults to official epretx HTTP PronunciationKor path
# export ETRI_API_URL="http://epretx.etri.re.kr:8000/api/WiseASR_PronunciationKor"
```

Cursor 게시 앱: Secrets에 `ETRI_ACCESS_KEY` 추가 후 앱에 bind. 값은 채팅에 붙이지 마세요.

로컬 **ffmpeg** 필요(mono WAV·클립). 모음 F1·F2는 Praat 설치 시에만 시도하고, 없으면 UI에 보류 사유를 표시합니다.

## API

| 경로 | 역할 |
| --- | --- |
| `GET /api/health` | 프로바이더 상태 |
| `GET /api/vowels` | Yoon & Kang 2014 참조표 |
| `POST /api/session/start` | 세션 쿠키 발급 + 상황·모드·첫 대본·축 |
| `POST /api/session/reset` | 세션 쿠키 삭제 |
| `POST /api/scripts/next` | 다음 대본(큐) — 세션 필요 |
| `POST /api/analyze` | 회차 분석 (multipart `audio`) — 세션 + 레이트리밋 |
| `GET /api/takes/:userId/:takeId/audio` | 회차 WAV (본인만) |
| `POST /api/tts` | 참고 발화 — 세션 + 레이트리밋 |
| `GET /api/history/:userId` | 이력·축 (본인만) |

## 구조

```
speech-app/
  server.js              # Express pipeline (also used by Next API adapter)
  app/api/[[...path]]    # Next.js web handlers for Grok Build publish
  public/                # index.html, app.js, styles.css, favicon.svg
  lib/
    elevenlabs.js   # Scribe STT + TTS
    stt.js          # ElevenLabs → Whisper → mock
    audio.js        # ffmpeg WAV, RMS, silence
    acoustics.js    # rate / strength / fluency / formants
    align.js        # 대본↔전사
    axes.js         # 5축 해금
    vowels.js       # 참조표 64값
    scripts.js      # 면접/현장 폴백
    scriptQueue.js  # 큐·리필
    scriptGen.js    # GPT 대본(피드백과 분리) + AI Hub 검색 연결
    aihubInterview.js # 71592 라벨 색인 검색(비식별 요약)
    scripts/index-aihub.mjs  # zip→jsonl 색인 (WAV 미해제)
    coach.js        # GPT 코칭
    etri.js         # WiseASR stub/hold
    store.js        # take-isolated JSON
    clips.js        # ffmpeg trim
  test/pipeline.test.js
  test/security.test.js
  lib/session.js      # httpOnly 세션
  lib/rateLimit.js    # analyze/tts 한도
```
