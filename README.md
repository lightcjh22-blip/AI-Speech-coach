# AI Speech Coach

면접·현장 한국어 스피치 코칭 프로젝트입니다. 녹음 → STT → 음향 측정 → 코칭 → 다음 대본 흐름으로 연습합니다.

## 구성

| 경로 | 역할 |
| --- | --- |
| [`speech-app/`](./speech-app/) | 메인 코칭 앱 (Next.js + Express 파이프라인) |
| [`acoustics-worker/`](./acoustics-worker/) | Parselmouth 음향 측정 워커 |

자세한 실행 방법·환경 변수·API는 [`speech-app/README.md`](./speech-app/README.md)를 보세요.

## 빠른 시작

```bash
cd speech-app
npm install
npm run dev
```

브라우저: [http://127.0.0.1:8787](http://127.0.0.1:8787)

음향 워커를 따로 띄울 때:

```bash
cd acoustics-worker
npm install
npm run dev
```
