# syntax=docker/dockerfile:1
# RE:MOVE backend (NestJS) — build context: 저장소 루트
#   docker build -f apps/backend/Dockerfile .

FROM node:24-bookworm-slim AS base
RUN corepack enable
WORKDIR /repo

# ── 전체 의존성 설치 (빌드용) ───────────────────────
FROM base AS deps
COPY package.json yarn.lock .yarnrc.yml ./
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/backend/package.json apps/backend/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
RUN yarn install --immutable

# ── 빌드 ─────────────────────────────────────────
FROM deps AS builder
COPY packages/shared-types packages/shared-types
COPY apps/backend apps/backend
# Prisma Client는 Git에 포함하지 않으므로 빌드 전에 생성한다(DB 접속 불필요)
RUN yarn workspace @remove/shared-types build \
 && yarn workspace @remove/backend db:generate \
 && yarn workspace @remove/backend build

# ── 운영 의존성만 설치 ─────────────────────────────
FROM base AS prod-deps
COPY package.json yarn.lock .yarnrc.yml ./
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/backend/package.json apps/backend/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
RUN yarn workspaces focus @remove/backend --production

# ── 실행 (non-root) ────────────────────────────────
# 마이그레이션은 이 이미지에서 자동 실행하지 않는다. 배포 시 검토된 마이그레이션을
# 별도 단계(prisma migrate deploy)로 적용한다 — docs/13-prisma-setup.md §6
FROM node:24-bookworm-slim AS runner
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=prod-deps --chown=node:node /repo/node_modules ./node_modules
COPY --from=builder --chown=node:node /repo/packages/shared-types/package.json ./packages/shared-types/package.json
COPY --from=builder --chown=node:node /repo/packages/shared-types/dist ./packages/shared-types/dist
COPY --from=builder --chown=node:node /repo/apps/backend/package.json ./apps/backend/package.json
COPY --from=builder --chown=node:node /repo/apps/backend/dist ./apps/backend/dist
WORKDIR /repo/apps/backend
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]

# ── Worker: PDF를 만드는 브라우저를 더한다 (STEP 19) ──
# 다른 프로세스에는 브라우저가 필요 없으므로 API 이미지에는 넣지 않는다.
# 글꼴은 HTML에 포함하므로 시스템 한글 글꼴을 설치하지 않는다. 샌드박스 조건은 infrastructure/worker/README.md
FROM runner AS worker
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium \
 && rm -rf /var/lib/apt/lists/*
ENV REPORT_BROWSER=/usr/bin/chromium
USER node
HEALTHCHECK NONE
CMD ["node", "dist/worker.main.js"]
