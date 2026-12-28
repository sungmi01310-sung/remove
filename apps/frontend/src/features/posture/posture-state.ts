import type { StatusTone } from "@/components/ai/analysis-status";

/** 자세 분석 화면 UI 상태 (DB Assessment.status와 별개의 화면 상태) */
export type PostureUiState = "IDLE" | "CAMERA_PERMISSION_REQUIRED" | "READY" | "CAPTURING" | "PROCESSING" | "COMPLETED" | "LOW_CONFIDENCE" | "ERROR";

export const POSTURE_STATE_META: Record<PostureUiState, { tone: StatusTone; label: string; description: string }> = {
  IDLE: { tone: "idle", label: "측정 준비 전", description: "촬영 방향을 고르고 카메라를 시작하세요." },
  CAMERA_PERMISSION_REQUIRED: { tone: "warning", label: "카메라 권한이 필요합니다", description: "카메라 사용 동의 후 브라우저 권한을 허용해야 측정할 수 있습니다." },
  READY: { tone: "ready", label: "측정 준비 완료", description: "전신이 화면에 들어오면 측정 시작을 누르세요. 표시된 스켈레톤은 시연용입니다." },
  CAPTURING: { tone: "busy", label: "자세를 유지하세요", description: "3초 동안 움직이지 않고 서 있어 주세요." },
  PROCESSING: { tone: "busy", label: "지표 계산 중", description: "수집된 프레임에서 자세 지표를 계산하고 있습니다." },
  COMPLETED: { tone: "success", label: "측정 완료", description: "결과를 확인하고 저장하세요. 참고용 수치이며 진단이 아닙니다." },
  LOW_CONFIDENCE: { tone: "warning", label: "신뢰도가 낮은 결과", description: "일부 관절 인식이 불안정했습니다. 조명·거리를 조정해 다시 측정하는 것을 권장합니다." },
  ERROR: { tone: "error", label: "측정할 수 없습니다", description: "필수 관절(어깨·골반·무릎)이 화면에서 감지되지 않았습니다. 한 걸음 뒤로 물러나 다시 시도하세요." },
};

export type DemoScenario = "normal" | "low" | "error";
