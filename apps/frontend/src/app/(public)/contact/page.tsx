import type { Metadata } from "next";
import { BlueSplit, EditorialPageHero, NumberedSection, PillLink } from "@/features/public/editorial-ui";

export const metadata: Metadata = { title: "이용 안내" };

const steps = [
  { title: "체험하기를 누릅니다", body: "상단의 체험하기를 누르면 로그인 화면의 데모 영역으로 이동합니다." },
  {
    title: "시연 모드 또는 데모 계정 로그인",
    body: "시연 모드는 가입 없이 가상 화면만 보여 주며 입력 내용이 저장되지 않습니다. 데모 계정으로 로그인하면 실제 데이터베이스에 저장되는 기능(환자 관리·재활 프로그램·운동 기록·AI 작업 상태)을 사용할 수 있습니다.",
  },
  { title: "모든 데이터는 합성 데이터", body: "데모 기관·환자·기록은 모두 가상입니다. 실제 이메일·전화번호·환자 정보를 입력하지 마세요." },
  { title: "카메라·마이크는 사용하지 않습니다", body: "자세·운동 분석 화면의 스켈레톤은 시연용입니다. 실제 카메라 분석은 해당 기능이 구현되는 단계에서, 기능별 동의 후에만 동작합니다." },
];

const privacy = [
  { title: "수집하지 않는 정보", body: "실명·주민등록번호·주소·연락처는 수집하지 않고, 가명과 환자 코드만 사용하는 구조로 설계했습니다(docs/08, docs/16)." },
  { title: "인증 정보 보호", body: "비밀번호는 해시로만 저장하고, 로그인 상태는 HttpOnly Cookie로 유지합니다. 인증 토큰을 브라우저 저장소에 보관하지 않습니다." },
  { title: "파일과 동의", body: "파일은 비공개 저장소에 보관되며 권한 확인 후 서버를 통해서만 내려받을 수 있습니다. 카메라·마이크 데이터는 기능별 동의 후에만 사용합니다." },
];

export default function ContactPage() {
  return (
    <>
      <EditorialPageHero word="GUIDE" eyebrow="Guide" title="이용 안내">
        RE:MOVE는 실제 운영 중인 서비스가 아닌 포트폴리오 시연 프로젝트입니다. 상담·도입 문의 창구나 사업자 정보는 제공하지 않습니다.
      </EditorialPageHero>
      <NumberedSection label={<>Demo<br />Guide</>} items={steps} dark />
      <div id="privacy" className="scroll-mt-24">
        <NumberedSection label={<>Privacy<br />Notice</>} items={privacy} />
      </div>
      <BlueSplit panel={<>Try the demo.<br />No sign-up<br />required.</>}>
        <h2 className="text-[clamp(1.4rem,2.4vw,1.9rem)] font-[800] leading-[1.25] tracking-[-0.03em] text-primary">지금 데모로 둘러보세요.</h2>
        <p className="mt-5 max-w-lg text-[14px] leading-relaxed text-[#4a4a4a]">환자·치료사·관리자 화면을 역할별로 체험할 수 있습니다.</p>
        <PillLink href="/login#demo" className="mt-8">
          데모 체험하기
        </PillLink>
      </BlueSplit>
    </>
  );
}
