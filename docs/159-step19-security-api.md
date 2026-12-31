# STEP 19 리포트 — API, 권한, 삭제

## API

모두 `/api/v1` 아래다.

| 경로 | 역할 | 하는 일 |
|---|---|---|
| `POST /reports`, `GET /reports`, `GET /reports/:id`, `DELETE /reports/:id` | 담당 치료사 | 만들기, 목록, 보기, 삭제 |
| `POST /reports/:id/versions`, `GET·PATCH /reports/:id/versions/:v` | 담당 치료사 | 새 버전, 내용 보기, 초안의 의견 수정 |
| `POST /reports/:id/versions/:v/{submit,review,retry}` | 담당 치료사 | 검토 요청, 결정, 다시 시도 |
| `GET /reports/:id/versions/:v/download` | 담당 치료사 | PDF 받기 |
| `POST /reports/:id/{publish,unpublish}` | 담당 치료사 | 공개, 공개 철회 |
| `GET /patients/me/reports`, `GET /patients/me/reports/:id/download` | 환자 본인 | 공개된 리포트만 |
| `GET /admin/reports/operations` | 관리자 | 건수, 실패 원인, 시간, 크기 |

## 화면

| 경로 | 사용자 |
|---|---|
| `/therapist/reports`, `/therapist/reports/create`, `/therapist/reports/[id]`, `/therapist/patients/[id]/reports` | 치료사 |
| `/patient/reports` | 환자 |
| `/admin/reports` | 관리자 |

![검토 화면](assets/step19/screenshots/step19-03-review-top.png)

## 권한

| 요청 | 결과 |
|---|---|
| 담당이 아니거나 다른 기관인 환자의 리포트 | 404 |
| 환자·관리자가 치료사 경로로 요청 | 403 |
| 공개하지 않은 리포트를 환자가 요청 | 404 |
| 범용 파일 API로 리포트 파일을 요청 | 거절 |

관리자는 본문, PDF, 환자를 알아볼 수 있는 값을 볼 수 없다. 승인도 할 수 없다.

## 받기

받을 때마다 로그인, 담당 관계, 동의, 근거의 검토 상태를 다시 확인한다. 저장소에서 읽은 파일의 SHA-256이 기록과 다르면 보내지 않는다. 감사 기록을 남긴 뒤 보낸다. 저장소 주소나 오래 쓰는 Token을 주지 않는다. 버킷은 비공개이고 파일 이름과 저장 경로에 이름이나 이메일이 없다. 응답은 `Cache-Control: private, no-store`다.

동의를 철회하거나, 근거가 검토에서 제외되거나, 담당이 끝나면 이미 만든 PDF도 받을 수 없다. 이미 받은 파일은 되돌릴 수 없고 화면에 그 점을 적었다.

## 삭제와 보관

- 삭제하면 공개를 거두고 본문, 의견, PDF 파일을 지운다. 누가 언제 검토하고 공개했는지는 본문 없이 남긴다.
- 만드는 중에 삭제해도 완성되지 않고 파일이 남지 않는다.
- **자동 삭제 기간은 정하지 않았다.** 의무기록 보존 기간은 법률 검토가 필요한 일이라 임의로 숫자를 넣지 않았다. 운영하려면 먼저 정해야 한다.

## 로그와 지표

로그와 지표에는 상태, 시간, 크기, 원인 코드만 남긴다. 환자 ID, 리포트 번호, 본문은 넣지 않는다.
