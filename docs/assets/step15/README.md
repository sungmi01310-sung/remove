# STEP 15 포트폴리오 자료

이 폴더에는 실제 코드, 실제 실행 결과, 실제 측정값만 둔다. 측정하지 않은 수치는 만들지 않는다.

| 파일 | 내용 | 출처 |
|---|---|---|
| `architecture.md` | LLM 아키텍처·Prompt 처리 흐름(Mermaid) | 코드 구조(문서 116) |
| `structured-output-example.json` | 계약 Fixture 출력(**Mock Provider 출력 — AI 결과 아님**) | `contracts/fixtures/valid/therapy-note-generation-output.json` |
| `evaluation-*.svg` | 모델별 평가 그래프 | `apps/ai-server/evaluation/therapy_note/results/*.json`에서 생성 |
| `evaluation/*.json` | 성능·동시 처리·브라우저 실행 실측값 | Ollama 로그, `docker stats`, `llm_resource.py`, 브라우저 E2E |
| `screenshots/*.png` | SOAP·근거·검토·확정 화면 | 합성 상담, **실제 Qwen3 4B 출력**(`therapy-note.spec.ts`) |
