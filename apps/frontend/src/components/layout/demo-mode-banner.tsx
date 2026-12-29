import { FlaskConical } from "lucide-react";
import Link from "next/link";

/** 데모 화면 최상단 고정 안내. 실제 인증이 아님을 모든 페이지에서 알린다. */
export function DemoModeBanner() {
  return (
    <div className="bg-[#fff7e0] text-[#5c3b00]">
      <p className="container-wide flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]">
        <FlaskConical aria-hidden className="size-4 shrink-0" />
        <strong className="font-bold">시연 모드</strong>
        <span>가상 데이터만 표시되며 입력 내용은 저장되지 않습니다. 데모 계정으로 로그인하면 실제 기능(인증·환자 관리·재활 기록)을 사용할 수 있습니다.</span>
        <Link href="/login" className="ml-auto font-semibold underline underline-offset-2">
          로그인 화면
        </Link>
      </p>
    </div>
  );
}
