import Script from "next/script";

export const metadata = {
  title: "말결 · 스피치 코치",
  description: "면접·현장 한국어 스피치 코칭 — 녹음, 구간 듣기, 축 해금.",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/images/key-visual.png", type: "image/png" },
    ],
    apple: "/images/key-visual.png",
  },
  openGraph: {
    images: [{ url: "/images/key-visual.png", width: 1024, height: 1024 }],
  },
};

const ASSET_VERSION = "20261213s";

export default function RootLayout({ children }) {
  return (
    <html lang="ko">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Black+Han+Sans&family=IBM+Plex+Sans+KR:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@700;900&display=swap"
          rel="stylesheet"
        />
        <link rel="stylesheet" href={`/styles.css?v=${ASSET_VERSION}`} />
        <link rel="stylesheet" href={`/opening.css?v=${ASSET_VERSION}`} />
      </head>
      <body>
        {children}
        <Script src={`/app.js?v=${ASSET_VERSION}`} strategy="afterInteractive" />
        <Script src={`/onboarding-steps.js?v=${ASSET_VERSION}`} strategy="afterInteractive" />
        <Script src={`/welcome.js?v=${ASSET_VERSION}`} strategy="afterInteractive" />
        <Script src={`/opening.js?v=${ASSET_VERSION}`} strategy="afterInteractive" />
      </body>
    </html>
  );
}
