import * as matchers from "@testing-library/jest-dom/matchers";
import { cleanup } from "@testing-library/react";
import { afterEach, expect } from "vitest";

// jest-dom 매처를 이 테스트 러너의 expect에 직접 등록한다.
// (@testing-library/jest-dom/vitest 부수효과 import는 의존성 배치에 따라 다른 expect 인스턴스에 등록될 수 있음)
expect.extend(matchers);

afterEach(() => cleanup());
