"""A camera's parameters: chosen columns of the one plant row its binding's rule matches.

The binding (data source, table, rule, columns) is stored on the camera object of a scene; only
the admin's picker (`probe`) takes one from a request. The guards are `plant_write`'s: never the
portal's own database or a sensitive table, names checked against the live schema and quoted,
values bound, and a write changes exactly one row or nothing.

A write also carries what the person was looking at - what names the row (its primary key, unique
columns and `sku`) and each old value - and is refused when any has moved, so a value typed for one
product never lands on the next, whether the plant moves to another row or renames the one it has.
"""
import json
import math
import re
from contextlib import contextmanager
from datetime import date, datetime, time
from decimal import Decimal, InvalidOperation
from typing import Any

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb

from . import layouts, plant_write
from .errors import Conflict, Invalid, NotFound

_INT_LIMIT = {"smallint": 2**15, "integer": 2**31, "bigint": 2**63}
_FLOAT_TYPES = ("real", "double precision", "numeric")
_SAFE_INT = 2**53 - 1  # the browser cannot hold a larger whole number exactly


def _kind(data_type: str) -> str:
    if data_type in _INT_LIMIT:
        return "int"
    if data_type in _FLOAT_TYPES:
        return "float"
    if data_type in plant_write._TEXT_TYPES:
        return "text"
    return "bool" if data_type == "boolean" else "other"


def _json_value(v: Any) -> Any:
    """A column value as it travels to the browser and back."""
    if v is None or isinstance(v, (bool, str)):
        return v
    if isinstance(v, int):
        return v if abs(v) <= _SAFE_INT else str(v)
    if isinstance(v, (float, Decimal)):
        return float(v) if math.isfinite(v) else str(v)
    if isinstance(v, (dict, list)):
        return json.dumps(v, default=str)
    if isinstance(v, datetime):
        return v.isoformat(sep=" ")
    if isinstance(v, (date, time)):
        return v.isoformat()
    return "(binary)" if isinstance(v, (bytes, memoryview)) else str(v)


def _same(a: Any, b: Any) -> bool:
    return isinstance(a, bool) == isinstance(b, bool) and a == b


@contextmanager
def _plant(datasource_id: int):
    """``(conn, schema)`` of a saved source. Whatever is not committed is rolled back."""
    plant_write._check_id(datasource_id)
    try:
        with plant_write.plant_conn(datasource_id) as (conn, schema):
            try:
                yield conn, schema
            finally:
                conn.rollback()
    except (psycopg.DataError, psycopg.ProgrammingError, psycopg.IntegrityError) as e:
        raise Invalid(plant_write._first_line(e)) from e
    except (psycopg.Error, OSError) as e:
        raise plant_write._unreachable(e) from e


def _meta(conn, schema: str, table: str) -> tuple[dict[str, dict], list[str], set[str]]:
    """(columns in table order, primary key columns, columns under any unique index)."""
    if table not in plant_write._tables(conn, schema):
        raise Invalid("Unknown table")
    columns = {}
    for r in conn.execute(
        """SELECT column_name, data_type, is_nullable, character_maximum_length,
                  identity_generation, is_generated
           FROM information_schema.columns
           WHERE table_schema = %s AND table_name = %s ORDER BY ordinal_position""",
        (schema, table),
    ).fetchall():
        columns[r["column_name"]] = {
            "data_type": r["data_type"], "kind": _kind(r["data_type"]),
            "nullable": r["is_nullable"] == "YES", "max_length": r["character_maximum_length"],
            "generated": r["identity_generation"] == "ALWAYS" or r["is_generated"] == "ALWAYS",
        }
    primary, unique = [], set()
    for r in conn.execute(
        """SELECT a.attname, i.indisprimary FROM pg_index i
           JOIN pg_class c ON c.oid = i.indrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey)
           WHERE n.nspname = %s AND c.relname = %s AND i.indisunique""",
        (schema, table),
    ).fetchall():
        unique.add(r["attname"])
        if r["indisprimary"]:
            primary.append(r["attname"])
    return columns, primary, unique


def _identity(columns: dict, primary: list[str], unique: set[str]) -> list[str]:
    """What names the row a person was looking at: its key, its unique columns and its product."""
    return [c for c in columns if c in primary or c in unique or c == "sku"]


def _locked(name: str, info: dict, primary: list[str], unique: set[str], rule_cols: set[str]) -> str | None:
    """Why a column is shown but not editable, or None."""
    if not primary:
        return "no-key"
    if name in unique:
        return "key"
    if name in rule_cols:
        return "rule"
    if info["generated"]:
        return "generated"
    return "type" if info["kind"] == "other" else None


def _where(rules: list[dict]) -> sql.Composed:
    return sql.SQL(" AND ").join(sql.SQL("{} = %s").format(sql.Identifier(r["column"])) for r in rules)


def _match(conn, schema: str, table: str, rules: list[dict], columns: dict, lock: bool = False):
    """(how many rows the rule matches, that row when it is exactly one)."""
    for r in rules:
        if r["column"] not in columns:
            raise Invalid(f"Unknown column '{r['column']}'")
    target, values = sql.Identifier(schema, table), [r["value"] for r in rules]
    n = conn.execute(
        sql.SQL("SELECT count(*) AS n FROM {t} WHERE {w}").format(t=target, w=_where(rules)), values
    ).fetchone()["n"]
    if n != 1:
        return n, None
    found = conn.execute(
        sql.SQL("SELECT * FROM {t} WHERE {w}{lock}").format(
            t=target, w=_where(rules), lock=sql.SQL(" FOR UPDATE" if lock else "")),
        values,
    ).fetchall()
    return len(found), found[0] if len(found) == 1 else None


def _view(conn, schema: str, table: str, rules: list[dict], wanted: list[str] | None) -> dict[str, Any]:
    columns, primary, unique = _meta(conn, schema, table)
    matched, row = _match(conn, schema, table, rules, columns)
    rule_cols = {r["column"] for r in rules}
    out = []
    for name in (list(columns) if wanted is None else wanted):
        info = columns.get(name)
        if info is None:
            out.append({"name": name, "data_type": None, "kind": "other", "nullable": True,
                        "max_length": None, "value": None, "locked": "type", "missing": True})
            continue
        value = _json_value(row[name]) if row else None
        locked = _locked(name, info, primary, unique, rule_cols)
        if info["kind"] == "int" and isinstance(value, str):
            locked = locked or "type"  # too large to edit safely
        out.append({"name": name, **{k: info[k] for k in ("data_type", "kind", "nullable", "max_length")},
                    "value": value, "locked": locked, "missing": False})
    return {
        "table": table,
        "matched": matched,
        "row_key": {c: _json_value(row[c]) for c in _identity(columns, primary, unique)} if row and primary else None,
        "sku": _json_value(row["sku"]) if row and "sku" in columns else None,
        "columns": out,
    }


def probe(datasource_id: int, table: str, rules: list[dict]) -> dict[str, Any]:
    """Every column of a table and what the rule's row holds, for the admin's picker."""
    with _plant(datasource_id) as (conn, schema):
        return _view(conn, schema, table, rules, None)


def read(config: dict) -> dict[str, Any]:
    """The bound columns only."""
    with _plant(config["datasource_id"]) as (conn, schema):
        return _view(conn, schema, config["table"], config["rows"], config["columns"])


def _coerce(name: str, info: dict, value: Any) -> Any:
    """The typed text (or true/false) as a value of the column, or Invalid."""
    kind = info["kind"]
    if value is None or value == "":
        if info["nullable"]:
            return None
        if kind == "text":
            return ""
        raise Invalid(f"'{name}' cannot be empty")
    if kind == "bool":
        if isinstance(value, bool):
            return value
        if value in ("true", "false"):
            return value == "true"
        raise Invalid(f"'{name}' must be true or false")
    text = str(value)
    if kind == "text":
        if info["max_length"] is not None and len(text) > info["max_length"]:
            raise Invalid(f"'{name}' can hold at most {info['max_length']} characters")
        return text
    text = text.strip()
    if kind == "int":
        if not re.fullmatch(r"[+-]?\d{1,20}", text):
            raise Invalid(f"'{name}' must be a whole number")
        limit = _INT_LIMIT[info["data_type"]]
        if not -limit <= int(text) < limit:
            raise Invalid(f"'{name}' must be between {-limit} and {limit - 1}")
        return int(text)
    try:
        number = Decimal(text)
    except InvalidOperation:
        raise Invalid(f"'{name}' must be a number") from None
    if not number.is_finite():
        raise Invalid(f"'{name}' must be a number")
    return number if info["data_type"] == "numeric" else float(number)


def write(config: dict, row_key: dict, changes: list[dict]) -> dict[str, dict]:
    """Apply ``[{column, old, new}]`` to the matched row, all or nothing."""
    names = [c["column"] for c in changes]
    if not names or len(set(names)) != len(names):
        raise Invalid("Each change needs its own column")
    table, rules = config["table"], config["rows"]
    with _plant(config["datasource_id"]) as (conn, schema):
        columns, primary, unique = _meta(conn, schema, table)
        if not primary:
            raise Invalid("This table has no primary key, so it is read only")
        conn.execute("SET LOCAL lock_timeout = '3s'")
        matched, row = _match(conn, schema, table, rules, columns, lock=True)
        if row is None:
            raise Conflict(f"The row rule matches {matched} rows; expected exactly 1. Nothing was written.")
        identity = _identity(columns, primary, unique)
        if set(row_key) != set(identity) or not all(_same(_json_value(row[c]), row_key[c]) for c in identity):
            raise Conflict("The line changed product since you started typing. Nothing was written.")

        old, new = {}, {}
        rule_cols = {r["column"] for r in rules}
        for change in changes:
            name = change["column"]
            if name not in config["columns"]:
                raise Invalid(f"'{name}' is not one of this camera's parameters")
            if name not in columns:
                raise Invalid(f"Column '{name}' no longer exists")
            if _locked(name, columns[name], primary, unique, rule_cols):
                raise Invalid(f"'{name}' is read only")
            current = _json_value(row[name])
            if not _same(current, change["old"]):
                raise Conflict(f"'{name}' changed since you read it (now {current}). Nothing was written.")
            old[name] = current
            new[name] = _coerce(name, columns[name], change["new"])

        query = sql.SQL("UPDATE {t} SET {s} WHERE {w}").format(
            t=sql.Identifier(schema, table),
            s=sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(c)) for c in new),
            w=_where([{"column": c} for c in primary]))
        done = conn.execute(query, [*new.values(), *(row[c] for c in primary)])
        if done.rowcount != 1:
            raise Conflict(f"The write would change {done.rowcount} rows. Nothing was written.")
        conn.commit()
    return {"old": old, "new": {k: _json_value(v) for k, v in new.items()}}


# --- the twin's own side -----------------------------------------------------
def stored_config(conn, layout_id: int, object_id: str) -> dict[str, Any]:
    """The binding saved on a scene's camera object."""
    doc = layouts.get_layout(conn, layout_id)["doc"]
    for o in doc.get("objects", []):
        if o.get("id") == object_id and o.get("type") == "camera":
            spec = (o.get("options") or {}).get("cameraParams")
            if spec:
                return spec
    raise NotFound("This camera has no parameters set up")


def log_write(conn, *, layout_id: int, object_id: str, user: str, config: dict, row_key: dict,
              old: dict, new: dict, ok: bool, message: str) -> None:
    conn.execute(
        """INSERT INTO camera_param_writes (layout_id, object_id, username, datasource_id, table_name,
                  row_key, old_values, new_values, ok, message)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
        (layout_id, object_id, user, config["datasource_id"], config["table"], Jsonb(row_key),
         Jsonb(old), Jsonb(new), ok, message[:500]),
    )
