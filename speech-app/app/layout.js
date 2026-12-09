/** Root layout for App Router API routes. Static UI is served from /public. */
export const metadata = {
  title: "취업 준비 스피치? 집에서 공짜로!",
  description: "면접·현장 한국어 스피치 코칭 — 녹음, 구간 듣기, 축 해금.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
