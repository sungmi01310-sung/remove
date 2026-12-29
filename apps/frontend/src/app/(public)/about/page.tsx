import type { Metadata } from "next";
import { ImageSlot } from "@/components/brand/image-slot";
import { privacyPrinciples } from "@/features/home/content";
import { ArrowLink, BlueSplit, CenterStatement, EditorialPageHero, NumberedSection, PillLink } from "@/features/public/editorial-ui";

export const metadata: Metadata = { title: "서비스 소개" };

const flow = [
  { title: "치료실 — 같은 조건으로 측정", body: "초기 자세와 관절 각도를 기록해 이후 모든 변화의 기준으로 삼습니다. 이후 측정은 같은 촬영 조건끼리만 비교합니다." },
  { title: "일상 — 집에서도 이어지는 기록", body: "치료사가 등록한 운동을 집에서 수행하면 수행 일정과 반복 기록이 남습니다. 카메라 분석은 동의 후에만 사용합니다." },
  { title: "다시 치료실 — 치료사가 흐름을 봅니다", body: "방문 사이의 수행 기록을 한 화면에서 비교하고, 피드백과 다음 계획을 치료사가 결정합니다." },
];

const scope = [
  {
    title: "현재 구현",
    body: "회원 인증·권한(Cookie 기반 세션, 역할별 접근), 환자 CRM·재활 프로그램·운동 일정·수행 기록, 비동기 AI 작업 파이프라인(접수·재시도·취소·상태 조회)과 파일 업로드 검증까지 실제 데이터베이스로 동작합니다.",
  },
  {
    title: "다음 단계",
    body: "카메라 자세 인식, 운동 반복 분석, 보행 분석, 음성 인식·치료 일지 초안, 근거 기반 정보 검색 엔진을 단계적으로 연결합니다. 연결 전 기능은 사용할 수 있다고 표시하지 않습니다.",
  },
  { title: "하지 않는 것", body: "질환 진단, 치료 효과 판정, 운동 처방 자동 생성, 실제 환자 데이터 수집. 이 프로젝트는 합성 데이터 기반 포트폴리오 시연용입니다." },
];

export default function AboutPage() {
  return (
    <>
      <EditorialPageHero
        word="ABOUT"
        eyebrow="About RE:MOVE"
        title={
          <>
            RE:는 회복과 재활,
            <br />
            MOVE는 움직임입니다.
          </>
        }
      >
        멀티모달 AI 기반 신체 움직임 분석 및 디지털 재활 통합 관리 플랫폼을 목표로 하는 포트폴리오 프로젝트입니다. 기관(B2B)이 도입하고 치료사와 환자(B2C)가 함께 쓰는 구조로 설계했습니다.
      </EditorialPageHero>

      <CenterStatement
        title={
          <>
            치료실에서 시작된 재활의 기록을
            <br />
            일상까지 연결합니다.
          </>
        }
        footer={
          <figure className="mx-auto max-w-xl">
            <ImageSlot asset="clinicSpace" sizes="(min-width: 768px) 36rem, 100vw" aspect="aspect-square" tone="dark" className="rounded-none" />
            <figcaption className="mt-5 text-[12.5px] font-semibold text-white/70">재활 운동의 대부분은 치료실 밖에서 이루어집니다.</figcaption>
          </figure>
        }
      >
        RE:MOVE는 치료실 밖의 시간을 측정 가능한 기록으로 바꿔, 치료사와 환자가 같은 데이터를 보며 대화할 수 있게 합니다.
      </CenterStatement>

      <NumberedSection
        label={
          <>
            Service
            <br />
            Flow
          </>
        }
        items={flow}
        side={<ImageSlot asset="homeExercise" sizes="240px" aspect="aspect-square" caption={false} className="rounded-none" />}
      />

      <NumberedSection label={<>Project<br />Scope</>} items={scope} dark />

      <BlueSplit
        panel={
          <>
            Privacy first.
            <br />
            AI drafts,
            <br />
            therapists decide.
          </>
        }
      >
        <p className="tabular text-[13px] font-semibold text-primary">(원칙)</p>
        <h2 className="mt-3 text-[clamp(1.4rem,2.4vw,1.9rem)] font-[800] leading-[1.25] tracking-[-0.03em] text-primary">기록은 필요한 사람에게만, 결정은 치료사가.</h2>
        <ul className="mt-8 flex flex-col divide-y divide-black/10 border-y border-black/10">
          {privacyPrinciples.map((p) => (
            <li key={p.title} className="py-4">
              <p className="text-[14.5px] font-bold">{p.title}</p>
              <p className="mt-1 text-[13px] leading-relaxed text-[#5a5a5a]">{p.body}</p>
            </li>
          ))}
        </ul>
        <div className="mt-8 flex flex-wrap items-center gap-6">
          <PillLink href="/login#demo">서비스 체험하기</PillLink>
          <ArrowLink href="/technology">AI 기술 보기</ArrowLink>
        </div>
      </BlueSplit>
    </>
  );
}
