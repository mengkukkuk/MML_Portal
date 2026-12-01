"""The sidebar's alarm badge: SUM(variables_tag.alarm_no) > 0, checked on a timer.

No database is involved: the SQL runs against a stub connection, and the
checker's reads are patched on `db`.
"""
from contextlib import contextmanager

import psycopg
import pytest

import alarm_status
import alarms as alarms_router
import db

USER = {"id": 1, "username": "tester", "role": "admin"}


class _Conn:
    def __init__(self, row=None, error=None):
        self.row, self.error, self.queries = row, error, []

    def execute(self, query, params=None):
        self.queries.append(query)
        if self.error:
            raise self.error
        return self

    def fetchone(self):
        return self.row


def _stub_conn(monkeypatch, conn):
    @contextmanager
    def fake_conn(datasource_id):
        yield conn, "public"

    monkeypatch.setattr(db, "_table_source_conn", fake_conn)


@pytest.fixture
def plants(monkeypatch):
    """What each source answers: an int, None, or an exception to raise."""
    answers = {}
    asked = []

    def alarm_no_sum(datasource_id=None):
        asked.append(datasource_id)
        value = answers[datasource_id]
        if isinstance(value, Exception):
            raise value
        return value

    alarm_status.reset()
    monkeypatch.setattr(db, "alarm_no_sum", alarm_no_sum)
    monkeypatch.setattr(db, "datasource_names",
                        lambda ids: {i: f"Plant {i}" for i in ids})
    monkeypatch.setattr(db, "sampled_datasource_ids", lambda: [1, 2])
    monkeypatch.setattr(db, "default_datasource", lambda: {"id": 1})
    answers.update({1: 0, 2: 0})
    yield type("Plants", (), {"answers": answers, "asked": asked})
    alarm_status.reset()


# --- The query ----------------------------------------------------------------
def test_sums_alarm_no_over_the_rows_that_have_one(monkeypatch):
    conn = _Conn({"total": 42})
    _stub_conn(monkeypatch, conn)
    assert db.alarm_no_sum(3) == 42
    text = conn.queries[0].as_string(None)
    assert "SUM(alarm_no)" in text
    assert '"public"."variables_tag"' in text
    assert "WHERE alarm_no IS NOT NULL" in text


def test_no_rows_in_alarm_is_zero(monkeypatch):
    _stub_conn(monkeypatch, _Conn({"total": 0}))
    assert db.alarm_no_sum(3) == 0


@pytest.mark.parametrize("error", [
    psycopg.errors.UndefinedTable("no variables_tag"),
    psycopg.errors.UndefinedColumn("no alarm_no"),
])
def test_a_source_without_alarm_columns_answers_none(monkeypatch, error):
    _stub_conn(monkeypatch, _Conn(error=error))
    assert db.alarm_no_sum(3) is None


# --- The checker --------------------------------------------------------------
def test_a_positive_sum_is_an_active_alarm(plants):
    plants.answers[2] = 7
    alarm_status.refresh()
    assert alarm_status.status_for([1, 2])["active"] is True


def test_all_zero_is_not(plants):
    alarm_status.refresh()
    assert alarm_status.status_for([1, 2])["active"] is False


def test_only_the_callers_sources_count(plants):
    plants.answers[2] = 7
    alarm_status.refresh()
    assert alarm_status.status_for([1])["active"] is False


def test_the_default_source_is_checked_even_when_nobody_selected_it(plants, monkeypatch):
    """A user with no selection reads the default source, so it must be checked."""
    monkeypatch.setattr(db, "sampled_datasource_ids", lambda: [2])
    plants.answers[1] = 5
    alarm_status.refresh()
    assert alarm_status.status_for([1])["active"] is True


def test_an_unreachable_source_keeps_its_alarm_and_says_so(plants):
    plants.answers[2] = 7
    alarm_status.refresh()
    plants.answers[2] = psycopg.OperationalError("connection refused")
    alarm_status.refresh()
    body = alarm_status.status_for([2])
    assert body["active"] is True
    assert body["sources"] == [{
        "datasource_id": 2, "datasource_name": "Plant 2",
        "ok": False, "error": "connection refused",
    }]


def test_a_failing_source_is_not_retried_every_tick(plants):
    plants.answers[2] = psycopg.OperationalError("connection refused")
    alarm_status.refresh()
    plants.asked.clear()
    alarm_status.refresh()
    assert plants.asked == [1]


def test_a_source_without_alarm_columns_is_not_retried_every_tick(plants):
    plants.answers[2] = None
    alarm_status.refresh()
    plants.asked.clear()
    alarm_status.refresh()
    assert plants.asked == [1]
    assert alarm_status.status_for([2])["active"] is False


def test_a_deselected_source_is_forgotten(plants, monkeypatch):
    plants.answers[2] = 7
    alarm_status.refresh()
    monkeypatch.setattr(db, "sampled_datasource_ids", lambda: [1])
    alarm_status.refresh()
    assert alarm_status.status_for([2])["active"] is False


# --- The route ----------------------------------------------------------------
def test_the_route_answers_from_the_cache_without_querying(plants):
    plants.answers[2] = 7
    alarm_status.refresh()
    plants.asked.clear()
    body = alarms_router.alarm_state(USER, [2])
    assert body["active"] is True
    assert plants.asked == []
