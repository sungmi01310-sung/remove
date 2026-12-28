# AGENTS.md — RE:MOVE backend (NestJS)

- NestJS 12 패키지는 ESM 전용이며 이 프로젝트도 ESM이다: 상대 import는 `.js`로 끝나고, `__dirname` 대신 `import.meta.dirname`을 사용한다.
- 테스트는 Vitest(`vi.fn()`)로 실행한다: `yarn test`, `yarn test:e2e`. (Jest는 ESM 전용 Nest 패키지와 호환되지 않아 사용하지 않는다 — docs/12-development-environment.md 참고)
- `src/main.ts`는 `PORT`(기본 4000)에서 listen하고 전역 prefix는 `/api/v1`이다.
- 설계 기준 문서: 저장소 루트 `docs/` (특히 03 아키텍처, 06 API, 08 보안).
- 외부 텔레메트리 SaaS를 추가하지 않는다(개인정보 설계 원칙, docs/08).
- 라이브러리는 해당 기능을 구현하는 STEP에서만 추가한다(docs/10 로드맵).
