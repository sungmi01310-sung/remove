# 19. 이미지 자산 (STEP 04)

## 1. 현재 상태

- **저장소에는 실사 사진이 한 장도 없다.** 기존 프로젝트에 사용 가능한 이미지가 없었고, 라이선스를 확인할 수 없는 외부 이미지는 내려받지 않았다. 존재하지 않는 외부 URL도 하드코딩하지 않았다.
- 사진 자리 9곳은 `ImageSlot` 컴포넌트가 **선 그림 일러스트**(`FigureIllustration`)로 대체 표시하며, 각 자리에 "일러스트 · 실사 이미지 준비 중" 캡션을 붙였다. 레이아웃 비율이 고정되어 있어 사진으로 바꿔도 레이아웃이 깨지지 않는다.
- 일러스트는 이 프로젝트에서 직접 만든 SVG(관절 랜드마크 좌표를 기하 계산해 그린 선 그림)다. 실제 인물·환자처럼 보이지 않고, AI 추론 결과도 아니다.
- 분석 화면의 스켈레톤은 모두 "시연용 스켈레톤 · 실제 인식 결과 아님"으로 표시한다.

## 2. 사용 중인 자산과 라이선스

| 자산 | 출처 | 라이선스 | 위치 |
|---|---|---|---|
| RE:MOVE 워드마크·LogoMark | 이 프로젝트 제작(CSS 텍스트 + SVG) | 프로젝트 소유 | `components/brand/logo.tsx` |
| 선 그림 일러스트 8종(arm-curl, knee-extension, shoulder-abduction, single-leg-stand, walk, posture-front, consultation, rehab-session) | 이 프로젝트 제작(SVG, `lib/pose.ts` 좌표) | 프로젝트 소유 | `components/brand/figure-illustration.tsx` |
| Pretendard Variable 폰트 | npm `pretendard` 1.3.9 (orioncactus/pretendard) | SIL Open Font License 1.1 | 빌드 시 `next/font/local`로 번들 (`app/fonts.ts`) |
| 아이콘 | npm `lucide-react` 1.94.0 | ISC | UI 전반 |
| favicon.ico | STEP 02 create-next-app 기본 파일(그대로 유지) | Next.js 템플릿 | `src/app/favicon.ico` — 브랜드 파비콘 교체 필요(§4) |

> Pretendard의 라틴 글리프는 Inter 기반이므로 영문 폰트를 따로 추가하지 않았다. 폰트 파일은 저장소에 복사하지 않고 설치된 패키지에서 빌드 시 번들한다. 배포물에 폰트가 포함되므로 OFL 고지를 이 문서와 README에 남긴다.

## 3. 추가 제작·확보가 필요한 이미지

`src/lib/image-assets.ts`의 키와 1:1로 대응한다. 권장 규격은 모두 **가로 1600px 이상, WebP 또는 AVIF(원본 JPEG 보관), 8MB 이하**다.

| 키 | 필요한 장면 | 비율(표시) | 사용 위치 | 저장 경로(예) |
|---|---|---|---|---|
| `heroRehab` | 물리치료사가 환자의 팔 들어 올리기 운동을 옆에서 보조하는 장면 | 4:3.4 | 홈 Hero(우측 큰 비주얼, 네이비 배경 위) | `public/images/hero/therapist-patient-session.webp` |
| `clinicSpace` | 자연광이 드는 현대적인 물리치료실 | 4:5 | 홈 서비스 소개(큰 사진) | `public/images/rehabilitation/clinic-space.webp` |
| `homeExercise` | 거실에서 휴대폰을 세워 두고 무릎 펴기 운동을 하는 사람 | 3:4 | 홈 서비스 소개(작은 사진) | `public/images/rehabilitation/home-exercise.webp` |
| `postureCapture` | 전신이 보이도록 카메라 앞에 선 사람 + 측정 기준선 | 16:10 | 홈·기술: Computer Vision | `public/images/posture/full-body-capture.webp` |
| `motionTracking` | 팔꿈치 굽힘 운동 측면 장면 | 4:3 | 홈·기술: Motion Intelligence | `public/images/technology/motion-tracking.webp` |
| `gaitCapture` | 실내 복도를 걷는 사람 측면 | 16:11 | 홈·기술: Gait Analysis | `public/images/gait/side-walk.webp` |
| `consultation` | 치료사와 환자가 마주 앉아 상담하는 장면 | 4:3 | 홈·기술: Speech Intelligence | `public/images/consultation/therapist-consult.webp` |
| `therapistWork` | 치료사가 노트북으로 환자 기록을 검토하는 장면 | 16:11 | 홈·기술: Knowledge, 치료사 솔루션 | `public/images/therapist/dashboard-use.webp` |
| `authVisual` | 재활 운동 중인 사람의 실루엣(얼굴 비식별 권장) | 4:3.6 | 로그인·회원가입 좌측 | `public/images/brand/auth-visual.webp` |

추가로 필요하지만 이번 단계에서 만들지 않은 자산

| 자산 | 용도 |
|---|---|
| 브랜드 favicon / apple-touch-icon / OG 이미지(1200×630) | `LogoMark`와 같은 디자인으로 제작해 `app/icon.svg`, `app/opengraph-image.png`로 교체 |
| 실제 앱 화면 캡처 | 홈 "분석 화면" 섹션은 현재 실제 컴포넌트로 렌더링한 시연 화면. 실제 모델 연결 후 캡처로 교체 가능 |

## 4. 이미지 추가 절차

1. 사용 권리를 확인한다: 직접 촬영(모델 동의서 보관), 라이선스가 명확한 스톡(상업적 사용·수정 허용), 또는 개발자가 제공한 이미지.
2. 실제 환자의 얼굴·의료 정보가 드러나는 사진, 실제 환자처럼 보이는 AI 생성 이미지, 존재하지 않는 기관 로고·인증 마크가 보이는 사진은 쓰지 않는다.
3. 파일을 `public/images/<폴더>/`에 넣는다(EXIF 위치 정보 제거).
4. `src/lib/image-assets.ts`에서 해당 키의 `src`, `width`, `height`, `license`, `credit`을 채운다. `ImageSlot`이 자동으로 `next/image`(`fill` + `sizes`, 고정 비율)로 바꿔 렌더링한다.
5. 이 문서 §2 표에 출처·라이선스를 기록한다.
