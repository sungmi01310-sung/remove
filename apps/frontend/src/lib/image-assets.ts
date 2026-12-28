/**
 * 사진 자산 목록 (docs/19-image-assets.md와 동기화).
 * src가 null이면 아직 적법한 이미지가 확보되지 않은 것 → ImageSlot이 선 그림 일러스트로 대체한다.
 * 이미지를 추가할 때: public/images/<폴더>/에 파일을 넣고 src·width·height·license·credit을 채운다.
 * 외부 URL을 하드코딩하지 않는다.
 */
import type { IllustrationScene } from "@/components/brand/figure-illustration";

export interface ImageAsset {
  key: string;
  /** /images/... (public 기준). 없으면 null */
  src: string | null;
  width: number;
  height: number;
  alt: string;
  /** 사진 대신 표시할 일러스트 */
  fallback: IllustrationScene;
  usage: string;
  license: string | null;
  credit: string | null;
}

const slot = (key: string, alt: string, fallback: IllustrationScene, usage: string): ImageAsset => ({
  key, src: null, width: 1600, height: 1067, alt, fallback, usage, license: null, credit: null,
});

export const imageAssets = {
  heroRehab: slot("hero/therapist-patient-session", "물리치료사가 환자의 팔 들어 올리기 운동을 옆에서 보조하는 장면", "rehab-session", "홈 Hero"),
  clinicSpace: slot("rehabilitation/clinic-space", "자연광이 드는 현대적인 물리치료실", "shoulder-abduction", "홈 서비스 소개"),
  homeExercise: slot("rehabilitation/home-exercise", "거실에서 휴대폰 카메라를 세워 두고 무릎 펴기 운동을 하는 사람", "knee-extension", "홈 서비스 소개 · 환자 솔루션"),
  postureCapture: slot("posture/full-body-capture", "전신이 보이도록 카메라 앞에 선 사람과 기준선", "posture-front", "AI 기술 01"),
  motionTracking: slot("technology/motion-tracking", "팔꿈치 굽힘 운동을 하는 사람의 측면 모습", "arm-curl", "AI 기술 02"),
  gaitCapture: slot("gait/side-walk", "실내 복도를 걷는 사람의 측면 모습", "walk", "AI 기술 03"),
  consultation: slot("consultation/therapist-consult", "치료사와 환자가 마주 앉아 상담하는 장면", "consultation", "AI 기술 04"),
  therapistWork: slot("therapist/dashboard-use", "치료사가 노트북으로 환자 기록을 검토하는 장면", "posture-front", "치료사 솔루션"),
  authVisual: slot("brand/auth-visual", "재활 운동 중인 사람의 실루엣", "shoulder-abduction", "로그인·회원가입 좌측"),
} satisfies Record<string, ImageAsset>;

export type ImageAssetKey = keyof typeof imageAssets;
