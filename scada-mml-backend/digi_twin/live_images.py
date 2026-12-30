"""Camera image folders of the digital twin: find and read frames, never change them.

Each camera has a folder under ``DIGI_TWIN_IMAGE_ROOT``. Two layouts are understood:

    <root>/<folder>/<yyyymmdd>/<file>     dated   (what the ingest API stores)
    <root>/<folder>/<file>                flat    (files dropped in by another tool)

The newest image is the *live* one; everything older is history the portal may browse
but never alters. This module is the only place the twin touches that folder, so it is
deliberately DB-free and HTTP-free: the traversal battery in
tests/test_digi_twin_live_images.py needs neither PostgreSQL nor a TestClient.

Two rules carry the safety:

**Callers never send a path.** A folder, a day and a file name are each only a *wanted
name*, matched against a real directory listing (case-insensitively, because folders are
typed by people) and replaced by the listing's own spelling. Nothing a client sends is
ever joined into a path, so ``..``, drive letters, reserved device names, alternate data
streams and trailing-dot tricks cannot name anything the listing does not already hold.

**Read-only.** There is no function here that writes, moves or deletes a file, and a test
reads this source to keep it that way. History is kept by construction.

A missing, empty or unreadable root is not an error: every entry point answers "nothing
there", because under NSSM the service account may not be able to read a user-profile path.
"""
import os
import re
import threading
from collections import OrderedDict
from dataclasses import dataclass
from io import BytesIO

from PIL import Image

from . import images, settings

FLAT = "flat"
EXTENSIONS = (".jpg", ".jpeg", ".png", ".bmp")
MAX_PAGE = 100

_DAY_RE = re.compile(r"^\d{8}$")
_MAX_NAME = 128
_BAD_CHARS = frozenset('/\\:\0')
# How far back `latest` looks before giving up: the newest few day folders, and the
# newest few files in them. A folder full of unreadable files must not make every poll
# decode thousands of them.
_DAYS_TO_TRY = 3
_FILES_TO_TRY = 5


class FrameNotFound(LookupError):
    """The folder, day or file asked for is not there (or is not an allowed image)."""


@dataclass(frozen=True)
class Frame:
    folder: str
    day: str
    name: str
    size: int
    mtime_ns: int


# --- listing helpers --------------------------------------------------------
def _root() -> str | None:
    configured = settings.IMAGE_ROOT
    if not configured:
        return None
    try:
        real = os.path.realpath(configured)
        return real if os.path.isdir(real) else None
    except (OSError, ValueError):
        return None


def _clean(wanted) -> bool:
    return (
        isinstance(wanted, str)
        and 0 < len(wanted) <= _MAX_NAME
        and not (_BAD_CHARS & set(wanted))
        and all(ord(c) >= 32 for c in wanted)
        and wanted not in (".", "..")
        and not wanted.endswith((".", " "))
    )


def _scan(parent: str) -> list[os.DirEntry]:
    try:
        with os.scandir(parent) as it:
            return sorted(it, key=lambda e: e.name)
    except (OSError, ValueError):
        return []


def _is_dir(e: os.DirEntry) -> bool:
    try:
        return e.is_dir(follow_symlinks=False)
    except OSError:
        return False


def _is_file(e: os.DirEntry) -> bool:
    try:
        return e.is_file(follow_symlinks=False)
    except OSError:
        return False


def _match(parent: str, wanted, *, want_dir: bool) -> str | None:
    """The listing's own spelling of `wanted` inside `parent`, or None."""
    if not _clean(wanted):
        return None
    keep = _is_dir if want_dir else _is_file
    names = [e.name for e in _scan(parent) if keep(e)]
    if wanted in names:
        return wanted
    folded = wanted.casefold()
    return next((n for n in names if n.casefold() == folded), None)


def _folder_path(folder) -> tuple[str, str] | None:
    """(real folder name, its full path) or None."""
    root = _root()
    if root is None:
        return None
    real = _match(root, folder, want_dir=True)
    return (real, os.path.join(root, real)) if real else None


def _day_path(folder_path: str, day) -> str | None:
    if day == FLAT:
        return folder_path
    if not isinstance(day, str) or not _DAY_RE.match(day):
        return None
    real = _match(folder_path, day, want_dir=True)
    return os.path.join(folder_path, real) if real else None


def _inside_root(full: str) -> bool:
    root = _root()
    if root is None:
        return False
    try:
        return os.path.commonpath([root, os.path.realpath(full)]) == root
    except ValueError:  # another drive on Windows
        return False


def _candidates(directory: str) -> list[tuple[str, int, int]]:
    """(name, size, mtime_ns) of the allowed image files directly in `directory`."""
    out = []
    for e in _scan(directory):
        if not _is_file(e) or not e.name.lower().endswith(EXTENSIONS):
            continue
        try:
            st = e.stat(follow_symlinks=False)
        except OSError:
            continue
        if 0 < st.st_size <= settings.MAX_IMAGE_BYTES:
            out.append((e.name, st.st_size, st.st_mtime_ns))
    return out


def _newest_first(items):
    return sorted(items, key=lambda t: (t[2], t[0]), reverse=True)


# --- does this file really decode -------------------------------------------
_verdicts: "OrderedDict[tuple, bool]" = OrderedDict()
_verdict_lock = threading.Lock()
# Above the number of camera folders one server watches: past it every poll decodes every picture again.
_VERDICT_LIMIT = 2048


def _decodes(path: str, size: int, mtime_ns: int) -> bool:
    """True when the whole file is a readable image. A frame still being written has a
    valid header and a short body; showing it would flash a half picture on the panel.
    The verdict is remembered per (path, modified time, size), so a poll that finds the
    same file again decodes nothing."""
    key = (path, mtime_ns, size)
    with _verdict_lock:
        if key in _verdicts:
            return _verdicts[key]
    try:
        with open(path, "rb") as fh:
            data = fh.read(settings.MAX_IMAGE_BYTES + 1)
        images.inspect(data)
        with Image.open(BytesIO(data)) as im:
            im.load()
        ok = True
    except Exception:  # noqa: BLE001 - any failure means "not a usable image"
        ok = False
    with _verdict_lock:
        _verdicts[key] = ok
        while len(_verdicts) > _VERDICT_LIMIT:
            _verdicts.popitem(last=False)
    return ok


def _day_dirs(folder_path: str) -> list[str]:
    """Day folder names, newest first."""
    return sorted(
        (e.name for e in _scan(folder_path) if _is_dir(e) and _DAY_RE.match(e.name)), reverse=True,
    )


# --- public ------------------------------------------------------------------
def list_folders() -> list[str]:
    """Camera folder names under the root, sorted without regard to case."""
    root = _root()
    if root is None:
        return []
    # Only names a scene can store and `_match` will accept: never offer what cannot be chosen.
    return sorted((e.name for e in _scan(root) if _is_dir(e) and _clean(e.name)),
                  key=lambda n: (n.casefold(), n))


def resolve_folder(name: str) -> str | None:
    found = _folder_path(name)
    return found[0] if found else None


def latest(folder: str) -> Frame | None:
    """The newest usable image: flat files and the newest day folder compete on modified time."""
    found = _folder_path(folder)
    if found is None:
        return None
    real, path = found
    pool = [(FLAT, path, c) for c in _candidates(path)]
    for day in _day_dirs(path)[:_DAYS_TO_TRY]:
        day_candidates = _candidates(os.path.join(path, day))
        if day_candidates:
            pool += [(day, os.path.join(path, day), c) for c in day_candidates]
            break
    pool.sort(key=lambda t: (t[2][2], t[2][0]), reverse=True)
    for day, directory, (name, size, mtime_ns) in pool[:_FILES_TO_TRY]:
        full = os.path.join(directory, name)
        if _inside_root(full) and _decodes(full, size, mtime_ns):
            return Frame(real, day, name, size, mtime_ns)
    return None


def list_days(folder: str) -> list[dict]:
    """Days that hold images, newest first, with the loose (flat) files last."""
    found = _folder_path(folder)
    if found is None:
        return []
    _, path = found
    out = []
    for day in _day_dirs(path):
        n = len(_candidates(os.path.join(path, day)))
        if n:
            out.append({"day": day, "count": n})
    flat = len(_candidates(path))
    if flat:
        out.append({"day": FLAT, "count": flat})
    return out


def list_frames(folder: str, day: str, limit: int, offset: int) -> tuple[list[Frame], int]:
    """One page of a day's images, newest first, and how many the day holds."""
    found = _folder_path(folder)
    if found is None:
        return [], 0
    real, path = found
    directory = _day_path(path, day)
    if directory is None:
        return [], 0
    real_day = FLAT if day == FLAT else os.path.basename(directory)
    items = _newest_first(_candidates(directory))
    limit = max(1, min(int(limit), MAX_PAGE))
    offset = max(0, int(offset))
    page = [Frame(real, real_day, n, s, m) for n, s, m in items[offset:offset + limit]]
    return page, len(items)


def read_frame(folder: str, day: str, name: str) -> tuple[bytes, str]:
    """The bytes of one image and its sniffed media type (never taken from the extension)."""
    found = _folder_path(folder)
    directory = _day_path(found[1], day) if found else None
    real = _match(directory, name, want_dir=False) if directory else None
    if real is None or not real.lower().endswith(EXTENSIONS):
        raise FrameNotFound("No such image")
    full = os.path.join(directory, real)
    if not _inside_root(full):
        raise FrameNotFound("No such image")
    try:
        with open(full, "rb") as fh:
            data = fh.read(settings.MAX_IMAGE_BYTES + 1)
        mime, _ext, _w, _h = images.inspect(data)
    except (OSError, images.ImageError):
        raise FrameNotFound("No such image") from None
    return data, mime
