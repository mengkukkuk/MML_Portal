"""The demo camera: a stand-in that makes one existing camera report to the ingest API.

It is run against a real HTTP server carrying only the twin's routes, on the scratch
database of conftest_digi_twin.
"""
import json
import socket
import threading
import time

import pytest
from fastapi import FastAPI

import digi_twin
from conftest_digi_twin import clean_db, make_device, twin_database  # noqa: F401
from digi_twin import demo_camera, keys, live_images, overview, pool
from digi_twin.errors import Conflict, NotFound


@pytest.fixture
def camera(clean_db):
    with pool.connection() as c:
        make_device(c, "CAM-9", with_key=False)


@pytest.fixture
def server(camera):
    uvicorn = pytest.importorskip("uvicorn")
    app = FastAPI()
    digi_twin.register(app)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    api = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=api.run, daemon=True)
    thread.start()
    deadline = time.time() + 10
    while not api.started and time.time() < deadline:
        time.sleep(0.02)
    assert api.started
    yield f"http://127.0.0.1:{port}"
    api.should_exit = True
    thread.join(10)


def stored_hash(code="CAM-9"):
    with pool.connection() as c:
        return c.execute("SELECT api_key_hash FROM devices WHERE code = %s", (code,)).fetchone()["api_key_hash"]


def test_a_new_key_is_saved_to_the_file_and_never_printed(camera, tmp_path, capsys):
    path = tmp_path / "keys.json"
    path.write_text(json.dumps({"OTHER": "kept"}))
    demo_camera.issue_key("CAM-9", str(path))
    saved = json.loads(path.read_text())
    assert saved["OTHER"] == "kept"
    assert stored_hash() == keys.hash_key(saved["CAM-9"])
    assert saved["CAM-9"] not in capsys.readouterr().out


def test_a_camera_that_has_a_key_keeps_it_unless_told_to_replace(camera, tmp_path):
    path = str(tmp_path / "keys.json")
    demo_camera.issue_key("CAM-9", path)
    first = stored_hash()
    with pytest.raises(Conflict):
        demo_camera.issue_key("CAM-9", path)
    assert stored_hash() == first
    demo_camera.issue_key("CAM-9", path, replace=True)
    assert stored_hash() != first


def test_an_unknown_camera_gets_no_key(camera, tmp_path):
    path = tmp_path / "keys.json"
    with pytest.raises(NotFound):
        demo_camera.issue_key("NOPE", str(path))
    assert not path.exists()


def test_one_send_shows_the_camera_online_with_a_result_and_a_picture(server, tmp_path):
    path = str(tmp_path / "keys.json")
    demo_camera.issue_key("CAM-9", path)
    demo_camera.run("CAM-9", server, path, ng_rate=0.0, once=True)
    with pool.connection() as c:
        row = overview.device_live(c, "CAM-9")
        pulled = c.execute("SELECT config_pulled_version FROM devices WHERE code = 'CAM-9'").fetchone()
    assert (row["online"], row["last_ok"], row["pass_count"], row["fail_count"]) == (True, True, 1, 0)
    assert row["last_serial_number"].startswith("TEST-")
    assert live_images.latest("CAM-9") is not None  # the folder the Live Stations card reads
    assert pulled["config_pulled_version"] is None  # settings are not reported as applied


def test_a_failed_part_is_counted_as_a_failure(server, tmp_path):
    path = str(tmp_path / "keys.json")
    demo_camera.issue_key("CAM-9", path)
    demo_camera.run("CAM-9", server, path, ng_rate=1.0, once=True)
    with pool.connection() as c:
        row = overview.device_live(c, "CAM-9")
    assert (row["last_ok"], row["fail_count"], row["last_defect_class"]) == (False, 1, "Test_Defect")


def test_running_without_a_key_says_how_to_make_one(camera, tmp_path):
    with pytest.raises(SystemExit) as stop:
        demo_camera.run("CAM-9", "http://127.0.0.1:1", str(tmp_path / "keys.json"), once=True)
    assert "demo_camera key CAM-9" in str(stop.value)


def test_a_refused_key_stops_with_one_readable_line(server, tmp_path):
    path = tmp_path / "keys.json"
    path.write_text(json.dumps({"CAM-9": "not-the-key"}))
    with pytest.raises(SystemExit) as stop:
        demo_camera.run("CAM-9", server, str(path), once=True)
    assert "401" in str(stop.value)


def test_a_timeout_is_one_readable_line(camera, tmp_path, monkeypatch):
    path = tmp_path / "keys.json"
    path.write_text(json.dumps({"CAM-9": "any-key"}))

    def slow(*args, **kwargs):
        raise TimeoutError("timed out")

    monkeypatch.setattr(demo_camera, "_call", slow)
    with pytest.raises(SystemExit) as stop:
        demo_camera.run("CAM-9", "http://127.0.0.1:1", str(path), once=True)
    assert "cannot reach" in str(stop.value)
