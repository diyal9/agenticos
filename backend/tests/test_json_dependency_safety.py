"""The official compatibility hook must replace the vulnerable transitive JSON engine."""

import importlib
import json
from importlib.metadata import PackageNotFoundError, version

import meteorjson
import numpy as np
import pytest

pytestmark = pytest.mark.security


def test_transitive_imports_use_the_patched_engine_without_the_original_distribution() -> None:
    assert importlib.import_module("orjson") is meteorjson
    assert version("meteorjson") == "3.13.0"
    with pytest.raises(PackageNotFoundError):
        version("orjson")


def test_colliding_keys_do_not_change_authority_within_or_between_documents() -> None:
    codec = importlib.import_module("orjson")
    claims = {"admin": False, "group:tkim2bobgfja6gmln7n": True}
    assert codec.loads(json.dumps(claims)) == claims
    assert codec.loads(b'{"admin":false}') == {"admin": False}
    assert codec.loads(b'{"group:tkim2bobgfja6gmln7n":true}') == {"group:tkim2bobgfja6gmln7n": True}


def test_a_released_buffer_is_rejected_without_reading_reclaimed_memory() -> None:
    codec = importlib.import_module("orjson")
    view = memoryview(b'{"admin":false}')
    view.release()
    with pytest.raises(codec.JSONDecodeError):
        codec.loads(view)


def test_expanding_numeric_and_nested_outputs_round_trip_without_buffer_corruption() -> None:
    codec = importlib.import_module("orjson")
    data = {
        "strings_then_numbers": ["x" * 8192, 1.2345678901234567e-200],
        "nested": [[[1]]],
        "numpy": np.array([1.2345678901234567e-200, 1.2345678901234567e200]),
    }
    encoded = codec.dumps(data, option=codec.OPT_SERIALIZE_NUMPY)
    decoded = json.loads(encoded)
    assert decoded["strings_then_numbers"] == data["strings_then_numbers"]
    assert decoded["nested"] == [[[1]]]
    assert decoded["numpy"] == data["numpy"].tolist()


def test_mirage_preserves_json_fragments_for_ecmascript_numeric_values() -> None:
    from mirage.core.render.json import ecma_numbers

    codec = importlib.import_module("orjson")
    assert codec.dumps(ecma_numbers({"small": 1e-7, "large": 1e21})) == (
        b'{"small":1e-7,"large":1e+21}'
    )


def test_chroma_serializes_numpy_requests_and_decodes_responses_without_network() -> None:
    import httpx
    from chromadb.api.fastapi import FastAPI

    bodies: list[bytes] = []

    def respond(request: httpx.Request) -> httpx.Response:
        bodies.append(request.content)
        return httpx.Response(200, json={"ids": ["sample"], "admin": False})

    client = object.__new__(FastAPI)
    client._api_url = "https://synthetic.invalid"
    with httpx.Client(transport=httpx.MockTransport(respond)) as session:
        client._session = session
        result = client._make_request("POST", "/add", json={"embeddings": np.array([[0.5, 1.0]])})
    assert result == {"ids": ["sample"], "admin": False}
    assert [json.loads(body) for body in bodies] == [{"embeddings": [[0.5, 1.0]]}]
