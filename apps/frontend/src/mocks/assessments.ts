import type { AssessmentMetricView, CaptureDirection } from "@remove/shared-types";
import { standingFront, standingSide } from "@/lib/pose";
import type { PostureAssessmentDetail } from "@/types/domain";
import { dayOffset, demoId, origin } from "./constants";
import { DEMO_PATIENT, demoPatients } from "./patients";
import { DEMO_THERAPIST } from "./therapists";

const DISCLAIMER = "참고용 측정값이며 의학적 진단이 아닙니다.";

const m = (metricCode: string, bodySide: AssessmentMetricView["bodySide"], value: number | null, unit: AssessmentMetricView["unit"], confidence: number | null, status: AssessmentMetricView["status"] = "VALID"): AssessmentMetricView => ({
  metricCode, bodySide, value, unit, status: value == null ? "UNAVAILABLE" : status, confidence, sampleCount: value == null ? 0 : 45, measurementMethod: "demo-geometry (시연용 계산)",
});

function frontMetrics(shoulder: number, pelvis: number, le: number, re: number, lk: number, rk: number, offset: number): AssessmentMetricView[] {
  return [
    m("SHOULDER_TILT", "BILATERAL", shoulder, "deg", 0.92),
    m("PELVIS_TILT", "BILATERAL", pelvis, "deg", 0.88),
    m("LEFT_ELBOW_ANGLE", "LEFT", le, "deg", 0.9),
    m("RIGHT_ELBOW_ANGLE", "RIGHT", re, "deg", 0.91),
    m("LEFT_KNEE_ANGLE", "LEFT", lk, "deg", 0.89),
    m("RIGHT_KNEE_ANGLE", "RIGHT", rk, "deg", 0.9),
    m("BODY_CENTER_OFFSET", "NONE", offset, "normalized_coordinate", 0.86),
  ];
}

const base = (n: number, patientId: string, direction: CaptureDirection, days: number, quality: number, ratio: number) => ({
  id: demoId(9, n),
  patientId,
  therapistId: DEMO_THERAPIST.id,
  assessmentType: "POSTURE" as const,
  captureDirection: direction,
  status: "COMPLETED" as const,
  capturedAt: dayOffset(days, "10:20"),
  completedAt: dayOffset(days, "10:21"),
  algorithmVersion: "demo-posture-geometry-0.0 (시연용)",
  modelVersion: null,
  qualityScore: quality,
  captureMetadata: { imageWidth: 1280, imageHeight: 720, frameRate: 30, coordinateSystem: "IMAGE_NORMALIZED" as const, deviceClass: "desktop" as const, validFrameRatio: ratio, synthetic: true },
  disclaimer: DISCLAIMER,
  origin: origin("mocks/assessments.ts"),
  validFrameRatio: ratio,
});

/** 가상 환자 01의 자세 측정 이력 (초기 → 최근). 값은 시연용 가상 수치. */
export const demoPostureAssessments: PostureAssessmentDetail[] = [
  { ...base(1, DEMO_PATIENT.id, "FRONT", -7, 0.91, 0.93), landmarks: standingFront({ shoulderTilt: 1.6, pelvisTilt: 0.7, shift: 0.008 }), metrics: frontMetrics(1.6, 0.7, 171.2, 168.4, 176.1, 175.3, 0.012) },
  { ...base(2, DEMO_PATIENT.id, "SIDE", -7, 0.84, 0.88), landmarks: standingSide({ forwardHead: 0.02 }), metrics: [m("LEFT_KNEE_ANGLE", "LEFT", 176.8, "deg", 0.87), m("BODY_CENTER_OFFSET", "NONE", 0.021, "normalized_coordinate", 0.8), m("SHOULDER_TILT", "BILATERAL", null, "deg", null)] },
  { ...base(3, DEMO_PATIENT.id, "FRONT", -35, 0.87, 0.9), landmarks: standingFront({ shoulderTilt: 3.1, pelvisTilt: 1.2, shift: 0.015 }), metrics: frontMetrics(3.1, 1.2, 169.5, 163.9, 175.4, 174.2, 0.024) },
  { ...base(4, DEMO_PATIENT.id, "BACK", -35, 0.62, 0.71), landmarks: standingFront({ shoulderTilt: -2.9, pelvisTilt: -1.0, shift: -0.014 }), metrics: [m("SHOULDER_TILT", "BILATERAL", 2.9, "deg", 0.66, "LOW_CONFIDENCE"), m("PELVIS_TILT", "BILATERAL", 1.0, "deg", 0.58, "LOW_CONFIDENCE")] },
  { ...base(5, demoPatients[1]!.id, "FRONT", -12, 0.9, 0.92), landmarks: standingFront({ shoulderTilt: 0.8, pelvisTilt: 2.2 }), metrics: frontMetrics(0.8, 2.2, 172.0, 171.1, 170.2, 177.4, 0.018) },
];

export const POSTURE_METRIC_LABELS: Record<string, string> = {
  SHOULDER_TILT: "어깨 기울기",
  PELVIS_TILT: "골반 기울기",
  LEFT_ELBOW_ANGLE: "왼쪽 팔꿈치 각도",
  RIGHT_ELBOW_ANGLE: "오른쪽 팔꿈치 각도",
  LEFT_KNEE_ANGLE: "왼쪽 무릎 각도",
  RIGHT_KNEE_ANGLE: "오른쪽 무릎 각도",
  BODY_CENTER_OFFSET: "좌우 중심 위치 차이",
};
