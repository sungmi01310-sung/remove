"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { PendingBadge } from "@/components/ui/integration-pending";
import { Panel } from "@/components/ui/panel";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/stores/toast-store";

/** 설정 화면 (시연): 스위치는 화면 상태만 바꾼다. 동의 철회·삭제 요청은 STEP 05~06 서버 연동 후 동작한다. */
export function SettingsPanel({ role }: { role: "patient" | "therapist" }) {
  const [largeText, setLargeText] = useState(false);
  const [reminder, setReminder] = useState(true);
  const [reviewAlert, setReviewAlert] = useState(true);
  const consents = [
    { k: "카메라 (CAMERA)", granted: true, required: "자세·운동 분석 시 필요" },
    { k: "녹음 (AUDIO_RECORDING)", granted: true, required: "상담 녹음 시 필요" },
    { k: "외부 LLM 처리 (EXTERNAL_LLM_PROCESSING)", granted: false, required: "선택" },
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="화면 및 알림">
        <div className="divide-y divide-line">
          {role === "patient" ? <Switch label="큰 글씨" description="본문 글자 크기를 키웁니다 (STEP 05에서 계정에 저장)" checked={largeText} onCheckedChange={setLargeText} /> : null}
          {role === "patient" ? <Switch label="운동 알림" description="계획된 운동 시간에 알림" checked={reminder} onCheckedChange={setReminder} /> : <Switch label="검토 대기 알림" description="AI 초안이 생성되면 알림" checked={reviewAlert} onCheckedChange={setReviewAlert} />}
        </div>
        <p className="mt-3 text-[12.5px] text-ink-3">시연 모드: 변경 내용은 저장되지 않습니다.</p>
      </Panel>
      {role === "patient" ? (
        <Panel title="동의 관리" action={<PendingBadge step="STEP 05" />}>
          <ul className="divide-y divide-line">
            {consents.map((c) => (
              <li key={c.k} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="text-[15px] font-medium text-ink">{c.k}</p>
                  <p className="text-[13px] text-ink-2">{c.required}</p>
                </div>
                <div className="flex items-center gap-2">
                  {c.granted ? <Badge tone="success" icon={<span aria-hidden>✓</span>}>동의</Badge> : <Badge>미동의</Badge>}
                  <button type="button" className="min-h-9 rounded-md px-2 text-sm font-semibold text-primary hover:bg-primary-50" onClick={() => toast.info("동의 변경은 아직 연결되지 않았습니다", "실제 철회는 서버 기록이 필요하므로 STEP 05 이후 제공합니다.")}>
                    {c.granted ? "철회" : "동의하기"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : (
        <Panel title="계정 · 보안" action={<PendingBadge step="STEP 05" />}>
          <p className="text-sm leading-relaxed text-ink-2">비밀번호 변경, 로그인 기록, 세션 관리는 실제 인증(JWT)이 연결된 뒤 제공됩니다.</p>
        </Panel>
      )}
      {role === "patient" ? (
        <Panel title="데이터 삭제 요청" action={<PendingBadge step="STEP 06" />} className="lg:col-span-2">
          <p className="text-sm leading-relaxed text-ink-2">삭제 요청 시 30일 유예 후 측정·운동 기록이 삭제되도록 설계되어 있습니다(유예 중 취소 가능). 서버 연동 전에는 요청을 받을 수 없습니다.</p>
        </Panel>
      ) : null}
    </div>
  );
}
