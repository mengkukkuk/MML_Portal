"""The digital-twin data layer against a real PostgreSQL (scratch database).

Pins the contracts the routers and the 3D/inspection pages rely on:
idempotent ingest, counters and the "latest result" snapshot, the NG alert rule,
frames on disk, optimistic layout saves, parameter validation + config versions.
"""
from datetime import datetime, timedelta, timezone

import pytest

from conftest_digi_twin import clean_db, conn, jpeg_bytes, make_device, twin_database  # noqa: F401
from digi_twin import devices, events, images, keys, layouts, overview, results, skus
from digi_twin.errors import Conflict, Invalid, NotFound

NOW = datetime(2026, 12, 18, 9, 0, tzinfo=timezone.utc)


def ingest(conn, dev, seq, ok=True, at=None, frames=(), **kw):
    return results.ingest_inspection(
        conn, dev, seq=seq, ok=ok, serial_number=kw.get("serial", f"PCB-{seq:04d}"),
        defect_class=None if ok else kw.get("defect", "Missing_Screw"),
        cycle_time_ms=kw.get("cycle", 46.4), measured_at=at or NOW + timedelta(seconds=seq),
        outputs={}, frames=list(frames),
    )


# --- ingest -----------------------------------------------------------------
def test_ingest_counts_and_updates_the_snapshot(conn):
    dev, _ = make_device(conn)
    ingest(conn, dev, 1, ok=True)
    ingest(conn, dev, 2, ok=False)
    ingest(conn, dev, 3, ok=True)

    live = overview.device_live(conn, "ST-01")
    assert (live["pass_count"], live["fail_count"]) == (2, 1)
    assert live["yield_pct"] == pytest.approx(66.7, abs=0.05)
    assert live["last_seq"] == 3 and live["last_ok"] is True
    assert live["last_serial_number"] == "PCB-0003"


def test_a_retried_seq_is_a_noop(conn):
    dev, _ = make_device(conn)
    first = ingest(conn, dev, 7, ok=False)
    again = ingest(conn, dev, 7, ok=False)

    assert first["duplicate"] is False and again["duplicate"] is True
    assert again["id"] == first["id"]  # identical payload (incl. measured_at) = a genuine retry
    live = overview.device_live(conn, "ST-01")
    assert (live["pass_count"], live["fail_count"]) == (0, 1)
    assert len(events.list_events(conn, line_code=None, device_code=None, open_only=False, limit=10)) == 1


def test_a_reused_seq_with_different_content_is_a_conflict_not_a_silent_drop(conn):
    dev, _ = make_device(conn)
    ingest(conn, dev, 1, ok=True, serial="PCB-A")
    with pytest.raises(Conflict, match="seq must never repeat"):
        ingest(conn, dev, 1, ok=False, serial="PCB-B")      # a restarted device counter
    with pytest.raises(Conflict):
        ingest(conn, dev, 1, ok=True, serial="PCB-A", at=NOW + timedelta(hours=1))  # same part, other time
    live = overview.device_live(conn, "ST-01")
    assert (live["pass_count"], live["fail_count"]) == (1, 0)  # nothing was double counted or lost


def test_a_retry_without_measured_at_is_still_a_duplicate(conn):
    """The server fills measured_at when the device omits it, so it differs on a retry;
    comparing it would turn every honest retry into a 409."""
    dev, _ = make_device(conn)
    kw = dict(seq=4, ok=True, serial_number="P", defect_class=None, cycle_time_ms=1.0,
              measured_at=None, outputs={}, frames=[])
    first = results.ingest_inspection(conn, dev, **kw)
    again = results.ingest_inspection(conn, dev, **kw)
    assert again == {"id": first["id"], "duplicate": True}


def test_an_out_of_order_result_does_not_replace_the_latest(conn):
    dev, _ = make_device(conn)
    ingest(conn, dev, 2, at=NOW + timedelta(minutes=10))
    ingest(conn, dev, 1, at=NOW)  # arrives late, measured earlier

    live = overview.device_live(conn, "ST-01")
    assert live["last_seq"] == 2
    assert live["pass_count"] == 2  # it still counts


# --- NG alert rule ----------------------------------------------------------
def test_ng_raises_warning_then_critical_on_a_streak(conn):
    dev, _ = make_device(conn)
    sev = [ingest(conn, dev, n, ok=False)["event"]["severity"] for n in (1, 2, 3, 4)]
    assert sev == ["warning", "warning", "critical", "critical"]


def test_an_ok_part_breaks_the_streak(conn):
    dev, _ = make_device(conn)
    ingest(conn, dev, 1, ok=False)
    ingest(conn, dev, 2, ok=False)
    ingest(conn, dev, 3, ok=True)
    assert ingest(conn, dev, 4, ok=False)["event"]["severity"] == "warning"


def test_an_ok_result_raises_no_event(conn):
    dev, _ = make_device(conn)
    assert ingest(conn, dev, 1, ok=True)["event"] is None


def test_classify_ng_threshold():
    assert events.classify_ng(2, 3) == "warning"
    assert events.classify_ng(3, 3) == "critical"


def test_ack_is_idempotent_and_keeps_the_first_acker(conn):
    dev, _ = make_device(conn)
    eid = ingest(conn, dev, 1, ok=False)["event"]["id"]
    events.ack_event(conn, eid, "alice")
    again = events.ack_event(conn, eid, "bob")
    assert again["acked_by"] == "alice"
    with pytest.raises(NotFound):
        events.ack_event(conn, 9999, "alice")


# --- frames -----------------------------------------------------------------
def test_frame_round_trip(conn):
    dev, _ = make_device(conn)
    frame = images.prepare("Station_Image", jpeg_bytes((64, 48)))
    rid = ingest(conn, dev, 1, frames=[frame])["id"]

    data, mime = results.get_image(conn, rid, "Station_Image")
    assert data == frame.data and mime == "image/jpeg"
    assert overview.device_live(conn, "ST-01")["last_has_image"] is True
    row = results.list_results(conn, "ST-01", 10, None)[0]
    assert row["layers"] == ["Station_Image"]


def test_missing_frame_is_not_found(conn):
    dev, _ = make_device(conn)
    rid = ingest(conn, dev, 1)["id"]
    with pytest.raises(NotFound):
        results.get_image(conn, rid, "Station_Image")


@pytest.mark.parametrize("data,status", [
    (b"GIF89a....", 415), (b"\xff\xd8\xff garbage", 415), (b"x" * 10, 415),
])
def test_prepare_rejects_non_images(data, status):
    with pytest.raises(images.ImageError) as e:
        images.prepare("Station_Image", data)
    assert e.value.status == status


def test_prepare_rejects_oversize_and_bad_layer(monkeypatch):
    monkeypatch.setattr("digi_twin.settings.MAX_IMAGE_BYTES", 100)
    with pytest.raises(images.ImageError) as e:
        images.prepare("Station_Image", jpeg_bytes())
    assert e.value.status == 413
    with pytest.raises(images.ImageError):
        images.prepare("../evil", jpeg_bytes())


def test_stored_path_cannot_escape_the_image_root(conn, tmp_path):
    assert images.read("../../etc/passwd") is None
    assert images.read(str(tmp_path)) is None


# --- devices & keys ---------------------------------------------------------
def test_device_lookup_by_key_hash(conn):
    dev, key = make_device(conn)
    found = devices.get_device_by_key_hash(conn, keys.hash_key(key))
    assert found["code"] == dev["code"]
    assert keys.matches(key, found["api_key_hash"])
    assert devices.get_device_by_key_hash(conn, keys.hash_key("wrong")) is None
    assert "api_key_hash" not in devices.get_device(conn, "ST-01")  # never exposed
    assert devices.get_device(conn, "ST-01")["has_key"] is True


def test_duplicate_device_code_conflicts(conn):
    make_device(conn)
    with pytest.raises(Conflict):
        make_device(conn)


def test_rotating_a_key_invalidates_the_old_one(conn):
    dev, old = make_device(conn)
    new = keys.new_key()
    devices.set_key_hash(conn, "ST-01", keys.hash_key(new))
    assert devices.get_device_by_key_hash(conn, keys.hash_key(old)) is None
    assert devices.get_device_by_key_hash(conn, keys.hash_key(new))["code"] == "ST-01"


def test_device_code_is_validated_by_the_database(conn):
    import psycopg
    devices.create_line(conn, "L", "L")
    with pytest.raises(psycopg.errors.CheckViolation):
        devices.create_device(conn, line_code="L", code="../x", name="bad")


# --- parameters / SKU / config pull -----------------------------------------
def _setup_params(conn):
    dev, _ = make_device(conn)
    skus.create_sku(conn, "SKU-A", "Product A", None)
    skus.replace_defs(conn, dev["id"], [
        {"key": "Min_Score_Pct", "label": "Min score", "unit": "%", "min_value": 50,
         "max_value": 100, "step_value": 1, "default_value": 90},
        {"key": "Max_Shift_Mm", "label": "Max shift", "unit": "mm", "min_value": 0,
         "max_value": 1, "step_value": 0.01, "default_value": 0.15},
    ])
    return dev


def test_effective_config_follows_the_active_sku(conn):
    dev = _setup_params(conn)
    assert skus.effective_config(conn, dev)["sku"] is None

    skus.set_recipe(conn, dev["id"], "SKU-A", 5, "ST-01_Incoming.mvapp")
    skus.apply_values(conn, dev["id"], "SKU-A", {"Min_Score_Pct": 95}, "admin")
    skus.set_active_sku(conn, "LINE-A", "SKU-A")

    cfg = skus.effective_config(conn, devices.get_device(conn, "ST-01"))
    assert cfg["sku"]["code"] == "SKU-A"
    assert cfg["recipe"] == {"id": 5, "label": "ST-01_Incoming.mvapp"}
    assert cfg["parameters"] == {"Min_Score_Pct": 95, "Max_Shift_Mm": 0.15}  # default where unset


def test_apply_bumps_the_config_version_so_devices_repull(conn):
    dev = _setup_params(conn)
    v0 = devices.get_device(conn, "ST-01")["config_version"]
    v1 = skus.apply_values(conn, dev["id"], "SKU-A", {"Min_Score_Pct": 92}, "admin")
    v2 = skus.reset_values(conn, dev["id"], "SKU-A")
    assert v0 < v1 < v2
    assert {p["key"]: p["value"] for p in skus.list_params(conn, dev["id"], "SKU-A")}["Min_Score_Pct"] == 90


def test_switching_the_active_sku_bumps_every_device_on_the_line(conn):
    a, _ = make_device(conn, "ST-01")
    b, _ = make_device(conn, "ST-02")
    skus.create_sku(conn, "SKU-A", "A", None)
    before = [devices.get_device(conn, c)["config_version"] for c in ("ST-01", "ST-02")]
    skus.set_active_sku(conn, "LINE-A", "SKU-A")
    after = [devices.get_device(conn, c)["config_version"] for c in ("ST-01", "ST-02")]
    assert all(x > y for x, y in zip(after, before))


@pytest.mark.parametrize("values", [{"Min_Score_Pct": 101}, {"Min_Score_Pct": 10}, {"Nope": 1}])
def test_apply_rejects_out_of_range_and_unknown_keys(conn, values):
    dev = _setup_params(conn)
    with pytest.raises(Invalid):
        skus.apply_values(conn, dev["id"], "SKU-A", values, "admin")


def test_defs_reject_inverted_range_and_stray_default(conn):
    dev, _ = make_device(conn)
    with pytest.raises(Invalid):
        skus.replace_defs(conn, dev["id"], [{"key": "k", "label": "k", "min_value": 5,
                                             "max_value": 1, "default_value": 3}])
    with pytest.raises(Invalid):
        skus.replace_defs(conn, dev["id"], [{"key": "k", "label": "k", "min_value": 0,
                                             "max_value": 1, "default_value": 3}])


def test_an_inactive_sku_cannot_be_activated(conn):
    make_device(conn)
    skus.create_sku(conn, "OLD", "Old", None)
    skus.update_sku(conn, "OLD", {"active": False})
    with pytest.raises(Invalid):
        skus.set_active_sku(conn, "LINE-A", "OLD")


# --- layouts ----------------------------------------------------------------
def test_layout_save_requires_the_current_revision(conn):
    make_device(conn)
    lay = layouts.create_layout(conn, "LINE-A", "Main", {"objects": []}, "admin")
    assert lay["revision"] == 1

    saved = layouts.update_layout(conn, lay["id"], revision=1, doc={"objects": [1]}, name=None, user="admin")
    assert saved["revision"] == 2 and saved["doc"] == {"objects": [1]}

    with pytest.raises(Conflict):  # a second editor still on revision 1
        layouts.update_layout(conn, lay["id"], revision=1, doc={"objects": [2]}, name=None, user="bob")
    assert layouts.get_layout(conn, lay["id"])["doc"] == {"objects": [1]}
    with pytest.raises(NotFound):
        layouts.update_layout(conn, 999, revision=1, doc={}, name=None, user="x")


# --- readings, overview, counters -------------------------------------------
def test_readings_store_one_typed_value_and_filter(conn):
    dev, _ = make_device(conn, "CV-01", device_type="conveyor")
    results.insert_readings(conn, dev["id"], [
        {"tag": "speed", "value_num": 1.5, "ts": NOW},
        {"tag": "door", "value_bool": True, "ts": NOW},
        {"tag": "mode", "value_text": "auto", "ts": NOW + timedelta(seconds=1)},
    ])
    assert [r["tag"] for r in results.list_readings(conn, "CV-01", "speed", None, None, 10)] == ["speed"]
    assert len(results.list_readings(conn, "CV-01", None, NOW, NOW + timedelta(seconds=1), 10)) == 2
    assert devices.get_device(conn, "CV-01")["last_seen_at"] is not None


def test_a_reading_must_carry_exactly_one_value(conn):
    import psycopg
    dev, _ = make_device(conn, "CV-01", device_type="conveyor")
    with pytest.raises(psycopg.errors.CheckViolation):
        results.insert_readings(conn, dev["id"], [{"tag": "x", "ts": NOW}])


def test_overview_aggregates_the_line(conn):
    a, _ = make_device(conn, "ST-01")
    b, _ = make_device(conn, "ST-02")
    make_device(conn, "CV-01", device_type="conveyor")
    now = datetime.now(timezone.utc)
    for n in range(1, 5):
        ingest(conn, a, n, ok=n != 4, at=now)       # 3 OK, 1 NG
    ingest(conn, b, 1, ok=False, at=now)

    ov = overview.overview(conn, None)
    assert ov["line"]["code"] == "LINE-A"
    assert (ov["kpi"]["pass_count"], ov["kpi"]["fail_count"]) == (3, 2)
    assert ov["kpi"]["yield_pct"] == 60.0
    assert {d["code"] for d in ov["devices"]} == {"ST-01", "ST-02", "CV-01"}
    assert all(d["online"] for d in ov["devices"] if d["code"] != "CV-01")
    assert sum(b["total"] for b in ov["yield_trend"]) == 5
    assert len(ov["events"]) == 2


def test_overview_with_no_line_is_empty_not_an_error(conn):
    assert overview.overview(conn, None)["line"] is None


def test_reset_counters_keeps_history(conn):
    dev, _ = make_device(conn)
    ingest(conn, dev, 1, ok=False)
    results.reset_counters(conn, "ST-01")
    live = overview.device_live(conn, "ST-01")
    assert (live["pass_count"], live["fail_count"]) == (0, 0)
    assert len(results.list_results(conn, "ST-01", 10, None)) == 1
    with pytest.raises(NotFound):
        results.reset_counters(conn, "NOPE")


def test_results_page_by_id(conn):
    dev, _ = make_device(conn)
    for n in range(1, 6):
        ingest(conn, dev, n)
    page1 = results.list_results(conn, "ST-01", 2, None)
    page2 = results.list_results(conn, "ST-01", 2, page1[-1]["id"])
    assert [r["seq"] for r in page1] == [5, 4] and [r["seq"] for r in page2] == [3, 2]


# --- reading_key: a bindable single-column key for the long readings table -----
def test_insert_readings_sets_reading_key(conn):
    dev, _ = make_device(conn, "ST-01", device_type="conveyor")
    results.insert_readings(conn, dev["id"], [{"tag": "speed", "value_num": 1.2, "ts": NOW}])
    key = conn.execute("SELECT reading_key FROM device_readings").fetchone()["reading_key"]
    assert key == "ST-01.speed"


def test_reading_key_backfilled_for_existing_rows(conn):
    from digi_twin import ddl
    dev, _ = make_device(conn, "CV-01", device_type="conveyor")
    results.insert_readings(conn, dev["id"], [{"tag": "speed", "value_num": 1.0, "ts": NOW}])
    conn.execute("UPDATE device_readings SET reading_key = NULL")
    # the DDL file is idempotent; re-applying it is what a boot after an upgrade does
    with open(ddl.SQL_PATH, encoding="utf-8") as fh:
        conn.execute(fh.read())
    assert conn.execute("SELECT reading_key FROM device_readings").fetchone()["reading_key"] == "CV-01.speed"


def test_reading_key_index_exists(conn):
    row = conn.execute(
        "SELECT 1 FROM pg_indexes WHERE schemaname = 'digi_twin' "
        "AND indexname = 'idx_device_readings_key_ts'").fetchone()
    assert row is not None
