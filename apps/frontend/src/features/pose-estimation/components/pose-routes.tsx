"use client";

import { useParams } from "next/navigation";
import { PoseCaptureReal } from "./pose-capture-real";

/** 환자 본인 */
export function PatientPoseRoute() {
  return <PoseCaptureReal />;
}

/** STEP 10 운동 동작 촬영: 환자 본인 */
export function PatientExerciseRoute() {
  return <PoseCaptureReal mode="exercise" />;
}

/** STEP 10 운동 동작 촬영: 담당 치료사 */
export function TherapistExerciseRoute() {
  const id = String(useParams<Record<string, string>>().id ?? "");
  return <PoseCaptureReal patientId={id} mode="exercise" />;
}

/** STEP 11 AI 운동 자동 인식: 환자 본인(기록·공개 결과 조회) */
export function PatientClassifyRoute() {
  return <PoseCaptureReal mode="classify" />;
}

/** STEP 11 AI 운동 자동 인식: 담당 치료사(분류 요청·확인·검토·공개) */
export function TherapistClassifyRoute() {
  const id = String(useParams<Record<string, string>>().id ?? "");
  return <PoseCaptureReal patientId={id} mode="classify" />;
}

/** STEP 12 보행 분석: 환자 본인(기록·공개 결과 조회) */
export function PatientGaitRoute() {
  return <PoseCaptureReal mode="gait" />;
}

/** STEP 12 보행 분석: 담당 치료사(기록·분석 요청·검토·공개) */
export function TherapistGaitRoute() {
  const id = String(useParams<Record<string, string>>().id ?? "");
  return <PoseCaptureReal patientId={id} mode="gait" />;
}

/** 치료사: 경로의 환자 ID(클라이언트에서 읽어 실제 UUID 지원) */
export function TherapistPoseRoute() {
  const id = String(useParams<Record<string, string>>().id ?? "");
  return <PoseCaptureReal patientId={id} />;
}
