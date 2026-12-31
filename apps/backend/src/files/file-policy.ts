import type { MediaPurpose, MediaType } from '@remove/shared-types';

export interface PurposePolicy {
  /** 허용 MIME → 저장 media_type */
  mimeTypes: Record<string, MediaType>;
  maxBytes: (cfg: { analysisInputMax: number; audioMax: number }) => number;
  /** STEP 16: 지식 문서 관리 권한 필요 */
  knowledgeManage?: boolean;
  /** 업로드 허용 역할(없으면 PATIENT·THERAPIST 정책 기본) */
  roles?: readonly ('THERAPIST' | 'PATIENT' | 'ADMIN')[];
  /** 환자 연결 용도의 필수 동의(없으면 분석 입력 기본 동의) */
  consents?: readonly string[];
  /** 범용 /files 다운로드 차단(전용 API에서만 접근) */
  noGenericDownload?: boolean;
  /** 환자 연결 필요 여부 */
  requiresPatient: boolean;
  /** 개발·테스트 전용(ENABLE_DEV_PIPELINE_CHECK) */
  devOnly: boolean;
}

/**
 * 용도별 업로드 정책. STEP 07에서 업로드를 받는 용도는 아래 두 가지뿐이다.
 * - DIAGNOSTIC_TEST: 파이프라인 연결 검증용 합성 파일·허가된 테스트 이미지(개발·테스트 전용, 1MB). STEP 08: 서버 Pose 진단용 JPEG 허용
 * - ANALYSIS_INPUT: 분석 입력 영상·이미지(담당 치료사, 환자 동의 필요). 이번 STEP에서는 합성 파일로만 검증한다.
 * 나머지 용도(운동 콘텐츠·음성·RAG 문서·리포트)는 해당 STEP에서 정책을 추가한다.
 */
export const PURPOSE_POLICIES: Partial<Record<MediaPurpose, PurposePolicy>> = {
  DIAGNOSTIC_TEST: {
    mimeTypes: { 'text/plain': 'DOCUMENT', 'application/json': 'DOCUMENT', 'image/png': 'IMAGE', 'image/jpeg': 'IMAGE' },
    maxBytes: () => 1024 * 1024,
    requiresPatient: false,
    devOnly: true,
  },
  ANALYSIS_INPUT: {
    mimeTypes: { 'video/mp4': 'VIDEO', 'video/webm': 'VIDEO', 'image/jpeg': 'IMAGE', 'image/png': 'IMAGE' },
    maxBytes: (cfg) => cfg.analysisInputMax,
    requiresPatient: true,
    devOnly: false,
  },
  /**
   * STEP 14 상담 음성(담당 치료사만). 여기서는 앞부분 시그니처로 컨테이너 종류만 확인하고,
   * 실제 코덱·오디오 스트림·영상 스트림·길이는 전사 단계(FastAPI PyAV)에서 디코딩해 검증한다.
   * 재생은 상담 녹음 전용 API로만(범용 /files 다운로드 차단).
   */
  AUDIO_RECORDING: {
    mimeTypes: { 'audio/webm': 'AUDIO', 'audio/ogg': 'AUDIO', 'audio/wav': 'AUDIO', 'audio/mpeg': 'AUDIO', 'audio/mp4': 'AUDIO', 'audio/flac': 'AUDIO' },
    maxBytes: (cfg) => cfg.audioMax,
    requiresPatient: true,
    devOnly: false,
    roles: ['THERAPIST'],
    consents: ['AUDIO_RECORDING', 'AUDIO_STORAGE'],
    noGenericDownload: true,
  },
  /** STEP 16 지식 문서(문서 관리 권한이 있는 치료사만). 내용은 처리 단계에서 다시 검사하며, 범용 다운로드를 막는다. */
  RAG_DOCUMENT: {
    mimeTypes: { 'application/pdf': 'DOCUMENT', 'text/markdown': 'DOCUMENT', 'text/plain': 'DOCUMENT' },
    maxBytes: () => 20 * 1024 * 1024,
    requiresPatient: false,
    devOnly: false,
    roles: ['THERAPIST'],
    knowledgeManage: true,
    noGenericDownload: true,
  },
};

/** 표시용 파일명 정리: 경로 성분·제어 문자 제거, 길이 제한. 저장 키에는 사용하지 않는다. */
export function sanitizeFileName(name: string): string | null {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  return cleaned.length > 0 && cleaned !== '.' && cleaned !== '..' ? cleaned : null;
}

/**
 * 파일 앞부분(magic bytes)과 선언한 MIME이 일치하는지 확인한다. 확장자·클라이언트 Content-Type은 신뢰하지 않는다.
 * text/plain·application/json은 UTF-8 텍스트(NUL 없음)인지, JSON은 실제로 파싱되는지까지 확인한다(1MB 이하만 허용되는 용도).
 */
export function matchesDeclaredType(mimeType: string, head: Buffer, whole?: Buffer): boolean {
  const startsWith = (sig: number[], offset = 0) => sig.every((b, i) => head[offset + i] === b);
  switch (mimeType) {
    case 'image/png':
      return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/jpeg':
      return startsWith([0xff, 0xd8, 0xff]);
    case 'video/mp4':
      return head.length >= 12 && head.subarray(4, 8).toString('latin1') === 'ftyp';
    case 'video/webm':
    case 'audio/webm':
      return startsWith([0x1a, 0x45, 0xdf, 0xa3]);
    case 'audio/ogg':
      return head.subarray(0, 4).toString('latin1') === 'OggS';
    case 'audio/wav':
      return head.length >= 12 && head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WAVE';
    case 'audio/flac':
      return head.subarray(0, 4).toString('latin1') === 'fLaC';
    case 'audio/mp4':
      return head.length >= 12 && head.subarray(4, 8).toString('latin1') === 'ftyp';
    case 'audio/mpeg':
      // ID3 태그 또는 MPEG 프레임 동기(11비트 1)
      return head.subarray(0, 3).toString('latin1') === 'ID3' || (head[0] === 0xff && ((head[1] ?? 0) & 0xe0) === 0xe0);
    case 'application/pdf':
      return head.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'text/markdown':
    case 'text/plain':
    case 'application/json': {
      if (!whole) return false;
      if (whole.includes(0)) return false;
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(whole);
      } catch {
        return false;
      }
      if (mimeType === 'application/json') {
        try {
          JSON.parse(text);
        } catch {
          return false;
        }
      }
      return true;
    }
    default:
      return false;
  }
}
