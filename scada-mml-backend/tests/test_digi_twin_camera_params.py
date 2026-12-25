"""A camera's parameters: the one plant row its rule matches. The scratch database plays the plant."""
import json

import pytest

import auth
import digi_twin  # noqa: F401
from conftest_digi_twin import clean_db, twin_database  # noqa: F401
from digi_twin import camera_params, devices, models, pool
from digi_twin.errors import Conflict, Invalid, NotFound
from digi_twin.routers import admin, read
from test_digi_twin_plant_write import plant  # noqa: F401
from test_digi_twin_setup import _dep_callables

ADMIN = {"username": "admin", "role": "admin"}
COLS = {
    "id": "integer PRIMARY KEY", "sku": "varchar NOT NULL", "location": "varchar NOT NULL",
    "status_code": "varchar(20) NOT NULL", "threshold1": "integer", "small": "smallint",
    "must": "integer NOT NULL DEFAULT 1", "stick_mm": "double precision", "r": "real",
    "ratio": "numeric(6,2)", "edge1": "varchar(12)", "confirmmodel": "boolean",
    "calibration": "json", "seen_at": "timestamp",
}
ROWS = [
    {"id": 0, "sku": "SMSRED", "location": "Line 13", "status_code": "on process", "threshold1": 2,
     "small": 5, "stick_mm": 27.01, "r": 0.1, "ratio": 1.25, "edge1": "BlackToWhite", "confirmmodel": True},
    {"id": 1, "sku": "OTHER", "location": "Line 13", "status_code": "pending", "threshold1": 2},
]
RULES = [{"column": "location", "value": "Line 13"}, {"column": "status_code", "value": "on process"}]
# What names the row a person was looking at: its key, its unique columns and its product.
KEY = {"id": 0, "sku": "SMSRED", "location": "Line 13"}
BOUND = ["threshold1", "small", "must", "stick_mm", "r", "ratio", "edge1", "confirmmodel"]


def config(columns=BOUND, rows=RULES, table="sku_machine"):
    return {"datasource_id": 5, "table": table, "rows": rows, "columns": list(columns)}


@pytest.fixture
def machine(plant):
    plant.table("sku_machine", COLS, ROWS)
    plant.admin.execute("ALTER TABLE public.sku_machine ADD UNIQUE (sku, location)")
    return plant


def rows(machine):
    return machine.rows("sku_machine")


def by_name(data):
    return {c["name"]: c for c in data["columns"]}


def change(column, old, new):
    return {"column": column, "old": old, "new": new}


# --- read -------------------------------------------------------------------
def test_read_returns_only_the_bound_columns(machine):
    data = camera_params.read(config(["threshold1", "edge1"]))
    assert (data["matched"], data["row_key"], data["sku"]) == (1, KEY, "SMSRED")
    assert [c["name"] for c in data["columns"]] == ["threshold1", "edge1"]
    assert data["columns"][0] == {"name": "threshold1", "data_type": "integer", "kind": "int",
                                  "nullable": True, "max_length": None, "value": 2, "locked": None, "missing": False}
    assert data["columns"][1]["max_length"] == 12


def test_key_unique_rule_and_other_type_columns_are_locked(machine):
    data = camera_params.read(config(["id", "sku", "location", "status_code", "calibration", "seen_at", "edge1"]))
    assert {n: c["locked"] for n, c in by_name(data).items()} == {
        "id": "key", "sku": "key", "location": "key", "status_code": "rule",
        "calibration": "type", "seen_at": "type", "edge1": None}


def test_a_table_without_a_primary_key_is_read_only(machine):
    machine.admin.execute("ALTER TABLE public.sku_machine DROP CONSTRAINT sku_machine_pkey")
    data = camera_params.read(config(["threshold1"]))
    assert data["row_key"] is None and data["columns"][0]["locked"] == "no-key"
    with pytest.raises(Invalid, match="no primary key"):
        camera_params.write(config(["threshold1"]), {"id": 0}, [change("threshold1", 2, "3")])


def test_a_dropped_column_reads_as_missing_and_the_rest_still_read(machine):
    machine.admin.execute("ALTER TABLE public.sku_machine DROP COLUMN edge1")
    data = by_name(camera_params.read(config(["threshold1", "edge1"])))
    assert data["edge1"]["missing"] is True and data["edge1"]["value"] is None
    assert data["threshold1"]["value"] == 2


@pytest.mark.parametrize("rules, count", [
    ([{"column": "location", "value": "Line 9"}], 0),
    ([{"column": "location", "value": "Line 13"}], 2),
])
def test_a_rule_that_does_not_match_one_row_reads_nothing_and_writes_nothing(machine, rules, count):
    data = camera_params.read(config(rows=rules))
    assert (data["matched"], data["row_key"], data["sku"]) == (count, None, None)
    assert all(c["value"] is None for c in data["columns"])
    before = rows(machine)
    with pytest.raises(Conflict, match=f"matches {count} rows"):
        camera_params.write(config(rows=rules), {"id": 0}, [change("threshold1", 2, "3")])
    assert rows(machine) == before


@pytest.mark.parametrize("bad", [
    config(table="nope"),
    config(rows=[{"column": "nope", "value": "x"}]),
    config(rows=[{"column": "threshold1", "value": "abc"}]),
])
def test_a_broken_binding_is_an_error_not_a_crash(machine, bad):
    with pytest.raises(Invalid):
        camera_params.read(bad)


def test_probe_lists_every_column_with_its_current_value(machine):
    data = camera_params.probe(5, "sku_machine", RULES)
    assert [c["name"] for c in data["columns"]] == list(COLS)
    assert data["matched"] == 1 and by_name(data)["edge1"]["value"] == "BlackToWhite"
    json.dumps(data)  # timestamps, decimals and json values all travel


def test_probe_lists_columns_when_no_row_matches(machine):
    data = camera_params.probe(5, "sku_machine", [{"column": "location", "value": "Line 9"}])
    assert data["matched"] == 0 and len(data["columns"]) == len(COLS)


# --- write ------------------------------------------------------------------
def test_write_changes_exactly_the_matched_row(machine):
    data = json.loads(json.dumps(camera_params.read(config())))  # as the browser gets it
    old = {c["name"]: c["value"] for c in data["columns"]}
    other = rows(machine)[1]
    new = {"threshold1": "7", "small": "", "stick_mm": "27.5", "r": "0.2", "ratio": "0.75",
           "edge1": "WhiteToBlack", "confirmmodel": False}
    result = camera_params.write(config(), data["row_key"], [change(n, old[n], v) for n, v in new.items()])
    row = rows(machine)[0]
    assert (row["threshold1"], row["small"], row["stick_mm"], float(row["ratio"]), row["edge1"],
            row["confirmmodel"]) == (7, None, 27.5, 0.75, "WhiteToBlack", False)
    assert rows(machine)[1] == other
    assert result["old"]["threshold1"] == 2 and result["new"]["small"] is None


def test_an_old_null_and_a_whole_float_are_accepted(machine):
    machine.admin.execute("UPDATE public.sku_machine SET threshold1 = NULL, stick_mm = 1.0 WHERE id = 0")
    camera_params.write(config(), KEY, [change("threshold1", None, "4"), change("stick_mm", 1, "2")])
    row = rows(machine)[0]
    assert (row["threshold1"], row["stick_mm"]) == (4, 2.0)


def test_a_product_change_since_the_read_writes_nothing(machine):
    data = camera_params.read(config())
    machine.admin.execute("UPDATE public.sku_machine SET status_code = 'pending' WHERE id = 0")
    machine.admin.execute("UPDATE public.sku_machine SET status_code = 'on process' WHERE id = 1")
    before = rows(machine)
    with pytest.raises(Conflict, match="changed product"):
        camera_params.write(config(), data["row_key"], [change("threshold1", 2, "9")])
    assert rows(machine) == before


@pytest.mark.parametrize("sku_is_unique", [True, False])
def test_a_product_swapped_into_the_same_row_writes_nothing(machine, sku_is_unique):
    if not sku_is_unique:
        machine.admin.execute("ALTER TABLE public.sku_machine DROP CONSTRAINT sku_machine_sku_location_key")
    data = camera_params.read(config())
    machine.admin.execute("UPDATE public.sku_machine SET sku = 'NEWSKU' WHERE id = 0")  # threshold1 untouched
    before = rows(machine)
    with pytest.raises(Conflict, match="changed product"):
        camera_params.write(config(), data["row_key"], [change("threshold1", 2, "9")])
    assert rows(machine) == before


@pytest.mark.parametrize("table", ["users", "datasources"])
def test_a_sensitive_table_is_never_read(machine, table):
    machine.table(table, {"id": "integer PRIMARY KEY", "location": "text"}, [{"id": 1, "location": "Line 13"}])
    with pytest.raises(Invalid, match="Unknown table"):
        camera_params.probe(5, table, RULES[:1])


def test_a_value_changed_by_someone_else_writes_nothing(machine):
    machine.admin.execute("UPDATE public.sku_machine SET threshold1 = 3 WHERE id = 0")
    before = rows(machine)
    with pytest.raises(Conflict, match="threshold1"):
        camera_params.write(config(), KEY, [change("edge1", "BlackToWhite", "x"),
                                                  change("threshold1", 2, "9")])
    assert rows(machine) == before


@pytest.mark.parametrize("column, old, new, why", [
    ("sku", "SMSRED", "X", "read only"),
    ("status_code", "on process", "pending", "read only"),
    ("location", "Line 13", "Line 9", "not one of"),
    ("edge1", "BlackToWhite", "x" * 13, "12 characters"),
    ("threshold1", 2, "abc", "whole number"),
    ("threshold1", 2, "3000000000", "between"),
    ("small", 5, "40000", "between"),
    ("must", 1, "", "cannot be empty"),
    ("stick_mm", 27.01, "nan", "number"),
    ("ratio", 1.25, "100000", None),
    ("confirmmodel", True, "yes", "true or false"),
])
def test_a_value_that_is_not_allowed_writes_nothing(machine, column, old, new, why):
    bound = BOUND + ["sku", "status_code"]
    before = rows(machine)
    error = Invalid if why else Exception  # numeric overflow is the database's own refusal
    with pytest.raises(error, match=why):
        camera_params.write(config(bound), KEY, [change("threshold1", 2, "8") if column != "threshold1"
                                                       else change("edge1", "BlackToWhite", "ok"),
                                                       change(column, old, new)])
    assert rows(machine) == before


# --- stored binding, routes and log ------------------------------------------
def scene(params):
    return {"version": 1, "units": "m", "grid": 0.5, "objects": [
        {"id": "cam-1", "type": "camera", "label": "Camera 1", "position": [0, 0, 0], "rotY": 0,
         "size": [0.5, 1.4, 0.5], "options": {"cameraParams": params} if params else {}}]}


def layout(params):
    with pool.connection() as c:
        devices.create_line(c, "LINE-A", "Line A")
    return admin.create_layout("LINE-A", models.LayoutCreate(name="Cameras", doc=scene(params)), ADMIN)["id"]


def put(layout_id, old, new):
    body = models.CameraParamsWriteIn(row_key=KEY, changes=[change("threshold1", old, new)])
    return admin.put_camera_params(layout_id, "cam-1", body, ADMIN)


def log_rows():
    with pool.connection() as c:
        return c.execute("SELECT * FROM camera_param_writes ORDER BY id").fetchall()


def test_the_stored_binding_drives_the_read(clean_db, machine):
    lid = layout(config(["threshold1"]))
    data = read.get_camera_params(lid, "cam-1")
    assert [c["name"] for c in data["columns"]] == ["threshold1"] and data["table"] == "sku_machine"


@pytest.mark.parametrize("params, object_id", [(None, "cam-1"), (config(), "cam-9")])
def test_a_camera_without_a_binding_is_not_found(clean_db, machine, params, object_id):
    lid = layout(params)
    with pytest.raises(NotFound):
        read.get_camera_params(lid, object_id)


def test_every_write_attempt_is_logged(clean_db, machine):
    lid = layout(config(["threshold1"]))
    assert put(lid, 2, "7")["written"] is True
    with pytest.raises(Conflict):
        put(lid, 2, "9")
    first, second = log_rows()
    assert (first["ok"], first["username"], first["layout_id"], first["object_id"]) == (True, "admin", lid, "cam-1")
    assert first["old_values"] == {"threshold1": 2} and first["new_values"] == {"threshold1": 7}
    assert second["ok"] is False and "threshold1" in second["message"]


def test_the_probe_route(machine):
    body = models.CameraParamsProbeIn(datasource_id=5, table="sku_machine", rows=RULES)
    assert admin.probe_camera_params(body, ADMIN)["matched"] == 1


def test_only_admins_probe_and_write():
    def routes(router):
        return {(m, r.path): _dep_callables(r) for r in router.routes for m in r.methods}

    path = "/api/digital-twin/layouts/{layout_id}/objects/{object_id}/params"
    writes = routes(admin.router)
    assert auth.require_admin in writes[("PUT", path)]
    assert auth.require_admin in writes[("POST", "/api/digital-twin/camera-params/probe")]
    reads = routes(read.router)[("GET", path)]
    assert auth.get_current_user in reads and auth.require_admin not in reads
