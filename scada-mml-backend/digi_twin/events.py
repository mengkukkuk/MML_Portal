"""The Alerts list. An NG inspection result raises one event."""
from typing import Any

from .errors import NotFound


def classify_ng(ng_streak: int, threshold: int) -> str:
    """`critical` once a device has produced `threshold` NG results in a row
    (the new one included), `warning` for any earlier NG."""
    return "critical" if ng_streak >= threshold else "warning"


def ng_message(device_name: str, serial: str | None, defect: str | None,
               cycle_ms: float | None) -> str:
    who = serial or "part"
    what = f" ({defect})" if defect else ""
    took = f" in {cycle_ms:.0f} ms" if cycle_ms is not None else ""
    return f"{device_name} NOK defect: {who} failed optical check{what}{took}"


def ng_streak(conn, device_id: int, new_result_id: int, threshold: int) -> int:
    """Consecutive NG results ending at the new one, counted only as far as the
    threshold needs (so the query stays a tiny index scan)."""
    prior = conn.execute(
        """SELECT ok FROM inspection_results
           WHERE device_id = %s AND id <> %s
           ORDER BY measured_at DESC, id DESC LIMIT %s""",
        (device_id, new_result_id, max(threshold - 1, 0)),
    ).fetchall()
    streak = 1
    for row in prior:
        if row["ok"]:
            break
        streak += 1
    return streak


def raise_ng_event(conn, device: dict[str, Any], result_id: int, serial: str | None,
                   defect: str | None, cycle_ms: float | None, threshold: int) -> dict[str, Any]:
    severity = classify_ng(ng_streak(conn, device["id"], result_id, threshold), threshold)
    return conn.execute(
        """INSERT INTO twin_events (device_id, severity, kind, message, result_id)
           VALUES (%s, %s, 'NOK_DEFECT', %s, %s) RETURNING id, severity""",
        (device["id"], severity, ng_message(device["name"], serial, defect, cycle_ms), result_id),
    ).fetchone()


def list_events(conn, *, line_code: str | None, device_code: str | None, open_only: bool,
                limit: int) -> list[dict[str, Any]]:
    where, params = [], []
    if line_code:
        where.append("l.code = %s"); params.append(line_code)
    if device_code:
        where.append("d.code = %s"); params.append(device_code)
    if open_only:
        where.append("e.acked_at IS NULL")
    q = """SELECT e.id, e.severity, e.kind, e.message, e.ts, e.result_id, e.acked_by, e.acked_at,
                  d.code AS device_code, d.name AS device_name
           FROM twin_events e JOIN devices d ON d.id = e.device_id
           JOIN lines l ON l.id = d.line_id"""
    if where:
        q += " WHERE " + " AND ".join(where)
    q += " ORDER BY e.ts DESC, e.id DESC LIMIT %s"
    return conn.execute(q, (*params, limit)).fetchall()


def ack_event(conn, event_id: int, user: str) -> dict[str, Any]:
    row = conn.execute(
        """UPDATE twin_events SET acked_by = COALESCE(acked_by, %s), acked_at = COALESCE(acked_at, now())
           WHERE id = %s RETURNING id, acked_by, acked_at""",
        (user, event_id),
    ).fetchone()
    if row is None:
        raise NotFound(f"Event {event_id} not found")
    return row
