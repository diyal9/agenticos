"""Register the read-only file checksum step."""

from app.workflows._registry import register
from app.workflows.contracts.definition import NodeDefinition, Port
from app.workflows.nodes.file_checksum._handler import (
    FileChecksumConfig,
    FileChecksumOutput,
    handle,
)
from app.workflows.nodes.file_read import FileReadInput

__all__ = ["FileChecksumConfig", "FileChecksumOutput"]

register(
    NodeDefinition(
        id="file.checksum",
        version=1,
        name="Calculate a file checksum",
        description="Calculate the SHA-256 digest and byte size of one of the run's files.",
        category="files",
        kind="action",
        config_schema=FileChecksumConfig,
        input_schema=FileReadInput,
        output_schema=FileChecksumOutput,
        ports=(
            Port(id="in", label="In", kind="input", schema=None),
            Port(id="out", label="Out", kind="output", schema=FileChecksumOutput),
        ),
        effect_kind="read",
        retry_guarantee="idempotent",
        handler=handle,
    )
)
