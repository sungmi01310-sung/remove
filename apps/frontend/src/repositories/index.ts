import { demoRepositories } from "./demo";
import type { Repositories } from "./types";

/**
 * 화면이 사용하는 저장소 진입점.
 * STEP 04: 모든 데이터는 Demo(가상) 저장소에서 온다.
 * STEP 05~06: 인증·환자 API가 구현되면 Api 저장소를 추가하고 여기서 교체한다
 *             (서버 컴포넌트 페이지와 TanStack Query 훅은 이 인터페이스만 사용하므로 화면 수정 없이 교체 가능).
 */
export const repositories: Repositories = demoRepositories;
export type { Repositories } from "./types";
