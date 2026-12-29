import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetBucketPolicyStatusCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Readable } from 'node:stream';
import { AppConfigService } from '../config/app-config.service.js';
import { MetricsService } from '../metrics/metrics.service.js';

export class StorageUnavailableError extends Error {
  constructor(readonly operation: string) {
    super(`object storage unavailable: ${operation}`);
    this.name = 'StorageUnavailableError';
  }
}

export class StorageObjectMissingError extends Error {
  constructor() {
    super('object not found');
    this.name = 'StorageObjectMissingError';
  }
}

/** organizations/{orgId}/files/{fileId} — 최종 키. 사용자 입력(파일명)을 키에 넣지 않는다. */
export const finalObjectKey = (organizationId: string, fileId: string) => `organizations/${organizationId}/files/${fileId}`;
/** staging/{orgId}/{fileId}/{nonce} — 업로드 대기 키(서명 URL 대상). 검증 후 최종 키로 복사하고 삭제한다. */
export const stagingObjectKey = (organizationId: string, fileId: string, nonce: string) => `staging/${organizationId}/${fileId}/${nonce}`;

/** organizations/{orgId}/motion-sessions/{sessionId}/chunks/{seq}-{batchId}-{hash12}.json.gz — STEP 08 좌표 배치 */
export const poseChunkKey = (organizationId: string, sessionId: string, sequence: number, batchId: string, payloadHash: string) =>
  `organizations/${organizationId}/motion-sessions/${sessionId}/chunks/${String(sequence).padStart(6, '0')}-${batchId}-${payloadHash.slice(0, 12)}.json.gz`;

const SAFE_KEY =
  /^(organizations\/[0-9a-f-]{36}\/files\/[0-9a-f-]{36}|staging\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[A-Za-z0-9_-]{16,64}|organizations\/[0-9a-f-]{36}\/motion-sessions\/[0-9a-f-]{36}\/chunks\/\d{6}-[0-9a-f-]{36}-[0-9a-f]{12}\.json\.gz|organizations\/[0-9a-f-]{36}\/motion-sessions\/[0-9a-f-]{36}\/analysis\/[0-9a-f-]{36}-timeseries\.json\.gz)$/;

/**
 * S3 호환 Object Storage(MinIO/RustFS) 접근.
 * - 비공개 버킷만 사용한다. 버킷 정책(Public)을 설정하지 않으며, 기동 시 버킷이 공개 상태면 경고한다.
 * - 서명 URL·접근 키·객체 내용은 로그에 남기지 않는다. 오류는 작업 이름과 S3 오류 코드만 기록한다.
 * - 키는 서버가 생성한 형식만 허용한다(경로 이동·임의 키 차단).
 */
@Injectable()
export class StorageService implements OnModuleDestroy {
  private readonly logger = new Logger('Storage');
  private readonly client: S3Client | null;
  private readonly presignClient: S3Client | null;
  readonly bucket: string;

  constructor(
    config: AppConfigService,
    private readonly metrics: MetricsService,
  ) {
    const s = config.storage;
    this.bucket = config.storageBucket;
    if (!s) {
      this.client = null;
      this.presignClient = null;
      return;
    }
    const base = {
      region: s.region,
      forcePathStyle: true,
      credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey },
      // 체크섬 자동 계산·검증은 S3 호환 구현마다 지원이 달라 필요할 때만 사용한다(SHA-256은 서버가 직접 계산)
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      responseChecksumValidation: 'WHEN_REQUIRED' as const,
      maxAttempts: 2,
    };
    this.client = new S3Client({ ...base, endpoint: s.endpoint });
    this.presignClient = new S3Client({ ...base, endpoint: s.publicEndpoint });
  }

  get configured(): boolean {
    return this.client !== null;
  }

  private s3(): S3Client {
    if (!this.client) throw new StorageUnavailableError('NOT_CONFIGURED');
    return this.client;
  }

  private assertKey(key: string): void {
    if (!SAFE_KEY.test(key)) throw new Error('unsafe object key');
  }

  private async run<T>(operation: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof S3ServiceException) {
        const status = error.$metadata?.httpStatusCode;
        if (status === 404 || error.name === 'NoSuchKey' || error.name === 'NotFound') throw new StorageObjectMissingError();
        this.metrics.storageErrors.inc({ operation });
        this.logger.warn({ message: 'storage_operation_failed', operation, errorCode: error.name, status });
      } else {
        this.metrics.storageErrors.inc({ operation });
        this.logger.warn({ message: 'storage_unreachable', operation, errorName: error instanceof Error ? error.name : 'unknown' });
      }
      throw new StorageUnavailableError(operation);
    }
  }

  /** 버킷이 없으면 비공개로 생성한다(Worker 기동 시). 공개 정책이 감지되면 경고한다. */
  async ensureBucket(): Promise<'exists' | 'created'> {
    const s3 = this.s3();
    try {
      await s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      const status = error instanceof S3ServiceException ? error.$metadata?.httpStatusCode : undefined;
      if (status !== 404) throw new StorageUnavailableError('HEAD_BUCKET');
      await this.run('CREATE_BUCKET', () => s3.send(new CreateBucketCommand({ Bucket: this.bucket })));
      return 'created';
    }
    try {
      const status = await s3.send(new GetBucketPolicyStatusCommand({ Bucket: this.bucket }));
      if (status.PolicyStatus?.IsPublic) this.logger.error({ message: 'storage_bucket_public', note: '비공개 버킷이어야 합니다. 버킷 정책을 제거하세요.' });
    } catch {
      // 정책 상태 API를 지원하지 않는 구현이거나 정책이 없음(기본 비공개)
    }
    return 'exists';
  }

  async presignPut(key: string, contentType: string, contentLength: number, expiresInSeconds: number): Promise<string> {
    this.assertKey(key);
    if (!this.presignClient) throw new StorageUnavailableError('NOT_CONFIGURED');
    const command = new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType, ContentLength: contentLength });
    return this.run('PRESIGN_PUT', () => getSignedUrl(this.presignClient as S3Client, command, { expiresIn: expiresInSeconds }));
  }

  async head(key: string): Promise<{ size: number; contentType: string | undefined }> {
    this.assertKey(key);
    const out = await this.run('HEAD_OBJECT', () => this.s3().send(new HeadObjectCommand({ Bucket: this.bucket, Key: key })));
    return { size: Number(out.ContentLength ?? -1), contentType: out.ContentType };
  }

  async getStream(key: string): Promise<{ body: Readable; size: number }> {
    this.assertKey(key);
    const out = await this.run('GET_OBJECT', () => this.s3().send(new GetObjectCommand({ Bucket: this.bucket, Key: key })));
    if (!out.Body) throw new StorageObjectMissingError();
    return { body: out.Body as Readable, size: Number(out.ContentLength ?? -1) };
  }

  async copy(sourceKey: string, targetKey: string, contentType: string): Promise<void> {
    this.assertKey(sourceKey);
    this.assertKey(targetKey);
    await this.run('COPY_OBJECT', () =>
      this.s3().send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          Key: targetKey,
          CopySource: `${this.bucket}/${sourceKey}`,
          ContentType: contentType,
          MetadataDirective: 'REPLACE',
        }),
      ),
    );
  }

  /** 테스트·시드용 서버 측 업로드(서명 URL을 거치지 않음) */
  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    this.assertKey(key);
    await this.run('PUT_OBJECT', () => this.s3().send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType })));
  }

  /** 없는 객체 삭제는 성공으로 본다(멱등) */
  async delete(key: string): Promise<void> {
    this.assertKey(key);
    try {
      await this.run('DELETE_OBJECT', () => this.s3().send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })));
    } catch (error) {
      if (!(error instanceof StorageObjectMissingError)) throw error;
    }
  }

  onModuleDestroy(): void {
    this.client?.destroy();
    this.presignClient?.destroy();
  }
}
