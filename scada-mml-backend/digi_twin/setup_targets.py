"""Where a camera's parameter values are mirrored in a plant database, and the log of writes.

Storage only: nothing here connects to a plant. The guarded write itself is `plant_write`.
Every function takes the caller's connection (the router owns the transaction).
"""
from typing import Any

from psycopg.types.json import Jsonb

_COLS = ("datasource_id", "table_name", "key_col", "key_val", "param_columns",
         "sku_col", "recipe_id_col", "recipe_label_col")


def get_target(conn, device_id: int) -> dict[str, Any] | None:
    return conn.execute(
        """SELECT device_id, datasource_id, table_name, key_col, key_val, param_columns,
                  sku_col, recipe_id_col, recipe_label_col, updated_by, updated_at
           FROM setup_targets WHERE device_id = %s""",
        (device_id,),
    ).fetchone()


def put_target(conn, device_id: int, spec: dict[str, Any], user: str) -> dict[str, Any]:
    """Create or replace the one target of a device."""
    values = [spec.get(c) for c in _COLS]
    values[_COLS.index("param_columns")] = Jsonb(spec.get("param_columns") or {})
    conn.execute(
        """INSERT INTO setup_targets (device_id, datasource_id, table_name, key_col, key_val,
                  param_columns, sku_col, recipe_id_col, recipe_label_col, updated_by, updated_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
           ON CONFLICT (device_id) DO UPDATE SET
               datasource_id = EXCLUDED.datasource_id, table_name = EXCLUDED.table_name,
               key_col = EXCLUDED.key_col, key_val = EXCLUDED.key_val,
               param_columns = EXCLUDED.param_columns, sku_col = EXCLUDED.sku_col,
               recipe_id_col = EXCLUDED.recipe_id_col, recipe_label_col = EXCLUDED.recipe_label_col,
               updated_by = EXCLUDED.updated_by, updated_at = now()""",
        (device_id, *values, user),
    )
    return get_target(conn, device_id)


def delete_target(conn, device_id: int) -> None:
    """Idempotent: a device with no target is already in the wanted state."""
    conn.execute("DELETE FROM setup_targets WHERE device_id = %s", (device_id,))


def log_write(conn, device_id: int, *, user: str, target: dict[str, Any], sku: str | None,
              old: dict[str, Any], new: dict[str, Any], ok: bool, message: str) -> None:
    conn.execute(
        """INSERT INTO setup_writes (device_id, username, datasource_id, table_name, key_col,
                  key_val, sku, old_values, new_values, ok, message)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
        (device_id, user, target["datasource_id"], target["table_name"], target["key_col"],
         target["key_val"], sku, Jsonb(old), Jsonb(new), ok, message[:500]),
    )


def list_writes(conn, device_id: int, limit: int = 10) -> list[dict[str, Any]]:
    return conn.execute(
        """SELECT id, username, datasource_id, table_name, key_col, key_val, sku,
                  old_values, new_values, ok, message, created_at
           FROM setup_writes WHERE device_id = %s ORDER BY id DESC LIMIT %s""",
        (device_id, max(1, min(limit, 100))),
    ).fetchall()
