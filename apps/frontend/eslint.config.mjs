import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // STEP 08: setup:pose-models가 node_modules에서 복사한 MediaPipe WASM 로더(외부 배포물, Git 미포함)·모델 파일
    "public/wasm/**",
    "public/models/**",
  ]),
]);

export default eslintConfig;
