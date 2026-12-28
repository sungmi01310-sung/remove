# syntax=docker/dockerfile:1
# RE:MOVE frontend (Next.js standalone) — build context: 저장소 루트
#   docker build -f apps/frontend/Dockerfile --build-arg NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1 .

FROM node:24-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

# ── 의존성 설치 (lockfile 기반 재현 설치) ─────────────
FROM base AS deps
COPY package.json yarn.lock .yarnrc.yml ./
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/backend/package.json apps/backend/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
RUN yarn install --immutable

# ── 빌드 ─────────────────────────────────────────
FROM deps AS builder
COPY packages/shared-types packages/shared-types
COPY apps/frontend apps/frontend
# NEXT_PUBLIC_* 는 빌드 시점에 번들에 고정된다. 브라우저 기준 주소를 넣는다(Docker 서비스명 금지).
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1
ARG NEXT_PUBLIC_APP_NAME=RE:MOVE
ENV NEXT_PUBLIC_API_BASE_URL=${NEXT_PUBLIC_API_BASE_URL} \
    NEXT_PUBLIC_APP_NAME=${NEXT_PUBLIC_APP_NAME}
RUN yarn workspace @remove/shared-types build && yarn workspace @remove/frontend build

# ── 실행 (standalone 서버, non-root) ───────────────
FROM node:24-bookworm-slim AS runner
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=builder --chown=node:node /repo/apps/frontend/.next/standalone ./
COPY --from=builder --chown=node:node /repo/apps/frontend/.next/static ./apps/frontend/.next/static
COPY --from=builder --chown=node:node /repo/apps/frontend/public ./apps/frontend/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/frontend/server.js"]
