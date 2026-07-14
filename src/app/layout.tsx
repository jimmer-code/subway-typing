import type { Metadata } from "next";
import Script from "next/script";
import "./globals.css";

export const metadata: Metadata = {
  title: "地铁打字 | 站名打字练习",
  description:
    "用深圳地铁站名练习打字的免费网站。支持全拼和双拼，多种游戏模式，在「坐地铁」过程中提升打字速度。",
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
        {children}
      </body>
    </html>
  );
}
