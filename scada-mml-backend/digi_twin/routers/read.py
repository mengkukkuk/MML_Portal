"""Portal-facing reads (any signed-in user) and the two operator actions."""
from datetime import datetime

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from .. import devices, events, layouts, overview, pool, results, skus
from auth import get_current_user, require_operator_or_admin
from licensing import require_valid_license

router = APIRouter(
    prefix="/api/digital-twin",
    tags=["digital-twin"],
    dependencies=[Depends(require_valid_license), Depends(get_current_user)],
)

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


@router.get("/layouts/{layout_id}")
def get_layout(layout_id: int):
    with pool.connection() as conn:
        return layouts.get_layout(conn, layout_id)
