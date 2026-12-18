"""HTTP surface of the camera image folders. Route functions are called directly and no
database is involved (the image routes never touch it), like test_digi_twin_api.py."""
import inspect
import io
import json
import os
from pathlib import Path

import pytest
from fastapi import Depends, HTTPException
from PIL import Image

import auth
from digi_twin import settings
from digi_twin.routers import admin, read


def _img(fmt="JPEG", size=(64, 48)):
    buf = io.BytesIO()
    Image.frombytes("RGB", size, os.urandom(size[0] * size[1] * 3)).save(buf, format=fmt)
    return buf.getvalue()


def _put(path: Path, data: bytes, mtime: float):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    os.utime(path, (mtime, mtime))


@pytest.fixture
def root(tmp_path, monkeypatch):
    r = tmp_path / "images"
    _put(r / "ST-01" / "20261217" / "a.jpg", _img(), 1000)
    _put(r / "ST-01" / "20261218" / "b.png", _img("PNG"), 2000)
    _put(r / "ST-01" / "20261218" / "c.jpg", _img(), 3000)
    (r / "empty").mkdir()
    monkeypatch.setattr(settings, "IMAGE_ROOT", str(r))
    return r


def _body(resp):
    return json.loads(resp.body)


def test_latest_names_the_newest_frame_and_is_never_cached(root):
    resp = read.latest_frame("st-01")
    body = _body(resp)
    assert (body["folder"], body["day"], body["name"]) == ("ST-01", "20261218", "c.jpg")
    assert body["url"].startswith("/digital-twin/image-folders/ST-01/file?")
    assert "day=20261218" in body["url"] and "name=c.jpg" in body["url"] and f"v={body['mtime_ns']}" in body["url"]
    assert body["taken_at"].endswith("+00:00")
    assert resp.headers["cache-control"] == "no-store"


def test_latest_of_an_empty_or_unknown_folder_is_404(root):
    for folder, detail in (("empty", "No image yet"), ("nope", "Image folder not found")):
        with pytest.raises(HTTPException) as e:
            read.latest_frame(folder)
        assert e.value.status_code == 404 and e.value.detail == detail  # the panel words them differently


def test_days_lists_days_with_counts(root):
    assert read.image_days("ST-01") == {"days": [{"day": "20261218", "count": 2}, {"day": "20261217", "count": 1}]}


def test_images_pages_with_total_and_thumb_urls(root):
    out = read.image_frames("ST-01", day="20261218", limit=1, offset=0)
    assert out["total"] == 2 and [i["name"] for i in out["images"]] == ["c.jpg"]
    assert "thumb=1" in out["images"][0]["thumb_url"]
    assert [i["name"] for i in read.image_frames("ST-01", day="20261218", limit=1, offset=1)["images"]] == ["b.png"]


def test_file_returns_bytes_with_the_sniffed_type_and_no_store(root):
    resp = read.image_file("ST-01", day="20261218", name="b.png", thumb=False, width=240)
    assert resp.media_type == "image/png" and resp.headers["cache-control"] == "no-store"
    assert resp.body[:4] == b"\x89PNG"


def test_thumb_is_a_smaller_jpeg_and_may_be_cached(root):
    _put(root / "ST-01" / "20261218" / "big.png", _img("PNG", (900, 700)), 4000)
    full = read.image_file("ST-01", day="20261218", name="big.png", thumb=False, width=240)
    thumb = read.image_file("ST-01", day="20261218", name="big.png", thumb=True, width=240)
    assert thumb.media_type == "image/jpeg" and len(thumb.body) < len(full.body)
    assert "max-age" in thumb.headers["cache-control"]


@pytest.mark.parametrize(
    "bad", ["..", "../ST-01", "..\\ST-01", "C:\\Windows", "CON", "x" * 5000],
    ids=["dotdot", "up-and-in", "backslash", "drive", "reserved", "very-long"],
)
def test_traversal_in_any_argument_is_404(root, bad):
    for call in (
        lambda: read.latest_frame(bad),
        lambda: read.image_frames(bad, day="20261218", limit=10, offset=0),
        lambda: read.image_frames("ST-01", day=bad, limit=10, offset=0),
        lambda: read.image_file(bad, day="20261218", name="c.jpg", thumb=False, width=240),
        lambda: read.image_file("ST-01", day=bad, name="c.jpg", thumb=False, width=240),
        lambda: read.image_file("ST-01", day="20261218", name=bad, thumb=False, width=240),
    ):
        with pytest.raises(HTTPException) as e:
            call()
        assert e.value.status_code == 404


def test_days_of_an_unknown_folder_is_404(root):
    with pytest.raises(HTTPException) as e:
        read.image_days("nope")
    assert e.value.status_code == 404


def test_image_routes_sit_behind_the_modules_sign_in_guard():
    deps = [d.dependency for d in read.router.dependencies]
    assert auth.get_current_user in deps


def test_folder_list_is_admin_only_and_lists_folders(root):
    param = inspect.signature(admin.list_image_folders).parameters["_admin"]
    assert isinstance(param.default, type(Depends(auth.require_admin)))
    assert param.default.dependency is auth.require_admin
    assert admin.list_image_folders({"username": "a"}) == {"folders": ["empty", "ST-01"]}
