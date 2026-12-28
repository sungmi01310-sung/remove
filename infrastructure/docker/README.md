# infrastructure/docker

애플리케이션 Dockerfile은 각 앱 디렉터리에 있다.

| 이미지 | Dockerfile | build context |
|---|---|---|
| frontend | `apps/frontend/Dockerfile` | 저장소 루트 (Yarn workspace lockfile 필요) |
| backend | `apps/backend/Dockerfile` | 저장소 루트 |
| ai-server | `apps/ai-server/Dockerfile` | `apps/ai-server` |

이 디렉터리는 공통 베이스 이미지나 배포용 Compose 오버레이가 필요해질 때(STEP 22) 사용한다.
