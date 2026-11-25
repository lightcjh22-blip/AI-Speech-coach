# 팀버랜드의 역사

팀버랜드(Timberland) 브랜드 역사를 A4 요약 문서와 Marp 발표 슬라이드로 정리한 프로젝트입니다.

## 파일

- [`timberland-history.md`](./timberland-history.md) — A4 1페이지 마크다운 원문
- [`slides/timberland-history.md`](./slides/timberland-history.md) — Marp 발표 슬라이드 원본
- [`web/`](./web/) — 슬라이드 HTML을 서빙하는 Vite 웹 앱 (`/deck.html`)

## 로컬에서 슬라이드 보기

```bash
cd web
npm install
npm run dev
```

브라우저에서 `http://127.0.0.1:4317` 을 열면 Marp 슬라이드로 이동합니다.  
화살표 키·스페이스로 넘깁니다.

## 슬라이드 다시 빌드

```bash
npx --yes @marp-team/marp-cli@4.2.3 slides/timberland-history.md -o web/public/deck.html --html
```
