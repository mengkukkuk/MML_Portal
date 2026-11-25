"""Reports > Analysis: the per-batch Stick / Pack / Carton summary.

Reads each selected plant's `v_batch_production_summary` view.
"""
from contextlib import contextmanager
from datetime import datetime

import psycopg
import pytest
from fastapi import HTTPException

import db
import reports

USER = {"id": 1, "role": "operator"}
START = datetime(2026, 11, 1)
END = datetime(2026, 11, 8)


def _capture_sql(monkeypatch, schema="vision_data2"):
    captured = []

    class Connection:
        def execute(self, statement, params):
            captured.append((statement.as_string(None), params))
            return type("R", (), {"fetchall": lambda _self: []})()

    @contextmanager
    def source_conn(_datasource_id):
        yield Connection(), schema

    monkeypatch.setattr(db, "_table_source_conn", source_conn)
    return captured


def test_query_reads_the_view_in_the_sources_own_schema(monkeypatch):
    captured = _capture_sql(monkeypatch)

    db.fetch_batch_production_summary("t0", "t1", datasource_id=86)

    statement, params = captured[0]
    assert '"vision_data2"."v_batch_production_summary"' in statement
    # A batch is in the window when it started before the end and was last
    # written after the start.
    assert "created_at < %s" in statement
    assert "COALESCE(updated_at, created_at) >= %s" in statement
    assert "ORDER BY created_at DESC, batch_id DESC" in statement
    assert params == ("t1", "t0", db.MAX_BATCH_PRODUCTION_ROWS)


def test_query_takes_every_column_so_a_view_without_location_still_answers(monkeypatch):
    captured = _capture_sql(monkeypatch)

    db.fetch_batch_production_summary("t0", "t1", datasource_id=86)

    assert captured[0][0].lstrip().startswith("SELECT * FROM")


def _plants(monkeypatch, rows_by_source):
    def fetch(_start, _end, datasource_id=None):
        result = rows_by_source[datasource_id]
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(db, "fetch_batch_production_summary", fetch)
    monkeypatch.setattr(db, "datasource_names", lambda ids: {i: f"plant {i}" for i in ids})


def _batch(batch_id, day):
    return {"batch_id": batch_id, "created_at": datetime(2026, 11, day), "stick": 0}


def _run(ids):
    return reports.batch_production(start=START, end=END, _user=USER, datasource_ids=ids)


def test_two_plants_rows_are_merged_newest_first_and_tagged(monkeypatch):
    _plants(monkeypatch, {1: [_batch(5, 6), _batch(4, 2)], 2: [_batch(9, 4)]})

    out = _run([1, 2])

    assert [r["batch_id"] for r in out["rows"]] == [5, 9, 4]
    assert [r["datasource_name"] for r in out["rows"]] == ["plant 1", "plant 2", "plant 1"]
    assert out["truncated"] is False


def test_truncated_means_one_plant_hit_the_cap_not_the_merged_count(monkeypatch):
    monkeypatch.setattr(db, "MAX_BATCH_PRODUCTION_ROWS", 2)
    _plants(monkeypatch, {1: [_batch(1, 2)], 2: [_batch(2, 3)]})
    assert _run([1, 2])["truncated"] is False

    _plants(monkeypatch, {1: [_batch(1, 2), _batch(3, 4)], 2: []})
    assert _run([1, 2])["truncated"] is True


def test_a_plant_without_the_view_is_empty_and_a_dead_one_is_reported(monkeypatch):
    _plants(monkeypatch, {
        1: psycopg.errors.UndefinedTable("no view here"),
        2: psycopg.OperationalError("plant offline"),
    })

    out = _run([1, 2])

    assert out["rows"] == []
    assert [s["ok"] for s in out["sources"]] == [True, False]


def test_a_backwards_window_is_rejected(monkeypatch):
    _plants(monkeypatch, {1: []})

    with pytest.raises(HTTPException) as exc:
        reports.batch_production(start=END, end=START, _user=USER, datasource_ids=[1])

    assert exc.value.status_code == 400


def test_the_route_is_registered_on_the_reports_router():
    assert "/api/reports/batch-production" in {r.path for r in reports.router.routes}
