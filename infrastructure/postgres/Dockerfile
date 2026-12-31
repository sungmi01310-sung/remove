# RE:MOVE PostgreSQL 17 + pgvector (STEP 16)
#
# 공식 pgvector 이미지는 Debian(glibc) 기반이다. 기존 데이터 볼륨은 postgres:17-alpine(musl)로 만들어졌으므로
# 이미지를 바꾸면 문자 정렬 순서가 달라져 기존 문자열 인덱스가 손상될 수 있다.
# 그래서 같은 Alpine 이미지를 그대로 쓰고 pgvector 확장만 소스에서 빌드해 추가한다(데이터 볼륨 재사용 가능).
FROM postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325 AS build
ARG PGVECTOR_VERSION=1.0.0
ARG PGVECTOR_SHA256=4c51677b5620bce4544f06b34e354805ce05662be58927ae6119ce54c4d15952
RUN apk add --no-cache build-base curl
RUN curl -fsSL -o /tmp/pgvector.tar.gz "https://github.com/pgvector/pgvector/archive/refs/tags/v${PGVECTOR_VERSION}.tar.gz" \
 && echo "${PGVECTOR_SHA256}  /tmp/pgvector.tar.gz" | sha256sum -c - \
 && mkdir /tmp/pgvector && tar xzf /tmp/pgvector.tar.gz -C /tmp/pgvector --strip-components=1
# OPTFLAGS="": 빌드한 CPU에만 맞는 명령(-march=native)을 쓰지 않는다. with_llvm=no: JIT 비트코드 생략
RUN make -C /tmp/pgvector OPTFLAGS="" with_llvm=no \
 && make -C /tmp/pgvector install DESTDIR=/out with_llvm=no

FROM postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325
COPY --from=build /out/usr/local/lib/postgresql/ /usr/local/lib/postgresql/
COPY --from=build /out/usr/local/share/postgresql/extension/ /usr/local/share/postgresql/extension/
