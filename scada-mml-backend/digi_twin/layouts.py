"""3D scene documents, one or more per line, with optimistic concurrency."""
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from . import devices
from .errors import Conflict, NotFound

_COLS = "id, line_id, name, doc, revision, updated_by, updated_at"


def list_layouts(conn, line_code: str) -> list[dict[str, Any]]:
    line = devices.get_line(conn, line_code)
    return conn.execute(
        "SELECT id, name, revision, updated_by, updated_at FROM twin_layouts WHERE line_id = %s ORDER BY id",
        (line["id"],),
    ).fetchall()


def get_layout(conn, layout_id: int) -> dict[str, Any]:
    row = conn.execute(f"SELECT {_COLS} FROM twin_layouts WHERE id = %s", (layout_id,)).fetchone()
    if row is None:
        raise NotFound(f"Layout {layout_id} not found")
    return row


def create_layout(conn, line_code: str, name: str, doc: dict, user: str | None) -> dict[str, Any]:
    line = devices.get_line(conn, line_code)
    try:
        return conn.execute(
            f"""INSERT INTO twin_layouts (line_id, name, doc, updated_by) VALUES (%s, %s, %s, %s)
                RETURNING {_COLS}""",
            (line["id"], name, Jsonb(doc), user),
        ).fetchone()
    except psycopg.errors.UniqueViolation:
        raise Conflict(f"Layout '{name}' already exists on this line") from None


def update_layout(conn, layout_id: int, *, revision: int, doc: dict, name: str | None,
                  user: str | None) -> dict[str, Any]:
    """Save `doc` only if the editor was working on the current revision; otherwise
    Conflict, and the caller reloads rather than overwriting someone else's edit."""
    row = conn.execute(
        f"""UPDATE twin_layouts
            SET doc = %s, name = COALESCE(%s, name), revision = revision + 1,
                updated_by = %s, updated_at = now()
            WHERE id = %s AND revision = %s RETURNING {_COLS}""",
        (Jsonb(doc), name, user, layout_id, revision),
    ).fetchone()
    if row is None:
        get_layout(conn, layout_id)  # NotFound if it does not exist at all
        raise Conflict("Layout was changed by someone else — reload and re-apply your edit")
    return row


def delete_layout(conn, layout_id: int) -> None:
    if conn.execute("DELETE FROM twin_layouts WHERE id = %s", (layout_id,)).rowcount == 0:
        raise NotFound(f"Layout {layout_id} not found")
