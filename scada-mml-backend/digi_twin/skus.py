"""SKUs, per-device recipes, tunable parameters and the effective device config.

"Apply" on the Engineering Setup page is `apply_values` / `reset_values` / `set_recipe`:
each bumps `devices.config_version`, which is how a device learns it must re-pull
`GET /ingest/config`.
"""
from typing import Any

import psycopg

from . import devices
from .errors import Conflict, Invalid, NotFound


# --- skus -------------------------------------------------------------------
def list_skus(conn) -> list[dict[str, Any]]:
    return conn.execute(
        "SELECT id, code, name, description, active FROM skus ORDER BY code"
    ).fetchall()


def get_sku(conn, code: str) -> dict[str, Any]:
    row = conn.execute(
        "SELECT id, code, name, description, active FROM skus WHERE code = %s", (code,)
    ).fetchone()
    if row is None:
        raise NotFound(f"SKU '{code}' not found")
    return row


def create_sku(conn, code: str, name: str, description: str | None) -> dict[str, Any]:
    try:
        return conn.execute(
            """INSERT INTO skus (code, name, description) VALUES (%s, %s, %s)
               RETURNING id, code, name, description, active""",
            (code, name, description),
        ).fetchone()
    except psycopg.errors.UniqueViolation:
        raise Conflict(f"SKU '{code}' already exists") from None


def update_sku(conn, code: str, changes: dict[str, Any]) -> dict[str, Any]:
    cur = conn.execute(
        """UPDATE skus SET name = COALESCE(%(name)s, name),
                           description = COALESCE(%(description)s, description),
                           active = COALESCE(%(active)s, active)
           WHERE code = %(code)s""",
        {"name": changes.get("name"), "description": changes.get("description"),
         "active": changes.get("active"), "code": code},
    )
    if cur.rowcount == 0:
        raise NotFound(f"SKU '{code}' not found")
    return get_sku(conn, code)


def delete_sku(conn, code: str) -> None:
    if conn.execute("DELETE FROM skus WHERE code = %s", (code,)).rowcount == 0:
        raise NotFound(f"SKU '{code}' not found")


def set_active_sku(conn, line_code: str, sku_code: str | None) -> dict[str, Any]:
    """Switch the SKU a line is running and tell every device on it to re-pull."""
    sku_id = None
    if sku_code is not None:
        sku = get_sku(conn, sku_code)
        if not sku["active"]:
            raise Invalid(f"SKU '{sku_code}' is inactive")
        sku_id = sku["id"]
    line = conn.execute(
        "UPDATE lines SET active_sku_id = %s WHERE code = %s RETURNING id", (sku_id, line_code)
    ).fetchone()
    if line is None:
        raise NotFound(f"Line '{line_code}' not found")
    conn.execute(
        "UPDATE devices SET config_version = config_version + 1 WHERE line_id = %s", (line["id"],)
    )
    return devices.get_line(conn, line_code)


# --- recipes ----------------------------------------------------------------
def set_recipe(
    conn, device_id: int, sku_code: str, recipe_id: int, recipe_label: str | None
) -> dict[str, Any]:
    sku = get_sku(conn, sku_code)
    conn.execute(
        """INSERT INTO sku_device_settings (sku_id, device_id, recipe_id, recipe_label)
           VALUES (%s, %s, %s, %s)
           ON CONFLICT (sku_id, device_id)
           DO UPDATE SET recipe_id = EXCLUDED.recipe_id, recipe_label = EXCLUDED.recipe_label""",
        (sku["id"], device_id, recipe_id, recipe_label),
    )
    bump_config_version(conn, device_id)
    return {"sku": sku_code, "recipe_id": recipe_id, "recipe_label": recipe_label}


def list_recipes(conn, device_id: int) -> list[dict[str, Any]]:
    return conn.execute(
        """SELECT s.code AS sku, x.recipe_id, x.recipe_label
           FROM sku_device_settings x JOIN skus s ON s.id = x.sku_id
           WHERE x.device_id = %s ORDER BY s.code""",
        (device_id,),
    ).fetchall()


# --- parameters -------------------------------------------------------------
def bump_config_version(conn, device_id: int) -> int:
    return conn.execute(
        "UPDATE devices SET config_version = config_version + 1 WHERE id = %s RETURNING config_version",
        (device_id,),
    ).fetchone()["config_version"]


def record_pull(conn, device_id: int, version: int) -> None:
    """The device just pulled config `version` (it is how Pending becomes Applied)."""
    conn.execute(
        "UPDATE devices SET config_pulled_version = %s, config_pulled_at = now() WHERE id = %s",
        (version, device_id),
    )


def list_params(conn, device_id: int, sku_code: str | None) -> list[dict[str, Any]]:
    """Definitions with the value for `sku_code` (or the default when none is stored)."""
    sku_id = get_sku(conn, sku_code)["id"] if sku_code else None
    return conn.execute(
        """SELECT p.key, p.label, p.unit, p.min_value, p.max_value, p.step_value,
                  p.default_value, COALESCE(v.value, p.default_value) AS value,
                  (v.value IS NOT NULL) AS overridden
           FROM parameter_defs p
           LEFT JOIN parameter_values v
                  ON v.device_id = p.device_id AND v.key = p.key AND v.sku_id = %s
           WHERE p.device_id = %s ORDER BY p.key""",
        (sku_id, device_id),
    ).fetchall()


def replace_defs(conn, device_id: int, defs: list[dict[str, Any]]) -> None:
    """Make the device's parameter definitions exactly `defs`. Values of dropped keys
    go with them (FK cascade)."""
    keys = [d["key"] for d in defs]
    if len(set(keys)) != len(keys):
        raise Invalid("Duplicate parameter key")
    for d in defs:
        lo, hi, dv = d.get("min_value"), d.get("max_value"), d["default_value"]
        if lo is not None and hi is not None and lo > hi:
            raise Invalid(f"'{d['key']}': min_value is above max_value")
        if (lo is not None and dv < lo) or (hi is not None and dv > hi):
            raise Invalid(f"'{d['key']}': default_value is outside its range")
    conn.execute(
        "DELETE FROM parameter_defs WHERE device_id = %s AND NOT (key = ANY(%s))", (device_id, keys)
    )
    for d in defs:
        conn.execute(
            """INSERT INTO parameter_defs
                   (device_id, key, label, unit, min_value, max_value, step_value, default_value)
               VALUES (%(device_id)s, %(key)s, %(label)s, %(unit)s, %(min_value)s, %(max_value)s,
                       %(step_value)s, %(default_value)s)
               ON CONFLICT (device_id, key) DO UPDATE SET
                   label = EXCLUDED.label, unit = EXCLUDED.unit, min_value = EXCLUDED.min_value,
                   max_value = EXCLUDED.max_value, step_value = EXCLUDED.step_value,
                   default_value = EXCLUDED.default_value""",
            {"device_id": device_id, "unit": None, "min_value": None, "max_value": None,
             "step_value": None, **d},
        )
    bump_config_version(conn, device_id)


def _lock_version(conn, device_id: int, expected_version: int | None) -> None:
    """Serialise concurrent applies on one device and refuse a stale one."""
    row = conn.execute(
        "SELECT config_version FROM devices WHERE id = %s FOR UPDATE", (device_id,)
    ).fetchone()
    if row is None:
        raise NotFound("Device not found")
    if expected_version is not None and row["config_version"] != expected_version:
        raise Conflict(
            f"Parameters changed since you loaded them (now version {row['config_version']})"
        )


def _on_step(value: float, base: float, step: float) -> bool:
    """True when `value` sits on the grid base + k*step. Float-tolerant: 0.15 is on a 0.05 grid."""
    n = (value - base) / step
    return abs(n - round(n)) <= 1e-6


def apply_values(
    conn, device_id: int, sku_code: str, values: dict[str, float], user: str | None,
    expected_version: int | None = None,
) -> int:
    """Validate against the definitions, store, and bump the config version.
    Returns the new version. A stale `expected_version` is a Conflict and stores nothing."""
    _lock_version(conn, device_id, expected_version)
    sku = get_sku(conn, sku_code)
    defs = {
        r["key"]: r
        for r in conn.execute("SELECT * FROM parameter_defs WHERE device_id = %s", (device_id,))
    }
    for key, value in values.items():
        d = defs.get(key)
        if d is None:
            raise Invalid(f"Unknown parameter '{key}'")
        if (d["min_value"] is not None and value < d["min_value"]) or (
            d["max_value"] is not None and value > d["max_value"]
        ):
            raise Invalid(f"'{key}' = {value} is outside {d['min_value']}..{d['max_value']}")
        if d["step_value"] and not _on_step(value, d["min_value"] or 0.0, d["step_value"]):
            raise Invalid(f"'{key}' = {value} is not a multiple of step {d['step_value']:g}")
    for key, value in values.items():
        conn.execute(
            """INSERT INTO parameter_values (sku_id, device_id, key, value, updated_by)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (sku_id, device_id, key)
               DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by,
                             updated_at = now()""",
            (sku["id"], device_id, key, value, user),
        )
    return bump_config_version(conn, device_id)


def reset_values(
    conn, device_id: int, sku_code: str, expected_version: int | None = None
) -> int:
    """Back to the definitions' defaults for this SKU ("Reset Defaults")."""
    _lock_version(conn, device_id, expected_version)
    sku = get_sku(conn, sku_code)
    conn.execute(
        "DELETE FROM parameter_values WHERE sku_id = %s AND device_id = %s", (sku["id"], device_id)
    )
    return bump_config_version(conn, device_id)


# --- what a device pulls ----------------------------------------------------
def effective_config(conn, device: dict[str, Any]) -> dict[str, Any]:
    """The configuration a device should be running right now: the line's active SKU,
    that SKU's recipe for this device, and every parameter value (default where unset)."""
    sku = conn.execute(
        """SELECT s.id, s.code, s.name FROM lines l JOIN skus s ON s.id = l.active_sku_id
           WHERE l.id = %s""",
        (device["line_id"],),
    ).fetchone()
    recipe = None
    params: dict[str, float] = {}
    if sku is not None:
        r = conn.execute(
            "SELECT recipe_id, recipe_label FROM sku_device_settings WHERE sku_id = %s AND device_id = %s",
            (sku["id"], device["id"]),
        ).fetchone()
        if r:
            recipe = {"id": r["recipe_id"], "label": r["recipe_label"]}
    for p in list_params(conn, device["id"], sku["code"] if sku else None):
        params[p["key"]] = p["value"]
    version = conn.execute(
        "SELECT config_version FROM devices WHERE id = %s", (device["id"],)
    ).fetchone()["config_version"]
    return {
        "device": device["code"],
        "config_version": version,
        "sku": {"code": sku["code"], "name": sku["name"]} if sku else None,
        "recipe": recipe,
        "parameters": params,
    }
