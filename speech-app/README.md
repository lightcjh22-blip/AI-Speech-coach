# 취업 준비 스피치? 집에서 공짜로!

채팅형 AI 스피치 코치 — 프로필 → 대사 → 인앱 녹음/업로드 → **STT → LLM 피드백 → (선택) ffmpeg 구간 클립** → 세션 이력.

`OPENAI_API_KEY`가 없으면 **모의(fallback) 모드**로 전체 파이프라인이 동작합니다. 키가 있으면 Whisper STT + Chat Completions로 전환됩니다. 커스텀 DL 학습은 하지 않고, JSON 이력으로 이전 습관을 프롬프트에 누적합니다.

## 실행

```bash
cd speech-app
npm install
npm start
```

브라우저: [http://127.0.0.1:8787](http://127.0.0.1:8787)

개발 시 자동 재시작: `npm run dev`

## 환경 변수

| 변수 | 필수 | 설명 |
| --- | --- | --- |
| `OPENAI_API_KEY` | 아니오 | 설정 시 Whisper STT + LLM 피드백. 없으면 mock/fallback |
| `OPENAI_CHAT_MODEL` | 아니오 | 기본 `gpt-4o-mini` |
| `SPEECH_STT_PROVIDER` | 아니오 | 기본 `openai` (교체 지점: `lib/providers.js`) |
| `SPEECH_LLM_PROVIDER` | 아니오 | 기본 `openai` |
| `PORT` | 아니오 | 기본 `8787` |
| `SPEECH_DATA_DIR` | 아니오 | 세션 JSON 저장 경로 (기본 `./data`) |

클립 생성에는 서버에 **ffmpeg**가 PATH에 있어야 합니다.

## API 요약

| 경로 | 역할 |
| --- | --- |
| `GET /api/health` | 프로바이더/키 상태 |
| `POST /api/session/start` | 프로필 저장, 첫 대사, `userId` |
| `POST /api/analyze` | `multipart`: `audio` + `userId` + `script` → 전사·피드백·클립 |
| `GET /api/history/:userId` | 누적 턴/습관 요약 |
| `GET /api/clips/:filename` | 잘린 mp3 |

## 구조

```
speech-app/
  server.js           # Express: static + API
  app.js / index.html # 채팅 UI
  lib/
    providers.js      # STT/LLM 스왑 파사드
    stt.js            # Whisper API 또는 mock transcript
    coach.js          # LLM JSON 피드백 또는 mock
    clips.js          # ffmpeg trim
    store.js          # JSON 세션 이력
    scripts.js        # 상황별 대사 풀
  data/               # gitignored — uploads/clips/store.json
```

## 프로바이더 교체

`lib/providers.js`에서 `SPEECH_STT_PROVIDER` / `SPEECH_LLM_PROVIDER` 분기만 추가하면 됩니다. 반환 형태는 `stt.js` / `coach.js`와 동일하게 맞추세요.

## 마이크

- Secure Context 필요: **HTTPS** 또는 **localhost**
- iOS는 코덱·권한 편차 → 파일 업로드 폴백 제공
