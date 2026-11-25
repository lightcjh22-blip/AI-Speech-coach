# 취업 준비 스피치? 집에서 공짜로!

채팅형 AI 스피치 코치 **정적 HTML 뼈대**입니다.  
프로필 → 대사 → 인앱 녹음 → 채팅 재생 → 목(mock) 피드백 + 구간 클립 UI까지 확인할 수 있습니다.

실제 STT / LLM / ffmpeg 분석은 포함하지 않습니다.

## 열기

로컬에서 **HTTP 서버**로 여는 것을 권장합니다 (`file://`보다 마이크·모듈 동작이 안정적).

```bash
cd speech-app

# Node
npx --yes serve .

# 또는 Python
python3 -m http.server 8080
```

브라우저에서 표시된 주소(예: `http://localhost:3000` 또는 `http://localhost:8080`)로 접속하세요.

## 마이크(녹음) 참고

- `getUserMedia` / `MediaRecorder`는 **Secure Context**에서만 동작합니다.
- **HTTPS** 또는 **`http://localhost`** / `http://127.0.0.1` 에서 테스트하세요.
- 첫 녹음 시 브라우저가 마이크 권한을 묻습니다. 거부하면 **파일 업로드** 폴백을 쓰세요.
- Chrome 권장. iOS Safari는 코덱·권한 제약이 있을 수 있습니다(골격 단계).

## 화면 흐름

1. **온보딩**: 나이, 목표 직군, 상황(면접/발표)
2. **채팅**: AI가 연습 대사 제시
3. **하단 바**: 녹음 / 보내기 / 음성 파일 업로드
4. **보내기 후**: 목 피드백 문장 + 「피드백 구간 클립」 `<audio>` (동일 blob 또는 무음 자리표시)

## 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 온보딩 + 채팅 마크업 |
| `styles.css` | 모바일 친화 레이아웃·브랜드 분위기 |
| `app.js` | MediaRecorder 스텁, mock 피드백 |

## 다음 단계 (미구현)

- 서버 업로드 · STT · 규칙/LLM 피드백 · ffmpeg 구간 trim
