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
from .errors import Conflict, Invalid, WriteFailed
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
