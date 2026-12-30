"""POST /api/schema/rows/batch: every item answers what GET /rows would have for it alone."""
import psycopg
import pytest

import config
import db
import schema as schema_router

USER = {"id": 1, "username": "tester", "role": "admin"}


def _batch(*items, sources=(1, 2)):
    body = schema_router.RowsBatchIn(items=[schema_router.RowsSpecIn(**i) for i in items])
    return schema_router.get_rows_batch(body, USER, list(sources))["results"]


@pytest.fixture
def names(monkeypatch):
    monkeypatch.setattr(db, "datasource_names", lambda ids: {i: f"Plant {i}" for i in ids})


def test_one_read_per_source_and_pinned_items_only_ask_their_own(monkeypatch, names):
    calls = []

    def many(specs, ds):
        calls.append((ds, [s["columns"] for s in specs]))
        return [(True, [{"a": ds}], None)] * len(specs)

    monkeypatch.setattr(db, "table_rows_many", many)
    pinned, followed = _batch({"table": "t", "cols": ["a", "b", "a"], "datasource_id": 2}, {"table": "t", "cols": ["a"]})
    assert sorted(calls) == [(1, [["a"]]), (2, [["a", "b"], ["a"]])]
    assert [t["datasource_id"] for t in pinned["tables"]] == [2]
    assert pinned["tables"][0]["columns"] == ["a", "b"]
    assert [(t["datasource_name"], t["rows"]) for t in followed["tables"]] == [("Plant 1", [{"a": 1}]), ("Plant 2", [{"a": 2}])]


def test_an_unreadable_table_is_a_400_for_that_card_only(monkeypatch, names):
    monkeypatch.setattr(db, "table_rows_many", lambda specs, ds: [
        (False, None, "Table not found: 'nope'") if s["table"] == "nope" else (True, [], None) for s in specs])
    good, bad = _batch({"table": "t", "cols": ["a"]}, {"table": "nope", "cols": ["a"]})
    assert good["status"] == 200 and good["tables"][0]["rows"] == []
    assert bad["status"] == 400 and "nope" in bad["detail"]["error"]


def test_a_dead_source_is_reported_and_the_other_still_answers(monkeypatch, names):
    def many(specs, ds):
        if ds == 1:
            raise psycopg.OperationalError("connection refused")
        return [(True, [{"a": 1}], None)] * len(specs)

    monkeypatch.setattr(db, "table_rows_many", many)
    both, dead = _batch({"table": "t", "cols": ["a"]}, {"table": "t", "cols": ["a"], "datasource_id": 1})
    assert both["status"] == 200 and [s["ok"] for s in both["sources"]] == [False, True]
    assert dead["status"] == 400


@pytest.fixture
def readings(monkeypatch):
    """A throwaway table in the app database, visible to one connection only."""
    try:
        conn = psycopg.connect(host=config.APP_DB_HOST, port=config.APP_DB_PORT, dbname=config.APP_DB_NAME,
                               user=config.APP_DB_USER, password=config.APP_DB_PASSWORD, connect_timeout=3,
                               row_factory=psycopg.rows.dict_row)
    except psycopg.Error as e:
        pytest.skip(f"PostgreSQL not reachable: {e}")
    yield conn
    conn.rollback()
    conn.close()


SPEC = {"columns": ["n"], "filter_col": None, "filter_val": None, "ts_col": None, "limit": 1}


@pytest.fixture
def source(monkeypatch, readings):
    from contextlib import contextmanager

    from db import tables

    @contextmanager
    def conn(_ds):
        yield readings, "pg_temp"

    monkeypatch.setattr(tables, "_table_source_conn", conn)
    return readings


def test_a_slow_table_only_costs_its_own_card(monkeypatch, source):
    from db import series

    def rows_on(conn, _schema, table, **_):
        return conn.execute("SELECT pg_sleep(5)" if table == "slow" else "SELECT 1 AS n").fetchall()

    monkeypatch.setattr(series, "_rows_on", rows_on)
    monkeypatch.setattr(series, "ROWS_MANY_ITEM_MS", 100)
    out = db.table_rows_many([{**SPEC, "table": t} for t in ("fast", "slow", "fast")], None)
    assert out == [(True, [{"n": 1}], None), (False, None, series._TOO_SLOW), (True, [{"n": 1}], None)]


def test_many_slow_tables_still_answer_before_the_source_is_given_up_on(monkeypatch, source):
    from db import series

    monkeypatch.setattr(series, "_rows_on", lambda conn, *_a, **_k: conn.execute("SELECT 1 AS n").fetchall())
    monkeypatch.setattr(series, "ROWS_MANY_BUDGET_S", -1)
    assert db.table_rows_many([{**SPEC, "table": "t"}], None) == [(False, None, series._TOO_SLOW)]
    assert series.config.FANOUT_TIMEOUT_S * 0.6 + series.ROWS_MANY_ITEM_MS / 1000 < series.config.FANOUT_TIMEOUT_S


def test_the_reader_keeps_order_and_survives_a_failed_statement(monkeypatch, source, readings):
    from db import tables

    readings.execute("CREATE TEMP TABLE wall_rows (pos text, n int, ts timestamptz)")
    readings.execute("INSERT INTO wall_rows VALUES ('a', 1, now() - interval '1 h'), ('a', 2, now()), ('b', 3, now()), ('a', 9, NULL)")
    readings.commit()

    def known(_conn, _schema, table, *cols):
        if table == "bad":
            raise ValueError("Unknown table: 'bad'")
        return {"pos": "text", "n": "integer", "ts": "timestamp with time zone"}

    monkeypatch.setattr(tables, "_safe_identifiers", known)
    spec = {"columns": ["n"], "filter_col": "pos", "filter_val": "a", "ts_col": "ts", "limit": 1}
    out = db.table_rows_many([
        {**spec, "table": "bad"}, {**spec, "table": "gone"},
        {**spec, "table": "wall_rows"}, {**spec, "table": "wall_rows", "filter_val": "b"},
    ], None)
    assert out == [(False, None, "Unknown table: 'bad'"), (True, [], None), (True, [{"n": 2}], None), (True, [{"n": 3}], None)]
