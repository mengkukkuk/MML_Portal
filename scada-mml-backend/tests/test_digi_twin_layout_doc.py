"""The 3D scene document is validated before it is stored (no database needed)."""
import copy

import pytest

from digi_twin import layout_doc
from digi_twin.errors import Invalid


def obj(id="conv-1", type="conveyor", **kw):
    base = {"id": id, "type": type, "label": id, "position": [0, 0, 0], "rotY": 0,
            "size": [6, 0.4, 1], "options": {}}
    base.update(kw)
    return base


def scene(*objects):
    return {"version": 1, "units": "m", "grid": 0.5, "objects": list(objects)}


BINDING = {"datasource_id": 3, "table": "device_readings", "value_col": "value_num",
           "filter_col": "reading_key", "filter_val": "CV-01.speed", "ts_col": "ts"}


def bad(doc, *needles):
    with pytest.raises(Invalid) as e:
        layout_doc.validate(doc)
    for n in needles:
        assert n in str(e.value)


def test_a_valid_scene_passes():
    layout_doc.validate(scene(
        obj(options={"speed": {"mode": "binding", "value": 1, "binding": BINDING, "expr": "a/10", "max": 3}}),
        obj("p-1", "product", options={"conveyorId": "conv-1", "speed": {"mode": "inherit", "value": 0}}),
    ))
    layout_doc.validate(scene())


def test_wrong_version_or_shape_is_rejected():
    bad({"version": 2, "objects": []}, "version")
    bad({"version": 1}, "objects")
    bad({"version": 1, "objects": "no"}, "objects")


def test_501_objects_rejected():
    bad(scene(*[obj(f"o-{i}") for i in range(501)]), "500")


def test_duplicate_ids_rejected():
    bad(scene(obj("a"), obj("a")), "a", "duplicate")


def test_unknown_type_rejected_and_names_the_object():
    bad(scene(obj("oven-1", "oven")), "oven-1", "type")


@pytest.mark.parametrize("value", [float("nan"), float("inf"), 1e999])
def test_non_finite_position_rejected(value):
    bad(scene(obj("conv-1", position=[value, 0, 0])), "conv-1", "position")


def test_size_must_be_positive():
    bad(scene(obj("conv-1", size=[6, 0, 1])), "conv-1", "size")


def test_rot_y_must_be_finite():
    bad(scene(obj("conv-1", rotY=float("nan"))), "conv-1", "rotY")


def test_inherit_on_a_conveyor_rejected():
    bad(scene(obj(options={"speed": {"mode": "inherit", "value": 0}})), "conv-1", "inherit")


def test_unknown_speed_mode_rejected():
    bad(scene(obj(options={"speed": {"mode": "warp", "value": 1}})), "conv-1", "mode")


def test_negative_fixed_speed_rejected():
    bad(scene(obj(options={"speed": {"mode": "fixed", "value": -1}})), "conv-1", "value")


def test_binding_mode_needs_a_binding_with_table_and_column():
    bad(scene(obj(options={"speed": {"mode": "binding", "value": 1}})), "conv-1", "binding")
    broken = copy.deepcopy(BINDING)
    broken["value_col"] = ""
    bad(scene(obj(options={"speed": {"mode": "binding", "value": 1, "binding": broken}})), "conv-1", "value_col")


def test_long_expression_rejected():
    bad(scene(obj(options={"speed": {"mode": "fixed", "value": 1, "expr": "a" * 201}})), "conv-1", "expr")


def test_the_simulator_starter_scene_is_valid_and_bound_to_reading_keys():
    from digi_twin import simulate_device
    doc = simulate_device._layout_doc()
    layout_doc.validate(doc)
    kinds = {o["type"] for o in doc["objects"]}
    assert kinds == {"conveyor", "machine", "camera", "product"}
    belts = [o for o in doc["objects"] if o["type"] == "conveyor"]
    assert [b["options"]["speed"]["binding"]["filter_val"] for b in belts] == ["CV-01.speed", "CV-02.speed"]
    products = [o for o in doc["objects"] if o["type"] == "product"]
    assert products and all(p["options"]["speed"]["mode"] == "inherit" for p in products)
    ids = {o["id"] for o in doc["objects"]}
    assert all(p["options"]["conveyorId"] in ids for p in products)
