import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 静态导出：Caddy file_server 直接托管
  output: "export",
  images: { unoptimized: true },
  // 生成 /play/shenzhen/index.html，方便 Caddy 目录索引
  trailingSlash: true,
};

export default nextConfig;
