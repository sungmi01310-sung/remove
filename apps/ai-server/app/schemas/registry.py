"""JSON Schema로 내보내는 전체 계약 모델 목록 (STEP 03 데이터 계약 + STEP 07 내부 분석 실행 계약)."""

from app.schemas.contracts import CONTRACT_MODELS, ContractModel
from app.schemas.internal import INTERNAL_CONTRACT_MODELS

ALL_CONTRACT_MODELS: dict[str, type[ContractModel]] = {**CONTRACT_MODELS, **INTERNAL_CONTRACT_MODELS}
