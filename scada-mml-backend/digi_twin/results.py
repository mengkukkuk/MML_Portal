"""Inspection results, their frames, sensor readings and the per-device snapshot.

`ingest_inspection` is the one write path for a result: row + frames + snapshot +
alert, all inside the caller's transaction so a half-recorded part can never exist.
"""
from datetime import datetime, timezone
from typing import Any

from psycopg.types.json import Jsonb

from . import devices, events, images, settings
from .errors import Conflict, NotFound


def ingest_inspection(
    conn,
    device: dict[str, Any],
    *,
    seq: int,
    ok: bool,
    serial_number: str | None,
    defect_class: str | None,
    cycle_time_ms: float | None,
    measured_at: datetime | None,
    outputs: dict[str, Any],
    frames: list[images.Prepared],
) -> dict[str, Any]:
    """Record one inspected part. A retry of the same (device, seq) changes nothing
    and answers ``duplicate: True`` — devices may re-send after a timeout."""
    sent_at = measured_at  # None when the device did not say; the server default must not be compared
    measured_at = measured_at or datetime.now(timezone.utc)
    sku_id = conn.execute(
        "SELECT active_sku_id FROM lines WHERE id = %s", (device["line_id"],)
    ).fetchone()["active_sku_id"]

    row = conn.execute(
        """INSERT INTO inspection_results
               (device_id, seq, serial_number, sku_id, ok, defect_class, cycle_time_ms, outputs, measured_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (device_id, seq) DO NOTHING RETURNING id""",
        (device["id"], seq, serial_number, sku_id, ok, defect_class, cycle_time_ms,
         Jsonb(outputs), measured_at),
    ).fetchone()
    if row is None:
        existing = conn.execute(
            """SELECT id, ok, serial_number, defect_class, measured_at FROM inspection_results
               WHERE device_id = %s AND seq = %s""",
            (device["id"], seq),
        ).fetchone()
        if (existing["ok"] != ok or existing["serial_number"] != serial_number
                or existing["defect_class"] != defect_class
                or (sent_at is not None and existing["measured_at"] != sent_at)):
            # A device that restarts its counter would otherwise have every new result
            # answered "duplicate" and silently dropped.
            raise Conflict(
                f"seq {seq} was already used by this device for a different result - "
                "seq must never repeat (use a persistent counter, or epoch milliseconds)"
            )
        devices.touch_seen(conn, device["id"])
        return {"id": existing["id"], "duplicate": True}

    result_id = row["id"]
    for frame in frames:
        attach_image(conn, device["code"], result_id, frame)

    conn.execute(
        """INSERT INTO device_state
               (device_id, state, pass_count, fail_count, last_result_id, last_seen_at, updated_at)
           VALUES (%(dev)s, 'running', %(p)s, %(f)s, %(rid)s, now(), now())
           ON CONFLICT (device_id) DO UPDATE SET
               state = 'running',
               pass_count = device_state.pass_count + EXCLUDED.pass_count,
               fail_count = device_state.fail_count + EXCLUDED.fail_count,
               -- a late, out-of-order result must not replace a newer "latest"
               last_result_id = CASE
                   WHEN (SELECT measured_at FROM inspection_results
                         WHERE id = device_state.last_result_id) > %(ts)s
                   THEN device_state.last_result_id ELSE EXCLUDED.last_result_id END,
               last_seen_at = now(), updated_at = now()""",
        {"dev": device["id"], "p": 1 if ok else 0, "f": 0 if ok else 1, "rid": result_id,
         "ts": measured_at},
    )
    devices.touch_seen(conn, device["id"])

    event = None
    if not ok:
        event = events.raise_ng_event(
            conn, device, result_id, serial_number, defect_class, cycle_time_ms,
            settings.CRITICAL_NG_STREAK,
        )
    return {"id": result_id, "duplicate": False,
            "event": {"id": event["id"], "severity": event["severity"]} if event else None}


def attach_image(conn, device_code: str, result_id: int, frame: images.Prepared) -> dict[str, Any]:
    """Write the frame to disk and (re)point the (result, layer) row at it."""
    rel = images.store(device_code, result_id, frame.layer, frame.data, frame.ext)
    return conn.execute(
        """INSERT INTO inspection_images (result_id, layer, path, mime, width, height, bytes)
           VALUES (%s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (result_id, layer) DO UPDATE SET
               path = EXCLUDED.path, mime = EXCLUDED.mime, width = EXCLUDED.width,
               height = EXCLUDED.height, bytes = EXCLUDED.bytes, created_at = now()
           RETURNING id, layer""",
        (result_id, frame.layer, rel, frame.mime, frame.width, frame.height, len(frame.data)),
    ).fetchone()


def result_id_for_seq(conn, device_id: int, seq: int) -> int:
    row = conn.execute(
        "SELECT id FROM inspection_results WHERE device_id = %s AND seq = %s", (device_id, seq)
    ).fetchone()
    if row is None:
        raise NotFound(f"No result with seq {seq} for this device")
    return row["id"]


def list_results(conn, device_code: str, limit: int, before_id: int | None) -> list[dict[str, Any]]:
    return conn.execute(
        """SELECT r.id, r.seq, r.serial_number, r.ok, r.defect_class, r.cycle_time_ms, r.outputs,
                  r.measured_at,
                  COALESCE((SELECT array_agg(i.layer ORDER BY i.layer) FROM inspection_images i
                            WHERE i.result_id = r.id), '{}') AS layers
           FROM inspection_results r JOIN devices d ON d.id = r.device_id
           WHERE d.code = %s AND (%s::bigint IS NULL OR r.id < %s)
           ORDER BY r.id DESC LIMIT %s""",
        (device_code, before_id, before_id, limit),
    ).fetchall()


def get_image(conn, result_id: int, layer: str) -> tuple[bytes, str]:
    """(bytes, mime) of a frame; NotFound if the row or the file is missing."""
    row = conn.execute(
        "SELECT path, mime FROM inspection_images WHERE result_id = %s AND layer = %s",
        (result_id, layer),
    ).fetchone()
    data = images.read(row["path"]) if row else None
    if data is None:
        raise NotFound("Image not found")
    return data, row["mime"]


def reset_counters(conn, device_code: str) -> None:
    cur = conn.execute(
        """UPDATE device_state SET pass_count = 0, fail_count = 0, counters_since = now(),
                  updated_at = now()
           WHERE device_id = (SELECT id FROM devices WHERE code = %s)""",
        (device_code,),
    )
    if cur.rowcount == 0:
        devices.get_device(conn, device_code)  # NotFound if the device is unknown


# --- sensor readings --------------------------------------------------------
def insert_readings(conn, device_id: int, rows: list[dict[str, Any]]) -> int:
    now = datetime.now(timezone.utc)
    with conn.cursor() as cur:
        cur.executemany(
            """INSERT INTO device_readings
                   (device_id, tag, reading_key, value_num, value_text, value_bool, quality, ts)
               VALUES (%s, %s, (SELECT code FROM devices WHERE id = %s) || '.' || %s,
                       %s, %s, %s, %s, %s)""",
            [
                (device_id, r["tag"], device_id, r["tag"], r.get("value_num"), r.get("value_text"), r.get("value_bool"),
                 r.get("quality", "good"), r.get("ts") or now)
                for r in rows
            ],
        )
    devices.touch_seen(conn, device_id)
    return len(rows)


def list_readings(conn, device_code: str, tag: str | None, start: datetime | None,
                  end: datetime | None, limit: int) -> list[dict[str, Any]]:
    return conn.execute(
        """SELECT r.tag, r.value_num, r.value_text, r.value_bool, r.quality, r.ts
           FROM device_readings r JOIN devices d ON d.id = r.device_id
           WHERE d.code = %s AND (%s::text IS NULL OR r.tag = %s)
             AND (%s::timestamptz IS NULL OR r.ts >= %s)
             AND (%s::timestamptz IS NULL OR r.ts < %s)
           ORDER BY r.ts DESC LIMIT %s""",
        (device_code, tag, tag, start, start, end, end, limit),
    ).fetchall()
