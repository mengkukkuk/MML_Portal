"""Admin-only configuration: lines, devices (and their keys), SKUs, recipes,
parameters ("Apply"), and the 3D layouts."""
from fastapi import APIRouter, Depends, Form, Response, UploadFile

from .. import model_library

from .. import camera_params, devices, keys, layout_doc, layouts, live_images, plant_write, plants, pool, setup_targets, skus
from ..errors import Conflict, Invalid, NotFound, WriteFailed
from ..models import (
    ActiveSkuIn, AssignLinesIn, CameraParamsProbeIn, CameraParamsWriteIn, DeviceIn, DevicePatch, LayoutCreate, LayoutSave,
    LineIn, NameIn, ParamDefsIn, ParamValuesIn, PlantGroupIn, RecipeIn, SetupTargetIn, SkuIn, SkuPatch, WriteRequest,
)
from auth import require_admin
from licensing import require_valid_license

router = APIRouter(
    prefix="/api/digital-twin",
    tags=["digital-twin-config"],
    dependencies=[Depends(require_valid_license)],
)


@router.post("/model-categories", status_code=201)
def create_model_category(category: str = Form(), kind: str = Form(), _admin: dict = Depends(require_admin)):
    return model_library.update(category, kind)


@router.post("/models", status_code=201)
def upload_model(file: UploadFile, category: str = Form(), kind: str = Form(), name: str = Form(),
                 size: list[float] = Form(), _admin: dict = Depends(require_admin)):
    if not (file.filename or "").lower().endswith(".glb"):
        raise Invalid("Choose a .glb file.")
    return model_library.update(category, kind, name=name, size=size,
                                data=file.file.read(model_library.MAX_BYTES + 1))


@router.get("/models")
def list_uploaded_models(_admin: dict = Depends(require_admin)):
    return {"models": model_library.uploaded()}


@router.put("/models/{model_id}/light")
def put_light_model(model_id: str, file: UploadFile, _admin: dict = Depends(require_admin)):
    return model_library.set_light(model_id, file.file.read(model_library.MAX_BYTES + 1))


@router.delete("/models/{model_id}/light")
def delete_light_model(model_id: str, _admin: dict = Depends(require_admin)):
    return model_library.use_original(model_id)


# --- lines & devices --------------------------------------------------------
@router.post("/lines", status_code=201)
def create_line(body: LineIn, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        plants.check_branch(conn, body.branch_id)
        return devices.create_line(conn, body.code, body.name, body.branch_id)


@router.patch("/lines/{line}")
def rename_line(line: str, body: NameIn, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        return devices.rename_line(conn, line, body.name)


@router.delete("/lines/{line}", status_code=204)
def delete_line(line: str, _admin: dict = Depends(require_admin)):
    """Only an empty line: 409 while it has scenes or devices."""
    with pool.connection() as conn:
        devices.delete_line(conn, line)
    return Response(status_code=204)


@router.post("/plant-groups", status_code=201)
def create_plant_group(body: PlantGroupIn, _admin: dict = Depends(require_admin)):
    """Add a region (no parent), a factory (in a region) or a branch (in a factory)."""
    with pool.connection() as conn:
        return plants.create_group(conn, body.parent_id, body.name)


@router.patch("/plant-groups/{group_id}")
def rename_plant_group(group_id: int, body: NameIn, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        return plants.rename_group(conn, group_id, body.name)


@router.delete("/plant-groups/{group_id}", status_code=204)
def delete_plant_group(group_id: int, _admin: dict = Depends(require_admin)):
    """Only an empty group: 409 while anything is in it."""
    with pool.connection() as conn:
        plants.delete_group(conn, group_id)
    return Response(status_code=204)


@router.post("/plant-groups/assign-lines", status_code=204)
def assign_lines(body: AssignLinesIn, _admin: dict = Depends(require_admin)):
    """Move lines to a branch; `branch_id` null takes them out of any."""
    with pool.connection() as conn:
        plants.assign_lines(conn, body.lines, body.branch_id)
    return Response(status_code=204)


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


# --- camera parameters (bound columns of one plant row) ----------------------
@router.post("/camera-params/probe")
def probe_camera_params(body: CameraParamsProbeIn, _admin: dict = Depends(require_admin)):
    """Columns, types and current values, for choosing a camera's parameters."""
    return camera_params.probe(body.datasource_id, body.table, [r.model_dump() for r in body.rows])


@router.put("/layouts/{layout_id}/objects/{object_id}/params")
def put_camera_params(layout_id: int, object_id: str, body: CameraParamsWriteIn,
                      admin: dict = Depends(require_admin)):
    """Write edited values into the matched row. Logged whether it works or not."""
    with pool.connection() as conn:
        spec = camera_params.stored_config(conn, layout_id, object_id)
    changes = [c.model_dump() for c in body.changes]

    def log(ok: bool, message: str, old: dict, new: dict) -> None:
        with pool.connection() as c:
            camera_params.log_write(c, layout_id=layout_id, object_id=object_id, user=admin["username"],
                                    config=spec, row_key=body.row_key, old=old, new=new, ok=ok, message=message)

    try:
        result = camera_params.write(spec, body.row_key, changes)
    except (Conflict, Invalid, WriteFailed) as e:
        log(False, str(e), {c["column"]: c["old"] for c in changes}, {c["column"]: c["new"] for c in changes})
        raise
    log(True, "Written", result["old"], result["new"])
    return {"written": True, **result}


# --- camera image folders ---------------------------------------------------
@router.get("/image-folders")
def list_image_folders(_admin: dict = Depends(require_admin)):
    """Folder names under the image root, for the editor's picker. Names only: the root's
    own path is never sent to the browser."""
    return {"folders": live_images.list_folders()}

# --- data source target (mirror a camera's values into one plant row) ---------
@router.get("/datasources/{ds_id}/tables")
def datasource_tables(ds_id: int, _admin: dict = Depends(require_admin)):
    return {"tables": plant_write.list_tables(ds_id)}


@router.get("/datasources/{ds_id}/tables/{table}/columns")
def datasource_columns(ds_id: int, table: str, _admin: dict = Depends(require_admin)):
    return {"columns": plant_write.list_columns(ds_id, table)}


@router.get("/devices/{code}/setup-target")
def get_setup_target(code: str, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        dev = devices.get_device(conn, code)
        target = setup_targets.get_target(conn, dev["id"])
        writes = setup_targets.list_writes(conn, dev["id"], 10)
    missing = False
    if target is not None:
        try:
            missing = plant_write._datasource(target["datasource_id"]) is None
        except Exception:  # the app database being down is not "the source was deleted"
            missing = False
    return {"target": target, "writes": writes, "source_missing": missing}


@router.put("/devices/{code}/setup-target")
def put_setup_target(code: str, body: SetupTargetIn, admin: dict = Depends(require_admin)):
    plant_write.check_source(body.datasource_id)
    with pool.connection() as conn:
        dev = devices.get_device(conn, code)
        return setup_targets.put_target(conn, dev["id"], body.model_dump(), admin["username"])


@router.delete("/devices/{code}/setup-target", status_code=204)
def delete_setup_target(code: str, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        dev = devices.get_device(conn, code)
        setup_targets.delete_target(conn, dev["id"])
    return Response(status_code=204)


def _write_inputs(conn, code: str, sku: str):
    """Everything a write needs, read from the twin's own tables - never from the request."""
    dev = devices.get_device(conn, code)
    target = setup_targets.get_target(conn, dev["id"])
    if target is None:
        raise NotFound(f"Camera '{code}' has no data source target")
    skus.get_sku(conn, sku)  # NotFound for an unknown SKU
    values = {p["key"]: float(p["value"]) for p in skus.list_params(conn, dev["id"], sku)}
    recipe = next(({"recipe_id": r["recipe_id"], "recipe_label": r["recipe_label"]}
                   for r in skus.list_recipes(conn, dev["id"]) if r["sku"] == sku), None)
    return dev, target, values, recipe


@router.post("/devices/{code}/setup-target/preview")
def preview_setup_target(code: str, body: WriteRequest, _admin: dict = Depends(require_admin)):
    with pool.connection() as conn:
        _dev, target, values, recipe = _write_inputs(conn, code, body.sku)
    return plant_write.preview(target, values=values, sku=body.sku, recipe=recipe)


@router.post("/devices/{code}/setup-target/write")
def write_setup_target(code: str, body: WriteRequest, admin: dict = Depends(require_admin)):
    """Write the SKU's stored values into the one mapped row. Logged whether it works or not."""
    with pool.connection() as conn:
        dev, target, values, recipe = _write_inputs(conn, code, body.sku)

    def log(ok: bool, message: str, old=None, new=None) -> None:
        with pool.connection() as c:
            setup_targets.log_write(c, dev["id"], user=admin["username"], target=target, sku=body.sku,
                                    old=old or {}, new=new or {}, ok=ok, message=message)

    try:
        result = plant_write.execute(target, values=values, sku=body.sku, recipe=recipe)
    except (Invalid, WriteFailed) as e:
        log(False, str(e))
        raise
    log(True, "Written", result["old"], result["new"])
    return {"written": True, **result}

