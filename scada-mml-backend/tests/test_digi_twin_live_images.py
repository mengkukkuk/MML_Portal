"""The twin's camera image folders: read-only, DB-free, HTTP-free.

Everything runs against a fake root under tmp_path. The traversal battery is the
security boundary of the feature, so it stays cheap enough to never be skipped.
"""
import io
import os
import re
from pathlib import Path

import pytest
from PIL import Image

from digi_twin import live_images, settings
from digi_twin.live_images import FrameNotFound

MODULE = Path(live_images.__file__)


def _img(fmt="JPEG", size=(64, 48), seed=0):
    """A real image with noise, so a truncated copy genuinely fails to decode."""
    rnd = os.urandom(size[0] * size[1] * 3)
    buf = io.BytesIO()
    Image.frombytes("RGB", size, rnd).save(buf, format=fmt)
    return buf.getvalue()


def _put(path: Path, data: bytes, mtime: float):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    os.utime(path, (mtime, mtime))
    return path


@pytest.fixture
def root(tmp_path, monkeypatch):
    r = tmp_path / "images"
    _put(r / "ST-01" / "20261217" / "a.jpg", _img(), 1000)
    _put(r / "ST-01" / "20261218" / "b.png", _img("PNG"), 2000)
    _put(r / "ST-01" / "20261218" / "c.jpg", _img(), 3000)
    _put(r / "ST-02" / "flat1.jpg", _img(), 500)
    (r / "empty").mkdir()
    monkeypatch.setattr(settings, "IMAGE_ROOT", str(r))
    return r


def test_list_folders_returns_real_directory_names_sorted(root):
    assert live_images.list_folders() == ["empty", "ST-01", "ST-02"]


def test_list_folders_offers_only_names_a_scene_can_store(root):
    (root / ("x" * 129)).mkdir()      # too long to store
    (root / "ST-09 (copy)").mkdir()  # perfectly normal on Windows
    names = live_images.list_folders()
    assert "ST-09 (copy)" in names and "x" * 129 not in names


def test_latest_is_the_newest_file_in_the_newest_day(root):
    f = live_images.latest("ST-01")
    assert (f.folder, f.day, f.name) == ("ST-01", "20261218", "c.jpg")


def test_an_older_day_with_a_newer_mtime_does_not_win(root):
    _put(root / "ST-01" / "20261217" / "late.jpg", _img(), 9999)
    assert live_images.latest("ST-01").name == "c.jpg"


def test_latest_considers_flat_files_and_day_files_together(root):
    _put(root / "ST-01" / "flat-new.jpg", _img(), 5000)
    f = live_images.latest("ST-01")
    assert (f.day, f.name) == ("flat", "flat-new.jpg")
    _put(root / "ST-01" / "flat-new.jpg", _img(), 10)
    assert live_images.latest("ST-01").name == "c.jpg"


def test_latest_matches_folder_case_insensitively_and_returns_real_spelling(root):
    assert live_images.latest("st-01").folder == "ST-01"


def test_latest_of_empty_or_unknown_folder_is_none(root):
    assert live_images.latest("empty") is None
    assert live_images.latest("nope") is None


def test_missing_root_or_root_that_is_a_file_gives_empty_results(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "IMAGE_ROOT", str(tmp_path / "does-not-exist"))
    assert live_images.list_folders() == [] and live_images.latest("ST-01") is None
    f = tmp_path / "afile"
    f.write_bytes(b"x")
    monkeypatch.setattr(settings, "IMAGE_ROOT", str(f))
    assert live_images.list_folders() == [] and live_images.latest("ST-01") is None


def test_latest_skips_zero_byte_text_oversize_and_truncated_files(root, monkeypatch):
    good = _img(size=(64, 48))
    d = root / "ST-03"
    _put(d / "good.jpg", good, 100)
    _put(d / "zero.jpg", b"", 200)
    _put(d / "text.jpg", b"hello world", 300)
    big = _img(size=(200, 200))
    _put(d / "cut.jpg", big[: len(big) * 2 // 5], 400)  # valid header, body cut short
    _put(d / "huge.jpg", good + b"\x00" * 5000, 500)
    monkeypatch.setattr(settings, "MAX_IMAGE_BYTES", len(good) + 100)
    assert live_images.latest("ST-03").name == "good.jpg"


def test_latest_reports_new_mtime_when_a_file_is_replaced_in_place(root):
    first = live_images.latest("ST-01")
    _put(root / "ST-01" / "20261218" / "c.jpg", _img(), 4000)
    second = live_images.latest("ST-01")
    assert second.name == first.name and second.mtime_ns != first.mtime_ns


def test_list_days_counts_images_newest_first_with_flat_last(root):
    _put(root / "ST-01" / "loose.jpg", _img(), 1)
    (root / "ST-01" / "20261216").mkdir()  # no images: omitted
    assert live_images.list_days("ST-01") == [
        {"day": "20261218", "count": 2}, {"day": "20261217", "count": 1}, {"day": "flat", "count": 1},
    ]


def test_list_frames_pages_newest_first_and_clamps_limit(root):
    for i in range(150):
        _put(root / "ST-04" / "20261218" / f"f{i:03}.jpg", _img(size=(8, 8)), 10_000 + i)
    page, total = live_images.list_frames("ST-04", "20261218", 1000, 0)
    assert total == 150 and len(page) == 100 and page[0].name == "f149.jpg"
    page2, _ = live_images.list_frames("ST-04", "20261218", 100, 100)
    assert len(page2) == 50 and page2[-1].name == "f000.jpg"


def test_read_frame_returns_bytes_and_sniffed_mime(root):
    png = _img("PNG")
    _put(root / "ST-01" / "20261218" / "x.jpg", png, 7000)
    data, mime = live_images.read_frame("ST-01", "20261218", "x.jpg")
    assert data == png and mime == "image/png"


def test_read_frame_of_a_missing_file_raises(root):
    with pytest.raises(FrameNotFound):
        live_images.read_frame("ST-01", "20261218", "nope.jpg")


BAD = ["..", "../ST-01", "..\\ST-01", "C:", "C:\\Windows", "ST-01/20261218", "ST-01.", "ST-01 ",
       "CON", "NUL", "ST-01:stream", "", "x" * 10000]


@pytest.mark.parametrize("bad", BAD)
def test_traversal_battery_never_escapes_the_root(root, bad):
    (root.parent / "secret.jpg").write_bytes(_img())
    assert live_images.latest(bad) is None
    assert live_images.list_days(bad) == []
    assert live_images.list_frames(bad, "20261218", 10, 0) == ([], 0)
    with pytest.raises(FrameNotFound):
        live_images.read_frame(bad, "20261218", "c.jpg")
    # same strings in the day and file-name positions
    assert live_images.list_frames("ST-01", bad, 10, 0) == ([], 0)
    with pytest.raises(FrameNotFound):
        live_images.read_frame("ST-01", bad, "c.jpg")
    with pytest.raises(FrameNotFound):
        live_images.read_frame("ST-01", "20261218", bad)
    with pytest.raises(FrameNotFound):
        live_images.read_frame("ST-01", "20261218", "../../secret.jpg")


def test_module_has_no_write_or_delete_calls():
    src = MODULE.read_text(encoding="utf-8")
    forbidden = [r"os\.remove", r"os\.unlink", r"os\.rename", r"os\.replace", r"shutil", r"rmtree",
                 r"\.unlink\(", r"\.write\(", r"\.write_bytes", r"\.write_text",
                 r"open\([^)]*[\"'][wax+]"]
    for pat in forbidden:
        assert not re.search(pat, src), pat
