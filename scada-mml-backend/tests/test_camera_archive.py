"""Tests for the previous-days archive: camera_files' archive section and the router.

Like test_camera_files these run against a fake root under tmp_path with no
database and no TestClient; the router functions are called directly, the way
test_camera_link_source does.
"""
import io
import os

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import camera_archive
import camera_files
import camera_thumbs
from camera_files import FrameNotFound

USER = {"id": 2, "username": "operator", "role": "operator"}

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    Image = None


def real_png() -> bytes:
    """A decodable PNG, so the batch endpoint has something to thumbnail."""
    out = io.BytesIO()
    Image.new("RGB", (40, 30), (200, 30, 30)).save(out, format="PNG")
    return out.getvalue()


FAKE_PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 24  # passes the magic check, will not decode


def _stamp(directory, names_and_mtimes, data=None):
    data = real_png() if data is None else data
    for name, mtime in names_and_mtimes:
        path = directory / name
        path.write_bytes(data)
        os.utime(path, (mtime, mtime))


@pytest.fixture(autouse=True)
def _clean_caches():
    camera_files.clear_day_cache()
    camera_thumbs.clear()
    yield
    camera_files.clear_day_cache()
    camera_thumbs.clear()


@pytest.fixture
def archive_root(tmp_path, monkeypatch):
    """A tree with sparse days, two spellings of one day and a non-camera folder.

        CAM-01 NG : 2026-08-28 (slot 1 x3, slot 2 x1, slot 5 empty)
                    2026-08-30 (slot 1 x2)           <- 08-29 deliberately absent
        CAM-01 OK : 20260830 (compact spelling, 2 files)
        CAM-02 NG : 2026-09-07 (slot 3 x1)
        Utility   : no NG/OK, so not a camera
    """
    root = tmp_path / "Images"
    cam1 = root / "CAM-01"
    d28 = cam1 / "NG" / "2026-08-28"
    (d28 / "defect_1").mkdir(parents=True)
    (d28 / "defect_2").mkdir()
    (d28 / "defect_5").mkdir()  # present but empty
    d30 = cam1 / "NG" / "2026-08-30"
    (d30 / "defect_1").mkdir(parents=True)
    ok30 = cam1 / "OK" / "20260830"
    ok30.mkdir(parents=True)

    _stamp(d28 / "defect_1", (
        ("a 1.png", 1_700_000_100), ("a 2.png", 1_700_000_300), ("a 3.png", 1_700_000_200),
    ))
    _stamp(d28 / "defect_2", (("b.png", 1_700_000_400),))
    _stamp(d30 / "defect_1", (("c 1.png", 1_700_100_100), ("c 2.png", 1_700_100_200)))
    _stamp(ok30, (("ok 1.png", 1_700_100_300), ("ok 2.png", 1_700_100_400)))

    d07 = root / "CAM-02" / "NG" / "2026-09-07" / "defect_3"
    d07.mkdir(parents=True)
    _stamp(d07, (("z.png", 1_700_200_000),))

    (root / "Utility").mkdir()
    (root / "stray.txt").write_text("not a folder")

    monkeypatch.setattr(camera_files.config, "CAMERA_IMAGE_ROOT", str(root))
    return root


# --- cameras and dates ---------------------------------------------------------
def test_cameras_are_the_folders_that_hold_verdict_trees(archive_root):
    assert camera_files.list_camera_folders() == ["CAM-01", "CAM-02"]


def test_dates_list_only_days_that_exist_newest_first(archive_root):
    days = camera_files.list_dates("CAM-01")
    assert [d.date for d in days] == ["2026-08-30", "2026-08-28"]  # 08-29 never invented


def test_dates_report_which_verdicts_have_the_day(archive_root):
    by_day = {d.date: d for d in camera_files.list_dates("CAM-01")}
    assert (by_day["2026-08-30"].has_ng, by_day["2026-08-30"].has_ok) == (True, True)
    assert (by_day["2026-08-28"].has_ng, by_day["2026-08-28"].has_ok) == (True, False)


def test_compact_date_folders_are_listed_in_iso_form(archive_root):
    # OK/20260830 is the only OK folder; it must surface as 2026-08-30.
    assert camera_files.day_frame_count("CAM-01", "2026-08-30", "ok") == 2


def test_both_spellings_of_one_day_collapse_to_one_entry(archive_root):
    (archive_root / "CAM-01" / "OK" / "2026-08-30").mkdir()
    dates = [d.date for d in camera_files.list_dates("CAM-01")]
    assert dates.count("2026-08-30") == 1


def test_camera_code_matches_the_folder_case_insensitively(archive_root):
    assert [d.date for d in camera_files.list_dates("cam-01")] == ["2026-08-30", "2026-08-28"]


@pytest.mark.parametrize("code", ["nope", "../../etc", "C:\\Windows", "NUL", ""])
def test_unknown_or_hostile_camera_has_no_dates(archive_root, code):
    assert camera_files.list_dates(code) == []


def test_unconfigured_root_degrades_to_nothing(monkeypatch):
    monkeypatch.setattr(camera_files.config, "CAMERA_IMAGE_ROOT", "")
    assert camera_files.list_camera_folders() == []
    assert camera_files.list_dates("CAM-01") == []
    assert camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1) == (0, [])
    assert camera_files.day_slot_counts("CAM-01", "2026-08-28") == {}


# --- summary ---------------------------------------------------------------------
def test_slot_counts_omit_empty_and_missing_slots(archive_root):
    assert camera_files.day_slot_counts("CAM-01", "2026-08-28") == {1: 3, 2: 1}


def test_slot_counts_for_a_day_that_does_not_exist_are_empty(archive_root):
    assert camera_files.day_slot_counts("CAM-01", "2026-08-29") == {}


# --- paging ----------------------------------------------------------------------
def test_frames_are_newest_first_with_a_whole_day_total(archive_root):
    total, items = camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1)
    assert total == 3
    assert [m.mtime_ns // 1_000_000_000 for m in items] == [1_700_000_300, 1_700_000_200, 1_700_000_100]
    assert [m.index for m in items] == [0, 1, 2]


def test_paging_walks_the_day_without_overlap(archive_root):
    first = camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1, offset=0, limit=2)
    rest = camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1, offset=2, limit=2)
    assert first[0] == rest[0] == 3
    ids = [m.id for m in first[1]] + [m.id for m in rest[1]]
    assert len(ids) == len(set(ids)) == 3
    assert [m.index for m in rest[1]] == [2]


def test_offset_past_the_end_is_an_empty_page_not_an_error(archive_root):
    assert camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1, offset=50) == (3, [])


def test_limit_is_clamped_to_the_page_ceiling(archive_root, monkeypatch):
    monkeypatch.setattr(camera_files, "ARCHIVE_MAX_PAGE", 2)
    _total, items = camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1, limit=500)
    assert len(items) == 2


def test_ok_frames_have_no_slot(archive_root):
    total, items = camera_files.list_day_frames("CAM-01", "2026-08-30", "ok")
    assert total == 2 and len(items) == 2


def test_a_day_is_scanned_once_however_many_pages_are_read(archive_root, monkeypatch):
    calls = []
    real = camera_files._build_day_index
    monkeypatch.setattr(camera_files, "_build_day_index", lambda d: calls.append(d) or real(d))
    for offset in (0, 1, 2):
        camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1, offset=offset, limit=1)
    assert len(calls) == 1


def test_index_cache_is_bounded_by_total_entries(archive_root, monkeypatch):
    monkeypatch.setattr(camera_files, "_DAY_INDEX_BUDGET", 3)
    camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1)   # 3 entries
    camera_files.list_day_frames("CAM-01", "2026-08-30", "ng", 1)   # +2 -> evicts the first
    assert len(camera_files._day_cache) == 1


# --- reading one frame -----------------------------------------------------------
def test_a_frame_is_read_back_by_its_id(archive_root):
    _total, items = camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1)
    data, meta = camera_files.read_day_frame_by_id("CAM-01", "2026-08-28", "ng", 1, items[1].id)
    assert data == real_png()
    assert meta.id == items[1].id and meta.index == 1


def test_an_id_from_another_slot_is_not_found(archive_root):
    _t, items = camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 2)
    with pytest.raises(FrameNotFound):
        camera_files.read_day_frame_by_id("CAM-01", "2026-08-28", "ng", 1, items[0].id)


@pytest.mark.parametrize("fid", ["", "zz", "../../x", "1-2", "ffffffffffffffffff-00000000"])
def test_malformed_ids_are_refused(archive_root, fid):
    with pytest.raises(FrameNotFound):
        camera_files.read_day_frame_by_id("CAM-01", "2026-08-28", "ng", 1, fid)


def test_an_unknown_day_is_not_found(archive_root):
    with pytest.raises(FrameNotFound):
        camera_files.read_day_frame_by_id("CAM-01", "2026-08-29", "ng", 1, "1-00000000")


def test_an_oversized_frame_is_refused_without_being_read(archive_root, monkeypatch):
    _t, items = camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1)
    monkeypatch.setattr(camera_files, "MAX_FRAME_BYTES", 8)
    with pytest.raises(FrameNotFound):
        camera_files.read_day_frame_by_id("CAM-01", "2026-08-28", "ng", 1, items[0].id)


# --- argument validation ---------------------------------------------------------
@pytest.mark.parametrize("date", ["2026-13-01", "2026-02-30", "20260830", "../x", "", "2026-8-3"])
def test_malformed_dates_are_a_value_error(date):
    with pytest.raises(ValueError):
        camera_files.check_archive_args(date, "ok", None)


@pytest.mark.parametrize("slot", [None, 0, 17, 99, True, "1"])
def test_ng_needs_an_in_range_integer_slot(slot):
    with pytest.raises(ValueError):
        camera_files.check_archive_args("2026-08-30", "ng", slot)


def test_unknown_verdicts_are_a_value_error():
    with pytest.raises(ValueError):
        camera_files.check_archive_args("2026-08-30", "maybe", None)


def test_a_slot_is_ignored_for_ok():
    assert camera_files.check_archive_args("2026-08-30", "ok", None) == ("2026-08-30", "OK")


def test_a_junction_pointing_outside_the_root_is_refused(archive_root, tmp_path):
    outside = tmp_path / "outside" / "NG" / "2026-01-01" / "defect_1"
    outside.mkdir(parents=True)
    _stamp(outside, (("secret.png", 1_700_000_000),))
    link = archive_root / "ESCAPE"
    try:
        os.symlink(tmp_path / "outside", link, target_is_directory=True)
    except (OSError, NotImplementedError):
        # Symlinks need a privilege on Windows; a junction does not, and it is
        # the same escape (resolve() follows both).
        if os.name != "nt":
            pytest.skip("cannot create symlinks here")
        import subprocess
        made = subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(link), str(tmp_path / "outside")],
            capture_output=True, check=False,
        )
        if made.returncode != 0:
            pytest.skip("cannot create a junction here")
    assert "ESCAPE" not in camera_files.list_camera_folders()
    assert camera_files.list_dates("ESCAPE") == []


# --- router ----------------------------------------------------------------------
def test_router_lists_cameras_and_dates(archive_root):
    assert camera_archive.archive_cameras(_user=USER) == [{"code": "CAM-01"}, {"code": "CAM-02"}]
    dates = camera_archive.archive_dates("CAM-01", _user=USER)
    assert [d["date"] for d in dates] == ["2026-08-30", "2026-08-28"]


def test_router_summary_counts_ng_slots_and_ok(archive_root):
    body = camera_archive.archive_summary("CAM-01", "2026-08-30", _user=USER)
    assert body == {"ng_total": 2, "ok_total": 2, "slots": [{"slot": 1, "count": 2}]}


def test_router_summary_rejects_a_malformed_date(archive_root):
    with pytest.raises(HTTPException) as exc:
        camera_archive.archive_summary("CAM-01", "yesterday", _user=USER)
    assert exc.value.status_code == 400


def test_router_page_reports_the_next_offset(archive_root):
    page = camera_archive.archive_frames(
        "CAM-01", "2026-08-28", verdict="ng", slot=1, offset=0, limit=2, _user=USER)
    assert (page["total"], len(page["items"]), page["next_offset"]) == (3, 2, 2)
    last = camera_archive.archive_frames(
        "CAM-01", "2026-08-28", verdict="ng", slot=1, offset=2, limit=2, _user=USER)
    assert last["next_offset"] is None


def test_router_ng_without_a_slot_is_a_400(archive_root):
    with pytest.raises(HTTPException) as exc:
        camera_archive.archive_frames(
            "CAM-01", "2026-08-28", verdict="ng", slot=None, offset=0, limit=10, _user=USER)
    assert exc.value.status_code == 400


def test_router_unknown_day_is_an_empty_page(archive_root):
    page = camera_archive.archive_frames(
        "CAM-01", "2026-08-29", verdict="ng", slot=1, offset=0, limit=10, _user=USER)
    assert page["total"] == 0 and page["items"] == [] and page["next_offset"] is None


def test_router_image_of_a_missing_frame_is_a_404(archive_root):
    with pytest.raises(HTTPException) as exc:
        camera_archive.archive_frame_image(
            "CAM-01", "2026-08-28", "1-00000000", verdict="ng", slot=1, _user=USER)
    assert exc.value.status_code == 404


@pytest.mark.skipif(Image is None, reason="Pillow not installed")
def test_router_image_is_served_with_the_immutable_cache_header(archive_root):
    items = camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1)[1]
    resp = camera_archive.archive_frame_image(
        "CAM-01", "2026-08-28", items[0].id, verdict="ng", slot=1, _user=USER)
    assert resp.media_type == "image/png"
    assert "immutable" in resp.headers["cache-control"]


# --- batched thumbnails ----------------------------------------------------------
def _batch(archive_root, ids, **overrides):
    body = camera_archive.ThumbBatchIn(
        code="CAM-01", date="2026-08-28", verdict="ng", slot=1, ids=ids, **overrides)
    return camera_archive.archive_thumbs(body, _user=USER)


@pytest.mark.skipif(Image is None, reason="Pillow not installed")
def test_batch_returns_one_jpeg_per_id_in_one_response(archive_root):
    ids = [m.id for m in camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1)[1]]
    out = _batch(archive_root, ids)
    assert [i["id"] for i in out["items"]] == ids
    assert out["missing"] == []
    assert all(i["mime"] == "image/jpeg" and i["data"] for i in out["items"])


@pytest.mark.skipif(Image is None, reason="Pillow not installed")
def test_batch_reports_unknown_ids_as_missing_not_as_an_error(archive_root):
    good = camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1)[1][0].id
    out = _batch(archive_root, [good, "1-00000000"])
    assert [i["id"] for i in out["items"]] == [good]
    assert out["missing"] == ["1-00000000"]


@pytest.mark.skipif(Image is None, reason="Pillow not installed")
def test_batch_collapses_duplicate_ids(archive_root):
    good = camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1)[1][0].id
    out = _batch(archive_root, [good, good, good])
    assert len(out["items"]) == 1


def test_batch_reports_undecodable_files_as_missing(archive_root):
    # Re-stamp one file with bytes that sniff as PNG but do not decode.
    day = archive_root / "CAM-01" / "NG" / "2026-08-28" / "defect_1"
    _stamp(day, (("a 1.png", 1_700_000_100),), data=FAKE_PNG)
    camera_files.clear_day_cache()
    ids = [m.id for m in camera_files.list_day_frames("CAM-01", "2026-08-28", "ng", 1)[1]]
    out = _batch(archive_root, ids)
    assert len(out["missing"]) == 1 and len(out["items"]) == 2


def test_batch_is_capped(archive_root):
    ids = [f"{n:x}-00000000" for n in range(camera_archive.MAX_BATCH + 1)]
    with pytest.raises(ValidationError):
        camera_archive.ThumbBatchIn(code="CAM-01", date="2026-08-28", ids=ids, slot=1)


def test_batch_refuses_a_malformed_id(archive_root):
    with pytest.raises(HTTPException) as exc:
        _batch(archive_root, ["../../etc"])
    assert exc.value.status_code == 400


def test_batch_ng_without_a_slot_is_a_400(archive_root):
    body = camera_archive.ThumbBatchIn(code="CAM-01", date="2026-08-28", ids=["1-00000000"])
    with pytest.raises(HTTPException) as exc:
        camera_archive.archive_thumbs(body, _user=USER)
    assert exc.value.status_code == 400
