"""Lines and devices. Every function takes the caller's connection, so the router
(or the ingest path) decides the transaction boundary."""
from typing import Any

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb

from .errors import Conflict, NotFound

# api_key_hash never leaves this module; callers only learn whether a key exists.
_PUBLIC = """d.id, d.line_id, l.code AS line_code, d.code, d.name, d.device_type, d.enabled,
             d.ip_address, d.port, d.config_version, d.last_seen_at, d.meta,
             (d.api_key_hash IS NOT NULL) AS has_key"""
_FROM = "FROM devices d JOIN lines l ON l.id = d.line_id"

_UPDATABLE = {"name", "device_type", "enabled", "ip_address", "port", "meta"}


# --- lines ------------------------------------------------------------------
def list_lines(conn) -> list[dict[str, Any]]:
    return conn.execute(
        """SELECT l.id, l.code, l.name, l.active_sku_id, s.code AS active_sku_code
           FROM lines l LEFT JOIN skus s ON s.id = l.active_sku_id ORDER BY l.id"""
    ).fetchall()


def get_line(conn, code: str) -> dict[str, Any]:
    row = conn.execute(
        """SELECT l.id, l.code, l.name, l.active_sku_id, s.code AS active_sku_code
           FROM lines l LEFT JOIN skus s ON s.id = l.active_sku_id WHERE l.code = %s""",
        (code,),
    ).fetchone()
    if row is None:
        raise NotFound(f"Line '{code}' not found")
    return row


def first_line(conn) -> dict[str, Any] | None:
    return conn.execute(
        "SELECT id, code, name, active_sku_id FROM lines ORDER BY id LIMIT 1"
    ).fetchone()


def create_line(conn, code: str, name: str, branch_id: int | None = None) -> dict[str, Any]:
    try:
        return conn.execute(
            """INSERT INTO lines (code, name, branch_id) VALUES (%s, %s, %s)
               RETURNING id, code, name, active_sku_id, branch_id""",
            (code, name, branch_id),
        ).fetchone()
    except psycopg.errors.UniqueViolation:
        raise Conflict(f"Line '{code}' already exists") from None


def rename_line(conn, code: str, name: str) -> dict[str, Any]:
    """The name only: devices and links know a line by its code."""
    if conn.execute("UPDATE lines SET name = %s WHERE code = %s", (name, code)).rowcount == 0:
        raise NotFound(f"Line '{code}' not found")
    return get_line(conn, code)


def delete_line(conn, code: str) -> None:
    """Only a line with no scenes and no devices: the foreign keys cascade, so deleting any
    other would take its scenes, devices and every result with it."""
    # The lock keeps a scene or device from being added between the check and the delete.
    row = conn.execute("SELECT id FROM lines WHERE code = %s FOR UPDATE", (code,)).fetchone()
    if row is None:
        raise NotFound(f"Line '{code}' not found")
    for table, what in (("twin_layouts", "scenes"), ("devices", "devices")):
        if conn.execute(f"SELECT 1 FROM {table} WHERE line_id = %s LIMIT 1", (row["id"],)).fetchone():
            raise Conflict(f"This line still has {what}. Only an empty line can be deleted")
    conn.execute("DELETE FROM lines WHERE id = %s", (row["id"],))


# --- devices ----------------------------------------------------------------
def list_devices(conn, line_code: str | None = None) -> list[dict[str, Any]]:
    q = f"SELECT {_PUBLIC} {_FROM}"
    params: tuple = ()
    if line_code:
        q += " WHERE l.code = %s"
        params = (line_code,)
    return conn.execute(q + " ORDER BY d.id", params).fetchall()


def get_device(conn, code: str) -> dict[str, Any]:
    row = conn.execute(f"SELECT {_PUBLIC} {_FROM} WHERE d.code = %s", (code,)).fetchone()
    if row is None:
        raise NotFound(f"Device '{code}' not found")
    return row


def get_device_by_key_hash(conn, key_hash: str) -> dict[str, Any] | None:
    """The device a presented key belongs to. Includes the stored hash so the
    caller can re-verify it in constant time."""
    return conn.execute(
        f"SELECT {_PUBLIC}, d.api_key_hash {_FROM} WHERE d.api_key_hash = %s", (key_hash,)
    ).fetchone()


def create_device(
    conn, *, line_code: str, code: str, name: str, device_type: str = "other",
    ip_address: str | None = None, port: int | None = None, meta: dict | None = None,
    key_hash: str | None = None,
) -> dict[str, Any]:
    line = get_line(conn, line_code)
    try:
        conn.execute(
            """INSERT INTO devices (line_id, code, name, device_type, ip_address, port, meta, api_key_hash)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
            (line["id"], code, name, device_type, ip_address, port, Jsonb(meta or {}), key_hash),
        )
    except psycopg.errors.UniqueViolation:
        raise Conflict(f"Device '{code}' already exists") from None
    return get_device(conn, code)


def update_device(conn, code: str, changes: dict[str, Any]) -> dict[str, Any]:
    fields = {k: v for k, v in changes.items() if k in _UPDATABLE}
    if fields:
        if "meta" in fields:
            fields["meta"] = Jsonb(fields["meta"])
        assignments = sql.SQL(", ").join(
            sql.SQL("{} = {}").format(sql.Identifier(k), sql.Placeholder(k)) for k in fields
        )
        cur = conn.execute(
            sql.SQL("UPDATE devices SET {}, updated_at = now() WHERE code = %(_code)s").format(assignments),
            {**fields, "_code": code},
        )
        if cur.rowcount == 0:
            raise NotFound(f"Device '{code}' not found")
    return get_device(conn, code)


def delete_device(conn, code: str) -> None:
    if conn.execute("DELETE FROM devices WHERE code = %s", (code,)).rowcount == 0:
        raise NotFound(f"Device '{code}' not found")


def set_key_hash(conn, code: str, key_hash: str) -> None:
    if conn.execute(
        "UPDATE devices SET api_key_hash = %s, updated_at = now() WHERE code = %s",
        (key_hash, code),
    ).rowcount == 0:
        raise NotFound(f"Device '{code}' not found")


def touch_seen(conn, device_id: int) -> None:
    conn.execute("UPDATE devices SET last_seen_at = now() WHERE id = %s", (device_id,))
