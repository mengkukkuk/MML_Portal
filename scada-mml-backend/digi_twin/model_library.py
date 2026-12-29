"""Admin writes to the same static catalog that the scene loads on refresh."""
import json
import math
import os
import struct
import tempfile
import threading
from pathlib import Path
from uuid import uuid4

import config
from .errors import Conflict, Invalid, NotFound, WriteFailed
from .layout_doc import TYPES

MAX_BYTES = 80 * 1024 * 1024
BUILTIN_GROUPS = {**{kind: kind for kind in TYPES}, "utilities": "machine", "display": "machine"}
_lock = threading.Lock()


def library_root():
    override = os.getenv("DIGI_TWIN_MODEL_ROOT")
    if override:
        return Path(override)
    base = Path(__file__).resolve().parents[2]
    for folder in (Path(config.STATIC_DIR), base / "static", base / "scada-frontend" / "public"):
        if (folder / "digital-twin" / "models.json").is_file():
            return folder / "digital-twin"
    raise WriteFailed("Cannot locate models.json. Set DIGI_TWIN_MODEL_ROOT to the served library folder.")


def validate_glb(data):
    if len(data) > MAX_BYTES:
        raise Invalid("GLB files are limited to 80 MiB.")
    try:
        magic, version, length, n, kind = struct.unpack_from("<4sIII4s", data)
        if (magic, version, length, kind) != (b"glTF", 2, len(data), b"JSON") or n % 4:
            raise ValueError
        doc = json.loads(data[20:20+n].decode("utf-8"))
        binary, tag = struct.unpack_from("<I4s", data, 20+n)
        if tag != b"BIN\x00" or not binary or 28+n+binary != length:
            raise ValueError
        if doc["asset"]["version"] != "2.0" or not doc["meshes"][0]["primitives"]:
            raise ValueError
        if any("uri" in item for key in ("buffers", "images") for item in doc.get(key, [])):
            raise Invalid("Embed all textures and buffers in the GLB.")
        if set(doc.get("extensionsRequired", [])) & {"KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_texture_basisu"}:
            raise Invalid("Export without Draco, Meshopt or KTX2 compression.")
    except Invalid:
        raise
    except (struct.error, ValueError, KeyError, IndexError, TypeError, RecursionError) as exc:
        raise Invalid("Choose a valid binary glTF 2.0 model with embedded geometry.") from exc


def _read(path):
    try:
        catalog = json.loads(path.read_text(encoding="utf-8-sig"))
        groups = catalog["categories"]
        if not isinstance(groups, list):
            raise ValueError
        for group in groups:
            if not group["name"].strip() or group["type"] not in TYPES or not isinstance(group["models"], list):
                raise ValueError
            if any(not isinstance(m, dict) for m in group["models"]):
                raise ValueError
        return catalog
    except (ValueError, TypeError, KeyError, AttributeError) as exc:
        raise Invalid("Fix the invalid category or JSON in models.json before editing.") from exc


def _save(path, catalog):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        temp = Path(tmp.name)
    try:
        temp.write_text(json.dumps(catalog, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf8")
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def update(category, kind, *, name=None, size=None, data=None):
    """Create a category, or add an asset to an existing or built-in category."""
    category = category.strip()
    if not 1 <= len(category) <= 80 or kind not in TYPES:
        raise Invalid("Choose a category name and a supported behaviour.")
    if data is not None:
        validate_glb(data)
        name = (name or "").strip()
        if not 1 <= len(name) <= 100:
            raise Invalid("Enter a model name up to 100 characters.")
        if not size or len(size) != 3 or not all(math.isfinite(v) and v > 0 for v in size):
            raise Invalid("Enter three positive dimensions in metres.")
    try:
        with _lock:
            root = library_root()
            path = root / "models.json"
            catalog = _read(path)
            groups = catalog["categories"]
            key = category.casefold()
            group = next((g for g in groups if g["name"].strip().casefold() == key), None)
            if data is None and (group or key in BUILTIN_GROUPS):
                raise Conflict("That category already exists.")
            if (group and group["type"] != kind) or (key in BUILTIN_GROUPS and BUILTIN_GROUPS[key] != kind):
                raise Conflict("Category behaviour does not match. Refresh and try again.")
            if not group:
                if data is not None and key not in BUILTIN_GROUPS:
                    raise Invalid("Create the category before uploading.")
                group = {"name": category, "type": kind, "models": []}
                groups.append(group)
            if data is None:
                _save(path, catalog)
                return catalog
            if any(str(m.get("name", "")).strip().casefold() == name.casefold() for m in group["models"]):
                raise Conflict("A model with this name already exists in the category.")
            # Never turn a client filename or category label into a filesystem path.
            folder = root / "uploads"
            if folder.resolve().parent != root.resolve():
                raise Invalid("Invalid upload directory.")
            folder.mkdir(exist_ok=True)
            uid = uuid4().hex
            asset = folder / (uid + ".glb")
            group["models"].append({"id": uid, "name": name, "size": size, "file": "uploads/" + asset.name})
            stream = asset.open("xb")
            try:
                with stream:
                    stream.write(data)
                _save(path, catalog)
            except Exception:
                asset.unlink(missing_ok=True)
                raise
            return catalog
    except OSError as exc:
        raise WriteFailed("Cannot write the model library. Check the API service folder permissions.") from exc


# --- light versions ---------------------------------------------------------
# An uploaded model may have a smaller copy, made in the admin's browser. "file" is always the one
# scenes load; "original" is there only while a light copy is in use.
def _upload_path(root, file):
    """The path of an uploaded asset, or None for a built-in one or anything outside uploads/."""
    folder = (root / "uploads").resolve()
    path = (root / str(file)).resolve()
    return path if folder.parent == root.resolve() and path.parent == folder else None


def _find(catalog, model_id):
    for group in catalog["categories"]:
        for model in group["models"]:
            if model.get("id") == model_id:
                return model
    raise NotFound("That model is no longer in the library.")


def set_light(model_id, data):
    """Scenes load `data` from now on; the uploaded original stays beside it."""
    validate_glb(data)
    try:
        with _lock:
            root = library_root()
            path = root / "models.json"
            catalog = _read(path)
            model = _find(catalog, model_id)
            if _upload_path(root, model.get("file")) is None:
                raise Conflict("Only uploaded models can have a light version.")
            if "original" in model:
                raise Conflict("This model already uses a light version. Refresh the page.")
            # Always a new name: browsers keep these files for a year.
            asset = root / "uploads" / (uuid4().hex + ".glb")
            model["original"], model["file"] = model["file"], "uploads/" + asset.name
            stream = asset.open("xb")
            try:
                with stream:
                    stream.write(data)
                _save(path, catalog)
            except Exception:
                asset.unlink(missing_ok=True)
                raise
            return catalog
    except OSError as exc:
        raise WriteFailed("Cannot write the model library. Check the API service folder permissions.") from exc


def use_original(model_id):
    """Scenes load the uploaded original again; the light copy is deleted."""
    try:
        with _lock:
            root = library_root()
            path = root / "models.json"
            catalog = _read(path)
            model = _find(catalog, model_id)
            if "original" not in model:
                raise Conflict("This model already uses its original. Refresh the page.")
            original = _upload_path(root, model["original"])
            if original is None or not original.is_file():
                raise Conflict("The original file is missing on the server, so the light version stays.")
            light = _upload_path(root, model["file"])
            model["file"] = model.pop("original")
            _save(path, catalog)
    except OSError as exc:
        raise WriteFailed("Cannot write the model library. Check the API service folder permissions.") from exc
    if light and light != original:
        try:
            light.unlink(missing_ok=True)
        except OSError:
            pass  # The switch is saved; a leftover file is only disk space.
    return catalog


def uploaded():
    """The uploaded models with their sizes on disk (None when a file is missing)."""
    root = library_root()

    def size(file):
        path = _upload_path(root, file)
        try:
            return path.stat().st_size if path else None
        except OSError:
            return None

    return [{"id": m.get("id"), "name": m.get("name"), "category": g["name"], "file": m["file"],
             "bytes": size(m["file"]), "light": "original" in m, "original_bytes": size(m["original"]) if "original" in m else None}
            for g in _read(root / "models.json")["categories"] for m in g["models"]
            if _upload_path(root, m.get("file"))]
