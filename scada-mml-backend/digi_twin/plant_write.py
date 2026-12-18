"""The one place the digital twin writes to a plant database.

A camera's parameter values may be mirrored in ONE row of one table of a saved data source.
This module previews and performs that write, and is deliberately narrow:

* a single-row UPDATE only - never INSERT, DELETE or DDL;
* the data source must be a real saved one (never None/0/negative) and never the portal's own
  database (``config.APP_DB_*``); the table must not be in ``db.tables.SENSITIVE_TABLES``;
* every table and column name is accepted only if it exists in the live ``information_schema``
  listing of the source's schema, and is composed with ``psycopg.sql.Identifier`` - names are
  never spliced into SQL text, values are always bound;
* the key must match exactly one row, else the transaction is rolled back and nothing changes.

Who may call it (admin only) and the audit log are the routers' job.
"""
from contextlib import contextmanager
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

import psycopg
from psycopg import sql

import config

from .errors import Invalid, WriteFailed

_INT_TYPES = ("smallint", "integer", "bigint")
_NUMERIC_TYPES = _INT_TYPES + ("real", "double precision", "numeric")
_TEXT_TYPES = ("text", "character varying", "character")
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
# Tables only the portal's own database has. host/port/name cannot know every alias of this machine
# (LAN address, host name), so a schema that holds all of these is treated as the portal's database.
_APP_SIGNATURE = {"datasources", "dashboard_panels", "mimic_layouts"}


# --- guards ------------------------------------------------------------------
def _check_id(datasource_id: Any) -> int:
    """Refuse a missing/zero/negative id before any pool is touched (None means the app DB elsewhere)."""
    if isinstance(datasource_id, bool) or not isinstance(datasource_id, int) or datasource_id <= 0:
        raise Invalid("Data source id is required")
    return datasource_id


def _host_key(host: Any) -> str:
    h = str(host or "").strip().lower()
    return "localhost" if h in _LOCAL_HOSTS else h


def _is_app_database(ds: dict[str, Any]) -> bool:
    """True when a saved data source is really the portal's own database."""
    try:
        same_port = int(ds.get("port") or 5432) == int(config.APP_DB_PORT)
    except (TypeError, ValueError):
        return False
    return (
        _host_key(ds.get("host")) == _host_key(config.APP_DB_HOST)
        and same_port
        and str(ds.get("database") or "").lower() == str(config.APP_DB_NAME).lower()
    )


def _datasource(datasource_id: int) -> dict[str, Any] | None:
    import db  # imported here: it pulls the whole data layer

    return db.get_datasource(datasource_id)


def _sensitive() -> set[str]:
    from db.tables import SENSITIVE_TABLES

    return {t.lower() for t in SENSITIVE_TABLES}


def check_source(datasource_id: Any) -> dict[str, Any]:
    """The saved data source, or Invalid: not a real id, not saved, or the portal's own database."""
    _check_id(datasource_id)
    ds = _datasource(datasource_id)
    if ds is None:
        raise Invalid("Unknown data source")
    if _is_app_database(ds):
        raise Invalid("This data source is the portal's own database")
    return ds


@contextmanager
def plant_conn(datasource_id: int):
    """Yield ``(conn, schema)`` for a saved plant data source. Tests replace this."""
    check_source(datasource_id)
    from db.tables import _table_source_conn

    try:
        with _table_source_conn(datasource_id) as pair:
            yield pair
    except ValueError as e:  # the pool does not know the id
        raise Invalid("Unknown data source") from e


def _first_line(e: Exception) -> str:
    return (str(e).strip().splitlines() or [type(e).__name__])[0]


def _unreachable(e: Exception) -> WriteFailed:
    return WriteFailed(_first_line(e))


# --- schema listing ----------------------------------------------------------
def _tables(conn, schema: str) -> list[str]:
    rows = conn.execute(
        """SELECT table_name FROM information_schema.tables
           WHERE table_schema = %s AND table_type = 'BASE TABLE' ORDER BY table_name""",
        (schema,),
    ).fetchall()
    bad = _sensitive()
    names = [r["table_name"] for r in rows]
    if _APP_SIGNATURE <= {n.lower() for n in names}:
        raise Invalid("This data source is the portal's own database")
    return [n for n in names if n.lower() not in bad]


def _columns(conn, schema: str, table: str) -> dict[str, str]:
    """{column: data_type} of an allowed table, or Invalid("Unknown table")."""
    if table not in _tables(conn, schema):
        raise Invalid("Unknown table")
    rows = conn.execute(
        """SELECT column_name, data_type FROM information_schema.columns
           WHERE table_schema = %s AND table_name = %s ORDER BY ordinal_position""",
        (schema, table),
    ).fetchall()
    return {r["column_name"]: r["data_type"] for r in rows}


def list_tables(datasource_id: int) -> list[str]:
    _check_id(datasource_id)
    try:
        with plant_conn(datasource_id) as (conn, schema):
            return _tables(conn, schema)
    except (psycopg.Error, OSError) as e:
        raise _unreachable(e) from e


def list_columns(datasource_id: int, table: str) -> list[dict[str, Any]]:
    _check_id(datasource_id)
    try:
        with plant_conn(datasource_id) as (conn, schema):
            cols = _columns(conn, schema, table)
    except (psycopg.Error, OSError) as e:
        raise _unreachable(e) from e
    return [{"name": n, "data_type": t, "numeric": t in _NUMERIC_TYPES} for n, t in cols.items()]


# --- the plan ----------------------------------------------------------------
@dataclass
class WritePlan:
    table: str
    key_col: str
    key_val: str
    assignments: list[tuple[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def make_plan(conn, schema: str, target: dict[str, Any], *, values: dict[str, float],
              sku: str | None, recipe: dict[str, Any] | None) -> WritePlan:
    cols = _columns(conn, schema, target["table_name"])
    key_col = target["key_col"]
    if key_col not in cols:
        raise Invalid(f"Unknown column '{key_col}'")
    if cols[key_col] in _INT_TYPES:
        try:
            int(str(target["key_val"]).strip())
        except ValueError:
            raise Invalid(f"Key value '{target['key_val']}' is not a whole number, but '{key_col}' is an integer column") from None

    plan = WritePlan(target["table_name"], key_col, str(target["key_val"]))
    used: set[str] = {key_col}

    def claim(col: str, what: str, kinds: tuple[str, ...], kind_text: str) -> str:
        if col not in cols:
            raise Invalid(f"Unknown column '{col}'")
        if col == key_col:
            raise Invalid(f"'{col}' is the key column and cannot also hold {what}")
        if col in used:
            raise Invalid(f"Column '{col}' is mapped more than once")
        if cols[col] not in kinds:
            raise Invalid(f"Column '{col}' ({cols[col]}) cannot hold {what}: it must be {kind_text}")
        used.add(col)
        return cols[col]

    for key, col in (target.get("param_columns") or {}).items():
        dtype = claim(col, f"parameter '{key}'", _NUMERIC_TYPES, "a numeric column")
        if key not in values:
            plan.warnings.append(f"Parameter '{key}' has no value for this SKU and was skipped")
            continue
        v = float(values[key])
        if dtype in _INT_TYPES:
            if v == int(v):
                v = int(v)
            else:
                plan.warnings.append(f"'{key}' = {v:g} is not a whole number; integer column '{col}' will round it")
        plan.assignments.append((col, v))

    if target.get("sku_col"):
        claim(target["sku_col"], "the SKU", _TEXT_TYPES, "a text column")
        if sku is not None:
            plan.assignments.append((target["sku_col"], sku))
    if target.get("recipe_id_col"):
        dtype = claim(target["recipe_id_col"], "the recipe id", _NUMERIC_TYPES + _TEXT_TYPES, "numeric or text")
        rid = (recipe or {}).get("recipe_id")
        if rid is not None:
            plan.assignments.append((target["recipe_id_col"], str(rid) if dtype in _TEXT_TYPES else rid))
    if target.get("recipe_label_col"):
        claim(target["recipe_label_col"], "the recipe label", _TEXT_TYPES, "a text column")
        label = (recipe or {}).get("recipe_label")
        if label is not None:
            plan.assignments.append((target["recipe_label_col"], label))

    if not plan.assignments:
        raise Invalid("Nothing to write")
    return plan


def _plain(v: Any) -> Any:
    return float(v) if isinstance(v, Decimal) else v


def _tbl(schema: str, plan: WritePlan) -> sql.Composed:
    return sql.Identifier(schema, plan.table)


def _count(conn, schema: str, plan: WritePlan) -> int:
    q = sql.SQL("SELECT count(*) AS n FROM {t} WHERE {k} = %s").format(
        t=_tbl(schema, plan), k=sql.Identifier(plan.key_col))
    return conn.execute(q, (plan.key_val,)).fetchone()["n"]


def _select(conn, schema: str, plan: WritePlan, lock: bool = False):
    q = sql.SQL("SELECT {c} FROM {t} WHERE {k} = %s{lock}").format(
        c=sql.SQL(", ").join(sql.Identifier(c) for c, _ in plan.assignments),
        t=_tbl(schema, plan), k=sql.Identifier(plan.key_col),
        lock=sql.SQL(" FOR UPDATE" if lock else ""))
    return conn.execute(q, (plan.key_val,)).fetchall()


def preview(target: dict[str, Any], *, values: dict[str, float], sku: str | None,
            recipe: dict[str, Any] | None) -> dict[str, Any]:
    """What a write would change. Read-only: never writes."""
    _check_id(target.get("datasource_id"))
    try:
        with plant_conn(target["datasource_id"]) as (conn, schema):
            try:
                plan = make_plan(conn, schema, target, values=values, sku=sku, recipe=recipe)
                matched = _count(conn, schema, plan)
                row = _select(conn, schema, plan)[0] if matched == 1 else None
            finally:
                conn.rollback()
    except (psycopg.Error, OSError) as e:
        raise _unreachable(e) from e
    return {
        "table": plan.table, "key_col": plan.key_col, "key_val": plan.key_val, "matched": matched,
        "changes": [{"column": c, "old": _plain(row[c]) if row else None, "new": v}
                    for c, v in plan.assignments],
        "warnings": plan.warnings,
    }


def execute(target: dict[str, Any], *, values: dict[str, float], sku: str | None,
            recipe: dict[str, Any] | None) -> dict[str, dict[str, Any]]:
    """Update the one mapped row. All-or-nothing; anything but exactly one matching row changes nothing."""
    _check_id(target.get("datasource_id"))
    try:
        with plant_conn(target["datasource_id"]) as (conn, schema):
            try:
                plan = make_plan(conn, schema, target, values=values, sku=sku, recipe=recipe)
                conn.execute("SET LOCAL lock_timeout = '3s'")
                n = _count(conn, schema, plan)
                if n != 1:
                    raise Invalid(f"Key matched {n} rows; expected exactly 1")
                rows = _select(conn, schema, plan, lock=True)
                if len(rows) != 1:
                    raise Invalid(f"Key matched {len(rows)} rows; expected exactly 1")
                old = {c: _plain(rows[0][c]) for c, _ in plan.assignments}
                q = sql.SQL("UPDATE {t} SET {s} WHERE {k} = %s").format(
                    t=_tbl(schema, plan),
                    s=sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(c)) for c, _ in plan.assignments),
                    k=sql.Identifier(plan.key_col))
                cur = conn.execute(q, [v for _, v in plan.assignments] + [plan.key_val])
                if cur.rowcount != 1:
                    raise Invalid(f"Key matched {cur.rowcount} rows; expected exactly 1")
                conn.commit()
            except BaseException:
                conn.rollback()
                raise
    except (psycopg.Error, OSError) as e:
        raise _unreachable(e) from e
    return {"old": old, "new": {c: v for c, v in plan.assignments}}
