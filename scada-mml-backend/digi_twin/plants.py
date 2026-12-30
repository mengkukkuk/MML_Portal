"""Plant groups: Region -> Factory -> Branch. A production line sits in a branch, or in none."""
from typing import Any

import psycopg

from . import devices, layouts
from .errors import Conflict, NotFound

_COLS = "id, parent_id, level, name"
_CHILD_LEVEL = {None: "region", "region": "factory", "factory": "branch"}


def catalog(conn) -> dict[str, Any]:
    """Every group, line and scene (names only), for the scene picker's tree."""
    return {
        "groups": conn.execute(f"SELECT {_COLS} FROM plant_groups ORDER BY lower(name), id").fetchall(),
        "lines": conn.execute(
            """SELECT id, code, name, branch_id,
                      (SELECT count(*) FROM devices d WHERE d.line_id = lines.id) AS devices
               FROM lines ORDER BY lower(name), id"""
        ).fetchall(),
        "scenes": conn.execute("SELECT id, line_id, name FROM twin_layouts ORDER BY id").fetchall(),
    }


def stations(conn) -> dict[str, Any]:
    """The same tree for the Live stations page: each scene brings its cameras and machine cards."""
    return {**catalog(conn), "scenes": layouts.station_scenes(conn)}


def _get(conn, group_id: int) -> dict[str, Any]:
    # FOR SHARE: the group cannot be deleted between this check and what is put in it.
    row = conn.execute(f"SELECT {_COLS} FROM plant_groups WHERE id = %s FOR SHARE", (group_id,)).fetchone()
    if row is None:
        raise NotFound(f"Group {group_id} not found")
    return row


def check_branch(conn, branch_id: int | None) -> None:
    """Only a branch holds lines; None is 'ungrouped'."""
    if branch_id is not None and _get(conn, branch_id)["level"] != "branch":
        raise Conflict("A production line can only be placed in a branch")


def create_group(conn, parent_id: int | None, name: str) -> dict[str, Any]:
    """The level follows from the parent: none -> region, region -> factory, factory -> branch."""
    parent_level = _get(conn, parent_id)["level"] if parent_id is not None else None
    level = _CHILD_LEVEL.get(parent_level)
    if level is None:
        raise Conflict("A branch holds production lines, not more groups")
    try:
        return conn.execute(
            f"INSERT INTO plant_groups (parent_id, level, name) VALUES (%s, %s, %s) RETURNING {_COLS}",
            (parent_id, level, name),
        ).fetchone()
    except psycopg.errors.UniqueViolation:
        raise Conflict(f"'{name}' already exists here") from None


def rename_group(conn, group_id: int, name: str) -> dict[str, Any]:
    try:
        row = conn.execute(
            f"UPDATE plant_groups SET name = %s WHERE id = %s RETURNING {_COLS}", (name, group_id),
        ).fetchone()
    except psycopg.errors.UniqueViolation:
        raise Conflict(f"'{name}' already exists here") from None
    if row is None:
        raise NotFound(f"Group {group_id} not found")
    return row


def delete_group(conn, group_id: int) -> None:
    try:
        deleted = conn.execute("DELETE FROM plant_groups WHERE id = %s", (group_id,)).rowcount
    except (psycopg.errors.ForeignKeyViolation, psycopg.errors.RestrictViolation):
        raise Conflict("This group is not empty. Move or delete what is in it first") from None
    if deleted == 0:
        raise NotFound(f"Group {group_id} not found")


def assign_lines(conn, line_codes: list[str], branch_id: int | None) -> None:
    """Move lines into a branch (or out of any), all of them or none."""
    check_branch(conn, branch_id)
    for code in line_codes:
        devices.get_line(conn, code)  # NotFound names the missing one
    conn.execute("UPDATE lines SET branch_id = %s WHERE code = ANY(%s)", (branch_id, line_codes))
