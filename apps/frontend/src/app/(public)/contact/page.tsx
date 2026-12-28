import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/button";
import { PageIntro } from "@/features/home/page-intro";

export const metadata: Metadata = { title: "이용 안내" };

const steps = [
  "상단의 체험하기를 누르면 로그인 화면의 데모 체험 영역으로 이동합니다.",
  "환자 데모 또는 치료사 데모를 선택합니다. 가입·비밀번호가 필요 없습니다.",
  "모든 화면은 가상 데이터로 동작하며 입력 내용은 저장되지 않습니다(새로고침 시 초기화).",
  "카메라·마이크는 이 단계에서 사용하지 않습니다. 분석 화면의 스켈레톤은 시연용입니다.",
];

export default function ContactPage() {
  return (
    <>
      <PageIntro eyebrow="GUIDE" title="이용 안내">
        RE:MOVE는 실제 운영 중인 서비스가 아닌 포트폴리오 시연 프로젝트입니다. 상담·도입 문의 창구나 사업자 정보는 제공하지 않습니다.
      </PageIntro>
      <div className="bg-surface py-20">
        <div className="container-page grid gap-16 lg:grid-cols-2">
          <section aria-labelledby="demo-guide">
            <h2 id="demo-guide" className="text-section font-bold text-navy">데모 체험 방법</h2>
            <ol className="mt-6 flex flex-col gap-4">
              {steps.map((s, i) => (
                <li key={s} className="grid grid-cols-[36px_minmax(0,1fr)] gap-3 text-[15.5px] leading-relaxed text-ink">
                  <span className="tabular inline-flex size-8 items-center justify-center rounded-sm bg-navy text-sm font-bold text-white">{i + 1}</span>
                  {s}
                </li>
              ))}
            </ol>
            <ButtonLink href="/login#demo" className="mt-8">데모 체험하기</ButtonLink>
          </section>
          <section id="privacy" aria-labelledby="privacy-guide" className="scroll-mt-24">
            <h2 id="privacy-guide" className="text-section font-bold text-navy">개인정보 처리 안내</h2>
            <div className="mt-6 flex flex-col gap-4 text-[15.5px] leading-relaxed text-ink-2">
              <p>현재 시연 화면은 개인정보를 수집하지 않습니다. 로그인·회원가입 화면의 입력값은 브라우저에서 형식만 검사하며 서버로 전송되지 않습니다.</p>
              <p>향후 실제 기능이 연결되면 실명·주민등록번호·주소·연락처는 수집하지 않고, 가명과 환자 코드만 사용하는 구조로 설계되어 있습니다(설계 문서 docs/08, docs/16).</p>
              <p>카메라·마이크 데이터는 기능별 동의 후에만 사용하며, 동의 철회와 삭제 요청 절차를 설정 화면에서 제공할 예정입니다.</p>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
