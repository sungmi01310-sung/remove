import localFont from "next/font/local";

/**
 * Pretendard Variable (SIL Open Font License 1.1, npm `pretendard`).
 * 라틴 글리프는 Inter 기반이므로 별도 영문 폰트를 추가하지 않는다.
 * 빌드 시 로컬 파일을 번들하므로 외부 네트워크(Google Fonts 등) 없이 CI 빌드가 가능하다.
 * 2MB 가변 폰트이므로 preload하지 않고 swap + 시스템 한글 폰트 fallback을 사용한다.
 */
export const pretendard = localFont({
  src: "../../../../node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2",
  variable: "--font-pretendard",
  weight: "45 920",
  display: "swap",
  preload: false,
  fallback: ["system-ui", "Apple SD Gothic Neo", "Malgun Gothic", "sans-serif"],
});
