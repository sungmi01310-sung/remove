import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Docker 이미지용 최소 런타임 번들(.next/standalone)
  output: "standalone",
  // 모노레포 루트까지 파일 추적 범위를 넓혀 workspace 패키지(@remove/shared-types)를 포함한다.
  outputFileTracingRoot: path.join(import.meta.dirname, "../../"),
  poweredByHeader: false,
  turbopack: {
    root: path.join(import.meta.dirname, "../../"),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
