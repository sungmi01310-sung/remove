import {
  Activity,
  BarChart3,
  Bell,
  BookOpenText,
  Building2,
  CalendarDays,
  Dumbbell,
  Network,
  UserRoundCog,
  ClipboardList,
  Cpu,
  FileText,
  Footprints,
  History,
  Home,
  LayoutDashboard,
  ListChecks,
  MessagesSquare,
  NotebookPen,
  PersonStanding,
  ScanLine,
  ScrollText,
  Search,
  Server,
  Settings,
  Users,
  TrendingUp,
  Workflow,
  type LucideIcon,
} from "lucide-react";

export type AppRole = "patient" | "therapist" | "admin";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** 하위 경로까지 활성 처리할지 (홈은 false) */
  matchPrefix?: boolean;
  /** 모바일 하단 내비게이션 노출(환자) */
  mobile?: boolean;
  /** 짧은 라벨(하단 내비게이션용) */
  short?: string;
}

export interface NavGroup {
  label?: string;
  items: NavItem[];
}

export const navConfig: Record<AppRole, NavGroup[]> = {
  patient: [
    {
      items: [
        { href: "/patient", label: "홈", icon: Home, mobile: true, short: "홈" },
        { href: "/patient/exercises", label: "나의 재활 운동", icon: ListChecks, matchPrefix: true, mobile: true, short: "운동" },
        { href: "/patient/rehab-plans", label: "내 재활 프로그램", icon: ClipboardList, matchPrefix: true },
        { href: "/patient/progress", label: "재활 활동 기록", icon: BarChart3, matchPrefix: true },
        { href: "/patient/assessments/new", label: "AI 자세 분석", icon: ScanLine, matchPrefix: true, mobile: true, short: "자세 측정" },
        { href: "/patient/gait", label: "AI 보행 분석", icon: Footprints, matchPrefix: true },
        { href: "/patient/analysis/pose", label: "실시간 자세 인식", icon: PersonStanding, matchPrefix: true },
        { href: "/patient/analysis/exercise", label: "운동 동작 분석", icon: Activity, matchPrefix: true },
        { href: "/patient/analysis/exercise-recognition", label: "AI 운동 인식", icon: Cpu, matchPrefix: true },
        { href: "/patient/schedule", label: "재활 일정", icon: CalendarDays, matchPrefix: true },
        { href: "/patient/history", label: "수행 기록", icon: History, matchPrefix: true, mobile: true, short: "기록" },
        { href: "/patient/analytics", label: "내 기록 통계", icon: TrendingUp, matchPrefix: true },
        { href: "/patient/reports", label: "분석 리포트", icon: FileText, matchPrefix: true },
        { href: "/patient/assistant", label: "AI 정보 검색", icon: Search, matchPrefix: true },
      ],
    },
    {
      label: "계정",
      items: [
        { href: "/patient/notifications", label: "알림", icon: Bell, matchPrefix: true },
        { href: "/patient/settings", label: "설정", icon: Settings, matchPrefix: true },
      ],
    },
  ],
  therapist: [
    {
      label: "업무",
      items: [
        { href: "/therapist", label: "대시보드", icon: LayoutDashboard },
        { href: "/therapist/patients", label: "환자 관리", icon: Users, matchPrefix: true },
        { href: "/therapist/assessments", label: "초기 측정", icon: ScanLine, matchPrefix: true },
        { href: "/therapist/plans", label: "재활 계획", icon: ClipboardList, matchPrefix: true },
        { href: "/therapist/exercises", label: "운동 라이브러리", icon: Dumbbell, matchPrefix: true },
        { href: "/therapist/exercise-records", label: "운동 수행 현황", icon: Activity, matchPrefix: true },
        { href: "/therapist/gait", label: "보행 분석", icon: Footprints, matchPrefix: true },
      ],
    },
    {
      label: "기록",
      items: [
        { href: "/therapist/consultations", label: "상담 관리", icon: MessagesSquare, matchPrefix: true },
        { href: "/therapist/notes", label: "AI 치료 일지", icon: NotebookPen, matchPrefix: true },
        { href: "/therapist/analytics", label: "기록 통계", icon: TrendingUp, matchPrefix: true },
        { href: "/therapist/reports", label: "분석 리포트", icon: BarChart3, matchPrefix: true },
        { href: "/therapist/copilot", label: "AI Copilot", icon: Workflow, matchPrefix: true },
        { href: "/therapist/knowledge", label: "AI 지식 검색", icon: Search },
        { href: "/therapist/knowledge/documents", label: "지식 문서 관리", icon: BookOpenText, matchPrefix: true },
        { href: "/therapist/ai-jobs", label: "AI 작업 상태", icon: Cpu, matchPrefix: true },
      ],
    },
    {
      label: "기타",
      items: [
        { href: "/therapist/schedule", label: "일정 관리", icon: CalendarDays, matchPrefix: true },
        { href: "/therapist/settings", label: "설정", icon: Settings, matchPrefix: true },
      ],
    },
  ],
  admin: [
    {
      label: "운영",
      items: [
        { href: "/admin", label: "운영 요약", icon: LayoutDashboard },
        { href: "/admin/organizations", label: "기관 관리", icon: Building2, matchPrefix: true },
        { href: "/admin/users", label: "사용자 관리", icon: Users, matchPrefix: true },
        { href: "/admin/patients", label: "환자 운영", icon: UserRoundCog, matchPrefix: true },
        { href: "/admin/assignments", label: "담당 배정 현황", icon: Network, matchPrefix: true },
      ],
    },
    {
      label: "AI · 시스템",
      items: [
        { href: "/admin/ai-jobs", label: "AI 작업 모니터링", icon: Cpu, matchPrefix: true },
        { href: "/admin/analytics", label: "AI 운영 통계", icon: TrendingUp, matchPrefix: true },
        { href: "/admin/reports", label: "리포트 운영", icon: FileText, matchPrefix: true },
        { href: "/admin/knowledge", label: "지식 검색 운영", icon: BookOpenText, matchPrefix: true },
        { href: "/admin/copilot", label: "Copilot 운영", icon: Workflow, matchPrefix: true },
        { href: "/admin/models", label: "모델 버전 관리", icon: PersonStanding, matchPrefix: true },
        { href: "/admin/system", label: "시스템 상태", icon: Server, matchPrefix: true },
        { href: "/admin/audit-logs", label: "감사 로그", icon: ScrollText, matchPrefix: true },
      ],
    },
    { label: "계정", items: [{ href: "/admin/settings", label: "내 계정 설정", icon: Settings, matchPrefix: true }] },
  ],
};

export const roleMeta: Record<AppRole, { label: string; home: string; userName: string; userSub: string }> = {
  patient: { label: "환자", home: "/patient", userName: "가상 환자 01", userSub: "DEMO-P-001" },
  therapist: { label: "치료사", home: "/therapist", userName: "데모 치료사 A1", userSub: "근골격계 재활 · DEMO-TH-001" },
  admin: { label: "관리자", home: "/admin", userName: "데모 관리자", userSub: "[DEMO] 시연 재활센터 A" },
};

export function isActive(pathname: string, item: NavItem): boolean {
  if (!item.matchPrefix) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}
