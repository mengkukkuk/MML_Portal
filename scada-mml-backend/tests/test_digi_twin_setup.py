"""Engineering Setup backend: pulled-version tracking, stale-edit protection, step grid,
the setup target storage and the guarded routes around it.

Like test_digi_twin_api.py, route functions are called directly and the database is a
scratch PostgreSQL (see conftest_digi_twin).
"""
import pytest

from conftest_digi_twin import clean_db, make_device, twin_database  # noqa: F401
from digi_twin import skus
from digi_twin import pool
from digi_twin.errors import Conflict, Invalid
from digi_twin.routers import ingest


def _def(key="min_score", *, lo=0.0, hi=100.0, step=1.0, default=90.0):
    return {"key": key, "label": key, "unit": "%", "min_value": lo, "max_value": hi,
            "step_value": step, "default_value": default}


@pytest.fixture
def station(clean_db):
    """A committed device with one parameter, an active SKU, and its row."""
    with pool.connection() as c:
        dev, _key = make_device(c, "ST-01")
        skus.create_sku(c, "PCB-A", "Board A", None)
        skus.set_active_sku(c, "LINE-A", "PCB-A")
        skus.replace_defs(c, dev["id"], [_def()])
    return dev


def _live(code="ST-01"):
    with pool.connection() as c:
        return c.execute("SELECT * FROM v_device_live WHERE code = %s", (code,)).fetchone()


# --- pulled-version tracking -------------------------------------------------
def test_get_config_records_pulled_version(station):
    assert _live()["config_pulled_version"] is None
    ingest.get_config(device=station)
    row = _live()
    assert row["config_pulled_version"] == row["config_version"]
    assert row["config_pulled_at"] is not None


def test_pulled_is_behind_after_apply(station):
    ingest.get_config(device=station)
    with pool.connection() as c:
        skus.apply_values(c, station["id"], "PCB-A", {"min_score": 91.0}, "admin")
    row = _live()
    assert row["config_pulled_version"] < row["config_version"]


# --- stale-edit protection ---------------------------------------------------
def _values(c, device_id):
    return {p["key"]: p["value"] for p in skus.list_params(c, device_id, "PCB-A")}


def test_apply_with_stale_expected_version_is_conflict_and_stores_nothing(station):
    with pool.connection() as c:
        v = skus.apply_values(c, station["id"], "PCB-A", {"min_score": 91.0}, "a")
    with pool.connection() as c:
        with pytest.raises(Conflict):
            skus.apply_values(c, station["id"], "PCB-A", {"min_score": 95.0}, "b",
                              expected_version=v - 1)
    with pool.connection() as c:
        assert _values(c, station["id"])["min_score"] == 91.0
        assert c.execute("SELECT config_version FROM devices WHERE id=%s",
                         (station["id"],)).fetchone()["config_version"] == v


def test_apply_with_current_expected_version_bumps_once(station):
    with pool.connection() as c:
        v0 = c.execute("SELECT config_version FROM devices WHERE id=%s",
                       (station["id"],)).fetchone()["config_version"]
        v1 = skus.apply_values(c, station["id"], "PCB-A", {"min_score": 92.0}, "a",
                               expected_version=v0)
    assert v1 == v0 + 1


def test_apply_without_expected_version_still_works(station):
    with pool.connection() as c:
        assert skus.apply_values(c, station["id"], "PCB-A", {"min_score": 93.0}, "a") >= 2


def test_reset_with_stale_expected_version_is_conflict(station):
    with pool.connection() as c:
        v = skus.apply_values(c, station["id"], "PCB-A", {"min_score": 91.0}, "a")
    with pool.connection() as c:
        with pytest.raises(Conflict):
            skus.reset_values(c, station["id"], "PCB-A", expected_version=v - 1)
        assert _values(c, station["id"])["min_score"] == 91.0


def test_reset_with_current_expected_version_restores_default(station):
    with pool.connection() as c:
        v = skus.apply_values(c, station["id"], "PCB-A", {"min_score": 91.0}, "a")
        skus.reset_values(c, station["id"], "PCB-A", expected_version=v)
        assert _values(c, station["id"])["min_score"] == 90.0


# --- step grid ---------------------------------------------------------------
@pytest.mark.parametrize("lo,step,value,ok", [
    (0.0, 0.05, 0.15, True),
    (0.0, 0.05, 0.30, True),
    (0.0, 0.05, 0.17, False),
    (1.0, 0.5, 2.5, True),
    (1.0, 0.5, 2.4, False),
    (0.0, None, 12.345, True),
])
def test_step_grid(clean_db, lo, step, value, ok):
    with pool.connection() as c:
        dev, _ = make_device(c, "ST-09")
        skus.create_sku(c, "S1", "S1", None)
        skus.replace_defs(c, dev["id"], [_def("p", lo=lo, hi=100.0, step=step, default=lo)])
        if ok:
            skus.apply_values(c, dev["id"], "S1", {"p": value}, "a")
        else:
            with pytest.raises(Invalid):
                skus.apply_values(c, dev["id"], "S1", {"p": value}, "a")


def test_step_error_names_key_and_step(clean_db):
    with pool.connection() as c:
        dev, _ = make_device(c, "ST-09")
        skus.create_sku(c, "S1", "S1", None)
        skus.replace_defs(c, dev["id"], [_def("min_score", step=5.0)])
        with pytest.raises(Invalid) as e:
            skus.apply_values(c, dev["id"], "S1", {"min_score": 91.0}, "a")
    assert "min_score" in str(e.value) and "5" in str(e.value)
