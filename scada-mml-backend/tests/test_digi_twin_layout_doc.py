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


def test_every_simulated_conveyor_reports_a_speed_and_the_oven_a_temperature():
    from digi_twin import simulate_device
    for code, (_, kind) in simulate_device.SENSORS.items():
        tag, value = simulate_device._sensor_reading(code)
        assert tag == ("speed" if kind == "conveyor" else "temperature"), code
        assert isinstance(value, float)
    belts = [c for c, (_, k) in simulate_device.SENSORS.items() if k == "conveyor"]
    assert len(belts) >= 2


def test_starter_scene_links_objects_to_devices_at_the_top_level():
    from digi_twin import simulate_device
    doc = simulate_device._layout_doc()
    linked = {o["id"]: o.get("device_code") for o in doc["objects"]}
    assert linked["conv-1"] == "CV-01" and linked["conv-2"] == "CV-02" and linked["oven-1"] == "OV-01"
    assert [linked[f"st-{i}"] for i in range(1, 5)] == ["ST-01", "ST-02", "ST-03", "ST-04"]
    assert all("device_code" not in o["options"] for o in doc["objects"])


# --- camera options: image folder and inspection data ---------------------------
def cam(**options):
    return obj("cam-1", "camera", size=[0.6, 2.4, 0.6], options=options)


def test_a_camera_with_an_image_folder_and_inspection_bindings_passes():
    layout_doc.validate(scene(cam(
        imageFolder="ST-01", passBinding=BINDING, failBinding=BINDING, cycleBinding=BINDING,
    )))
    layout_doc.validate(scene(cam(imageFolder="Line 2 cam_3.v2")))
    # Windows folder names people really use: parentheses, other scripts.
    for ok in ("ST-01 (copy)", "ST-01 - Copy", "กล้อง 1", "カメラ1", "Cam #2"):
        layout_doc.validate(scene(cam(imageFolder=ok)))
    layout_doc.validate(scene(cam()))  # every option stays optional


@pytest.mark.parametrize(
    "folder", ["../x", "a/b", "a\\b", "", "..", ".", "x" * 129, 7, "CON:", "a.", "a "],
    ids=["up", "slash", "backslash", "empty", "dotdot", "dot", "long", "number", "colon", "trailing-dot", "trailing-space"],
)
def test_an_unusable_image_folder_is_rejected(folder):
    bad(scene(cam(imageFolder=folder)), "cam-1", "imageFolder")


def test_image_folder_is_only_for_cameras():
    bad(scene(obj("m-1", "machine", options={"imageFolder": "ST-01"})), "m-1", "imageFolder")


@pytest.mark.parametrize("field", ["passBinding", "failBinding", "cycleBinding"])
def test_an_inspection_binding_needs_a_table_and_a_column(field):
    bad(scene(cam(**{field: {"value_col": "x"}})), "cam-1", field, "table")
    bad(scene(cam(**{field: {"table": "t"}})), "cam-1", field, "value_col")
    bad(scene(cam(**{field: "nope"})), "cam-1", field)


def test_inspection_bindings_are_only_for_cameras():
    bad(scene(obj("m-1", "machine", options={"passBinding": BINDING})), "m-1", "passBinding")


@pytest.mark.parametrize("axis", ["rotX", "rotY", "rotZ"])
def test_rotation_axes_are_optional_finite_degrees(axis):
    layout_doc.validate(scene(obj(rotX=30, rotY=60, rotZ=90)))
    bad(scene(obj(**{axis: float("nan")})), axis)


@pytest.mark.parametrize("options", [
    {"variant": "tower", "rules": [{"min": 4, "max": 3, "state": "Green"}]},
    {"variant": "gate", "fallback": "Flash red"},
    {"variant": "counter", "decimals": 7},
    {"variant": "message", "motion": "spin"},
    {"variant": "alarm", "timeoutSeconds": -1},
    {"variant": "warning", "liveBinding": {}},
])
def test_bad_signal_settings_are_rejected(options):
    bad(scene(obj(type="machine", options=options)), "conv-1")


def test_signal_settings_with_bindings_are_valid():
    layout_doc.validate(scene(
        obj("tower", "machine", options={"variant": "tower", "liveBinding": BINDING,
            "rules": [{"min": 2, "max": 4, "state": "Flash amber"}], "fallback": "Red"}),
        obj("text", "machine", options={"variant": "message", "orientation": "viewer",
            "liveBinding": BINDING, "motion": "alternate", "messages": "Line A\n{value}", "rate": "fast"}),
    ))


SOURCE = {"datasource_id": None, "table": "batch_log", "ts_col": "ts", "filter_col": None, "filter_val": None}
WORKFLOW = {"enabled": True, "productId": "p-1", "conveyorId": "conv-1", "source": SOURCE, "rule": "count",
            "valueCol": "qty", "keyCols": ["batch", "sku"], "tags": [{"label": "Lot", "col": "lot"}],
            "resultCol": "result", "staleSeconds": 30}


def flow(type="machine", variant=None, **changes):
    options = {"workflow": {**WORKFLOW, **changes}}
    if variant:
        options["variant"] = variant
    return scene(obj("m-1", type, options=options))


def test_workflow_settings_are_valid_complete_or_not():
    layout_doc.validate(flow())
    layout_doc.validate(scene(
        obj("m-1", "machine", options={"workflow": {"enabled": True}}),
        obj("p-1", "product", options={"workflow": {"enabled": True}}),
    ))


@pytest.mark.parametrize("doc", [
    flow(type="conveyor"),
    flow(variant="tower"),
    flow(rule="other"),
    flow(source={"table": "batch_log"}),
    flow(tags=[{"label": str(i), "col": "lot"} for i in range(5)]),
    flow(keyCols=["a", "b", "c"]),
    flow(tags=[{"label": c, "col": c} for c in "cdef"], keyCols=["a", "b"]),
    flow(staleSeconds=0),
    flow(tags=[{"label": "x" * 25, "col": "lot"}]),
    scene(obj("m-1", "machine", options={"workflow": "yes"})),
])
def test_bad_workflow_settings_are_rejected(doc):
    bad(doc, "m-1", "workflow")


TYPED = {"multi": True, "typeCol": "sku", "otherModel": "product",
         "types": [{"value": "KS-20", "model": "cig-pack"}, {"value": "ORG-500", "model": "glb:bottle"}]}
# Eight columns without a type column: ts, qty, two key columns, three tags and the result.
EIGHT = {"keyCols": ["a", "b"], "tags": [{"label": c, "col": c} for c in "cde"]}


def test_product_type_mapping_is_valid_complete_or_not():
    layout_doc.validate(flow(**TYPED))
    layout_doc.validate(flow(multi=True))
    layout_doc.validate(flow(multi=False, typeCol="sku", types=[], **EIGHT))
    layout_doc.validate(flow(**{**TYPED, "otherColor": "#A1b2C3",
                                "types": [{"value": "A", "model": "can", "color": "#00ff7f"}]}))


@pytest.mark.parametrize("changes", [
    {"multi": "yes"},
    {"typeCol": ""},
    {"otherModel": 1},
    {"types": {"KS-20": "can"}},
    {"types": [{"value": "", "model": "can"}]},
    {"types": [{"value": "A"}]},
    {"types": [{"value": "A" * 201, "model": "can"}]},
    {"types": [{"value": "A", "model": "can"}] * 2},
    {"types": [{"value": str(i), "model": "can"} for i in range(501)]},
    {"otherColor": "red"},
    {"otherColor": "#12345"},
    {"otherColor": "#gggggg"},
    {"otherColor": 123456},
    {"types": [{"value": "A", "model": "can", "color": "red"}]},
    {"types": [{"value": "A", "model": "can", "color": "#1234567"}]},
    {"types": [{"value": "A", "model": "can", "color": 5}]},
])
def test_bad_product_type_mappings_are_rejected(changes):
    bad(flow(**changes), "m-1", "workflow")


# Where the running product's name is read: a table, filter and time column of its own.
NAMES = {"datasource_id": 679, "table": "staging_trigger", "ts_col": "update_at",
         "filter_col": "merge_filter", "filter_val": "YHE line1-Fill-1"}


def test_the_running_name_is_read_from_a_table_of_its_own():
    layout_doc.validate(flow(**TYPED, typeSource=NAMES))
    layout_doc.validate(flow(multi=True, typeSource={"datasource_id": None, "table": "t", "ts_col": "ts"}))
    # the name is a read by itself, so its column is not one of the count table's
    layout_doc.validate(flow(multi=True, typeCol="sku", typeSource=NAMES, **EIGHT))


@pytest.mark.parametrize("typeSource", [
    "staging_trigger",
    {**NAMES, "table": ""},
    {**NAMES, "ts_col": ""},
    {**NAMES, "datasource_id": "679"},
    {**NAMES, "filter_col": 1},
    {**NAMES, "filter_val": 5},
])
def test_bad_name_sources_are_rejected(typeSource):
    bad(flow(**TYPED, typeSource=typeSource), "m-1", "workflow")


def test_component_animations_round_trip():
    rule = {"target": "0.2:Press_head", "type": "move", "axis": "y", "pivot": [0, 0, 0],
            "clip": 0, "value": 0, "min": 0, "max": 100, "from": 0, "to": -0.425,
            "binding": BINDING, "color": "#00cc88", "smooth": True}
    options = {"variant": "glb:demo-press", "animations": [rule, {**rule, "type": "play"}]}
    for kind in layout_doc.TYPES:
        layout_doc.validate(scene(obj(type=kind, options=options)))
    for field, invalid in [("type", "bad"), ("target", ""), ("axis", "q"), ("clip", -1),
                           ("pivot", [1, 2]), ("to", float("nan")), ("binding", {}), ("timeout", -1),
                           ("color", "#12345g")]:
        broken = {**options, "animations": [{**rule, field: invalid}]}
        bad(scene(obj(options=broken)), "animation")
    bad(scene(obj(options={"animations": [rule]})), "GLB")
    clip = {**rule, "type": "play", "workflow": True}
    trigger = {**options, "animations": [clip]}
    layout_doc.validate(scene(obj(type="machine", options=trigger)))
    bad(scene(obj(type="product", options=trigger)), "workflow playback")
    stroke = {**rule, "workflow": True, "delay": 0, "travel": 0.5, "hold": 0.2}
    layout_doc.validate(scene(obj(type="machine", options={**options, "animations": [stroke]})))
    for invalid in ({"workflow": "true"}, {"type": "scrub"}, {"once": True},
                    {"travel": 0}, {"hold": -1}, {"delay": "bad"}):
        bad(scene(obj(type="machine", options={**options, "animations": [{**clip, **invalid}]})), "animation")


def test_belt_shapes_joins_and_junction_rules_are_accepted():
    layout_doc.validate(scene(
        obj("a", options={"links": {"out": {"id": "j", "port": "west"}}}),
        obj("j", options={"variant": "cross", "junction": {"rule": "result", "passExit": "north", "failExit": "south"}}),
        obj("c", options={"variant": "curve", "mirror": True}),
        obj("d", options={"variant": "path", "points": [[-2, 0], [2, 0], [2, 1.5]]}),
        obj("s", options={"variant": "splitter", "junction": {"rule": "exit", "exit": None}}),
    ))


@pytest.mark.parametrize("options, needle", [
    ({"points": [[0, 0]]}, "points"),
    ({"points": [[0, 0], [float("nan"), 1]]}, "points"),
    ({"points": [[0, 0], [1]]}, "points"),
    ({"points": [[0, 0]] * 101}, "points"),
    ({"points": "abc"}, "points"),
    ({"links": []}, "links"),
    ({"links": {"out": "b"}}, "links"),
    ({"links": {"out": {"id": "", "port": "in"}}}, "links"),
    ({"links": {str(i): {"id": "b", "port": "in"} for i in range(5)}}, "links"),
    ({"junction": "turns"}, "junction"),
    ({"junction": {"rule": "random"}}, "junction"),
    ({"junction": {"rule": "exit", "exit": 3}}, "junction"),
    ({"mirror": "yes"}, "mirror"),
])
def test_unusable_belt_settings_are_rejected(options, needle):
    bad(scene(obj("a", options=options)), "a", needle)


def test_only_a_conveyor_has_joins():
    bad(scene(obj("m", "machine", options={"links": {}})), "m", "conveyor")


def test_splitter_lane_rules_are_accepted():
    binding = {"datasource_id": 1, "table": "plc", "value_col": "divert", "ts_col": "ts"}
    layout_doc.validate(scene(
        obj("a", options={"variant": "splitter", "split": {"mode": "ratio", "left": 3, "right": 1}}),
        obj("b", options={"variant": "splitter", "split": {
            "mode": "condition", "main": "right", "when": "data", "op": ">=", "value": "50", "binding": binding}}),
        obj("c", options={"variant": "splitter", "split": {"mode": "condition", "when": "result", "result": "fail"}}),
        obj("d", options={"variant": "splitter", "split": {"mode": "condition"}}),
    ))


@pytest.mark.parametrize("split", [
    "ratio",
    {"mode": "random"},
    {"mode": "ratio", "left": -1, "right": 1},
    {"mode": "ratio", "left": 1.5, "right": 1},
    {"mode": "ratio", "left": 100, "right": 1},
    {"mode": "ratio", "left": 0, "right": 0},
    {"mode": "condition", "main": "up"},
    {"mode": "condition", "when": "never"},
    {"mode": "condition", "op": "~"},
    {"mode": "condition", "result": "maybe"},
    {"mode": "condition", "value": "x" * 65},
    {"mode": "condition", "binding": {"table": "plc"}},
])
def test_unusable_splitter_rules_are_rejected(split):
    bad(scene(obj("a", options={"variant": "splitter", "split": split})), "a", "split")


def test_only_a_conveyor_has_a_lane_rule():
    bad(scene(obj("m", "machine", options={"split": {"mode": "ratio"}})), "m", "conveyor")


CARD = {
    "enabled": True,
    "imageFolder": "machine-pack",
    "source": {"datasource_id": 679, "table": "staging_trigger", "ts_col": "update_at",
               "filter_col": "station", "filter_val": "Pack"},
    "cols": {"product": "product_name", "size": "product_size", "container": "product_con",
             "batch": "bath_id", "counter": "counter"},
}


def card(type="machine", variant=None, **changes):
    options = {"machineCard": {**CARD, **changes}}
    if variant:
        options["variant"] = variant
    return scene(obj("m-1", type, options=options))


def test_machine_card_settings_are_valid_complete_or_not():
    layout_doc.validate(card())
    layout_doc.validate(scene(obj("m-1", "machine", options={"machineCard": {"enabled": True}})))
    layout_doc.validate(card(variant="tower", enabled=False))


@pytest.mark.parametrize("doc", [
    card(type="conveyor"),
    card(variant="tower"),
    card(enabled="yes"),
    card(imageFolder="a/b"),
    card(source={"table": "staging_trigger"}),
    card(source={**CARD["source"], "datasource_id": "679"}),
    card(cols={"price": "cost"}),
    card(cols={"product": " "}),
    card(cols=["product_name"]),
    scene(obj("m-1", "machine", options={"machineCard": "yes"})),
])
def test_bad_machine_card_settings_are_rejected(doc):
    bad(doc, "m-1", "machine card")


HISTORY = {"table": "staging_counter", "ts_col": "update_at", "cols": {"batch": "bath_id", "counter": "count01"}}


def test_machine_card_history_table_is_optional():
    layout_doc.validate(card(history=HISTORY))
    layout_doc.validate(card(history={"table": "staging_counter", "ts_col": "update_at"}))


@pytest.mark.parametrize("history", [
    "staging_counter",
    {"table": "staging_counter"},
    {**HISTORY, "cols": {"size": "count01"}},
    {**HISTORY, "cols": {"batch": ""}},
])
def test_bad_machine_card_history_is_rejected(history):
    bad(card(history=history), "m-1", "machine card")


COUNTER = {"source": {"datasource_id": 679, "table": "staging_counter", "ts_col": "update_at",
                      "filter_col": "pos", "filter_val": "Fill"}, "col": "count01"}


def test_machine_card_counter_has_its_own_source():
    layout_doc.validate(card(counter=COUNTER))
    layout_doc.validate(card(counter={"source": {"table": "staging_counter", "ts_col": "update_at"}, "col": "count01"}))


@pytest.mark.parametrize("counter", [
    "staging_counter",
    {"col": "count01"},
    {**COUNTER, "col": " "},
    {"source": COUNTER["source"]},
    {**COUNTER, "source": {"table": "staging_counter"}},
    {**COUNTER, "source": {**COUNTER["source"], "datasource_id": "679"}},
    {**COUNTER, "source": {**COUNTER["source"], "filter_val": 5}},
])
def test_bad_machine_card_counter_is_rejected(counter):
    bad(card(counter=counter), "m-1", "machine card")


OWN_HISTORY = {"source": {"datasource_id": 679, "table": "staging_counter", "ts_col": "update_at",
                          "filter_col": "merge_filter", "filter_val": "line1-Fill-1"},
               "cols": {"batch": "bath_id", "counter": "count01"}}


def test_machine_card_history_has_its_own_source():
    layout_doc.validate(card(history=OWN_HISTORY))
    layout_doc.validate(card(history={"source": {"table": "staging_counter", "ts_col": "update_at"}}))


@pytest.mark.parametrize("history", [
    {"source": "staging_counter"},
    {"source": {"table": "staging_counter"}},
    {**OWN_HISTORY, "source": {**OWN_HISTORY["source"], "datasource_id": "679"}},
    {**OWN_HISTORY, "source": {**OWN_HISTORY["source"], "filter_val": 5}},
    {**OWN_HISTORY, "cols": {"size": "count01"}},
])
def test_bad_machine_card_history_source_is_rejected(history):
    bad(card(history=history), "m-1", "machine card")


# --- camera parameter binding ----------------------------------------------
PARAMS = {"datasource_id": 680, "table": "sku_machine",
          "rows": [{"column": "location", "value": "Line 13"}, {"column": "status_code", "value": "on process"}],
          "columns": ["threshold1", "edge1"]}


def camera_params(params=PARAMS, type="camera"):
    return scene(obj("cam-1", type, size=[0.5, 1.4, 0.5], options={"cameraParams": params}))


def test_camera_params_accepted_on_a_camera():
    layout_doc.validate(camera_params())


@pytest.mark.parametrize("params", [
    "sku_machine",
    {**PARAMS, "table": " "},
    {**PARAMS, "datasource_id": 0},
    {**PARAMS, "datasource_id": True},
    {**PARAMS, "rows": []},
    {**PARAMS, "rows": PARAMS["rows"] * 3},
    {**PARAMS, "rows": [{"column": "location", "value": ""}]},
    {**PARAMS, "rows": [{"column": "location", "value": 13}]},
    {**PARAMS, "columns": []},
    {**PARAMS, "columns": ["edge1", "edge1"]},
    {**PARAMS, "columns": ["e" * 64]},
])
def test_bad_camera_params_refused(params):
    bad(camera_params(params), "cam-1", "camera parameters")


def test_camera_params_refused_on_a_machine():
    bad(camera_params(type="machine"), "cam-1", "camera parameters")
