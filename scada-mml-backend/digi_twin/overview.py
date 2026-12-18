"""Read model behind the Overview page and the live device views."""
from datetime import datetime, timedelta, timezone
from typing import Any

from . import devices, events, settings
from .errors import NotFound


def _with_online(row: dict[str, Any], now: datetime) -> dict[str, Any]:
    seen = row.get("last_seen_at")
    row["online"] = bool(
        seen and (now - seen) <= timedelta(seconds=settings.ONLINE_WINDOW_S)
    )
    return row


def live_devices(conn, line_id: int | None = None) -> list[dict[str, Any]]:
    now = datetime.now(timezone.utc)
    q = "SELECT * FROM v_device_live"
    params: tuple = ()
    if line_id is not None:
        q += " WHERE line_id = %s"
        params = (line_id,)
    return [_with_online(r, now) for r in conn.execute(q + " ORDER BY device_id", params)]


def device_live(conn, code: str) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM v_device_live WHERE code = %s", (code,)).fetchone()
    if row is None:
        raise NotFound(f"Device '{code}' not found")
    return _with_online(row, datetime.now(timezone.utc))


def yield_trend(conn, line_id: int, hours: int) -> list[dict[str, Any]]:
    """Hourly buckets of OK/NG for the line's inspection results, oldest first."""
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    return conn.execute(
        """SELECT date_trunc('hour', r.measured_at) AS hour,
                  count(*)::int AS total, count(*) FILTER (WHERE r.ok)::int AS ok,
                  round(100.0 * count(*) FILTER (WHERE r.ok) / count(*), 1)::float8 AS yield_pct
           FROM inspection_results r JOIN devices d ON d.id = r.device_id
           WHERE d.line_id = %s AND r.measured_at >= %s
           GROUP BY 1 ORDER BY 1""",
        (line_id, since),
    ).fetchall()


def overview(conn, line_code: str | None, hours: int = 12) -> dict[str, Any]:
    line = devices.get_line(conn, line_code) if line_code else devices.first_line(conn)
    if line is None:
        return {"line": None, "kpi": None, "devices": [], "yield_trend": [], "events": [],
                "server_time": datetime.now(timezone.utc)}
    kpi = conn.execute("SELECT * FROM v_line_kpi WHERE line_id = %s", (line["id"],)).fetchone()
    return {
        "line": {"id": line["id"], "code": line["code"], "name": line["name"],
                 "active_sku_id": line["active_sku_id"]},
        "kpi": kpi,
        "devices": live_devices(conn, line["id"]),
        "yield_trend": yield_trend(conn, line["id"], hours),
        "events": events.list_events(conn, line_code=line["code"], device_code=None,
                                     open_only=False, limit=20),
        "server_time": datetime.now(timezone.utc),
    }
