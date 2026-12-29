"""Exercise the admin multipart routes using a temporary static library."""
import asyncio
import json
import re
from pathlib import Path

import pytest
from fastapi import FastAPI

import auth
import digi_twin
import licensing
from digi_twin import ddl, model_library
from digi_twin.errors import Conflict, Invalid, NotFound, WriteFailed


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


def post(app, path, fields, data=None, method="POST"):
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

    scope = {"type": "http", "method": method, "path": "/api/digital-twin/" + path,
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


# --- the light version ------------------------------------------------------
@pytest.fixture
def app():
    app = FastAPI()
    digi_twin.register(app)
    app.dependency_overrides[ddl.require_schema] = lambda: None
    app.dependency_overrides[licensing.require_valid_license] = lambda: None
    app.dependency_overrides[auth.get_current_user] = lambda: {"role": "admin"}
    return app


@pytest.fixture
def entry(catalog, glb):
    """One uploaded model, as models.json holds it."""
    return model_library.update("Machine", "machine", name="Press", size=[1, 1, 2], data=glb)["categories"][1]["models"][0]


def files(catalog):
    return sorted(p.name for p in catalog.parent.rglob("*.glb"))


def test_light_version_and_back(app, catalog, glb, entry):
    path = f"models/{entry['id']}/light"
    status, result = post(app, path, [], glb, "PUT")
    assert status == 200, result
    assert result == json.loads(catalog.read_text())
    light = result["categories"][1]["models"][0]
    assert light["original"] == entry["file"]
    assert re.fullmatch(r"uploads/[0-9a-f]{32}\.glb", light["file"]) and light["file"] != entry["file"]
    assert len(files(catalog)) == 2
    status, result = post(app, path, [], None, "DELETE")
    assert status == 200, result
    assert result["categories"][1]["models"] == [entry]
    assert files(catalog) == [entry["file"].split("/")[1]]


def test_light_is_admin_only(app, glb, entry):
    app.dependency_overrides[auth.get_current_user] = lambda: {"role": "viewer"}
    path = f"models/{entry['id']}/light"
    assert post(app, "models", [], None, "GET")[0] == 403
    assert post(app, path, [], glb, "PUT")[0] == 403
    assert post(app, path, [], None, "DELETE")[0] == 403


def test_light_refusals(app, catalog, glb, entry):
    path = f"models/{entry['id']}/light"
    assert post(app, "models/nope/light", [], glb, "PUT")[0] == 404
    assert post(app, path, [], None, "DELETE")[0] == 409
    assert post(app, path, [], b"broken", "PUT")[0] == 422
    assert files(catalog) == [entry["file"].split("/")[1]]
    assert post(app, path, [], glb, "PUT")[0] == 200
    before = files(catalog)
    assert post(app, path, [], glb, "PUT")[0] == 409
    assert files(catalog) == before


def test_built_in_models_have_no_light_version(catalog, glb):
    catalog.write_text(json.dumps({"categories": [{"name": "Warehouse", "type": "machine", "models": [
        {"id": "pallet", "name": "Pallet", "size": [1, 1, 1], "file": "warehouse/pallet.glb"}]}]}))
    with pytest.raises(Conflict):
        model_library.set_light("pallet", glb)
    assert model_library.uploaded() == []


def test_use_original_needs_the_file(catalog, glb, entry):
    result = model_library.set_light(entry["id"], glb)
    (catalog.parent / entry["file"]).unlink()
    before = files(catalog)
    with pytest.raises(Conflict):
        model_library.use_original(entry["id"])
    assert files(catalog) == before
    assert json.loads(catalog.read_text()) == result


def test_failed_catalog_write_leaves_no_light_file(catalog, glb, entry, monkeypatch):
    before, names = catalog.read_bytes(), files(catalog)

    def fail(*args):
        raise OSError("read only")

    monkeypatch.setattr(model_library, "_save", fail)
    with pytest.raises(WriteFailed):
        model_library.set_light(entry["id"], glb)
    assert catalog.read_bytes() == before and files(catalog) == names


def test_uploaded_lists_sizes(app, catalog, glb, entry):
    status, result = post(app, "models", [], None, "GET")
    assert status == 200
    row = {"id": entry["id"], "name": "Press", "category": "Machine", "file": entry["file"],
           "bytes": len(glb), "light": False, "original_bytes": None}
    assert result == {"models": [row]}
    light = model_library.set_light(entry["id"], glb)["categories"][1]["models"][0]
    assert model_library.uploaded() == [{**row, "file": light["file"], "light": True, "original_bytes": len(glb)}]
    (catalog.parent / light["file"]).unlink()
    assert model_library.uploaded()[0]["bytes"] is None
    (catalog.parent / entry["file"]).unlink()
    row = model_library.uploaded()[0]
    assert row["light"] is True and row["original_bytes"] is None


def test_a_path_outside_uploads_is_never_touched(catalog, glb):
    outside = catalog.parent / "keep.glb"
    outside.write_bytes(glb)
    catalog.write_text(json.dumps({"categories": [{"name": "Tools", "type": "machine", "models": [
        {"id": "odd", "name": "Odd", "size": [1, 1, 1], "file": "uploads/../keep.glb", "original": "uploads/../keep.glb"}]}]}))
    with pytest.raises(Conflict):
        model_library.use_original("odd")
    assert outside.exists()
    with pytest.raises(NotFound):
        model_library.set_light("missing", glb)
