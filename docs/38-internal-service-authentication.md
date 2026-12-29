# 38. 내부 서비스 인증 (NestJS Worker → FastAPI)

## 1. 원칙

- 사용자 JWT·Cookie는 FastAPI로 **전달하지 않는다**. FastAPI 내부 API는 호출자가 "우리 Worker"인지만 확인한다.
- 환자 데이터 접근 권한(기관·담당 관계·동의)은 NestJS가 검증한다(요청 시 + Worker 실행 직전).
- Frontend는 FastAPI를 직접 호출하지 않으며, 내부 Token을 `NEXT_PUBLIC_*`로 노출하지 않는다.

## 2. 방식

```
Authorization: Bearer <AI_INTERNAL_SERVICE_TOKEN>
```

| 항목 | 구현 |
|---|---|
| Token | 32자 이상 무작위 값. `.env`(Git 제외)·CI Secret·compose 환경변수로만 주입 |
| 비교 | `hmac.compare_digest`(상수 시간) — `app/core/security.py` |
| 미설정 | FastAPI: 내부 API 503(fail-closed). production은 기동 자체가 실패(pydantic 검증) |
| NestJS | `AI_INTERNAL_SERVICE_TOKEN` 검증: 32자 이상, JWT/CSRF Secret과 다를 것, 예시 값 거부, production 필수. 미설정이면 내부 호출을 **보내지 않고** `AI_AUTH_FAILED`(재시도 불가) |
| 적용 범위 | `/internal/v1/*`, `/internal/metrics`. 공개 `/health/live`·`/health/ready`는 모니터링용으로 Token 불필요(정보 최소) |
| 네트워크 | Docker 내부 네트워크 전용(ai-server 포트 미공개). 운영에서는 내부 TLS/mTLS 또는 서비스 메시로 확장 |
| 로그 | 인증 실패는 경로·오류 코드만 기록, Token·Authorization 헤더 값은 기록하지 않음. `remove_ai_internal_auth_failures_total` 지표 |

## 3. 검증(테스트)

| 시나리오 | 결과 | 테스트 |
|---|---|---|
| 정상 Token | 200 | `tests/test_internal_auth.py::test_valid_token_is_accepted` |
| Authorization 누락(내부 API 5종) | 401 | `test_internal_routes_require_token` |
| 잘못된 Token·Basic·접두 없음·빈 Bearer·1글자 추가 | 401, 응답에 Token 미포함 | `test_wrong_tokens_are_rejected_without_echo` |
| 사용자 JWT를 Bearer로 보냄 | 401(내부 Token과 불일치) | 위 테스트와 동일 경로 |
| Token 미설정 서버 | 503 | `test_internal_api_is_closed_when_token_not_configured` |
| production Token 누락 | 기동 실패 | `test_production_requires_token` / backend `env.validation.spec.ts` |
| repr에 Token 미노출 | SecretStr | `test_token_is_not_exposed_in_settings_repr` |
| NestJS 요청에 Cookie 없음, Bearer만 | 확인 | backend `ai-pipeline-client.spec.ts` |

## 4. 한계와 운영 전환

- 정적 공유 Secret이므로 교체 시 두 서비스를 함께 재시작해야 한다. 운영에서는 Secret Manager + 주기적 교체, 또는 서비스 계정 기반 단기 토큰(OIDC)·mTLS로 전환한다.
- 현재는 Token 하나로 모든 내부 API를 허용한다(Worker만 호출자). 호출자가 늘면 범위(scope)를 나눈다.
