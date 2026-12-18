"""Admin-only configuration: lines, devices (and their keys), SKUs, recipes,
parameters ("Apply"), and the 3D layouts."""
from fastapi import APIRouter, Depends, Response

from .. import devices, keys, layout_doc, layouts, live_images, pool, skus
from ..models import (
    ActiveSkuIn, DeviceIn, DevicePatch, LayoutCreate, LayoutSave, LineIn, ParamDefsIn,
    ParamValuesIn, RecipeIn, SkuIn, SkuPatch,
)
from auth import require_admin
from licensing import require_valid_license

router = APIRouter(
    prefix="/api/digital-twin",
    tags=["digital-twin-config"],
    dependencies=[Depends(require_valid_license)],
)


# --- lines & devices --------------------------------------------------------
@router.post("/lines", status_code=201)
def create_line(body: LineIn, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        return devices.create_line(conn, body.code, body.name)


@router.post("/devices", status_code=201)
def create_device(body: DeviceIn, _admin: dict = Depends(require_admin)):
    """Register a device. The response carries its API key — the only time it is shown."""
    key = keys.new_key()
    with pool.connection() as conn:
        dev = devices.create_device(
            conn, line_code=body.line, code=body.code, name=body.name,
            device_type=body.device_type, ip_address=body.ip_address, port=body.port,
            meta=body.meta, key_hash=keys.hash_key(key),
        )
    return {**dev, "api_key": key}


@router.patch("/devices/{code}")
def update_device(code: str, body: DevicePatch, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        return devices.update_device(conn, code, body.model_dump(exclude_unset=True))


@router.delete("/devices/{code}", status_code=204)
def delete_device(code: str, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        devices.delete_device(conn, code)
    return Response(status_code=204)


@router.post("/devices/{code}/rotate-key")
def rotate_key(code: str, _admin: dict = Depends(require_admin)):
    """Issue a new key; the old one stops working immediately. Shown once."""
    key = keys.new_key()
    with pool.connection() as conn:
        devices.set_key_hash(conn, code, keys.hash_key(key))
    return {"code": code, "api_key": key}


# --- SKUs & recipes ---------------------------------------------------------
@router.post("/skus", status_code=201)
def create_sku(body: SkuIn, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        return skus.create_sku(conn, body.code, body.name, body.description)


@router.patch("/skus/{code}")
def update_sku(code: str, body: SkuPatch, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        return skus.update_sku(conn, code, body.model_dump(exclude_unset=True))


@router.delete("/skus/{code}", status_code=204)
def delete_sku(code: str, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        skus.delete_sku(conn, code)
    return Response(status_code=204)


@router.put("/lines/{line}/active-sku")
def set_active_sku(line: str, body: ActiveSkuIn, _admin: dict = Depends(require_admin)):
    """Switch what the line is running; every device on it is told to re-pull its config."""
    with pool.connection() as conn:
        return skus.set_active_sku(conn, line, body.sku)


@router.put("/devices/{code}/recipes/{sku}")
def set_recipe(code: str, sku: str, body: RecipeIn, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        dev = devices.get_device(conn, code)
        return skus.set_recipe(conn, dev["id"], sku, body.recipe_id, body.recipe_label)


# --- parameters -------------------------------------------------------------
@router.put("/devices/{code}/parameters/defs")
def put_param_defs(code: str, body: ParamDefsIn, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        dev = devices.get_device(conn, code)
        skus.replace_defs(conn, dev["id"], [d.model_dump() for d in body.defs])
        return {"parameters": skus.list_params(conn, dev["id"], None)}


@router.put("/devices/{code}/parameters")
def apply_parameters(code: str, body: ParamValuesIn, admin: dict = Depends(require_admin)):
    """"Apply Parameters": validate against the definitions, store for the SKU, and bump
    the config version so the device re-pulls."""
    with pool.connection() as conn:
        dev = devices.get_device(conn, code)
        version = skus.apply_values(
            conn, dev["id"], body.sku, body.values, admin["username"],
            expected_version=body.expected_version,
        )
    return {"config_version": version}


@router.post("/devices/{code}/parameters/reset")
def reset_parameters(
    code: str, sku: str, expected_version: int | None = None,
    _admin: dict = Depends(require_admin),
):
    """"Reset Defaults" for one SKU."""
    with pool.connection() as conn:
        dev = devices.get_device(conn, code)
        return {"config_version": skus.reset_values(
            conn, dev["id"], sku, expected_version=expected_version)}


# --- layouts ----------------------------------------------------------------
@router.post("/lines/{line}/layouts", status_code=201)
def create_layout(line: str, body: LayoutCreate, admin: dict = Depends(require_admin)):
    layout_doc.validate(body.doc)
    with pool.connection() as conn:
        return layouts.create_layout(conn, line, body.name, body.doc, admin["username"])


@router.put("/layouts/{layout_id}")
def save_layout(layout_id: int, body: LayoutSave, admin: dict = Depends(require_admin)):
    """Save an edit. `revision` must be the one the editor loaded, else 409."""
    layout_doc.validate(body.doc)
    with pool.connection() as conn:
        return layouts.update_layout(
            conn, layout_id, revision=body.revision, doc=body.doc, name=body.name,
            user=admin["username"],
        )


@router.delete("/layouts/{layout_id}", status_code=204)
def delete_layout(layout_id: int, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        layouts.delete_layout(conn, layout_id)
    return Response(status_code=204)


# --- camera image folders ---------------------------------------------------
@router.get("/image-folders")
def list_image_folders(_admin: dict = Depends(require_admin)):
    """Folder names under the image root, for the editor's picker. Names only: the root's
    own path is never sent to the browser."""
    return {"folders": live_images.list_folders()}
