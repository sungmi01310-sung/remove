import type { Page } from "@playwright/test";

/** 시연 모드 세션을 미리 설정(데모 진입 버튼을 누른 것과 같음). 실제 인증과 무관한 화면 상태다. */
export async function useDemoMode(page: Page, role: "PATIENT" | "THERAPIST" | "ADMIN" = "PATIENT") {
  await page.addInitScript((r) => {
    if (!sessionStorage.getItem("remove-demo-session")) {
      sessionStorage.setItem("remove-demo-session", JSON.stringify({ state: { role: r, enteredAt: "2026-12-28T00:00:00.000Z" }, version: 0 }));
    }
  }, role);
}
