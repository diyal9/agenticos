"""SHA-256 over the original bytes of a file available to this run."""

from hashlib import sha256
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.workflows import files
from app.workflows.contracts.results import Completed, Failed, NodeResult
from app.workflows.nodes.file_read._handler import MAX_READ_BYTES, FileReadInput


class FileChecksumConfig(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    max_bytes: int = Field(
        default=MAX_READ_BYTES,
        ge=1,
        le=MAX_READ_BYTES,
        title="Maximum bytes",
        description="The largest file this step may read, in bytes.",
    )


class FileChecksumOutput(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    sha256: str
    byte_size: int
    file_id: UUID


async def handle(config: BaseModel | None, node_input: BaseModel | None) -> NodeResult:
    if not isinstance(config, FileChecksumConfig) or not isinstance(node_input, FileReadInput):
        return files.failed("FILE_STEP_NOT_CONFIGURED", "This step has no file to checksum")
    ref = node_input.file
    stored = await files.load(ref, max_bytes=config.max_bytes)
    if isinstance(stored, Failed):
        return stored
    size = len(stored.data)
    if size > config.max_bytes:
        return files.failed(
            files.FILE_TOO_LARGE,
            f"This file is {size} bytes, over this step's limit of {config.max_bytes}",
            byte_size=size,
            max_bytes=config.max_bytes,
        )
    return Completed(
        output=FileChecksumOutput(
            file_id=ref.file_id, sha256=sha256(stored.data).hexdigest(), byte_size=size
        )
    )
