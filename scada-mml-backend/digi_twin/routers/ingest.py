"""Device-facing endpoints: devices POST what they measured, and pull their config.

Authenticated by a per-device key in `X-Device-Key` (NOT the portal JWT). Not gated
by the portal licence: a device must keep recording even while a user-facing licence
problem is being fixed.
"""
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from starlette.concurrency import run_in_threadpool

from .. import devices, images, keys, pool, results, settings, skus
from ..models import InspectionIn, ReadingsIn

router = APIRouter(prefix="/api/digital-twin/ingest", tags=["digital-twin-ingest"])


def device_auth(x_device_key: str | None = Header(None, alias="X-Device-Key")) -> dict:
    """Resolve the calling device from its key. 401 unknown/missing, 403 disabled."""
    if not x_device_key:
        raise HTTPException(401, "Missing X-Device-Key", headers={"WWW-Authenticate": "DeviceKey"})
    with pool.connection() as conn:
        device = devices.get_device_by_key_hash(conn, keys.hash_key(x_device_key))
    if device is None or not keys.matches(x_device_key, device.pop("api_key_hash", None)):
        raise HTTPException(401, "Invalid device key", headers={"WWW-Authenticate": "DeviceKey"})
    if not device["enabled"]:
        raise HTTPException(403, "Device is disabled")
    return device


@router.post("/inspection")
def post_inspection(body: InspectionIn, response: Response, device: dict = Depends(device_auth)):
    """Record one inspected part (and optionally its frames, base64-encoded).

    201 for a new result, 200 for a retry of an already-recorded `seq` (nothing changes).
    """
    # Validate every frame before touching the database.
    frames = [
        images.prepare(f.layer, images.decode_base64(f.data_base64)) for f in body.frames
    ]
    with pool.connection() as conn:
        out = results.ingest_inspection(
            conn, device, seq=body.seq, ok=body.ok, serial_number=body.serial_number,
            defect_class=body.defect_class, cycle_time_ms=body.cycle_time_ms,
            measured_at=body.measured_at, outputs=body.outputs, frames=frames,
        )
    response.status_code = 200 if out["duplicate"] else 201
    return out


def _attach(device: dict, seq: int, frame: images.Prepared) -> dict:
    with pool.connection() as conn:
        rid = results.result_id_for_seq(conn, device["id"], seq)
        results.attach_image(conn, device["code"], rid, frame)
        devices.touch_seen(conn, device["id"])
    return {"id": rid, "layer": frame.layer, "bytes": len(frame.data)}


@router.put("/inspection/{seq}/image")
async def put_inspection_image(
    seq: int,
    request: Request,
    layer: str = Query("Station_Image", pattern=r"^[A-Za-z0-9_.-]{1,48}$"),
    device: dict = Depends(device_auth),
):
    """Attach a frame as the raw request body (JPEG/PNG/BMP) to an existing result —
    cheaper than base64 for full-size camera images."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > settings.MAX_IMAGE_BYTES:
        raise images.ImageError("Image too large", 413)
    chunks, total = [], 0
    async for chunk in request.stream():  # stop reading as soon as the cap is passed
        total += len(chunk)
        if total > settings.MAX_IMAGE_BYTES:
            raise images.ImageError("Image too large", 413)
        chunks.append(chunk)
    frame = images.prepare(layer, b"".join(chunks))
    return await run_in_threadpool(_attach, device, seq, frame)


@router.post("/readings")
def post_readings(body: ReadingsIn, device: dict = Depends(device_auth)):
    """A batch of sensor values (number, boolean or text per tag)."""
    with pool.connection() as conn:
        n = results.insert_readings(conn, device["id"], [r.as_row() for r in body.readings])
    return {"stored": n}


@router.get("/config")
def get_config(device: dict = Depends(device_auth)):
    """The configuration this device should run (SKU, recipe, parameters). Also the
    heartbeat: every call refreshes `last_seen_at`. Compare `config_version` with the
    last one applied to know whether anything changed."""
    with pool.connection() as conn:
        devices.touch_seen(conn, device["id"])
        cfg = skus.effective_config(conn, device)
        skus.record_pull(conn, device["id"], cfg["config_version"])
        return cfg
