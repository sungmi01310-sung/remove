"use client";

import type { ConsentType, ConsentView } from "@remove/shared-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";

/**
 * STEP 08 기능별 동의(분리).
 * (A) 카메라 실시간 사용 (B) AI 처리(브라우저 내 자세 추론) (C) 좌표 데이터 저장 (D) 원본 영상 저장.
 * - A·B가 있어야 카메라·추론을 시작할 수 있고, C가 있어야 서버 기록을 시작할 수 있다.
 * - D(원본 영상 저장)는 이 기능에서 사용하지 않으므로 기본 꺼짐·선택 불가. 카메라 영상은 서버로 전송되지 않는다.
 * - 프로토타입 동의 문구이며 실제 의료기관의 법적 요건 충족을 의미하지 않는다.
 */
export const POSE_CONSENT_ITEMS: Array<{ key: string; type: ConsentType; title: string; description: string }> = [
  { key: "A", type: "CAMERA", title: "카메라 실시간 사용", description: "자세 인식을 위해 이 기기의 카메라 영상을 화면에서만 사용합니다. 영상은 서버로 보내지 않습니다." },
  { key: "B", type: "AI_PROCESSING", title: "AI 처리", description: "브라우저 안의 MediaPipe 모델이 영상에서 33개 관절 좌표를 계산합니다." },
  { key: "C", type: "LANDMARK_DATA_STORAGE", title: "좌표 데이터 저장", description: "기록을 시작하면 관절 좌표(숫자)만 서버에 저장합니다. 동의하지 않으면 화면 미리보기만 가능합니다." },
];

/** STEP 13 실시간 분석 동의(운동 동작 분석 화면에서만 표시). E 없이 F만으로는 아무것도 전송되지 않는다 */
export const LIVE_CONSENT_ITEMS: Array<{ key: string; type: ConsentType; title: string; description: string }> = [
  { key: "E", type: "LIVE_REMOTE_ANALYSIS", title: "실시간 원격 분석", description: "기록 중 관절 좌표(숫자)를 서버로 보내 관절 각도·반복을 실시간으로 잠정 계산합니다. 영상은 보내지 않으며, 동의하지 않으면 브라우저 미리보기만 동작합니다." },
  { key: "F", type: "LIVE_THERAPIST_MONITORING", title: "담당 치료사 실시간 확인", description: "담당 치료사가 실시간 잠정 결과(각도·반복·측정 품질)를 볼 수 있습니다. 원본 좌표·영상은 보이지 않습니다. 응급 감시·의료 감독 서비스가 아닙니다." },
];

export type ConsentStatusMap = Partial<Record<ConsentType, boolean>>;

export function consentMap(list: ConsentView[] | undefined): ConsentStatusMap {
  const out: ConsentStatusMap = {};
  for (const c of list ?? []) out[c.consentType] = c.status === "GRANTED";
  return out;
}

export function PoseConsentPanel({
  status,
  editable,
  busy,
  onGrant,
  onRevoke,
  liveItems = false,
}: {
  /** STEP 13: 실시간 분석 동의(E·F) 표시 */
  liveItems?: boolean;
  status: ConsentStatusMap;
  /** 환자 본인만 변경 가능(치료사는 환자 동의 상태 확인만) */
  editable: boolean;
  busy?: boolean;
  onGrant?: (t: ConsentType) => void;
  onRevoke?: (t: ConsentType) => void;
}) {
  return (
    <Panel
      title="동의 항목"
      description={editable ? "항목별로 따로 동의하거나 철회할 수 있습니다. 철회하면 진행 중인 처리·기록이 즉시 중단됩니다." : "환자 본인이 동의한 항목입니다. 치료사는 동의를 대신할 수 없습니다."}
    >
      <ul className="flex flex-col divide-y divide-line" data-testid="pose-consents">
        {(liveItems ? [...POSE_CONSENT_ITEMS, ...LIVE_CONSENT_ITEMS] : POSE_CONSENT_ITEMS).map((item) => {
          const granted = status[item.type] === true;
          return (
            <li key={item.type} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`consent-${item.type}`} data-granted={granted}>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-semibold text-ink">
                  ({item.key}) {item.title} <Badge tone={granted ? "success" : "neutral"}>{granted ? "동의함" : "동의 안 함"}</Badge>
                </p>
                <p className="mt-1 text-[13px] text-ink-2">{item.description}</p>
              </div>
              {editable ? (
                granted ? (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => onRevoke?.(item.type)}>
                    철회
                  </Button>
                ) : (
                  <Button size="sm" disabled={busy} onClick={() => onGrant?.(item.type)}>
                    동의
                  </Button>
                )
              ) : null}
            </li>
          );
        })}
        <li className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid="consent-RAW_VIDEO" data-granted={false}>
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold text-ink-2">
              (D) 원본 영상 저장 <Badge tone="neutral">사용 안 함</Badge>
            </p>
            <p className="mt-1 text-[13px] text-ink-3">이 기능은 원본 영상을 저장하거나 서버로 전송하지 않습니다. 기본값은 꺼짐이며 선택할 수 없습니다.</p>
          </div>
        </li>
      </ul>
    </Panel>
  );
}
