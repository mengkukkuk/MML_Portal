"""Inspection frame files: validate, store, and read back by relative path.

The only module that touches DIGI_TWIN_IMAGE_ROOT. Callers hand it a device code
and a result id and get a relative path back; they never build a path from client
input, and ``open_relative`` refuses anything that resolves outside the root.
"""
import base64
import binascii
import io
import os
import re
from dataclasses import dataclass
from datetime import datetime, timezone

from PIL import Image, UnidentifiedImageError

from . import settings

_MAGIC = (
    (b"\xff\xd8\xff", "image/jpeg", "jpg"),
    (b"\x89PNG\r\n\x1a\n", "image/png", "png"),
    (b"BM", "image/bmp", "bmp"),
)


LAYER_RE = re.compile(r"^[A-Za-z0-9_.-]{1,48}$")


class ImageError(ValueError):
    """Bad image; ``status`` is the HTTP code the router should answer with."""

    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.status = status


def decode_base64(data: str) -> bytes:
    # Reject on the encoded length first so a huge string is never decoded.
    if len(data) > (settings.MAX_IMAGE_BYTES * 4) // 3 + 8:
        raise ImageError("Image too large", 413)
    try:
        return base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as e:
        raise ImageError("Image is not valid base64") from e


def inspect(data: bytes) -> tuple[str, str, int | None, int | None]:
    """(mime, extension, width, height) of an image, by magic bytes — never by a
    client-declared type. Raises ImageError (413 too large, 415 unsupported type)."""
    if len(data) > settings.MAX_IMAGE_BYTES:
        raise ImageError("Image too large", 413)
    for magic, mime, ext in _MAGIC:
        if data.startswith(magic):
            break
    else:
        raise ImageError("Unsupported image type (JPEG, PNG or BMP only)", 415)
    try:
        with Image.open(io.BytesIO(data)) as im:
            return mime, ext, im.width, im.height
    except (UnidentifiedImageError, OSError):
        raise ImageError("Image is corrupt", 415) from None


def store(device_code: str, result_id: int, layer: str, data: bytes, ext: str) -> str:
    """Write the frame and return its path relative to the image root."""
    day = datetime.now(timezone.utc).strftime("%Y%m%d")
    rel = os.path.join(device_code, day, f"{result_id}_{layer}.{ext}")
    full = os.path.join(settings.IMAGE_ROOT, rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "wb") as fh:
        fh.write(data)
    return rel.replace("\\", "/")


def read(rel_path: str) -> bytes | None:
    """Bytes of a stored frame, or None if it is missing or outside the root."""
    root = os.path.realpath(settings.IMAGE_ROOT)
    full = os.path.realpath(os.path.join(root, rel_path))
    try:
        if os.path.commonpath([root, full]) != root:
            return None
    except ValueError:  # different drives on Windows
        return None
    try:
        with open(full, "rb") as fh:
            return fh.read()
    except OSError:
        return None


@dataclass(frozen=True)
class Prepared:
    """A validated frame, ready to be written once its result row exists."""
    layer: str
    data: bytes
    mime: str
    ext: str
    width: int | None
    height: int | None


def prepare(layer: str, data: bytes) -> Prepared:
    if not LAYER_RE.match(layer):
        raise ImageError("Invalid layer name")
    mime, ext, width, height = inspect(data)
    return Prepared(layer, data, mime, ext, width, height)
