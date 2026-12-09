"""Published prompt snapshots keep workflow reruns independent of mutable labels."""

import hashlib
from typing import Self

from pydantic import ConfigDict, Field, model_validator

from app.schemas.base import BaseSchema


class LangfusePromptSnapshot(BaseSchema):
    model_config = ConfigDict(frozen=True, extra="forbid")

    id: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=200)
    version: int = Field(ge=1)
    text: str = Field(min_length=1, max_length=20_000)
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")

    @model_validator(mode="after")
    def verify_digest(self) -> Self:
        if hashlib.sha256(self.text.encode()).hexdigest() != self.sha256:
            raise ValueError("Prompt snapshot digest does not match its text")
        return self


class LangfusePromptPin(BaseSchema):
    name: str = Field(min_length=1, max_length=200)
    version: int = Field(ge=1)
    variables: dict[str, str] = Field(default_factory=dict, max_length=100)
