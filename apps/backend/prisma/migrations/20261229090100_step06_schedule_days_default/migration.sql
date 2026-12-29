-- STEP 06 후속: SMALLINT[] 기본값은 Prisma가 스키마와 다른 표현으로 비교해 drift로 보고하므로(오탐) DB 기본값을 제거한다.
-- 수행 요일은 서비스 계층이 항상 명시적으로 저장한다(기존 행 값은 그대로, CHECK 제약이 NULL·범위를 계속 검증).
-- 이미 적용된 20261229090000 마이그레이션 파일은 수정하지 않는다.
ALTER TABLE "rehab_plan_items" ALTER COLUMN "schedule_days" DROP DEFAULT;
ALTER TABLE "rehab_plan_template_items" ALTER COLUMN "schedule_days" DROP DEFAULT;
