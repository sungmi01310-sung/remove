# Worker 컨테이너 설정

`chromium-seccomp.json`은 PDF를 만드는 Chromium이 컨테이너 안에서도 **자체 샌드박스를 켠 채** 돌게 하는 seccomp 설정이다.

- 원본: Docker 기본 설정 [moby v28.0.0 `profiles/seccomp/default.json`](https://github.com/moby/moby/blob/v28.0.0/profiles/seccomp/default.json) (Apache-2.0, SHA-256 `9c1025c88ccaa517b648da571961838744ea2137f176bfe6a48b21294cae9c76`)
- 바꾼 것: 맨 끝에 `clone`·`setns`·`unshare` 허용 규칙 하나를 추가했다. 나머지 차단 목록은 그대로다.
- 쓰지 않은 방법: `--no-sandbox`, `seccomp=unconfined`, `--privileged`, `SYS_ADMIN` 권한 추가.
- 호스트가 권한 없는 사용자 네임스페이스를 막으면(예: Ubuntu 24.04의 `kernel.apparmor_restrict_unprivileged_userns=1`) 브라우저가 뜨지 않고 작업은 `REPORT_RENDERER_UNAVAILABLE`로 실패한다. 이때 샌드박스를 끄지 말고 호스트 정책을 검토한다.
