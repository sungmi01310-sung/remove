# prisma

| 파일 | 설명 |
|---|---|
| `schema.prisma` | 32개 모델·enum·인덱스(부분 유니크 포함). 기준 문서: docs/05, docs/14 |
| `migrations/` | 검토된 마이그레이션. **이미 적용된 파일은 수정하지 않는다** (체크섬 불일치 → 리셋 요구) |
| `migrations/*_init_remove_schema/migration.sql` | Prisma 생성 SQL + 하단 "수동 추가 제약" 블록(CHECK 83개, 트리거 5개) |
| `seed.ts` | 가상 데모 데이터(멱등, 운영·원격 DB 거부, 비밀번호는 `SEED_DEMO_PASSWORD` 환경변수) |

설정은 `../prisma.config.ts`, 명령·운영 원칙은 [docs/13-prisma-setup.md](../../../docs/13-prisma-setup.md).
