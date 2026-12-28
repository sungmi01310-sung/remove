import type { ImageAssetKey } from "@/lib/image-assets";

/** 홈·기술 페이지 공용 콘텐츠. 구현 상태는 docs/18과 같은 기준을 사용한다. */
export type FeatureStatus = "DESIGNED" | "DEMO_READY" | "IMPLEMENTED" | "INTEGRATION_PENDING" | "VERIFIED";

export interface TechnologyItem {
  id: string;
  no: string;
  en: string;
  title: string;
  summary: string;
  details: string[];
  asset: ImageAssetKey;
  href: string;
  status: FeatureStatus;
  plannedStep: string;
  stack: string;
}

export const technologies: TechnologyItem[] = [
  {
    id: "computer-vision", no: "01", en: "Computer Vision", title: "AI 체형 및 자세 분석",
    summary: "정면·측면·후면 촬영에서 관절 위치를 찾아 어깨·골반 기울기, 관절 각도, 좌우 위치 차이를 수치로 기록합니다.",
    details: ["33개 관절 랜드마크 기반 기하 계산", "유효 프레임 비율로 측정 품질 표시", "이전 측정과 같은 조건에서 수치 비교"],
    asset: "postureCapture", href: "/technology#computer-vision", status: "DEMO_READY", plannedStep: "STEP 08", stack: "MediaPipe Pose (브라우저) · FastAPI 지표 계산",
  },
  {
    id: "motion-intelligence", no: "02", en: "Motion Intelligence", title: "실시간 움직임 추적 및 운동 분석",
    summary: "치료사가 지정한 운동을 집에서 수행하면 관절 각도 변화로 반복 횟수와 움직임 범위를 기록합니다.",
    details: ["치료사가 입력한 시작·목표 각도 기준 횟수 계산", "반복별 각도 범위와 데이터 품질 저장", "세트·휴식 타이머"],
    asset: "motionTracking", href: "/technology#motion-intelligence", status: "DEMO_READY", plannedStep: "STEP 09~11", stack: "MediaPipe · 반복 계산 알고리즘 · PyTorch 분류(예정)",
  },
  {
    id: "gait-analysis", no: "03", en: "Gait Analysis", title: "영상 기반 보행 패턴 분석",
    summary: "측면 보행 영상에서 걸음 이벤트와 보행 주기, 좌우 무릎 각도 변화를 추정해 이전 촬영과 비교합니다.",
    details: ["걸음 수·보행 주기 추정", "좌우 주기 차이 비교", "2D 영상의 한계를 결과와 함께 표시"],
    asset: "gaitCapture", href: "/technology#gait-analysis", status: "DEMO_READY", plannedStep: "STEP 12", stack: "서버 영상 분석 · 시계열 처리",
  },
  {
    id: "speech-intelligence", no: "04", en: "Speech Intelligence", title: "음성 기반 상담 기록 자동화",
    summary: "동의를 받은 상담 음성을 원문으로 변환하고, 원문 근거가 연결된 SOAP 치료 일지 초안을 만듭니다.",
    details: ["타임스탬프가 있는 원문", "모든 초안 문장에 원문 근거 연결", "치료사 검토·승인 후 기록 확정"],
    asset: "consultation", href: "/technology#speech-intelligence", status: "DEMO_READY", plannedStep: "STEP 14~15", stack: "Whisper STT · LLM 구조화 출력",
  },
  {
    id: "knowledge-intelligence", no: "05", en: "Knowledge Intelligence", title: "근거 기반 재활 정보 검색",
    summary: "치료사가 승인한 자료 안에서만 답하고, 답변마다 문서 제목·버전·페이지를 함께 보여 줍니다.",
    details: ["승인 문서 기반 검색(RAG)", "근거가 없으면 답하지 않음", "진단·처방 요청 제한"],
    asset: "therapistWork", href: "/technology#knowledge-intelligence", status: "DEMO_READY", plannedStep: "STEP 16~17", stack: "임베딩 · Qdrant · LangGraph",
  },
];

export const processSteps = [
  { no: 1, actor: "치료사", title: "초기 신체 움직임 측정", body: "치료실에서 자세·관절 각도를 같은 조건으로 측정해 기준 기록을 남깁니다." },
  { no: 2, actor: "치료사", title: "운동 계획 등록", body: "운동 항목, 목표 횟수·세트, 기준 각도를 치료사가 직접 입력합니다." },
  { no: 3, actor: "환자", title: "홈 재활 운동 수행", body: "환자는 휴대폰이나 노트북 카메라 앞에서 계획된 운동을 진행합니다." },
  { no: 4, actor: "AI", title: "움직임 분석 및 기록", body: "관절 각도로 횟수와 움직임 범위를 계산하고 데이터 품질과 함께 저장합니다." },
  { no: 5, actor: "치료사", title: "결과 검토", body: "치료사가 기록을 비교·검토하고 피드백과 다음 계획을 결정합니다." },
] as const;

export const privacyPrinciples = [
  { title: "카메라·마이크는 동의 후에만", body: "촬영과 녹음은 기능별 동의를 받은 뒤 사용자가 직접 시작할 때만 켜집니다. 동의는 설정에서 언제든 철회할 수 있습니다." },
  { title: "영상·음성 데이터 최소 보관", body: "자세·운동 분석은 기기에서 관절 좌표만 추출하는 구조를 목표로 하며, 원본 영상 보관은 별도 동의가 있을 때로 제한합니다." },
  { title: "AI는 초안, 결정은 치료사", body: "AI가 만든 치료 일지와 리포트는 '검토 전 초안'으로 표시되고, 치료사가 승인한 기록만 확정됩니다. 진단·처방은 하지 않습니다." },
  { title: "기록 접근 범위 관리", body: "환자 기록은 담당 치료사에게만 열리고, 관리자 화면에는 임상 내용이 표시되지 않습니다. 접근 시도는 감사 로그로 남습니다." },
] as const;
