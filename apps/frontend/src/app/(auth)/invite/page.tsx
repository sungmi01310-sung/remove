import type { Metadata } from "next";
import { InviteAccept } from "@/features/auth/invite-accept";

export const metadata: Metadata = { title: "치료사 초대 수락" };

export default function InvitePage() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-page font-bold text-navy">치료사 초대 수락</h1>
        <p className="mt-2 text-[15px] text-ink-2">기관 관리자가 보낸 일회성 초대입니다. 수락하면 해당 기관의 치료사로 등록됩니다.</p>
      </div>
      <InviteAccept />
    </div>
  );
}
