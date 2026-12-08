"""Browse previous days' inspection images.

The live Monitor rail (cameras.py, `/api/cameras/linked/...`) shows the newest
capture day for a camera registered in the datasource chosen in Settings. This
router is its read-only companion for *earlier* days:

    GET  /api/cameras/archive                              camera folders on disk
    GET  /api/cameras/archive/{code}/dates                 capture days that exist
    GET  /api/cameras/archive/{code}/{date}/summary        per-slot counts for a day
    GET  /api/cameras/archive/{code}/{date}/frames         one page of a day
    GET  /api/cameras/archive/{code}/{date}/frames/id/{fid}/thumb | image
    POST /api/cameras/archive/thumbs                       up to 24 thumbnails at once

Cameras are the folder names under CAMERA_IMAGE_ROOT, so this works whether or
not Settings has a camera source (names and stations are joined in by the client
from /link-options when the codes match). Every filesystem decision lives in
camera_files.py; this module only validates input and shapes responses.

Crowded days are the design constraint. A day can hold tens of thousands of
frames, so listings are paged over a cached per-folder index, a frame is found by
id without rescanning, and thumbnails can be fetched in batches: one round trip
instead of 24, which also keeps clear of the browser's per-host connection cap.
"""
import base64
import re
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

import camera_files
import camera_thumbs
from auth import get_current_user
from cameras import (
    _THUMB_WIDTH,
    _bad,
    _checked_frame,
    _serve_frame_by_id,
    _serve_thumb,
)
from licensing import require_valid_license

router = APIRouter(
    prefix="/api/cameras/archive",
    tags=["camera-archive"],
    dependencies=[Depends(require_valid_license)],
)

# How many thumbnails one POST may ask for. A page is 60 tiles, so a screen fills
# in three batches; the cap keeps one response to a few hundred KB.
MAX_BATCH = 24

_FID = re.compile(r"^[0-9a-f]{1,16}-[0-9a-f]{8}$")


def _guarded(call):
    """Run a camera_files call, turning its ValueError (a malformed argument) into a 400."""
    try:
        return call()
    except ValueError as exc:
        raise _bad(str(exc)) from exc


def _slot_for(verdict: str, slot: int | None) -> int | None:
    """NG frames live under a defect slot; OK frames have none."""
    if verdict == "ng" and slot is None:
        raise _bad("slot is required for NG frames")
    return slot if verdict == "ng" else None


# --- listings --------------------------------------------------------------------
class ArchiveCameraOut(BaseModel):
    code: str


class ArchiveDateOut(BaseModel):
    date: str
    has_ng: bool
    has_ok: bool


class SlotCountOut(BaseModel):
    slot: int
    count: int


class DaySummaryOut(BaseModel):
    ng_total: int
    ok_total: int
    slots: list[SlotCountOut]


class ArchiveFrameOut(BaseModel):
    id: str
    index: int
    captured_at: datetime
    size_bytes: int
    mtime_ns: int


class FramePageOut(BaseModel):
    total: int
    offset: int
    limit: int
    next_offset: int | None = None
    items: list[ArchiveFrameOut]


@router.get("", response_model=list[ArchiveCameraOut])
def archive_cameras(_user: dict = Depends(get_current_user)):
    """Camera codes, from the folder names under the image root."""
    return [{"code": code} for code in camera_files.list_camera_folders()]


@router.get("/{code}/dates", response_model=list[ArchiveDateOut])
def archive_dates(code: str, _user: dict = Depends(get_current_user)):
    """Capture days that exist on disk for one camera, newest first.

    A day with no folder is simply absent; nothing is filled in.
    """
    return [
        {"date": d.date, "has_ng": d.has_ng, "has_ok": d.has_ok}
        for d in camera_files.list_dates(code)
    ]


@router.get("/{code}/{date}/summary", response_model=DaySummaryOut)
def archive_summary(code: str, date: str, _user: dict = Depends(get_current_user)):
    """How many NG frames each defect slot holds that day, and how many OK."""
    counts = _guarded(lambda: camera_files.day_slot_counts(code, date))
    ok_total = _guarded(lambda: camera_files.day_frame_count(code, date, "ok"))
    return {
        "ng_total": sum(counts.values()),
        "ok_total": ok_total,
        "slots": [{"slot": s, "count": n} for s, n in sorted(counts.items())],
    }


@router.get("/{code}/{date}/frames", response_model=FramePageOut)
def archive_frames(
    code: str,
    date: str,
    verdict: str = Query("ng"),
    slot: int | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(60, ge=1, le=camera_files.ARCHIVE_MAX_PAGE),
    _user: dict = Depends(get_current_user),
):
    """One page of a day's frames, newest first. `total` is the whole day."""
    slot = _slot_for(verdict, slot)
    total, items = _guarded(
        lambda: camera_files.list_day_frames(code, date, verdict, slot, offset, limit)
    )
    end = offset + len(items)
    return {
        "total": total,
        "offset": offset,
        "limit": limit,
        "next_offset": end if end < total else None,
        "items": items,
    }


# --- one frame -------------------------------------------------------------------
def _reader(code: str, date: str, verdict: str, slot: int | None, fid: str):
    slot = _slot_for(verdict, slot)
    _guarded(lambda: camera_files.check_archive_args(date, verdict, slot))
    return lambda: camera_files.read_day_frame_by_id(code, date, verdict, slot, fid), slot


@router.get("/{code}/{date}/frames/id/{fid}/thumb")
def archive_frame_thumb(
    code: str, date: str, fid: str,
    verdict: str = Query("ng"), slot: int | None = None,
    width: int = _THUMB_WIDTH, _user: dict = Depends(get_current_user),
):
    read, slot = _reader(code, date, verdict, slot, fid)
    return _serve_thumb(read, ("archive", code.lower(), date, verdict, slot), fid, width)


@router.get("/{code}/{date}/frames/id/{fid}/image")
def archive_frame_image(
    code: str, date: str, fid: str,
    verdict: str = Query("ng"), slot: int | None = None,
    _user: dict = Depends(get_current_user),
):
    read, _slot = _reader(code, date, verdict, slot, fid)
    return _serve_frame_by_id(read, fid)


# --- batched thumbnails ----------------------------------------------------------
class ThumbBatchIn(BaseModel):
    code: str
    date: str
    verdict: str = "ng"
    slot: int | None = None
    ids: list[str] = Field(..., min_length=1, max_length=MAX_BATCH)
    width: int = Field(camera_thumbs.DEFAULT_WIDTH, ge=1, le=4096)


class ThumbOut(BaseModel):
    id: str
    mime: str
    data: str  # base64


class ThumbBatchOut(BaseModel):
    items: list[ThumbOut]
    # Ids that could not be served as a preview (gone, unreadable, not an image,
    # or no Pillow). The client falls back to the single-thumb GET for these.
    missing: list[str]


@router.post("/thumbs", response_model=ThumbBatchOut)
def archive_thumbs(body: ThumbBatchIn, _user: dict = Depends(get_current_user)):
    """Previews for up to MAX_BATCH frames of one day, in one response.

    Reads through the same thumbnail cache the single-frame route uses, so a
    frame fetched either way is generated once.
    """
    if any(not _FID.fullmatch(i) for i in body.ids):
        raise _bad("malformed frame id")
    slot = _slot_for(body.verdict, body.slot)
    _guarded(lambda: camera_files.check_archive_args(body.date, body.verdict, slot))
    width = camera_thumbs.clamp_width(body.width)

    items: list[dict] = []
    missing: list[str] = []
    for fid in dict.fromkeys(body.ids):  # de-duplicated, order kept
        def produce(fid=fid) -> bytes | None:
            try:
                data, _meta = _checked_frame(
                    lambda: camera_files.read_day_frame_by_id(
                        body.code, body.date, body.verdict, slot, fid)
                )
            except HTTPException:
                return None
            return camera_thumbs.make_thumbnail(data, width)

        key = ("archive", body.code.lower(), body.date, body.verdict, slot, fid, width)
        thumb = camera_thumbs.get_or_make(key, produce)
        if thumb is None:
            missing.append(fid)
        else:
            items.append({
                "id": fid,
                "mime": "image/jpeg",
                "data": base64.b64encode(thumb).decode("ascii"),
            })
    return {"items": items, "missing": missing}
