"""Exercise the admin multipart routes using a temporary static library."""
import asyncio
import json
from pathlib import Path

import pytest
from fastapi import FastAPI

import auth
import digi_twin
import licensing
from digi_twin import ddl, model_library
from digi_twin.errors import Conflict, Invalid, WriteFailed


@pytest.fixture
def catalog(tmp_path, monkeypatch):
    monkeypatch.setenv("DIGI_TWIN_MODEL_ROOT", str(tmp_path))
    path = tmp_path / "models.json"
    path.write_text('{"categories":[{"name":"Warehouse","type":"machine","models":[]}]}')
    return path


@pytest.fixture
def glb():
    return (Path(__file__).resolve().parents[2] / "scada-frontend" / "public" / "digital-twin" /
            "warehouse" / "wood-pallet.glb").read_bytes()


def post(app, path, fields, data=None):
    parts = [f'--fixture\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
             for k, v in fields]
    if data:
        parts.append(b'--fixture\r\nContent-Disposition: form-data; name="file"; filename="demo.glb"\r\n'
                     b'Content-Type: model/gltf-binary\r\n\r\n' + data + b'\r\n')
    body = b''.join(parts) + b'--fixture--\r\n'
    events = []

    async def receive():
        return {"type": "http.request", "body": body, "more_body": False}

    async def send(event):
        events.append(event)

    scope = {"type": "http", "method": "POST", "path": "/api/digital-twin/" + path,
             "scheme": "http", "query_string": b"", "http_version": "1.1",
             "headers": [(b"content-type", b"multipart/form-data; boundary=fixture")]}
    asyncio.run(app(scope, receive, send))
    return events[0]["status"], json.loads(events[1]["body"])


def test_admin_upload(catalog, glb):
    app = FastAPI()
    digi_twin.register(app)
    app.dependency_overrides[ddl.require_schema] = lambda: None
    app.dependency_overrides[licensing.require_valid_license] = lambda: None
    app.dependency_overrides[auth.get_current_user] = lambda: {"role": "viewer"}
    category = [("category", "Other"), ("kind", "machine")]
    fields = category + [("name", "Sample"), ("size", "1"), ("size", "2"), ("size", "3")]
    assert post(app, "model-categories", category)[0] == 403
    assert post(app, "models", fields, glb)[0] == 403
    app.dependency_overrides[auth.get_current_user] = lambda: {"role": "admin"}
    assert post(app, "model-categories", category)[0] == 201
    assert post(app, "model-categories", category)[0] == 409
    assert post(app, "models", fields, b"broken")[0] == 422
    status, result = post(app, "models", fields, glb)
    assert status == 201, result
    assert result == json.loads(catalog.read_text())
    assert [g["name"] for g in result["categories"]] == ["Warehouse", "Other"]
    entry = result["categories"][1]["models"][0]
    assert entry["size"] == [1, 2, 3]
    assert (catalog.parent / entry["file"]).read_bytes() == glb
    assert post(app, "models", fields, glb)[0] == 409


def test_bad_catalog_and_failed_write_do_not_lose_data(catalog, glb, monkeypatch):
    original = catalog.read_bytes()
    with pytest.raises(Conflict):
        model_library.update("Machine", "camera")
    with pytest.raises(Invalid):
        model_library.update("Other", "other")
    with pytest.raises(Invalid):
        model_library.update("Product", "product", name="Box", size=[0, 1, 2], data=glb)

    def fail(*args):
        raise OSError("read only")

    monkeypatch.setattr(model_library, "_save", fail)
    with pytest.raises(WriteFailed):
        model_library.update("Product", "product", name="Box", size=[1, 1, 2], data=glb)
    assert not list(catalog.parent.rglob("*.glb"))
    assert catalog.read_bytes() == original
    catalog.write_text("{")
    with pytest.raises(Invalid):
        model_library.update("Tools", "machine")
    assert catalog.read_text() == "{"
