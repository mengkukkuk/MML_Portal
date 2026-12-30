"""Portal-facing reads (any signed-in user) and the two operator actions."""
import logging
import threading
import zlib
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime, timezone
from time import monotonic
from urllib.parse import quote, urlencode

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse, Response

import camera_thumbs

from .. import camera_params, devices, events, layouts, live_images, models, overview, plants, pool, results, skus
from auth import get_current_user, require_operator_or_admin
from licensing import require_valid_license

router = APIRouter(
    prefix="/api/digital-twin",
    tags=["digital-twin"],
    dependencies=[Depends(require_valid_license), Depends(get_current_user)],
)

logger = logging.getLogger("mml-api.digi_twin")
# A new picture is decoded once before it is shown, and many cameras can have one at the same time.
_frames_pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="twin-frames")

# Finding the newest picture lists the whole day folder, which can hold thousands of files. Pages
# poll every 2 s on the same clock tick, so viewers of one camera share one look at its folder.
_SHARED_FOR_S = 1.0
_looks: dict[str, tuple[float, Future]] = {}
_looks_lock = threading.Lock()

_LAYER = Query("Station_Image", pattern=r"^[A-Za-z0-9_.-]{1,48}$")


@router.get("/overview")
def get_overview(line: str | None = None, hours: int = Query(12, ge=1, le=168)):
    """Everything the Overview page draws in one call: line KPIs, every device's live
    state, an hourly yield trend and the latest events."""
    with pool.connection() as conn:
        return overview.overview(conn, line, hours)


@router.get("/lines")
def get_lines():
    with pool.connection() as conn:
        return {"lines": devices.list_lines(conn)}


@router.get("/plants")
def get_plants():
    """The whole Region > Factory > Branch > line > scene tree, as flat lists."""
    with pool.connection() as conn:
        return plants.catalog(conn)


@router.get("/stations")
def get_stations():
    """The plant tree with each scene's cameras and machine cards, for the Live stations page."""
    with pool.connection() as conn:
        return plants.stations(conn)


@router.get("/devices")
def get_devices(line: str | None = None):
    with pool.connection() as conn:
        line_row = devices.get_line(conn, line) if line else None
        return {"devices": overview.live_devices(conn, line_row["id"] if line_row else None)}


@router.get("/devices/{code}/live")
def get_device_live(code: str):
    with pool.connection() as conn:
        return overview.device_live(conn, code)


@router.get("/devices/{code}/results")
def get_results(code: str, limit: int = Query(50, ge=1, le=200), before_id: int | None = None):
    with pool.connection() as conn:
        devices.get_device(conn, code)
        return {"results": results.list_results(conn, code, limit, before_id)}


@router.get("/results/{result_id}/image")
def get_result_image(result_id: int, layer: str = _LAYER):
    with pool.connection() as conn:
        data, mime = results.get_image(conn, result_id, layer)
    # A frame never changes once stored, so the browser may keep it.
    return Response(content=data, media_type=mime, headers={"Cache-Control": "private, max-age=3600"})


@router.get("/devices/{code}/readings")
def get_readings(code: str, tag: str | None = None, start: datetime | None = None,
                 end: datetime | None = None, limit: int = Query(1000, ge=1, le=5000)):
    with pool.connection() as conn:
        devices.get_device(conn, code)
        return {"readings": results.list_readings(conn, code, tag, start, end, limit)}


@router.get("/events")
def get_events(line: str | None = None, device: str | None = None, open_only: bool = False,
               limit: int = Query(100, ge=1, le=500)):
    with pool.connection() as conn:
        return {"events": events.list_events(conn, line_code=line, device_code=device,
                                             open_only=open_only, limit=limit)}


@router.post("/events/{event_id}/ack")
def ack_event(event_id: int, user: dict = Depends(require_operator_or_admin)):
    with pool.connection() as conn:
        return events.ack_event(conn, event_id, user["username"])


@router.post("/devices/{code}/reset-counters")
def reset_counters(code: str, _user: dict = Depends(require_operator_or_admin)):
    """The inspection panel's Reset button: zero pass/fail; history is kept."""
    with pool.connection() as conn:
        results.reset_counters(conn, code)
    return {"ok": True}


# --- engineering-setup reads ------------------------------------------------
@router.get("/skus")
def get_skus():
    with pool.connection() as conn:
        return {"skus": skus.list_skus(conn)}


@router.get("/devices/{code}/recipes")
def get_recipes(code: str):
    with pool.connection() as conn:
        dev = devices.get_device(conn, code)
        return {"recipes": skus.list_recipes(conn, dev["id"])}


@router.get("/devices/{code}/parameters")
def get_parameters(code: str, sku: str | None = None):
    """Definitions plus the value in force for `sku` (the line's active SKU when omitted)."""
    with pool.connection() as conn:
        dev = devices.get_device(conn, code)
        if sku is None:
            sku = devices.get_line(conn, dev["line_code"])["active_sku_code"]
        return {"device": code, "sku": sku, "config_version": dev["config_version"],
                "parameters": skus.list_params(conn, dev["id"], sku)}


# --- layouts ----------------------------------------------------------------
@router.get("/lines/{line}/layouts")
def get_layouts(line: str):
    with pool.connection() as conn:
        return {"layouts": layouts.list_layouts(conn, line)}


@router.get("/layouts/{layout_id}/objects/{object_id}/params")
def get_camera_params(layout_id: int, object_id: str):
    """The parameters bound to one camera of a scene. What is read comes from the stored scene."""
    with pool.connection() as conn:
        spec = camera_params.stored_config(conn, layout_id, object_id)
    return camera_params.read(spec)


@router.get("/layouts/{layout_id}")
def get_layout(layout_id: int):
    with pool.connection() as conn:
        return layouts.get_layout(conn, layout_id)


# --- camera image folders ----------------------------------------------------
# Files a camera's own folder holds, newest first. Read-only; the client names a folder,
# a day and a file, and live_images matches each against a real listing.
def _frame_url(frame: live_images.Frame, *, thumb: bool = False) -> str:
    query = {"day": frame.day, "name": frame.name, "v": frame.mtime_ns}
    if thumb:
        query["thumb"] = 1
    return f"/digital-twin/image-folders/{quote(frame.folder, safe='')}/file?{urlencode(query)}"


def _taken_at(frame: live_images.Frame) -> str:
    return datetime.fromtimestamp(frame.mtime_ns / 1e9, tz=timezone.utc).isoformat()


def _frame_json(frame: live_images.Frame) -> dict:
    return {"folder": frame.folder, "day": frame.day, "name": frame.name, "size": frame.size,
            "taken_at": _taken_at(frame), "mtime_ns": frame.mtime_ns, "url": _frame_url(frame)}


def _folder_or_404(folder: str) -> None:
    if live_images.resolve_folder(folder) is None:
        raise HTTPException(404, "Image folder not found")


@router.get("/image-folders/{folder}/latest")
def latest_frame(folder: str):
    """The newest usable image of a camera's folder. Never cached: this is the live picture."""
    frame = live_images.latest(folder)
    if frame is None:
        _folder_or_404(folder)  # "folder not found" is worded differently from "folder is empty"
        raise HTTPException(404, "No image yet")
    return JSONResponse(_frame_json(frame), headers={"Cache-Control": "no-store"})


def _latest_or_reason(folder: str) -> dict:
    """What `latest_frame` answers for one folder, as data. One bad folder never costs the others."""
    try:
        frame = live_images.latest(folder)
        if frame is not None:
            return {"status": 200, "frame": _frame_json(frame)}
        missing = live_images.resolve_folder(folder) is None
        return {"status": 404, "detail": "Image folder not found" if missing else "No image yet"}
    except Exception:  # noqa: BLE001
        logger.exception("newest picture of a camera folder could not be read")
        return {"status": 500, "detail": "The folder could not be read"}


def _shared_look(folder: str) -> Future:
    key, now = folder.casefold(), monotonic()
    with _looks_lock:
        started, look = _looks.get(key, (0.0, None))
        if look is None or (look.done() and now - started > _SHARED_FOR_S):
            if len(_looks) > 2000:  # names come from the client: never let them pile up
                _looks.clear()
            look = _frames_pool.submit(_latest_or_reason, folder)
            _looks[key] = (now, look)
        return look


@router.post("/image-folders/latest")
def latest_frames(body: models.FoldersIn):
    """The newest image of many folders at once, in the order asked. Reads only."""
    return {"results": [look.result() for look in [_shared_look(f) for f in body.folders]]}


@router.get("/image-folders/{folder}/days")
def image_days(folder: str):
    _folder_or_404(folder)
    return {"days": live_images.list_days(folder)}


@router.get("/image-folders/{folder}/images")
def image_frames(folder: str, day: str, limit: int = Query(50, ge=1, le=live_images.MAX_PAGE),
                 offset: int = Query(0, ge=0)):
    _folder_or_404(folder)
    frames, total = live_images.list_frames(folder, day, limit, offset)
    if total == 0:  # an unknown day, or one with nothing in it
        raise HTTPException(404, "No images for that day")
    return {"images": [{**_frame_json(f), "thumb_url": _frame_url(f, thumb=True)} for f in frames],
            "total": total}


@router.get("/image-folders/{folder}/file")
def image_file(folder: str, day: str, name: str, thumb: bool = False,
               width: int = Query(camera_thumbs.DEFAULT_WIDTH, ge=1, le=4096)):
    try:
        data, mime = live_images.read_frame(folder, day, name)
    except live_images.FrameNotFound:
        raise HTTPException(404, "No such image") from None
    if not thumb:
        return Response(content=data, media_type=mime, headers={"Cache-Control": "no-store"})
    width = camera_thumbs.clamp_width(width)
    # Keyed by content, so a file replaced in place under the same name is never served stale.
    key = ("twin", folder.casefold(), day, name.casefold(), zlib.crc32(data), width)
    small = camera_thumbs.get_or_make(key, lambda: camera_thumbs.make_thumbnail(data, width))
    if small is None:  # no preview possible: the original is the fallback
        return Response(content=data, media_type=mime, headers={"Cache-Control": "no-store"})
    return Response(content=small, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})
