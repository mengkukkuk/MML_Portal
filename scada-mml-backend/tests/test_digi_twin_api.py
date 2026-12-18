"""The digital-twin HTTP surface: device auth, ingest, request validation, admin gating.

Route functions are called directly (httpx is not a test dependency — same choice as
test_router_envelopes.py); the database is a scratch PostgreSQL, see conftest_digi_twin.
"""
import asyncio
import base64
import json
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException, Response
from pydantic import ValidationError

import auth
import digi_twin
from conftest_digi_twin import clean_db, jpeg_bytes, make_device, twin_database  # noqa: F401
from digi_twin import ddl, devices, events, images, keys, models, pool, settings
from digi_twin.errors import Conflict, Invalid, NotFound
from digi_twin.routers import admin, ingest, read
from digi_twin.routers import router as twin_router


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


@pytest.fixture
def station(clean_db):
    with pool.connection() as c:
        dev, key = make_device(c, "ST-01")
        make_device(c, "ST-02")
    return dev, key


# --- device authentication --------------------------------------------------
def test_missing_key_is_401(clean_db):
    with pytest.raises(HTTPException) as e:
        ingest.device_auth(None)
    assert e.value.status_code == 401


def test_wrong_key_is_401(station):
    with pytest.raises(HTTPException) as e:
        ingest.device_auth(keys.new_key())
    assert e.value.status_code == 401


def test_a_valid_key_resolves_the_device_without_its_hash(station):
    dev, key = station
    got = ingest.device_auth(key)
    assert got["code"] == "ST-01" and "api_key_hash" not in got


def test_a_disabled_device_is_403(station):
    dev, key = station
    with pool.connection() as c:
        devices.update_device(c, "ST-01", {"enabled": False})
    with pytest.raises(HTTPException) as e:
        ingest.device_auth(key)
    assert e.value.status_code == 403


def test_one_devices_key_cannot_act_as_another(station):
    _, key1 = station
    assert ingest.device_auth(key1)["code"] == "ST-01"  # and never ST-02


# --- POST /ingest/inspection ------------------------------------------------
def body(seq=1, ok=True, **kw):
    return models.InspectionIn(seq=seq, ok=ok, serial_number="PCB-1", **kw)


def test_ingest_201_then_200_for_a_retry(station):
    dev, key = station
    device = ingest.device_auth(key)
    r1, r2 = Response(), Response()
    first = ingest.post_inspection(body(5, ok=False, defect_class="Missing_Screw"), r1, device)
    again = ingest.post_inspection(body(5, ok=False, defect_class="Missing_Screw"), r2, device)
    assert (r1.status_code, r2.status_code) == (201, 200)
    assert first["id"] == again["id"] and first["event"]["severity"] == "warning"
    with pool.connection() as c:
        assert read.overview.device_live(c, "ST-01")["fail_count"] == 1


def test_ingest_with_an_inline_frame_is_servable(station):
    dev, key = station
    device = ingest.device_auth(key)
    jpg = jpeg_bytes()
    out = ingest.post_inspection(
        body(1, frames=[models.FrameIn(data_base64=b64(jpg))]), Response(), device)
    got = read.get_result_image(out["id"], "Station_Image")
    assert got.body == jpg and got.media_type == "image/jpeg"
    assert "max-age" in got.headers["cache-control"]


@pytest.mark.parametrize("payload,status", [
    (b"not an image at all", 415),
    (b"\xff\xd8\xff" + b"\x00" * 40, 415),  # JPEG magic, corrupt body
])
def test_ingest_rejects_bad_frames_and_records_nothing(station, payload, status):
    dev, key = station
    device = ingest.device_auth(key)
    with pytest.raises(images.ImageError) as e:
        ingest.post_inspection(
            body(1, frames=[models.FrameIn(data_base64=b64(payload))]), Response(), device)
    assert e.value.status == status
    with pool.connection() as c:
        assert c.execute("SELECT count(*) AS n FROM inspection_results").fetchone()["n"] == 0


def test_ingest_rejects_invalid_base64_and_oversize(station, monkeypatch):
    device = ingest.device_auth(station[1])
    with pytest.raises(images.ImageError):
        ingest.post_inspection(body(1, frames=[models.FrameIn(data_base64="!!!notbase64!!!")]),
                               Response(), device)
    monkeypatch.setattr(settings, "MAX_IMAGE_BYTES", 50)
    with pytest.raises(images.ImageError) as e:
        ingest.post_inspection(
            body(2, frames=[models.FrameIn(data_base64=b64(jpeg_bytes()))]), Response(), device)
    assert e.value.status == 413


# --- PUT /ingest/inspection/{seq}/image (raw body) --------------------------
class FakeRequest:
    def __init__(self, data: bytes, declared: int | None = None, chunk: int = 7):
        self._data, self._chunk = data, chunk
        self.headers = {} if declared is None else {"content-length": str(declared)}

    async def stream(self):
        for i in range(0, len(self._data), self._chunk):
            yield self._data[i:i + self._chunk]


def put_image(device, seq, data, **kw):
    return asyncio.run(ingest.put_inspection_image(seq, FakeRequest(data, **kw), "Station_Image", device))


def test_raw_image_upload_attaches_to_an_existing_result(station):
    device = ingest.device_auth(station[1])
    out = ingest.post_inspection(body(9), Response(), device)
    jpg = jpeg_bytes()
    assert put_image(device, 9, jpg)["bytes"] == len(jpg)
    assert read.get_result_image(out["id"], "Station_Image").body == jpg


def test_raw_upload_to_an_unknown_seq_is_404(station):
    device = ingest.device_auth(station[1])
    with pytest.raises(NotFound):
        put_image(device, 404, jpeg_bytes())


def test_raw_upload_stops_reading_past_the_cap(station, monkeypatch):
    device = ingest.device_auth(station[1])
    ingest.post_inspection(body(1), Response(), device)
    monkeypatch.setattr(settings, "MAX_IMAGE_BYTES", 100)
    with pytest.raises(images.ImageError) as e:
        put_image(device, 1, b"\xff\xd8\xff" + b"0" * 5000)               # no Content-Length
    assert e.value.status == 413
    with pytest.raises(images.ImageError) as e:
        put_image(device, 1, b"x", declared=10_000)                        # lying small body
    assert e.value.status == 413


def test_a_device_cannot_attach_to_another_devices_result(station):
    d1 = ingest.device_auth(station[1])
    ingest.post_inspection(body(3), Response(), d1)
    with pool.connection() as c:
        other, other_key = make_device(c, "ST-09")
    with pytest.raises(NotFound):
        put_image(ingest.device_auth(other_key), 3, jpeg_bytes())  # seq 3 is ST-01's


# --- readings & config pull -------------------------------------------------
def test_readings_keep_their_types(station):
    device = ingest.device_auth(station[1])
    req = models.ReadingsIn(readings=[
        {"tag": "speed", "value": 1.5}, {"tag": "count", "value": 3},
        {"tag": "door", "value": True}, {"tag": "mode", "value": "auto"}])
    assert ingest.post_readings(req, device) == {"stored": 4}
    with pool.connection() as c:
        rows = {r["tag"]: r for r in read.results.list_readings(c, "ST-01", None, None, None, 10)}
    assert rows["speed"]["value_num"] == 1.5 and rows["count"]["value_num"] == 3.0
    assert rows["door"]["value_bool"] is True and rows["mode"]["value_text"] == "auto"


def test_config_pull_is_a_heartbeat(station):
    dev, key = station
    device = ingest.device_auth(key)
    cfg = ingest.get_config(device)
    assert cfg["device"] == "ST-01" and cfg["sku"] is None and cfg["config_version"] >= 1
    with pool.connection() as c:
        assert devices.get_device(c, "ST-01")["last_seen_at"] is not None


# --- request-model validation -----------------------------------------------
def test_models_reject_unknown_fields_and_bad_values():
    with pytest.raises(ValidationError):
        models.InspectionIn(seq=1, ok=True, bogus=1)
    with pytest.raises(ValidationError):
        models.InspectionIn(seq=-1, ok=True)
    with pytest.raises(ValidationError):
        models.InspectionIn(seq=1, ok=True, cycle_time_ms=-5)


def test_a_far_future_timestamp_is_rejected_but_small_skew_is_fine():
    soon = datetime.now(timezone.utc) + timedelta(seconds=30)
    assert models.InspectionIn(seq=1, ok=True, measured_at=soon).measured_at == soon
    with pytest.raises(ValidationError):
        models.InspectionIn(seq=1, ok=True, measured_at=datetime.now(timezone.utc) + timedelta(days=2))


def test_a_naive_timestamp_is_read_as_utc():
    m = models.InspectionIn(seq=1, ok=True, measured_at=datetime(2026, 1, 1, 0, 0))
    assert m.measured_at.tzinfo is timezone.utc


def test_outputs_and_frame_layers_are_bounded():
    with pytest.raises(ValidationError):
        models.InspectionIn(seq=1, ok=True, outputs={"blob": "x" * (settings.MAX_OUTPUTS_BYTES + 1)})
    f = {"layer": "A", "data_base64": "AAAAAAAA"}
    with pytest.raises(ValidationError):
        models.InspectionIn(seq=1, ok=True, frames=[f, f])
    with pytest.raises(ValidationError):
        models.FrameIn(layer="../x", data_base64="AAAAAAAA")


@pytest.mark.parametrize("value", [float("nan"), float("inf")])
def test_non_finite_readings_are_rejected(value):
    with pytest.raises(ValidationError):
        models.ReadingIn(tag="t", value=value)


def test_a_reading_value_is_not_coerced():
    assert models.ReadingIn(tag="t", value=True).as_row()["value_bool"] is True
    assert models.ReadingIn(tag="t", value="1").as_row()["value_text"] == "1"
    with pytest.raises(ValidationError):
        models.ReadingIn(tag="t", value=[1])


def test_device_ip_must_be_an_address_or_hostname():
    assert models.DeviceIn(line="L", code="D", name="n", ip_address="192.168.1.178").ip_address
    assert models.DeviceIn(line="L", code="D", name="n", ip_address="cam-01.plant.local")
    for bad in ("http://x", "a b", "1.2.3.4; rm"):
        with pytest.raises(ValidationError):
            models.DeviceIn(line="L", code="D", name="n", ip_address=bad)


def test_codes_are_path_safe():
    for bad in ("../x", "a/b", "", "x" * 65, "a b"):
        with pytest.raises(ValidationError):
            models.LineIn(code=bad, name="n")


# --- admin config over the API ----------------------------------------------
def test_create_device_returns_a_key_once_and_it_works(clean_db):
    with pool.connection() as c:
        devices.create_line(c, "LINE-A", "A")
    made = admin.create_device(
        models.DeviceIn(line="LINE-A", code="CAM-1", name="Cam", device_type="vision_station",
                        ip_address="10.0.0.5", port=8040), {"username": "admin"})
    key = made["api_key"]
    assert "api_key_hash" not in made and made["has_key"] is True
    assert ingest.device_auth(key)["code"] == "CAM-1"
    assert "api_key" not in read.get_device_live("CAM-1")

    rotated = admin.rotate_key("CAM-1", {"username": "admin"})
    with pytest.raises(HTTPException):
        ingest.device_auth(key)
    assert ingest.device_auth(rotated["api_key"])["code"] == "CAM-1"


def test_applying_parameters_validates_and_versions(clean_db):
    with pool.connection() as c:
        dev, _ = make_device(c, "ST-01")
    admin.create_sku(models.SkuIn(code="S1", name="S1"), {"username": "a"})
    admin.put_param_defs("ST-01", models.ParamDefsIn(defs=[
        models.ParamDefIn(key="Min_Score_Pct", label="Min", min_value=50, max_value=100, default_value=90)]),
        {"username": "a"})
    v = admin.apply_parameters("ST-01", models.ParamValuesIn(sku="S1", values={"Min_Score_Pct": 95}),
                               {"username": "alice"})["config_version"]
    shown = read.get_parameters("ST-01", "S1")
    assert shown["config_version"] == v and shown["parameters"][0]["value"] == 95
    with pytest.raises(Invalid):
        admin.apply_parameters("ST-01", models.ParamValuesIn(sku="S1", values={"Min_Score_Pct": 5}),
                               {"username": "alice"})


def _scene(*ids):
    return {"version": 1, "objects": [
        {"id": i, "type": "machine", "position": [0, 0, 0], "rotY": 0, "size": [1, 1, 1], "options": {}}
        for i in ids]}


def test_layout_save_conflict_surfaces_as_409(clean_db):
    with pool.connection() as c:
        make_device(c, "ST-01")
    lay = admin.create_layout("LINE-A", models.LayoutCreate(name="Main", doc=_scene()), {"username": "a"})
    admin.save_layout(lay["id"], models.LayoutSave(revision=1, doc=_scene("a")), {"username": "a"})
    with pytest.raises(Conflict):
        admin.save_layout(lay["id"], models.LayoutSave(revision=1, doc=_scene("b")), {"username": "b"})
    assert read.get_layout(lay["id"])["revision"] == 2


def test_an_invalid_scene_is_refused_before_it_is_stored(clean_db):
    with pool.connection() as c:
        make_device(c, "ST-01")
    lay = admin.create_layout("LINE-A", models.LayoutCreate(name="Main", doc=_scene()), {"username": "a"})
    with pytest.raises(Invalid):
        admin.save_layout(lay["id"], models.LayoutSave(revision=1, doc=_scene("a", "a")), {"username": "a"})
    with pytest.raises(Invalid):
        admin.create_layout("LINE-A", models.LayoutCreate(name="Other", doc={"objects": []}), {"username": "a"})
    assert read.get_layout(lay["id"])["revision"] == 1


def test_domain_errors_map_to_http_status():
    from fastapi import FastAPI
    app = FastAPI()
    digi_twin.register(app)
    for exc, status in ((NotFound("x"), 404), (Conflict("x"), 409), (Invalid("x"), 422),
                        (images.ImageError("big", 413), 413), (images.ImageError("bad"), 422)):
        handler = app.exception_handlers[type(exc)]
        resp = asyncio.run(handler(None, exc))
        assert resp.status_code == status and json.loads(resp.body)["detail"] == str(exc)


# --- structural guarantees --------------------------------------------------
def _dep_callables(route):
    out, stack = set(), [route.dependant]
    while stack:
        d = stack.pop()
        out.add(d.call)
        stack.extend(d.dependencies)
    return out


def test_every_config_route_requires_admin_or_operator():
    """A new admin endpoint added without a gate would be writable by any signed-in user."""
    gates = {auth.require_admin, auth.require_operator_or_admin}
    for route in admin.router.routes:
        assert gates & _dep_callables(route), f"{route.path} {route.methods} is not role-gated"


def test_every_portal_read_requires_a_signed_in_user_and_every_ingest_a_device_key():
    for route in read.router.routes:
        assert auth.get_current_user in _dep_callables(route), route.path
    for route in ingest.router.routes:
        assert ingest.device_auth in _dep_callables(route), route.path


def test_the_whole_module_is_behind_the_schema_guard():
    for route in twin_router.routes:
        assert ddl.require_schema in _dep_callables(route), route.path


def test_ingest_is_not_licence_gated_but_portal_routes_are():
    from licensing import require_valid_license
    assert all(require_valid_license not in _dep_callables(r) for r in ingest.router.routes)
    assert all(require_valid_license in _dep_callables(r) for r in read.router.routes + admin.router.routes)


def test_routes_answer_503_until_the_schema_exists(monkeypatch):
    monkeypatch.setattr(ddl, "_ready", False)
    monkeypatch.setattr(ddl, "_last_attempt", float("inf"))  # inside the retry back-off window
    with pytest.raises(HTTPException) as e:
        ddl.require_schema()
    assert e.value.status_code == 503


def test_ng_message_mentions_device_part_and_defect():
    msg = events.ng_message("Station ST-04", "PCB-2026-0002", "Missing_Screw", 46.4)
    assert "ST-04" in msg and "PCB-2026-0002" in msg and "Missing_Screw" in msg and "46 ms" in msg
