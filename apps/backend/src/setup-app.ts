import type { INestApplication, LoggerService } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { AUTH_COOKIE, CSRF_HEADER, IDEMPOTENCY_KEY_HEADER, REQUEST_ID_HEADER } from '@remove/shared-types';
import { createAccessLogMiddleware } from './common/middleware/access-log.middleware.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { createValidationPipe } from './common/validation.js';
import { LiveIoAdapter } from './live-analysis/live-io.adapter.js';
import { AppConfigService } from './config/app-config.service.js';
import { createHttpMetricsMiddleware } from './metrics/http-metrics.middleware.js';
import { MetricsService } from './metrics/metrics.service.js';

export const API_PREFIX = 'api/v1';

/** main.ts 와 e2e 테스트가 동일한 앱 구성을 사용하도록 분리한다. */
export function setupApp(app: INestApplication, logger: LoggerService) {
  const config = app.get(AppConfigService);

  // 리버스 프록시 신뢰 범위: TRUST_PROXY 홉 수만큼만 X-Forwarded-For를 신뢰(0 = 무시). req.ip가 요청 제한 키가 된다.
  (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set('trust proxy', config.trustProxy);

  // 보안 헤더. Swagger UI(인라인 스크립트)는 CSP 예외, API JSON 응답은 기본 CSP 적용
  const strict = helmet();
  const docs = helmet({ contentSecurityPolicy: false });
  app.use((req: Request, res: Response, next: NextFunction) => (req.path.startsWith('/api/docs') ? docs : strict)(req, res, next));
  // STEP 08 좌표 배치는 기본 JSON 한도(100kb)보다 크다 — 이 경로만 POSE_MAX_BATCH_BYTES까지 허용(다른 API 한도는 그대로)
  // (Nest는 이름이 jsonParser인 미들웨어가 있으면 기본 파서를 건너뛰므로 다른 이름의 함수로 감싼다)
  const poseJson = express.json({ limit: config.poseMaxBatchBytes });
  app.use(`/${API_PREFIX}/pose-sessions`, function poseBatchJsonParser(req: Request, res: Response, next: NextFunction) {
    poseJson(req, res, next);
  });
  // STEP 17 AI 서버가 보내는 중간 산출물·초안(최대 512kb). 전용 Token Guard가 인증한다
  const agentJson = express.json({ limit: '512kb' });
  app.use(`/${API_PREFIX}/internal/agent`, function agentGatewayJsonParser(req: Request, res: Response, next: NextFunction) {
    agentJson(req, res, next);
  });
  app.use(cookieParser());
  app.use(requestIdMiddleware);
  app.use(createAccessLogMiddleware(logger));
  app.use(createHttpMetricsMiddleware(app.get(MetricsService)));
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(createValidationPipe());

  app.enableCors({
    origin: config.corsOrigins, // 명시된 Origin만 허용(와일드카드 금지)
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    // Cookie 인증만 사용하므로 Authorization 헤더는 허용하지 않는다
    allowedHeaders: ['Content-Type', CSRF_HEADER, REQUEST_ID_HEADER, IDEMPOTENCY_KEY_HEADER],
    exposedHeaders: [REQUEST_ID_HEADER],
    maxAge: 600,
  });

  // STEP 13 실시간 분석 Socket.IO(WebSocket 전송만, Origin 허용 목록, Redis Adapter는 LIVE_STORE=redis일 때)
  app.useWebSocketAdapter(new LiveIoAdapter(app, config));

  if (config.swaggerEnabled) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('RE:MOVE API')
        .setDescription(
          [
            'RE:MOVE NestJS API — 합성 데이터 기반 포트폴리오 프로토타입.',
            '',
            '**인증**: HttpOnly Cookie(remove_at Access JWT, remove_rt Refresh). Bearer 토큰은 사용하지 않는다.',
            '**CSRF**: POST·PATCH·PUT·DELETE는 Origin 확인 + X-CSRF-Token 헤더(= remove_csrf Cookie 값)가 필요하다. 먼저 GET /api/v1/auth/csrf.',
            '**오류 형식**: { success:false, error:{ code, message, details? }, requestId }',
          ].join('\n'),
        )
        .setVersion(config.version)
        .addCookieAuth(AUTH_COOKIE.access, { type: 'apiKey', in: 'cookie', name: AUTH_COOKIE.access, description: 'HttpOnly Access JWT (로그인 시 서버가 설정)' }, AUTH_COOKIE.access)
        .addTag('Authentication')
        .addTag('Sessions')
        .addTag('Users')
        .addTag('Organizations')
        .addTag('Invitations')
        .addTag('Authorization', '환자 데이터 접근 정책이 적용된 조회 API')
        // ── STEP 06 (모든 보호 API: Cookie 인증 + 변경 요청은 x-csrf-token 필수, 환자 리소스 거부는 404) ──
        .addTag('Patients', '환자 CRM — 역할별 DTO(치료사: 담당 환자만, 관리자: 운영 최소 정보, 환자: 본인)')
        .addTag('Care Assignments', '담당 치료사 배정·변경·종료(ADMIN)')
        .addTag('Assessments', '치료사 평가 기록(완료 후 수정 불가 — 수정본)')
        .addTag('Rehabilitation Goals', '재활 목표(치료사 검토로 상태 변경)')
        .addTag('Rehabilitation Plans', '재활 프로그램 — 상태 전환·버전·낙관적 동시성(revision)')
        .addTag('Rehabilitation Templates', '프로그램 템플릿(초안 복사 — 자동 적용 없음)')
        .addTag('Exercises', '운동 라이브러리·콘텐츠 버전(THERAPIST)')
        .addTag('Exercise Schedules', '날짜 단위 운동 일정(기관 시간대 기준 오늘)')
        .addTag('Exercise Sessions', '수동 운동 수행 기록 — clientRequestId 멱등성')
        .addTag('Patient Check-ins', '환자 자기보고(진단 지표 아님)')
        .addTag('Therapist Feedback', '치료사 피드백(공개 전 환자 비노출)')
        .addTag('Rehabilitation Progress', '운동 이행률·대시보드(서버 집계, 의학적 회복률 아님)')
        // ── STEP 07 비동기 AI 파이프라인 ──
        .addTag('AI Jobs', '비동기 AI 작업 — 202 Accepted 후 상태 폴링, Idempotency-Key, 취소')
        .addTag('AI Development', '개발·테스트 전용 PIPELINE_CHECK(production 비활성, 환자 데이터 없음)')
        // ── STEP 08 실시간 Pose 좌표 기록 ──
        .addTag('Pose Sessions', '브라우저 MediaPipe 추론 좌표 배치 저장(원본 영상 미전송) — 동의 3종·모델 체크섬 확인·batchId 멱등')
        // ── STEP 09 자세 측정 ──
        .addTag('Posture Results', '좌표 기반 기하 자세 측정 결과 — 치료사 검토·환자 공개·과거 비교(진단·점수 없음)')
        // ── STEP 13 실시간 운동 분석 ──
        .addTag('Live Analysis', '실시간 잠정 분석(Socket.IO /live-analysis) — 일회용 Ticket·세션·종료·확정 분석 연결. 진단·응급 감시 아님')
        // ── STEP 14 상담 음성 전사 ──
        .addTag('Consultations', '상담 녹음·Whisper 전사(초안)·치료사 검토 Revision·확정·STEP 15 입력 Contract(LLM 미호출)')
        .addTag('Files', '서명 URL 업로드 → 서버 검증(크기·SHA-256·형식) → 서버 경유 다운로드')
        .build(),
    );
    SwaggerModule.setup('api/docs', app, document);
  }

  app.enableShutdownHooks();
  return config;
}
