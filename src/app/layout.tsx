import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";

/** Umami website id for typing.lemonation.cloud (ops-hub self-hosted) */
const UMAMI_WEBSITE_ID = "d1717500-d3cb-44c3-8826-bb68cf31c39a";
const UMAMI_SCRIPT_SRC = "https://analytics.kangupiao.cn/script.js";

export const metadata: Metadata = {
  title: "地铁打字 | 站名打字练习",
  description:
    "用中国城市地铁站名练习打字的免费网站。支持全拼、香港粤拼、双拼和汉字输入，在「坐地铁」过程中提升打字速度。",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // 安卓 Chrome：键盘弹出时收缩布局视口，fixed bottom 自然上移，无需 JS 顶布局
  // （JS 改带焦点 input 的 bottom 会导致键盘闪一下就关）
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#07111f" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-CN"
      suppressHydrationWarning
      className="h-full antialiased"
    >
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@500;700;900&family=Space+Mono:wght@400;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-full" suppressHydrationWarning>
        {/* 用 next/script 注入主题，避免 React 把 <script> 当组件子节点报错 */}
        <Script id="theme-init" strategy="beforeInteractive">
          {`try{document.documentElement.dataset.theme=localStorage.getItem("subway-typing:theme")==="night"?"night":"day"}catch(e){document.documentElement.dataset.theme="day"}`}
        </Script>
        <Script
          src={UMAMI_SCRIPT_SRC}
          data-website-id={UMAMI_WEBSITE_ID}
          strategy="afterInteractive"
        />
        {children}
      </body>
    </html>
  );
}
