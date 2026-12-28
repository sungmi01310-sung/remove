import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { ButtonLink } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main id="main" className="flex flex-1 flex-col items-center justify-center gap-5 px-6 py-24 text-center">
      <Link href="/"><Logo size="lg" /></Link>
      <h1 className="text-page font-bold text-navy">페이지를 찾을 수 없습니다</h1>
      <p className="max-w-md text-ink-2">주소가 바뀌었거나 시연 데이터에 없는 항목입니다.</p>
      <ButtonLink href="/">서비스 홈으로</ButtonLink>
    </main>
  );
}
