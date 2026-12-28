"""환경변수 기반 설정 (pydantic-settings).

- 현재 단계에는 필수 비밀 값이 없다. 외부 LLM/STT 키는 해당 STEP에서 추가한다.
- 형식이 잘못된 값은 기동 시 ValidationError로 실패하며, 오류 메시지에는 값이 아닌 변수명이 표시된다.
"""

from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

from app import __version__


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # ── Optional (기본값 있음) ─────────────────
    service_name: str = Field(default="remove-ai-server", alias="AI_SERVICE_NAME")
    app_version: str = Field(default=__version__, alias="APP_VERSION")
    environment: Literal["development", "test", "production"] = Field(default="development", alias="APP_ENV")
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = Field(default="INFO", alias="LOG_LEVEL")
    # None이면 production에서 비활성, 그 외 활성
    docs_enabled: bool | None = Field(default=None, alias="AI_DOCS_ENABLED")

    @property
    def show_docs(self) -> bool:
        if self.docs_enabled is not None:
            return self.docs_enabled
        return self.environment != "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()
