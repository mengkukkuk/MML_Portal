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


# --- setup target storage ----------------------------------------------------
from pydantic import ValidationError  # noqa: E402

from conftest_digi_twin import conn  # noqa: E402,F401
from digi_twin import devices, models, setup_targets  # noqa: E402


def _spec(**over):
    spec = dict(datasource_id=3, table_name="recipe_cfg", key_col="id", key_val="7",
                param_columns={"min_score": "min_score"}, sku_col=None,
                recipe_id_col=None, recipe_label_col=None)
    spec.update(over)
    return spec


def test_target_model_accepts_names_the_database_really_has():
    t = models.SetupTargetIn(**_spec(table_name="Recipe Cfg (copy)",
                                     param_columns={"min_score": "ค่า score"}, sku_col="SKU code"))
    assert t.table_name == "Recipe Cfg (copy)"
    assert t.param_columns["min_score"] == "ค่า score"


@pytest.mark.parametrize("over", [
    {"table_name": ""},
    {"table_name": "x" * 64},
    {"table_name": "a\x00b"},
    {"key_col": ""},
    {"sku_col": "bad\x07col"},
    {"datasource_id": 0},
    {"datasource_id": -2},
    {"key_val": ""},
    {"key_val": "k" * 201},
    {"param_columns": {"bad key": "c"}},
    {"param_columns": {"min_score": ""}},
])
def test_target_model_rejects(over):
    with pytest.raises(ValidationError):
        models.SetupTargetIn(**_spec(**over))


def test_target_model_forbids_unknown_fields():
    with pytest.raises(ValidationError):
        models.SetupTargetIn(**_spec(values={"min_score": 5}))


def test_put_then_get_round_trips(conn):
    dev, _ = make_device(conn, "ST-01")
    assert setup_targets.get_target(conn, dev["id"]) is None
    saved = setup_targets.put_target(conn, dev["id"], _spec(sku_col="sku"), "admin")
    got = setup_targets.get_target(conn, dev["id"])
    assert got["datasource_id"] == 3 and got["table_name"] == "recipe_cfg"
    assert got["param_columns"] == {"min_score": "min_score"}
    assert got["sku_col"] == "sku" and got["updated_by"] == "admin"
    assert saved["key_val"] == "7"


def test_second_put_replaces_the_first(conn):
    dev, _ = make_device(conn, "ST-01")
    setup_targets.put_target(conn, dev["id"], _spec(), "a")
    setup_targets.put_target(conn, dev["id"], _spec(table_name="other", key_val="9"), "b")
    assert conn.execute("SELECT count(*) AS n FROM setup_targets").fetchone()["n"] == 1
    got = setup_targets.get_target(conn, dev["id"])
    assert (got["table_name"], got["key_val"], got["updated_by"]) == ("other", "9", "b")


def test_delete_target_is_idempotent(conn):
    dev, _ = make_device(conn, "ST-01")
    setup_targets.put_target(conn, dev["id"], _spec(), "a")
    setup_targets.delete_target(conn, dev["id"])
    setup_targets.delete_target(conn, dev["id"])
    assert setup_targets.get_target(conn, dev["id"]) is None


def test_write_log_is_newest_first_and_capped(conn):
    dev, _ = make_device(conn, "ST-01")
    t = setup_targets.put_target(conn, dev["id"], _spec(), "a")
    for i in range(12):
        setup_targets.log_write(conn, dev["id"], user="admin", target=t, sku="S1",
                                old={"min_score": i}, new={"min_score": i + 1}, ok=i % 2 == 0,
                                message=f"run {i}")
    rows = setup_targets.list_writes(conn, dev["id"], limit=10)
    assert len(rows) == 10
    assert [r["message"] for r in rows][:2] == ["run 11", "run 10"]
    assert rows[0]["new_values"] == {"min_score": 12} and rows[0]["ok"] is False
    assert rows[0]["table_name"] == "recipe_cfg" and rows[0]["username"] == "admin"


def test_deleting_the_device_removes_target_and_log(conn):
    dev, _ = make_device(conn, "ST-01")
    t = setup_targets.put_target(conn, dev["id"], _spec(), "a")
    setup_targets.log_write(conn, dev["id"], user="a", target=t, sku=None, old={}, new={}, ok=True, message="")
    devices.delete_device(conn, "ST-01")
    assert conn.execute("SELECT count(*) AS n FROM setup_targets").fetchone()["n"] == 0
    assert conn.execute("SELECT count(*) AS n FROM setup_writes").fetchone()["n"] == 0
