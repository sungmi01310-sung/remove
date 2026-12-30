"""STEP 15 LLM 기반 치료 일지 초안 생성(로컬 Ollama 우선, 외부 Provider 기본 비활성).

모듈 구성: errors(사유 코드) · model_registry(허용 모델·digest 고정) · providers(Ollama/Mock) ·
prompts(버전·해시 고정 템플릿) · budget(Token 예산·Chunk) · extraction(구조화 출력 스키마) ·
validation(근거·중요 사실·모순·주입 검사) · soap(결정적 SOAP 조립) · pipeline(전체 실행).
"""
